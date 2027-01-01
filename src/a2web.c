/* a2web.c -- the browser/WebAssembly frontend of a2emu-vera.
 *
 * The machine is the same core as a2emu/a2run (a2core.c + puce6502.c +
 * veracore.c + qd_blit.c + veraqd.c + sdcard.c + mousecard.c + ym2151).  This
 * frontend keeps the two displays of the SDL app (reinette.c) as two
 * framebuffers the page draws side by side, like Apple2TS: the Apple II
 * screen (280x192, rendered at 2x = 560x384) and the VERA card's
 * 640x480 screen.  It has no SDL dependency: JS supplies keystrokes, mouse
 * motion and buttons, drives the emulated clock from requestAnimationFrame
 * and pulls the card's stereo audio (VERA PSG/PCM + YM2151, and the Apple II
 * speaker) into an AudioWorklet.
 *
 * Building: scripts/build-web.mjs compiles this file with the core for two
 * profiles: the bundled single-file Emscripten module inlined (with ROMs and
 * the compressed disk image) in web/a2os.html, and a generic multi-file
 * page whose file pickers supply ROMs and disks (web/generic/).  main() here
 * only sets the machine up and stops at emscripten_set_main_loop; JS owns the
 * page.
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <time.h>

#include "puce6502.h"
#include "veracore.h"
#include "a2core.h"
#include "mousecard.h"
#include "mockingboard.h"
#include "ssc.h"
#include "sdcard.h"
#include "ym2151.h"

#include <emscripten.h>   /* after puce6502.h: em_js.h's true/false macros clash with its enum */

extern int g_phantom, g_cpu;                 /* puce6502.c */

#define A2_CPU_HZ_NUM   1020484.0
#define AW_SCALE        2
#define AW_W            (280 * AW_SCALE)
#define AW_H            (192 * AW_SCALE)
#define AW_PIXELS       (AW_W * AW_H)

/* The Apple II screen, A2AARRGGBB order as memory bytes R,G,B,A (little-endian),
 * and the VERA screen converted from veracore's 0x00RRGGBB to the same order. */
/* The Apple canvas can also show VidHD Super Hi-Res (640x400), so the shared
 * buffer is sized for the larger mode; apple_out_w/h say which size is live. */
#define AW_SHR_W 640
#define AW_SHR_H 400
static uint32_t apple_fb[AW_SHR_W * AW_SHR_H];
static uint32_t vera_fb[VC_SCREEN_W * VC_SCREEN_H];
static uint32_t apple_hash;
static int      apple_dirty;
static int      apple_out_w = AW_W, apple_out_h = AW_H;

static unsigned long long web_frames;
static int      web_paused, web_speed = 1;      /* CPU/VERA clock divisor vs. 1.020484 MHz: 1, 2 or 4 */
static unsigned char disk_tries;

/* ------------------------------------------------------------------ fonts */
/* 7x8 glyphs: 0 = dark, 1 = lit.  The II+ fonts are the two BMPs in assets/;
 * the IIe glyphs come from the character-generator ROM (bit CLEAR = lit). */
static uint8_t font_norm[128][8][7];
static uint8_t font_rev[128][8][7];
static uint8_t iie_font[256][8];
static int     have_iie_font;

static uint32_t le32(const uint8_t *b) {
	return (uint32_t)b[0] | (uint32_t)b[1] << 8 | (uint32_t)b[2] << 16 | (uint32_t)b[3] << 24;
}

/* 24-bit BMP 896x8 (128 cells of 7x8), bottom-up rows.  White lit on black. */
static int load_bmp_font(const char *path, uint8_t font[128][8][7]) {
	FILE *f = fopen(path, "rb");
	if (!f) return 0;
	uint8_t h[54];
	if (fread(h, 1, 54, f) != 54 || h[0] != 'B' || h[1] != 'M') { fclose(f); return 0; }
	uint32_t off = le32(h + 10);
	int w = (int)le32(h + 18), ht = (int)le32(h + 22), bpp = h[28] | h[29] << 8;
	if (w != 896 || (ht != 8 && ht != -8) || bpp != 24) { fclose(f); return 0; }
	size_t rowbytes = ((size_t)w * 3u + 3u) & ~(size_t)3u;
	uint8_t *row = (uint8_t *)malloc(rowbytes);
	if (!row) { fclose(f); return 0; }
	memset(font, 0, 128 * 8 * 7);
	for (int y = 0; y < 8; y++) {
		int file_row = ht > 0 ? ht - 1 - y : y;
		fseek(f, (long)off + (long)file_row * (long)rowbytes, SEEK_SET);
		if (fread(row, 1, rowbytes, f) != rowbytes) break;
		for (int x = 0; x < w; x++) {
			int i = x * 3;
			int r = row[i + 2], g = row[i + 1], b = row[i];
			font[x / 7][y][x % 7] = (r + g + b) > 300 ? 1 : 0;
		}
	}
	free(row);
	fclose(f);
	return 1;
}

/* ------------------------------------------------------------------ palette */
static const uint8_t color[16][3] = {
	{ 0, 0, 0 }, { 226, 57, 86 }, { 28, 116, 205 }, { 126, 110, 173 },
	{ 31, 129, 128 }, { 137, 130, 122 }, { 86, 168, 228 }, { 144, 178, 223 },
	{ 151, 88, 34 }, { 234, 108, 21 }, { 158, 151, 143 }, { 255, 206, 240 },
	{ 144, 192, 49 }, { 255, 253, 166 }, { 159, 210, 213 }, { 255, 255, 255 }
};
/* Hi-res RGB palette and fine-pixel colour model from Apple2TS (MIT,
 * graphicscolors.ts hgrRGBcolors + graphicshgr.ts getHiresSingleLine).
 * Index 0/3/7 are black/white; the other indices are the NTSC hi-res
 * colours plus the cross-byte cut-off colours 8-19. */
static const uint8_t hgr_rgb[20][3] = {
	{ 0, 0, 0 },       { 1, 255, 1 },     { 255, 1, 255 },   { 255, 255, 255 },
	{ 0, 0, 0 },       { 255, 150, 1 },   { 1, 150, 255 },   { 255, 255, 255 },
	{ 102, 170, 255 }, { 255, 255, 0 },   { 0, 0, 153 },     { 136, 85, 0 },
	{ 255, 153, 136 }, { 74, 253, 197 },  { 150, 255, 150 }, { 150, 150, 255 },
	{ 1, 127, 1 },     { 127, 1, 127 },   { 127, 75, 1 },    { 1, 75, 127 }
};
static uint32_t pal32[16], dhgr_pal32[16], hgr_rgb32[20];
/* Apple2TS graphicscolors.ts loresHex palette used for Double Hi-Res COLOR
 * (and low-resolution colour groups); the legacy `color` table above is a
 * washed-out palette and made DHGR artwork look pastel/fringed.  The 4-bit
 * group -> palette index mapping is graphicscolors.ts translateDHGR. */
static const uint8_t dhgr_rgb[16][3] = {
	{ 0, 0, 0 },       { 221, 0, 51 },   { 0, 0, 153 },    { 221, 34, 221 },
	{ 0, 119, 34 },    { 85, 85, 85 },   { 34, 34, 255 },  { 102, 170, 255 },
	{ 136, 85, 0 },    { 255, 102, 0 },  { 170, 170, 170 },{ 255, 153, 136 },
	{ 17, 221, 0 },    { 255, 255, 0 },  { 74, 253, 197 }, { 255, 255, 255 }
};
static const uint8_t dhgr_translate[16] = {
	0, 1, 8, 9, 4, 5, 12, 13, 2, 3, 10, 11, 6, 7, 14, 15
};

static inline uint32_t rgba8(int r, int g, int b) {
	return 0xFF000000u | (uint32_t)b << 16 | (uint32_t)g << 8 | (uint32_t)r;   /* bytes R,G,B,A */
}

static void init_palette(void) {
	for (int i = 0; i < 16; i++) {
		pal32[i] = rgba8(color[i][0], color[i][1], color[i][2]);
		dhgr_pal32[i] = rgba8(dhgr_rgb[i][0], dhgr_rgb[i][1], dhgr_rgb[i][2]);
	}
	for (int i = 0; i < 20; i++)
		hgr_rgb32[i] = rgba8(hgr_rgb[i][0], hgr_rgb[i][1], hgr_rgb[i][2]);
}

