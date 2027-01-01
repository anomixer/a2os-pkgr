#!/usr/bin/env node
/* test-web.mjs -- automatic headless-Chrome smoke test for the A2OS builds.
 *
 *   node scripts/test-web.mjs [options]
 *     --chrome FILE    Chrome/Chromium/Edge executable
 *     --html FILE      plain HTML build (default: web/a2os.html)
 *     --gif FILE       GIF+HTML polyglot (default: web/a2os.gif)
 *     --no-gif         test only the HTML build
 *     --no-screenshot  do not write web/build/test-*.png
 *
 * For the GIF target it copies the polyglot to a temporary .html (as a user
 * would rename/copy it), opens it in headless Chrome via file://, waits for
 * BEVERAGE's launcher, then checks: booted without an error overlay, #app at
 * the top-left of <body> with no horizontal overflow (the GIF prefix cleanup
 * worked), audio running, VERA frame rate ~59.5, and the Apple II framebuffer
 * FNV-1a hash equal to the native a2emu reference (3524195845).  Needs Node's
 * built-in WebSocket (Node 22+).  Exit 0 if every target passes.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const APPLE_REFERENCE_HASH = 3524195845;

function parseArgs(argv) {
	const o = {
		chrome: process.env.CHROME || "",
		html: path.resolve(root, "web", "a2os.html"),
		gif: path.resolve(root, "web", "a2os.gif"),
		noGif: false,
		noScreenshot: false
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--chrome") o.chrome = argv[++i] || "";
		else if (a === "--html") o.html = path.resolve(argv[++i] || "");
		else if (a === "--gif") o.gif = path.resolve(argv[++i] || "");
		else if (a === "--no-gif") o.noGif = true;
		else if (a === "--no-screenshot") o.noScreenshot = true;
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/test-web.mjs [--chrome FILE] [--html FILE] [--gif FILE] [--no-gif] [--no-screenshot]");
			process.exit(0);
		} else { console.error("test-web: unknown argument " + a); process.exit(2); }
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

async function getPage(port, targetUrl) {
	for (let i = 0; i < 150; i++) {
		try {
			const list = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
			const page = list.find((x) => x.type === "page" && x.url && x.url.startsWith("file:")) ||
				list.find((x) => x.type === "page");
			if (page) return page;
		} catch (e) { /* not up yet */ }
		await sleep(100);
	}
	throw new Error("Chrome did not expose a page for " + targetUrl);
}

