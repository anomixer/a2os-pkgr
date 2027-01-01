/* gif-polyglot.mjs -- build the GIF half of the A2OS GIF+HTML polyglot.
 *
 * The GIF cover is an ordinary (animated) GIF89a image.  A comment extension
 * right after its global color table carries <meta charset="utf-8">; Chromium
 * reads the encoding declaration from the first 1024 bytes of the file, so
 * the HTML that starts after the GIF trailer is decoded as UTF-8 (without it
 * the binary GIF prefix makes the browser fall back to a legacy charset and
 * corrupts the embedded wasm).  GIF decoders skip the comment; HTML parsers
 * see the later markup as usual and the page's UI moves #app to <body> and
 * drops the binary-prefix text before boot.
 *
 * No external tool is needed: PNG decoding (8-bit RGB, filters 0-4) and the
 * GIF encoder (global palette, LZW, multi-frame, Netscape loop) are pure Node.
 */

import fs from "node:fs";
import zlib from "node:zlib";

/* --------------------------------------------------------------- PNG decode */
export function decodePngRgb(buf) {
	if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error("not a PNG");
	let off = 8, w = 0, h = 0, bit = 0, color = 0, interlace = 0;
	const idat = [];
	while (off + 8 <= buf.length) {
		const len = buf.readUInt32BE(off);
		const type = buf.toString("ascii", off + 4, off + 8);
		const data = buf.subarray(off + 8, off + 8 + len);
		if (type === "IHDR") {
			w = data.readUInt32BE(0); h = data.readUInt32BE(4);
			bit = data[8]; color = data[9]; interlace = data[12];
		} else if (type === "IDAT") idat.push(data);
		else if (type === "IEND") break;
		off += 12 + len;
	}
	if (bit !== 8 || (color !== 2 && color !== 6) || interlace !== 0)
		throw new Error("cover PNG must be 8-bit RGB/RGBA (no interlace)");
	const raw = zlib.inflateSync(Buffer.concat(idat));
	const bpp = color === 6 ? 4 : 3, stride = w * bpp;
	const out = Buffer.alloc(w * h * 3);
	let prev = Buffer.alloc(stride);
	for (let y = 0; y < h; y++) {
		const base = y * (stride + 1);
		const filter = raw[base];
		const row = raw.subarray(base + 1, base + 1 + stride);
		const cur = Buffer.alloc(stride);
		for (let x = 0; x < stride; x++) {
			const a = x >= bpp ? cur[x - bpp] : 0;
			const b = prev[x];
			const c = x >= bpp ? prev[x - bpp] : 0;
			let v = row[x];
			switch (filter) {
				case 0: break;
				case 1: v = (v + a) & 255; break;
				case 2: v = (v + b) & 255; break;
				case 3: v = (v + ((a + b) >> 1)) & 255; break;
				case 4: {
					const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
					const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
					v = (v + pr) & 255;
					break;
				}
				default: throw new Error("unknown PNG filter " + filter);
			}
			cur[x] = v;
		}
		for (let x = 0; x < w; x++) {
			out[(y * w + x) * 3] = cur[x * bpp];
			out[(y * w + x) * 3 + 1] = cur[x * bpp + 1];
			out[(y * w + x) * 3 + 2] = cur[x * bpp + 2];
		}
		prev = cur;
	}
	return { w, h, data: out };
}

/* ------------------------------------------------------- GIF (LZW) encoding */
const COLORS_PER_TABLE = 256;

/* Median-cut quantizer for a frame with more than 256 colours (the landing
 * page's park canvas has smooth gradients, ~1,500 colours).  Each frame gets
 * its own local colour table, so the VERA screenshots keep their exact
 * 44/49-colour palettes and pixel-perfect colours. */
