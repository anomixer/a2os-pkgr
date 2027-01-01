/* cover-art.mjs -- compose the A2OS GIF cover frames.
 *
 * Frame order (640x480 logical screen, per-frame delays in 1/100 s):
 *   1. BEVERAGE landing-page live park preview, DAY
 *   2. BEVERAGE landing-page live park preview, NIGHT   (captured 320x170 PNGs)
 *   3. original VERA screenshot, DAY
 *   4. original VERA screenshot, NIGHT
 *   5. instruction card: "- A2OS + BEVERAGE -" / "Rename this gif to html" /
 *      "Then open it on browser" / "to play."
 *
 * Captions and the card use the Apple IIe character ROM (342-0265.rom, bit
 * clear = lit), so the lettering matches the emulator's text screen.  The
 * park frames have gradient skies (~1,500 colours); the GIF encoder quantizes
 * each frame's local palette, while the two screenshots keep their exact
 * palettes.
 */

import fs from "node:fs";
import { decodePngRgb, encodeAnimatedGif, addCharsetComment } from "./gif-polyglot.mjs";

const W = 640, H = 480;

const C = {
	bg: [7, 8, 18],
	white: [242, 246, 255],
	pale: [217, 226, 242],
	muted: [135, 149, 173],
	line: [37, 48, 68],
	cyan: [57, 213, 255],
	pink: [255, 62, 165],
	amber: [255, 209, 102]
};

function fillRect(buf, x, y, w, h, col) {
	for (let yy = y; yy < y + h; yy++) {
		let o = (yy * W + x) * 3;
		for (let xx = 0; xx < w; xx++) {
			buf[o++] = col[0];
			buf[o++] = col[1];
			buf[o++] = col[2];
		}
	}
}

function newFrame() {
	const b = Buffer.alloc(W * H * 3);
	fillRect(b, 0, 0, W, H, C.bg);
	return b;
}

/* Apple IIe screen-code mapping for the glyphs the cover needs. */
function glyphCode(ch) {
	if (ch === " ") return 0xA0;
	if (ch === "-") return 0xAD;
	if (ch === "+") return 0xAB;
	if (ch === ".") return 0xAE;
	if (ch >= "0" && ch <= "9") return 0xB0 + (ch.charCodeAt(0) - 48);
	if (ch >= "A" && ch <= "Z") return 0xC1 + (ch.charCodeAt(0) - 65);
	if (ch >= "a" && ch <= "z") return 0xE1 + (ch.charCodeAt(0) - 97);
	throw new Error("cover-art: no Apple IIe glyph for " + JSON.stringify(ch));
}

/* draw text with 7x8 glyphs at integer scale; returns the drawn width in pixels */
function drawText(buf, vrom, text, x, y, scale, colorAt) {
	let cx = x;
	for (let n = 0; n < text.length; n++) {
		const code = glyphCode(text[n]);
		const col = typeof colorAt === "function" ? colorAt(n, text[n]) : colorAt;
		for (let gy = 0; gy < 8; gy++) {
			const row = vrom[code * 8 + gy];
			for (let gx = 0; gx < 7; gx++) {
				if ((row >> gx) & 1) continue;          /* bit clear = lit on the IIe */
				for (let dy = 0; dy < scale; dy++) {
					let o = ((y + gy * scale + dy) * W + x + (n * 7 + gx) * scale) * 3;
					for (let dx = 0; dx < scale; dx++) {
						buf[o++] = col[0];
						buf[o++] = col[1];
						buf[o++] = col[2];
					}
				}
			}
		}
		cx += 7 * scale;
	}
	return cx - x;
}

function drawTextCentered(buf, vrom, text, y, scale, colorAt) {
	const width = text.length * 7 * scale;
	return drawText(buf, vrom, text, Math.floor((W - width) / 2), y, scale, colorAt);
}

function upscale2x(src, buf, dstX, dstY) {
	for (let sy = 0; sy < src.h; sy++) {
		for (let sx = 0; sx < src.w; sx++) {
			const i = (sy * src.w + sx) * 3;
			const col = [src.data[i], src.data[i + 1], src.data[i + 2]];
			const x = dstX + sx * 2, y = dstY + sy * 2;
			fillRect(buf, x, y, 2, 2, col);
		}
	}
}

