/* zip-polyglot.mjs -- make the GIF+HTML file also a valid ZIP archive that
 * extracts the whole package (BEVERAGE.hdv, Apple ROMs, assets, the emulator
 * wasm + JS glue, the UI files, README and the standalone HTML).
 *
 * Layout (one file; GIF first, ZIP end-of-central-directory last):
 *
 *   GIF bytes (cover with the early <meta charset> comment)
 *   ZIP local header for the HTML entry (default "a2os.html"; "index.html"
 *   for the a2 sample package; method 0, stored)
 *   HTML page + a dangling <script type="text/plain"> opener; the browser
 *   treats everything after that opener as invisible raw text
 *   ZIP local header + data for the extracted package files (method 8 deflate
 *   when smaller, else 0): README.txt, BEVERAGE.hdv, rom/*, assets/*,
 *   wasm/a2web.{wasm,js}, ui/*
 *   ZIP central directory + end-of-central-directory record (last bytes)
 *
 * The a2os.html entry points at the very HTML bytes the browser executes
 * (nothing duplicated); the package files are real compressed entries.  All
 * ZIP offsets are absolute from byte 0 (self-extracting style), which unzip
 * tools find through the EOCD at the end.  The original .gif opened as HTML
 * works because the trailing ZIP data stays inside the inert script element.
 */

import zlib from "node:zlib";

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

function crc32(buf) {
	let c = 0xFFFFFFFF;
	for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
	return (c ^ 0xFFFFFFFF) >>> 0;
}

function localHeader(name, crc, size, compressedSize, method) {
	const nameBuf = Buffer.from(name, "utf8");
	const b = Buffer.alloc(30 + nameBuf.length);
	b.writeUInt32LE(0x04034B50, 0);   /* local file header */
	b.writeUInt16LE(20, 4);           /* version needed */
	b.writeUInt16LE(0x0800, 6);       /* UTF-8 names (ASCII names here) */
	b.writeUInt16LE(method, 8);
	b.writeUInt16LE(0, 10);           /* mod time */
	b.writeUInt16LE(0x0021, 12);      /* mod date: 1980-01-01 */
	b.writeUInt32LE(crc, 14);
	b.writeUInt32LE(compressedSize, 18);
	b.writeUInt32LE(size, 22);
	b.writeUInt16LE(nameBuf.length, 26);
	b.writeUInt16LE(0, 28);           /* extra length */
	nameBuf.copy(b, 30);
	return b;
}

function centralHeader(name, crc, size, compressedSize, method, offset) {
	const nameBuf = Buffer.from(name, "utf8");
	const b = Buffer.alloc(46 + nameBuf.length);
	b.writeUInt32LE(0x02014B50, 0);   /* central directory header */
	b.writeUInt16LE(20, 4);           /* version made by */
	b.writeUInt16LE(20, 6);           /* version needed */
	b.writeUInt16LE(0x0800, 8);       /* flags */
	b.writeUInt16LE(method, 10);
	b.writeUInt16LE(0, 12);
	b.writeUInt16LE(0x0021, 14);
	b.writeUInt32LE(crc, 16);
	b.writeUInt32LE(compressedSize, 20);
	b.writeUInt32LE(size, 24);
	b.writeUInt16LE(nameBuf.length, 28);
	b.writeUInt16LE(0, 30);           /* extra */
	b.writeUInt16LE(0, 32);           /* comment */
	b.writeUInt16LE(0, 34);           /* disk */
	b.writeUInt16LE(0, 36);           /* internal attrs */
	b.writeUInt32LE(0, 38);           /* external attrs */
	b.writeUInt32LE(offset, 42);      /* absolute local header offset */
	nameBuf.copy(b, 46);
	return b;
}

function hasClosingScript(buf) {
	const i = buf.indexOf(0x3C);           /* '<' */
	if (i < 0) return false;
	const want = Buffer.from("</script", "ascii");
	let pos = i;
	while (pos >= 0 && pos + want.length <= buf.length) {
		let ok = true;
		for (let k = 0; k < want.length; k++) {
			const a = buf[pos + k], b = want[k];
			const la = (a >= 0x41 && a <= 0x5A) ? a + 0x20 : a;
			if (la !== b) { ok = false; break; }
		}
		if (ok) return true;
		pos = buf.indexOf(0x3C, pos + 1);
	}
	return false;
}

export function wrapGifHtmlZip({ gif, html, readme, files = [], htmlName = "a2os.html" }) {
	const hideTag = Buffer.from('\n<script type="text/plain">\n', "ascii");
	const htmlEntry = Buffer.concat([html, hideTag]);
	const readmeBuf = Buffer.from(readme, "utf8");

	const htmlCrc = crc32(htmlEntry);
	const h1 = localHeader(htmlName, htmlCrc, htmlEntry.length, htmlEntry.length, 0);
	const offsetH1 = gif.length;
	const offsetHtml = offsetH1 + h1.length;

	const entries = [{
		name: htmlName, crc: htmlCrc, size: htmlEntry.length,
		compressedSize: htmlEntry.length, method: 0, offset: offsetH1
	}];
	const tailParts = [];
	let pos = offsetHtml + htmlEntry.length;
	const seen = new Set([htmlName]);

	const addEntry = (name, data) => {
		if (seen.has(name)) throw new Error("zip-polyglot: duplicate entry " + name);
		seen.add(name);
		const crc = crc32(data);
		let compressed = zlib.deflateRawSync(data, { level: 9 });
		let method = 8;
		if (compressed.length >= data.length) { compressed = data; method = 0; }
		const lh = localHeader(name, crc, data.length, compressed.length, method);
		entries.push({
			name, crc, size: data.length, compressedSize: compressed.length,
			method, offset: pos
		});
		tailParts.push(lh, compressed);
		pos += lh.length + compressed.length;
		return compressed.length;
	};

	addEntry("README.txt", readmeBuf);
	for (const f of files) {
		if (!Buffer.isBuffer(f.data)) throw new Error("zip-polyglot: file data must be a Buffer: " + f.name);
		addEntry(f.name, f.data);
	}

	const offsetCd = pos;
	const cd = Buffer.concat(entries.map((e) =>
		centralHeader(e.name, e.crc, e.size, e.compressedSize, e.method, e.offset)));
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054B50, 0);   /* end of central directory */
	eocd.writeUInt16LE(0, 4);            /* disk */
	eocd.writeUInt16LE(0, 6);            /* directory disk */
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cd.length, 12);
	eocd.writeUInt32LE(offsetCd, 16);
	eocd.writeUInt16LE(0, 20);           /* comment length */

	const trailing = Buffer.concat([...tailParts, cd, eocd]);
	/* everything after the HTML is inside <script type="text/plain">; make
	   sure no accidental closing tag can end that inert block */
	if (hasClosingScript(trailing))
		throw new Error("zip-polyglot: trailing ZIP bytes contain a </script sequence");

	return Buffer.concat([gif, h1, htmlEntry, trailing]);
}