function quantizePalette(counts) {
	const entries = [];
	for (const [key, count] of counts)
		entries.push({ r: (key >> 16) & 255, g: (key >> 8) & 255, b: key & 255, count });
	if (entries.length <= COLORS_PER_TABLE) return entries.map((e) => (e.r << 16) | (e.g << 8) | e.b);
	const stats = (box) => {
		let r0 = 255, r1 = 0, g0 = 255, g1 = 0, b0 = 255, b1 = 0, total = 0;
		for (const e of box) {
			if (e.r < r0) r0 = e.r; if (e.r > r1) r1 = e.r;
			if (e.g < g0) g0 = e.g; if (e.g > g1) g1 = e.g;
			if (e.b < b0) b0 = e.b; if (e.b > b1) b1 = e.b;
			total += e.count;
		}
		return { r0, r1, g0, g1, b0, b1, total, range: Math.max(r1 - r0, g1 - g0, b1 - b0) };
	};
	let boxes = [entries.slice()];
	while (boxes.length < COLORS_PER_TABLE) {
		let pick = -1, bestScore = -1, pickStats = null;
		for (let i = 0; i < boxes.length; i++) {
			if (boxes[i].length < 2) continue;
			const st = stats(boxes[i]);
			const score = st.total * (st.range + 1);
			if (score > bestScore) { bestScore = score; pick = i; pickStats = st; }
		}
		if (pick < 0) break;
		const box = boxes[pick];
		const channel = pickStats.r1 - pickStats.r0 >= pickStats.g1 - pickStats.g0
			&& pickStats.r1 - pickStats.r0 >= pickStats.b1 - pickStats.b0
			? "r" : (pickStats.g1 - pickStats.g0 >= pickStats.b1 - pickStats.b0 ? "g" : "b");
		box.sort((a, b) => a[channel] - b[channel]);
		const half = pickStats.total / 2;
		let acc = 0, cut = 1;
		for (let i = 0; i < box.length - 1; i++) {
			acc += box[i].count;
			if (acc >= half) { cut = i + 1; break; }
			cut = i + 2;
		}
		if (cut <= 0) cut = 1;
		if (cut >= box.length) cut = box.length - 1;
		boxes.splice(pick, 1, box.slice(0, cut), box.slice(cut));
	}
	return boxes.map((box) => {
		let sr = 0, sg = 0, sb = 0, total = 0;
		for (const e of box) { sr += e.r * e.count; sg += e.g * e.count; sb += e.b * e.count; total += e.count; }
		return (Math.round(sr / total) << 16) | (Math.round(sg / total) << 8) | Math.round(sb / total);
	});
}

function framePaletteAndIndices(f) {
	const counts = new Map();
	for (let i = 0; i < f.w * f.h; i++) {
		const key = (f.rgb[i * 3] << 16) | (f.rgb[i * 3 + 1] << 8) | f.rgb[i * 3 + 2];
		counts.set(key, (counts.get(key) || 0) + 1);
	}
	const palette = quantizePalette(counts);
	const cache = new Map();
	const nearest = (key) => {
		let hit = cache.get(key);
		if (hit !== undefined) return hit;
		const r = (key >> 16) & 255, g = (key >> 8) & 255, b = key & 255;
		let best = 0, bestD = 1e9;
		for (let i = 0; i < palette.length; i++) {
			const p = palette[i];
			const dr = ((p >> 16) & 255) - r, dg = ((p >> 8) & 255) - g, db = (p & 255) - b;
			const d = dr * dr * 3 + dg * dg * 4 + db * db * 2;
			if (d < bestD) { bestD = d; best = i; }
		}
		cache.set(key, best);
		return best;
	};
	const idx = Buffer.alloc(f.w * f.h);
	for (let i = 0; i < f.w * f.h; i++) {
		const key = (f.rgb[i * 3] << 16) | (f.rgb[i * 3 + 1] << 8) | f.rgb[i * 3 + 2];
		idx[i] = nearest(key);
	}
	return { palette, idx };
}

function lzwEncode(indices, minCodeSize) {
	const clear = 1 << minCodeSize, eoi = clear + 1;
	let codeSize = minCodeSize + 1, next = clear + 2;
	const dict = new Map();
	const out = [];
	let bitBuf = 0, bitCount = 0;
	const writeCode = (code, bits) => {
		bitBuf |= code << bitCount;
		bitCount += bits;
		while (bitCount >= 8) {
			out.push(bitBuf & 0xFF);
			bitBuf >>>= 8;
			bitCount -= 8;
		}
	};
	writeCode(clear, codeSize);
	let prefix = indices[0];
	for (let i = 1; i < indices.length; i++) {
		const k = indices[i];
		const key = (prefix << 8) | k;
		const hit = dict.get(key);
		if (hit !== undefined) { prefix = hit; continue; }
		writeCode(prefix, codeSize);
		if (next < 4096) {
			dict.set(key, next++);
			/* the decoder is one table entry behind the encoder, so its code
			   size only grows once the next code passes 2^codeSize */
			if (next > (1 << codeSize) && codeSize < 12) codeSize++;
		} else {
			writeCode(clear, codeSize);
			dict.clear();
			next = clear + 2;
			codeSize = minCodeSize + 1;
		}
		prefix = k;
	}
	writeCode(prefix, codeSize);
	writeCode(eoi, codeSize);
	if (bitCount > 0) out.push(bitBuf & 0xFF);
	return out;
}

