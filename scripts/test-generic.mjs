#!/usr/bin/env node
/* test-generic.mjs -- automated headless-Chrome smoke test for the generic
 * multi-file A2OS profile (web/generic/index.html + a2web.js + a2web.wasm).
 *
 *   node scripts/test-generic.mjs [options]
 *     --chrome FILE    Chrome/Chromium/Edge executable
 *     --dir DIR        generic build directory (default: web/generic)
 *     --rom-dir DIR    Apple ROM directory (default: rom)
 *     --hd FILE        ProDOS hard disk for the hash check
 *                      (default: ../beverage/BEVERAGE.hdv)
 *     --no-screenshot  do not write web/build/test-generic.png
 *
 * The script serves the build directory over local HTTP, drives file inputs
 * through CDP DOM.setFileInputFiles, and boots twice:
 *   1. ROM set only (no disk): confirms optional disks are really optional.
 *   2. ROM set + BEVERAGE.hdv: confirms the Apple II framebuffer hash matches
 *      the native a2emu reference (3524195845), audio runs, the defaults are
 *      enhanced IIe / 64K aux / VERA slot 2 / Mouse slot 5, and the generic
 *      page contains no BEVERAGE-specific UI text.
 *
 * Needs Node's built-in WebSocket (Node 22+).  Exit 0 if everything passes.
 */

import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APPLE_REFERENCE_HASH = 3524195845;
const REQUIRED_ROM_FILES = ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom"];
const OPTIONAL_ROM_FILES = ["342-0270.rom"];
const DISK_TEXT_ARTIFACTS = ["index.html", "a2web-ui.js", "a2web-ui.css"];

function parseArgs(argv) {
	const o = {
		chrome: process.env.CHROME || "",
		dir: path.resolve(root, "web", "custom"),
		romDir: path.resolve(root, "rom"),
		hd: path.resolve(root, "..", "beverage", "BEVERAGE.hdv"),
		noScreenshot: false
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--chrome") o.chrome = argv[++i] || "";
		else if (a === "--dir") o.dir = path.resolve(argv[++i] || "");
		else if (a === "--rom-dir") o.romDir = path.resolve(argv[++i] || "");
		else if (a === "--hd") o.hd = path.resolve(argv[++i] || "");
		else if (a === "--no-screenshot") o.noScreenshot = true;
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/test-generic.mjs [--chrome FILE] [--dir DIR] [--rom-dir DIR] [--hd FILE] [--no-screenshot]");
			process.exit(0);
		} else { console.error("test-generic: unknown argument " + a); process.exit(2); }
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
	".png": "image/png"
};