/* Apple2TS NTSC vertical 2x upscale of 192 source scanlines (Chrome
 * drawImage high-quality bilinear): destination pixel centre samples the
 * source at (y + 0.5)/2, i.e. adjacent rows at weights 3/4 and 1/4. */
static inline uint32_t dhgr_blend31(uint32_t a, uint32_t b) {
	uint32_t r = (((a & 0xFFu) * 3u + (b & 0xFFu)) + 2u) >> 2;
	uint32_t g = ((((a >> 8) & 0xFFu) * 3u + ((b >> 8) & 0xFFu)) + 2u) >> 2;
	uint32_t bl = ((((a >> 16) & 0xFFu) * 3u + ((b >> 16) & 0xFFu)) + 2u) >> 2;
	return 0xFF000000u | (bl << 16) | (g << 8) | r;
}

/* One hi-res line -> 560 fine-pixel RGB columns (Apple2TS COLOR / NTSC,
 * noDelay=false, extendEdge=false).  Each 7-dot byte expands to 14 fine
 * pixels with the half-dot delay of the high bit and the cross-byte cut-off
 * colors, without the old fringe-heavy 280-dot artifact approximation. */
static void hires_line_colors(const uint8_t *line, uint32_t *out0, uint32_t *out1) {
	uint8_t c[560];
	memset(c, 0, sizeof c);
	int skip = 0, previousWhite = 0;
	for (int i = 0; i < 40; i++) {
		int ioffset = i * 14;
		int byte1 = line[i];
		int highBit = (byte1 & 0x80) ? 1 : 0;
		int nextByte = (i < 39) ? line[i + 1] : 0;
		int byte2bit0 = nextByte & 1;
		int nextHighBit = (nextByte & 0x80) ? 1 : 0;
		int isEvenByte = 1 - (i & 1);
		int lastByte = (i == 39);
		for (int b = 0; b <= 6; b++) {
			if (skip) { skip = 0; continue; }
			int istart = ioffset + 2 * b + highBit;
			int isEvenBit = isEvenByte ? (1 - (b & 1)) : (b & 1);
			int bit1 = byte1 & (1 << b);
			int bit2 = (b < 6) ? (byte1 & (1 << (b + 1))) : byte2bit0;
			if (bit1) {
				skip = 1;
				int bit3 = (b < 5) ? (byte1 & (1 << (b + 2))) : (b == 5 ? byte2bit0 : (nextByte & 2));
				int imax = istart + (bit3 ? 3 : 1);
				int color1, color2;
				if (bit2) {
					/* adjacent-byte white cut-off interactions (Sather 8-20) */
					if (!previousWhite && !lastByte && !bit3) {
						previousWhite = 1;
						if (b == 5) {
							if (highBit && !nextHighBit) {
								color1 = isEvenByte ? 12 : 13;
								for (int ix = istart; ix < istart + 3 && ix < 560; ix++) c[ix] = (uint8_t)color1;
								continue;
							}
						} else if (b == 6) {
							if (highBit && !nextHighBit) {
								color1 = isEvenByte ? 13 : 12;
								for (int ix = istart; ix < istart + 3 && ix < 560; ix++) c[ix] = (uint8_t)color1;
								continue;
							}
						}
					}
					previousWhite = 1;
					color1 = color2 = 3;
					imax += 2;
				} else {
					if (!previousWhite && !lastByte) {
						if (b == 5) {
							if (highBit && !nextHighBit && bit3) {
								color1 = isEvenByte ? 14 : 15;
								for (int ix = istart; ix < istart + 3 && ix < 560; ix++) c[ix] = (uint8_t)color1;
								continue;
							}
						} else if (b == 6 && !bit3) {
							if (highBit && !nextHighBit) {
								color1 = isEvenByte ? 10 : 11;
								if (istart < 560) c[istart] = (uint8_t)color1;
								continue;
							} else if (!highBit && nextHighBit) {
								color1 = 1 + isEvenBit + 4 * highBit;
								if (istart < 560) c[istart] = (uint8_t)color1;
								color2 = isEvenByte ? 8 : 9;
								if (istart + 1 < 560) c[istart + 1] = (uint8_t)color2;
								if (istart + 2 < 560) c[istart + 2] = (uint8_t)color2;
								continue;
							}
						}
					}
					color1 = previousWhite ? 3 : (1 + isEvenBit + 4 * highBit);
					color2 = 1 + isEvenBit + 4 * highBit;
					previousWhite = 0;
				}
				if (istart < 560) c[istart] = (uint8_t)color1;
				if (imax >= 560) imax = 559;
				for (int ix = istart + 1; ix <= imax && ix < 560; ix++) c[ix] = (uint8_t)color2;
			} else if (previousWhite && bit2) {
				int color1 = 2 - isEvenBit + 4 * highBit;
				int idx = ioffset + 2 * b + highBit;
				if (idx < 560) c[idx] = (uint8_t)(17 - isEvenBit + 2 * highBit);
				if (idx + 1 < 560) c[idx + 1] = (uint8_t)color1;
				previousWhite = 0;
			} else {
				previousWhite = 0;
			}
		}
	}
	for (int x = 0; x < 560; x++) {
		out0[x] = hgr_rgb32[c[x]];
		out1[x] = hgr_rgb32[c[x]];
	}
}

static inline int txt_off(int line) { return (line & 7) * 0x80 + (line >> 3) * 0x28; }
static inline int hgr_off(int line) {
	return ((line & 7) << 10) | (((line >> 3) & 7) << 7) | ((line >> 6) * 0x28);
}

static inline void fill1(int x, int y, int w, int h, uint32_t c) {
	if (x < 0) { w += x; x = 0; }
	if (y < 0) { h += y; y = 0; }
	if (x + w > AW_W) w = AW_W - x;
	if (y + h > AW_H) h = AW_H - y;
	if (w <= 0 || h <= 0) return;
	for (int yy = y; yy < y + h; yy++) {
		uint32_t *p = apple_fb + (size_t)yy * AW_W + x;
		for (int xx = 0; xx < w; xx++) *p++ = c;
	}
}
static inline void fill2(int x, int y, int w, int h, uint32_t c) {
	fill1(x * AW_SCALE, y * AW_SCALE, w * AW_SCALE, h * AW_SCALE, c);
}

static void glyph_iie2(int x, int y, uint8_t g) {
	for (int yy = 0; yy < 8; yy++) {
		uint8_t row = iie_font[g][yy];
		for (int xx = 0; xx < 7; xx++)
			fill2(x + xx, y + yy, 1, 1, ((row >> xx) & 1) ? 0xFF000000u : 0xFFFFFFFFu);
	}
}
static void glyph_iie1(int x, int y, uint8_t g) {
	for (int yy = 0; yy < 8; yy++) {
		uint8_t row = iie_font[g][yy];
		for (int xx = 0; xx < 7; xx++)
			/* 80 columns use the full 560-dot width with the 2x vertical scale */
			fill1(x + xx, (y + yy) * 2, 1, 2, ((row >> xx) & 1) ? 0xFF000000u : 0xFFFFFFFFu);
	}
}
static void glyph_bmp2(int x, int y, const uint8_t bits[8][7]) {
	for (int yy = 0; yy < 8; yy++)
		for (int xx = 0; xx < 7; xx++)
			fill2(x + xx, y + yy, 1, 1, bits[yy][xx] ? 0xFFFFFFFFu : 0xFF000000u);
}

/* ------------------------------------------------------------ Apple II frame */
/* The drawing modes and their rules follow reinette.c, the SDL frontend.  The
 * persistent SDL texture was 280*zoom x 192*zoom with zoom = 2: 40-column
 * modes and lo-res/hi-res are drawn at 2x scale, while the double-res and
 * 80-column modes use all 560 dots directly. */