function parkFrame(park, vrom, caption, accent, captionColor) {
	const buf = newFrame();
	drawTextCentered(buf, vrom, "LIVE PIXEL PREVIEW", 14, 2, C.muted);
	fillRect(buf, 0, 48, W, 1, accent);
	upscale2x(park, buf, 0, 50);
	fillRect(buf, 0, 390, W, 1, accent);
	drawTextCentered(buf, vrom, caption, 414, 2, captionColor);
	return buf;
}

function instructionFrame(vrom) {
	const buf = newFrame();
	const bulbs = [C.cyan, C.pink, C.amber];
	/* marquee bulb rows, echoing the BEVERAGE Theme Park banner */
	for (let i = 0; i < 40; i++) {
		const x = 60 + i * 13;
		fillRect(buf, x, 42, 5, 4, bulbs[i % bulbs.length]);
		fillRect(buf, x, 440, 5, 4, bulbs[(i + 1) % bulbs.length]);
	}
	fillRect(buf, 0, 30, W, 1, C.line);
	fillRect(buf, 0, 452, W, 1, C.line);

	const title = "- A2OS + BEVERAGE -";
	drawTextCentered(buf, vrom, title, 126, 3, (i) => {
		if (i >= 2 && i <= 3) return C.cyan;        /* A2 */
		if (i >= 4 && i <= 7) return C.pink;        /* VERA */
		if (i >= 8 && i <= 9) return C.amber;       /* OS */
		if (i >= 13 && i <= 20) return C.amber;     /* BEVERAGE */
		return C.white;
	});

	fillRect(buf, 100, 184, 140, 2, C.cyan);
	fillRect(buf, 250, 184, 140, 2, C.pink);
	fillRect(buf, 390, 184, 140, 2, C.amber);

	const line2 = "Rename this gif to html";
	drawTextCentered(buf, vrom, line2, 214, 3, (i) => {
		if (i >= 12 && i <= 14) return C.pink;      /* gif */
		if (i >= 19 && i <= 22) return C.amber;     /* html */
		return C.white;
	});

	drawTextCentered(buf, vrom, "Then open it on browser", 286, 3, (i) =>
		(i >= 16 && i <= 22) ? C.cyan : C.pale);    /* browser */

	drawTextCentered(buf, vrom, "to play.", 332, 3, (i) =>
		(i >= 3 && i <= 7) ? C.amber : C.pale);     /* play. */

	return buf;
}

/* Build the full animated cover GIF: park day, park night, screenshot day,
 * screenshot night, instruction card. */
export function buildA2veraCover(opts) {
	const { parkDayPath, parkNightPath, shotDayPath, shotNightPath, vromPath } = opts;
	const vrom = fs.readFileSync(vromPath);
	if (vrom.length < 0x800) throw new Error("cover-art: " + vromPath + " must be the 2 KB IIe video ROM");
	const parkDay = decodePngRgb(fs.readFileSync(parkDayPath));
	const parkNight = decodePngRgb(fs.readFileSync(parkNightPath));
	const shotDay = decodePngRgb(fs.readFileSync(shotDayPath));
	const shotNight = decodePngRgb(fs.readFileSync(shotNightPath));

	if (parkDay.w !== 320 || parkDay.h !== 170 || parkNight.w !== 320 || parkNight.h !== 170)
		throw new Error("cover-art: park frames must be the landing page's 320x170 canvas");
	if (shotDay.w !== W || shotDay.h !== H || shotNight.w !== W || shotNight.h !== H)
		throw new Error("cover-art: BEVERAGE screenshots must be 640x480");

	const frames = [
		{ w: W, h: H, rgb: parkFrame(parkDay, vrom, "DAY - THE ENTERTAINER", C.cyan, C.amber), delay: 140 },
		{ w: W, h: H, rgb: parkFrame(parkNight, vrom, "NIGHT - OVER THE WAVES", C.pink, C.pink), delay: 140 },
		{ w: W, h: H, rgb: shotDay.data, delay: 180 },
		{ w: W, h: H, rgb: shotNight.data, delay: 180 },
		{ w: W, h: H, rgb: instructionFrame(vrom), delay: 320 }
	];
	return addCharsetComment(encodeAnimatedGif(frames, 140));
}