async function testTarget(o, target) {
	const chrome = o.chrome;
	const port = 9400 + Math.floor(Math.random() * 300);
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-profile-"));
	const work = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-file-"));
	let urlPath = target.file;
	if (target.glyph === "gif") {
		/* exactly what a user does: copy the .gif to a .html name */
		urlPath = path.join(work, "polyglot.html");
		fs.copyFileSync(target.file, urlPath);
	}
	const url = pathToFileURL(urlPath).href;
	fs.writeFileSync(path.join(work, "README.txt"), "temporary test dir");
	const child = spawn(chrome, [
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

		let booted = false;
		for (let i = 0; i < 60; i++) {
			const st = JSON.parse(await evalJs(`JSON.stringify({
				booted: typeof booted !== 'undefined' && booted,
				errorClass: document.getElementById('errorOverlay')?.className || '',
				errorText: document.getElementById('errorBody')?.textContent || ''
			})`));
			if (st.booted) { booted = true; break; }
			if (st.errorClass === "" || !st.errorClass.includes("hidden"))
				throw new Error("page showed an error overlay: " + st.errorText);
			await sleep(500);
		}
		if (!booted) throw new Error("emulator did not start within 30 s");

		/* wait for the VERA frame counter to pass the boot (launcher ready) */
		let frames = 0;
		for (let i = 0; i < 50; i++) {
			const txt = await evalJs(`document.getElementById('statusText')?.textContent || ''`);
			const m = txt.match(/frame\s+(\d+)/);
			if (m) frames = Number(m[1]);
			if (frames >= 500) break;
			await sleep(500);
		}
		await sleep(1000);

		const state = JSON.parse(await evalJs(`JSON.stringify({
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
			appleRect: (() => {
				const r = appleCanvas.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)];
			})(),
			veraRect: (() => {
				const r = veraCanvas.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)];
			})(),
			appleActive: document.querySelector('[data-apple-zoom].active')?.dataset.appleZoom,
			veraActive: document.querySelector('[data-vera-size].active')?.dataset.veraSize,
			speedLabel: btnWarp.textContent,
			speedNow: speedMHz,
			theme: document.documentElement.dataset.theme || '',
			themeLabel: document.getElementById('btnTheme').textContent,
			themePressed: document.getElementById('btnTheme').getAttribute('aria-pressed'),
			controlsOrder: Array.from(document.querySelectorAll('.controls button')).map((b) => b.id).join(','),
			ghHref: document.querySelector('a.gh-link')?.href || '',
			ghTarget: document.querySelector('a.gh-link')?.target || '',
			ghRel: document.querySelector('a.gh-link')?.rel || '',
			ghSvg: !!document.querySelector('a.gh-link svg'),
			ghAfterSub: !!document.querySelector('.brand .sub + a.gh-link'),
			brandSub: document.querySelector('.brand .sub')?.textContent || '',
			appleTag: document.querySelector('#applePanel .tag')?.textContent.replace(/\s+/g, ' ').trim() || ''
		})`));
		const fails = [];
		const need = (ok, msg) => { if (!ok) fails.push(msg); };
		need(state.status && /VERA\s+\d/.test(state.status), "status does not show a running VERA frame rate: " + state.status);
		need(state.loading.includes("hidden"), "loading overlay did not close: " + state.loading);
		need(state.error.includes("hidden"), "error overlay is visible: " + state.error);
		need(state.appParent === "BODY" && state.appDisplay === "flex", "cleanup did not put #app on <body>: " + JSON.stringify([state.appParent, state.appDisplay]));
		need(/v1\.0/.test(state.brandSub) && /Apple \/\/e \+ A2VERA/.test(state.brandSub) &&
			!/Apple II \/\/e/.test(state.brandSub),
			"web UI version subtitle is wrong (must be Apple //e + A2VERA): " + state.brandSub);
		need(state.appleTag === "APPLE //E (ENHANCED)",
			"Apple monitor tag is not APPLE //E (ENHANCED): " + state.appleTag);
		need(Math.abs(state.appRect[0]) <= 1 && Math.abs(state.appRect[1]) <= 1, "#app is not at the top-left: " + JSON.stringify(state.appRect));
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
		need(state.controlsOrder === "btnInfo,btnSave,btnLoad,btnMute,btnWarp,btnPause,btnReset,btnReboot,btnTheme",
			"toolbar order is wrong (Info left of Save; Save/Load left of Sound; Theme follows Reboot): " + state.controlsOrder);
		const info = JSON.parse(await evalJs(`(() => {
			const modal = document.getElementById("infoModal");
			const out = { initiallyHidden: modal.hidden };
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "F1", key: "F1", bubbles: true, cancelable: true }));
			out.openedByF1 = !modal.hidden;
			out.title = modal.querySelector("h2")?.textContent || "";
			out.body = document.getElementById("infoModalBody").textContent;
			const hs = Array.from(modal.querySelectorAll(".info-section h3"));
			out.lastSection = hs.length ? hs[hs.length - 1].textContent : "";
			window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
			out.closedByEsc = modal.hidden;
			document.getElementById("btnInfo").click();
			out.reopenedByButton = !modal.hidden;
			document.getElementById("infoModalClose").click();
			out.closedByButton = modal.hidden;
			return JSON.stringify(out);
		})()`));
		need(info.initiallyHidden === true && info.openedByF1 === true && info.closedByEsc === true &&
			info.reopenedByButton === true && info.closedByButton === true &&
			info.title === "About A2OS" &&
			/A2OS/.test(info.body) && /build profile a2vera/.test(info.body) &&
			/Built from/.test(info.body) && /Hardware configuration/.test(info.body) &&
			/Apple \/\/e \(Enhanced\)/.test(info.body) && /Slot 2/.test(info.body) &&
			/A2VERA/.test(info.body) && /BEVERAGE\.hdv/.test(info.body) &&
			info.lastSection === "Credits" && /anomixer/.test(info.body) && !/Chen/.test(info.body) &&
			/Chris Torrence/.test(info.body) && /AppleWin/.test(info.body) &&
			/Arthur Ferreira/.test(info.body) && /Aaron Giles/.test(info.body) &&
			/Origin Systems/.test(info.body) && /Apple Computer, Inc\./.test(info.body),
			"Info modal/F1 content mismatch: " + JSON.stringify([info && { title: info.title, lastSection: info.lastSection, body: info.body.slice(-1600) }]));
		need(state.ghHref === "https://github.com/anomixer/a2os-pkgr" &&
			state.ghTarget === "_blank" && /noopener/.test(state.ghRel) &&
			state.ghSvg && state.ghAfterSub,
			"GitHub logo link is wrong or not right of the subtitle: " +
			JSON.stringify([state.ghHref, state.ghTarget, state.ghRel, state.ghSvg, state.ghAfterSub]));
		need(state.theme === "dark" && state.themeLabel.includes("Dark") && state.themePressed === "false",
			"default theme is not dark: " + JSON.stringify([state.theme, state.themeLabel, state.themePressed]));
		need(frames >= 500, "VERA frame counter did not reach 500 (launcher not ready?): " + frames);

		/* exercise every size button; each click must produce the exact CSS size */
		const sizes = JSON.parse(await evalJs(`(() => {
			const out = {};
			const sizeRect = (c) => {
				const r = c.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)];
			};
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
		const cap = JSON.parse(await evalJs(`(() => {
			document.querySelector('[data-apple-zoom="1"]').click();
			document.querySelector('[data-vera-size="320"]').click();
			const rect = (el) => {
				const r = el.getBoundingClientRect();
				return [Math.round(r.width), Math.round(r.height)];
			};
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
		const lock = JSON.parse(await evalJs(`(() => {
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

		/* Save/Load toolbar + F2 snapshot save (localStorage mirror + .sav name) */
		const saveState = JSON.parse(await evalJs(`(() => {
			window.dispatchEvent(new KeyboardEvent('keydown', { code: 'F2', bubbles: true, cancelable: true }));
			const st = window.A2WebState;
			if (!st || !st.lastSaved) return JSON.stringify({ ok: false });
			let ls = false;
			try { ls = !!localStorage.getItem('a2os-save:' + st.saveName()); } catch (e) {}
			const raw = atob(st.lastSavedBase64 || '');
			return JSON.stringify({ ok: true, name: st.lastSaved.name, size: st.lastSaved.size,
				magic: raw.slice(0, 4), veraTail: raw.slice(66370, 66378), ls, action: st.lastAction });
		})()`));
		need(saveState.ok && saveState.name === "A2OS_BEVERAGE.sav" &&
			saveState.size === 204256 && saveState.magic === "R6S1" &&
			saveState.veraTail === "VERASNP1" &&
			saveState.ls === true && saveState.action === "save",
			"F2 Save state/localStorage/magic wrong: " + JSON.stringify(saveState));

		/* Load that .sav back through the hidden file picker and make sure the
		   machine keeps running afterwards (no fatal exception / dead loop).
		   Wait a few seconds first so VERA/launcher state has moved past the
		   snapshot -- this is what happens in real use. */
		await sleep(3000);
		const savBytesB64 = await evalJs(`window.A2WebState.lastSavedBase64 || ''`);
		const savPath = path.join(work, "load-test.sav");
		fs.writeFileSync(savPath, Buffer.from(savBytesB64, "base64"));
		await send("DOM.enable");
		const docNode = await send("DOM.getDocument");
		const savNode = await send("DOM.querySelector", { nodeId: docNode.root.nodeId, selector: "#savInput" });
		await send("DOM.setFileInputFiles", { files: [savPath], nodeId: savNode.nodeId });
		let loadState = null;
		for (let i = 0; i < 30; i++) {
			loadState = JSON.parse(await evalJs(`JSON.stringify({
				loaded: window.A2WebState?.lastLoaded?.name || document.getElementById('statusText').textContent,
				action: window.A2WebState?.lastAction || '',
				status: document.getElementById('statusText').textContent,
				error: document.getElementById('errorOverlay').className,
				frame: module && module._a2web_frame_count ? module._a2web_frame_count() : -1,
				hash: (() => {
					const d = appleCtx.getImageData(0, 0, 560, 384).data;
					let h = 2166136261 >>> 0;
					for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
					return h;
				})()
			})`));
			if (loadState.loaded === "load-test.sav") break;
			await sleep(200);
		}
		need(loadState && loadState.loaded === "load-test.sav" && loadState.error.includes("hidden"),
			"Load did not complete cleanly: " + JSON.stringify(loadState));
		const loadFrame0 = loadState ? loadState.frame : 0;
		await sleep(2000);
		const loadAfter = JSON.parse(await evalJs(`JSON.stringify({
			status: document.getElementById('statusText').textContent,
			error: document.getElementById('errorOverlay').className,
			frame: module && module._a2web_frame_count ? module._a2web_frame_count() : -1,
			hash: (() => {
				const d = appleCtx.getImageData(0, 0, 560, 384).data;
				let h = 2166136261 >>> 0;
				for (let i = 0; i < d.length; i++) h = Math.imul(h ^ d[i], 16777619) >>> 0;
				return h;
			})()
		})`));
		need(loadAfter.error.includes("hidden") && loadAfter.frame > loadFrame0,
			"emulator crashed or stopped after Load: " + JSON.stringify([loadState, loadAfter]));
		need(loadAfter.hash === APPLE_REFERENCE_HASH,
			"Apple pixels after Load differ from snapshot/launcher reference: " + loadAfter.hash);
		console.log("  save/load: " + saveState.name + " reloaded, frames " + loadFrame0 + " -> " + loadAfter.frame);

		/* Theme button: dark -> light changes data-theme, color-scheme and CSS vars,
		   then the second click restores dark before the screenshot. */
		const theme = JSON.parse(await evalJs(`(() => {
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
			"theme did not start dark: " + JSON.stringify(theme.before));
		need(theme.light.theme === "light" && theme.light.scheme === "light" &&
			theme.light.label.includes("Light") && theme.light.pressed === "true",
			"Theme button did not switch to light: " + JSON.stringify(theme.light));
		need(theme.light.text !== theme.before.text, "light theme did not change the CSS text color");
		need(theme.dark.theme === "dark" && theme.dark.scheme === "dark" &&
			theme.dark.label.includes("Dark") && theme.dark.pressed === "false",
			"Theme button did not switch back to dark: " + JSON.stringify(theme.dark));

		console.log("[" + target.glyph + "] " + path.relative(root, target.file));
		console.log("  status: " + state.status + " | audio: " + state.audioState +
			" started=" + state.audioStarted + " underruns=" + state.underruns);
		console.log("  #app: " + JSON.stringify(state.appRect) + " parent=" + state.appParent +
			" scroll=" + JSON.stringify(state.scroll) + " appleHash=" + state.appleHash +
			" apple=" + JSON.stringify(state.appleRect) + " vera=" + JSON.stringify(state.veraRect) +
			" buttons=" + JSON.stringify(sizes) + " cap=" + JSON.stringify(cap) + " lock=" + JSON.stringify(lock) +
			" speed=" + state.speedLabel + "/" + state.speedNow +
			" gh=" + state.ghHref + " theme=" + JSON.stringify(theme));
		if (logs.some((l) => l.startsWith("[exception]"))) {
			console.warn("  note: console had exceptions:\n    " + logs.filter((l) => l.startsWith("[exception]")).join("\n    "));
		}
		if (!o.noScreenshot) {
			try {
				const shot = await send("Page.captureScreenshot", { format: "png" });
				fs.mkdirSync(path.join(root, "web", "build"), { recursive: true });
				const outShot = path.join(root, "web", "build", "test-" + target.glyph + ".png");
				fs.writeFileSync(outShot, Buffer.from(shot.data, "base64"));
				console.log("  screenshot: " + path.relative(root, outShot));
			} catch (e) { console.warn("  screenshot skipped: " + e.message); }
		}

		/* Game-state regression: enter the first BEVERAGE game, Save, let it run,
		   then Load that .sav; CPU/VERA state must resume (no frozen/crashed
		   screen) and the VERA framebuffer must keep advancing. */
		const hashExpr = `(() => {
			const h = (ctx, w, hgt) => { const d = ctx.getImageData(0, 0, w, hgt).data;
				let x = 2166136261 >>> 0;
				for (let i = 0; i < d.length; i++) x = Math.imul(x ^ d[i], 16777619) >>> 0; return x; };
			return { apple: h(appleCtx, 560, 384), vera: h(veraCtx, 640, 480),
				frame: module && module._a2web_frame_count ? module._a2web_frame_count() : -1 };
		})()`;
		await evalJs(`window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', bubbles: true, cancelable: true }));
			window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Enter', key: 'Enter', bubbles: true, cancelable: true })); true`);
		await sleep(7000);
		const gameAtSave = JSON.parse(await evalJs(`JSON.stringify(${hashExpr})`));
		need(gameAtSave.apple !== APPLE_REFERENCE_HASH,
			"Enter did not launch a BEVERAGE game for the snapshot regression: " + JSON.stringify(gameAtSave));
		const gameSave = JSON.parse(await evalJs(`JSON.stringify(window.A2WebState.save())`));
		need(gameSave.name === "A2OS_BEVERAGE.sav" && gameSave.size === 204256,
			"game Save result wrong: " + JSON.stringify(gameSave));
		await sleep(3000);
		const gameLater = JSON.parse(await evalJs(`JSON.stringify(${hashExpr})`));
		need(gameLater.vera !== gameAtSave.vera,
			"game screen did not advance between Save and Load: " + JSON.stringify([gameAtSave, gameLater]));
		const gameLoad = JSON.parse(await evalJs(`(async () => {
			const b = Uint8Array.from(atob(window.A2WebState.lastSavedBase64), c => c.charCodeAt(0));
			const r = await window.A2WebState.loadFile(new File([b], "game-state.sav", { type: "application/octet-stream" }));
			return JSON.stringify({ ok: !!r, loaded: window.A2WebState.lastLoaded || null,
				error: document.getElementById('errorOverlay').className,
				status: document.getElementById('statusText').textContent });
		})()`));
		need(gameLoad.ok && gameLoad.loaded?.name === "game-state.sav" && gameLoad.error.includes("hidden"),
			"game Load failed: " + JSON.stringify(gameLoad));
		await sleep(1000);
		const gameAfter0 = JSON.parse(await evalJs(`JSON.stringify(${hashExpr})`));
		await sleep(2000);
		const gameAfter1 = JSON.parse(await evalJs(`JSON.stringify({ ...${hashExpr},
			error: document.getElementById('errorOverlay').className })`));
		need(gameAfter1.error.includes("hidden") && gameAfter1.frame > gameAfter0.frame,
			"emulator stopped after game-state Load: " + JSON.stringify([gameAfter0, gameAfter1]));
		need(gameAfter1.apple === gameAtSave.apple,
			"Apple screen did not resume the saved game state: " +
			JSON.stringify([gameAtSave.apple, gameAfter1.apple]));
		need(gameAfter1.frame > gameAfter0.frame + 30,
			"VERA kept running after game-state Load: " + JSON.stringify([gameAfter0, gameAfter1]));
		console.log("  game save/load: apple=" + gameAtSave.apple + " vera " + gameAtSave.vera +
			" -> " + gameAfter0.vera + " -> " + gameAfter1.vera + " frames " + gameAfter0.frame + " -> " + gameAfter1.frame);
		if (fails.length) {
			for (const f of fails) console.error("  FAIL: " + f);
			throw new Error(target.glyph + " smoke test failed (" + fails.length + " checks)");
		}
		console.log("  PASS");
	} finally {
		try { if (ws) ws.close(); } catch (e) {}
		child.kill();
		await sleep(300);
		fs.rmSync(work, { recursive: true, force: true });
		try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { /* locked on Windows */ }
	}
}

async function main() {
	const o = parseArgs(process.argv.slice(2));
	o.chrome = findChrome(o.chrome);
	if (!fs.existsSync(o.html)) throw new Error("HTML build not found: " + o.html + " (run: node scripts/build-web.mjs)");
	const targets = [{ glyph: "html", file: o.html }];
	if (!o.noGif) {
		if (!fs.existsSync(o.gif)) throw new Error("GIF polyglot not found: " + o.gif + " (run: node scripts/build-web.mjs)");
		targets.push({ glyph: "gif", file: o.gif });
	}
	console.log("Chrome: " + o.chrome);
	for (const t of targets) await testTarget(o, t);
	console.log("ALL PASS");
}

try { await main(); } catch (e) { console.error("test-web: " + (e && e.stack || e)); process.exit(1); }