static void render_shr_apple(const uint8_t *shr) {
	uint32_t pal[256];
	for (int p = 0; p < 16; p++) {
		for (int c = 0; c < 16; c++) {
			const uint8_t *e = shr + 0x7E00 + p * 32 + c * 2;
			unsigned w = e[0] | (e[1] << 8);
			unsigned r = ((w >> 8) & 0x0F) * 17;
			unsigned g = ((w >> 4) & 0x0F) * 17;
			unsigned b = (w & 0x0F) * 17;
			pal[(p << 4) | c] = 0xFF000000u | (b << 16) | (g << 8) | r;
		}
	}
	for (int sy = 0; sy < 200; sy++) {
		const uint8_t *line = shr + sy * 160;
		unsigned scb = shr[0x7D00 + sy];
		unsigned base = (scb & 0x0F) << 4;
		uint32_t *o0 = apple_fb + (size_t)(sy * 2) * AW_SHR_W;
		uint32_t *o1 = o0 + AW_SHR_W;
		if (scb & 0x80) {
			/* 640-mode: 2 bits per pixel, four colour groups per 4 pixels */
			for (int x = 0; x < 640; x++) {
				unsigned bv = line[x >> 2];
				unsigned color2 = (bv >> ((3 - (x & 3)) * 2)) & 0x03;
				unsigned ci = ((x & 3) << 2) | color2;
				o0[x] = o1[x] = pal[base | ci];
			}
		} else {
			/* 320-mode: 4 bits per pixel, doubled horizontally and vertically */
			for (int x = 0; x < 320; x++) {
				unsigned bv = line[x >> 1];
				unsigned nibble = (x & 1) ? (bv & 0x0F) : (bv >> 4);
				uint32_t c = pal[base | nibble];
				o0[x * 2] = c; o0[x * 2 + 1] = c;
				o1[x * 2] = c; o1[x * 2 + 1] = c;
			}
		}
	}
}

static unsigned apple_hash_pixels(void) {
	uint32_t h = 2166136261u;
	int n = apple_out_w * apple_out_h;
	for (int i = 0; i < n; i++) { h ^= apple_fb[i]; h *= 16777619u; }
	return h;
}

static void render_apple(void) {
	bool showPage2 = PAGE2 && !S80STORE;
	const uint8_t *auxRam = a2_aux_ram();
	/* VidHD SHR replaces the Apple II video modes while NEWVIDEO bit 7 is on. */
	if (vidhd_shr_active() && auxRam) {
		render_shr_apple(auxRam + 0x2000);
		apple_out_w = AW_SHR_W;
		apple_out_h = AW_SHR_H;
		uint32_t h = apple_hash_pixels();
		apple_dirty = (h != apple_hash);
		apple_hash = h;
		return;
	}
	apple_out_w = AW_W;
	apple_out_h = AW_H;
	bool dbl = !TEXT && DHIRES && S80COL && auxRam;
	bool flashOn = (g_vera.frame_count % 30) < 15;   /* ~2 Hz blink off the card's vsync count */

	/* DOUBLE HIGH RES: 560 fine pixels, aux/main bytes interleaved (ab0, mb0,
	   ab1, mb1, ...).  Without VERA, emulate Apple2TS default COLOR + NTSC
	   display (getDoubleHiresColors with blurring=true): every fine pixel uses
	   a sliding 4-bit window weighted at its absolute i mod 4 alignment, then
	   maps through translateDHGR -> the canonical lores palette.  This keeps
	   the 560-pixel colour detail and smooths fringing like the Apple2TS
	   reference instead of chunky 4-pixel-wide blocks.  With VERA attached,
	   keep the 560x192 1bpp monochrome bitstream used by A2DeskTop's VERA
	   mirror driver so its fine GUI glyphs stay legible. */
	if (!TEXT && HIRES && dbl) {
		uint16_t vbase = 0x2000 + showPage2 * 0x2000;
		int lastLine = MIXED ? 160 : 192;
		uint32_t prev[560];
		for (int line = 0; line < lastLine; line++) {
			const uint8_t *m = ram + vbase + hgr_off(line), *a = auxRam + vbase + hgr_off(line);
			uint8_t bits[563];
			memset(bits, 0, sizeof bits);
			for (int i = 0; i < 560; i++) {
				int by = i / 7;
				uint8_t byte = (by & 1) ? m[by >> 1] : a[by >> 1];
				bits[i] = (uint8_t)((byte >> (i % 7)) & 1);
			}
			int y = line * 2;
			if (g_vera_enabled) {
				for (int i = 0; i < 560; i++)
					fill1(i, y, 1, 2, bits[i] ? 0xFFFFFFFFu : 0xFF000000u);
			} else {
				uint32_t row[560];
				for (int i = 0; i < 560; i++) {
					int cv = (bits[i + 3] << (3 - ((i + 3) % 4))) |
					         (bits[i + 2] << (3 - ((i + 2) % 4))) |
					         (bits[i + 1] << (3 - ((i + 1) % 4))) |
					         (bits[i] << (3 - (i % 4)));
					row[i] = dhgr_pal32[dhgr_translate[cv]];
				}
				/* Apple2TS graphics.ts doBlurring() post-pass: attenuate the
				   coloured pixel just before a black fine pixel by averaging it
				   with the following pixel, softening NTSC colour fringes. */
				for (int i = 1; i < 559; i++) {
					if ((row[i] & 0x00FFFFFFu) == 0) {
						uint32_t pt1 = row[i - 1], pt3 = row[i + 1];
						uint32_t r = ((pt1 & 0xFFu) + (pt3 & 0xFFu)) / 4;
						uint32_t g = (((pt1 >> 8) & 0xFFu) + ((pt3 >> 8) & 0xFFu)) / 4;
						uint32_t b = (((pt1 >> 16) & 0xFFu) + ((pt3 >> 16) & 0xFFu)) / 4;
						row[i - 1] = 0xFF000000u | (b << 16) | (g << 8) | r;
					}
				}
				/* Apple2TS putImageDataDoubled draws the 560x192 source
				   into 560x384 with imageSmoothingEnabled=true.  Mimic its
				   vertical 3/4:1/4 bilinear blend in both output rows. */
				if (line == 0) {
					memcpy(apple_fb, row, sizeof row);
				} else {
					uint32_t *odd = apple_fb + (size_t)(line * 2 - 1) * AW_W;
					uint32_t *even = apple_fb + (size_t)(line * 2) * AW_W;
					for (int i = 0; i < 560; i++) {
						odd[i] = dhgr_blend31(prev[i], row[i]);
						even[i] = dhgr_blend31(row[i], prev[i]);
					}
				}
				memcpy(prev, row, sizeof prev);
			}
		}
		if (!g_vera_enabled && lastLine > 0)
			memcpy(apple_fb + (size_t)(lastLine * 2 - 1) * AW_W, prev, sizeof prev);
	}
	/* HIGH RES: Apple2TS COLOR/NTSC fine-pixel model at 560 dots wide,
	   doubled vertically by the framebuffer (AW_W=560, AW_H=384). */
	else if (!TEXT && HIRES) {
		uint16_t vbase = 0x2000 + showPage2 * 0x2000;
		int lastLine = MIXED ? 160 : 192;
		for (int line = 0; line < lastLine; line++) {
			uint32_t *out0 = apple_fb + (size_t)(line * 2) * AW_W;
			uint32_t *out1 = out0 + AW_W;
			hires_line_colors(ram + vbase + hgr_off(line), out0, out1);
		}
	}
	/* DOUBLE LOW RES: 80 x 48; each 40-column cell is an aux block then a main
	   block (aux colour rotated left by one). */
	else if (!TEXT && dbl) {
		uint16_t vbase = 0x400 + showPage2 * 0x0400;
		int lastLine = MIXED ? 20 : 24;
		for (int line = 0; line < lastLine; line++) {
			for (int col = 0; col < 40; col++) {
				uint8_t av = auxRam[vbase + txt_off(line) + col], mv = ram[vbase + txt_off(line) + col];
				for (int half = 0; half < 2; half++) {
					uint8_t an = half ? av >> 4 : av & 0x0F;
					uint8_t c[2] = { (uint8_t)(((an << 1) | (an >> 3)) & 0x0F), (uint8_t)(half ? mv >> 4 : mv & 0x0F) };
					int y = (line * 8 + half * 4) * 2;
					for (int s = 0; s < 2; s++) fill1(col * 14 + s * 7, y, 7, 8, pal32[c[s]]);
				}
			}
		}
	}
	/* LOW RES: 40 x 24 cells of two blocks 7x4 */
	else if (!TEXT) {
		uint16_t vbase = 0x400 + showPage2 * 0x0400;
		int lastLine = MIXED ? 20 : 24;
		for (int col = 0; col < 40; col++) {
			for (int line = 0; line < lastLine; line++) {
				uint8_t glyph = ram[vbase + txt_off(line) + col];
				fill2(col * 7, line * 8, 7, 4, pal32[glyph & 0x0F]);
				fill2(col * 7, line * 8 + 4, 7, 4, pal32[(glyph & 0xF0) >> 4]);
			}
		}
	}

	/* TEXT 80 COLUMNS (IIe with the extended 80-column card): even cells aux,
	   odd cells main; 7 dots a glyph at the 560-dot scale. */
	bool is80 = (TEXT || MIXED) && S80COL && auxRam && have_iie_font;
	if (is80) {
		uint16_t vbase = 0x400 + showPage2 * 0x0400;
		int firstLine = TEXT ? 0 : 20;
		for (int col = 0; col < 80; col++) {
			const uint8_t *bank = (col & 1) ? ram : auxRam;
			for (int line = firstLine; line < 24; line++) {
				uint8_t glyph = bank[vbase + txt_off(line) + col / 2];
				bool flash = !ALTCHAR && glyph >= 0x40 && glyph < 0x80;
				if (flash) glyph = flashOn ? (uint8_t)((glyph & 0x3F) | 0x80) : (uint8_t)(glyph & 0x3F);
				glyph_iie1(col * 7, line * 8, glyph);
			}
		}
	}
	/* TEXT 40 COLUMNS: IIe glyphs from the character ROM, or the II+ BMP fonts. */
	else if (TEXT || MIXED) {
		uint16_t vbase = 0x400 + showPage2 * 0x0400;
		int firstLine = TEXT ? 0 : 20;
		for (int col = 0; col < 40; col++) {
			for (int line = firstLine; line < 24; line++) {
				uint8_t glyph = ram[vbase + txt_off(line) + col];
				if (have_iie_font) {
					bool flash = !ALTCHAR && glyph >= 0x40 && glyph < 0x80;
					if (flash) glyph = flashOn ? (uint8_t)((glyph & 0x3F) | 0x80) : (uint8_t)(glyph & 0x3F);
					glyph_iie2(col * 7, line * 8, glyph);
				} else {
					int attr;                           /* 0 normal, 1 inverse, 2 flash */
					if (glyph > 0x7F) attr = 0;
					else if (glyph < 0x40) attr = 1;
					else attr = 2;
					glyph &= 0x7F;
					if (glyph > 0x5F) glyph &= 0x3F;
					if (glyph < 0x20) glyph |= 0x40;
					if (attr == 0 || (attr == 2 && flashOn))
						glyph_bmp2(col * 7, line * 8, font_norm[glyph]);
					else
						glyph_bmp2(col * 7, line * 8, font_rev[glyph]);
				}
			}
		}
	}

	/* disk activity square, bottom right (as in reinette.c) */
	if (disk[curDrv].motorOn) {
		uint32_t c = disk[curDrv].writeMode ? rgba8(255, 0, 0) : rgba8(0, 255, 0);
		fill1(544, 376, 8, 8, c);
	}

	/* cheap change detector: JS only uploads the Apple canvas when it changed */
	uint32_t h = apple_hash_pixels();
	apple_dirty = (h != apple_hash);
	apple_hash = h;
}