function subBlocks(bytes) {
	const parts = [];
	for (let i = 0; i < bytes.length; i += 255) {
		const n = Math.min(255, bytes.length - i);
		parts.push(Buffer.from([n]));
		parts.push(Buffer.from(bytes.slice(i, i + n)));
	}
	parts.push(Buffer.from([0]));
	return Buffer.concat(parts);
}

/* frames: [{ w, h, rgb: Buffer(w*h*3), delay? }] -> GIF89a Buffer.
 * Every frame gets a local colour table (exact if it has <= 256 colours,
 * median-cut quantized otherwise), so multi-frame covers with gradients do
 * not sacrifice the exact palettes of the VERA screenshots. */
export function encodeAnimatedGif(frames, delay = 120) {
	if (!frames.length) throw new Error("no frames");
	const { w, h } = frames[0];
	for (const f of frames) if (f.w !== w || f.h !== h) throw new Error("frames differ in size");
	const parts = [];
	parts.push(Buffer.from("GIF89a", "ascii"));
	const lsd = Buffer.alloc(7);
	lsd.writeUInt16LE(w, 0); lsd.writeUInt16LE(h, 2);
	lsd[4] = 0x70;                 /* no global table; colour resolution 7 */
	lsd[5] = 0; lsd[6] = 0;
	parts.push(lsd);
	/* Netscape application extension: loop forever */
	parts.push(Buffer.from([0x21, 0xFF, 0x0B]));
	parts.push(Buffer.from("NETSCAPE2.0", "ascii"));
	parts.push(Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
	for (const f of frames) {
		const { palette, idx } = framePaletteAndIndices(f);
		const pal = Buffer.alloc(COLORS_PER_TABLE * 3);
		for (let i = 0; i < palette.length; i++) {
			const rgb = palette[i];
			pal[i * 3] = (rgb >> 16) & 255;
			pal[i * 3 + 1] = (rgb >> 8) & 255;
			pal[i * 3 + 2] = rgb & 255;
		}
		const d = Number.isFinite(f.delay) ? f.delay : delay;
		parts.push(Buffer.from([0x21, 0xF9, 0x04, 0x08, d & 255, (d >> 8) & 255, 0x00, 0x00]));
		const desc = Buffer.alloc(10);
		desc[0] = 0x2C;
		desc.writeUInt16LE(0, 1); desc.writeUInt16LE(0, 3);
		desc.writeUInt16LE(w, 5); desc.writeUInt16LE(h, 7);
		desc[9] = 0x87;            /* local colour table 256, not interlaced */
		parts.push(desc);
		parts.push(pal);
		parts.push(Buffer.from([8]));   /* LZW minimum code size */
		parts.push(subBlocks(lzwEncode(idx, 8)));
	}
	parts.push(Buffer.from([0x3B]));
	return Buffer.concat(parts);
}

/* Insert a GIF Comment Extension with <meta charset="utf-8"> after the Global
 * Color Table (GIF blocks start there), so HTML's 1024-byte encoding sniff
 * sees it while GIF decoders skip comments. */
export function addCharsetComment(gif) {
	if (!/^GIF8[79]a/.test(gif.toString("ascii", 0, 6))) throw new Error("not a GIF");
	const packed = gif[10];
	const gctBytes = (packed & 0x80) ? (3 * (1 << ((packed & 7) + 1))) : 0;
	const at = 13 + gctBytes;
	const text = Buffer.from('<meta charset="utf-8">', "ascii");
	const ext = Buffer.concat([Buffer.from([0x21, 0xFE, text.length]), text, Buffer.from([0])]);
	return Buffer.concat([gif.subarray(0, at), ext, gif.subarray(at)]);
}

/* day/night BEVERAGE screenshots (or any PNG paths) -> animated cover GIF */
export function buildCoverGif(pngPaths, delay = 120) {
	const frames = pngPaths.map((p) => {
		const f = decodePngRgb(fs.readFileSync(p));
		return { w: f.w, h: f.h, rgb: f.data };
	});
	return addCharsetComment(encodeAnimatedGif(frames, delay));
}

export function makeCoverGif(pngPaths, outPath, delay = 120) {
	const gif = buildCoverGif(pngPaths, delay);
	fs.writeFileSync(outPath, gif);
	return gif;
}
