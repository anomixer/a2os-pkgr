#!/usr/bin/env node
/* test-a2.mjs -- headless smoke test for the Sample A2 Title (Ultima V) build.
 *
 *   node scripts/test-a2.mjs [options]
 *     --chrome FILE    Chrome/Edge executable
 *     --html FILE      built HTML (default: web/a2.html)
 *     --gif FILE       built GIF+HTML+ZIP polyglot (default: web/a2.gif)
 *     --no-screenshot  do not write web/build/test-a2.png
 *
 * Requires `node scripts/build-web.mjs --profile a2` first (an enhanced IIe,
 * Mockingboard slots 4+5, no VERA sample using Ultima V.hdv).  Opens the HTML
 * over file://, waits for automatic boot, then checks the manifest, hidden
 * MEDIA panel, hidden VERA monitor, dual Mockingboard, Disk II auto-off,
 * running label and frame progress.  Also sanity-checks the GIF polyglot.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(root, "web");
const need = (ok, msg) => { if (!ok) throw new Error(msg); };

function parseArgs(argv) {
	const o = {
		chrome: process.env.CHROME || "",
		html: path.join(webDir, "a2.html"),
		gif: path.join(webDir, "a2.gif"),
		screenshot: true
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--chrome") o.chrome = argv[++i];
		else if (a === "--html") o.html = path.resolve(argv[++i]);
		else if (a === "--gif") o.gif = path.resolve(argv[++i]);
		else if (a === "--no-screenshot") o.screenshot = false;
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/test-a2.mjs [--chrome FILE] [--html FILE] [--gif FILE] [--no-screenshot]");
			process.exit(0);
		} else { console.error("test-a2: unknown argument " + a); process.exit(2); }
	}
	return o;
}

function findChrome(explicit) {
	if (explicit && fs.existsSync(explicit)) return explicit;
	const local = process.env.LOCALAPPDATA;
	const pf = process.env.ProgramFiles;
	const pf86 = process.env["ProgramFiles(x86)"];
	const cands = [
		local && path.join(local, "Google", "Chrome", "Application", "chrome.exe"),
		pf && path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
		pf86 && path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
		pf && path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
		pf86 && path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
		"/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
		"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
	];
	for (const c of cands.filter(Boolean)) if (fs.existsSync(c)) return c;
	throw new Error("no Chrome/Edge found; pass --chrome FILE or set CHROME");
}

async function getPage(port, prefix) {
	for (let i = 0; i < 150; i++) {
		try {
			const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
			const page = list.find((x) => x.type === "page" && x.url && x.url.startsWith(prefix));
			if (page) return page;
		} catch (e) { /* wait for Chrome */ }
		await sleep(100);
	}
	throw new Error("no page");
}

async function openPage(chrome, url) {
	const port = 9700 + Math.floor(Math.random() * 300);
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-a2-"));
	const child = spawn(chrome, ["--headless=new", "--disable-gpu", "--no-sandbox", "--hide-scrollbars",
		"--window-size=1700,1000", "--remote-debugging-port=" + port, "--remote-allow-origins=*",
		"--user-data-dir=" + profile, "--autoplay-policy=no-user-gesture-required", url], { stdio: "ignore" });
	let ws;
	try {
		const page = await getPage(port, "file://");
		ws = new WebSocket(page.webSocketDebuggerUrl);
		await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
		let nextId = 1;
		const pending = new Map();
		const logs = [];
		ws.onmessage = (ev) => {
			const m = JSON.parse(ev.data);
			if (m.id && pending.has(m.id)) {
				const { resolve, reject } = pending.get(m.id); pending.delete(m.id);
				if (m.error) reject(new Error(JSON.stringify(m.error))); else resolve(m.result);
			} else if (m.method === "Runtime.consoleAPICalled") {
				logs.push("[" + m.params.type + "] " + m.params.args.map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(" "));
			} else if (m.method === "Runtime.exceptionThrown") {
				logs.push("[exception] " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
			}
		};
		const send = (method, params = {}) => {
			const id = nextId++;
			return new Promise((resolve, reject) => { pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); });
		};
		const evalJs = async (expression) => {
			const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
			if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
			return r.result.value;
		};
		await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
		return { send, evalJs, logs, close: async () => {
			try { ws.close(); } catch (e) { /* closed */ }
			child.kill();
			await sleep(300);
			try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ }
		} };
	} catch (e) {
		try { if (ws) ws.close(); } catch (err) { /* closed */ }
		child.kill();
		await sleep(300);
		try { fs.rmSync(profile, { recursive: true, force: true }); } catch (err) { /* locked on Windows */ }
		throw e;
	}
}

