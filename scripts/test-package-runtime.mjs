#!/usr/bin/env node
/* test-package-runtime.mjs -- end-to-end boot test for A2OS Packager output.
 *
 *   node scripts/test-package-runtime.mjs [options]
 *     --chrome FILE    Chrome/Chromium/Edge executable
 *     --no-screenshot  do not write web/build/test-runtime-*.png
 *
 * Requires `node scripts/build-web.mjs --profile custom` first (the packager
 * fetches the generic runtime files for its HTML/ZIP outputs).  The test:
 *   1. Drives web/packager/index.html to create an RBL-A2 package (HTML + ZIP),
 *      extracts the ZIP to web/build/, serves its external-file index.html over
 *      HTTP, picks the Apple ROMs, boots, and checks the wasm core reports
 *      RBL-A2 card + YM2151 off + slot 2.
 *   2. Creates a VERAQD package with VERA in slot 4, downloads the single-file
 *      HTML, serves it, picks ROMs, boots, and checks VERAQD + no YM + slot 4 +
 *      the QuickDraw framebuffer.
 *   3. Creates a package with slot 2 and slot 4 both None; boots the single-file
 *      HTML and checks the VERA monitor (and mouse hint) stay hidden and the
 *      core has VERA disabled.
 * Exit 0 when all three pass.  Needs Node 22+ (WebSocket). */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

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
			console.log("usage: node scripts/test-package-runtime.mjs [--chrome FILE] [--no-screenshot]");
			process.exit(0);
		} else { console.error("test-package-runtime: unknown argument " + a); process.exit(2); }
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
	".wasm": "application/wasm",
	".png": "image/png",
	".gif": "image/gif",
	".json": "application/json"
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
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-rt-profile-"));
	const child = spawn(o.chrome, [
		"--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
		"--window-size=1700,1000", "--remote-debugging-port=" + port,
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
		return { send, evalJs, logs, close };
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
async function waitForBooted(conn, label, timeoutMs = 12000) {
	for (let i = 0; i < timeoutMs / 250; i++) {
		try {
			const st = JSON.parse(await conn.evalJs(`JSON.stringify({
				booted: typeof booted !== "undefined" && booted,
				errorClass: document.getElementById("errorOverlay")?.className || "",
				errorText: document.getElementById("errorBody")?.textContent || ""
			})`));
			if (st.errorClass && !st.errorClass.includes("hidden"))
				throw new Error(label + ": boot showed an error overlay: " + st.errorText);
			if (st.booted) return;
		} catch (e) {
			if (/error overlay/.test(e.message || "")) throw e;
		}
		await sleep(250);
	}
	throw new Error("timeout waiting for " + label + " booted");
}
async function waitFrames(conn, target, timeoutMs = 30000) {
	let frames = 0;
	for (let i = 0; i < timeoutMs / 500; i++) {
		const txt = await conn.evalJs(`document.getElementById('statusText')?.textContent || ''`);
		const m = txt.match(/frame\s+(\d+)/);
		if (m) frames = Number(m[1]);
		if (frames >= target) break;
		await sleep(500);
	}
	return frames;
}
async function setInputFiles(conn, selector, files) {
	const obj = await conn.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
	if (!obj.result || !obj.result.objectId) throw new Error("file input not found: " + selector);
	await conn.send("DOM.setFileInputFiles", { files, objectId: obj.result.objectId });
	await conn.evalJs(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change', { bubbles: true }))`);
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
async function click(conn, id) {
	await conn.evalJs(`document.getElementById(${JSON.stringify(id)}).click(); true`);
}
async function setCheckbox(conn, id, checked) {
	await conn.evalJs(`(() => {
		const i = document.getElementById(${JSON.stringify(id)});
		i.checked = ${checked ? "true" : "false"};
		i.dispatchEvent(new Event("change", { bubbles: true }));
		return i.checked;
	})()`);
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

/* ----------------------------------------------------------------- ZIP parse */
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

/* ----------------------------------------------------------------- helpers */
function urlForFile(port, file) {
	const rel = path.relative(root, file).replace(/\\/g, "/");
	return "http://127.0.0.1:" + port + "/" + rel.split("/").map(encodeURIComponent).join("/");
}
function extractZip(buf, dest) {
	const zip = inspectZip(buf);
	for (const ent of zip.entries) {
		const target = path.join(dest, ...ent.name.split("/"));
		const rel = path.relative(dest, target);
		if (rel.startsWith("..") || path.isAbsolute(rel)) throw new Error("unsafe ZIP entry " + ent.name);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, zipEntryData(buf, zip, ent.name));
	}
	return zip;
}

async function createPackageFromUi(conn, { name, hotkey = "", board, slot4Vera, slot2None, covers = false, slot1Card = "none", slot2Card = null, slot3Card = "none", slot4Card = null, slot5Card = "apple-mouse", slot6Card = "disk-ii", slot7Card = "hard-disk-controller", floppy1Path = null, hardDiskPath = null }) {
	await setText(conn, "packageName", name);
	await setText(conn, "packageHotkey", hotkey);
	if (slot2None) {
		await setSelect(conn, "slot2Card", "none");
		await setSelect(conn, "slot4Card", "none");
	} else if (slot4Vera) {
		await setSelect(conn, "slot4Card", "vera");
	}
	await setSelect(conn, "slot1Card", slot1Card);
	if (slot4Card) {
		await setSelect(conn, "slot4Card", slot4Card);
	} else if (slot2None) {
		await setSelect(conn, "slot4Card", "none");
	} else if (slot4Vera) {
		await setSelect(conn, "slot4Card", "vera");
	} else {
		await setSelect(conn, "slot4Card", "none");
	}
	if (slot2Card) await setSelect(conn, "slot2Card", slot2Card);
	await setSelect(conn, "slot3Card", slot3Card);
	await setSelect(conn, "slot5Card", slot5Card);
	await setSelect(conn, "slot6Card", slot6Card);
	await setSelect(conn, "slot7Card", slot7Card);
	if (floppy1Path) {
		await setInputFiles(conn, "#floppy1Input", [floppy1Path]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById("floppy1Name").classList.contains("loaded") })`,
			(v) => v.loaded, "floppy fixture loaded");
	}
	if (hardDiskPath) {
		await setInputFiles(conn, "#hdInput", [hardDiskPath]);
		await waitFor(conn, `JSON.stringify({ loaded: document.getElementById("hdName").classList.contains("loaded") })`,
			(v) => v.loaded, "hard disk fixture loaded");
	}
	if (board) await setSelect(conn, "veraBoard", board);
	await setCheckbox(conn, "chkGif", covers);
	await setCheckbox(conn, "chkPng", covers);
	const wantFiles = covers ? 4 : 2;
	await click(conn, "btnCreate");
	return await waitFor(conn, `JSON.stringify((() => {
		const p = window.A2OSPackager.lastPackage;
		if (!p) return null;
		return { manifest: p.manifest, runtime: p.runtime,
			files: p.files.map((f) => ({ format: f.format, filename: f.filename, size: f.size })) };
	})())`, (v) => v && v.manifest?.package?.name === name && v.files?.length === wantFiles, "package " + name, 30000);
}

async function waitRuntime(conn, expect) {
	let last = null;
	for (let i = 0; i < 240; i++) {
		try {
			const st = JSON.parse(await conn.evalJs(`JSON.stringify({
				complete: document.readyState === "complete",
				moduleReady: typeof moduleReady !== "undefined" && moduleReady,
				mediaLoaded: typeof packageMediaLoaded !== "undefined" && packageMediaLoaded,
				pkg: typeof packageManifest !== "undefined" && packageManifest
					? { schema: packageManifest.schema, name: packageManifest.package?.name,
						vera: !!packageManifest.vera, board: packageManifest.vera?.board ?? null,
						slot: packageManifest.vera?.slot ?? null }
					: null,
				errorClass: document.getElementById("errorOverlay")?.className || "",
				errorText: document.getElementById("errorBody")?.textContent || "",
				mediaNote: document.getElementById("mediaNote")?.textContent || "",
				veraDisplay: getComputedStyle(document.getElementById("veraPanel")).display
			})`));
			last = st;
			if (st.errorClass && !st.errorClass.includes("hidden"))
				throw new Error("runtime page error overlay: " + st.errorText);
			if (st.complete && st.moduleReady && st.mediaLoaded && st.pkg &&
				st.pkg.name === expect.name && st.pkg.vera === expect.vera &&
				st.pkg.board === (expect.board || null) && st.pkg.slot === (expect.slot ?? null))
				return st;
		} catch (e) {
			if (/error overlay/.test(e.message || "")) throw e;
		}
		await sleep(250);
	}
	throw new Error("timeout waiting for runtime package " + expect.name + " (last=" + JSON.stringify(last) + ")");
}

async function probeMockingboard(conn) {
	const info = JSON.parse(await conn.evalJs(`JSON.stringify({
		count: module._a2web_mockingboard_count(),
		slots: [module._a2web_mockingboard_slot(0), module._a2web_mockingboard_slot(1)] })`));
	if (info.count !== 2 || info.slots[0] !== 4 || info.slots[1] !== 5)
		throw new Error("dual Mockingboard cards not configured in slots 4+5: " + JSON.stringify(info));
	const defaults = JSON.parse(await conn.evalJs(`JSON.stringify({
		r4: [module._a2web_mockingboard_read_reg(4, 6) & 255, module._a2web_mockingboard_read_reg(4, 7) & 255],
		r5: [module._a2web_mockingboard_read_reg(5, 6) & 255, module._a2web_mockingboard_read_reg(5, 7) & 255] })`));
	if (JSON.stringify(defaults.r4) !== "[255,255]" || JSON.stringify(defaults.r5) !== "[255,255]")
		throw new Error("Mockingboard Timer 1 latch reset default must be $FFFF for 4cade detection: " + JSON.stringify(defaults));
	const probe = JSON.parse(await conn.evalJs(`JSON.stringify((() => {
		const write = (slot, off, val) => module._a2web_mockingboard_write_reg(slot, off, val);
		const read = (slot, off) => module._a2web_mockingboard_read_reg(slot, off) & 255;
		const busRead = (addr) => module._a2web_bus_read(addr) & 255;
		const busWrite = (addr, val) => module._a2web_bus_write(addr, val);
		/* 6522 registers must be reachable through the slot I/O-select windows. */
		write(4, 3, 0xA5); write(5, 3, 0x44);
		busWrite(0xC0C3, 0x77);
		const busSlot4 = busRead(0xC0C3) & 255;
		const regSlot4 = read(4, 3);
		busWrite(0xC0D3, 0x66);
		const busSlot5 = busRead(0xC0D3) & 255;
		const regSlot5 = read(5, 3);

		/* AY latch/write protocol: tone A on both subunits of slot 4. */
		const latchWrite = (slot, sub, reg, value) => {
			const base = sub ? 0x80 : 0x00;
			write(slot, base + 0x01, reg);
			write(slot, base + 0x00, 7); /* LATCH */
			write(slot, base + 0x01, value);
			write(slot, base + 0x00, 6); /* WRITE */
			write(slot, base + 0x00, 4); /* INACTIVE */
		};
		latchWrite(4, 0, 0, 0x00); latchWrite(4, 0, 1, 0x01);
		latchWrite(4, 0, 7, 0x3E); latchWrite(4, 0, 8, 15);
		latchWrite(4, 1, 0, 0x00); latchWrite(4, 1, 1, 0x01);
		latchWrite(4, 1, 7, 0x3E); latchWrite(4, 1, 8, 15);
		latchWrite(5, 0, 0, 0x00); latchWrite(5, 0, 1, 0x02);
		latchWrite(5, 0, 7, 0x3E); latchWrite(5, 0, 8, 15);
		const peak = module._a2web_mockingboard_audio_peak(2000);

		/* Timer 1 on slot 4 subunit 0: one-shot underflow raises IFR/IRQ. */
		write(4, 0x0E, 0xC0); /* IER: enable Timer 1 */
		write(4, 0x0B, 0x00); /* ACR: one-shot */
		write(4, 0x04, 0x10);
		write(4, 0x05, 0x00); /* latch 0x0010 and start */
		module._a2web_mockingboard_advance(64);
		const ifr = read(4, 0x0D);
		const irqBefore = module._a2web_mockingboard_irq();
		read(4, 0x04); /* read T1CL clears the flag */
		const irqAfter = module._a2web_mockingboard_irq();

		/* Timer 2 on slot 5: flag still latches with its interrupt disabled. */
		write(5, 0x0E, 0x7F);
		write(5, 0x0D, 0x7F);
		write(5, 0x0B, 0x00);
		write(5, 0x08, 0x10);
		write(5, 0x09, 0x00);
		module._a2web_mockingboard_advance(64);
		const ifr5 = read(5, 0x0D);

		/* Leave recognizable state for the Save/Load round trip below. */
		write(4, 0x02, 0x3C);
		write(4, 0x03, 0x5A);
		return { busSlot4, regSlot4, busSlot5, regSlot5, peak, ifr, irqBefore, irqAfter, ifr5,
			ddrb: read(4, 0x02), ddra: read(4, 0x03) };
	})())`));
	if (probe.busSlot4 !== 0x77 || probe.regSlot4 !== 0x77 ||
		probe.busSlot5 !== 0x66 || probe.regSlot5 !== 0x66)
		throw new Error("Mockingboard bus read/write hooks wrong: " + JSON.stringify(probe));
	if (!(probe.peak > 0))
		throw new Error("Mockingboard AY synthesis produced silence: " + JSON.stringify(probe));
	if (!(probe.ifr & 0x40) || !(probe.irqBefore === 1) || probe.irqAfter !== 0)
		throw new Error("Mockingboard Timer 1/IRQ wrong: " + JSON.stringify(probe));
	if (!(probe.ifr5 & 0x20))
		throw new Error("Mockingboard slot-5 Timer 2 flag wrong: " + JSON.stringify(probe));
	if (probe.ddrb !== 0x3C || probe.ddra !== 0x5A)
		throw new Error("Mockingboard leaves register state wrong: " + JSON.stringify(probe));
	console.log(`  Mockingboard: 2 cards (slots 4+5), AY peak=${probe.peak}, T1 IFR=0x${probe.ifr.toString(16)}, T2 IFR=0x${probe.ifr5.toString(16)}`);
	return probe;
}

async function bootAndInspect(o, port, runtimeUrl, expect, screenshotName, romPaths) {
	const conn = await openPage(o, runtimeUrl);
	try {
		const ready = await waitRuntime(conn, expect);
		const preUi = await q(conn, `({ mediaSub: document.getElementById("mediaSub").textContent,
			mediaNote: document.getElementById("mediaNote").textContent,
			mediaPanelHidden: document.getElementById("mediaPanel").hidden,
			mediaPanelDisplay: getComputedStyle(document.getElementById("mediaPanel")).display,
			footerClass: document.querySelector("footer.helpbar").className,
			footerJustify: getComputedStyle(document.querySelector("footer.helpbar")).justifyContent,
			footerRect: (() => { const r = document.querySelector("footer.helpbar").getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
			runRect: (() => { const r = document.getElementById("runKeys").getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
			a2Rect: (() => { const r = document.getElementById("a2Hotkeys").getBoundingClientRect(); return { left: r.left, right: r.right }; })(),
			runLabel: document.getElementById("runLabel").textContent,
			bootHint: document.getElementById("bootHint").textContent,
			bootHintHidden: document.getElementById("bootHint").hidden,
			runKeys: document.getElementById("runKeys").textContent.replace(/\\s+/g, " ").trim(),
			a2Hotkeys: document.getElementById("a2Hotkeys").textContent.replace(/\\s+/g, " ").trim(),
			veraDisplay: getComputedStyle(document.getElementById("veraPanel")).display,
			veraHintDisplay: getComputedStyle(document.getElementById("veraMouseHint")).display,
			veraTag: document.getElementById("veraTag").textContent,
			veraMeta: document.getElementById("veraMeta").textContent,
			printoutHidden: (() => { const b = document.getElementById("btnPrintout"); return b ? b.hidden : true; })(),
			printoutDisplay: (() => { const b = document.getElementById("btnPrintout"); return b ? getComputedStyle(b).display : "none"; })(),
			romStatus: document.getElementById("romStatus").textContent,
			romMessage: document.getElementById("romMessage").textContent,
			brandSub: document.querySelector('.brand .sub')?.textContent || '',
			appleTag: document.querySelector('#applePanel .tag')?.textContent.replace(/\s+/g, " ").trim() || '',
			controlsOrder: Array.from(document.querySelectorAll(".controls button")).map((b) => b.id).join(","),
			title: document.title })`);
		const fails = [];
		const need = (ok, msg) => { if (!ok) fails.push(msg); };
		need(/Package preset/.test(preUi.mediaSub) && preUi.mediaSub.includes(expect.name), "package mediaSub wrong: " + preUi.mediaSub);
		need(/auto-load/.test(preUi.mediaSub) && /automatically/.test(preUi.mediaSub), "package auto-boot note missing: " + preUi.mediaSub);
		need(preUi.appleTag === "APPLE //E (ENHANCED)",
			"packaged Apple monitor tag is not APPLE //E (ENHANCED): " + preUi.appleTag);
		need(/Apple \/\/e/.test(preUi.brandSub) && !/Apple II \/\/e/.test(preUi.brandSub) &&
			!/A2VERA/.test(preUi.brandSub),
			"packaged brand subtitle is not the A2OS platform-neutral subtitle: " + preUi.brandSub);
		need(/4 \/ 4 required/.test(preUi.romStatus) && preUi.romMessage === "",
			"embedded ROM checklist is not loaded: " + JSON.stringify([preUi.romStatus, preUi.romMessage]));
		need(preUi.mediaPanelHidden === true && preUi.mediaPanelDisplay === "none",
			"packaged runtime should hide the entire MEDIA panel: " + JSON.stringify([preUi.mediaPanelHidden, preUi.mediaPanelDisplay]));
		need(preUi.footerClass.split(/\s+/).includes("package-footer") && preUi.footerJustify === "space-between",
			"packaged footer is not spread left/right: " + JSON.stringify([preUi.footerClass, preUi.footerJustify]));
		need(preUi.runLabel === "Running " + expect.name,
			"packaged footer bottom-left label wrong: " + JSON.stringify([preUi.runLabel, expect.name]));
		need(/^A2OS:/.test(preUi.a2Hotkeys) && /F2/.test(preUi.a2Hotkeys) && /F12/.test(preUi.a2Hotkeys),
			"packaged footer bottom-right A2OS hotkeys wrong: " + preUi.a2Hotkeys);
		if (expect.hotkey)
			need(preUi.bootHint === "Hotkey: " + expect.hotkey && preUi.bootHintHidden === false,
				"packaged footer Hotkey text wrong: " + JSON.stringify([preUi.bootHint, preUi.bootHintHidden, expect.hotkey]));
		else
			need(preUi.bootHint === "" && preUi.bootHintHidden === true,
				"packaged footer should omit blank Hotkey text: " + JSON.stringify([preUi.bootHint, preUi.bootHintHidden]));
		const leftGap = preUi.runRect.left - preUi.footerRect.left;
		const rightGap = preUi.footerRect.right - preUi.a2Rect.right;
		need(leftGap <= 24 && rightGap <= 24 && preUi.runRect.left < preUi.a2Rect.left,
			"packaged footer is not aligned to the left/right corners: " +
			JSON.stringify({ leftGap, rightGap, run: preUi.runRect, a2: preUi.a2Rect, footer: preUi.footerRect }));
		need(preUi.veraHintDisplay === "none",
			"packaged footer should not show the old MEDIA/VERA hint: " + preUi.veraHintDisplay);
		need(preUi.printoutHidden === true && preUi.printoutDisplay === "none",
			"non-SSC package should hide the Printout button: " + JSON.stringify([preUi.printoutHidden, preUi.printoutDisplay]));
		need(preUi.title.includes(expect.name) && /A2OS v1\.0/.test(preUi.title) && /v1\.0/.test(preUi.brandSub),
			"package title/version wrong: " + JSON.stringify([preUi.title, preUi.brandSub]));
		need(/^btnInfo,btnSave,btnLoad,btnMute,btnWarp,btnPause,btnReset,btnReboot,btnTheme(,btnPrintout)?$/.test(preUi.controlsOrder),
			"packaged toolbar order is wrong (Info left of Save): " + preUi.controlsOrder);
		const info = JSON.parse(await q(conn, `(() => {
			const modal = document.getElementById("infoModal");
			const out = { initiallyHidden: modal.hidden };
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true }));
			out.openedByF1 = !modal.hidden;
			out.title = modal.querySelector("h2")?.textContent || "";
			const hs = Array.from(modal.querySelectorAll(".info-section h3"));
			out.lastSection = hs.length ? hs[hs.length - 1].textContent : "";
			out.body = document.getElementById("infoModalBody").textContent;
			document.getElementById("btnInfo").click();
			out.clickHeldOpen = !modal.hidden;
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
			out.closedByEsc = modal.hidden;
			return JSON.stringify(out);
		})()`));
		need(info.initiallyHidden === true && info.openedByF1 === true && info.clickHeldOpen === true &&
			info.closedByEsc === true && info.title === "About A2OS" &&
			info.body.includes(expect.name) && /A2OS/.test(info.body) &&
			/Built from/.test(info.body) && /Hardware configuration/.test(info.body) &&
			/Default CPU speed/.test(info.body) && /Hotkey description/.test(info.body) &&
			info.lastSection === "Credits" && /anomixer/.test(info.body) && !/Chen/.test(info.body) &&
			/Chris Torrence/.test(info.body) && /AppleWin/.test(info.body) &&
			/Arthur Ferreira/.test(info.body) && /Origin Systems/.test(info.body),
			"package Info modal content mismatch: " + JSON.stringify(info && { title: info.title, lastSection: info.lastSection, body: info.body.slice(-1600) }));
		if (expect.mockingboard) need(/Mockingboard slots 4\+5/.test(info.body), "package Info missing dual Mockingboard: " + info.body.slice(0, 1200));
		if (!expect.vera) need(/VERA: none/.test(info.body), "package Info missing VERA:none: " + info.body.slice(0, 1200));
		need(/License & third-party notices/.test(info.body) && /Project license: GPL-3\.0-only/.test(info.body) &&
			/Apple ROMs, firmware, game disk images/.test(info.body) &&
			/AppleWin is a GPL-2\.0-only behavioral reference/.test(info.body),
			"package Info license summary missing: " + info.body.slice(-1800));
		const licenseDocs = JSON.parse(await conn.evalJs(`(async () => {
			document.getElementById("btnInfo").click();
			const body = document.getElementById("infoModalBody");
			const buttons = Array.from(body.querySelectorAll("button[data-info-doc]"));
			const names = buttons.map((b) => b.getAttribute("data-info-doc"));
			const box = document.getElementById("licenseViewerBox");
			const title = document.getElementById("licenseViewerTitle");
			const viewer = document.getElementById("licenseViewer");
			const read = async (name) => {
				const b = buttons.find((x) => x.getAttribute("data-info-doc") === name);
				if (!b) throw new Error("missing license document button: " + name);
				b.click();
				for (let i = 0; i < 150; i++) {
					const t = title.textContent || "";
					if (box.hidden === false && t.startsWith(name + " · ")) break;
					if (box.hidden === false && t === name) break;
					await new Promise((r) => setTimeout(r, 20));
				}
				return { title: title.textContent, text: viewer.textContent };
			};
			const readme = await read("README.txt");
			const license = await read("LICENSE");
			const sbom = await read("SBOM.md");
			const ymfm = await read("licenses/ymfm-BSD-3-Clause.txt");
			document.getElementById("infoModalClose").click();
			return JSON.stringify({ names, readme, license, sbom, ymfm,
				closed: document.getElementById("infoModal").hidden });
		})()`));
		const wantLicenseDocs = ["README.txt", "LICENSE", "NOTICE", "SBOM.md",
			"licenses/Reinette-II-plus-MIT.txt", "licenses/Puce6502-MIT.txt",
			"licenses/X16-Emulator-BSD-2-Clause.txt", "licenses/VERA_ATARI_PBI-BSD-2-Clause.txt",
			"licenses/GPL-2.0.txt", "licenses/Vera-Module-RBL-A2-GPL-3.0.txt",
			"licenses/Apple2TS-MIT.txt", "licenses/MouseInterface-MIT.txt",
			"licenses/ymfm-BSD-3-Clause.txt", "licenses/Emscripten-LICENSE.txt",
			"licenses/AppleWin-GPL-2.0.txt", "licenses/RetroBIOS-MIT.txt"];
		need(JSON.stringify(licenseDocs.names) === JSON.stringify(wantLicenseDocs),
			"package Info license document buttons wrong: " + JSON.stringify(licenseDocs.names));
		need(licenseDocs.readme.text.includes(expect.name),
			"embedded generated README missing package name: " + licenseDocs.readme.text.slice(0, 300));
		need(/License & notices/.test(licenseDocs.readme.text) && /GPL-3\.0-only/.test(licenseDocs.readme.text) &&
			/SBOM\.md/.test(licenseDocs.readme.text),
			"embedded generated README missing license summary: " + licenseDocs.readme.text.slice(-1000));
		need(/GNU GENERAL PUBLIC LICENSE/.test(licenseDocs.license.text) &&
			/Version 3, 29 June 2007/.test(licenseDocs.license.text) &&
			licenseDocs.license.text.length > 30000 &&
			!/^Unable to load/.test(licenseDocs.license.text),
			"embedded LICENSE full text missing: " + JSON.stringify([licenseDocs.license.title, licenseDocs.license.text.length]));
		need(/SBOM & Third-Party Notices/.test(licenseDocs.sbom.text) &&
			/Reinette II plus/.test(licenseDocs.sbom.text) &&
			!/^Unable to load/.test(licenseDocs.sbom.text),
			"embedded SBOM full text missing: " + JSON.stringify([licenseDocs.sbom.title, licenseDocs.sbom.text.length]));
		need(/BSD 3-Clause License/.test(licenseDocs.ymfm.text) &&
			/Aaron Giles/.test(licenseDocs.ymfm.text) &&
			!/^Unable to load/.test(licenseDocs.ymfm.text) &&
			licenseDocs.closed === true,
			"embedded third-party license text missing: " + JSON.stringify([licenseDocs.ymfm.title, licenseDocs.ymfm.text.length]));
		if (expect.mockingboard) need(/Mockingboard slot 4\+5/.test(preUi.mediaNote),
			"mediaNote should report the dual Mockingboard: " + preUi.mediaNote);
		if (expect.vera) {
			need(preUi.veraDisplay !== "none", "VERA monitor should be visible");
			need(preUi.mediaNote.includes(expect.boardLabel), "mediaNote board wrong: " + preUi.mediaNote);
			need(preUi.veraTag === expect.tag, "VERA monitor tag wrong: " + preUi.veraTag);
			need(preUi.veraMeta.includes(expect.feature), "VERA monitor meta wrong: " + preUi.veraMeta);
		} else {
			need(preUi.veraDisplay === "none" && preUi.veraHintDisplay === "none",
				"VERA monitor/hint should be hidden: " + JSON.stringify([preUi.veraDisplay, preUi.veraHintDisplay]));
			need(/VERA: none/.test(preUi.mediaNote), "mediaNote should say VERA: none: " + preUi.mediaNote);
		}

		/* Packaged runtimes embed ROMs and media and boot themselves; no file
		 * picker or Boot click is required. */
		await waitForBooted(conn, expect.name);
		const frames = await waitFrames(conn, 180);
		await sleep(600);
		const state = JSON.parse(await conn.evalJs(`JSON.stringify({
			status: document.getElementById("statusText")?.textContent || "",
			card: module._a2web_vera_card(),
			veraqd: module._a2web_is_veraqd(),
			ym: module._a2web_ym_enabled(),
			slot: module._a2web_vera_slot(),
			snesmax: module._a2web_snesmax_slot ? module._a2web_snesmax_slot() : -1,
			diskii: module._a2web_diskii_enabled ? module._a2web_diskii_enabled() : -1,
			veraDisplay: getComputedStyle(document.getElementById("veraPanel")).display,
			mediaNote: document.getElementById("mediaNote").textContent,
			audioState: typeof audioCtx !== "undefined" && audioCtx ? audioCtx.state : null,
			appleNonZero: (() => {
				const d = appleCtx.getImageData(0, 0, 560, 384).data;
				let n = 0;
				for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2] || d[i + 3]) n++;
				return n;
			})(),
			veraNonZero: (() => {
				const d = veraCtx.getImageData(0, 0, 640, 480).data;
				let n = 0;
				for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2] || d[i + 3]) n++;
				return n;
			})()
		})`));
		need(/VERA\s+\d/.test(state.status), "status is not running: " + state.status);
		need(state.card === expect.card && state.veraqd === (expect.board === "veraqd" ? 1 : 0),
			"board mode mismatch: " + JSON.stringify([state.card, state.veraqd, expect]));
		need(state.ym === expect.ym, "YM2151 enabled state mismatch: " + JSON.stringify([state.ym, expect.ym]));
		need(state.slot === (expect.vera ? expect.slot : 0), "VERA slot mismatch: " + JSON.stringify([state.slot, expect]));
		if (expect.snesmax != null) need(state.snesmax === expect.snesmax,
			"SNES MAX slot mismatch: " + JSON.stringify([state.snesmax, expect]));
		const wantDiskII = expect.diskii ?? 0;   /* test packages have no embedded floppies */
		need(state.diskii === wantDiskII,
			"Disk II card state mismatch: " + JSON.stringify([state.diskii, wantDiskII, expect]));
		need(state.appleNonZero > 1000, "Apple II screen is blank: " + state.appleNonZero);
		if (expect.board === "veraqd") need(state.veraNonZero > 1000, "VERAQD framebuffer is blank: " + state.veraNonZero);
		if (!expect.vera) need(state.veraDisplay === "none", "VERA panel visible after boot without VERA");
		need(frames >= 180, "frame counter did not reach 180: " + frames);
		if (expect.mockingboard) await probeMockingboard(conn);
		if (expect.saveTest) {
			await conn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "F2", bubbles: true, cancelable: true })); true`);
			const saved = await waitFor(conn, `JSON.stringify({ name: window.A2WebState?.lastSaved?.name || "",
				size: window.A2WebState?.lastSaved?.size || 0,
				hasLs: (() => { try { return !!localStorage.getItem("a2os-save:" + window.A2WebState.saveName()); } catch (e) { return false; } })() })`,
				(v) => v.name && v.size, "F2 save state", 12000);
			need(saved.name === expect.name + ".sav" && saved.hasLs,
				"Save file name/localStorage wrong: " + JSON.stringify(saved));
			const savB64 = await conn.evalJs(`window.A2WebState.lastSavedBase64`);
			const savBytes = Buffer.from(savB64, "base64");
			need(savBytes.subarray(0, 4).toString("ascii") === "R6S1" &&
				savBytes.subarray(66370, 66378).toString("ascii") === "VERASNP1" &&
				savBytes.subarray(203776, 203782).toString("ascii") === "MBSNP1" &&
				savBytes.length === saved.size,
				"snapshot magic/size/VERA/Mockingboard tail wrong: " + JSON.stringify([savBytes.subarray(0, 4).toString("ascii"), savBytes.subarray(66370, 66378).toString("ascii"), savBytes.subarray(203776, 203782).toString("ascii"), savBytes.length, saved.size]));
			const savPath = path.join(webDir, "build", "test-runtime-save.sav");
			fs.writeFileSync(savPath, savBytes);
			await conn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "F3", bubbles: true, cancelable: true })); true`);
			await waitFor(conn, `JSON.stringify({ action: window.A2WebState?.lastAction || "" })`,
				(v) => v.action === "loadRequest", "F3 load request", 8000);
			await setInputFiles(conn, "#savInput", [savPath]);
			const loaded = await waitFor(conn, `JSON.stringify({ name: window.A2WebState?.lastLoaded?.name || "",
				size: window.A2WebState?.lastLoaded?.size || 0, error: document.getElementById("errorOverlay").className })`,
				(v) => v.name && v.size, "sav file loaded", 12000);
			need(loaded.name === "test-runtime-save.sav" && loaded.size === savBytes.length &&
				loaded.error.includes("hidden"), "Load result wrong: " + JSON.stringify(loaded));
			const afterLoad0 = JSON.parse(await conn.evalJs(`JSON.stringify({ frame: module._a2web_frame_count(),
				status: document.getElementById("statusText").textContent,
				error: document.getElementById("errorOverlay").className })`));
			await sleep(2000);
			const afterLoad1 = JSON.parse(await conn.evalJs(`JSON.stringify({ frame: module._a2web_frame_count(),
				status: document.getElementById("statusText").textContent,
				error: document.getElementById("errorOverlay").className })`));
			need(afterLoad1.error.includes("hidden") && afterLoad1.frame > afterLoad0.frame,
				"emulator crashed or stopped after Load: " + JSON.stringify([afterLoad0, afterLoad1]));
			if (expect.mockingboard) {
				const mbAfter = await q(conn, `({ count: module._a2web_mockingboard_count(),
					slots: [module._a2web_mockingboard_slot(0), module._a2web_mockingboard_slot(1)],
					ddrb: module._a2web_mockingboard_read_reg(4, 2) & 255,
					ddra: module._a2web_mockingboard_read_reg(4, 3) & 255 })`);
				need(mbAfter.count === 2 && mbAfter.slots[0] === 4 && mbAfter.slots[1] === 5 &&
					mbAfter.ddrb === 0x3C && mbAfter.ddra === 0x5A,
					"Mockingboard state did not survive Save/Load: " + JSON.stringify(mbAfter));
			}
			console.log(`  save/load: ${saved.name} (${savBytes.length} B R6S1), F2/F3 + localStorage + file reload PASS; frames ${afterLoad0.frame} -> ${afterLoad1.frame}`);
		}
		if (conn.logs.some((l) => l.startsWith("[exception]")))
			console.warn("  console exceptions:\n    " + conn.logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		if (!o.noScreenshot) {
			try {
				const shot = await conn.send("Page.captureScreenshot", { format: "png" });
				fs.mkdirSync(path.join(root, "web", "build"), { recursive: true });
				const outShot = path.join(root, "web", "build", screenshotName);
				fs.writeFileSync(outShot, Buffer.from(shot.data, "base64"));
				console.log("  screenshot: " + path.relative(root, outShot));
			} catch (e) { console.warn("  screenshot skipped: " + e.message); }
		}
		console.log(`  [${expect.name}] status=${state.status} card=${state.card} veraqd=${state.veraqd} ym=${state.ym} slot=${state.slot}` +
			` apple=#${state.appleNonZero} vera=#${state.veraNonZero} veraDisplay=${state.veraDisplay}`);
		if (fails.length) throw new Error(expect.name + " failed: " + fails.join("; "));
		return { ready, state };
	} finally {
		await conn.close();
	}
}