/* VERA frame: 0x00RRGGBB -> RGBA bytes for the canvas. */
static void render_vera(void) {
	const uint32_t *src = vc_frame_pixels();
	for (int i = 0; i < VC_SCREEN_W * VC_SCREEN_H; i++) {
		uint32_t v = src[i];
		vera_fb[i] = 0xFF000000u | ((v & 0x000000FFu) << 16) | (v & 0x0000FF00u) | ((v & 0x00FF0000u) >> 16);
	}
}

/* -------------------------------------------------------------- audio (~48.8k) */
/* The card's PSG + PCM + YM2151 is mixed in a2core/a2web at VERA's native rate
 * (25 MHz / 512 = 48,828.125 Hz).  JS sends these stereo frames to an
 * AudioWorklet that resamples them to the device rate.  The Apple II speaker
 * is mixed into the same stream: every $C030 toggle is stored as an event on
 * the CPU cycle timeline, and each rendered sample takes the level of the
 * latest toggle before its cycle. */
#define AUDIO_CHUNK 4096
static int16_t audio_buf[AUDIO_CHUNK * 2];

#define SPK_EVENTS 8192
static uint32_t spk_ev_cycle_delta[SPK_EVENTS];
static uint8_t  spk_ev_level[SPK_EVENTS];
static unsigned spk_ev_w, spk_ev_r;
static uint32_t spk_base_tick;
static int      spk_hw_state, spk_play_state;
static double   spk_sample_cycle;                               /* CPU cycles of the next speaker sample */
static double   spk_last_event_cycle;                           /* CPU cycles of the latest consumed toggle */
static int      spk_have_event;
#define SPEAKER_AMPLITUDE 1024                                  /* ±4/127 of 16-bit, the volume of reinette.c */
#define SPEAKER_PATIENCE  (0.05 * A2_CPU_HZ_NUM)                /* silence after the toggles stop (~50 ms) */

static void speaker_tick(void) {
	spk_hw_state = !spk_hw_state;
	unsigned slot = spk_ev_w++ % SPK_EVENTS;
	spk_ev_cycle_delta[slot] = ticks - spk_base_tick;
	spk_ev_level[slot] = (uint8_t)spk_hw_state;
}

/* reinette.c only queues the constant speaker level for the interval between
 * two $C030 toggles, so the speaker is silent once the toggles stop.  Here each
 * source-rate sample applies all toggles that already happened; the last
 * level is kept for SPEAKER_PATIENCE and then goes back to silence, instead of
 * leaving a DC offset on top of the card's music. */
static int speaker_amplitude_at(double cycle_delta) {
	while (spk_ev_r < spk_ev_w) {
		unsigned slot = spk_ev_r % SPK_EVENTS;
		if ((double)spk_ev_cycle_delta[slot] > cycle_delta) break;
		spk_play_state = spk_ev_level[slot];
		spk_last_event_cycle = (double)spk_ev_cycle_delta[slot];
		spk_have_event = 1;
		spk_ev_r++;
	}
	if (!spk_have_event || cycle_delta - spk_last_event_cycle > SPEAKER_PATIENCE) return 0;
	return spk_play_state ? SPEAKER_AMPLITUDE : -SPEAKER_AMPLITUDE;
}

static void mix_speaker(int16_t *buf, int n) {
	const double step = A2_CPU_HZ_NUM / 48828.125;
	for (int i = 0; i < n; i++) {
		spk_sample_cycle += step;
		int v = speaker_amplitude_at(spk_sample_cycle);
		int l = (int)buf[2 * i] + v, r = (int)buf[2 * i + 1] + v;
		if (l < -32768) l = -32768; else if (l > 32767) l = 32767;
		if (r < -32768) r = -32768; else if (r > 32767) r = 32767;
		buf[2 * i] = (int16_t)l;
		buf[2 * i + 1] = (int16_t)r;
	}
}

/* Fill up to maxFrames stereo frames at the source rate; returns how many. */
EMSCRIPTEN_KEEPALIVE int a2web_audio_take(int maxFrames) {
	if (maxFrames > AUDIO_CHUNK) maxFrames = AUDIO_CHUNK;
	int total = 0;
	while (total < maxFrames) {
		int room = maxFrames - total;
		int n = vc_audio_take(audio_buf + 2 * total, room);
		if (n <= 0) break;
		ym_mix(audio_buf + 2 * total, n, 48828.125);
		mockingboard_mix(audio_buf + 2 * total, n, 48828.125);
		mix_speaker(audio_buf + 2 * total, n);
		total += n;
	}
	return total;
}

/* Discard everything the emulator produced (audio suspended, muted or warp):
 * still advances the YM2151 and the speaker event cursor so that a later
 * unmute does not play stale audio. */
EMSCRIPTEN_KEEPALIVE void a2web_audio_drain(void) {
	static int16_t tmp[AUDIO_CHUNK * 2];
	for (;;) {
		int n = vc_audio_take(tmp, AUDIO_CHUNK);
		if (n <= 0) break;
		ym_mix(tmp, n, 48828.125);
		mockingboard_mix(tmp, n, 48828.125);
		mix_speaker(tmp, n);
	}
}

