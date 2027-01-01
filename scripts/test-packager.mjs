#!/usr/bin/env node
/* test-packager.mjs -- headless-Chrome smoke test for the A2OS Packager UI.
 *
 *   node scripts/test-packager.mjs [options]
 *     --chrome FILE    Chrome/Chromium/Edge executable
 *     --no-screenshot  do not write web/build/test-packager.png
 *
 * The script serves web/ over local HTTP, drives web/packager/index.html via
 * CDP and exercises: hardware/memory rules, VERA slot 2/4 exclusivity, slot
 * sub-panels, VERA YM2151/board/renderer/IRQ options, file validation for
 * SDCard/floppies/hard disk/GIF/PNG/HTML template, clickable built-in animated
 * GIF / static PNG template previews with enlarged dialog, fallback outputs,
 * Create Package (ZIP/HTML/
 * GIF/PNG multi-file downloads), ZIP structure checks, and Restart.  Exit 0
 * when every check passes.  Needs Node 22+ (WebSocket). */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildCoverGif } from "./gif-polyglot.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(root, "web");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
	const o = { chrome: process.env.CHROME || "", noScreenshot: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--chrome") o.chrome = argv[++i] || "";
		else if (a === "--no-screenshot") o.noScreenshot = true;
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/test-packager.mjs [--chrome FILE] [--no-screenshot]");
			process.exit(0);
		} else { console.error("test-packager: unknown argument " + a); process.exit(2); }
	}
	return o;
}

function findChrome(explicit) {
	const cands = [explicit, process.env.CHROME];
	const pf = process.env.ProgramFiles || "C:/Program Files";
	const pf86 = process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)";
	const local = process.env.LOCALAPPDATA || "";
	cands.push(
		path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
		path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
		path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
		path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
		"/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
	);
	if (local) cands.push(path.join(local, "Google", "Chrome", "Application", "chrome.exe"));
	for (const c of cands.filter(Boolean)) if (fs.existsSync(c)) return c;
	throw new Error("no Chrome/Edge found; pass --chrome FILE or set CHROME");
}

/* --------------------------------------------------------------- local HTTP */
const MIME = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".png": "image/png",
	".gif": "image/gif"
};
function serveDir(dir) {
	const server = http.createServer((req, res) => {
		let pathname;
		try { pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname); }
		catch (e) { res.writeHead(400); res.end("bad request"); return; }
		if (pathname === "/") pathname = "/packager/index.html";
		const file = path.resolve(dir, "." + pathname);
		const rel = path.relative(dir, file);
		if (rel.startsWith("..") || path.isAbsolute(rel)) { res.writeHead(403); res.end("forbidden"); return; }
		let st;
		try { st = fs.statSync(file); } catch (e) { res.writeHead(404); res.end("not found"); return; }
		if (!st.isFile()) { res.writeHead(404); res.end("not found"); return; }
		res.writeHead(200, {
			"Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
			"Content-Length": st.size,
			"Cache-Control": "no-store"
		});
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
	});
}

/* --------------------------------------------------------------------- CDP */
async function getPage(port) {
	for (let i = 0; i < 150; i++) {
		try {
			const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
			const page = list.find((x) => x.type === "page" && x.url && x.url.startsWith("http://127.0.0.1")) ||
				list.find((x) => x.type === "page");
			if (page) return page;
		} catch (e) { /* not up yet */ }
		await sleep(100);
	}
	throw new Error("Chrome did not expose a page");
}