function serveDir(dir) {
	const server = http.createServer((req, res) => {
		let pathname;
		try { pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname); }
		catch (e) { res.writeHead(400); res.end("bad request"); return; }
		if (pathname === "/") pathname = "/index.html";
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

function closeServer(server) {
	return new Promise((resolve) => server.close(() => resolve()));
}

/* --------------------------------------------------------------------- CDP */
async function getPage(port, url) {
	for (let i = 0; i < 150; i++) {
		try {
			const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
			const page = list.find((x) => x.type === "page" && x.url && x.url.startsWith("http://127.0.0.1")) ||
				list.find((x) => x.type === "page");
			if (page) return page;
		} catch (e) { /* not up yet */ }
		await sleep(100);
	}
	throw new Error("Chrome did not expose a page for " + url);
}

async function openPage(o, url) {
	const port = 9500 + Math.floor(Math.random() * 300);
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-generic-profile-"));
	const child = spawn(o.chrome, [
		"--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
		"--window-size=1700,1000", "--remote-debugging-port=" + port,
		"--remote-allow-origins=*", "--user-data-dir=" + profile,
		"--autoplay-policy=no-user-gesture-required", url
	], { stdio: "ignore" });

	let ws;
	try {
		const page = await getPage(port, url);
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

async function setInputFiles(conn, selector, files) {
	const obj = await conn.send("Runtime.evaluate", { expression: `document.querySelector(${JSON.stringify(selector)})` });
	if (!obj.result || !obj.result.objectId) throw new Error("file input not found: " + selector);
	await conn.send("DOM.setFileInputFiles", { files, objectId: obj.result.objectId });
	/* Some CDP implementations already fire change; the UI ignores empty events,
	   so this is safe either way and covers implementations that do not. */
	await conn.evalJs(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new Event('change', { bubbles: true }))`);
}

async function waitForValue(conn, expression, test, label, timeoutMs = 12000) {
	const deadline = Date.now() + timeoutMs;
	let last;
	while (Date.now() < deadline) {
		try {
			const raw = await conn.evalJs(expression);
			try { last = JSON.parse(raw); } catch (e) { last = raw; }
			if (test(last)) return last;
		} catch (e) { /* navigation/ready races */ }
		await sleep(150);
	}
	throw new Error("timeout waiting for " + label + " (last=" + JSON.stringify(last) + ")");
}

async function waitModuleReady(conn) {
	for (let i = 0; i < 120; i++) {
		try {
			const st = JSON.parse(await conn.evalJs(`JSON.stringify({
				ready: typeof moduleReady !== "undefined" && moduleReady,
				errorClass: document.getElementById('errorOverlay')?.className || '',
				errorText: document.getElementById('errorBody')?.textContent || ''
			})`));
			if (st.errorClass && !st.errorClass.includes("hidden"))
				throw new Error("generic page showed an error overlay: " + st.errorText);
			if (st.ready) return;
		} catch (e) {
			if (/error overlay/.test(e.message || "")) throw e;
		}
		await sleep(250);
	}
	throw new Error("generic page did not finish loading a2web.js/a2web.wasm within 30 s");
}

async function waitBooted(conn) {
	for (let i = 0; i < 120; i++) {
		try {
			const st = JSON.parse(await conn.evalJs(`JSON.stringify({
				booted: typeof booted !== 'undefined' && booted,
				errorClass: document.getElementById('errorOverlay')?.className || '',
				errorText: document.getElementById('errorBody')?.textContent || ''
			})`));
			if (st.errorClass && !st.errorClass.includes("hidden"))
				throw new Error("boot failed with an error overlay: " + st.errorText);
			if (st.booted) return;
		} catch (e) {
			if (/boot failed/.test(e.message || "")) throw e;
		}
		await sleep(500);
	}
	throw new Error("machine did not start within 60 s of pressing Boot");
}

async function waitFrames(conn, target = 500) {
	let frames = 0;
	for (let i = 0; i < 60; i++) {
		const txt = await conn.evalJs(`document.getElementById('statusText')?.textContent || ''`);
		const m = txt.match(/frame\s+(\d+)/);
		if (m) frames = Number(m[1]);
		if (frames >= target) break;
		await sleep(500);
	}
	return frames;
}

function romSelectionPaths(o) {
	const files = REQUIRED_ROM_FILES.map((r) => path.join(o.romDir, r));
	for (const r of REQUIRED_ROM_FILES) {
		if (!fs.existsSync(path.join(o.romDir, r))) throw new Error("missing ROM for test: " + path.join(o.romDir, r));
	}
	for (const r of OPTIONAL_ROM_FILES) {
		const p = path.join(o.romDir, r);
		if (fs.existsSync(p)) files.push(p);
	}
	return files;
}

function assertNoBeverageText(dir) {
	const bad = [];
	for (const name of DISK_TEXT_ARTIFACTS) {
		const text = fs.readFileSync(path.join(dir, name), "utf8");
		if (/beverage/i.test(text)) bad.push(name);
	}
	if (bad.length) throw new Error("generic artifacts still contain BEVERAGE-specific text: " + bad.join(", "));
}

/* ----------------------------------------------------------- scenario: ROM only */
async function testRomOnly(o, baseUrl, romPaths) {
	const conn = await openPage(o, baseUrl + "/index.html");
	try {
		await waitModuleReady(conn);
		const initial = JSON.parse(await conn.evalJs(`JSON.stringify({
			title: document.title,
			docText: document.documentElement.outerHTML,
			bootDisabled: document.getElementById('btnBoot').disabled,
			romStatus: document.getElementById('romStatus').textContent,
			appParent: document.getElementById('app')?.parentElement?.tagName,
			appRect: (() => { const r = document.getElementById('app').getBoundingClientRect();
				return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })()
		})`));
		const fails = [];
		const need = (ok, msg) => { if (!ok) fails.push(msg); };
		need(/A2OS/.test(initial.title) && !/beverage/i.test(initial.title),
			"generic title is wrong or names BEVERAGE: " + initial.title);
		need(!/beverage/i.test(initial.docText), "generic HTML contains BEVERAGE-specific markup");
		need(initial.bootDisabled === true, "Boot is enabled before the required ROM set is chosen");
		need(initial.romStatus === "0 / 4 required", "initial ROM status is wrong: " + initial.romStatus);
		need(initial.appParent === "BODY", "generic #app is not attached to <body>: " + initial.appParent);
		need(Math.abs(initial.appRect[0]) <= 1 && Math.abs(initial.appRect[1]) <= 1,
			"generic #app is not at the top-left: " + JSON.stringify(initial.appRect));

		await setInputFiles(conn, "#romInput", romPaths);
		const loaded = await waitForValue(conn, `JSON.stringify({
			rows: document.querySelectorAll('#romList .rom-row.loaded').length,
			bootDisabled: document.getElementById('btnBoot').disabled,
			romStatus: document.getElementById('romStatus').textContent,
			message: document.getElementById('romMessage').textContent
		})`, (v) => v.rows >= REQUIRED_ROM_FILES.length && v.bootDisabled === false, "ROM file selection");
		need(loaded.rows >= REQUIRED_ROM_FILES.length, "ROM checklist rows are not loaded: " + JSON.stringify(loaded));
		need(loaded.romStatus === "4 / 4 required", "ROM status after selection is wrong: " + loaded.romStatus);
		need(loaded.message === "", "ROM selection reported an error: " + loaded.message);

		await conn.evalJs(`document.getElementById('btnBoot').click(); 'ok'`);
		await waitBooted(conn);
		let frames = 0;
		for (let i = 0; i < 30; i++) {
			const txt = await conn.evalJs(`document.getElementById('statusText')?.textContent || ''`);
			const m = txt.match(/frame\s+(\d+)/);
			if (m) frames = Number(m[1]);
			if (frames >= 200) break;
			await sleep(500);
		}
		await sleep(1000);

		const state = JSON.parse(await conn.evalJs(`JSON.stringify({
			status: document.getElementById('statusText')?.textContent,
			loading: document.getElementById('loadingOverlay')?.className || '',
			error: document.getElementById('errorOverlay')?.className || '',
			booted: typeof booted !== 'undefined' && booted,
			bootDisabled: document.getElementById('btnBoot').disabled,
			bootLabel: document.getElementById('btnBoot').textContent,
			hdName: document.getElementById('hdName').textContent,
			bodyText: document.body.innerText,
			audioState: typeof audioCtx !== 'undefined' && audioCtx ? audioCtx.state : null,
			audioStarted: typeof audioRing !== 'undefined' ? audioRing.started : null,
			appleNonZero: (() => {
				const d = appleCtx.getImageData(0, 0, 560, 384).data;
				let n = 0;
				for (let i = 0; i < d.length; i += 4)
					if (d[i] || d[i + 1] || d[i + 2] || d[i + 3]) n++;
				return n;
			})()
		})`));
		need(state.status && /VERA\s+\d/.test(state.status), "status does not show a running VERA frame rate: " + state.status);
		need(state.loading.includes("hidden"), "loading overlay did not close: " + state.loading);
		need(state.error.includes("hidden"), "error overlay is visible while booting ROM-only: " + state.error);
		need(state.booted === true, "ROM-only machine did not reach the frame loop");
		need(state.bootDisabled === true && /Running/.test(state.bootLabel),
			"Boot button did not lock after boot: " + state.bootLabel);
		need(state.hdName.startsWith("None"), "ROM-only boot unexpectedly mounted a disk: " + state.hdName);
		need(state.appleNonZero > 1000, "Apple II screen is blank after ROM-only boot: " + state.appleNonZero);
		need(state.audioState === "running", "AudioContext is not running: " + state.audioState);
		need(state.audioStarted === true, "audio ring did not start after ROM-only boot");
		need(!/beverage/i.test(state.bodyText), "generic visible page text still mentions BEVERAGE");
		need(frames >= 200, "ROM-only VERA frame counter did not reach 200: " + frames);

		console.log("[generic-rom-only] " + baseUrl + "/index.html");
		console.log("  status=" + state.status + " appleNonZero=" + state.appleNonZero +
			" hd=" + state.hdName + " rom=" + loaded.romStatus + " audio=" + state.audioState +
			" started=" + state.audioStarted + " bootLabel=" + state.bootLabel);
		if (fails.length) {
			for (const f of fails) console.error("  FAIL: " + f);
			throw new Error("generic ROM-only smoke test failed (" + fails.length + " checks)");
		}
		console.log("  PASS");
	} finally {
		await conn.close();
	}
}

/* ------------------------------------------------------------- scenario: HD boot */
async function testHdBoot(o, baseUrl, romPaths) {
	if (!fs.existsSync(o.hd)) throw new Error("hard disk image not found: " + o.hd);
	/* Pick the disk under a neutral filename: the generic page must not mention
	   BEVERAGE anywhere, including the media labels.  The emulator reads the
	   image into browser memory, so the original file is never modified. */
	const work = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-generic-hd-"));
	const testHd = path.join(work, "test-disk.hdv");
	const hdName = path.basename(testHd);
	let conn = null;
	try {
		fs.copyFileSync(o.hd, testHd);
		conn = await openPage(o, baseUrl + "/index.html");
		await waitModuleReady(conn);

		await setInputFiles(conn, "#romInput", romPaths);
		await waitForValue(conn, `JSON.stringify({
			rows: document.querySelectorAll('#romList .rom-row.loaded').length,
			bootDisabled: document.getElementById('btnBoot').disabled
		})`, (v) => v.rows >= REQUIRED_ROM_FILES.length && v.bootDisabled === false, "ROM file selection");

		await setInputFiles(conn, "#hdInput", [testHd]);
		const mounted = await waitForValue(conn, `JSON.stringify({
			name: document.getElementById('hdName').textContent,
			loaded: document.getElementById('hdName').classList.contains('loaded'),
			bootDisabled: document.getElementById('btnBoot').disabled,
			message: document.getElementById('diskMessage').textContent
		})`, (v) => v.loaded && v.name.includes(hdName) && v.bootDisabled === false, "HD selection");
		if (mounted.message) throw new Error("HD selection reported an error: " + mounted.message);

		await conn.evalJs(`document.getElementById('btnBoot').click(); 'ok'`);
		await waitBooted(conn);
		const frames = await waitFrames(conn, 500);
		await sleep(1000);

		const state = JSON.parse(await conn.evalJs(`JSON.stringify({
			title: document.title,
			brandSub: document.querySelector('.brand .sub')?.textContent || '',
			appleTag: document.querySelector('#applePanel .tag')?.textContent.replace(/\s+/g, ' ').trim() || '',
			docText: document.documentElement.outerHTML,
			bodyText: document.body.innerText,
			status: document.getElementById('statusText')?.textContent,
			loading: document.getElementById('loadingOverlay')?.className || '',
			error: document.getElementById('errorOverlay')?.className || '',
			appParent: document.getElementById('app')?.parentElement?.tagName,
			appDisplay: getComputedStyle(document.getElementById('app')).display,
			appRect: (() => { const r = document.getElementById('app').getBoundingClientRect();
				return [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; })(),
			scroll: [document.documentElement.scrollWidth, document.documentElement.scrollHeight,
				window.innerWidth, window.innerHeight],
			audioState: typeof audioCtx !== 'undefined' && audioCtx ? audioCtx.state : null,
			audioStarted: typeof audioRing !== 'undefined' ? audioRing.started : null,
			underruns: typeof audioRing !== 'undefined' ? audioRing.underruns : null,
			appleHash: (() => {
				const d = appleCtx.getImageData(0, 0, 560, 384).data;
				let h = 2166136261 >>> 0;
				for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
				return h;
			})(),
			appleRect: (() => { const r = appleCanvas.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)]; })(),
			veraRect: (() => { const r = veraCanvas.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)]; })(),
			appleActive: document.querySelector('[data-apple-zoom].active')?.dataset.appleZoom,
			veraActive: document.querySelector('[data-vera-size].active')?.dataset.veraSize,
			speedLabel: btnWarp.textContent,
			speedNow: speedMHz,
			booted: typeof booted !== 'undefined' && booted,
			bootDisabled: document.getElementById('btnBoot').disabled,
			bootLabel: document.getElementById('btnBoot').textContent,
			mediaLocked: typeof mediaLocked !== 'undefined' && mediaLocked,
			hdName: document.getElementById('hdName').textContent,
			romStatus: document.getElementById('romStatus').textContent,
			romRows: document.querySelectorAll('#romList .rom-row.loaded').length,
			romMessage: document.getElementById('romMessage').textContent,
			diskMessage: document.getElementById('diskMessage').textContent,
			footer: document.querySelector('.helpbar')?.innerText || '',
			controlsOrder: Array.from(document.querySelectorAll('.controls button')).map((b) => b.id).join(','),
			ghHref: document.querySelector('a.gh-link')?.href || '',
			ghTarget: document.querySelector('a.gh-link')?.target || '',
			ghRel: document.querySelector('a.gh-link')?.rel || '',
			ghSvg: !!document.querySelector('a.gh-link svg'),
			ghAfterSub: !!document.querySelector('.brand .sub + a.gh-link'),
			theme: document.documentElement.dataset.theme || '',
			themeLabel: document.getElementById('btnTheme').textContent,
			themePressed: document.getElementById('btnTheme').getAttribute('aria-pressed')
		})`));
		const fails = [];
		const need = (ok, msg) => { if (!ok) fails.push(msg); };
		need(/A2OS/.test(state.title) && /v1\.0/.test(state.title) && !/beverage/i.test(state.title) &&
			/v1\.0/.test(state.brandSub) && /Apple \/\/e/.test(state.brandSub) &&
			!/Apple II \/\/e/.test(state.brandSub) && !/A2VERA/.test(state.brandSub),
			"generic title/version is wrong or names BEVERAGE: " + JSON.stringify([state.title, state.brandSub]));
		need(state.appleTag === "APPLE //E (ENHANCED)",
			"generic Apple monitor tag is not APPLE //E (ENHANCED): " + state.appleTag);
		need(!/beverage/i.test(state.docText), "generic HTML contains BEVERAGE-specific markup");
		need(!/beverage/i.test(state.bodyText), "generic visible page text still mentions BEVERAGE");
		need(/A2OS/.test(state.footer) && /Boot/.test(state.footer),
			"generic footer is missing its A2OS/Boot hint: " + state.footer);
		need(state.controlsOrder === "btnInfo,btnSave,btnLoad,btnMute,btnWarp,btnPause,btnReset,btnReboot,btnTheme",
			"custom toolbar order is wrong (Info left of Save; Save/Load left of Sound; Theme follows Reboot): " + state.controlsOrder);
		const info = JSON.parse(await conn.evalJs(`(() => {
			const modal = document.getElementById("infoModal");
			document.getElementById("btnInfo").click();
			const hs = Array.from(modal.querySelectorAll(".info-section h3"));
			const out = { opened: !modal.hidden, title: modal.querySelector("h2")?.textContent || "",
				lastSection: hs.length ? hs[hs.length - 1].textContent : "",
				body: document.getElementById("infoModalBody").textContent };
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
			out.closedByEsc = modal.hidden;
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true }));
			out.reopenedByF1 = !modal.hidden;
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true }));
			out.closedByF1 = modal.hidden;
			return JSON.stringify(out);
		})()`));
		need(info.opened === true && info.title === "About A2OS" &&
			/A2OS/.test(info.body) && /custom profile/.test(info.body) &&
			/Built from/.test(info.body) && /Hardware configuration/.test(info.body) &&
			/Enhanced/.test(info.body) && /test-disk\.hdv/.test(info.body) &&
			info.lastSection === "Credits" && /anomixer/.test(info.body) && !/Chen/.test(info.body) &&
			/Chris Torrence/.test(info.body) && /AppleWin/.test(info.body) &&
			/Origin Systems/.test(info.body),
			"custom Info modal content mismatch: " + JSON.stringify(info && { title: info.title, lastSection: info.lastSection, body: info.body.slice(-1600) }));
		need(info.closedByEsc === true && info.reopenedByF1 === true && info.closedByF1 === true,
			"custom Info modal Esc/F1 close behavior wrong: " + JSON.stringify([info.closedByEsc, info.reopenedByF1, info.closedByF1]));
		need(state.ghHref === "https://github.com/anomixer/a2os-pkgr" &&
			state.ghTarget === "_blank" && /noopener/.test(state.ghRel) &&
			state.ghSvg && state.ghAfterSub,
			"generic GitHub logo link is wrong or not right of the subtitle: " +
			JSON.stringify([state.ghHref, state.ghTarget, state.ghRel, state.ghSvg, state.ghAfterSub]));
		need(state.theme === "dark" && state.themeLabel.includes("Dark") && state.themePressed === "false",
			"generic default theme is not dark: " + JSON.stringify([state.theme, state.themeLabel, state.themePressed]));
		need(state.status && /VERA\s+\d/.test(state.status), "status does not show a running VERA frame rate: " + state.status);
		need(state.loading.includes("hidden"), "loading overlay did not close: " + state.loading);
		need(state.error.includes("hidden"), "error overlay is visible: " + state.error);
		need(state.appParent === "BODY" && state.appDisplay === "flex", "generic #app is not on <body>: " + JSON.stringify([state.appParent, state.appDisplay]));
		need(Math.abs(state.appRect[0]) <= 1 && Math.abs(state.appRect[1]) <= 1, "generic #app is not at the top-left: " + JSON.stringify(state.appRect));
		need(state.scroll[0] <= state.scroll[2] + 1, "horizontal overflow: " + JSON.stringify(state.scroll));
		need(state.audioState === "running", "AudioContext is not running: " + state.audioState);
		need(state.audioStarted === true, "audio ring did not start after the gate");
		need(state.appleHash === APPLE_REFERENCE_HASH, "Apple II pixels differ from the native reference hash: " + state.appleHash);
		need(JSON.stringify(state.appleRect) === JSON.stringify([700, 480]),
			"default Apple II display is not 2.5x (700x480): " + JSON.stringify(state.appleRect));
		need(JSON.stringify(state.veraRect) === JSON.stringify([640, 480]),
			"default VERA display is not 640x480: " + JSON.stringify(state.veraRect));
		need(state.appleActive === "2.5", "default Apple zoom button is not 2.5x: " + state.appleActive);
		need(state.veraActive === "640", "default VERA size button is not 640x480: " + state.veraActive);
		need(state.speedLabel === "⏩ Speed 1MHz" && state.speedNow === 1,
			"default CPU speed is not Speed 1MHz: " + state.speedLabel + "/" + state.speedNow);
		need(frames >= 500, "VERA frame counter did not reach 500 (disk boot not ready?): " + frames);
		need(state.booted === true, "HD boot did not reach the frame loop");
		need(state.bootDisabled === true && /Running/.test(state.bootLabel),
			"Boot button did not lock after boot: " + state.bootLabel);
		need(state.mediaLocked === true, "media pickers are not locked after boot");
		need(state.hdName.includes(hdName), "hard disk name is not shown: " + state.hdName);
		need(state.romStatus === "4 / 4 required" && state.romRows >= REQUIRED_ROM_FILES.length,
			"ROM checklist is not complete after boot: " + JSON.stringify([state.romStatus, state.romRows]));
		need(state.romMessage === "" && state.diskMessage === "", "media selection left an error message");
		need(/Slot 7|slot 7/.test(state.bodyText) || /Hard disk/.test(state.bodyText), "generic media panel text missing");

		/* exercise every size button; each click must produce the exact CSS size */
		const sizes = JSON.parse(await conn.evalJs(`(() => {
			const out = {};
			const sizeRect = (c) => { const r = c.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
			for (const z of ["1", "1.5", "2", "2.5", "3"]) {
				document.querySelector('[data-apple-zoom="' + z + '"]').click();
				out["apple" + z] = sizeRect(appleCanvas);
			}
			document.querySelector('[data-apple-zoom="2.5"]').click();
			for (const p of ["320", "640"]) {
				document.querySelector('[data-vera-size="' + p + '"]').click();
				out["vera" + p] = sizeRect(veraCanvas);
			}
			document.querySelector('[data-vera-size="640"]').click();
			return JSON.stringify(out);
		})()`));
		const want = {
			"apple1": [280, 192], "apple1.5": [420, 288], "apple2": [560, 384],
			"apple2.5": [700, 480], "apple3": [840, 576],
			"vera320": [320, 240], "vera640": [640, 480]
		};
		for (const [k, v] of Object.entries(want))
			need(JSON.stringify(sizes[k]) === JSON.stringify(v),
				k + " button gave " + JSON.stringify(sizes[k]) + " (wanted " + JSON.stringify(v) + ")");

		/* Apple 1x + VERA 320x240: the right monitor must fit the left width */
		const cap = JSON.parse(await conn.evalJs(`(() => {
			document.querySelector('[data-apple-zoom="1"]').click();
			document.querySelector('[data-vera-size="320"]').click();
			const rect = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
			const out = {
				appleMonitor: rect(document.getElementById('applePanel')),
				veraMonitor: rect(document.getElementById('veraPanel')),
				appleCanvas: rect(document.getElementById('appleCanvas')),
				veraCanvas: rect(document.getElementById('veraCanvas')),
				veraMeta: document.getElementById('veraMeta').textContent
			};
			document.querySelector('[data-apple-zoom="2.5"]').click();
			document.querySelector('[data-vera-size="640"]').click();
			return JSON.stringify(out);
		})()`));
		need(cap.appleMonitor[0] === cap.veraMonitor[0],
			"Apple 1x + VERA 320x240 monitor widths differ: " + JSON.stringify(cap));
		need(JSON.stringify(cap.appleCanvas) === JSON.stringify([280, 192]),
			"Apple 1x canvas is not 280x192: " + JSON.stringify(cap.appleCanvas));
		need(JSON.stringify(cap.veraCanvas) === JSON.stringify([280, 210]),
			"VERA 320x240 did not fit to 280x210 at Apple 1x: " + JSON.stringify(cap.veraCanvas));
		need(cap.veraMeta.startsWith("280×210"), "VERA meta did not show the fitted size: " + cap.veraMeta);

		/* Ctrl/Alt chords must be prevented from triggering browser shortcuts */
		const lock = JSON.parse(await conn.evalJs(`(() => {
			const out = {};
			for (const [code, key, opts] of [
				['KeyP', 'p', { ctrlKey: true }],
				['KeyZ', 'z', { altKey: true }]
			]) {
				const ev = new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true, ...opts });
				window.dispatchEvent(ev);
				out[code] = ev.defaultPrevented;
				window.dispatchEvent(new KeyboardEvent('keyup', { code, key, bubbles: true, cancelable: true, ...opts }));
			}
			window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ControlLeft', key: 'Control', bubbles: true, cancelable: true }));
			window.dispatchEvent(new KeyboardEvent('keyup', { code: 'AltLeft', key: 'Alt', bubbles: true, cancelable: true }));
			return JSON.stringify(out);
		})()`));
		need(lock.KeyP === true, "Ctrl+P was not locked (preventDefault missing)");
		need(lock.KeyZ === true, "Alt+Z was not locked (preventDefault missing)");

		/* Theme button: dark -> light -> dark, checking DOM state and CSS values */
		const theme = JSON.parse(await conn.evalJs(`(() => {
			const btn = document.getElementById('btnTheme');
			const root = document.documentElement;
			const snap = () => JSON.stringify({
				theme: root.dataset.theme,
				scheme: getComputedStyle(root).colorScheme,
				label: btn.textContent,
				pressed: btn.getAttribute('aria-pressed'),
				text: getComputedStyle(root).getPropertyValue('--text').trim()
			});
			const before = JSON.parse(snap());
			btn.click();
			const light = JSON.parse(snap());
			btn.click();
			const dark = JSON.parse(snap());
			return JSON.stringify({ before, light, dark });
		})()`));
		need(theme.before.theme === "dark" && theme.before.scheme === "dark" &&
			theme.before.label.includes("Dark") && theme.before.pressed === "false",
			"generic theme did not start dark: " + JSON.stringify(theme.before));
		need(theme.light.theme === "light" && theme.light.scheme === "light" &&
			theme.light.label.includes("Light") && theme.light.pressed === "true",
			"generic Theme button did not switch to light: " + JSON.stringify(theme.light));
		need(theme.light.text !== theme.before.text, "generic light theme did not change the CSS text color");
		need(theme.dark.theme === "dark" && theme.dark.scheme === "dark" &&
			theme.dark.label.includes("Dark") && theme.dark.pressed === "false",
			"generic Theme button did not switch back to dark: " + JSON.stringify(theme.dark));

		console.log("[generic-hd] " + baseUrl + "/index.html  hd=" + state.hdName + "  rom=" + state.romStatus);
		console.log("  status: " + state.status + " | audio: " + state.audioState +
			" started=" + state.audioStarted + " underruns=" + state.underruns);
		console.log("  #app: " + JSON.stringify(state.appRect) + " parent=" + state.appParent +
			" scroll=" + JSON.stringify(state.scroll) + " appleHash=" + state.appleHash +
			" apple=" + JSON.stringify(state.appleRect) + " vera=" + JSON.stringify(state.veraRect) +
			" buttons=" + JSON.stringify(sizes) + " cap=" + JSON.stringify(cap) + " lock=" + JSON.stringify(lock) +
			" speed=" + state.speedLabel + "/" + state.speedNow + " boot=" + state.bootLabel +
			" gh=" + state.ghHref + " theme=" + JSON.stringify(theme));
		if (fails.length) {
			for (const f of fails) console.error("  FAIL: " + f);
			throw new Error("generic HD smoke test failed (" + fails.length + " checks)");
		}
		if (conn.logs.some((l) => l.startsWith("[exception]"))) {
			console.warn("  note: console had exceptions:\n    " +
				conn.logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		}
		if (!o.noScreenshot) {
			try {
				const shot = await conn.send("Page.captureScreenshot", { format: "png" });
				fs.mkdirSync(path.join(root, "web", "build"), { recursive: true });
				const outShot = path.join(root, "web", "build", "test-generic.png");
				fs.writeFileSync(outShot, Buffer.from(shot.data, "base64"));
				console.log("  screenshot: " + path.relative(root, outShot));
			} catch (e) { console.warn("  screenshot skipped: " + e.message); }
		}
		console.log("  PASS");
	} finally {
		if (conn) await conn.close();
		try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ }
	}
}

async function main() {
	const o = parseArgs(process.argv.slice(2));
	o.chrome = findChrome(o.chrome);
	if (!fs.existsSync(path.join(o.dir, "index.html")))
		throw new Error("custom build not found: " + o.dir + " (run: node scripts/build-web.mjs --profile custom)");
	for (const name of ["a2web.js", "a2web.wasm", "a2web-ui.js", "a2web-ui.css"]) {
		if (!fs.existsSync(path.join(o.dir, name))) throw new Error("custom build is missing " + name + " (run: node scripts/build-web.mjs --profile custom)");
	}
	assertNoBeverageText(o.dir);
	const romPaths = romSelectionPaths(o);
	if (!fs.existsSync(o.hd)) throw new Error("hard disk image not found: " + o.hd + " (run with --hd FILE)");

	const { server, port } = await serveDir(o.dir);
	const baseUrl = "http://127.0.0.1:" + port;
	console.log("Chrome: " + o.chrome);
	console.log("Serving " + o.dir + " at " + baseUrl);
	try {
		await testRomOnly(o, baseUrl, romPaths);
		await testHdBoot(o, baseUrl, romPaths);
		console.log("ALL PASS");
	} finally {
		await closeServer(server);
	}
}

try { await main(); } catch (e) { console.error("test-generic: " + (e && e.stack || e)); process.exit(1); }