EMSCRIPTEN_KEEPALIVE uint8_t *a2web_audio_buffer(void) { return (uint8_t *)audio_buf; }
EMSCRIPTEN_KEEPALIVE uint8_t *a2web_apple_buffer(void) { return (uint8_t *)apple_fb; }
EMSCRIPTEN_KEEPALIVE uint8_t *a2web_vera_buffer(void) { return (uint8_t *)vera_fb; }
EMSCRIPTEN_KEEPALIVE int a2web_frame_count(void) { return (int)(web_frames & 0x7FFFFFFF); }
EMSCRIPTEN_KEEPALIVE int a2web_vera_card(void) { return g_vera_card; }
EMSCRIPTEN_KEEPALIVE int a2web_is_veraqd(void) { return vc_is_veraqd(); }
EMSCRIPTEN_KEEPALIVE int a2web_ym_enabled(void) { return g_ym_enabled; }
EMSCRIPTEN_KEEPALIVE int a2web_vera_slot(void) {
	return g_vera_enabled ? (int)((g_vera_base >> 8) & 7) : 0;
}
EMSCRIPTEN_KEEPALIVE int a2web_snesmax_slot(void) { return g_snesmax_slot; }
EMSCRIPTEN_KEEPALIVE int a2web_vidhd_slot(void) { return g_vidhd_enabled ? g_vidhd_slot : 0; }
EMSCRIPTEN_KEEPALIVE int a2web_softcard_slot(void) { return g_softcard_slot; }
EMSCRIPTEN_KEEPALIVE int a2web_z80_active(void) { return softcard_z80_active(); }
EMSCRIPTEN_KEEPALIVE int a2web_z80_pc(void) { return softcard_z80_cpu()->pc; }
EMSCRIPTEN_KEEPALIVE int a2web_z80_reg(int reg) {
	z80 *z = softcard_z80_cpu();
	switch (reg) {
	case 0: return z->a; case 1: return z->f; case 2: return z->b; case 3: return z->c;
	case 4: return z->d; case 5: return z->e; case 6: return z->h; case 7: return z->l;
	case 8: return z->ix; case 9: return z->iy; case 10: return z->sp; case 11: return z->pc;
	case 12: return z->i; case 13: return z->r; case 14: return z->iff1; case 15: return z->iff2;
	case 16: return z->im; case 17: return z->halted;
	}
	return -1;
}
EMSCRIPTEN_KEEPALIVE void a2web_z80_set_reg(int reg, int value) {
	z80 *z = softcard_z80_cpu();
	uint16_t v = (uint16_t)value;
	switch (reg) {
	case 0: z->a = (uint8_t)v; break; case 1: z->f = (uint8_t)v; break;
	case 2: z->b = (uint8_t)v; break; case 3: z->c = (uint8_t)v; break;
	case 4: z->d = (uint8_t)v; break; case 5: z->e = (uint8_t)v; break;
	case 6: z->h = (uint8_t)v; break; case 7: z->l = (uint8_t)v; break;
	case 8: z->ix = v; break; case 9: z->iy = v; break; case 10: z->sp = v; break;
	case 11: z->pc = v; break; case 12: z->i = (uint8_t)v; break; case 13: z->r = (uint8_t)v; break;
	case 14: z->iff1 = (uint8_t)v; break; case 15: z->iff2 = (uint8_t)v; break;
	case 16: z->im = (uint8_t)v; break; case 17: z->halted = (uint8_t)v; break;
	}
}
extern void writeMemSlow(uint16_t address, uint8_t value);
EMSCRIPTEN_KEEPALIVE void a2web_z80_mem_write(int address, int value) {
	writeMemSlow(softcard_translate((uint16_t)address), (uint8_t)value);
}
EMSCRIPTEN_KEEPALIVE int a2web_z80_step(void) { return softcard_z80_step(); }
EMSCRIPTEN_KEEPALIVE int a2web_shr_active(void) { return vidhd_shr_active(); }
EMSCRIPTEN_KEEPALIVE int a2web_vidhd_newvideo(void) { return g_vidhd_newvideo; }
EMSCRIPTEN_KEEPALIVE int a2web_apple_width(void) { return vidhd_shr_active() && a2_aux_ram() ? AW_SHR_W : AW_W; }
EMSCRIPTEN_KEEPALIVE int a2web_apple_height(void) { return vidhd_shr_active() && a2_aux_ram() ? AW_SHR_H : AW_H; }
EMSCRIPTEN_KEEPALIVE int a2web_mockingboard_count(void) { return mockingboard_slot_count(); }
EMSCRIPTEN_KEEPALIVE int a2web_mockingboard_slot(int index) { return mockingboard_slot_at(index); }
EMSCRIPTEN_KEEPALIVE int a2web_mockingboard_irq(void) { return mockingboard_irq(); }
EMSCRIPTEN_KEEPALIVE void a2web_mockingboard_write_reg(int slot, int offset, int value) {
	mockingboard_write(slot, offset, (uint8_t)value);
}
EMSCRIPTEN_KEEPALIVE int a2web_mockingboard_read_reg(int slot, int offset) {
	return mockingboard_read(slot, offset);
}
EMSCRIPTEN_KEEPALIVE void a2web_mockingboard_advance(unsigned int cycles) {
	mockingboard_advance(cycles);
}
EMSCRIPTEN_KEEPALIVE int a2web_diskii_enabled(void) { return g_diskii_enabled; }
EMSCRIPTEN_KEEPALIVE int a2web_ssc_slot(void) { return g_ssc_slot; }
EMSCRIPTEN_KEEPALIVE int a2web_ssc_have_rom(void) { return ssc_have_rom(); }
EMSCRIPTEN_KEEPALIVE int a2web_ssc_expansion_active(void) { return ssc_expansion_active(); }
EMSCRIPTEN_KEEPALIVE int a2web_cpu_pc(void) {
	Puce6502State st; puce6502GetState(&st); return st.pc;
}
EMSCRIPTEN_KEEPALIVE int a2web_ram_read(int address) {
	if (address < 0 || address >= 0xC000) return -1;   /* main RAM below $C000 only */
	return ram[address];
}
EMSCRIPTEN_KEEPALIVE int a2web_printer_size(void) { return (int)ssc_printer_size(); }
EMSCRIPTEN_KEEPALIVE uint8_t *a2web_printer_buffer(void) {
	return (uint8_t *)ssc_printer_data();
}
EMSCRIPTEN_KEEPALIVE void a2web_printer_clear(void) { ssc_printer_clear(); }
EMSCRIPTEN_KEEPALIVE int a2web_mockingboard_audio_peak(int frames) {
	static int16_t probe[4096 * 2];
	if (frames < 1) frames = 1;
	if (frames > 4096) frames = 4096;
	memset(probe, 0, (size_t)frames * 2 * sizeof probe[0]);
	mockingboard_mix(probe, frames, 48828.125);
	int peak = 0;
	for (int i = 0; i < frames * 2; i++) {
		int v = probe[i] < 0 ? -probe[i] : probe[i];
		if (v > peak) peak = v;
	}
	return peak;
}
extern uint8_t readMemSlow(uint16_t address);
extern void writeMemSlow(uint16_t address, uint8_t value);
EMSCRIPTEN_KEEPALIVE int a2web_bus_read(int address) {
	return readMemSlow((uint16_t)address);
}
EMSCRIPTEN_KEEPALIVE void a2web_bus_write(int address, int value) {
	writeMemSlow((uint16_t)address, (uint8_t)value);
}
static void cycle_budget_reset(void);
/* Save/load the core's R6S1 machine snapshot (CPU, RAM, language-card banks,
 * IIe switches, floppy state) plus an appended VERA live-state blob (VRAM,
 * palette, layers, sprites, FX, raster/FX timing, PSG/PCM, SPI) and the
 * Mockingboard 6522/AY tail.  The path lives in MEMFS; JS handles the .sav
 * download/upload and localStorage copy.  Old R6S1 files without the VERA
 * tail and R6S2 files without the Mockingboard tail still load. */
#define A2WEB_R6S1_BASE_BYTES (16L + (long)RAMSIZE + (long)LGCSIZE + (long)BK2SIZE + 4L + \
	2L * ((long)sizeof disk[0].filename + 6L) + 2L)