async function openPage(o, url) {
	const port = 9600 + Math.floor(Math.random() * 300);
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-packager-profile-"));
	const child = spawn(o.chrome, [
		"--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
		"--window-size=1700,1200", "--remote-debugging-port=" + port,
		"--remote-allow-origins=*", "--user-data-dir=" + profile,
		"--autoplay-policy=no-user-gesture-required", url
	], { stdio: "ignore" });
	let ws;
	try {
		const page = await getPage(port);
		ws = new WebSocket(page.webSocketDebuggerUrl);
		await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
		let nextId = 1;
		const pending = new Map();
		const logs = [];
		ws.onmessage = (ev) => {
			const m = JSON.parse(ev.data);
			if (m.id && pending.has(m.id)) {
				const { resolve, reject } = pending.get(m.id);
				pending.delete(m.id);
				if (m.error) reject(new Error(JSON.stringify(m.error)));
				else resolve(m.result);
			} else if (m.method === "Runtime.consoleAPICalled") {
				logs.push("[" + m.params.type + "] " +
					m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(" "));
			} else if (m.method === "Runtime.exceptionThrown") {
				logs.push("[exception] " +
					(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
			}
		};
		const send = (method, params = {}) => {
			const id = nextId++;
			return new Promise((resolve, reject) => {
				pending.set(id, { resolve, reject });
				ws.send(JSON.stringify({ id, method, params }));
			});
		};
		const evalJs = async (expression) => {
			const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
			if (r.exceptionDetails)
				throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
			return r.result.value;
		};
		await send("Runtime.enable");
		await send("Log.enable");
		await send("Page.enable");
		await send("DOM.enable");
		const close = async () => {
			try { ws.close(); } catch (e) {}
			child.kill();
			await sleep(300);
			try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ }
		};
		return { send, evalJs, logs, close, port };
	} catch (e) {
		try { if (ws) ws.close(); } catch (err) {}
		child.kill();
		await sleep(300);
		try { fs.rmSync(profile, { recursive: true, force: true }); } catch (err) {}
		throw e;
	}
}

async function q(conn, expr) {
	return JSON.parse(await conn.evalJs(`JSON.stringify(${expr})`));
}
async function waitFor(conn, expr, pred, label, timeoutMs = 12000) {
	const deadline = Date.now() + timeoutMs;
	let last;
	while (Date.now() < deadline) {
		try {
			const raw = await conn.evalJs(expr);
			try { last = JSON.parse(raw); } catch (e) { last = raw; }
			if (pred(last)) return last;
		} catch (e) { /* ready race */ }
		await sleep(100);
	}
	throw new Error("timeout waiting for " + label + " (last=" + JSON.stringify(last) + ")");
}
async function setInputFiles(conn, selector, files) {
	const obj = await conn.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
	if (!obj.result || !obj.result.objectId) throw new Error("file input not found: " + selector);
	await conn.send("DOM.setFileInputFiles", { files, objectId: obj.result.objectId });
	await conn.evalJs(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change', { bubbles: true }))`);
}
async function setRadio(conn, name, value) {
	await conn.evalJs(`(() => {
		const r = document.querySelector('input[name=${JSON.stringify(name)}][value=${JSON.stringify(value)}]');
		if (!r) throw new Error('radio not found');
		r.checked = true;
		r.dispatchEvent(new Event('change', { bubbles: true }));
		return true;
	})()`);
}
async function setSelect(conn, id, value) {
	await conn.evalJs(`(() => {
		const s = document.getElementById(${JSON.stringify(id)});
		s.value = ${JSON.stringify(value)};
		s.dispatchEvent(new Event('change', { bubbles: true }));
		return s.value;
	})()`);
}
async function setText(conn, id, value) {
	await conn.evalJs(`(() => {
		const i = document.getElementById(${JSON.stringify(id)});
		i.value = ${JSON.stringify(value)};
		i.dispatchEvent(new Event('input', { bubbles: true }));
		return i.value;
	})()`);
}
async function setCheckbox(conn, id, checked) {
	await conn.evalJs(`(() => {
		const i = document.getElementById(${JSON.stringify(id)});
		i.checked = ${checked ? "true" : "false"};
		i.dispatchEvent(new Event('change', { bubbles: true }));
		return i.checked;
	})()`);
}
async function click(conn, id) {
	await conn.evalJs(`document.getElementById(${JSON.stringify(id)}).click(); true`);
}
/* Real pointer click at the centre of an element, after scrolling it into view.
 * Unlike element.click(), this goes through hit-testing, scrolling and focus. */
async function clickReal(conn, id) {
	await conn.evalJs(`document.getElementById(${JSON.stringify(id)}).scrollIntoView({ block: "center", inline: "center" }); true`);
	await sleep(80);
	const box = await q(conn, `(() => {
		const r = document.getElementById(${JSON.stringify(id)}).getBoundingClientRect();
		return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
	})()`);
	if (!(box.w > 0 && box.h > 0))
		throw new Error("clickReal: zero-size target " + id + ": " + JSON.stringify(box));
	await conn.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
	await conn.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
	await conn.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
	await sleep(100);
	return box;
}
async function blobBase64(conn, format) {
	return await conn.evalJs(`(async () => {
		const f = window.A2OSPackager.lastPackage.files.find((x) => x.format === ${JSON.stringify(format)});
		if (!f) throw new Error("no " + ${JSON.stringify(format)} + " file");
		const u = new Uint8Array(await f.blob.arrayBuffer());
		let s = '';
		for (let i = 0; i < u.length; i += 0x8000)
			s += String.fromCharCode.apply(null, u.subarray(i, Math.min(u.length, i + 0x8000)));
		return btoa(s);
	})()`);
}
async function getManifest(conn) {
	return q(conn, "window.A2OSPackager.getManifest()");
}

/* ----------------------------------------------------------------- ZIP parse */
function gifFrameCount(buf) {
	if (!/^GIF8[79]a$/.test(buf.subarray(0, 6).toString("ascii"))) throw new Error("not a GIF");
	let pos = 13;
	const packed = buf[10];
	if (packed & 0x80) pos += 3 * (1 << ((packed & 7) + 1));
	const skipSubBlocks = () => {
		let n;
		do { n = buf[pos++]; pos += n; } while (n > 0);
	};
	let frames = 0;
	while (pos < buf.length) {
		const block = buf[pos++];
		if (block === 0x3B) break;
		if (block === 0x2C) {
			const ipacked = buf[pos + 8];
			pos += 9;
			if (ipacked & 0x80) pos += 3 * (1 << ((ipacked & 7) + 1));
			pos++;                 /* LZW minimum code size */
			skipSubBlocks();
			frames++;
		} else if (block === 0x21) {
			pos++;                 /* extension label */
			skipSubBlocks();
		} else {
			throw new Error("unexpected GIF block 0x" + block.toString(16) + " at " + (pos - 1));
		}
	}
	return frames;
}

function inspectZip(buf) {
	const eocdOff = buf.length - 22;
	if (eocdOff < 0 || buf.readUInt32LE(eocdOff) !== 0x06054b50) throw new Error("ZIP EOCD signature missing");
	const count = buf.readUInt16LE(eocdOff + 10);
	const cdSize = buf.readUInt32LE(eocdOff + 12);
	const cdOff = buf.readUInt32LE(eocdOff + 16);
	let off = cdOff;
	const entries = [];
	for (let i = 0; i < count; i++) {
		if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error("bad central directory signature at #" + i);
		const method = buf.readUInt16LE(off + 10);
		const compSize = buf.readUInt32LE(off + 20);
		const uncompSize = buf.readUInt32LE(off + 24);
		const fnLen = buf.readUInt16LE(off + 28);
		const extraLen = buf.readUInt16LE(off + 30);
		const commentLen = buf.readUInt16LE(off + 32);
		const localOff = buf.readUInt32LE(off + 42);
		const name = buf.toString("utf8", off + 46, off + 46 + fnLen);
		if (buf.readUInt32LE(localOff) !== 0x04034b50) throw new Error("bad local header for " + name);
		const localMethod = buf.readUInt16LE(localOff + 8);
		if (localMethod !== method) throw new Error("local/central method mismatch for " + name);
		const localFn = buf.readUInt16LE(localOff + 26);
		const localExtra = buf.readUInt16LE(localOff + 28);
		entries.push({ name, method, compSize, uncompSize, dataStart: localOff + 30 + localFn + localExtra });
		off += 46 + fnLen + extraLen + commentLen;
	}
	if (off !== cdOff + cdSize) throw new Error("central directory size mismatch");
	return { count, entries };
}
function zipEntryData(buf, zip, name) {
	const ent = zip.entries.find((e) => e.name === name);
	if (!ent) throw new Error("ZIP entry missing: " + name);
	const data = buf.subarray(ent.dataStart, ent.dataStart + ent.compSize);
	if (ent.method === 0) return data;
	if (ent.method === 8) return zlib.inflateRawSync(data);
	throw new Error("unsupported ZIP method " + ent.method + " for " + name);
}

/* --------------------------------------------------------------- main test */
async function main() {
	const o = parseArgs(process.argv.slice(2));
	o.chrome = findChrome(o.chrome);

	/* fixtures (temp files; browser reads/copies them, originals untouched) */
	const work = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-packager-files-"));
	const coverPng = path.join(webDir, "cover", "park-day.png");
	if (!fs.existsSync(coverPng)) throw new Error("park-day.png missing; run from a full checkout");
	const coverGif = path.join(work, "cover.gif");
	fs.writeFileSync(coverGif, buildCoverGif([coverPng], 80));
	const templateHtml = path.join(work, "template.html");
	const genericIndex = path.join(webDir, "custom", "index.html");
	if (!fs.existsSync(genericIndex))
		throw new Error("web/custom/index.html missing; run node scripts/build-web.mjs --profile custom first");
	fs.writeFileSync(templateHtml, fs.readFileSync(genericIndex));
	const badTemplate = path.join(work, "template.txt");
	fs.writeFileSync(badTemplate, "not html");
	const sdcard = path.join(work, "sdcard.img");
	fs.writeFileSync(sdcard, Buffer.alloc(512 * 1024));
	const smallSd = path.join(work, "small-sd.img");
	fs.writeFileSync(smallSd, Buffer.alloc(1024));
	const floppy1 = path.join(work, "floppy1.dsk");
	fs.writeFileSync(floppy1, Buffer.alloc(143360));
	const floppy2 = path.join(work, "floppy2.nib");
	fs.writeFileSync(floppy2, Buffer.alloc(232960));
	const badFloppy = path.join(work, "floppy-bad.dsk");
	fs.writeFileSync(badFloppy, Buffer.alloc(1000));
	const hardDisk = path.join(work, "harddisk.hdv");
	fs.writeFileSync(hardDisk, Buffer.alloc(4096, 0x5A));
	const hardDisk2 = path.join(work, "harddisk2.po");
	fs.writeFileSync(hardDisk2, Buffer.alloc(4096, 0x7B));
	const emptyHardDisk = path.join(work, "empty.hdv");
	fs.writeFileSync(emptyHardDisk, Buffer.alloc(0));

	const { server, port } = await serveDir(root);
	const url = `http://127.0.0.1:${port}/web/packager/index.html`;
	const conn = await openPage(o, url);
	const fails = [];
	const need = (ok, msg) => { if (!ok) fails.push(msg); };

	try {
		await waitFor(conn,
			`JSON.stringify({ ready: !!window.A2OSPackager && window.A2OSPackager.ready, state: document.readyState })`,
			(v) => v.ready && v.state === "complete", "packager page ready");

		/* ---------------------------------------------- built-in GIF/PNG templates */
		const builtinGifB64 = fs.readFileSync(path.join(webDir, "packager", "template.gif")).toString("base64");
		const builtinPngB64 = fs.readFileSync(path.join(webDir, "packager", "template.png")).toString("base64");
		const tplSamples = await waitFor(conn, `JSON.stringify((() => {
			const g = document.getElementById('gifPreview');
			const p = document.getElementById('pngPreview');
			const lib = window.A2OSPackagerTemplates || {};
			return {
				g: { hidden: g.hidden, src: g.getAttribute('src') || '', w: g.naturalWidth, h: g.naturalHeight,
					role: g.getAttribute('role'), tabIndex: g.tabIndex },
				p: { hidden: p.hidden, src: p.getAttribute('src') || '', w: p.naturalWidth, h: p.naturalHeight,
					role: p.getAttribute('role'), tabIndex: p.tabIndex },
				cardsAbsent: !document.getElementById('templateSamples') &&
					!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard') &&
					!document.getElementById('gifTemplateSample') && !document.getElementById('pngTemplateSample'),
				lib: {
					gif: lib.gif ? { frames: lib.gif.frames, w: lib.gif.width, h: lib.gif.height, text: lib.gif.text } : null,
					png: lib.png ? { frames: lib.png.frames, w: lib.png.width, h: lib.png.height, text: lib.png.text } : null
				}
			};
		})())`, (v) => v.g.w === 640 && v.g.h === 360 && v.p.w === 640 && v.p.h === 360, "template previews loaded");
		const wantGifText = ["Rename this .GIF to .HTML", "Then open it in your browser to play."];
		const wantPngText = ["Rename this .PNG to .HTML", "Then open it in your browser to play."];
		need(gifFrameCount(Buffer.from(builtinGifB64, "base64")) === 3,
			"web/packager/template.gif is not a 3-frame animated GIF");
		need(tplSamples.g.src.startsWith("blob:") && tplSamples.p.src.startsWith("blob:") &&
			tplSamples.g.role === "button" && tplSamples.g.tabIndex === 0 &&
			tplSamples.p.role === "button" && tplSamples.p.tabIndex === 0 &&
			tplSamples.cardsAbsent === true,
			"template showcase cards should be removed and left preview thumbs clickable: " + JSON.stringify(tplSamples));
		need(tplSamples.g.w === 640 && tplSamples.g.h === 360 && tplSamples.p.w === 640 && tplSamples.p.h === 360,
			"template preview dimensions wrong: " + JSON.stringify(tplSamples));
		need(tplSamples.lib.gif?.frames >= 2 && tplSamples.lib.png?.frames === 1 &&
			JSON.stringify(tplSamples.lib.gif.text) === JSON.stringify(wantGifText) &&
			JSON.stringify(tplSamples.lib.png.text) === JSON.stringify(wantPngText),
			"template metadata wrong: " + JSON.stringify(tplSamples.lib));
		console.log("  templates: GIF 640x360 animated (" + tplSamples.lib.gif.frames + " frames), PNG 640x360 static");

		/* ---------------------------------------------------------- defaults */
		const initial = await q(conn, `({
			title: document.title,
			brandSub: document.querySelector('.brand .sub')?.textContent || '',
			theme: document.documentElement.dataset.theme,
			themeLabel: document.getElementById('btnTheme').textContent,
			actionOrder: Array.from(document.querySelectorAll('.packager-actions button')).map((b) => b.id).join(','),
			ghHref: document.querySelector('a.gh-link')?.href || '',
			model: document.querySelector('input[name="model"]:checked')?.value,
			memOptions: Array.from(document.getElementById('memorySelect').options).map((o) => o.value),
			memValue: document.getElementById('memorySelect').value,
			memHint: document.getElementById('memoryHint').textContent,
			chipCpu: document.getElementById('chipCpu').textContent,
			chipMemory: document.getElementById('chipMemory').textContent,
			chipAux: document.getElementById('chipAux').textContent,
			chipRoms: document.getElementById('chipRoms').textContent,
			slots: ['1','2','3','4','5','6','7'].map((s) => document.getElementById('slot' + s + 'Card').value),
			veraParent: document.getElementById('veraDetails').parentElement?.id,
			veraHidden: document.getElementById('veraDetails').hidden,
			veraSlotLabel: document.getElementById('veraSlotLabel').textContent,
			ymOn: document.getElementById('ymOn').checked,
			ymNoteHidden: document.getElementById('veraYmNote').hidden,
			board: document.getElementById('veraBoard').value,
			renderer: document.getElementById('veraRenderer').value,
			irqOn: document.getElementById('irqOn').checked,
			diskHidden: document.getElementById('diskDetails').hidden,
			hdHidden: document.getElementById('hdDetails').hidden,
			assetLabels: Array.from(document.querySelectorAll('.asset-label')).map((e) => e.textContent),
			packageName: document.getElementById('packageName').value,
			packageVersion: document.getElementById('packageVersion').value,
			packageHotkey: document.getElementById('packageHotkey').value,
			hotkeyLabel: document.querySelector('label[for="packageHotkey"]')?.textContent || "",
			hotkeyHint: document.getElementById('packageHotkey').nextElementSibling?.textContent || "",
			sdl: document.querySelector('input[name="sdlVersion"]:checked')?.value,
			webglDisabled: document.querySelector('input[name="renderer"][value="webgl"]').disabled,
			rendererValue: document.querySelector('input[name="renderer"]:checked')?.value,
			outputs: ['chkGif','chkPng','chkHtml','chkZip'].map((id) => document.getElementById(id).checked),
			gifHidden: document.getElementById('gifFields').hidden,
			pngHidden: document.getElementById('pngFields').hidden,
			htmlHidden: document.getElementById('htmlFields').hidden,
			zipHidden: document.getElementById('zipFields').hidden,
			embedAssets: document.getElementById('chkEmbedAssets').checked,
			compression: document.getElementById('zipCompression').value,
			speed: document.getElementById('defaultSpeed').value,
			summaryStatus: document.getElementById('summaryStatus').textContent,
			preset: document.getElementById('presetSelect').value,
			presetHint: document.getElementById('presetHint').textContent,
			sumPreset: document.getElementById('sumPreset').textContent,
			sumModel: document.getElementById('sumModel').textContent,
			sumMemory: document.getElementById('sumMemory').textContent,
			sumSdl: document.getElementById('sumSdl').textContent,
			sumSpeed: document.getElementById('sumSpeed').textContent,
			sumOutputs: document.getElementById('sumOutputs').textContent,
			sumSlotRows: document.querySelectorAll('#sumSlots .sum-slot').length,
			sumHints: document.getElementById('sumHints').textContent,
			footerOrder: Array.from(document.querySelectorAll('.footer-actions button')).map((b) => b.id).join(','),
			createLabel: document.getElementById('btnCreate').textContent,
			restartLabel: document.getElementById('btnRestart').textContent,
			resultHidden: document.getElementById('resultCard').classList.contains('hidden'),
			formErrorsHidden: document.getElementById('formErrors').classList.contains('hidden')
		})`);
		need(initial.title === "A2OS-PKGR v1.0" &&
			initial.brandSub === "All-in-one Apple II Emulator+Disk Image Package Builder · v1.0",
			"title/version is wrong: " + JSON.stringify([initial.title, initial.brandSub]));
		need(initial.theme === "dark" && initial.themeLabel.includes("Dark"), "default theme is not dark");
		need(initial.actionOrder === "btnInfo,btnTheme",
			"Packager top-right actions must be Info then Theme: " + initial.actionOrder);
		await click(conn, "btnInfo");
		let packagerInfo = await q(conn, `({ hidden: document.getElementById('packagerInfoModal').hidden,
			title: document.getElementById('packagerInfoTitle').textContent,
			body: document.getElementById('packagerInfoBody').innerText,
			closeFocus: document.activeElement?.id,
			sections: Array.from(document.querySelectorAll('#packagerInfoBody .info-section h3')).map((h) => h.textContent),
			credits: document.querySelector('#packagerInfoBody .info-credits-list')?.innerText || '',
			role: document.getElementById('packagerInfoModal').getAttribute('role'),
			ariaModal: document.getElementById('packagerInfoModal').getAttribute('aria-modal') })`);
		need(packagerInfo.hidden === false && packagerInfo.title === "About A2OS-PKGR" &&
			/What it does/i.test(packagerInfo.body) && /How to use/i.test(packagerInfo.body) &&
			/Credits/i.test(packagerInfo.body) && /node scripts\/build-web\.mjs --profile custom/.test(packagerInfo.body) &&
			/Launch/.test(packagerInfo.body) &&
			/Share the right output/i.test(packagerInfo.body) &&
			/effortless click-and-play/i.test(packagerInfo.body) &&
			/email/i.test(packagerInfo.body) && /engineer\/developer friends/i.test(packagerInfo.body) &&
			/\.gif/i.test(packagerInfo.body) && /\.png/i.test(packagerInfo.body) && /\.zip/i.test(packagerInfo.body) &&
			/Choose package folder/i.test(packagerInfo.body) &&
			/run\.bat/i.test(packagerInfo.body) && /run\.sh/i.test(packagerInfo.body) &&
			/serve\.js/i.test(packagerInfo.body) && /RetroBIOS/i.test(packagerInfo.body) &&
			/Corsfix/i.test(packagerInfo.body) &&
			packagerInfo.closeFocus === "packagerInfoClose" &&
			packagerInfo.role === "dialog" && packagerInfo.ariaModal === "true" &&
			packagerInfo.sections.some((x) => /Credits/i.test(x)) &&
			/anomixer/.test(packagerInfo.credits) && /Apple2TS/.test(packagerInfo.credits) &&
			/AppleWin/.test(packagerInfo.credits) && /Apple Computer/.test(packagerInfo.credits),
			"Packager Info dialog content/accessibility wrong: " + JSON.stringify(packagerInfo));
		await conn.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); true`);
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('packagerInfoModal').hidden })`,
			(v) => v.hidden, "Esc closes Packager Info");
		await conn.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F1', key: 'F1', bubbles: true, cancelable: true })); true`);
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('packagerInfoModal').hidden })`,
			(v) => !v.hidden, "F1 opens Packager Info");
		await click(conn, "packagerInfoClose");
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('packagerInfoModal').hidden })`,
			(v) => v.hidden, "Close button closes Packager Info");
		need(initial.ghHref === "https://github.com/anomixer/a2os-pkgr", "GitHub link is wrong: " + initial.ghHref);
		/* A stale pre-rename packager-templates.js cached by the browser must be
		 * detected and reloaded with a fresh URL instead of leaving templates missing. */
		await conn.evalJs(`(() => {
			delete window.A2OSPackagerTemplates;
			templateAssets.gif = null;
			templateAssets.png = null;
			reloadTemplateBundle();
			return true;
		})()`);
		const bundleReload = await waitFor(conn, `JSON.stringify({
			lib: !!window.A2OSPackagerTemplates,
			gif: templateAssets.gif?.file?.name || "",
			png: templateAssets.png?.file?.name || ""
		})`, (v) => v.lib && v.gif === "a2os-template.gif" && v.png === "a2os-template.png",
			"reload stale template bundle");
		need(bundleReload.lib && bundleReload.gif === "a2os-template.gif" && bundleReload.png === "a2os-template.png",
			"stale template bundle did not recover: " + JSON.stringify(bundleReload));
		/* Online ROM fetch fallback (used when GitHub Pages has no local rom/):
		 * download from RetroBIOS raw GitHub, extract ZIP/slices, verify SHA-256. */
		const onlineCounts = JSON.parse(await conn.evalJs(`(async () => {
			const names = ["appleII+.rom", "342-0133.rom", "342-0134.rom", "342-0135.rom",
				"342-0265.rom", "342-0270.rom", "342-0303.rom", "342-0304.rom", "diskII.rom", "ssc.rom"];
			const out = {};
			for (const name of names) out[name] = (await fetchOnlineRom(name)).length;
			return JSON.stringify(out);
		})()`));
		const wantOnlineSizes = { "appleII+.rom": 12288, "342-0133.rom": 4096, "342-0134.rom": 8192,
			"342-0135.rom": 8192, "342-0265.rom": 4096, "342-0270.rom": 2048,
			"342-0303.rom": 8192, "342-0304.rom": 8192, "diskII.rom": 256, "ssc.rom": 2048 };
		need(JSON.stringify(onlineCounts) === JSON.stringify(wantOnlineSizes),
			"online RetroBIOS ROM fetch sizes/SHA validation wrong: " + JSON.stringify(onlineCounts));
		need(initial.model === "iiee", "default model is not Enhanced IIe: " + initial.model);
		need(JSON.stringify(initial.memOptions) === JSON.stringify(["128", "512", "1024", "4096", "8192", "ram2e"]),
			"default memory options are wrong: " + JSON.stringify(initial.memOptions));
		need(initial.memValue === "128" && initial.memHint.includes("--aux 64K"),
			"default memory mapping is wrong: " + JSON.stringify([initial.memValue, initial.memHint]));
		need(initial.chipCpu === "65C02" && initial.chipMemory === "128 KB" &&
			initial.chipAux === "64K" && initial.chipRoms.includes("342-0303"),
			"default hardware chips are wrong: " + JSON.stringify([initial.chipCpu, initial.chipMemory, initial.chipAux, initial.chipRoms]));
		need(initial.preset === "custom" && initial.sumPreset === "Customize" && /Customize base/.test(initial.presetHint) &&
			/Apple \/\/e \(Enhanced\)/.test(initial.presetHint),
			"default preset is wrong: " + JSON.stringify([initial.preset, initial.sumPreset, initial.presetHint]));
		const modelCards = await q(conn, `Array.from(document.querySelectorAll('input[name="model"]')).map((r) =>
			r.closest('.choice').querySelector('strong').textContent)`)
		need(JSON.stringify(modelCards) === JSON.stringify(["Apple ][+", "Apple //e", "Apple //e (Enhanced)"]),
			"Packager model card labels are wrong: " + JSON.stringify(modelCards));
		need(JSON.stringify(initial.slots) === JSON.stringify(["none", "vera", "none", "mockingboard", "apple-mouse", "disk-ii", "hard-disk-controller"]),
			"default Customize slots are wrong: " + JSON.stringify(initial.slots));
		need(initial.veraParent === "slot2Details" && initial.veraHidden === false && initial.veraSlotLabel === "2",
			"VERA details are not under slot 2: " + JSON.stringify([initial.veraParent, initial.veraHidden, initial.veraSlotLabel]));
		need(initial.ymOn === true && initial.ymNoteHidden === true && initial.board === "a2vera" &&
			initial.renderer === "auto" && initial.irqOn === true,
			"default VERA options are wrong: " + JSON.stringify([initial.ymOn, initial.ymNoteHidden, initial.board, initial.renderer, initial.irqOn]));
		need(initial.diskHidden === false && initial.hdHidden === false, "Disk II / HD sub-panels are not visible by default");
		need(JSON.stringify(initial.assetLabels) === JSON.stringify(["SDCard Image", "Floppy Image D1", "Floppy Image D2",
			"Hard Disk Image D1", "Hard Disk Image D2"]),
			"slot media labels are wrong: " + JSON.stringify(initial.assetLabels));
		need(initial.packageName === "A2OS_Customer_Package" && initial.packageVersion === "1.0.0" &&
			initial.packageHotkey === "",
			"default package identity/hotkey is wrong: " + JSON.stringify([initial.packageName, initial.packageVersion, initial.packageHotkey]));
		need(initial.hotkeyLabel === "Hotkey Description of the title (optional)" &&
			/Describe the title's hotkeys/.test(initial.hotkeyHint),
			"optional hotkey label/hint is wrong: " + JSON.stringify([initial.hotkeyLabel, initial.hotkeyHint]));
		const nameStyle = await q(conn, `(() => {
			const n = document.getElementById('packageName'), v = document.getElementById('packageVersion');
			const ns = getComputedStyle(n), vs = getComputedStyle(v);
			const nl = document.querySelector('label[for="packageName"]'), vl = document.querySelector('label[for="packageVersion"]');
			return { nColor: ns.color, vColor: vs.color, nBorder: ns.borderColor, vBorder: vs.borderColor,
				nWeight: Number(ns.fontWeight), nLabel: getComputedStyle(nl).color, vLabel: getComputedStyle(vl).color };
		})()`);
		need(nameStyle.nColor !== nameStyle.vColor && nameStyle.nBorder !== nameStyle.vBorder &&
			nameStyle.nWeight >= 700 && nameStyle.nLabel !== nameStyle.vLabel,
			"Package Name field is not visually emphasized: " + JSON.stringify(nameStyle));
		need(initial.sdl === "v2", "default SDL version is not v2: " + initial.sdl);
		need(initial.webglDisabled === true && initial.rendererValue === "canvas2d",
			"WebGL should be disabled and Canvas2D selected");
		need(JSON.stringify(initial.outputs) === JSON.stringify([false, false, true, true]),
			"default Create File outputs are wrong: " + JSON.stringify(initial.outputs));
		need(initial.gifHidden === true && initial.pngHidden === true && initial.htmlHidden === false && initial.zipHidden === false,
			"default output sub-panels visibility is wrong: " + JSON.stringify([initial.gifHidden, initial.pngHidden, initial.htmlHidden, initial.zipHidden]));
		need(initial.embedAssets === true && initial.compression === "deflate" && initial.speed === "1",
			"default ZIP/speed options are wrong: " + JSON.stringify([initial.embedAssets, initial.compression, initial.speed]));
		need(initial.summaryStatus === "Ready" && initial.sumModel === "Apple //e (Enhanced)" &&
			initial.sumMemory === "128 KB · aux 64K" && initial.sumSdl === "SDL2" && initial.sumSpeed === "1 MHz",
			"summary defaults are wrong: " + JSON.stringify([initial.summaryStatus, initial.sumModel, initial.sumMemory, initial.sumSdl, initial.sumSpeed]));
		need(initial.sumOutputs.includes("HTML") && initial.sumOutputs.includes("ZIP"), "summary outputs missing HTML/ZIP: " + initial.sumOutputs);
		need(initial.sumSlotRows === 7 && initial.sumHints.includes("No known issues") &&
			initial.slots[0] === "none" && initial.slots[1] === "vera",
			"summary slots/hints wrong: " + JSON.stringify([initial.sumSlotRows, initial.sumHints, initial.slots]));
		need(initial.footerOrder === "btnCreate,btnRestart" && initial.createLabel === "Create Package" &&
			initial.restartLabel.includes("Restart"), "footer buttons wrong: " + JSON.stringify([initial.footerOrder, initial.createLabel, initial.restartLabel]));
		need(initial.resultHidden === true && initial.formErrorsHidden === true, "result/errors should start hidden");

		/* --------------------------------------------------------- presets */
		const presetSnap = async () => JSON.parse(await q(conn, `JSON.stringify({
			preset: document.getElementById('presetSelect').value,
			presetHint: document.getElementById('presetHint').textContent,
			sumPreset: document.getElementById('sumPreset').textContent,
			model: document.querySelector('input[name="model"]:checked')?.value,
			memory: document.getElementById('memorySelect').value,
			slots: ['slot1','slot2','slot3','slot4','slot5','slot6','slot7'].map((s) => document.getElementById(s + 'Card').value),
			veraHidden: document.getElementById('veraDetails').hidden,
			veraParent: document.getElementById('veraDetails').parentElement?.id,
			mouseRom: window.A2OSPackager.getManifest().hardware.roms.includes('342-0270.rom')
		})`));
		await setSelect(conn, "presetSelect", "a2");
		let ps = await presetSnap();
		need(ps.model === "iiee" && ps.memory === "128" && ps.preset === "a2" &&
			ps.sumPreset === "Sample A2 Title" && /Sample A2 Title \(Ultima V example\)/.test(ps.presetHint) &&
			JSON.stringify(ps.slots) === JSON.stringify(["none", "none", "none", "mockingboard", "mockingboard", "disk-ii", "hard-disk-controller"]) &&
			ps.veraHidden === true,
			"Sample A2 Title preset UI mismatch: " + JSON.stringify(ps));
		let pm = await getManifest(conn);
		need(pm.hardware.preset === "a2" &&
			JSON.stringify(pm.slots) === JSON.stringify({ slot1: "none", slot2: "none", slot3: "none", slot4: "mockingboard", slot5: "mockingboard", slot6: "disk-ii", slot7: "hard-disk-controller" }) &&
			pm.vera === null && JSON.stringify(pm.cards.mockingboard?.slots) === JSON.stringify([4, 5]) &&
			pm.cards.appleMouse === null && !pm.hardware.roms.includes("342-0270.rom"),
			"Sample A2 Title manifest mismatch: " + JSON.stringify([pm.hardware, pm.slots, pm.vera, pm.cards, pm.hardware.roms]));

		await setSelect(conn, "presetSelect", "a2vidhd");
		ps = await presetSnap();
		need(ps.preset === "a2vidhd" && ps.sumPreset === "Sample A2 VidHD Title" &&
			ps.model === "iiee" && ps.memory === "128" &&
			JSON.stringify(ps.slots) === JSON.stringify(["snesmax", "none", "vidhd", "mockingboard", "apple-mouse", "disk-ii", "hard-disk-controller"]) &&
			ps.veraHidden === true && ps.mouseRom === true &&
			/Total Replay example/.test(ps.presetHint),
			"Sample A2 VidHD Title preset UI mismatch: " + JSON.stringify(ps));
		pm = await getManifest(conn);
		need(pm.hardware.preset === "a2vidhd" &&
			JSON.stringify(pm.slots) === JSON.stringify({ slot1: "snesmax", slot2: "none", slot3: "vidhd", slot4: "mockingboard", slot5: "apple-mouse", slot6: "disk-ii", slot7: "hard-disk-controller" }) &&
			pm.vera === null && JSON.stringify(pm.cards.vidhd) === JSON.stringify({ slot: 3 }) &&
			JSON.stringify(pm.cards.snesmax) === JSON.stringify({ slot: 1 }) &&
			JSON.stringify(pm.cards.mockingboard) === JSON.stringify({ slot: 4, slots: [4] }) &&
			pm.cards.appleMouse?.slot === 5 && pm.cards.softcard === null &&
			pm.hardware.roms.includes("342-0270.rom"),
			"Sample A2 VidHD Title manifest mismatch: " + JSON.stringify([pm.hardware, pm.slots, pm.vera, pm.cards]));

		await setSelect(conn, "presetSelect", "a2cpm");
		ps = await presetSnap();
		need(ps.preset === "a2cpm" && ps.sumPreset === "Sample A2 CP/M Title" &&
			ps.model === "iiee" && ps.memory === "128" &&
			JSON.stringify(ps.slots) === JSON.stringify(["none", "softcard", "none", "none", "none", "disk-ii", "hard-disk-controller"]) &&
			ps.veraHidden === true && ps.mouseRom === false &&
			/CP\/M \+ ZORK example/.test(ps.presetHint),
			"Sample A2 CP/M Title preset UI mismatch: " + JSON.stringify(ps));
		pm = await getManifest(conn);
		need(pm.hardware.preset === "a2cpm" &&
			JSON.stringify(pm.slots) === JSON.stringify({ slot1: "none", slot2: "softcard", slot3: "none", slot4: "none", slot5: "none", slot6: "disk-ii", slot7: "hard-disk-controller" }) &&
			pm.vera === null && JSON.stringify(pm.cards.softcard) === JSON.stringify({ slot: 2 }) &&
			pm.cards.vidhd === null && pm.cards.appleMouse === null &&
			!pm.hardware.roms.includes("342-0270.rom"),
			"Sample A2 CP/M Title manifest mismatch: " + JSON.stringify([pm.hardware, pm.slots, pm.vera, pm.cards]));

		await setSelect(conn, "presetSelect", "a2vera");
		ps = await presetSnap();
		need(ps.preset === "a2vera" && ps.sumPreset === "Sample A2VERA Title" &&
			ps.model === "iiee" && ps.memory === "128" &&
			JSON.stringify(ps.slots) === JSON.stringify(["none", "vera", "none", "none", "apple-mouse", "disk-ii", "hard-disk-controller"]) &&
			ps.veraHidden === false && ps.veraParent === "slot2Details" && ps.mouseRom === true,
			"Sample A2VERA Title preset UI mismatch: " + JSON.stringify(ps));
		pm = await getManifest(conn);
		need(pm.hardware.preset === "a2vera" && pm.vera?.slot === 2 && pm.vera?.board === "a2vera" &&
			pm.cards.mockingboard === null && pm.cards.appleMouse?.slot === 5 && pm.hardware.roms.includes("342-0270.rom"),
			"Sample A2VERA Title manifest mismatch: " + JSON.stringify([pm.hardware, pm.vera, pm.cards, pm.hardware.roms]));

		/* Manual hardware edits after a sample become Customize. */
		await setSelect(conn, "memorySelect", "512");
		ps = await presetSnap();
		need(ps.preset === "custom" && ps.sumPreset === "Customize" && ps.memory === "512",
			"manual edit after a sample did not switch to Customize: " + JSON.stringify(ps));
		await setSelect(conn, "memorySelect", "128");

		/* ------------------------------------------------- model + memory rules */
		await setRadio(conn, "model", "ii+");
		let snap = await q(conn, `({ memOptions: Array.from(document.getElementById('memorySelect').options).map((o) => o.value),
			memValue: document.getElementById('memorySelect').value, memHint: document.getElementById('memoryHint').textContent,
			chipCpu: document.getElementById('chipCpu').textContent, chipRoms: document.getElementById('chipRoms').textContent })`);
		need(JSON.stringify(snap.memOptions) === JSON.stringify(["64"]) && snap.memValue === "64",
			"Apple ][+ should only offer 64 KB: " + JSON.stringify(snap));
		need(snap.memHint.includes("--aux 0") && snap.chipCpu === "6502" && snap.chipRoms === "appleII+.rom",
			"Apple ][+ chips/mapping wrong: " + JSON.stringify(snap));
		let m = await getManifest(conn);
		need(m.hardware.model === "ii+" && m.hardware.aux === "0" && m.hardware.memory === "64 KB" &&
			m.hardware.cpu === "6502" && m.hardware.roms.includes("appleII+.rom") && m.hardware.roms.includes("diskII.rom"),
			"Apple ][+ manifest hardware wrong: " + JSON.stringify(m.hardware));

		await setRadio(conn, "model", "iie");
		snap = await q(conn, `({ memOptions: Array.from(document.getElementById('memorySelect').options).map((o) => o.value),
			memValue: document.getElementById('memorySelect').value, chipCpu: document.getElementById('chipCpu').textContent,
			chipRoms: document.getElementById('chipRoms').textContent })`);
		need(JSON.stringify(snap.memOptions) === JSON.stringify(["128", "512", "1024", "4096", "8192", "ram2e"]) && snap.memValue === "128",
			"unenhanced IIe memory options wrong: " + JSON.stringify(snap));
		need(snap.chipCpu === "6502" && snap.chipRoms === "342-0134/0135/0133",
			"unenhanced IIe chips wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.hardware.model === "iie" && m.hardware.label === "Apple //e (Unenhanced)" &&
			m.hardware.aux === "64K" && m.hardware.memory === "128 KB" &&
			m.hardware.roms.includes("342-0134.rom") && m.hardware.roms.includes("342-0135.rom") && m.hardware.roms.includes("342-0133.rom"),
			"unenhanced IIe manifest hardware wrong: " + JSON.stringify(m.hardware));

		await setRadio(conn, "model", "iiee");
		await setSelect(conn, "memorySelect", "1024");
		m = await getManifest(conn);
		need(m.hardware.model === "iiee" && m.hardware.aux === "1M" && m.hardware.memory === "1 MB" &&
			m.hardware.memoryOption === "1024" && m.hardware.cpu === "65C02",
			"1 MB memory mapping wrong: " + JSON.stringify(m.hardware));
		await setSelect(conn, "memorySelect", "ram2e");
		m = await getManifest(conn);
		need(m.hardware.aux === "RAM2E" && m.hardware.memory === "8 MB RAM2E II" &&
			m.warnings.some((w) => /RAM2E/i.test(w)),
			"RAM2E option/warning wrong: " + JSON.stringify([m.hardware, m.warnings]));
		await setSelect(conn, "memorySelect", "128");
		m = await getManifest(conn);
		need(m.hardware.aux === "64K" && m.hardware.memory === "128 KB", "memory did not return to 128 KB: " + JSON.stringify(m.hardware));

		/* --------------------------------------------------------- slot logic */
		await setSelect(conn, "slot4Card", "vera");
		snap = await q(conn, `({ s2: document.getElementById('slot2Card').value, s4: document.getElementById('slot4Card').value,
			parent: document.getElementById('veraDetails').parentElement?.id, hidden: document.getElementById('veraDetails').hidden,
			label: document.getElementById('veraSlotLabel').textContent,
			s2d: document.getElementById('slot2Details').hidden, s4d: document.getElementById('slot4Details').hidden })`);
		need(snap.s2 === "none" && snap.s4 === "vera", "slot4 VERA did not clear slot2: " + JSON.stringify(snap));
		need(snap.parent === "slot4Details" && snap.hidden === false && snap.label === "4" &&
			snap.s2d === true && snap.s4d === false, "VERA details did not move to slot4: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot2 === "none" && m.slots.slot4 === "vera" && m.vera.slot === 4,
			"slot4 VERA manifest wrong: " + JSON.stringify([m.slots, m.vera]));

		await setSelect(conn, "slot2Card", "vera");
		snap = await q(conn, `({ s2: document.getElementById('slot2Card').value, s4: document.getElementById('slot4Card').value,
			parent: document.getElementById('veraDetails').parentElement?.id, label: document.getElementById('veraSlotLabel').textContent })`);
		need(snap.s2 === "vera" && snap.s4 === "none" && snap.parent === "slot2Details" && snap.label === "2",
			"slot2 VERA did not clear slot4 / move details back: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot4 === "none" && m.vera.slot === 2, "slot2 VERA manifest wrong: " + JSON.stringify([m.slots, m.vera]));

		/* ------------------------------------------------ slot 1 SSC / SNES MAX */
		await setSelect(conn, "slot1Card", "ssc");
		snap = await q(conn, `({ hint: document.getElementById('slot1Hint').textContent,
			hintHidden: document.getElementById('slot1Hint').hidden, detailsHidden: document.getElementById('slot1Details').hidden,
			sum: document.getElementById('sumSlots').textContent })`);
		need(!snap.hintHidden && !snap.detailsHidden && /Super Serial Card/.test(snap.hint) &&
			/--ssc/.test(snap.hint) && /Super Serial Card/.test(snap.sum),
			"slot1 SSC hint/summary wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot1 === "ssc" && JSON.stringify(m.cards.ssc) === JSON.stringify({ slot: 1, firmware: "ssc.rom" }) &&
			m.hardware.roms.includes("ssc.rom") && !m.warnings.some((w) => /SSC|Serial/i.test(w)),
			"SSC manifest wrong: " + JSON.stringify([m.slots, m.cards.ssc, m.hardware.roms, m.warnings]));
		await setSelect(conn, "slot1Card", "snesmax");
		snap = await q(conn, `({ hint: document.getElementById('slot1Hint').textContent,
			hidden: document.getElementById('slot1Hint').hidden })`);
		need(!snap.hidden && /--snesmax 1/.test(snap.hint), "slot1 SNES MAX hint wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot1 === "snesmax" && JSON.stringify(m.cards.snesmax) === JSON.stringify({ slot: 1 }) &&
			m.cards.ssc === null, "SNES slot1 manifest wrong: " + JSON.stringify([m.slots, m.cards]));
		await setSelect(conn, "slot4Card", "snesmax");
		snap = await q(conn, `({ s1: document.getElementById('slot1Card').value, s4: document.getElementById('slot4Card').value })`);
		need(snap.s1 === "none" && snap.s4 === "snesmax", "slot4 SNES MAX should clear slot1 SNES MAX: " + JSON.stringify(snap));
		await setSelect(conn, "slot1Card", "snesmax");
		snap = await q(conn, `({ s1: document.getElementById('slot1Card').value, s4: document.getElementById('slot4Card').value })`);
		need(snap.s4 === "none" && snap.s1 === "snesmax", "slot1 SNES MAX should clear slot4 SNES MAX: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(JSON.stringify(m.cards.snesmax) === JSON.stringify({ slot: 1 }),
			"SNES mutual exclusion manifest wrong: " + JSON.stringify([m.slots, m.cards]));
		await setSelect(conn, "slot1Card", "none");
		await setSelect(conn, "slot4Card", "none");
		snap = await q(conn, `({ hidden: document.getElementById('slot1Hint').hidden,
			detailsHidden: document.getElementById('slot1Details').hidden })`);
		need(snap.hidden === true && snap.detailsHidden === true, "slot1 none did not hide hint/details: " + JSON.stringify(snap));

		await setSelect(conn, "slot4Card", "mockingboard");
		snap = await q(conn, `({ s2: document.getElementById('slot2Card').value, s4: document.getElementById('slot4Card').value,
			hint: document.getElementById('slot4Hint').textContent, hintHidden: document.getElementById('slot4Hint').hidden,
			hints: document.getElementById('sumHints').textContent })`);
		need(snap.s2 === "vera" && snap.s4 === "mockingboard" && snap.hintHidden === true &&
			!/Mockingboard/.test(snap.hints),
			"mockingboard slot4 should keep slot2 VERA and have no pending warning: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot4 === "mockingboard" && m.cards.mockingboard?.slot === 4 &&
			JSON.stringify(m.cards.mockingboard?.slots) === JSON.stringify([4]) &&
			!m.warnings.some((w) => /Mockingboard/.test(w)), "single mockingboard manifest wrong: " + JSON.stringify(m.cards.mockingboard));
		await setSelect(conn, "slot5Card", "mockingboard");
		m = await getManifest(conn);
		need(m.slots.slot5 === "mockingboard" && m.cards.appleMouse === null &&
			JSON.stringify(m.cards.mockingboard?.slots) === JSON.stringify([4, 5]) &&
			!m.warnings.some((w) => /Mockingboard/.test(w)), "dual mockingboard manifest wrong: " + JSON.stringify(m.cards.mockingboard));
		await setSelect(conn, "slot5Card", "apple-mouse");

		await setSelect(conn, "slot4Card", "snesmax");
		snap = await q(conn, `({ hint: document.getElementById('slot4Hint').textContent, hidden: document.getElementById('slot4Hint').hidden })`);
		need(!snap.hidden && /SNES MAX/.test(snap.hint), "SNES MAX hint missing: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot4 === "snesmax" && m.cards.snesmax?.slot === 4, "SNES MAX manifest wrong");

		await setSelect(conn, "slot4Card", "none");
		snap = await q(conn, `({ hintHidden: document.getElementById('slot4Hint').hidden, s4d: document.getElementById('slot4Details').hidden,
			hints: document.getElementById('sumHints').textContent })`);
		need(snap.hintHidden === true && snap.s4d === true && !/Mockingboard|SNES MAX/.test(snap.hints),
			"slot4 none did not clear hint/details: " + JSON.stringify(snap));

		await setSelect(conn, "slot6Card", "none");
		snap = await q(conn, `({ hidden: document.getElementById('diskDetails').hidden, details: document.getElementById('slot6Details').hidden })`);
		need(snap.hidden === true && snap.details === true, "slot6 none did not hide Disk II details");
		m = await getManifest(conn);
		need(m.cards.diskII === null, "slot6 none manifest should have diskII null");
		await setSelect(conn, "slot6Card", "disk-ii");
		snap = await q(conn, `({ hidden: document.getElementById('diskDetails').hidden })`);
		need(snap.hidden === false, "slot6 Disk II did not restore details");

		await setSelect(conn, "slot7Card", "none");
		snap = await q(conn, `({ hidden: document.getElementById('hdDetails').hidden, details: document.getElementById('slot7Details').hidden })`);
		need(snap.hidden === true && snap.details === true, "slot7 none did not hide HD details");
		m = await getManifest(conn);
		need(m.cards.hardDiskController === null, "slot7 none manifest should have hardDiskController null");
		await setSelect(conn, "slot7Card", "hard-disk-controller");
		snap = await q(conn, `({ hidden: document.getElementById('hdDetails').hidden })`);
		need(snap.hidden === false, "slot7 HD controller did not restore details");

		await setSelect(conn, "slot5Card", "none");
		m = await getManifest(conn);
		need(m.slots.slot5 === "none" && m.cards.appleMouse === null && !m.hardware.roms.includes("342-0270.rom"),
			"slot5 none should disable Apple Mouse / EPROM: " + JSON.stringify([m.slots.slot5, m.cards.appleMouse, m.hardware.roms]));
		await setSelect(conn, "slot5Card", "apple-mouse");
		m = await getManifest(conn);
		need(m.slots.slot5 === "apple-mouse" && m.cards.appleMouse?.slot === 5 && m.hardware.roms.includes("342-0270.rom"),
			"slot5 Apple Mouse manifest wrong");

		/* ------------------------------------- slot 3 VidHD + SoftCard 2/4 */
		await setSelect(conn, "slot3Card", "vidhd");
		snap = await q(conn, `({ hint: document.getElementById('slot3Hint').textContent,
			hintHidden: document.getElementById('slot3Hint').hidden,
			detailsHidden: document.getElementById('slot3Details').hidden,
			summary: document.getElementById('sumSlots').textContent })`);
		need(!snap.hintHidden && !snap.detailsHidden && /--vidhd/.test(snap.hint) &&
			/Super Hi-Res/.test(snap.hint) && /VidHD/.test(snap.summary),
			"slot3 VidHD hint/details/summary wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot3 === "vidhd" && JSON.stringify(m.cards.vidhd) === JSON.stringify({ slot: 3 }) &&
			m.cards.softcard === null, "VidHD manifest wrong: " + JSON.stringify([m.slots, m.cards]));

		await setSelect(conn, "slot2Card", "softcard");
		snap = await q(conn, `({ s2: document.getElementById('slot2Card').value,
			s2d: document.getElementById('slot2Details').hidden, s2h: document.getElementById('slot2Hint').textContent,
			s2hh: document.getElementById('slot2Hint').hidden, summary: document.getElementById('sumSlots').textContent })`);
		need(snap.s2 === "softcard" && !snap.s2hh && !snap.s2d && /--softcard 2/.test(snap.s2h) &&
			/SoftCard Z80/.test(snap.summary), "slot2 SoftCard hint/details wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot2 === "softcard" && JSON.stringify(m.cards.softcard) === JSON.stringify({ slot: 2 }) &&
			m.vera === null && m.cards.vidhd?.slot === 3,
			"slot2 SoftCard manifest wrong: " + JSON.stringify([m.slots, m.cards, m.vera]));

		await setSelect(conn, "slot4Card", "softcard");
		snap = await q(conn, `({ s2: document.getElementById('slot2Card').value, s4: document.getElementById('slot4Card').value,
			s4h: document.getElementById('slot4Hint').textContent, s4hh: document.getElementById('slot4Hint').hidden,
			s2d: document.getElementById('slot2Details').hidden })`);
		need(snap.s2 === "none" && snap.s4 === "softcard" && !snap.s4hh &&
			/--softcard 4/.test(snap.s4h) && snap.s2d === true,
			"slot4 SoftCard should clear slot2 SoftCard: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.slots.slot4 === "softcard" && JSON.stringify(m.cards.softcard) === JSON.stringify({ slot: 4 }),
			"slot4 SoftCard manifest wrong: " + JSON.stringify([m.slots, m.cards.softcard]));

		await setSelect(conn, "slot3Card", "none");
		await setSelect(conn, "slot2Card", "vera");
		await setSelect(conn, "slot4Card", "none");
		m = await getManifest(conn);
		need(m.slots.slot2 === "vera" && m.slots.slot3 === "none" && m.slots.slot4 === "none" &&
			m.cards.vidhd === null && m.cards.softcard === null && m.vera?.slot === 2,
			"restoring default slots after VidHD/SoftCard tests failed: " + JSON.stringify([m.slots, m.cards, m.vera]));

		/* ------------------------------------------------------- VERA options */
		await setRadio(conn, "veraYm", "off");
		m = await getManifest(conn);
		need(m.vera.ym2151 === false, "YM2151 disable did not reach manifest");
		await setRadio(conn, "veraYm", "on");
		m = await getManifest(conn);
		need(m.vera.ym2151 === true, "YM2151 enable did not reach manifest");

		await setSelect(conn, "veraBoard", "rbl");
		snap = await q(conn, `({ onDisabled: document.getElementById('ymOn').disabled, offDisabled: document.getElementById('ymOff').disabled,
			off: document.getElementById('ymOff').checked, noteHidden: document.getElementById('veraYmNote').hidden,
			note: document.getElementById('veraYmNote').textContent })`);
		need(snap.onDisabled && snap.offDisabled && snap.off && !snap.noteHidden && /RBL-A2/.test(snap.note),
			"RBL-A2 should disable YM2151: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.vera.board === "rbl" && m.vera.ym2151 === false && m.warnings.length === 0,
			"RBL-A2 manifest wrong: " + JSON.stringify([m.vera, m.warnings]));
		await setSelect(conn, "veraBoard", "a2vera");
		snap = await q(conn, `({ onDisabled: document.getElementById('ymOn').disabled, on: document.getElementById('ymOn').checked,
			noteHidden: document.getElementById('veraYmNote').hidden })`);
		need(!snap.onDisabled && snap.on && snap.noteHidden, "switching board back did not restore YM2151: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.vera.board === "a2vera" && m.vera.ym2151 === true, "board back to A2VERA manifest wrong");

		await setSelect(conn, "veraRenderer", "exact");
		m = await getManifest(conn);
		need(m.vera.renderer === "exact" && m.warnings.length === 0, "renderer exact manifest/warning wrong");
		await setSelect(conn, "veraRenderer", "auto");
		await setRadio(conn, "veraIrq", "off");
		m = await getManifest(conn);
		need(m.vera.irq === false && m.warnings.length === 0, "IRQ off manifest/warning wrong");
		await setRadio(conn, "veraIrq", "on");
		m = await getManifest(conn);
		need(m.vera.irq === true, "IRQ on did not reach manifest");

		/* ---------------------------------------------------- SDCard validation */
		await setInputFiles(conn, "#sdcardInput", [smallSd]);
		snap = await q(conn, `({ msg: document.getElementById('sdcardMessage').textContent,
			name: document.getElementById('sdcardName').textContent, loaded: document.getElementById('sdcardName').classList.contains('loaded') })`);
		need(/at least 512 KB/.test(snap.msg) && !snap.loaded, "small SDCard should be rejected: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.vera.sdcard === null, "rejected SDCard leaked into manifest");
		await setInputFiles(conn, "#sdcardInput", [sdcard]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('sdcardName').classList.contains('loaded') })`,
			(v) => v.loaded, "valid SDCard loaded");
		snap = await q(conn, `({ msg: document.getElementById('sdcardMessage').textContent,
			name: document.getElementById('sdcardName').textContent, clearDisabled: document.getElementById('btnClearSdcard').disabled })`);
		need(snap.msg === "" && /sdcard\.img/.test(snap.name) && snap.clearDisabled === false,
			"valid SDCard UI wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.vera.sdcard?.name === "sdcard.img" && m.vera.sdcard?.size === 512 * 1024 && m.vera.sdcard?.extension === ".img",
			"SDCard manifest wrong: " + JSON.stringify(m.vera.sdcard));
		await click(conn, "btnClearSdcard");
		snap = await q(conn, `({ loaded: document.getElementById('sdcardName').classList.contains('loaded'),
			clearDisabled: document.getElementById('btnClearSdcard').disabled })`);
		need(!snap.loaded && snap.clearDisabled, "Clear SDCard failed");
		await setInputFiles(conn, "#sdcardInput", [sdcard]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('sdcardName').classList.contains('loaded') })`,
			(v) => v.loaded, "SDCard reloaded");

		/* ------------------------------------------------- floppies / hard disk */
		await setInputFiles(conn, "#floppy1Input", [badFloppy]);
		snap = await q(conn, `({ msg: document.getElementById('floppy1Message').textContent,
			loaded: document.getElementById('floppy1Name').classList.contains('loaded') })`);
		need(/143,360 or 232,960/.test(snap.msg) && !snap.loaded, "bad floppy1 should be rejected: " + JSON.stringify(snap));
		await setInputFiles(conn, "#floppy1Input", [floppy1]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('floppy1Name').classList.contains('loaded') })`,
			(v) => v.loaded, "floppy1 loaded");
		snap = await q(conn, `({ name: document.getElementById('packageName').value })`);
		need(snap.name === "floppy1", "floppy1 disk filename did not populate Package Name: " + JSON.stringify(snap));
		await setInputFiles(conn, "#floppy2Input", [floppy2]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('floppy2Name').classList.contains('loaded') })`,
			(v) => v.loaded, "floppy2 loaded");
		snap = await q(conn, `({ name: document.getElementById('packageName').value })`);
		need(snap.name === "floppy1", "floppy2 unexpectedly changed Package Name: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.cards.diskII.drive1?.name === "floppy1.dsk" && m.cards.diskII.drive1?.size === 143360 &&
			m.cards.diskII.drive1?.extension === ".dsk" &&
			m.cards.diskII.drive2?.name === "floppy2.nib" && m.cards.diskII.drive2?.size === 232960 &&
			m.cards.diskII.drive2?.extension === ".nib", "floppy manifest wrong: " + JSON.stringify(m.cards.diskII));

		await setInputFiles(conn, "#hdInput", [emptyHardDisk]);
		snap = await q(conn, `({ msg: document.getElementById('hdMessage').textContent,
			loaded: document.getElementById('hdName').classList.contains('loaded') })`);
		need(/1 B – 32 MB/.test(snap.msg) && !snap.loaded, "empty hard disk should be rejected: " + JSON.stringify(snap));
		await setInputFiles(conn, "#hdInput", [hardDisk]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('hdName').classList.contains('loaded') })`,
			(v) => v.loaded, "hard disk loaded");
		snap = await q(conn, `({ name: document.getElementById('packageName').value })`);
		need(snap.name === "harddisk", "hard disk D1 filename did not populate Package Name: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.cards.hardDiskController.drive1?.name === "harddisk.hdv" &&
			m.cards.hardDiskController.drive1?.size === 4096 && m.cards.hardDiskController.drive1?.extension === ".hdv" &&
			m.cards.hardDiskController.drive2 === null,
			"hard disk D1 manifest wrong: " + JSON.stringify(m.cards.hardDiskController));

		await setInputFiles(conn, "#hd2Input", [emptyHardDisk]);
		snap = await q(conn, `({ msg: document.getElementById('hd2Message').textContent,
			loaded: document.getElementById('hd2Name').classList.contains('loaded') })`);
		need(/Hard Disk Image D2/.test(snap.msg) && /1 B – 32 MB/.test(snap.msg) && !snap.loaded,
			"empty hard disk D2 should be rejected: " + JSON.stringify(snap));
		await setInputFiles(conn, "#hd2Input", [hardDisk2]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('hd2Name').classList.contains('loaded') })`,
			(v) => v.loaded, "hard disk D2 loaded");
		snap = await q(conn, `({ msg: document.getElementById('hd2Message').textContent,
			name: document.getElementById('hd2Name').textContent,
			packageName: document.getElementById('packageName').value,
			clearDisabled: document.getElementById('btnClearHd2').disabled,
			files: document.getElementById('sumFiles').textContent, slots: document.getElementById('sumSlots').textContent })`);
		need(snap.msg === "" && /harddisk2\.po/.test(snap.name) && snap.packageName === "harddisk" &&
			snap.clearDisabled === false && /HARD DISK D2/.test(snap.files) && /D2: harddisk2\.po/.test(snap.slots),
			"hard disk D2 summary/UI wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.cards.hardDiskController.drive2?.name === "harddisk2.po" &&
			m.cards.hardDiskController.drive2?.size === 4096 && m.cards.hardDiskController.drive2?.extension === ".po" &&
			m.warnings.some((w) => /Hard Disk Image D2/.test(w)),
			"hard disk D2 manifest/warning wrong: " + JSON.stringify([m.cards.hardDiskController, m.warnings]));

		/* ------------------------------------------- outputs + template fallback */
		await setCheckbox(conn, "chkGif", true);
		const gifTemplateSnap = await q(conn, `({ hidden: document.getElementById('gifFields').hidden,
			status: document.getElementById('summaryStatus').textContent, hints: document.getElementById('sumHints').textContent,
			name: document.getElementById('gifName').textContent, meta: document.getElementById('gifMeta').textContent,
			loaded: document.getElementById('gifName').classList.contains('loaded'),
			previewHidden: document.getElementById('gifPreview').hidden,
			previewSrc: document.getElementById('gifPreview').getAttribute('src') || '',
			previewW: document.getElementById('gifPreview').naturalWidth,
			previewH: document.getElementById('gifPreview').naturalHeight,
			previewRole: document.getElementById('gifPreview').getAttribute('role'),
			previewTitle: document.getElementById('gifPreview').title,
			clearDisabled: document.getElementById('btnClearGif').disabled,
			cardsAbsent: !document.getElementById('templateSamples') &&
				!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard') })`);
		need(gifTemplateSnap.hidden === false &&
			gifTemplateSnap.status === "Ready" &&
			!/GIF is checked/.test(gifTemplateSnap.hints) &&
			gifTemplateSnap.name === "Built-in GIF template" && gifTemplateSnap.loaded === false &&
			gifTemplateSnap.previewHidden === false && gifTemplateSnap.previewSrc.startsWith("blob:") &&
			gifTemplateSnap.previewW === 640 && gifTemplateSnap.previewH === 360 &&
			gifTemplateSnap.previewRole === "button" && /Click to enlarge/.test(gifTemplateSnap.previewTitle) &&
			gifTemplateSnap.cardsAbsent === true &&
			gifTemplateSnap.clearDisabled === true &&
			/640×360/.test(gifTemplateSnap.meta) && /animated/.test(gifTemplateSnap.meta) &&
			/built-in/.test(gifTemplateSnap.meta),
			"GIF template checkbox/preview wrong: " + JSON.stringify(gifTemplateSnap));
		await clickReal(conn, "gifPreview");
		const gifZoom = await waitFor(conn, `JSON.stringify((() => {
			const z = document.getElementById('imageZoom');
			const zimg = document.getElementById('imageZoomImg');
			const r = zimg.getBoundingClientRect();
			return { hidden: z.hidden, title: document.getElementById('imageZoomTitle').textContent,
				meta: document.getElementById('imageZoomMeta').textContent,
				src: zimg.getAttribute('src') || '', w: zimg.naturalWidth, h: zimg.naturalHeight,
				dialogRole: z.getAttribute('role'), modal: z.getAttribute('aria-modal'),
				rectW: Math.round(r.width), rectH: Math.round(r.height),
				openClass: document.documentElement.classList.contains('image-zoom-open'),
				focus: document.activeElement?.id || '' };
		})())`, (v) => !v.hidden && v.w === 640 && v.h === 360 && v.rectW > 160, "enlarged GIF preview");
		need(gifZoom.title === "Built-in GIF template" && gifZoom.src === gifTemplateSnap.previewSrc &&
			/gif/i.test(gifZoom.title) && gifZoom.dialogRole === "dialog" && gifZoom.modal === "true" &&
			gifZoom.openClass === true && gifZoom.focus === "imageZoomClose" && gifZoom.rectW > 160,
			"enlarged GIF preview dialog wrong: " + JSON.stringify(gifZoom));
		await click(conn, "imageZoomClose");
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('imageZoom').hidden,
			openClass: document.documentElement.classList.contains('image-zoom-open'),
			src: document.getElementById('imageZoomImg').getAttribute('src') || '',
			focus: document.activeElement?.id || '' })`,
			(v) => v.hidden && !v.openClass && !v.src && v.focus === "gifPreview", "close enlarged GIF preview");
		/* The same thumbnail must open repeatedly, not just once. */
		await clickReal(conn, "gifPreview");
		const gifZoomAgain = await waitFor(conn, `JSON.stringify((() => {
			const z = document.getElementById('imageZoom');
			const zi = document.getElementById('imageZoomImg');
			return { hidden: z.hidden, src: zi.getAttribute('src') || '', w: zi.naturalWidth, h: zi.naturalHeight,
				title: document.getElementById('imageZoomTitle').textContent };
		})())`, (v) => !v.hidden && v.src && v.w === 640 && v.h === 360, "reopened enlarged GIF preview");
		need(gifZoomAgain.title === "Built-in GIF template" && gifZoomAgain.src === gifTemplateSnap.previewSrc,
			"GIF preview did not reopen a second time: " + JSON.stringify(gifZoomAgain));
		await conn.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); true`);
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('imageZoom').hidden,
			src: document.getElementById('imageZoomImg').getAttribute('src') || '' })`,
			(v) => v.hidden && !v.src, "Escape closes enlarged GIF preview");
		m = await getManifest(conn);
		need(m.assets.gif?.name === "a2os-template.gif" && m.assets.gif?.extension === ".gif" &&
			m.assets.gif?.builtin === true && m.assets.gif?.width === 640 && m.assets.gif?.height === 360 &&
			m.assets.gif?.frames === 3, "built-in GIF manifest wrong: " + JSON.stringify(m.assets.gif));

		await setInputFiles(conn, "#gifInput", [coverGif]);
		const gifPreview = await waitFor(conn, `JSON.stringify((() => {
			const i = document.getElementById('gifPreview');
			const n = document.getElementById('gifName');
			return { loaded: n.classList.contains('loaded'), name: n.textContent, hidden: i.hidden,
				src: i.getAttribute('src') || '', w: i.naturalWidth, h: i.naturalHeight,
				clearDisabled: document.getElementById('btnClearGif').disabled };
		})())`, (v) => v.loaded && !v.hidden && v.src && v.w > 0, "GIF loaded/preview");
		need(/cover\.gif/.test(gifPreview.name) && gifPreview.clearDisabled === false,
			"GIF custom override wrong: " + JSON.stringify(gifPreview));
		m = await getManifest(conn);
		need(m.assets.gif?.name === "cover.gif" && m.assets.gif?.extension === ".gif" &&
			m.assets.gif?.width === 320 && m.assets.gif?.height === 170 && m.assets.gif?.builtin !== true,
			"GIF manifest wrong: " + JSON.stringify(m.assets.gif));
		snap = await q(conn, `({ status: document.getElementById('summaryStatus').textContent,
			errorsHidden: document.getElementById('formErrors').classList.contains('hidden'),
			msg: document.getElementById('gifMessage').textContent })`);
		need(snap.status === "Ready" && snap.errorsHidden && snap.msg === "", "GIF load did not stay valid: " + JSON.stringify(snap));

		await setCheckbox(conn, "chkPng", true);
		const pngTemplateSnap = await q(conn, `({ hidden: document.getElementById('pngFields').hidden,
			status: document.getElementById('summaryStatus').textContent, hints: document.getElementById('sumHints').textContent,
			name: document.getElementById('pngName').textContent, meta: document.getElementById('pngMeta').textContent,
			loaded: document.getElementById('pngName').classList.contains('loaded'),
			previewHidden: document.getElementById('pngPreview').hidden,
			previewSrc: document.getElementById('pngPreview').getAttribute('src') || '',
			previewW: document.getElementById('pngPreview').naturalWidth,
			previewH: document.getElementById('pngPreview').naturalHeight,
			previewRole: document.getElementById('pngPreview').getAttribute('role'),
			previewTitle: document.getElementById('pngPreview').title,
			clearDisabled: document.getElementById('btnClearPng').disabled,
			cardsAbsent: !document.getElementById('templateSamples') &&
				!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard') })`);
		need(pngTemplateSnap.hidden === false &&
			pngTemplateSnap.status === "Ready" &&
			!/PNG is checked/.test(pngTemplateSnap.hints) &&
			pngTemplateSnap.name === "Built-in PNG template" && pngTemplateSnap.loaded === false &&
			pngTemplateSnap.previewHidden === false && pngTemplateSnap.previewSrc.startsWith("blob:") &&
			pngTemplateSnap.previewW === 640 && pngTemplateSnap.previewH === 360 &&
			pngTemplateSnap.previewRole === "button" && /Click to enlarge/.test(pngTemplateSnap.previewTitle) &&
			pngTemplateSnap.cardsAbsent === true &&
			pngTemplateSnap.clearDisabled === true &&
			/640×360/.test(pngTemplateSnap.meta) && /built-in/.test(pngTemplateSnap.meta),
			"PNG template checkbox/preview wrong: " + JSON.stringify(pngTemplateSnap));
		await clickReal(conn, "pngPreview");
		const pngZoom = await waitFor(conn, `JSON.stringify((() => {
			const z = document.getElementById('imageZoom');
			const zimg = document.getElementById('imageZoomImg');
			const r = zimg.getBoundingClientRect();
			return { hidden: z.hidden, title: document.getElementById('imageZoomTitle').textContent,
				meta: document.getElementById('imageZoomMeta').textContent,
				src: zimg.getAttribute('src') || '', w: zimg.naturalWidth, h: zimg.naturalHeight,
				rectW: Math.round(r.width), rectH: Math.round(r.height) };
		})())`, (v) => !v.hidden && v.w === 640 && v.h === 360 && v.rectW > 160, "enlarged PNG preview");
		need(pngZoom.title === "Built-in PNG template" && pngZoom.src === pngTemplateSnap.previewSrc &&
			pngZoom.rectW > 160, "enlarged PNG preview dialog wrong: " + JSON.stringify(pngZoom));
		await click(conn, "imageZoomClose");
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('imageZoom').hidden,
			src: document.getElementById('imageZoomImg').getAttribute('src') || '' })`,
			(v) => v.hidden && !v.src, "close enlarged PNG preview");
		m = await getManifest(conn);
		need(m.assets.png?.name === "a2os-template.png" && m.assets.png?.extension === ".png" &&
			m.assets.png?.builtin === true && m.assets.png?.width === 640 && m.assets.png?.height === 360 &&
			m.assets.png?.frames === 1, "built-in PNG manifest wrong: " + JSON.stringify(m.assets.png));

		await setInputFiles(conn, "#pngInput", [coverPng]);
		const pngPreview = await waitFor(conn, `JSON.stringify((() => {
			const i = document.getElementById('pngPreview');
			const n = document.getElementById('pngName');
			return { loaded: n.classList.contains('loaded'), name: n.textContent, hidden: i.hidden,
				src: i.getAttribute('src') || '', w: i.naturalWidth, h: i.naturalHeight,
				clearDisabled: document.getElementById('btnClearPng').disabled };
		})())`, (v) => v.loaded && !v.hidden && v.src && v.w > 0, "PNG loaded/preview");
		need(/park-day\.png/.test(pngPreview.name) && pngPreview.clearDisabled === false,
			"PNG custom override wrong: " + JSON.stringify(pngPreview));
		m = await getManifest(conn);
		need(m.assets.png?.name === "park-day.png" && m.assets.png?.extension === ".png" &&
			m.assets.png?.width === 320 && m.assets.png?.height === 170 && m.assets.png?.builtin !== true,
			"PNG manifest wrong: " + JSON.stringify(m.assets.png));

		await setInputFiles(conn, "#htmlInput", [badTemplate]);
		snap = await q(conn, `({ msg: document.getElementById('htmlMessage').textContent,
			loaded: document.getElementById('htmlName').classList.contains('loaded') })`);
		need(/\.html or \.htm/.test(snap.msg) && !snap.loaded, "bad HTML template should be rejected: " + JSON.stringify(snap));
		await setInputFiles(conn, "#htmlInput", [templateHtml]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById('htmlName').classList.contains('loaded') })`,
			(v) => v.loaded, "HTML template loaded");
		m = await getManifest(conn);
		need(m.assets.htmlTemplate?.name === "template.html" && m.assets.htmlTemplate?.extension === ".html",
			"HTML template manifest wrong: " + JSON.stringify(m.assets.htmlTemplate));

		/* ------------------------------------------- no output validation */
		for (const id of ["chkGif", "chkPng", "chkHtml", "chkZip"]) await setCheckbox(conn, id, false);
		await click(conn, "btnCreate");
		await waitFor(conn, `JSON.stringify({ hidden: document.getElementById('formErrors').classList.contains('hidden'),
			text: document.getElementById('formErrorsList').textContent })`,
			(v) => !v.hidden && /Select at least one Create File/.test(v.text), "no-output validation");
		const noOutTemplates = await q(conn, `({ gifHidden: document.getElementById('gifFields').hidden,
			pngHidden: document.getElementById('pngFields').hidden,
			cardsAbsent: !document.getElementById('templateSamples') &&
				!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard') })`);
		need(noOutTemplates.gifHidden && noOutTemplates.pngHidden && noOutTemplates.cardsAbsent,
			"GIF/PNG fields should be hidden when no outputs are checked and template cards stay removed: " + JSON.stringify(noOutTemplates));
		for (const id of ["chkGif", "chkPng", "chkHtml", "chkZip"]) await setCheckbox(conn, id, true);
		snap = await q(conn, `({ errorsHidden: document.getElementById('formErrors').classList.contains('hidden'),
			gifHidden: document.getElementById('gifFields').hidden, pngHidden: document.getElementById('pngFields').hidden,
			htmlHidden: document.getElementById('htmlFields').hidden, zipHidden: document.getElementById('zipFields').hidden,
			cardsAbsent: !document.getElementById('templateSamples') &&
				!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard'),
			gifDisplay: getComputedStyle(document.getElementById('gifFields')).display,
			pngDisplay: getComputedStyle(document.getElementById('pngFields')).display,
			htmlDisplay: getComputedStyle(document.getElementById('htmlFields')).display,
			zipDisplay: getComputedStyle(document.getElementById('zipFields')).display,
			status: document.getElementById('summaryStatus').textContent })`);
		need(snap.errorsHidden && !snap.gifHidden && !snap.pngHidden && !snap.htmlHidden && !snap.zipHidden &&
			snap.gifDisplay !== "none" && snap.pngDisplay !== "none" && snap.htmlDisplay !== "none" &&
			snap.zipDisplay !== "none" && snap.cardsAbsent === true &&
			snap.status === "Ready",
			"re-enabling outputs wrong: " + JSON.stringify(snap));

		/* -------------------------------------------- package metadata */
		await setText(conn, "packageName", "A2OS Test Package");
		await setText(conn, "packageVersion", "2.3.4");
		await setText(conn, "packageHotkey", "Arrows/WASD Select, Enter Launch");
		await setSelect(conn, "defaultSpeed", "2");
		await setRadio(conn, "sdlVersion", "v3");
		snap = await q(conn, `({ name: document.getElementById('sumName').textContent,
			version: document.getElementById('sumVersion').textContent, speed: document.getElementById('sumSpeed').textContent,
			sdl: document.getElementById('sumSdl').textContent, hints: document.getElementById('sumHints').textContent })`);
		m = await getManifest(conn);
		need(m.package.hotkey === "Arrows/WASD Select, Enter Launch",
			"optional package hotkey not stored in manifest: " + JSON.stringify(m.package));
		need(snap.name === "A2OS Test Package" && snap.version === "2.3.4" && snap.speed === "2 MHz" &&
			snap.sdl === "SDL3 (experimental)" && /SDL3/.test(snap.hints), "package metadata summary wrong: " + JSON.stringify(snap));
		m = await getManifest(conn);
		need(m.package.sdlVersion === "v3" && m.warnings.some((w) => /SDL3/.test(w)), "SDL3 manifest/warning wrong");
		await setRadio(conn, "sdlVersion", "v2");

		/* ------------------------------------------------------- ZIP create */
		await click(conn, "btnCreate");
		const bundlePkg = await waitFor(conn, `JSON.stringify((() => {
			const p = window.A2OSPackager.lastPackage;
			if (!p) return null;
			return { manifest: p.manifest, runtime: p.runtime,
				files: p.files.map((f) => ({ format: f.format, filename: f.filename, size: f.size,
					blobType: f.blob.type, entries: f.entries ? f.entries.map((e) => ({ name: e.name, size: e.size })) : null })) };
		})())`, (v) => v && v.files && v.files.length === 4, "Create Package files", 20000);
		const baseName = "A2OS_Test_Package";
		const fileByFormat = Object.fromEntries(bundlePkg.files.map((f) => [f.format, f]));
		const zipFile = fileByFormat.zip, htmlFile = fileByFormat.html;
		const gifFile = fileByFormat.gif, pngFile = fileByFormat.png;
		need(JSON.stringify(bundlePkg.files.map((f) => f.format)) === JSON.stringify(["zip", "html", "gif", "png"]),
			"output file order is wrong: " + JSON.stringify(bundlePkg.files.map((f) => f.format)));
		need(zipFile && zipFile.filename === baseName + ".zip" && zipFile.blobType === "application/zip" && zipFile.size > 0,
			"ZIP file wrong: " + JSON.stringify(zipFile));
		need(htmlFile && htmlFile.filename === baseName + ".html" && htmlFile.blobType === "text/html;charset=utf-8" && htmlFile.size > 0,
			"HTML file wrong: " + JSON.stringify(htmlFile));
		need(gifFile && gifFile.filename === baseName + ".gif" && gifFile.blobType === "image/gif" &&
			gifFile.size > fs.statSync(coverGif).size && gifFile.size > htmlFile.size,
			"GIF output file wrong: " + JSON.stringify(gifFile));
		need(pngFile && pngFile.filename === baseName + ".png" && pngFile.blobType === "image/png" &&
			pngFile.size > fs.statSync(coverPng).size && pngFile.size > htmlFile.size,
			"PNG output file wrong: " + JSON.stringify(pngFile));
		need(bundlePkg.runtime === true, "package bundle did not include the runnable runtime (run make custom first)");
		const zipEntries = zipFile.entries.map((e) => e.name);
		const licenseBundleEntries = ["LICENSE", "NOTICE", "SBOM.md",
			"licenses/Reinette-II-plus-MIT.txt", "licenses/Puce6502-MIT.txt",
			"licenses/X16-Emulator-BSD-2-Clause.txt", "licenses/VERA_ATARI_PBI-BSD-2-Clause.txt",
			"licenses/GPL-2.0.txt", "licenses/Vera-Module-RBL-A2-GPL-3.0.txt",
			"licenses/Apple2TS-MIT.txt", "licenses/MouseInterface-MIT.txt",
			"licenses/ymfm-BSD-3-Clause.txt", "licenses/Emscripten-LICENSE.txt",
			"licenses/AppleWin-GPL-2.0.txt", "licenses/RetroBIOS-MIT.txt"];
		const wantEntries = ["manifest.json", "README.txt", "index.html",
			"run.bat", "run.sh", "serve.js",
			...licenseBundleEntries,
			"rom/diskII.rom", "rom/342-0303.rom", "rom/342-0304.rom", "rom/342-0265.rom", "rom/342-0270.rom",
			"wasm/a2web.wasm", "wasm/a2web.js", "ui/a2web-ui.css", "ui/a2web-ui.js",
			"fonts/font-normal.bmp", "fonts/font-reverse.bmp",
			"assets/sdcard.img", "assets/hard-disk-1.hdv", "assets/hard-disk-2.po", "assets/floppy-1.dsk",
			"assets/floppy-2.nib", "assets/cover.gif", "assets/cover.png", "assets/template.html"];
		need(JSON.stringify(zipEntries) === JSON.stringify(wantEntries),
			"ZIP entries wrong: " + JSON.stringify(zipEntries));

		m = bundlePkg.manifest;
		need(m.schema === "a2os.package/v1" && !Number.isNaN(Date.parse(m.generatedAt)),
			"manifest schema/timestamp wrong: " + JSON.stringify([m.schema, m.generatedAt]));
		need(m.package.name === "A2OS Test Package" && m.package.version === "2.3.4" &&
			m.package.sdlVersion === "v2" && m.package.renderer === "canvas2d" && m.package.webgl === false &&
			m.package.defaultSpeedMHz === 2 &&
			JSON.stringify(m.package.outputs) === JSON.stringify(["gif", "png", "html", "zip"]),
			"manifest package section wrong: " + JSON.stringify(m.package));
		need(m.hardware.model === "iiee" && m.hardware.label === "Apple //e (Enhanced)" &&
			m.hardware.cpu === "65C02" && m.hardware.memory === "128 KB" && m.hardware.memoryOption === "128" &&
			m.hardware.aux === "64K" &&
			JSON.stringify(m.hardware.roms) === JSON.stringify(["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom", "342-0270.rom"]),
			"manifest hardware section wrong: " + JSON.stringify(m.hardware));
		need(m.slots.slot2 === "vera" && m.slots.slot4 === "none" && m.slots.slot5 === "apple-mouse" &&
			m.slots.slot6 === "disk-ii" && m.slots.slot7 === "hard-disk-controller",
			"manifest slots wrong: " + JSON.stringify(m.slots));
		need(m.vera.slot === 2 && m.vera.board === "a2vera" && m.vera.ym2151 === true &&
			m.vera.renderer === "auto" && m.vera.irq === true && m.vera.sdcard?.name === "sdcard.img",
			"manifest VERA section wrong: " + JSON.stringify(m.vera));
		need(m.cards.mockingboard === null && m.cards.snesmax === null &&
			m.cards.appleMouse?.slot === 5 && m.cards.appleMouse?.eprom === "342-0270.rom" &&
			m.cards.diskII?.drive1?.size === 143360 && m.cards.diskII?.drive1?.extension === ".dsk" &&
			m.cards.diskII?.drive2?.size === 232960 && m.cards.diskII?.drive2?.extension === ".nib" &&
			m.cards.hardDiskController?.drive1?.name === "harddisk.hdv" &&
			m.cards.hardDiskController?.drive1?.size === 4096 &&
			m.cards.hardDiskController?.drive2?.name === "harddisk2.po" &&
			m.cards.hardDiskController?.drive2?.size === 4096 &&
			m.cards.hardDiskController?.drive2?.extension === ".po",
			"manifest cards section wrong: " + JSON.stringify(m.cards));
		need(m.assets.gif?.name === "cover.gif" && m.assets.gif?.width === 320 && m.assets.gif?.height === 170 &&
			m.assets.png?.name === "park-day.png" && m.assets.png?.width === 320 && m.assets.png?.height === 170 &&
			m.assets.htmlTemplate?.name === "template.html",
			"manifest assets section wrong: " + JSON.stringify(m.assets));
		need(JSON.stringify(m.output.formats) === JSON.stringify(["gif", "png", "html", "zip"]) &&
			m.output.zip?.embedAssets === true && m.output.zip?.compression === "deflate",
			"manifest output section wrong: " + JSON.stringify(m.output));
		need(m.license?.schema === "a2os.license-bundle/v1" && m.license?.spdx === "GPL-3.0-only" &&
			JSON.stringify(m.license?.files) === JSON.stringify(licenseBundleEntries),
			"manifest license section wrong: " + JSON.stringify(m.license));
		need(m.warnings.length === 1 && /Hard Disk Image D2/.test(m.warnings[0]) && /--hd/.test(m.warnings[0]),
			"manifest should carry only the Hard Disk Image D2 backend warning: " + JSON.stringify(m.warnings));

		const resultUi = await q(conn, `({ resultHidden: document.getElementById('resultCard').classList.contains('hidden'),
			title: document.getElementById('resultTitle').textContent,
			summary: document.getElementById('resultSummary').textContent,
			files: Array.from(document.querySelectorAll('#resultFiles .result-file')).map((row) => ({
				name: row.querySelector('.result-file-name')?.textContent,
				meta: row.querySelector('.result-file-meta')?.textContent,
				download: row.querySelector('a.result-download')?.download,
				href: row.querySelector('a.result-download')?.getAttribute('href') || '',
				actions: Array.from(row.querySelectorAll('a, button')).map((a) => ({
					tag: a.tagName,
					className: a.className,
					text: a.textContent,
					href: a.getAttribute('href') || '',
					download: a.getAttribute('download') || '',
					target: a.getAttribute('target') || '',
					rel: a.getAttribute('rel') || '',
					title: a.getAttribute('title') || '',
					ariaLabel: a.getAttribute('aria-label') || '',
					fontWeight: getComputedStyle(a).fontWeight
				}))
			})),
			status: document.getElementById('summaryStatus').textContent,
			footer: document.getElementById('packagerStatus').textContent,
			createDisabled: document.getElementById('btnCreate').disabled,
			createLabel: document.getElementById('btnCreate').textContent,
			errorsHidden: document.getElementById('formErrors').classList.contains('hidden'),
			busy: document.getElementById('app').classList.contains('is-busy') })`);
		const wantFileNames = [baseName + ".zip", baseName + ".html", baseName + ".gif", baseName + ".png"];
		need(resultUi.resultHidden === false && resultUi.title === "Packages ready" &&
			/4 files ready/.test(resultUi.summary) &&
			JSON.stringify(resultUi.files.map((f) => f.name)) === JSON.stringify(wantFileNames) &&
			resultUi.files.every((f) => f.download === f.name && f.href.startsWith("blob:")) &&
			/40 entries/.test(resultUi.files[0].meta) && /runnable runtime/.test(resultUi.files[0].meta) &&
			/single-file runtime/.test(resultUi.files[1].meta) &&
			/custom GIF cover \+ HTML/.test(resultUi.files[2].meta) &&
			/custom PNG cover \+ HTML/.test(resultUi.files[3].meta) &&
			resultUi.status === "Package created" && resultUi.footer.includes(zipFile.filename) &&
			resultUi.footer.includes(htmlFile.filename) &&
			resultUi.createDisabled === false && resultUi.createLabel === "Create Package" &&
			resultUi.errorsHidden === true && resultUi.busy === false,
			"result UI wrong: " + JSON.stringify(resultUi));
		const htmlActions = resultUi.files[1].actions;
		need(htmlActions.length === 2 &&
			htmlActions[0].className === "btn compact result-launch" && htmlActions[0].text === "Launch" &&
			htmlActions[0].href === htmlActions[1].href && htmlActions[0].href.startsWith("blob:") &&
			htmlActions[0].download === "" && htmlActions[0].target === "_blank" &&
			htmlActions[0].rel === "noopener noreferrer" && htmlActions[0].fontWeight === "800" &&
			htmlActions[1].className === "btn compact result-download" && /Download/.test(htmlActions[1].text),
			"HTML Launch button placement/attributes/bold weight wrong: " + JSON.stringify(htmlActions));
		for (const idx of [0, 2, 3]) {
			const actions = resultUi.files[idx].actions;
			const suffix = idx === 0 ? " contents" : " image";
			need(actions.length === 2 &&
				actions[0].tag === "BUTTON" && actions[0].className === "btn compact result-view" &&
				actions[0].text === "VIEW" && actions[0].href === "" && actions[0].fontWeight === "800" &&
				actions[0].ariaLabel === "View " + wantFileNames[idx] + suffix &&
				actions[1].className === "btn compact result-download" && /Download/.test(actions[1].text),
				"GIF/PNG/ZIP VIEW placement/attributes wrong on row " + idx + ": " + JSON.stringify(actions));
		}
		need(resultUi.files.every((f) => f.actions.every((a) => a.className !== "result-launch" || f.name === baseName + ".html")),
			"only the HTML row may carry a Launch button");

		/* Launch opens the single-file HTML in a new tab */
		const listTargets = async () =>
			(await (await fetch(`http://127.0.0.1:${conn.port}/json/list`)).json())
				.filter((t) => t.type === "page");
		const beforeLaunch = await listTargets();
		const clickResult = await conn.send("Runtime.evaluate", {
			expression: `document.querySelectorAll('#resultFiles .result-file')[1].querySelector('a.result-launch').click(); true`,
			awaitPromise: true, returnByValue: true, userGesture: true
		});
		need(!clickResult.exceptionDetails && clickResult.result?.value === true,
			"Launch click failed: " + JSON.stringify(clickResult));
		let launched = null;
		for (let i = 0; i < 80 && !launched; i++) {
			const now = await listTargets();
			launched = now.find((t) => !beforeLaunch.some((b) => b.id === t.id) && t.url && t.url.startsWith("blob:"));
			if (!launched) await sleep(100);
		}
		need(!!launched, "Launch did not open a new tab pointing at the generated blob HTML");
		if (launched) {
			console.log(`  Launch: opened new tab ${launched.id} -> ${launched.url}`);
			await fetch(`http://127.0.0.1:${conn.port}/json/close/${encodeURIComponent(launched.id)}`).catch(() => {});
		}

		/* ------------------------------------------------- GIF/PNG VIEW popup */
		const gifViewOpen = await q(conn, `(() => {
			const row = document.querySelectorAll('#resultFiles .result-file')[2];
			row.querySelector('button.result-view').click();
			const viewer = document.getElementById('resultViewer');
			const img = document.querySelector('#resultViewerBody img');
			return {
				hidden: viewer.hidden,
				openClass: document.documentElement.classList.contains('result-viewer-open'),
				title: document.getElementById('resultViewerTitle').textContent,
				meta: document.getElementById('resultViewerMeta').textContent,
				bodyClass: document.getElementById('resultViewerBody').className,
				imgSrc: img?.getAttribute('src') || '',
				rowHref: row.querySelector('a.result-download').getAttribute('href') || '',
				focus: document.activeElement?.id || '',
				dialogWidth: viewer.querySelector('.result-viewer-dialog')?.getBoundingClientRect().width || 0
			};
		})()`);
		need(gifViewOpen.hidden === false && gifViewOpen.openClass === true &&
			gifViewOpen.title === gifFile.filename &&
			/custom GIF cover \+ HTML/.test(gifViewOpen.meta) &&
			gifViewOpen.bodyClass === "result-viewer-body is-image" &&
			gifViewOpen.imgSrc === gifViewOpen.rowHref && gifViewOpen.imgSrc.startsWith("blob:") &&
			gifViewOpen.focus === "resultViewerClose" && gifViewOpen.dialogWidth > 400,
			"GIF VIEW popup wrong: " + JSON.stringify(gifViewOpen));
		const gifViewDims = await waitFor(conn, `JSON.stringify((() => {
			const img = document.querySelector('#resultViewerBody img');
			return { w: img?.naturalWidth || 0, h: img?.naturalHeight || 0 };
		})())`, (v) => v.w > 0, "GIF VIEW image decode");
		need(gifViewDims.h > 0, "GIF VIEW popup image did not decode: " + JSON.stringify(gifViewDims));
		await conn.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); true`);
		const afterGifViewClose = await q(conn, `({
			hidden: document.getElementById('resultViewer').hidden,
			openClass: document.documentElement.classList.contains('result-viewer-open'),
			focusIsView: document.activeElement?.classList.contains('result-view') || false,
			focusTitle: document.activeElement?.title || '',
			children: document.getElementById('resultViewerBody').children.length,
			meta: document.getElementById('resultViewerMeta').textContent
		})`);
		need(afterGifViewClose.hidden === true && afterGifViewClose.openClass === false &&
			afterGifViewClose.focusIsView === true &&
			afterGifViewClose.focusTitle === "View " + gifFile.filename + " image" &&
			afterGifViewClose.children === 0 && afterGifViewClose.meta === "",
			"Esc did not close the GIF VIEW popup and restore focus: " + JSON.stringify(afterGifViewClose));

		const pngViewOpen = await q(conn, `(() => {
			const row = document.querySelectorAll('#resultFiles .result-file')[3];
			row.querySelector('button.result-view').click();
			const viewer = document.getElementById('resultViewer');
			const img = document.querySelector('#resultViewerBody img');
			return {
				hidden: viewer.hidden,
				title: document.getElementById('resultViewerTitle').textContent,
				meta: document.getElementById('resultViewerMeta').textContent,
				bodyClass: document.getElementById('resultViewerBody').className,
				imgSrc: img?.getAttribute('src') || '',
				rowHref: row.querySelector('a.result-download').getAttribute('href') || '',
				focus: document.activeElement?.id || ''
			};
		})()`);
		need(pngViewOpen.hidden === false && pngViewOpen.title === pngFile.filename &&
			/custom PNG cover \+ HTML/.test(pngViewOpen.meta) &&
			pngViewOpen.bodyClass === "result-viewer-body is-image" &&
			pngViewOpen.imgSrc === pngViewOpen.rowHref && pngViewOpen.imgSrc.startsWith("blob:") &&
			pngViewOpen.focus === "resultViewerClose", "PNG VIEW popup wrong: " + JSON.stringify(pngViewOpen));
		const pngViewDims = await waitFor(conn, `JSON.stringify((() => {
			const img = document.querySelector('#resultViewerBody img');
			return { w: img?.naturalWidth || 0, h: img?.naturalHeight || 0 };
		})())`, (v) => v.w > 0, "PNG VIEW image decode");
		need(pngViewDims.h > 0, "PNG VIEW popup image did not decode: " + JSON.stringify(pngViewDims));
		await click(conn, "resultViewerClose");
		const afterPngViewClose = await q(conn, `({
			hidden: document.getElementById('resultViewer').hidden,
			focusTitle: document.activeElement?.title || ''
		})`);
		need(afterPngViewClose.hidden === true &&
			afterPngViewClose.focusTitle === "View " + pngFile.filename + " image",
			"Close button did not close PNG VIEW popup and restore focus: " + JSON.stringify(afterPngViewClose));

		/* --------------------------------------------------- ZIP VIEW popup */
		const zipViewOpen = await q(conn, `(() => {
			const row = document.querySelectorAll('#resultFiles .result-file')[0];
			row.querySelector('button.result-view').click();
			const viewer = document.getElementById('resultViewer');
			const browser = viewer.querySelector('.zip-browser');
			const buttons = Array.from(viewer.querySelectorAll('button.zip-entry'));
			const active = viewer.querySelector('button.zip-entry.active');
			return {
				hidden: viewer.hidden,
				openClass: document.documentElement.classList.contains('result-viewer-open'),
				title: document.getElementById('resultViewerTitle').textContent,
				meta: document.getElementById('resultViewerMeta').textContent,
				bodyClass: document.getElementById('resultViewerBody').className,
				sidebarCount: viewer.querySelector('.zip-sidebar-count')?.textContent || '',
				entries: buttons.map((b) => b.dataset.entry),
				active: active?.dataset.entry || '',
				pressed: active?.getAttribute('aria-pressed') || '',
				previewName: viewer.querySelector('.zip-preview-name')?.textContent || '',
				previewMeta: viewer.querySelector('.zip-preview-meta')?.textContent || '',
				previewText: viewer.querySelector('.zip-preview-content .zip-text')?.textContent || '',
				focus: document.activeElement?.id || '',
				browserWidth: browser?.getBoundingClientRect().width || 0
			};
		})()`);
		need(zipViewOpen.hidden === false && zipViewOpen.openClass === true &&
			zipViewOpen.title === zipFile.filename && /40 entries/.test(zipViewOpen.meta) &&
			zipViewOpen.bodyClass === "result-viewer-body is-zip" &&
			zipViewOpen.sidebarCount === "40 files" &&
			JSON.stringify(zipViewOpen.entries) === JSON.stringify(wantEntries) &&
			zipViewOpen.active === "manifest.json" && zipViewOpen.pressed === "true" &&
			zipViewOpen.previewName === "manifest.json" &&
			zipViewOpen.previewText.includes('"schema": "a2os.package/v1"') &&
			zipViewOpen.previewText.includes('"name": "A2OS Test Package"') &&
			zipViewOpen.focus === "resultViewerClose" && zipViewOpen.browserWidth > 400,
			"ZIP VIEW popup wrong: " + JSON.stringify({ ...zipViewOpen, previewText: zipViewOpen.previewText.slice(0, 100) }));

		const readmeView = await q(conn, `(() => {
			const viewer = document.getElementById('resultViewer');
			viewer.querySelector('button.zip-entry[data-entry="README.txt"]').click();
			const active = viewer.querySelector('button.zip-entry.active');
			return {
				active: active?.dataset.entry || '',
				pressed: active?.getAttribute('aria-pressed') || '',
				previewName: viewer.querySelector('.zip-preview-name')?.textContent || '',
				previewMeta: viewer.querySelector('.zip-preview-meta')?.textContent || '',
				text: viewer.querySelector('.zip-preview-content .zip-text')?.textContent || ''
			};
		})()`);
		need(readmeView.active === "README.txt" && readmeView.pressed === "true" &&
			readmeView.previewName === "README.txt" && / · text$/.test(readmeView.previewMeta) &&
			readmeView.text.includes("A2OS Test Package") && readmeView.text.includes("License & notices"),
			"ZIP README preview wrong: " + JSON.stringify({ ...readmeView, text: readmeView.text.slice(0, 100) }));

		const licenseView = await q(conn, `(() => {
			const viewer = document.getElementById('resultViewer');
			viewer.querySelector('button.zip-entry[data-entry="LICENSE"]').click();
			return {
				active: viewer.querySelector('button.zip-entry.active')?.dataset.entry || '',
				text: viewer.querySelector('.zip-preview-content .zip-text')?.textContent || ''
			};
		})()`);
		need(licenseView.active === "LICENSE" && /GNU GENERAL PUBLIC LICENSE/.test(licenseView.text) &&
			/Version 3/.test(licenseView.text),
			"ZIP LICENSE text preview wrong: " + JSON.stringify({ ...licenseView, text: licenseView.text.slice(0, 100) }));

		const zipImageView = await q(conn, `(() => {
			const viewer = document.getElementById('resultViewer');
			viewer.querySelector('button.zip-entry[data-entry="assets/cover.gif"]').click();
			const img = viewer.querySelector('.zip-image-preview img');
			return {
				active: viewer.querySelector('button.zip-entry.active')?.dataset.entry || '',
				previewMeta: viewer.querySelector('.zip-preview-meta')?.textContent || '',
				hasImage: !!img,
				src: img?.getAttribute('src') || ''
			};
		})()`);
		need(zipImageView.active === "assets/cover.gif" && / · image$/.test(zipImageView.previewMeta) &&
			zipImageView.hasImage && zipImageView.src.startsWith("blob:"),
			"ZIP image preview wrong: " + JSON.stringify(zipImageView));
		const zipImageDims = await waitFor(conn, `JSON.stringify((() => {
			const img = document.querySelector('#resultViewer .zip-image-preview img');
			return { w: img?.naturalWidth || 0, h: img?.naturalHeight || 0 };
		})())`, (v) => v.w > 0, "ZIP image preview decode");
		need(zipImageDims.h > 0, "ZIP cover image did not decode in the viewer: " + JSON.stringify(zipImageDims));

		const wasmView = await q(conn, `(() => {
			const viewer = document.getElementById('resultViewer');
			viewer.querySelector('button.zip-entry[data-entry="wasm/a2web.wasm"]').click();
			return {
				active: viewer.querySelector('button.zip-entry.active')?.dataset.entry || '',
				previewName: viewer.querySelector('.zip-preview-name')?.textContent || '',
				previewMeta: viewer.querySelector('.zip-preview-meta')?.textContent || '',
				note: viewer.querySelector('.zip-binary-note')?.textContent || '',
				hex: viewer.querySelector('.zip-hex')?.textContent || ''
			};
		})()`);
		need(wasmView.active === "wasm/a2web.wasm" && wasmView.previewName === "wasm/a2web.wasm" &&
			/ · binary$/.test(wasmView.previewMeta) && wasmView.note.includes("Binary file") &&
			wasmView.hex.startsWith("00 61 73 6d"),
			"ZIP binary entry preview wrong: " + JSON.stringify(wasmView));
		await conn.evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); true`);
		const afterZipViewClose = await q(conn, `({
			hidden: document.getElementById('resultViewer').hidden,
			openClass: document.documentElement.classList.contains('result-viewer-open'),
			focusIsView: document.activeElement?.classList.contains('result-view') || false,
			focusTitle: document.activeElement?.title || '',
			children: document.getElementById('resultViewerBody').children.length
		})`);
		need(afterZipViewClose.hidden === true && afterZipViewClose.openClass === false &&
			afterZipViewClose.focusIsView === true &&
			afterZipViewClose.focusTitle === "View " + zipFile.filename + " contents" &&
			afterZipViewClose.children === 0,
			"Esc did not close the ZIP VIEW popup and restore focus: " + JSON.stringify(afterZipViewClose));

		/* read the generated ZIP back out of the page and validate it */
		const zipB64 = await blobBase64(conn, "zip");
		const zipBuf = Buffer.from(zipB64, "base64");
		const zip = inspectZip(zipBuf);
		need(zip.count === wantEntries.length &&
			JSON.stringify(zip.entries.map((e) => e.name)) === JSON.stringify(wantEntries),
			"real ZIP central directory differs: " + JSON.stringify(zip.entries.map((e) => e.name)));
		need(zip.entries.every((e) => e.method === 0 || e.method === 8), "ZIP uses an unexpected compression method");
		const manifestInZip = JSON.parse(zipEntryData(zipBuf, zip, "manifest.json").toString("utf8"));
		need(manifestInZip.package.name === "A2OS Test Package" &&
			manifestInZip.package.version === "2.3.4" &&
			JSON.stringify(manifestInZip.package.outputs) === JSON.stringify(["gif", "png", "html", "zip"]),
			"manifest.json inside ZIP differs from the created manifest");
		const readmeInZip = zipEntryData(zipBuf, zip, "README.txt").toString("utf8");
		need(/A2OS Test Package/.test(readmeInZip) && /Output targets: .*HTML/.test(readmeInZip) &&
			/deflate/.test(readmeInZip) && /Choose package folder/.test(readmeInZip) &&
			/run\.bat/.test(readmeInZip) && /run\.sh/.test(readmeInZip) && /serve\.js/.test(readmeInZip) &&
			/serve its folder over HTTP/.test(readmeInZip) &&
			/rom\/<name>\.rom/.test(readmeInZip) && /wasm\/a2web\.wasm/.test(readmeInZip) &&
			/ui\/a2web-ui\.css/.test(readmeInZip) &&
			/License & notices/.test(readmeInZip) && /GPL-3\.0-only/.test(readmeInZip) &&
			/LICENSE and NOTICE/.test(readmeInZip) && /SBOM\.md/.test(readmeInZip) &&
			/licenses\//.test(readmeInZip) && /Info\s+dialog/.test(readmeInZip) &&
			/not\s+covered by the project license/.test(readmeInZip),
			"README.txt inside ZIP is missing license/notice content");
		const sdInZip = zipEntryData(zipBuf, zip, "assets/sdcard.img");
		need(sdInZip.length === 512 * 1024 && sdInZip.every((b) => b === 0), "ZIP SDCard payload differs from the selected file");
		const gifInZip = zipEntryData(zipBuf, zip, "assets/cover.gif");
		need(gifInZip.equals(fs.readFileSync(coverGif)), "ZIP GIF payload differs from the selected file");
		need(zipEntryData(zipBuf, zip, "assets/hard-disk-1.hdv").equals(fs.readFileSync(hardDisk)),
			"ZIP Hard Disk Image D1 payload differs from the selected file");
		need(zipEntryData(zipBuf, zip, "assets/hard-disk-2.po").equals(fs.readFileSync(hardDisk2)),
			"ZIP Hard Disk Image D2 payload differs from the selected file");
		need(zipEntryData(zipBuf, zip, "assets/floppy-1.dsk").equals(fs.readFileSync(floppy1)) &&
			zipEntryData(zipBuf, zip, "assets/floppy-2.nib").equals(fs.readFileSync(floppy2)),
			"ZIP Floppy Image D1/D2 payload differs from the selected files");
		need(zipEntryData(zipBuf, zip, "wasm/a2web.wasm").equals(fs.readFileSync(path.join(webDir, "custom", "a2web.wasm"))) &&
			zipEntryData(zipBuf, zip, "wasm/a2web.js").equals(fs.readFileSync(path.join(webDir, "custom", "a2web.js"))) &&
			zipEntryData(zipBuf, zip, "ui/a2web-ui.css").equals(fs.readFileSync(path.join(webDir, "custom", "a2web-ui.css"))) &&
			zipEntryData(zipBuf, zip, "ui/a2web-ui.js").equals(fs.readFileSync(path.join(webDir, "custom", "a2web-ui.js"))) &&
			zipEntryData(zipBuf, zip, "fonts/font-normal.bmp").equals(fs.readFileSync(path.join(webDir, "custom", "fonts", "font-normal.bmp"))),
			"ZIP runnable runtime payload differs from the custom build");
		for (const name of ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom", "342-0270.rom"]) {
			need(zipEntryData(zipBuf, zip, "rom/" + name).equals(fs.readFileSync(path.join(root, "rom", name))),
				"ZIP ROM payload differs from rom/" + name);
		}
		for (const name of licenseBundleEntries) {
			need(zipEntryData(zipBuf, zip, name).equals(fs.readFileSync(path.join(root, ...name.split("/")))),
				"ZIP license bundle payload differs from " + name);
		}
		const zipIndexText = zipEntryData(zipBuf, zip, "index.html").toString("utf8");
		need(/id="appleCanvas"/.test(zipIndexText) &&
			/src=["']wasm\/a2web\.js["']/.test(zipIndexText) &&
			/src=["']ui\/a2web-ui\.js["']/.test(zipIndexText) &&
			/href=["']ui\/a2web-ui\.css["']/.test(zipIndexText) &&
			!/A2WEB_PACKAGE_MANIFEST/.test(zipIndexText) &&
			!/A2WEB_EMBEDDED_ASSETS/.test(zipIndexText) &&
			!/A2WEB_WASM_BASE64/.test(zipIndexText) &&
			!/A2WEB_LICENSE_BUNDLE/.test(zipIndexText) &&
			!/package-readme/.test(zipIndexText) &&
			!/"assets\/sdcard\.img"/.test(zipIndexText) &&
			zipIndexText.length < 60000,
			"ZIP runtime index.html is not the small external-file shell: " + zipIndexText.length);
		/* standalone HTML runtime + GIF/PNG polyglot outputs */
		const htmlText = await conn.evalJs(`window.A2OSPackager.lastPackage.files.find((f) => f.format === "html").blob.text()`);
		need(/^<!DOCTYPE html>/i.test(htmlText) && htmlText.includes('id="appleCanvas"') &&
			htmlText.includes("window.A2WEB_PACKAGE_MANIFEST") &&
			htmlText.includes("window.A2WEB_EMBEDDED_ASSETS") &&
			htmlText.includes("window.A2WEB_WASM_BASE64") &&
			htmlText.includes("window.A2WEB_LICENSE_BUNDLE") &&
			htmlText.includes('"licenses/ymfm-BSD-3-Clause.txt"') &&
			htmlText.includes("package-readme") &&
			htmlText.includes('"assets/sdcard.img"') && htmlText.includes('"rom/diskII.rom"') &&
			!/src=["']a2web\.js["']/.test(htmlText) && !/href=["']a2web-ui\.css["']/.test(htmlText),
			"standalone HTML runtime is missing embedded runtime/config/assets/readme or still links external files");
		need(zipIndexText !== htmlText && zipIndexText.length * 50 < htmlText.length,
			"ZIP index.html duplicates the standalone embedded HTML instead of referencing external files");
		const runBatText = zipEntryData(zipBuf, zip, "run.bat").toString("utf8");
		const runShText = zipEntryData(zipBuf, zip, "run.sh").toString("utf8");
		const serveJsText = zipEntryData(zipBuf, zip, "serve.js").toString("utf8");
		need(/^@echo off/.test(runBatText) && /node serve\.js/.test(runBatText) &&
			/http\.server 8000/.test(runBatText) && /127\.0\.0\.1:8000\/index\.html/.test(runBatText) &&
			/^#!\/bin\/sh/.test(runShText) && /exec node serve\.js/.test(runShText) &&
			/http\.server "\$PORT"/.test(runShText) &&
			/application\/wasm/.test(serveJsText) && /server\.listen\(0, "127\.0\.0\.1"/.test(serveJsText) &&
			/--no-open/.test(serveJsText),
			"ZIP launchers (run.bat/run.sh/serve.js) are missing required content");
		const tmpServePath = path.join(webDir, "build", "test-zip-serve.js");
		fs.writeFileSync(tmpServePath, serveJsText);
		const serveSyntax = spawnSync(process.execPath, ["--check", tmpServePath], { encoding: "utf8" });
		fs.rmSync(tmpServePath, { force: true });
		need(serveSyntax.status === 0, "ZIP serve.js fails node --check: " + (serveSyntax.stderr || ""));
		if (process.platform === "win32") {
			const tmpBatDir = path.join(webDir, "build", "test-run-bat");
			fs.mkdirSync(tmpBatDir, { recursive: true });
			fs.writeFileSync(path.join(tmpBatDir, "run.bat"), zipEntryData(zipBuf, zip, "run.bat"));
			fs.writeFileSync(path.join(tmpBatDir, "serve.js"), 'console.log("RUNBAT_NODE_OK"); process.exit(0);\n');
			const batRun = spawnSync("cmd.exe", ["/c", "run.bat"], { cwd: tmpBatDir, encoding: "utf8" });
			fs.rmSync(tmpBatDir, { recursive: true, force: true });
			need(batRun.status === 0 && /RUNBAT_NODE_OK/.test(batRun.stdout || ""),
				"ZIP run.bat Node path failed: " + JSON.stringify([batRun.status, batRun.stdout, batRun.stderr]));
		}
		const gifOut = Buffer.from(await blobBase64(conn, "gif"), "base64");
		const coverGifBuf = fs.readFileSync(coverGif);
		need(gifOut.subarray(0, coverGifBuf.length).equals(coverGifBuf) &&
			gifOut.subarray(coverGifBuf.length).toString("utf8") === htmlText,
			"GIF output is not graphic prefix + the same single-file HTML");
		const pngOut = Buffer.from(await blobBase64(conn, "png"), "base64");
		const htmlBuf = Buffer.from(htmlText, "utf8");
		need(pngOut.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
			pngOut.length > htmlBuf.length && pngOut.subarray(pngOut.length - htmlBuf.length).equals(htmlBuf),
			"PNG output is not PNG graphic + the same single-file HTML");
		const methods = zip.entries.map((e) => e.method);
		console.log(`  ZIP: ${zipFile.filename} ${zipFile.size} bytes · ${zip.entries.length} entries · methods ${JSON.stringify(methods)}`);
		console.log(`  files: ${bundlePkg.files.map((f) => `${f.filename} (${f.size} B)`).join(" + ")}`);

		if (!o.noScreenshot) {
			try {
				fs.mkdirSync(path.join(root, "web", "build"), { recursive: true });
				const metrics = await conn.send("Page.getLayoutMetrics");
				const cs = metrics.cssContentSize || metrics.contentSize;
				let shot;
				try {
					shot = await conn.send("Page.captureScreenshot", {
						format: "png", captureBeyondViewport: true,
						clip: { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.ceil(cs.height), scale: 1 }
					});
				} catch (e) {
					shot = await conn.send("Page.captureScreenshot", { format: "png" });
				}
				const outShot = path.join(root, "web", "build", "test-packager.png");
				fs.writeFileSync(outShot, Buffer.from(shot.data, "base64"));
				console.log("  screenshot: " + path.relative(root, outShot));
			} catch (e) { console.warn("  screenshot skipped: " + e.message); }
		}

		/* ------------------------------- ZIP unchecked -> HTML + GIF + PNG files */
		await setCheckbox(conn, "chkZip", false);
		snap = await q(conn, `({ zipHidden: document.getElementById('zipFields').hidden,
			status: document.getElementById('summaryStatus').textContent, outputs: document.getElementById('sumOutputs').textContent,
			resultHidden: document.getElementById('resultCard').classList.contains('hidden') })`);
		need(snap.zipHidden === true && snap.status === "Ready" && !snap.outputs.includes("ZIP") && snap.resultHidden === true,
			"unchecking ZIP did not update UI/result: " + JSON.stringify(snap));
		await click(conn, "btnCreate");
		const noZipPkg = await waitFor(conn, `JSON.stringify((() => {
			const p = window.A2OSPackager.lastPackage;
			if (!p) return null;
			return { manifest: p.manifest, files: p.files.map((f) => ({ format: f.format, filename: f.filename,
				size: f.size, blobType: f.blob.type })) };
		})())`, (v) => v && v.files && v.files.length === 3, "Create Package HTML/GIF/PNG", 20000);
		need(JSON.stringify(noZipPkg.files.map((f) => f.format)) === JSON.stringify(["html", "gif", "png"]),
			"ZIP-unchecked outputs are wrong: " + JSON.stringify(noZipPkg.files.map((f) => f.format)));
		need(noZipPkg.files[0].filename === baseName + ".html" && noZipPkg.files[0].blobType === "text/html;charset=utf-8" &&
			noZipPkg.files[1].filename === baseName + ".gif" && noZipPkg.files[2].filename === baseName + ".png",
			"ZIP-unchecked filenames/types wrong: " + JSON.stringify(noZipPkg.files));
		need(JSON.stringify(noZipPkg.manifest.package.outputs) === JSON.stringify(["gif", "png", "html"]) &&
			noZipPkg.manifest.output.zip === null,
			"ZIP-unchecked manifest should not contain ZIP output: " + JSON.stringify(noZipPkg.manifest.output));
		need(noZipPkg.manifest.package.name === "A2OS Test Package" && noZipPkg.manifest.schema === "a2os.package/v1",
			"ZIP-unchecked manifest identity wrong");
		const noZipUi = await q(conn, `({ summary: document.getElementById('resultSummary').textContent,
			files: Array.from(document.querySelectorAll('#resultFiles .result-file')).map((row) => ({
				name: row.querySelector('.result-file-name')?.textContent,
				download: row.querySelector('a.result-download')?.download })) })`);
		need(/3 files ready/.test(noZipUi.summary) &&
			JSON.stringify(noZipUi.files.map((f) => f.name)) === JSON.stringify([baseName + ".html", baseName + ".gif", baseName + ".png"]) &&
			noZipUi.files.every((f) => f.download === f.name),
			"ZIP-unchecked result UI wrong: " + JSON.stringify(noZipUi));

		/* ---------------------------------------------------------- Restart */
		await click(conn, "btnRestart");
		const afterReset = await q(conn, `({
			model: document.querySelector('input[name="model"]:checked')?.value,
			memValue: document.getElementById('memorySelect').value,
			slots: ['1','2','3','4','5','6','7'].map((s) => document.getElementById('slot' + s + 'Card').value),
			packageName: document.getElementById('packageName').value,
			version: document.getElementById('packageVersion').value,
			hotkey: document.getElementById('packageHotkey').value,
			sdl: document.querySelector('input[name="sdlVersion"]:checked')?.value,
			speed: document.getElementById('defaultSpeed').value,
			outputs: ['chkGif','chkPng','chkHtml','chkZip'].map((id) => document.getElementById(id).checked),
			embed: document.getElementById('chkEmbedAssets').checked,
			compression: document.getElementById('zipCompression').value,
			sd: document.getElementById('sdcardName').textContent,
			f1: document.getElementById('floppy1Name').textContent,
			f2: document.getElementById('floppy2Name').textContent,
			hd: document.getElementById('hdName').textContent,
			hd2: document.getElementById('hd2Name').textContent,
			gifName: document.getElementById('gifName').textContent,
			pngName: document.getElementById('pngName').textContent,
			htmlName: document.getElementById('htmlName').textContent,
			gifHiddenPreview: document.getElementById('gifPreview').hidden,
			pngHiddenPreview: document.getElementById('pngPreview').hidden,
			gifFieldsHidden: document.getElementById('gifFields').hidden,
			pngFieldsHidden: document.getElementById('pngFields').hidden,
			htmlFieldsHidden: document.getElementById('htmlFields').hidden,
			zipFieldsHidden: document.getElementById('zipFields').hidden,
			cardsAbsent: !document.getElementById('templateSamples') &&
				!document.getElementById('gifTemplateCard') && !document.getElementById('pngTemplateCard'),
			zoomHidden: document.getElementById('imageZoom').hidden,
			resultViewerHidden: document.getElementById('resultViewer').hidden,
			messagesEmpty: Array.from(document.querySelectorAll('.field-msg')).every((e) => e.textContent === ''),
			invalidCount: document.querySelectorAll('.field-invalid').length,
			resultHidden: document.getElementById('resultCard').classList.contains('hidden'),
			errorsHidden: document.getElementById('formErrors').classList.contains('hidden'),
			status: document.getElementById('summaryStatus').textContent,
			last: window.A2OSPackager.lastPackage === null,
			busy: document.getElementById('app').classList.contains('is-busy')
		})`);
		need(afterReset.model === "iiee" && afterReset.memValue === "128" &&
			JSON.stringify(afterReset.slots) === JSON.stringify(["none", "vera", "none", "mockingboard", "apple-mouse", "disk-ii", "hard-disk-controller"]) &&
			afterReset.packageName === "A2OS_Customer_Package" && afterReset.version === "1.0.0" &&
			afterReset.hotkey === "" && afterReset.sdl === "v2" && afterReset.speed === "1" &&
			JSON.stringify(afterReset.outputs) === JSON.stringify([false, false, true, true]) &&
			afterReset.embed === true && afterReset.compression === "deflate",
			"Restart did not restore defaults: " + JSON.stringify(afterReset));
		need(afterReset.sd.startsWith("None") && afterReset.f1.startsWith("None") && afterReset.f2.startsWith("None") &&
			afterReset.hd.startsWith("None") && afterReset.hd2.startsWith("None") &&
			afterReset.gifName === "Built-in GIF template" && afterReset.pngName === "Built-in PNG template" &&
			afterReset.htmlName === "Default A2OS shell" &&
			afterReset.gifHiddenPreview === false && afterReset.pngHiddenPreview === false &&
			afterReset.cardsAbsent === true && afterReset.zoomHidden === true && afterReset.resultViewerHidden === true,
			"Restart did not clear custom files back to templates: " + JSON.stringify(afterReset));
		need(afterReset.gifFieldsHidden === true && afterReset.pngFieldsHidden === true &&
			afterReset.htmlFieldsHidden === false && afterReset.zipFieldsHidden === false &&
			afterReset.messagesEmpty === true && afterReset.invalidCount === 0 &&
			afterReset.resultHidden === true && afterReset.errorsHidden === true &&
			afterReset.status === "Ready" && afterReset.last === true && afterReset.busy === false,
			"Restart did not clear state/UI errors: " + JSON.stringify(afterReset));

		/* built-in GIF/PNG templates produce files without custom uploads */
		await setCheckbox(conn, "chkGif", true);
		await setCheckbox(conn, "chkPng", true);
		await setCheckbox(conn, "chkHtml", false);
		await setCheckbox(conn, "chkZip", false);
		await click(conn, "btnCreate");
		const tplPkg = await waitFor(conn, `JSON.stringify((() => {
			const p = window.A2OSPackager.lastPackage;
			if (!p) return null;
			return { manifest: p.manifest, files: p.files.map((f) => ({ format: f.format, filename: f.filename,
				size: f.size, blobType: f.blob.type })) };
		})())`, (v) => v && v.files && v.files.length === 2 && v.manifest?.assets?.gif?.builtin === true,
			"built-in template outputs", 20000);
		const tplBase = "A2OS_Customer_Package";
		need(JSON.stringify(tplPkg.files.map((f) => f.format)) === JSON.stringify(["gif", "png"]) &&
			tplPkg.files[0].filename === tplBase + ".gif" && tplPkg.files[0].blobType === "image/gif" &&
			tplPkg.files[1].filename === tplBase + ".png" && tplPkg.files[1].blobType === "image/png",
			"built-in template output files wrong: " + JSON.stringify(tplPkg.files));
		need(JSON.stringify(tplPkg.manifest.package.outputs) === JSON.stringify(["gif", "png"]) &&
			tplPkg.manifest.output.zip === null &&
			tplPkg.manifest.assets.gif?.builtin === true && tplPkg.manifest.assets.gif?.frames === 3 &&
			tplPkg.manifest.assets.png?.builtin === true && tplPkg.manifest.assets.png?.frames === 1,
			"built-in template manifest wrong: " + JSON.stringify(tplPkg.manifest.assets));
		const tplGifOut = Buffer.from(await blobBase64(conn, "gif"), "base64");
		const tplPngOut = Buffer.from(await blobBase64(conn, "png"), "base64");
		const tplGifBytes = fs.readFileSync(path.join(webDir, "packager", "template.gif"));
		const tplPngBytes = fs.readFileSync(path.join(webDir, "packager", "template.png"));
		need(tplGifOut.subarray(0, tplGifBytes.length).equals(tplGifBytes) &&
			/window\.A2WEB_PACKAGE_MANIFEST/.test(tplGifOut.subarray(tplGifBytes.length).toString("utf8")) &&
			/window\.A2WEB_LICENSE_BUNDLE/.test(tplGifOut.subarray(tplGifBytes.length).toString("utf8")) &&
			tplPngOut.subarray(0, tplPngBytes.length).equals(tplPngBytes) &&
			/window\.A2WEB_PACKAGE_MANIFEST/.test(tplPngOut.subarray(tplPngBytes.length).toString("utf8")) &&
			/window\.A2WEB_LICENSE_BUNDLE/.test(tplPngOut.subarray(tplPngBytes.length).toString("utf8")),
			"built-in template outputs are not template graphic prefix + the same HTML runtime with license bundle");
		const tplImgDims = JSON.parse(await conn.evalJs(`(async () => {
			const dims = async (fmt) => {
				const f = window.A2OSPackager.lastPackage.files.find((x) => x.format === fmt);
				const img = new Image();
				await new Promise((resolve, reject) => {
					img.onload = () => resolve();
					img.onerror = () => reject(new Error("cannot decode " + fmt + " output"));
					img.src = URL.createObjectURL(f.blob);
				});
				return [img.naturalWidth, img.naturalHeight];
			};
			return JSON.stringify({ gif: await dims("gif"), png: await dims("png") });
		})()`));
		need(JSON.stringify(tplImgDims.gif) === JSON.stringify([640, 360]) &&
			JSON.stringify(tplImgDims.png) === JSON.stringify([640, 360]),
			"GIF/PNG polyglot outputs do not decode as 640x360 images: " + JSON.stringify(tplImgDims));
		const tplUi = await q(conn, `({ title: document.getElementById('resultTitle').textContent,
			summary: document.getElementById('resultSummary').textContent,
			files: Array.from(document.querySelectorAll('#resultFiles .result-file')).map((row) => ({
				name: row.querySelector('.result-file-name')?.textContent,
				meta: row.querySelector('.result-file-meta')?.textContent })) })`);
		need(tplUi.title === "Packages ready" && /2 files ready/.test(tplUi.summary) &&
			JSON.stringify(tplUi.files.map((f) => f.name)) === JSON.stringify([tplBase + ".gif", tplBase + ".png"]) &&
			/built-in GIF template/.test(tplUi.files[0].meta) && /built-in PNG template/.test(tplUi.files[1].meta),
			"built-in template result UI wrong: " + JSON.stringify(tplUi));
		console.log("  templates output: " + tplPkg.files.map((f) => `${f.filename} (${f.size} B)`).join(" + "));

		/* theme toggle remains functional on the packager page */
		const theme = await q(conn, `(() => {
			const btn = document.getElementById('btnTheme');
			const root = document.documentElement;
			const snap = () => ({ theme: root.dataset.theme, label: btn.textContent });
			const before = snap();
			btn.click();
			const light = snap();
			btn.click();
			const dark = snap();
			return { before, light, dark };
		})()`);
		need(theme.before.theme === "dark" && theme.light.theme === "light" &&
			theme.light.label.includes("Light") && theme.dark.theme === "dark" && theme.dark.label.includes("Dark"),
			"packager theme toggle failed: " + JSON.stringify(theme));

		if (conn.logs.some((l) => l.startsWith("[exception]"))) {
			console.warn("  note: console had exceptions:\n    " + conn.logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		}
	} finally {
		await conn.close();
		await new Promise((resolve) => server.close(() => resolve()));
		try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ }
	}

	if (fails.length) {
		for (const f of fails) console.error("  FAIL: " + f);
		throw new Error("packager smoke test failed (" + fails.length + " checks)");
	}
	console.log("  PASS");
	console.log("ALL PASS");
}

try { await main(); } catch (e) { console.error("test-packager: " + (e && e.stack || e)); process.exit(1); }