async function main() {
	const o = parseArgs(process.argv.slice(2));
	o.chrome = findChrome(o.chrome);
	if (!fs.existsSync(o.html))
		throw new Error("a2 HTML not found: " + o.html + " (run: node scripts/build-web.mjs --profile a2)");
	need(fs.statSync(o.html).size > 0, "a2 HTML is empty");

	if (fs.existsSync(o.gif)) {
		const gif = fs.readFileSync(o.gif);
		need(/^GIF8[79]a/.test(gif.toString("ascii", 0, 6)), "a2 polyglot does not start with GIF magic");
		need(gif.includes(Buffer.from('<meta charset="utf-8">', "ascii")), "a2 polyglot missing UTF-8 charset comment");
		const tail = gif.subarray(gif.length - 22);
		need(tail.readUInt32LE(0) === 0x06054B50, "a2 polyglot missing ZIP EOCD tail");
		need(gif.includes(Buffer.from("window.A2WEB_PACKAGE_MANIFEST")), "a2 polyglot missing packaged runtime HTML");
		console.log(`[a2-polyglot] ${path.relative(root, o.gif)} ${gif.length} B GIF+HTML+ZIP · PASS`);
	} else {
		console.log("[a2-polyglot] web/a2.gif not built (use --no-gif); skipping polyglot check");
	}

	const conn = await openPage(o.chrome, pathToFileURL(o.html).href);
	try {
		let booted = false;
		for (let i = 0; i < 180; i++) {
			const st = JSON.parse(await conn.evalJs(`JSON.stringify({
				ready: typeof moduleReady !== "undefined" && moduleReady,
				booted: typeof booted !== "undefined" && booted,
				err: !document.getElementById("errorOverlay").classList.contains("hidden"),
				errText: document.getElementById("errorBody").textContent })`));
			if (st.err) throw new Error("a2 page error overlay: " + st.errText + "\n" + conn.logs.join("\n"));
			if (st.ready && st.booted) { booted = true; break; }
			await sleep(250);
		}
		if (!booted) throw new Error("a2 page did not auto-boot\n" + conn.logs.join("\n"));
		const f0 = await conn.evalJs(`module._a2web_frame_count()`);
		await sleep(3000);
		const state = JSON.parse(await conn.evalJs(`JSON.stringify({
			booted: typeof booted !== "undefined" && booted,
			title: document.title,
			manifest: window.A2WEB_PACKAGE_MANIFEST,
			mediaHidden: document.getElementById("mediaPanel").hidden,
			mediaDisplay: getComputedStyle(document.getElementById("mediaPanel")).display,
			veraDisplay: getComputedStyle(document.getElementById("veraPanel")).display,
			runLabel: document.getElementById("runLabel").textContent,
			runKeysRight: document.getElementById("a2Hotkeys").getBoundingClientRect().right <=
				document.documentElement.clientWidth + 1,
			footerClass: document.querySelector("footer.helpbar").className,
			mockingboard: module._a2web_mockingboard_count(),
			mbSlots: [0,1].map((i) => module._a2web_mockingboard_slot(i)),
			diskii: module._a2web_diskii_enabled(),
			veraSlot: module._a2web_vera_slot(),
			frame: module._a2web_frame_count(),
			pc: module._a2web_cpu_pc(),
			appleNonBlack: (() => {
				const p = module._a2web_apple_buffer(); let n = 0;
				for (let i = 0; i < 560 * 384; i++) {
					if (module.HEAPU8[p + i * 4] || module.HEAPU8[p + i * 4 + 1] || module.HEAPU8[p + i * 4 + 2]) n++;
				}
				return n;
			})(),
			errHidden: document.getElementById("errorOverlay").classList.contains("hidden")
		})`));
		const m = state.manifest;
		need(state.booted && state.errHidden, "a2 page failed to boot cleanly");
		need(state.title === "Ultima V - A2OS v1.0", "a2 title/version wrong: " + state.title);
		need(m?.schema === "a2os.package/v1" && m.package?.name === "Ultima V" &&
			m.hardware?.preset === "a2" && m.hardware?.model === "iiee" &&
			m.vera === null && m.slots?.slot2 === "none" &&
			JSON.stringify(m.cards?.mockingboard?.slots) === JSON.stringify([4, 5]) &&
			m.cards?.appleMouse === null &&
			m.cards?.hardDiskController?.drive1?.name === "Ultima V.hdv",
			"a2 manifest wrong: " + JSON.stringify(m && { package: m.package, hardware: m.hardware, slots: m.slots, vera: m.vera, cards: m.cards }));
		need(state.mediaHidden === true && state.mediaDisplay === "none", "a2 MEDIA panel is not hidden");
		need(state.veraDisplay === "none", "a2 VERA monitor is visible");
		need(state.runLabel === "Running Ultima V" && /package-footer/.test(state.footerClass) && state.runKeysRight,
			"a2 footer wrong: " + JSON.stringify([state.runLabel, state.footerClass, state.runKeysRight]));
		need(state.mockingboard === 2 && JSON.stringify(state.mbSlots) === JSON.stringify([4, 5]),
			"a2 Mockingboard cards wrong: " + JSON.stringify([state.mockingboard, state.mbSlots]));
		need(state.diskii === 0, "a2 empty Disk II card should auto-disable: " + state.diskii);
		need(state.veraSlot === 0, "a2 VERA slot should be 0: " + state.veraSlot);
		need(state.frame > f0 && state.appleNonBlack > 0, "a2 frames/Apple screen did not progress: " +
			JSON.stringify([f0, state.frame, state.appleNonBlack]));
		need(state.pc > 0, "a2 CPU did not run: pc=" + state.pc);
		const info = JSON.parse(await conn.evalJs(`(() => {
			const modal = document.getElementById("infoModal");
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true }));
			const hs = Array.from(modal.querySelectorAll(".info-section h3"));
			const out = { opened: !modal.hidden, title: modal.querySelector("h2")?.textContent || "",
				lastSection: hs.length ? hs[hs.length - 1].textContent : "",
				body: document.getElementById("infoModalBody").textContent };
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
			out.closed = modal.hidden;
			return JSON.stringify(out);
		})()`));
		need(info.opened === true && info.closed === true && info.title === "About A2OS" &&
			/Ultima V/.test(info.body) && /Sample A2 Title/.test(info.body) &&
			/Built from/.test(info.body) && /Hardware configuration/.test(info.body) &&
			/Mockingboard slots 4\+5/.test(info.body) && /VERA: none/.test(info.body) &&
			/Ultima V\.hdv/.test(info.body) && info.lastSection === "Credits" &&
			/anomixer/.test(info.body) && !/Chen/.test(info.body) && /Chris Torrence/.test(info.body) &&
			/AppleWin/.test(info.body) && /Origin Systems/.test(info.body),
			"a2 Info modal content mismatch: " + JSON.stringify(info && { title: info.title, lastSection: info.lastSection, body: info.body.slice(-1600) }));
		if (o.screenshot) {
			const shot = await conn.send("Page.captureScreenshot", { format: "png" });
			fs.mkdirSync(path.join(webDir, "build"), { recursive: true });
			fs.writeFileSync(path.join(webDir, "build", "test-a2.png"), Buffer.from(shot.data, "base64"));
		}
		const badLogs = conn.logs.filter((l) => l.startsWith("[exception]") ||
			/^\[error\]/.test(l));
		if (badLogs.length) throw new Error("a2 console errors:\n" + badLogs.join("\n"));
		console.log(`[a2-html] ${path.relative(root, o.html)} auto-boot · preset=a2 · Mockingboard slots=${state.mbSlots.join("+")} · ` +
			`DiskII=${state.diskii} · VERA hidden · frames ${f0}->${state.frame} · pc=$${state.pc.toString(16)}`);
		console.log("[a2-ultimav-html] PASS");
	} finally {
		await conn.close();
	}
	console.log("ALL PASS");
}

try { await main(); } catch (e) {
	console.error("test-a2: " + (e && e.stack || e));
	process.exit(1);
}