#define A2WEB_VERA_TAIL_BYTES 137406L
#define A2WEB_MB_TAIL_OFFSET (A2WEB_R6S1_BASE_BYTES + A2WEB_VERA_TAIL_BYTES)
EMSCRIPTEN_KEEPALIVE int a2web_save_state(const char *path) {
	int rc = reinetteSaveState(path);
	if (rc) return rc;
	rc = vc_save_snapshot(path);
	if (rc) return rc;
	return mockingboard_save_snapshot(path);
}
EMSCRIPTEN_KEEPALIVE int a2web_load_state(const char *path) {
	int rc = reinetteLoadState(path);
	if (rc) return rc;
	int vr = vc_load_snapshot_from(path, A2WEB_R6S1_BASE_BYTES);
	if (vr < 0) return vr;
	int mb = mockingboard_load_snapshot_from(path, A2WEB_MB_TAIL_OFFSET);
	if (mb < 0) return mb;
	if (mb == 0) mockingboard_reset(ticks);
	else mockingboard_resync(ticks);
	/* ticks just went backwards to the saved cycle: re-anchor VERA time and
	 * restart the Apple-speaker timeline at restored ticks; VERA audio ring
	 * was reset inside the restore and JS resets its own ring after Load. */
	a2_vera_resync();
	a2_nsc_resync();
	/* Do not carry a stale YM2151 busy/timer deadline from future ticks into
	 * the restored CPU timeline; reset the FM chip so busy reads and timers
	 * restart from the restored state. */
	ym_init(g_ym_enabled);
	ym_audio_on();
	spk_base_tick = ticks;
	spk_sample_cycle = 0.0;
	spk_hw_state = spk_play_state = 0;
	spk_ev_w = spk_ev_r = 0;
	spk_have_event = 0;
	spk_last_event_cycle = 0.0;
	cycle_budget_reset();
	return 0;
}

/* ---------------------------------------------------------------- input */
/* The Apple II key code for KeyboardEvent.code, with the same table as
 * reinette.c.  NumPad 1/3/5/2 drive paddles 0/1 like the SDL keypad keys. */
static int apple_code_for(const char *code, int ctrl, int shift) {
	if (code[0] == 'K' && code[1] == 'e' && code[2] == 'y' && code[3] >= 'A' && code[3] <= 'Z' && code[4] == 0) {
		int i = code[3] - 'A';
		if (ctrl) {
			if (shift) {                       /* reinette.c: Ctrl+Shift M/N/P are different codes */
				int u = code[3] - 'A';
				if (u == 'M' - 'A') return 0x9D;
				if (u == 'N' - 'A') return 0x9E;
				if (u == 'P' - 'A') return 0x80;
			}
			return 0x81 + i;
		}
		return 0xC1 + i;
	}
	if (!strncmp(code, "Digit", 5) && code[5] >= '0' && code[5] <= '9' && code[6] == 0) {
		static const uint8_t plain[10] = { 0xB0, 0xB1, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xB8, 0xB9 };
		static const uint8_t shifted[10] = { 0xA9, 0xA1, 0xC0, 0xA3, 0xA4, 0xA5, 0xDE, 0xA6, 0xAA, 0xA8 };
		int i = code[5] - '0';
		return shift ? shifted[i] : plain[i];
	}
	if (!strcmp(code, "Backspace"))   return ctrl ? 0xDF : 0x88;
	if (!strcmp(code, "BracketLeft")) return ctrl ? 0x9B : 0xDB;
	if (!strcmp(code, "Backslash"))   return ctrl ? 0x9C : 0xDC;
	if (!strcmp(code, "BracketRight"))return ctrl ? 0x9D : 0xDD;
	if (!strcmp(code, "Quote"))       return shift ? 0xA2 : 0xA7;
	if (!strcmp(code, "Equal"))       return shift ? 0xAB : 0xBD;
	if (!strcmp(code, "Semicolon"))   return shift ? 0xBA : 0xBB;
	if (!strcmp(code, "Comma"))       return shift ? 0xBC : 0xAC;
	if (!strcmp(code, "Period"))      return shift ? 0xBE : 0xAE;
	if (!strcmp(code, "Slash"))       return shift ? 0xBF : 0xAF;
	if (!strcmp(code, "Minus"))       return shift ? 0xDF : 0xAD;
	if (!strcmp(code, "Backquote"))   return shift ? 0xFE : 0xE0;
	if (!strcmp(code, "ArrowLeft"))   return 0x88;
	if (!strcmp(code, "ArrowRight"))  return 0x95;
	if (!strcmp(code, "ArrowUp"))     return 0x8B;
	if (!strcmp(code, "ArrowDown"))   return 0x8A;
	if (!strcmp(code, "Space"))       return 0xA0;
	if (!strcmp(code, "Escape"))      return 0x9B;
	if (!strcmp(code, "Enter") || !strcmp(code, "NumpadEnter")) return 0x8D;
	return -1;
}

EMSCRIPTEN_KEEPALIVE void a2web_key(const char *code, int down, int ctrl, int shift, int alt) {
	PB0 = alt   ? 0xFF : 0x00;                       /* open/closed apple / shift push buttons */
	PB1 = ctrl  ? 0xFF : 0x00;
	PB2 = shift ? 0xFF : 0x00;

	/* numerical keypad = joystick paddles (the SDL keysym KP_1/KP_3/KP_5/KP_2) */
	if (!strcmp(code, "Numpad1")) { if (down) { GCD[0] = -1; GCA[0] = 1; } else { GCD[0] =  1; GCA[0] = 0; } return; }
	if (!strcmp(code, "Numpad3")) { if (down) { GCD[0] =  1; GCA[0] = 1; } else { GCD[0] = -1; GCA[0] = 0; } return; }
	if (!strcmp(code, "Numpad5")) { if (down) { GCD[1] = -1; GCA[1] = 1; } else { GCD[1] =  1; GCA[1] = 0; } return; }
	if (!strcmp(code, "Numpad2")) { if (down) { GCD[1] =  1; GCA[1] = 1; } else { GCD[1] = -1; GCA[1] = 0; } return; }

	if (down) {
		int k = apple_code_for(code, ctrl, shift);
		if (k >= 0) KBD = (uint8_t)k;
	}
}

EMSCRIPTEN_KEEPALIVE void a2web_anykey(int down) { g_kbdDown = down ? 0x80 : 0; }
EMSCRIPTEN_KEEPALIVE int a2web_mouse_on(void) { return mouse_on() ? 1 : 0; }   /* the card is enabled: UI may hide the host cursor */
EMSCRIPTEN_KEEPALIVE void a2web_mouse_move(int dx, int dy) { mouse_move_rel(dx, dy); }
EMSCRIPTEN_KEEPALIVE void a2web_mouse_move_abs(int x, int y, int w, int h) { mouse_move_abs(x, y, w, h); }
EMSCRIPTEN_KEEPALIVE void a2web_mouse_button(int down) { mouse_button(down ? 1 : 0); }

/* gamepads (optional JS support): paddle 0..255 and push buttons */
EMSCRIPTEN_KEEPALIVE void a2web_paddle(int pdl, int value) {
	if (pdl < 0 || pdl > 3) return;
	if (value < 0) value = 0; else if (value > 255) value = 255;
	GCP[pdl] = (float)value;
}
EMSCRIPTEN_KEEPALIVE void a2web_pushbutton(int bt, int down) {
	if (bt == 0) PB0 = down ? 0xFF : 0x00;
	else if (bt == 1) PB1 = down ? 0xFF : 0x00;
	else if (bt == 2) PB2 = down ? 0xFF : 0x00;
}

/* ------------------------------------------------------------ pacing / loop */
static double last_ms, cycle_budget;
static void web_step(void);
static void cycle_budget_reset(void);

/* --------------------------------------------------------------- controls */
EMSCRIPTEN_KEEPALIVE void a2web_set_paused(int p) {
	web_paused = p ? 1 : 0;
	cycle_budget_reset();
}
EMSCRIPTEN_KEEPALIVE void a2web_set_speed(int mhz) {
	web_speed = (mhz == 2 || mhz == 4) ? mhz : 1;
}
EMSCRIPTEN_KEEPALIVE void a2web_reset(void) {
	a2_reset();
	cycle_budget_reset();
}

/* F12 Reboot: cold boot, like power cycling.  Clear RAM/language card/IIe aux
 * banks, reset the drives' head/motor state, power-cycle the VERA registers
 * (keeping the allocated framebuffer pointer) and its VRAM, reset the YM2151,
 * then let a2_reset put the CPU through the ROM reset vector. */
EMSCRIPTEN_KEEPALIVE void a2web_cold_boot(void) {
	memset(ram, 0, sizeof ram);
	memset(lgc, 0, sizeof lgc);
	memset(bk2, 0, sizeof bk2);
	curDrv = 0;
	for (int d = 0; d < 2; d++) {
		disk[d].motorOn = false;
		disk[d].writeMode = false;
		disk[d].track = 0;
		disk[d].nibble = 0;
	}
	uint32_t *fb = g_vera.framebuffer;
	vc_init(&g_vera);
	g_vera.framebuffer = fb;
	memset(vc_vram(), 0, VC_VRAM_SIZE);
	vc_palette_dirty();
	ym_init(g_ym_enabled);
	ym_audio_on();
	a2_reset();
	ram[0x4D] = 0xAA;                               /* same power-on guards as the frontend setup */
	ram[0xD0] = 0xAA;
	fetchSyncAll();
	spk_base_tick = ticks;                          /* restart the speaker event timeline */
	spk_sample_cycle = 0.0;
	spk_hw_state = spk_play_state = 0;
	spk_ev_w = spk_ev_r = 0;
	spk_have_event = 0;
	spk_last_event_cycle = 0.0;
	cycle_budget_reset();
}