/* --------------------------------------------------------------- main test */
async function main() {
	const o = parseArgs(process.argv.slice(2));
	o.chrome = findChrome(o.chrome);
	for (const name of ["a2web.js", "a2web.wasm", "index.html", "a2web-ui.js"]) {
		if (!fs.existsSync(path.join(webDir, "custom", name)))
			throw new Error("custom runtime not built; run: node scripts/build-web.mjs --profile custom");
	}
	const romNames = ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom", "342-0270.rom"];
	const romPaths = romNames.map((n) => path.join(root, "rom", n)).filter((p) => fs.existsSync(p));
	for (const req of ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom"]) {
		if (!romPaths.some((p) => path.basename(p) === req))
			throw new Error("missing ROM for runtime test: rom/" + req);
	}
	fs.mkdirSync(path.join(webDir, "build"), { recursive: true });
	const workDirs = [];
	const { server, port } = await serveDir(root);
	const packagerUrl = `http://127.0.0.1:${port}/web/packager/index.html`;
	const packager = await openPage(o, packagerUrl);
	try {
		await waitFor(packager,
			`JSON.stringify({ ready: !!window.A2OSPackager && window.A2OSPackager.ready, state: document.readyState })`,
			(v) => v.ready && v.state === "complete", "packager ready");

		/* ------------------------------------------------ RBL-A2 -> ZIP runtime */
		const rbl = await createPackageFromUi(packager, { name: "A2OS_RBL_Test", board: "rbl", slot4Vera: false,
			slot2None: false, covers: true });
		const rblZip = Buffer.from(await blobBase64(packager, "zip"), "base64");
		const rblGif = Buffer.from(await blobBase64(packager, "gif"), "base64");
		const rblPng = Buffer.from(await blobBase64(packager, "png"), "base64");
		const rblDir = fs.mkdtempSync(path.join(webDir, "build", "rt-rbl-"));
		workDirs.push(rblDir);
		extractZip(rblZip, rblDir);
		if (!fs.existsSync(path.join(rblDir, "index.html")) || !fs.existsSync(path.join(rblDir, "manifest.json")) ||
			!fs.existsSync(path.join(rblDir, "run.bat")) || !fs.existsSync(path.join(rblDir, "run.sh")) ||
			!fs.existsSync(path.join(rblDir, "serve.js")) ||
			!fs.existsSync(path.join(rblDir, "LICENSE")) || !fs.existsSync(path.join(rblDir, "NOTICE")) ||
			!fs.existsSync(path.join(rblDir, "SBOM.md")) ||
			!fs.existsSync(path.join(rblDir, "licenses", "ymfm-BSD-3-Clause.txt")) ||
			!fs.existsSync(path.join(rblDir, "rom", "diskII.rom")) || !fs.existsSync(path.join(rblDir, "wasm", "a2web.wasm")) ||
			!fs.existsSync(path.join(rblDir, "wasm", "a2web.js")) ||
			!fs.existsSync(path.join(rblDir, "ui", "a2web-ui.css")) || !fs.existsSync(path.join(rblDir, "ui", "a2web-ui.js")))
			throw new Error("RBL package ZIP did not extract index.html/launchers/license bundle/ROM/wasm/UI/manifest");
		if (!fs.readFileSync(path.join(rblDir, "LICENSE")).equals(fs.readFileSync(path.join(root, "LICENSE"))) ||
			!fs.readFileSync(path.join(rblDir, "licenses", "GPL-2.0.txt")).equals(fs.readFileSync(path.join(root, "licenses", "GPL-2.0.txt"))))
			throw new Error("RBL package ZIP license bundle payload differs from the repository license bundle");
		if (!/License & notices/.test(fs.readFileSync(path.join(rblDir, "README.txt"), "utf8")) ||
			!/GPL-3\.0-only/.test(fs.readFileSync(path.join(rblDir, "README.txt"), "utf8")))
			throw new Error("RBL package ZIP README.txt missing license summary");
		const rblIndexPath = path.join(rblDir, "index.html");
		const rblIndexText = fs.readFileSync(rblIndexPath, "utf8");
		/* Verify the bundled launcher's zero-dependency local server serves
		 * index.html and wasm with the MIME types needed for WebAssembly. */
		const launcher = spawn(process.execPath, [path.join(rblDir, "serve.js"), "--no-open"], {
			cwd: rblDir, stdio: ["ignore", "pipe", "pipe"]
		});
		let launcherUrl = null;
		let launcherOut = "";
		launcher.stdout.on("data", (d) => {
			launcherOut += d.toString("utf8");
			const m = launcherOut.match(/http:\/\/127\.0\.0\.1:\d+\/index\.html/);
			if (m) launcherUrl = m[0];
		});
		try {
			for (let i = 0; i < 100 && !launcherUrl; i++) await sleep(50);
			if (!launcherUrl) throw new Error("launcher server did not print its URL: " + launcherOut);
			const indexRes = await fetch(launcherUrl);
			const indexBody = await indexRes.text();
			if (indexRes.status !== 200 || !/text\/html/.test(indexRes.headers.get("content-type") || "") ||
				indexBody !== rblIndexText)
				throw new Error("launcher server index response wrong: " + JSON.stringify([indexRes.status, indexRes.headers.get("content-type")]));
			const wasmRes = await fetch(new URL("wasm/a2web.wasm", launcherUrl));
			const wasmBuf = Buffer.from(await wasmRes.arrayBuffer());
			if (wasmRes.status !== 200 || !/application\/wasm/.test(wasmRes.headers.get("content-type") || "") ||
				!wasmBuf.equals(fs.readFileSync(path.join(rblDir, "wasm", "a2web.wasm"))))
				throw new Error("launcher server wasm response/MIME wrong: " + JSON.stringify([wasmRes.status, wasmRes.headers.get("content-type")]));
			console.log("[runtime-zip-launcher-server] PASS (" + launcherUrl + ", wasm MIME application/wasm)");
		} finally {
			try { launcher.kill(); } catch (e) {}
			await sleep(150);
		}
		if (/A2WEB_WASM_BASE64|A2WEB_EMBEDDED_ASSETS|A2WEB_PACKAGE_MANIFEST/.test(rblIndexText) ||
			!/src=["']wasm\/a2web\.js["']/.test(rblIndexText) || !/href=["']ui\/a2web-ui\.css["']/.test(rblIndexText))
			throw new Error("RBL ZIP index.html should be the small external-file runtime shell");
		const rblGifHtmlPath = path.join(rblDir, "A2OS_RBL_Test.gif.html");
		const rblPngHtmlPath = path.join(rblDir, "A2OS_RBL_Test.png.html");
		fs.writeFileSync(rblGifHtmlPath, rblGif);
		fs.writeFileSync(rblPngHtmlPath, rblPng);
		const rblExpect = {
			name: "A2OS_RBL_Test", vera: true, board: "rbl", slot: 2, card: 1, ym: 0, boardLabel: "RBL-A2",
			tag: "RBL-A2 · VERA", feature: "no YM2151"
		};
		await bootAndInspect(o, port, urlForFile(port, rblIndexPath), {
			...rblExpect, saveTest: true
		}, "test-runtime-rbl.png", romPaths);
		console.log("[runtime-rbl-zip] PASS");

		/* Extracted ZIP index opened directly via file://: external-file mode
		 * cannot fetch wasm/ROM/media, so it offers a folder picker and boots
		 * from the selected raw files without embedding them in index.html. */
		const rblFileConn = await openPage(o, pathToFileURL(rblIndexPath).href);
		try {
			const help = await waitFor(rblFileConn, `JSON.stringify({
				title: document.querySelector("#errorOverlay .error-title")?.textContent || "",
				helpTitle: document.querySelector("#errorOverlay .error-title")?.classList.contains("help-title") || false,
				visible: !document.getElementById("errorOverlay").classList.contains("hidden"),
				button: !!document.querySelector("#errorBody button"),
				status: document.querySelector("#errorOverlay .load-status")?.textContent || ""
			})`, (v) => v.visible && v.helpTitle && /Open the extracted A2OS package/.test(v.title) &&
				v.button && /file:\/\//.test(v.status) && /python -m http\.server/.test(v.status),
				"file:// ZIP folder picker", 12000);
			const walkFiles = (dir, rel = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((ent) => {
				const r = rel ? rel + "/" + ent.name : ent.name;
				return ent.isDirectory() ? walkFiles(path.join(dir, ent.name), r) : [r];
			});
			const fakeFolderPayload = [];
			for (const rel of walkFiles(rblDir)) {
				if (!(rel === "manifest.json" || rel === "wasm/a2web.wasm" ||
					rel === "README.txt" || rel === "LICENSE" || rel === "NOTICE" || rel === "SBOM.md" ||
					rel.startsWith("licenses/") ||
					rel.startsWith("rom/") || rel.startsWith("fonts/") || rel.startsWith("assets/"))) continue;
				const buf = fs.readFileSync(path.join(rblDir, ...rel.split("/")));
				fakeFolderPayload.push({ rel, name: path.posix.basename(rel), b64: buf.toString("base64") });
			}
			const pickedCount = await rblFileConn.evalJs(`(() => {
				const payload = ${JSON.stringify(fakeFolderPayload)};
				const decode = (b64) => {
					const bin = atob(b64);
					const out = new Uint8Array(bin.length);
					for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
					return out;
				};
				const files = payload.map((x) => ({
					name: x.name,
					webkitRelativePath: "TotalReplay/" + x.rel,
					arrayBuffer: async () => decode(x.b64).buffer,
					text: async () => new TextDecoder().decode(decode(x.b64))
				}));
				const input = document.getElementById("packageFolderInput");
				if (!input) throw new Error("package folder input missing");
				Object.defineProperty(input, "files", { value: files, configurable: true });
				input.dispatchEvent(new Event("change", { bubbles: true }));
				return files.length;
			})()`);
			if (!(pickedCount > 0)) throw new Error("fake package folder was empty");
			await waitRuntime(rblFileConn, rblExpect);
			await waitForBooted(rblFileConn, rblExpect.name);
			const frames = await waitFrames(rblFileConn, 40);
			const fb = await q(rblFileConn, `({
				title: document.title,
				card: module._a2web_vera_card(),
				veraqd: module._a2web_is_veraqd(),
				ym: module._a2web_ym_enabled(),
				slot: module._a2web_vera_slot(),
				tag: document.getElementById("veraTag").textContent,
				errorHidden: document.getElementById("errorOverlay").classList.contains("hidden"),
				appleNonZero: (() => {
					const d = appleCtx.getImageData(0, 0, 560, 384).data;
					let n = 0;
					for (let i = 0; i < d.length; i += 4) if (d[i] || d[i + 1] || d[i + 2] || d[i + 3]) n++;
					return n;
				})()
			})`);
			if (fb.title !== "A2OS_RBL_Test - A2OS v1.0" || fb.card !== 1 || fb.veraqd !== 0 ||
				fb.ym !== 0 || fb.slot !== 2 || !/^RBL-A2/.test(fb.tag) || !fb.errorHidden ||
				!(fb.appleNonZero > 1000) || !(frames >= 40))
				throw new Error("file:// ZIP folder fallback boot wrong: " + JSON.stringify({ help, pickedCount, frames, fb }));
			const fallbackDocs = JSON.parse(await rblFileConn.evalJs(`(async () => {
				document.getElementById("btnInfo").click();
				const body = document.getElementById("infoModalBody");
				const box = document.getElementById("licenseViewerBox");
				const title = document.getElementById("licenseViewerTitle");
				const viewer = document.getElementById("licenseViewer");
				const read = async (name) => {
					const b = body.querySelector('button[data-info-doc="' + name + '"]');
					if (!b) throw new Error("missing license document button: " + name);
					b.click();
					for (let i = 0; i < 150; i++) {
						const t = title.textContent || "";
						if (!box.hidden && t.startsWith(name + " · ")) break;
						await new Promise((r) => setTimeout(r, 20));
					}
					return { title: title.textContent, text: viewer.textContent };
				};
				const readme = await read("README.txt");
				const license = await read("LICENSE");
				document.getElementById("infoModalClose").click();
				return JSON.stringify({ readme, license, closed: document.getElementById("infoModal").hidden });
			})()`));
			if (!fallbackDocs.readme.text.includes("A2OS_RBL_Test") ||
				!/License & notices/.test(fallbackDocs.readme.text) ||
				!/GNU GENERAL PUBLIC LICENSE/.test(fallbackDocs.license.text) ||
				!/Version 3, 29 June 2007/.test(fallbackDocs.license.text) ||
				fallbackDocs.closed !== true)
				throw new Error("file:// ZIP folder fallback license Info wrong: " + JSON.stringify({
					readmeLen: fallbackDocs.readme.text.length, licenseLen: fallbackDocs.license.text.length,
					licenseTitle: fallbackDocs.license.title, closed: fallbackDocs.closed }));
			console.log(`[runtime-rbl-zip-file-fallback] PASS (${pickedCount} files, frames ${frames}, apple pixels ${fb.appleNonZero}, license bundle readable)`);
		} finally { await rblFileConn.close(); }

		await bootAndInspect(o, port, pathToFileURL(rblGifHtmlPath).href, rblExpect,
			"test-runtime-rbl-gif.png", romPaths);
		console.log("[runtime-rbl-gif-polyglot] PASS");
		await bootAndInspect(o, port, pathToFileURL(rblPngHtmlPath).href, rblExpect,
			"test-runtime-rbl-png.png", romPaths);
		console.log("[runtime-rbl-png-polyglot] PASS");

		/* --------------------------------- VERAQD slot 4 -> single-file HTML */
		const veraqd = await createPackageFromUi(packager, { name: "A2OS_VERAQD_Test", board: "veraqd", slot4Vera: true, slot2None: false });
		const veraqdHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const vqDir = fs.mkdtempSync(path.join(webDir, "build", "rt-veraqd-"));
		workDirs.push(vqDir);
		const vqHtmlPath = path.join(vqDir, "A2OS_VERAQD_Test.html");
		fs.writeFileSync(vqHtmlPath, veraqdHtml);
		if (!/^<!DOCTYPE html>/i.test(veraqdHtml.subarray(0, 64).toString("utf8")))
			throw new Error("VERAQD standalone HTML output is not HTML");
		await bootAndInspect(o, port, pathToFileURL(vqHtmlPath).href, {
			name: "A2OS_VERAQD_Test", vera: true, board: "veraqd", slot: 4, card: 0, ym: 0, boardLabel: "VERAQD",
			tag: "VERAQD", feature: "QuickDraw"
		}, "test-runtime-veraqd.png", romPaths);
		console.log("[runtime-veraqd-html] PASS");

		/* ---------------------------------------- no VERA -> hide VERA monitor */
		const noVera = await createPackageFromUi(packager, { name: "A2OS_NoVera_Test", board: null, slot4Vera: false, slot2None: true });
		const noVeraHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const nvDir = fs.mkdtempSync(path.join(webDir, "build", "rt-novera-"));
		workDirs.push(nvDir);
		const nvHtmlPath = path.join(nvDir, "A2OS_NoVera_Test.html");
		fs.writeFileSync(nvHtmlPath, noVeraHtml);
		await bootAndInspect(o, port, pathToFileURL(nvHtmlPath).href, {
			name: "A2OS_NoVera_Test", vera: false, board: null, slot: null, card: 0, ym: 0, boardLabel: null
		}, "test-runtime-novera.png", romPaths);
		console.log("[runtime-novera-html] PASS");

		/* -------------------------------------- slot 1 SSC -> printer capture */
		const sscHotkey = "Arrows/WASD Select, Enter Launch";
		const sscPkg = await createPackageFromUi(packager, { name: "A2OS_SSC_Test", hotkey: sscHotkey,
			board: null, slot4Vera: false, slot2None: true, slot1Card: "ssc", slot5Card: "none",
			slot6Card: "none", slot7Card: "none" });
		if (sscPkg.manifest.slots?.slot1 !== "ssc" ||
			JSON.stringify(sscPkg.manifest.cards?.ssc) !== JSON.stringify({ slot: 1, firmware: "ssc.rom" }) ||
			!sscPkg.manifest.hardware.roms.includes("ssc.rom") ||
			sscPkg.manifest.package.hotkey !== sscHotkey)
			throw new Error("SSC package manifest wrong: " + JSON.stringify({ slots: sscPkg.manifest.slots,
				cards: sscPkg.manifest.cards, roms: sscPkg.manifest.hardware.roms, hotkey: sscPkg.manifest.package.hotkey }));
		const sscZip = Buffer.from(await blobBase64(packager, "zip"), "base64");
		const sscZipInfo = inspectZip(sscZip);
		const sscZipRom = sscZipInfo.entries.find((e) => e.name === "rom/ssc.rom");
		if (!sscZipRom || sscZipRom.uncompSize !== 2048)
			throw new Error("SSC ZIP missing rom/ssc.rom (2048 B): " + JSON.stringify(sscZipInfo.entries.map((e) => [e.name, e.uncompSize])));
		const sscHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const sscDir = fs.mkdtempSync(path.join(webDir, "build", "rt-ssc-"));
		workDirs.push(sscDir);
		const sscHtmlPath = path.join(sscDir, "A2OS_SSC_Test.html");
		fs.writeFileSync(sscHtmlPath, sscHtml);
		const sscConn = await openPage(o, pathToFileURL(sscHtmlPath).href);
		try {
			const ready = await waitRuntime(sscConn, {
				name: "A2OS_SSC_Test", vera: false, board: null, slot: null
			});
			const pre = await q(sscConn, `({ mediaNote: document.getElementById("mediaNote").textContent,
				mediaPanelHidden: document.getElementById("mediaPanel").hidden,
				mediaPanelDisplay: getComputedStyle(document.getElementById("mediaPanel")).display,
				printoutHidden: (() => { const b = document.getElementById("btnPrintout"); return b ? b.hidden : true; })(),
				printoutInControls: (() => { const b = document.getElementById("btnPrintout"); return !!b && b.closest(".controls") !== null; })(),
				printoutVisible: (() => { const b = document.getElementById("btnPrintout"); return !!b && b.offsetParent !== null; })(),
				footerClass: document.querySelector("footer.helpbar").className,
				footerJustify: getComputedStyle(document.querySelector("footer.helpbar")).justifyContent,
				runLabel: document.getElementById("runLabel").textContent,
				bootHint: document.getElementById("bootHint").textContent,
				bootHintHidden: document.getElementById("bootHint").hidden,
				a2Hotkeys: document.getElementById("a2Hotkeys").textContent.replace(/\\s+/g, " ").trim() })`);
			if (!/Super Serial Card slot 1 \(printer\)/.test(pre.mediaNote) || pre.printoutHidden !== false ||
				!pre.printoutInControls || !pre.printoutVisible ||
				pre.mediaPanelHidden !== true || pre.mediaPanelDisplay !== "none")
				throw new Error("SSC package UI hidden-media/printout button wrong: " + JSON.stringify(pre));
			if (pre.runLabel !== "Running A2OS_SSC_Test" || pre.bootHint !== "Hotkey: " + sscHotkey ||
				pre.bootHintHidden !== false || !/^A2OS:/.test(pre.a2Hotkeys) ||
				!pre.footerClass.split(/\s+/).includes("package-footer") || pre.footerJustify !== "space-between")
				throw new Error("SSC package footer text/layout wrong: " + JSON.stringify(pre));
			await waitForBooted(sscConn, "A2OS_SSC_Test");
			await waitFrames(sscConn, 180);
			const sscState = await q(sscConn, `({ sscSlot: module._a2web_ssc_slot(), haveRom: module._a2web_ssc_have_rom(),
				printoutName: window.A2WebState.printoutName(), audio: typeof audioCtx !== "undefined" && audioCtx ? audioCtx.state : null })`);
			if (sscState.sscSlot !== 1 || sscState.haveRom !== 1 ||
				sscState.printoutName !== "A2OS_SSC_Test.prn")
				throw new Error("SSC core wiring wrong: " + JSON.stringify(sscState));
			/* Wait for the Applesoft prompt (']' on the text page), then type
			 * Applesoft PR#1 + PRINT "HELLO" through the real keyboard path. */
			const pageTextExpr = `(() => {
				let s = '';
				for (let r = 0; r < 24; r++) {
					for (let c = 0; c < 40; c++) s += String.fromCharCode(module._a2web_ram_read(0x400 + r * 0x80 + c) & 0x7f);
					s += '\\n';
				}
				return s; })()`;
			await waitFor(sscConn, `JSON.stringify({ text: ${pageTextExpr}, pc: module._a2web_cpu_pc(),
				active: module._a2web_ssc_expansion_active(), c800: module._a2web_bus_read(0xC800) })`,
				(v) => /\?/.test(v.text) || /]/.test(v.text), "Applesoft prompt", 12000);
			const diag = await q(sscConn, `({ pc: module._a2web_cpu_pc(),
				active: module._a2web_ssc_expansion_active() })`);
			console.log("  SSC booted to Applesoft prompt: pc=$" + diag.pc.toString(16) + " active=" + diag.active);
			for (const [code, shift] of [["KeyP",0],["KeyR",0],["Digit3",1],["Digit1",0],["Enter",0]]) {
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify(code)}, 1, 0, ${shift}, 0]); module._a2web_anykey(1); true`);
				await sleep(35);
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify(code)}, 0, 0, ${shift}, 0]); module._a2web_anykey(0); true`);
				await sleep(25);
			}
			await sleep(600);
			const pr1diag = await q(sscConn, `({ pc: module._a2web_cpu_pc(),
				active: module._a2web_ssc_expansion_active(), printer: module._a2web_printer_size(),
				cmd: module._a2web_bus_read(0xC09A) & 255, ctl: module._a2web_bus_read(0xC09B) & 255,
				status: module._a2web_bus_read(0xC099) & 255 })`);
			console.log("  SSC PR#1: pc=$" + pr1diag.pc.toString(16) + " active=" + pr1diag.active +
				" cmd=$" + pr1diag.cmd.toString(16) + " ctl=$" + pr1diag.ctl.toString(16) +
				" status=$" + pr1diag.status.toString(16) + " printer=" + pr1diag.printer);
			if (pr1diag.cmd !== 0x0B || pr1diag.ctl !== 0x1E || pr1diag.active !== 1)
				throw new Error("SSC PR#1 did not initialize the 6551: " + JSON.stringify(pr1diag));
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["KeyP", 1, 0, 0, 0]); module._a2web_anykey(1); true`);
			await sleep(25);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["KeyP", 0, 0, 0, 0]); module._a2web_anykey(0); true`);
			for (const ch of "RINT") {
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify("Key" + ch)}, 1, 0, 0, 0]); module._a2web_anykey(1); true`);
				await sleep(25);
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify("Key" + ch)}, 0, 0, 0, 0]); module._a2web_anykey(0); true`);
				await sleep(15);
			}
			await sleep(100);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Space", 1, 0, 0, 0]); module._a2web_anykey(1); true`);
			await sleep(25);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Space", 0, 0, 0, 0]); module._a2web_anykey(0); true`);
			await sleep(25);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Quote", 1, 0, 1, 0]); module._a2web_anykey(1); true`);
			await sleep(25);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Quote", 0, 0, 1, 0]); module._a2web_anykey(0); true`);
			await sleep(15);
			for (const ch of "HELLO") {
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify("Key" + ch)}, 1, 0, 0, 0]); module._a2web_anykey(1); true`);
				await sleep(25);
				await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], [${JSON.stringify("Key" + ch)}, 0, 0, 0, 0]); module._a2web_anykey(0); true`);
				await sleep(15);
			}
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Quote", 1, 0, 1, 0]); module._a2web_anykey(1); true`);
			await sleep(25);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Quote", 0, 0, 1, 0]); module._a2web_anykey(0); true`);
			await sleep(15);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Enter", 1, 0, 0, 0]); module._a2web_anykey(1); true`);
			await sleep(30);
			await sscConn.evalJs(`module.ccall("a2web_key", null, ["string","number","number","number","number"], ["Enter", 0, 0, 0, 0]); module._a2web_anykey(0); true`);
			const pr = await waitFor(sscConn, `JSON.stringify({ size: module._a2web_printer_size(),
				bytes: Array.from(module.HEAPU8.subarray(module._a2web_printer_buffer(), module._a2web_printer_buffer() + module._a2web_printer_size())),
				textMasked: Array.from(module.HEAPU8.subarray(module._a2web_printer_buffer(), module._a2web_printer_buffer() + module._a2web_printer_size())).map((b) => String.fromCharCode(b & 0x7f)).join(""),
				frame: module._a2web_frame_count(), pc: module._a2web_cpu_pc(),
				cmd: module._a2web_bus_read(0xC09A) & 255, ctl: module._a2web_bus_read(0xC09B) & 255,
				st: module._a2web_bus_read(0xC099) & 255, active: module._a2web_ssc_expansion_active(),
				status: document.getElementById("statusText").textContent })`,
				(v) => v.size > 0 && /HELLO/.test(v.textMasked), "SSC printer output", 12000);
			const textAscii = Buffer.from(pr.bytes.map((b) => b & 0x7F)).toString("latin1");
			const helloCount = (textAscii.match(/HELLO/g) || []).length;
			if (helloCount < 2)
				throw new Error("SSC printer capture should contain the typed echo and PRINT output (HELLO twice): " +
					JSON.stringify({ size: pr.size, helloCount, raw: pr.bytes.slice(0, 80), textAscii: textAscii.slice(0, 120) }));
			const afterDownload = await sscConn.evalJs(`window.A2WebState.downloadPrintout()`);
			if (!afterDownload || afterDownload.name !== "A2OS_SSC_Test.prn" || afterDownload.size < 5)
				throw new Error("SSC printout download API wrong: " + JSON.stringify(afterDownload));
			console.log(`  SSC slot 1 printer: ${pr.size} B captured, text=${JSON.stringify(pr.textMasked)}, printout=${afterDownload.name}`);
			if (sscConn.logs.some((l) => l.startsWith("[exception]")))
				console.warn("  SSC console exceptions:\n    " + sscConn.logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		} finally {
			await sscConn.close();
		}
		console.log("[runtime-ssc-printer-html] PASS");

		/* ----------------------------------------------- slot 1 SNES MAX runtime */
		const snes1Pkg = await createPackageFromUi(packager, { name: "A2OS_SNES1_Test", board: null,
			slot4Vera: false, slot2None: true, slot1Card: "snesmax", slot5Card: "none",
			slot6Card: "none", slot7Card: "none" });
		if (snes1Pkg.manifest.slots?.slot1 !== "snesmax" ||
			JSON.stringify(snes1Pkg.manifest.cards?.snesmax) !== JSON.stringify({ slot: 1 }))
			throw new Error("SNES slot1 package manifest wrong: " + JSON.stringify([snes1Pkg.manifest.slots, snes1Pkg.manifest.cards]));
		const snes1Html = Buffer.from(await blobBase64(packager, "html"), "base64");
		const snes1Dir = fs.mkdtempSync(path.join(webDir, "build", "rt-snes1-"));
		workDirs.push(snes1Dir);
		const snes1Path = path.join(snes1Dir, "A2OS_SNES1_Test.html");
		fs.writeFileSync(snes1Path, snes1Html);
		await bootAndInspect(o, port, pathToFileURL(snes1Path).href, {
			name: "A2OS_SNES1_Test", vera: false, board: null, slot: null, card: 0, ym: 0, snesmax: 1
		}, "test-runtime-snes1.png", romPaths);
		console.log("[runtime-snesmax-slot1-html] PASS");

		/* ------------------------------ dual Mockingboard, no VERA / Save+Load */
		const mbPkg = await createPackageFromUi(packager, { name: "A2OS_MB_Test", board: null,
			slot4Vera: false, slot2None: true, slot4Card: "mockingboard", slot5Card: "mockingboard" });
		if (JSON.stringify(mbPkg.manifest.cards.mockingboard?.slots) !== JSON.stringify([4, 5]) ||
			mbPkg.manifest.cards.appleMouse !== null)
			throw new Error("dual Mockingboard package manifest wrong: " + JSON.stringify(mbPkg.manifest.cards));
		const mbHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const mbDir = fs.mkdtempSync(path.join(webDir, "build", "rt-mb-"));
		workDirs.push(mbDir);
		const mbHtmlPath = path.join(mbDir, "A2OS_MB_Test.html");
		fs.writeFileSync(mbHtmlPath, mbHtml);
		await bootAndInspect(o, port, pathToFileURL(mbHtmlPath).href, {
			name: "A2OS_MB_Test", vera: false, board: null, slot: null, card: 0, ym: 0,
			mockingboard: true, saveTest: true
		}, "test-runtime-mockingboard.png", romPaths);
		console.log("[runtime-mockingboard-x2-html] PASS");

		/* -------------------------------- Disk II card stays on when a floppy is embedded */
		const flDir = fs.mkdtempSync(path.join(webDir, "build", "rt-fl-"));
		workDirs.push(flDir);
		const flPath = path.join(flDir, "rt-floppy-test.dsk");
		fs.writeFileSync(flPath, Buffer.alloc(143360, 0));
		await setInputFiles(packager, "#floppy1Input", [flPath]);
		await waitFor(packager, `JSON.stringify({ name: document.getElementById("floppy1Name").textContent,
			clearDisabled: document.getElementById("btnClearFloppy1").disabled,
			drive: window.A2OSPackager.getManifest().cards?.diskII?.drive1?.name || "" })`,
			(v) => /rt-floppy-test\.dsk/.test(v.name) && !v.clearDisabled && v.drive === "rt-floppy-test.dsk",
			"floppy fixture loaded");
		const flPkg = await createPackageFromUi(packager, { name: "A2OS_FloppyCard_Test", board: null,
			slot4Vera: false, slot2None: true, slot5Card: "none", slot7Card: "none" });
		if (flPkg.manifest.slots?.slot6 !== "disk-ii" || flPkg.manifest.cards?.diskII?.drive1?.name !== "rt-floppy-test.dsk")
			throw new Error("floppy Disk II package manifest wrong: " + JSON.stringify([flPkg.manifest.slots, flPkg.manifest.cards?.diskII]));
		const flHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const flHtmlPath = path.join(flDir, "A2OS_FloppyCard_Test.html");
		fs.writeFileSync(flHtmlPath, flHtml);
		const flConn = await openPage(o, pathToFileURL(flHtmlPath).href);
		try {
			await waitRuntime(flConn, { name: "A2OS_FloppyCard_Test", vera: false, board: null, slot: null });
			const flState = await q(flConn, `({ diskii: module._a2web_diskii_enabled ? module._a2web_diskii_enabled() : -1,
				mediaPanelHidden: document.getElementById("mediaPanel").hidden,
				mediaPanelDisplay: getComputedStyle(document.getElementById("mediaPanel")).display })`);
			if (flState.diskii !== 1 || flState.mediaPanelHidden !== true || flState.mediaPanelDisplay !== "none")
				throw new Error("embedded floppy must keep the Disk II card enabled: " + JSON.stringify(flState));
			console.log("  Disk II card enabled for embedded floppy: _a2web_diskii_enabled()=" + flState.diskii);
		} finally {
			await flConn.close();
		}
		await click(packager, "btnClearFloppy1");
		console.log("[runtime-diskii-floppy-html] PASS");

		/* -------------------------------------- slot 3 VidHD -> SHR rendering */
		const vhPkg = await createPackageFromUi(packager, { name: "A2OS_VidHD_Test", board: null,
			slot4Vera: false, slot2None: true, slot2Card: null, slot3Card: "vidhd",
			slot5Card: "none", slot6Card: "none", slot7Card: "none" });
		if (vhPkg.manifest.slots?.slot3 !== "vidhd" ||
			JSON.stringify(vhPkg.manifest.cards?.vidhd) !== JSON.stringify({ slot: 3 }) ||
			vhPkg.manifest.cards?.softcard !== null)
			throw new Error("VidHD package manifest wrong: " + JSON.stringify([vhPkg.manifest.slots, vhPkg.manifest.cards]));
		const vhHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
		const vhDir = fs.mkdtempSync(path.join(webDir, "build", "rt-vidhd-"));
		workDirs.push(vhDir);
		const vhHtmlPath = path.join(vhDir, "A2OS_VidHD_Test.html");
		fs.writeFileSync(vhHtmlPath, vhHtml);
		const vhConn = await openPage(o, pathToFileURL(vhHtmlPath).href);
		try {
			await waitRuntime(vhConn, { name: "A2OS_VidHD_Test", vera: false, board: null, slot: null });
			await waitForBooted(vhConn, "A2OS_VidHD_Test");
			await waitFrames(vhConn, 120);
			const vhPre = await q(vhConn, `({ slot: module._a2web_vidhd_slot(), shr: module._a2web_shr_active(),
				width: module._a2web_apple_width(), height: module._a2web_apple_height(),
				mediaNote: document.getElementById("mediaNote").textContent,
				appleW: document.getElementById("appleCanvas").width, appleH: document.getElementById("appleCanvas").height })`);
			if (vhPre.slot !== 3 || vhPre.width !== 560 || vhPre.height !== 384 ||
				!/VidHD slot 3/.test(vhPre.mediaNote) || vhPre.appleW !== 560 || vhPre.appleH !== 384)
				throw new Error("VidHD packaged core wiring wrong: " + JSON.stringify(vhPre));
			await vhConn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true })); true`);
			const vhInfo = await q(vhConn, `({ body: document.getElementById("infoModalBody").textContent })`);
			if (!/VidHD/.test(vhInfo.body) || !/Slot 3/.test(vhInfo.body) || !/Super Hi-Res/.test(vhInfo.body))
				throw new Error("VidHD Info modal content missing: " + vhInfo.body.slice(0, 900));
			await vhConn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true })); true`);
			const vhProbe = JSON.parse(await vhConn.evalJs(`(async () => {
				module._a2web_set_paused(1);
				const afterSwitch = (() => {
					const before = module._a2web_bus_read(0xC300) & 255;
					module._a2web_bus_write(0xC006, 0); /* INTCXROM off */
					module._a2web_bus_write(0xC00B, 0); /* SLOTC3ROM on */
					return { before, c300: module._a2web_bus_read(0xC300) & 255,
						c301: module._a2web_bus_read(0xC301) & 255, c302: module._a2web_bus_read(0xC302) & 255,
						c303: module._a2web_bus_read(0xC303) & 255, c304: module._a2web_bus_read(0xC304) & 255,
						dev: module._a2web_bus_read(0xC0B0) & 255 };
				})();
				module._a2web_bus_write(0xC005, 0); /* RAMWRT: write aux RAM */
				for (let i = 0; i < 256; i++) {
					const word = i < 16 ? ((i << 8) | ((15 - i) << 4) | i) : 0;
					module._a2web_bus_write(0x9E00 + i * 2, word & 255);
					module._a2web_bus_write(0x9E00 + i * 2 + 1, (word >> 8) & 255);
				}
				for (let y = 0; y < 200; y++) {
					module._a2web_bus_write(0x9D00 + y, 0); /* 320 mode, palette 0 */
					for (let x = 0; x < 160; x++)
						module._a2web_bus_write(0x2000 + y * 160 + x, ((x % 16) << 4) | ((x + y) % 16));
				}
				module._a2web_bus_write(0xC029, 0xC0);
				module._a2web_set_paused(0);
				await new Promise((r) => setTimeout(r, 900));
				const img = document.getElementById("appleCanvas").getContext("2d").getImageData(0, 0, 640, 400).data;
				const colors = new Set();
				let nonBlack = 0;
				for (let i = 0; i < img.length; i += 4) {
					if (img[i] || img[i + 1] || img[i + 2]) { nonBlack++; colors.add((img[i] << 16) | (img[i + 1] << 8) | img[i + 2]); }
				}
				return JSON.stringify({ switch: afterSwitch, shr: module._a2web_shr_active(),
					nv: module._a2web_vidhd_newvideo(), w: module._a2web_apple_width(), h: module._a2web_apple_height(),
					canvasW: document.getElementById("appleCanvas").width, canvasH: document.getElementById("appleCanvas").height,
					meta: document.getElementById("appleMeta").textContent, nonBlack, colors: colors.size });
			})()`));
			if (vhProbe.switch.c300 !== 0x24 || vhProbe.switch.c301 !== 0xEA || vhProbe.switch.c302 !== 0x4C ||
				vhProbe.switch.c303 !== 0x58 || vhProbe.switch.c304 !== 0xFF || vhProbe.switch.dev !== 0x24 ||
				vhProbe.shr !== 1 || vhProbe.nv !== 0xC0 || vhProbe.w !== 640 || vhProbe.h !== 400 ||
				vhProbe.canvasW !== 640 || vhProbe.canvasH !== 400 || !/VidHD SHR/.test(vhProbe.meta) ||
				vhProbe.nonBlack < 100000 || vhProbe.colors < 8)
				throw new Error("VidHD SHR rendering probe wrong: " + JSON.stringify(vhProbe));
			console.log(`  VidHD slot 3: SHR canvas ${vhProbe.canvasW}x${vhProbe.canvasH}, pixels=${vhProbe.nonBlack}, colours=${vhProbe.colors}`);
		} finally {
			await vhConn.close();
		}
		console.log("[runtime-vidhd-shr] PASS");

		/* ------------------------- SoftCard Z80 in slot 2 and slot 4 */
		for (const scSlot of [4, 2]) {
			const scName = "A2OS_SoftCard" + scSlot + "_Test";
			const scPkg = await createPackageFromUi(packager, { name: scName, board: null,
				slot4Vera: false, slot2None: scSlot !== 2, slot2Card: scSlot === 2 ? "softcard" : null,
				slot3Card: "none", slot4Card: scSlot === 4 ? "softcard" : null,
				slot5Card: "none", slot6Card: "none", slot7Card: "none" });
			if (scPkg.manifest.slots["slot" + scSlot] !== "softcard" ||
				JSON.stringify(scPkg.manifest.cards?.softcard) !== JSON.stringify({ slot: scSlot }) ||
				scPkg.manifest.cards?.vidhd !== null)
				throw new Error("SoftCard package manifest wrong: " + JSON.stringify([scPkg.manifest.slots, scPkg.manifest.cards]));
			const scHtml = Buffer.from(await blobBase64(packager, "html"), "base64");
			const scDir = fs.mkdtempSync(path.join(webDir, "build", "rt-softcard-"));
			workDirs.push(scDir);
			const scPath = path.join(scDir, scName + ".html");
			fs.writeFileSync(scPath, scHtml);
			const scConn = await openPage(o, pathToFileURL(scPath).href);
			try {
				await waitRuntime(scConn, { name: scName, vera: false, board: null, slot: null });
				await waitForBooted(scConn, scName);
				await waitFrames(scConn, 90);
				const scPre = await q(scConn, `({ slot: module._a2web_softcard_slot(),
					active: module._a2web_z80_active(), shr: module._a2web_shr_active(),
					mediaNote: document.getElementById("mediaNote").textContent })`);
				if (scPre.slot !== scSlot || scPre.active !== 0 || scPre.shr !== 0 ||
					!new RegExp("SoftCard Z80 slot " + scSlot).test(scPre.mediaNote))
					throw new Error("SoftCard packaged core wiring wrong: " + JSON.stringify(scPre));
				await scConn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true })); true`);
				const scInfo = await q(scConn, `({ body: document.getElementById("infoModalBody").textContent })`);
				if (!/SoftCard Z80/.test(scInfo.body) || !/Slot /.test(scInfo.body))
					throw new Error("SoftCard Info modal content missing: " + scInfo.body.slice(0, 900));
				await scConn.evalJs(`window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true })); true`);
				const scProbe = JSON.parse(await scConn.evalJs(`(() => {
					module._a2web_set_paused(1);
					/* Z80 $0000 maps Apple $1000: LD A,$42; INC A; LD (E000+slot*100),A -> write Cn00 (swap to 6502). */
					const swapAddr = 0xE000 + (${scSlot} << 8);
					const code = [0x3E, 0x42, 0x3C, 0x32, swapAddr & 0xFF, swapAddr >> 8];
					for (let i = 0; i < code.length; i++) module._a2web_bus_write(0x1000 + i, code[i]);
					module._a2web_bus_write(0xC000 + (${scSlot} << 8), 0);   /* 6502 writes slot page -> Z80 */
					const out = { slot: module._a2web_softcard_slot(), active0: module._a2web_z80_active(),
						pc0: module._a2web_z80_pc(), a0: module._a2web_z80_reg(0) };
					out.t1 = module._a2web_z80_step(); out.pc1 = module._a2web_z80_pc(); out.a1 = module._a2web_z80_reg(0);
					out.t2 = module._a2web_z80_step(); out.pc2 = module._a2web_z80_pc(); out.a2 = module._a2web_z80_reg(0);
					out.t3 = module._a2web_z80_step(); out.pc3 = module._a2web_z80_pc();
					out.activeAfter = module._a2web_z80_active();
					module._a2web_set_paused(0);
					return JSON.stringify(out);
				})()`));
				if (scProbe.slot !== scSlot || scProbe.active0 !== 1 || scProbe.pc0 !== 0 || scProbe.a0 !== 0 ||
					scProbe.t1 !== 7 || scProbe.pc1 !== 2 || scProbe.a1 !== 0x42 ||
					scProbe.t2 !== 4 || scProbe.pc2 !== 3 || scProbe.a2 !== 0x43 ||
					scProbe.t3 !== 13 || scProbe.pc3 !== 6 || scProbe.activeAfter !== 0)
					throw new Error("SoftCard Z80 activation/instruction probe wrong: " + JSON.stringify(scProbe));
				console.log(`  SoftCard Z80 slot ${scSlot}: CPU switch on write $C${scSlot}00, LD/INC/T-state step, Z80 write $E400 back to 6502`);
			} finally {
				await scConn.close();
			}
			console.log("[runtime-softcard-" + scSlot + "] PASS");
		}

		if (packager.logs.some((l) => l.startsWith("[exception]")))
			console.warn("packager console exceptions:\n    " + packager.logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		console.log("ALL PASS");
	} finally {
		await packager.close();
		await new Promise((resolve) => server.close(() => resolve()));
		for (const d of workDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ } }
	}
}

try { await main(); } catch (e) { console.error("test-package-runtime: " + (e && e.stack || e)); process.exit(1); }