static void web_step(void) {
	double now = emscripten_get_now();
	double elapsed = now - last_ms;
	last_ms = now;
	if (!web_paused) {
		if (elapsed < 0.0) elapsed = 0.0;
		double want = elapsed * A2_CPU_HZ_NUM / 1000.0;
		double mult = web_speed > 1 ? (double)web_speed : 1.0;
		want *= mult;
		if (want > 17050.0 * mult) want = 17050.0 * mult;   /* no long catch-up after a hidden tab */
		cycle_budget += want;
		while (cycle_budget > 0.0) {
			unsigned int before = ticks;
			cpu_vera_step();
			unsigned int d = ticks - before;
			cycle_budget -= (double)d;
			if (d == 0) break;
		}
		/* disk ][ access accelerator, as in reinette.c: run a lot of VERA time
		   while the floppy motor is on (it also keeps the VERA raster going) */
		while (disk[curDrv].motorOn && ++disk_tries)
			for (int vs = 0; vs < 5000; vs += 32) cpu_vera_step();
	} else {
		cycle_budget = 0.0;
	}

	render_apple();
	render_vera();
	web_frames++;

	EM_ASM({
		if (typeof A2WebUI !== "undefined" && A2WebUI.onFrame)
			A2WebUI.onFrame($0, $1);
	}, apple_dirty, g_vera.frame_count);
}

static void cycle_budget_reset(void) {
	last_ms = emscripten_get_now();
	cycle_budget = 0.0;
}

/* --------------------------------------------------------------- setup */
static int read_rom(const char *path, uint8_t *dst, size_t n) {
	FILE *f = fopen(path, "rb");
	if (!f) { fprintf(stderr, "a2web: cannot open %s\n", path); return 0; }
	size_t got = fread(dst, 1, n, f);
	fclose(f);
	if (got != n) { fprintf(stderr, "a2web: %s must be %zu bytes (got %zu)\n", path, n, got); return 0; }
	return 1;
}

static const char *opt_arg(int argc, char **argv, int *i, const char *name) {
	if (!strcmp(argv[*i], name)) {
		if (*i + 1 >= argc) { fprintf(stderr, "a2web: %s needs a value\n", name); return NULL; }
		return argv[++(*i)];
	}
	return NULL;
}

static void set_env_num(const char *name, int v) {
	char b[32]; snprintf(b, sizeof b, "%d", v);
	setenv(name, b, 1);
}

int main(int argc, char **argv) {
	/* No implicit hard disk: the bundled page passes --hd /BEVERAGE.hdv, while
	   the generic page may boot from ROM only or mount a user-selected image. */
	const char *model = "iiee", *aux = "64K", *hd = NULL;
	const char *disk1 = NULL, *disk2 = NULL, *sdcard = NULL;
	const char *vera_card = NULL, *vera_fw = NULL, *vera_renderer = NULL, *rbl_image = NULL;
	int mouse_slot = 5, vera_slot = 4, vera_slot_given = 0, speed = 1;
	int vera_card_given = 0, veraqd = 0, ym_opt = -1, vera_irq = -1, snesmax_slot = -1;
	int mb_slots[MOCKINGBOARD_MAX_CARDS] = { 0, 0 }, mb_count = 0;
	int ssc_slot = 0;
	int vidhd_enabled = 0, softcard_slot = 0;
	const char *ssc_rom = NULL;
	(void)argc; (void)argv;
	for (int i = 1; i < argc; i++) {
		const char *a = argv[i], *v;
		if ((v = opt_arg(argc, argv, &i, "--model"))) model = v;
		else if ((v = opt_arg(argc, argv, &i, "--aux"))) aux = v;
		else if ((v = opt_arg(argc, argv, &i, "--hd"))) hd = v;
		else if ((v = opt_arg(argc, argv, &i, "--disk1"))) disk1 = v;
		else if ((v = opt_arg(argc, argv, &i, "--disk2"))) disk2 = v;
		else if ((v = opt_arg(argc, argv, &i, "--sdcard"))) sdcard = v;
		else if ((v = opt_arg(argc, argv, &i, "--mouse"))) mouse_slot = atoi(v);
		else if ((v = opt_arg(argc, argv, &i, "--vera-slot")) || (v = opt_arg(argc, argv, &i, "--veraqd-slot"))) {
			vera_slot = atoi(v); vera_slot_given = 1;
		}
		else if ((v = opt_arg(argc, argv, &i, "--vera-card"))) { vera_card = v; vera_card_given = 1; }
		else if (!strcmp(a, "--veraqd")) veraqd = 1;
		else if ((v = opt_arg(argc, argv, &i, "--vera-fw")) || (v = opt_arg(argc, argv, &i, "--veraqd-fw"))) vera_fw = v;
		else if ((v = opt_arg(argc, argv, &i, "--vera-renderer")) || (v = opt_arg(argc, argv, &i, "--veraqd-renderer"))) vera_renderer = v;
		else if ((v = opt_arg(argc, argv, &i, "--vera-irq")) || (v = opt_arg(argc, argv, &i, "--veraqd-irq"))) {
			if (!strcmp(v, "on")) vera_irq = 1;
			else if (!strcmp(v, "off")) vera_irq = 0;
			else { fprintf(stderr, "a2web: --vera-irq on|off\n"); return 2; }
		}
		else if ((v = opt_arg(argc, argv, &i, "--ym"))) {
			if (!strcmp(v, "on")) ym_opt = 1;
			else if (!strcmp(v, "off")) ym_opt = 0;
			else { fprintf(stderr, "a2web: --ym on|off\n"); return 2; }
		}
		else if ((v = opt_arg(argc, argv, &i, "--rbl-image"))) rbl_image = v;
		else if ((v = opt_arg(argc, argv, &i, "--mockingboard"))) {
			char list[64]; strncpy(list, v, sizeof list - 1); list[sizeof list - 1] = '\0';
			char *tok = strtok(list, ", \t");
			while (tok) {
				int slot = atoi(tok);
				if (slot < 1 || slot > 7) { fprintf(stderr, "a2web: --mockingboard slot must be 1-7\n"); return 2; }
				int dup = 0;
				for (int k = 0; k < mb_count; k++) if (mb_slots[k] == slot) dup = 1;
				if (!dup) {
					if (mb_count >= MOCKINGBOARD_MAX_CARDS) {
						fprintf(stderr, "a2web: at most %d Mockingboard cards are supported\n", MOCKINGBOARD_MAX_CARDS);
						return 2;
					}
					mb_slots[mb_count++] = slot;
				}
				tok = strtok(NULL, ", \t");
			}
		}
		else if ((v = opt_arg(argc, argv, &i, "--disk-ii"))) {
			if (!strcmp(v, "off")) g_diskii_enabled = 0;
			else if (!strcmp(v, "on")) g_diskii_enabled = 1;
			else { fprintf(stderr, "a2web: --disk-ii on|off\n"); return 2; }
		}
		else if (!strcmp(a, "--vidhd")) vidhd_enabled = 1;
		else if ((v = opt_arg(argc, argv, &i, "--softcard"))) softcard_slot = atoi(v);
		else if ((v = opt_arg(argc, argv, &i, "--ssc"))) ssc_slot = atoi(v);
		else if ((v = opt_arg(argc, argv, &i, "--ssc-rom"))) ssc_rom = v;
		else if ((v = opt_arg(argc, argv, &i, "--snesmax"))) snesmax_slot = atoi(v);
		else if ((v = opt_arg(argc, argv, &i, "--speed"))) speed = atoi(v) == 4 ? 4 : atoi(v) == 2 ? 2 : 1;
		else if (!strcmp(a, "--warp")) speed = 4;
		else if (a[0] == '-' && a[1] == '-') {
			fprintf(stderr, "a2web: unknown option %s\n", a); return 2;
		} else { disk1 = a; }
	}

	/* Board selection: the A2VERA (default), the RBL-A2 VERA card (VERA + Slinky
	   RAM disk + ProDOS slot ROM) or the VERAQD (qd bitstream QuickDraw board).
	   The three are mutually exclusive; only the A2VERA has a YM2151. */
	if (vera_card && strcmp(vera_card, "a2vera") && strcmp(vera_card, "rbl")) {
		fprintf(stderr, "a2web: --vera-card a2vera|rbl\n"); return 2;
	}
	if (veraqd && vera_card_given) {
		fprintf(stderr, "a2web: --veraqd and --vera-card are exclusive boards\n"); return 2;
	}
	if (rbl_image && !(vera_card && !strcmp(vera_card, "rbl"))) {
		fprintf(stderr, "a2web: --rbl-image needs --vera-card rbl\n"); return 2;
	}
	if (ym_opt == 1 && (veraqd || (vera_card && !strcmp(vera_card, "rbl")))) {
		fprintf(stderr, "a2web: RBL-A2 / VERAQD have no YM2151; use --ym off\n"); return 2;
	}
	if (vera_renderer && vc_renderer_parse(vera_renderer) < 0) {
		fprintf(stderr, "a2web: --vera-renderer exact|fast|auto\n"); return 2;
	}
	if (snesmax_slot >= 0 && snesmax_slot > 7) {
		fprintf(stderr, "a2web: --snesmax slot must be 1-7\n"); return 2;
	}
	if (ssc_slot < 0 || ssc_slot > 7) {
		fprintf(stderr, "a2web: --ssc slot must be 1-7\n"); return 2;
	}
	if (softcard_slot && softcard_slot != 2 && softcard_slot != 4) {
		fprintf(stderr, "a2web: --softcard slot must be 2 or 4\n"); return 2;
	}

	init_palette();
	int md = !strcmp(model, "iiee") ? 2 : !strcmp(model, "iie") ? 1 : 0;
	if (md == 0 && strcmp(model, "ii+") != 0) { fprintf(stderr, "a2web: --model ii+|iie|iiee\n"); return 2; }

	/* The II+ fonts are only the fallback for the II+ text renderer; an enhanced
	   IIe takes its glyphs from the video ROM (342-0265), so the bundled page
	   need not carry the BMP fonts under /assets at all. */
	if (md == 0 && (!load_bmp_font("/assets/font-normal.bmp", font_norm) ||
	                !load_bmp_font("/assets/font-reverse.bmp", font_rev))) {
		fprintf(stderr, "a2web: cannot load the II+ fonts from /assets\n");
		return 2;
	}

	/* ROMs (the same files the native binary reads from rom/).  appleII+.rom is
	   loaded only for --model ii+: the IIe modes replace the whole 12 KB rom[]
	   with the IIe pair, so BEVERAGE/A2OS (enhanced IIe) does not need it. */
	if (!read_rom("/rom/diskII.rom", sl6, SL6SIZE)) return 2;
	if (md == 0 && !read_rom("/rom/appleII+.rom", rom, ROMSIZE)) return 2;
	mouse_set_rom_dir("/rom");
	ssc_set_rom_dir("/rom");

	if (md && !a2_load_iie_roms("/rom", md == 2)) {
		fprintf(stderr, "a2web: IIe ROMs (342-030x / 342-013x) not found in /rom\n"); return 2;
	}
	if (md == 2) g_cpu = 2;                          /* 65C02 */
	g_phantom = md == 2 ? 3 : 1;                    /* 65C02 phantom / NMOS dummy reads */
	have_iie_font = 0;
	if (md) {
		uint8_t vrom[0x800];
		if (!a2_load_iie_video_rom("/rom", md == 2, vrom)) {
			fprintf(stderr, "a2web: IIe video ROM (342-0265 / 342-0133) not found in /rom\n");
			return 2;
		}
		for (int c = 0; c < 256; c++)
			for (int y = 0; y < 8; y++) iie_font[c][y] = vrom[c * 8 + y];
		have_iie_font = 1;
	}
	if (!a2_set_aux(aux)) { fprintf(stderr, "a2web: --aux %s: use 0, 64K, 512K, 1M, 4M, 8M or RAM2E\n", aux); return 2; }
	if (!md) g_iie_aux = g_ram2e = 0;

	set_env_num("A2_MOUSE", mouse_slot);
	if (vera_slot_given) set_env_num("A2_VERA_SLOT", vera_slot);
	setenv("A2_NSC_FILE", "/nsc-clock.txt", 1);     /* JS writes the host's wall-clock time there */
	/* Board/VERA environment is read by vera_bus_init(); an explicit flag wins. */
	if (vera_card) setenv("A2_VERA_CARD", vera_card, 1);
	if (veraqd) setenv("A2_VERAQD", "1", 1);
	if (vera_fw) { setenv("A2_VERAQD_FW", vera_fw, 1); setenv("A2_VERA_FW", vera_fw, 1); }
	if (vera_renderer) setenv("A2_VERA_RENDERER", vera_renderer, 1);
	if (vera_irq >= 0) set_env_num("A2_VERA_IRQ", vera_irq);
	if (ym_opt >= 0) set_env_num("A2_YM", ym_opt);
	if (snesmax_slot >= 0) set_env_num("A2_SNESMAX", snesmax_slot);
	if (ssc_slot > 0) set_env_num("A2_SSC", ssc_slot); else setenv("A2_SSC", "", 1);
	if (ssc_rom) setenv("A2_SSC_ROM", ssc_rom, 1);
	if (vidhd_enabled) setenv("A2_VIDHD", "1", 1);
	if (softcard_slot) set_env_num("A2_SOFTCARD", softcard_slot);
	if (mb_count) {
		char spec[32]; spec[0] = '\0';
		for (int k = 0; k < mb_count; k++) {
			char one[16]; snprintf(one, sizeof one, "%s%d", k ? "," : "", mb_slots[k]);
			strncat(spec, one, sizeof spec - strlen(spec) - 1);
		}
		setenv("A2_MOCKINGBOARD", spec, 1);
	} else {
		setenv("A2_MOCKINGBOARD", "", 1);
	}

	vera_bus_init();
	if (vera_slot_given) {
		if (vera_slot >= 1 && vera_slot <= 7) { g_vera_base = 0xC000 + vera_slot * 0x100; vera_slot_check(); }
		else if (vera_slot == 0) g_vera_enabled = 0;
	}
	/* RBL-A2 RAM disk image: vera_card_set() already formatted an empty /SLINKY;
	   a supplied image replaces it (256 KB; shorter images are zero-padded). */
	if (rbl_image) {
		FILE *f = fopen(rbl_image, "rb");
		if (!f) { fprintf(stderr, "a2web: cannot open RBL image %s\n", rbl_image); return 2; }
		memset(g_rbl_mem, 0, RBL_MEM_SIZE);
		size_t got = fread(g_rbl_mem, 1, RBL_MEM_SIZE, f);
		fclose(f);
		if (got == 0) { fprintf(stderr, "a2web: RBL image %s is empty\n", rbl_image); return 2; }
		if (got < RBL_MEM_SIZE)
			fprintf(stderr, "a2web: warning: RBL image %s is %zu bytes; zero-padded to 256 KB\n", rbl_image, got);
	}
	if (sdcard && !sdcard_attach(sdcard)) { fprintf(stderr, "a2web: cannot use SD card image %s\n", sdcard); return 2; }

	if (hd && !insertHardDisk((char *)hd)) { fprintf(stderr, "a2web: cannot open %s\n", hd); return 2; }
	if (disk1 && !insertFloppy(NULL, (char *)disk1, 0)) { fprintf(stderr, "a2web: bad disk image %s\n", disk1); return 2; }
	if (disk2 && !insertFloppy(NULL, (char *)disk2, 1)) { fprintf(stderr, "a2web: bad disk image %s\n", disk2); return 2; }
	if (mouse_slot_check("a2web")) return 2;

	a2_speaker_hook = speaker_tick;
	ym_audio_on();                                  /* YM2151 samples from now on */

	a2_reset();
	ram[0x4D] = 0xAA;                               /* the native GUI's guards (Joust / Planetoids) */
	ram[0xD0] = 0xAA;
	fetchSyncAll();

	spk_base_tick = ticks;
	spk_sample_cycle = 0.0;
	spk_hw_state = spk_play_state = 0;
	spk_have_event = 0;
	spk_last_event_cycle = 0.0;
	spk_ev_w = spk_ev_r = 0;
	web_speed = speed;

	cycle_budget_reset();
	emscripten_set_main_loop(web_step, 0, 1);
	return 0;
}
