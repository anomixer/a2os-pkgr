"use strict";
/* GIF+HTML polyglot support: when this page is appended after a GIF, the GIF
 * bytes are parsed as anonymous text and can leave bogus elements around the
 * real markup (so #app may sit inside an unknown element).  Before anything
 * else, lift #app, the overlays and stylesheets to their proper places and
 * drop the binary-prefix garbage.  In the plain HTML build this is a no-op. */
(function cleanPolyglotPrefix() {
	const app = document.getElementById("app");
	if (!app) return;
	const overlays = [document.getElementById("loadingOverlay"), document.getElementById("errorOverlay")].filter(Boolean);
	const head = document.head || document.documentElement;
	/* the stylesheet and the base64 data tags must survive the ancestor purge */
	for (const st of Array.from(document.querySelectorAll("style")))
		if (st.parentNode !== head) head.appendChild(st);
	for (const id of ["fs-data", "hdv-data"]) {
		const el = document.getElementById(id);
		if (el && el.parentNode !== head) head.appendChild(el);
	}
	document.body.appendChild(app);
	for (const o of overlays) document.body.appendChild(o);
	for (const n of Array.from(document.body.childNodes)) {
		if (n === app || overlays.includes(n) || n.nodeName === "SCRIPT") continue;
		n.remove();
	}
	document.title = "A2OS - BEVERAGE WebAssembly v1.0";
})();

/* a2web-ui.js -- page glue for the single-file A2OS build.
 *
 * The Emscripten module (a2web.c + the emulator core) runs the machine and
 * exposes three buffers: the Apple II frame (560x384 RGBA), the VERA frame
 * (640x480 RGBA) and the audio stream (48,828.125 Hz stereo int16).  This file
 * decompresses the embedded BEVERAGE.hdv, writes it into the module's MEMFS,
 * shows the two screen canvases side by side (like Apple2TS's Apple II + VERA
 * monitors), feeds keyboard/mouse events and streams the audio into an
 * AudioWorklet that resamples it to the device rate. */

const $ = (id) => document.getElementById(id);
const appleCanvas = $("appleCanvas");
const veraCanvas = $("veraCanvas");
const applePanel = $("applePanel");
const veraPanel = $("veraPanel");
const stage = $("stage");
const loadingOverlay = $("loadingOverlay");
const errorOverlay = $("errorOverlay");
const loadStatus = $("loadStatus");
const statusEl = $("status");
const statusText = $("statusText");
const btnPause = $("btnPause");
const btnWarp = $("btnWarp");
const btnReset = $("btnReset");
const btnReboot = $("btnReboot");
const btnSave = $("btnSave");
const btnLoad = $("btnLoad");
const btnMute = $("btnMute");
const savInput = $("savInput");
const btnTheme = $("btnTheme");
const btnVeraFull2 = $("btnVeraFull2");
const appleSizeBtns = Array.from(document.querySelectorAll("[data-apple-zoom]"));
const veraSizeBtns = Array.from(document.querySelectorAll("[data-vera-size]"));
const appleMeta = $("appleMeta");
const veraMeta = $("veraMeta");

const APPLE_W = 560, APPLE_H = 384;
const VERA_W = 640, VERA_H = 480;
const APPLE_LOGICAL_W = 280, APPLE_LOGICAL_H = 192;

/* [bufferW, bufferH, logicalW, logicalH]; VidHD SHR switches to 640x400. */
function appleSurfaceSize() {
	if (module && module._a2web_shr_active && module._a2web_shr_active())
		return [640, 400, 320, 200];
	return [APPLE_W, APPLE_H, APPLE_LOGICAL_W, APPLE_LOGICAL_H];
}
let appleHeap = null, appleBufPtr = 0;

let module = null;
let appleCtx = null, veraCtx = null;
let appleImage = null, veraImage = null;
let audioBufferPtr = 0;
let booted = false;

let userPaused = false, muted = false;
const SPEED_MHZ = [1, 2, 4];
let speedMHz = 1;
let userGestureOccurred = false;
let appleZoom = 2.5, veraPixels = 640;
let lastSavedState = null, lastLoadedState = null;

/* ------------------------------------------------------------------ errors */
async function nextPaint() {
	await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function showError(title, detail) {
	loadingOverlay.classList.add("hidden");
	errorOverlay.classList.remove("hidden");
	const t = errorOverlay.querySelector(".error-title");
	if (t) t.textContent = title || "無法啟動 A2OS";
	const b = $("errorBody");
	if (b) b.textContent = (detail && detail.stack) ? (detail.message || String(detail)) + "\n\n" + detail.stack : String(detail || "");
}

function setLoad(text) {
	if (loadStatus) loadStatus.textContent = text;
}

/* ------------------------------------------------------------------ HDV I/O */
function decodeBase64ToBytes(b64) {
	if (typeof Uint8Array.fromBase64 === "function") {
		try { return Uint8Array.fromBase64(b64); } catch (e) { /* fall through */ }
	}
	const bin = atob(b64);
	const len = bin.length;
	const out = new Uint8Array(len);
	for (let i = 0; i < len; i += 0x8000) {
		const end = Math.min(len, i + 0x8000);
		for (let j = i; j < end; j++) out[j] = bin.charCodeAt(j);
	}
	return out;
}
function bytesToBase64(u8) {
	let s = "";
	for (let i = 0; i < u8.length; i += 0x8000)
		s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 0x8000)));
	return btoa(s);
}
async function readFileBytes(file) {
	if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
	return await new Promise((resolve, reject) => {
		const fr = new FileReader();
		fr.onload = () => resolve(new Uint8Array(fr.result));
		fr.onerror = () => reject(fr.error || new Error("cannot read " + file.name));
		fr.readAsArrayBuffer(file);
	});
}

async function gunzip(u8) {
	if (typeof DecompressionStream === "undefined")
		throw new Error("這個瀏覽器沒有 DecompressionStream，無法解壓內嵌的 BEVERAGE.hdv.gz");
	const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

function fsWriteFile(Mod, path, data) {
	const FS = Mod.FS;
	if (!FS) throw new Error("Emscripten FS 沒有匯出");
	const slash = path.lastIndexOf("/");
	const parent = slash <= 0 ? "/" : path.slice(0, slash);
	const name = path.slice(slash + 1);
	try { FS.unlink(path); } catch (e) { /* not there */ }
	if (typeof FS.createDataFile === "function")
		FS.createDataFile(parent, name, data, true, true, true);
	else if (typeof FS.writeFile === "function")
		FS.writeFile(path, data);
	else
		throw new Error("找不到 FS.createDataFile / FS.writeFile");
}

/* ROMs and fonts are small enough to inline in the page as base64 JSON instead
 * of Emscripten's --preload-file (whose .data file would be fetched over HTTP
 * and fails from a file:// page). */
function installBundledFiles(Mod) {
	const raw = $("fs-data").textContent.trim();
	const bundle = JSON.parse(raw);
	const FS = Mod.FS;
	if (!FS) throw new Error("Emscripten FS 沒有匯出");
	for (const dir of ["/rom", "/assets"]) {
		try { FS.mkdir(dir); } catch (e) { /* maybe exists */ }
	}
	for (const [p, b64] of Object.entries(bundle))
		fsWriteFile(Mod, p, decodeBase64ToBytes(b64));
}

function localClockString() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, "0");
	/* The No-Slot Clock in a2core parses this with timegm (as UTC); writing the
	   host's local wall-clock values makes the emulated clock show local time. */
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

/* -------------------------------------------------------------------- audio */
/* A small source-rate ring in plain JS, filled by a2web_audio_take() once per
 * frame and drained by a ScriptProcessorNode callback at the device rate.
 * ScriptProcessor (not AudioWorklet) is used on purpose: a blob: worklet
 * module cannot be loaded from a file:// page (opaque origin), and the goal
 * of this build is a double-clickable single HTML file.  The ring resamples
 * 48,828.125 Hz linearly to the AudioContext rate and only starts playing
 * after ~4,096 source frames (about 84 ms) are queued. */
const RING_CAP = 131072;
const audioRingL = new Float32Array(RING_CAP);
const audioRingR = new Float32Array(RING_CAP);
const audioRing = { head: 0, count: 0, frac: 0, gate: 4096, started: false, lastL: 0, lastR: 0, underruns: 0 };

function ringReset() {
	audioRing.head = 0;
	audioRing.count = 0;
	audioRing.frac = 0;
	audioRing.lastL = 0;
	audioRing.lastR = 0;
	audioRing.gate = 4096;
	audioRing.started = false;
}

function ringPush(i16) {
	const add = i16.length >> 1;
	for (let i = 0; i < add; i++) {
		if (audioRing.count >= RING_CAP) {
			audioRing.head = (audioRing.head + 1) % RING_CAP;
			audioRing.count--;
		}
		const w = (audioRing.head + audioRing.count) % RING_CAP;
		audioRingL[w] = i16[i * 2] / 32768;
		audioRingR[w] = i16[i * 2 + 1] / 32768;
		audioRing.count++;
	}
}

function ringRender(L, R, n, step) {
	const r = audioRing;
	if (!r.started) {
		if (r.count < r.gate) {
			L.fill(0);
			R.fill(0);
			return;
		}
		r.started = true;      /* latch the gate: it only waits at startup */
	}
	for (let i = 0; i < n; i++) {
		if (r.count >= 1) {
			const a = r.head;
			const b = (a + 1) % RING_CAP;
			const ca = audioRingL[a];
			const cb = r.count >= 2 ? audioRingL[b] : ca;
			const ra = audioRingR[a];
			const rb = r.count >= 2 ? audioRingR[b] : ra;
			const l = ca + (cb - ca) * r.frac;
			const rr = ra + (rb - ra) * r.frac;
			r.lastL = l;
			r.lastR = rr;
			L[i] = l;
			R[i] = rr;
			r.frac += step;
			while (r.frac >= 1) {
				r.frac -= 1;
				if (r.count > 0) {
					r.head = (r.head + 1) % RING_CAP;
					r.count--;
				} else {
					r.frac = 0;
					break;
				}
			}
		} else {
			r.underruns++;
			L[i] = r.lastL;
			R[i] = r.lastR;
		}
	}
}

let audioCtx = null, audioProcessor = null, audioReady = false, audioFailed = false;
let audioGateClosed = false;

function initAudio() {
	if (audioReady || audioFailed) return;
	try {
		const AC = window.AudioContext || window.webkitAudioContext;
		if (!AC) throw new Error("Web Audio 不支援");
		audioCtx = new AC({ latencyHint: "interactive" });
		if (typeof audioCtx.createScriptProcessor !== "function")
			throw new Error("這個瀏覽器沒有 ScriptProcessorNode");
		const n = 2048;
		audioProcessor = audioCtx.createScriptProcessor(n, 0, 2);
		audioProcessor.onaudioprocess = (ev) => {
			const L = ev.outputBuffer.getChannelData(0);
			const R = ev.outputBuffer.numberOfChannels > 1
				? ev.outputBuffer.getChannelData(1) : L;
			const step = 48828.125 / audioCtx.sampleRate;
			ringRender(L, R, L.length, step);
		};
		audioProcessor.connect(audioCtx.destination);
		audioReady = true;
	} catch (e) {
		audioFailed = true;
		console.warn("a2web: audio init failed, audio disabled:", e);
	}
}

function resumeAudio() {
	if (!audioCtx) return;
	if (audioCtx.state === "suspended" && audioCtx.resume) {
		audioCtx.resume().catch(() => {});
	}
}

function audioReset() { ringReset(); }

/* ------------------------------------------------------------ frame drawing */
function setupDisplays(Mod) {
	appleCtx = appleCanvas.getContext("2d");
	veraCtx = veraCanvas.getContext("2d");
	appleCtx.imageSmoothingEnabled = false;
	veraCtx.imageSmoothingEnabled = false;

	const aPtr = Mod._a2web_apple_buffer();
	const vPtr = Mod._a2web_vera_buffer();
	audioBufferPtr = Mod._a2web_audio_buffer();
	const heap = Mod.HEAPU8.buffer;
	/* The module is built without memory growth, so these views stay valid. */
	appleHeap = heap; appleBufPtr = aPtr;
	const [aw, ah] = appleSurfaceSize();
	appleCanvas.width = aw; appleCanvas.height = ah;
	appleImage = new ImageData(new Uint8ClampedArray(heap, aPtr, aw * ah * 4), aw, ah);
	veraImage = new ImageData(new Uint8ClampedArray(heap, vPtr, VERA_W * VERA_H * 4), VERA_W, VERA_H);
	appleCtx.putImageData(appleImage, 0, 0);
	veraCtx.putImageData(veraImage, 0, 0);
}

let lastStatusTime = 0, lastStatusFrames = 0;

function onFrame(appleDirty, veraframes) {
	if (!module || !appleCtx || !veraCtx) return;

	const [aw, ah, alw, alh] = appleSurfaceSize();
	if (!appleImage || appleCanvas.width !== aw || appleCanvas.height !== ah) {
		/* VidHD SHR entered or left: rebuild the ImageData view and canvas size. */
		appleCanvas.width = aw; appleCanvas.height = ah;
		appleImage = new ImageData(new Uint8ClampedArray(appleHeap, appleBufPtr, aw * ah * 4), aw, ah);
		appleCtx.imageSmoothingEnabled = false;
		appleCanvas.style.width = Math.round(alw * appleZoom) + "px";
		if (appleMeta)
			appleMeta.textContent = aw === 640 ? `VidHD SHR · ${aw}×${ah} · ${appleZoom}×`
				: `Reinette · ${alw}×${alh} · ${appleZoom}×`;
		updateMonitorWidths();
		appleDirty = true;
	}
	if (appleDirty) appleCtx.putImageData(appleImage, 0, 0);
	/* VERA's framebuffer is updated scanline by scanline; draw what it has */
	veraCtx.putImageData(veraImage, 0, 0);

	if (!booted) {
		booted = true;
		requestAnimationFrame(() => loadingOverlay.classList.add("hidden"));
	}

	const audioPlay = audioReady && audioCtx && audioCtx.state === "running" &&
		!muted && !userPaused && !document.hidden && speedMHz === 1;
	if (audioPlay) {
		audioGateClosed = false;
		const n = module._a2web_audio_take(4096);
		if (n > 0) ringPush(new Int16Array(module.HEAPU8.buffer, audioBufferPtr, n * 2));
	} else {
		module._a2web_audio_drain();
		if (!audioGateClosed) {
			audioGateClosed = true;
			audioReset();
		}
	}

	/* status: emulated VERA frames/s and display speed, refreshed twice a second */
	const now = performance.now();
	if (now - lastStatusTime > 500) {
		const dt = (now - lastStatusTime) / 1000;
		const fps = lastStatusTime ? (veraframes - lastStatusFrames) / dt : 0;
		lastStatusTime = now;
		lastStatusFrames = veraframes;
		const paused = userPaused || document.hidden;
		statusEl.classList.toggle("paused", paused);
		statusText.textContent = paused
			? `Paused · VERA frame ${veraframes}`
			: `VERA ${fps.toFixed(1)} fps · frame ${veraframes}${speedMHz > 1 ? ` · ${speedMHz}MHz` : ""}`;
	}
}

window.A2WebUI = { onFrame };

/* --------------------------------------------------------------- emu controls */
function updatePauseState() {
	if (module && module._a2web_set_paused)
		module._a2web_set_paused((userPaused || document.hidden) ? 1 : 0);
	btnPause.classList.toggle("active", userPaused);
	btnPause.textContent = userPaused ? "▶ Resume" : "⏸ Pause";
	statusEl.classList.toggle("paused", userPaused || document.hidden);
}

function togglePause() {
	userPaused = !userPaused;
	updatePauseState();
}

function updateSpeedUI() {
	if (module && module._a2web_set_speed) module._a2web_set_speed(speedMHz);
	btnWarp.classList.toggle("active", speedMHz > 1);
	btnWarp.textContent = `⏩ Speed ${speedMHz}MHz`;
}

function cycleSpeed() {
	const i = SPEED_MHZ.indexOf(speedMHz);
	speedMHz = SPEED_MHZ[(i + 1) % SPEED_MHZ.length];
	updateSpeedUI();
}

function toggleMute() {
	muted = !muted;
	btnMute.classList.toggle("active", muted);
	btnMute.textContent = muted ? "🔇 Muted" : "🔊 Sound";
}

function resetEmu() {
	if (module && module._a2web_reset) module._a2web_reset();
}

function rebootEmu() {
	/* cold boot: drain old audio, clear RAM/VERA/YM state in C, restart audio queue */
	if (module && module._a2web_audio_drain) module._a2web_audio_drain();
	if (module && module._a2web_cold_boot) module._a2web_cold_boot();
	ringReset();
	audioGateClosed = false;
	lastStatusTime = 0;
	lastStatusFrames = 0;
	if (userPaused) { userPaused = false; updatePauseState(); }
}

/* -------------------------------------------------------------- save / load */
function stateSaveStem() {
	return "A2OS_BEVERAGE";
}
function saveState() {
	if (!booted || !module) return null;
	try {
		const FS = module.FS;
		if (!FS) throw new Error("Emscripten FS is not exported");
		try { FS.mkdir("/media"); } catch (e) { /* exists */ }
		const tmp = "/media/a2web-save.sav";
		try { FS.unlink(tmp); } catch (e) { /* absent */ }
		const rc = module.ccall("a2web_save_state", "number", ["string"], [tmp]);
		if (rc !== 0) throw new Error("a2web_save_state returned " + rc);
		const bytes = new Uint8Array(FS.readFile(tmp));
		const name = stateSaveStem() + ".sav";
		try { localStorage.setItem("a2os-save:" + stateSaveStem(), bytesToBase64(bytes)); } catch (e) { /* quota/private */ }
		const blob = new Blob([bytes], { type: "application/octet-stream" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		a.href = url; a.download = name; a.style.display = "none";
		document.body.appendChild(a); a.click(); a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 10000);
		lastSavedState = { name, size: bytes.length };
		if (window.A2WebState) {
			window.A2WebState.lastSaved = lastSavedState;
			window.A2WebState.lastSavedBase64 = bytesToBase64(bytes);
			window.A2WebState.lastAction = "save";
		}
		statusText.textContent = "State saved";
		return lastSavedState;
	} catch (e) {
		console.error("[a2web] save state failed:", e);
		statusText.textContent = "Save failed";
		return null;
	}
}
function requestLoadState() {
	if (!booted || !module) return;
	if (window.A2WebState) window.A2WebState.lastAction = "loadRequest";
	savInput.value = "";
	savInput.click();
}
async function loadStateFile(file) {
	if (!file || !booted || !module) return null;
	try {
		const bytes = await readFileBytes(file);
		if (bytes.length < 4 || bytes[0] !== 0x52 || bytes[1] !== 0x36 || bytes[2] !== 0x53 || bytes[3] !== 0x31)
			throw new Error("not an A2OS R6S1 .sav snapshot");
		const FS = module.FS;
		if (!FS) throw new Error("Emscripten FS is not exported");
		try { FS.mkdir("/media"); } catch (e) { /* exists */ }
		fsWriteFile(module, "/media/a2web-load.sav", bytes);
		const rc = module.ccall("a2web_load_state", "number", ["string"], ["/media/a2web-load.sav"]);
		if (rc !== 0) throw new Error("a2web_load_state returned " + rc);
		ringReset();
		audioGateClosed = false;
		lastStatusTime = 0;
		lastStatusFrames = 0;
		if (userPaused) { userPaused = false; updatePauseState(); }
		lastLoadedState = { name: file.name, size: bytes.length };
		if (window.A2WebState) window.A2WebState.lastLoaded = lastLoadedState;
		statusText.textContent = "State loaded";
		return lastLoadedState;
	} catch (e) {
		console.error("[a2web] load state failed:", e);
		statusText.textContent = "Load failed";
		return null;
	}
}

/* Display-size controls (presentation only; the emulated screens keep their
 * 560x384 / 640x480 framebuffers).  Only width is set, so CSS height:auto keeps
 * the intrinsic aspect ratio and max-width:100% still shrinks to narrow
 * windows.  Apple: 1x/1.5x/2x/2.5x/3x logical 280x192 pixels; VERA: 320x240 /
 * 640x480; defaults 2.5x (700x480) and 640x480.  At Apple 1x + VERA 320x240
 * the VERA monitor is capped to the Apple monitor's width (280x210 on screen)
 * so the right monitor does not stick out wider than the small left one. */
function updateMonitorWidths() {
	const [, , alw] = appleSurfaceSize();
	const aw = Math.round(alw * appleZoom);
	const effectiveVera = (appleZoom === 1 && veraPixels === 320) ? alw : veraPixels;
	applePanel.style.setProperty("--screen-w", aw + "px");
	veraPanel.style.setProperty("--screen-w", effectiveVera + "px");
	veraPanel.classList.toggle("compact-head", effectiveVera < 420);
	if (veraMeta) {
		const vh = Math.round(effectiveVera * (VERA_H / VERA_W));
		veraMeta.textContent = `${effectiveVera}×${vh} · PSG + PCM + YM2151`;
	}
	if (stage) {
		stage.dataset.appleZoom = String(appleZoom);
		stage.dataset.veraSize = String(veraPixels);
	}
}

function setAppleZoom(z) {
	z = Number(z);
	if (!Number.isFinite(z)) return;
	appleZoom = z;
	const [aw, ah, alw, alh] = appleSurfaceSize();
	appleCanvas.style.width = Math.round(alw * z) + "px";
	appleCanvas.dataset.zoom = String(z);
	for (const b of appleSizeBtns)
		b.classList.toggle("active", Number(b.dataset.appleZoom) === z);
	if (appleMeta)
		appleMeta.textContent = aw === 640 ? `VidHD SHR · ${aw}×${ah} · ${z}×`
			: `Reinette · ${alw}×${alh} · ${z}×`;
	updateMonitorWidths();
}

function setVeraSize(px) {
	px = Number(px);
	if (!Number.isFinite(px)) return;
	veraPixels = px;
	veraCanvas.style.width = Math.round(px) + "px";
	veraCanvas.dataset.pixels = String(px);
	for (const b of veraSizeBtns)
		b.classList.toggle("active", Number(b.dataset.veraSize) === px);
	updateMonitorWidths();
}

function updateFullscreenUI() {
	const full = document.fullscreenElement === veraPanel;
	btnVeraFull2.textContent = full ? "⤢ Exit" : "⛶ Fullscreen";
	btnVeraFull2.classList.toggle("active", full);
}

function toggleVeraFullscreen() {
	if (!veraPanel.requestFullscreen) return;
	if (document.fullscreenElement === veraPanel) {
		document.exitFullscreen().catch(() => {});
	} else {
		veraPanel.requestFullscreen().catch(() => {});
	}
}

/* -------------------------------------------------------------------- themes */
const THEME_KEY = "a2os-theme";
function applyTheme(theme, persist) {
	const light = theme === "light";
	document.documentElement.dataset.theme = light ? "light" : "dark";
	btnTheme.textContent = light ? "☀ Light" : "🌙 Dark";
	btnTheme.title = light ? "Switch to dark theme" : "Switch to light theme";
	btnTheme.setAttribute("aria-pressed", light ? "true" : "false");
	if (persist) {
		try { localStorage.setItem(THEME_KEY, light ? "light" : "dark"); } catch (e) { /* file:// or private mode */ }
	}
}

function loadTheme() {
	let stored = null;
	try { stored = localStorage.getItem(THEME_KEY); } catch (e) { /* unavailable */ }
	applyTheme(stored === "light" ? "light" : "dark", false);
}

function toggleTheme() {
	const current = document.documentElement.dataset.theme === "light" ? "light" : "dark";
	applyTheme(current === "light" ? "dark" : "light", true);
}

/* ------------------------------------------------------------------ Info modal */
let infoReturnFocus = null;
let infoSuppressKeyUp = false;

const INFO_CREDITS_HTML = `
<ul class="info-list info-credits-list">
	<li><strong>anomixer</strong> — A2OS, A2OS-PKGR Packager Web UI, a2emu-vera fork, BEVERAGE and the A2VERA title collection.</li>
	<li><strong>Chris Torrence (ct6502)</strong> — Apple2TS creator/maintainer; <strong>Lawrence Sanchez (@boredsenseless)</strong> and <strong>Michael Morrison (codebythepound)</strong> — Apple2TS contributors; <strong>anomixer</strong> — Apple2TS expansion cards (CP/M SoftCard, VidHD, Videx, RamWorks III), dynamic slot manager, multi-disk support and VERA optimizations.</li>
	<li><strong>Tom Charlesworth, Michael O'Brien, Oliver Schmidt, Michael Pohoreski, Nick Westgate</strong> and contributors — AppleWin.</li>
	<li><strong>Arthur Ferreira</strong> — Reinette II plus / puce6502 core (MIT).</li>
	<li><strong>sandlbn and gianlucarenzi/a2emu-vera contributors</strong> — upstream a2emu-vera and VERA/VERAQD/RBL-A2 models.</li>
	<li><strong>Aaron Giles</strong> and ymfm contributors — YM2151 FM synthesis core (BSD-3-Clause).</li>
	<li><strong>Richard Garriott (Lord British)</strong> and the <strong>Origin Systems</strong> team — Ultima V: Warriors of Destiny (Sample A2 Title).</li>
	<li><strong>Apple Computer, Inc.</strong> — Apple II platform, ROMs and firmware copyrights.</li>
</ul>`;

function infoEsc(value) {
	return String(value ?? "").replace(/[&<>"']/g, (c) => ({
		"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
	}[c]));
}
function infoKvRows(rows) {
	return '<dl class="info-kv">' + rows.map(([label, value]) =>
		`<div><dt>${infoEsc(label)}</dt><dd>${infoEsc(value)}</dd></div>`).join("") + '</dl>';
}
function infoListItems(items) {
	return '<ul class="info-list">' + items.map((item) => `<li>${infoEsc(item)}</li>`).join("") + '</ul>';
}
function updateInfoModal() {
	const body = $("infoModalBody");
	if (!body) return;
	const intro = '<p class="info-lead"><strong>A2OS</strong> is a browser-based Apple //e + ' +
		'A2VERA (VERA) emulator package. It runs the Apple II CPU, memory, slot cards and ' +
		'VERA video/audio in WebAssembly directly in this page, with embedded ROM/disk media ' +
		'and browser Save/Load snapshots. No installer or local server is required.</p>';
	const builtRows = [
		["Built by", "A2OS build-web v1.0 (build profile a2vera) / package runtime v1.0"],
		["Build profile / preset", "Sample A2VERA Title (a2vera)"],
		["Package", "A2OS + BEVERAGE"],
		["Runtime UI", "A2OS v1.0"],
		["Bundle format", "Bundled HTML + GIF+HTML+ZIP polyglot"]
	];
	const hwRows = [
		["Preset", "Sample A2VERA Title (a2vera)"],
		["Model", "Apple //e (Enhanced) (65C02)"],
		["Memory", "128 KB · aux 64K"],
		["ROMs", "diskII.rom, 342-0303.rom, 342-0304.rom, 342-0265.rom, 342-0270.rom"],
		["Slot 1", "Empty"],
		["Slot 2", "A2VERA"],
		["Slot 3", "Empty"],
		["Slot 4", "Empty"],
		["Slot 5", "Apple Mouse II (EPROM 342-0270.rom)"],
		["Slot 6", "Disk II (no floppy mounted)"],
		["Slot 7", "Hard Disk Controller (D1: BEVERAGE.hdv)"]
	];
	const details = [
		"VERA: slot 2 · A2VERA card · YM2151 on · renderer auto · IRQ on",
		"Mockingboard: none",
		"Embedded media: BEVERAGE.hdv (32 MiB ProDOS hard disk)",
		"Default CPU speed: 1 MHz (F9 cycles 1/2/4 MHz)",
		"Hotkey description: Arrows/WASD Select, Enter Launch, T Theme, M Music, Q/Esc Quit, NumPad 1/3/5/2 Joystick",
		"Package outputs: self-contained HTML and GIF+HTML+ZIP polyglot"
	];
	const html = intro +
		'<section class="info-section"><h3>Built from</h3>' + infoKvRows(builtRows) + '</section>' +
		'<section class="info-section"><h3>Hardware configuration</h3>' + infoKvRows(hwRows) + '</section>' +
		'<section class="info-section"><h3>Cards & package details</h3>' + infoListItems(details) + '</section>' +
		'<section class="info-section info-credits-section"><h3>Credits</h3>' + INFO_CREDITS_HTML + '</section>';
	body.innerHTML = html;
}
function openInfoModal() {
	const modal = $("infoModal");
	if (!modal) return;
	infoReturnFocus = document.activeElement;
	updateInfoModal();
	modal.hidden = false;
	const close = $("infoModalClose");
	if (close) close.focus({ preventScroll: true });
}
function closeInfoModal() {
	const modal = $("infoModal");
	if (!modal || modal.hidden) return;
	modal.hidden = true;
	if (infoReturnFocus && typeof infoReturnFocus.focus === "function")
		infoReturnFocus.focus({ preventScroll: true });
	infoReturnFocus = null;
}

function wireButtons() {
	$("btnInfo").addEventListener("click", openInfoModal);
	$("infoModalClose").addEventListener("click", closeInfoModal);
	$("infoModal").addEventListener("click", (e) => {
		if (e.target === $("infoModal")) closeInfoModal();
	});
	document.querySelectorAll("#app button:not(.info-close)").forEach((b) => {
		b.tabIndex = -1;           /* the page is an emulator: keep keyboard focus on the machine */
		b.addEventListener("click", () => b.blur());
	});
	btnPause.addEventListener("click", togglePause);
	btnWarp.addEventListener("click", cycleSpeed);
	btnReset.addEventListener("click", resetEmu);
	btnReboot.addEventListener("click", rebootEmu);
	btnSave.addEventListener("click", saveState);
	btnLoad.addEventListener("click", requestLoadState);
	savInput.addEventListener("change", async (e) => {
		const file = (e.target.files && e.target.files[0]) || null;
		if (!file) return;
		e.target.value = "";
		await loadStateFile(file);
	});
	btnMute.addEventListener("click", toggleMute);
	btnTheme.addEventListener("click", toggleTheme);
	btnVeraFull2.addEventListener("click", toggleVeraFullscreen);
	for (const b of appleSizeBtns)
		b.addEventListener("click", () => setAppleZoom(b.dataset.appleZoom));
	for (const b of veraSizeBtns)
		b.addEventListener("click", () => setVeraSize(b.dataset.veraSize));
	document.addEventListener("fullscreenchange", updateFullscreenUI);
}
loadTheme();
wireButtons();
setAppleZoom(2.5);   /* default: Apple II 280x192 at 2.5x = 700x480 */
setVeraSize(640);    /* default: VERA 640x480 */
updateSpeedUI();     /* default: CPU Speed 1MHz */

/* ----------------------------------------------------------------- keyboard */
const MODIFIER_CODES = new Set([
	"ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight",
	"AltLeft", "AltRight", "MetaLeft", "MetaRight", "OSLeft", "OSRight",
	"CapsLock", "Tab", "Fn", "FnLock", "ContextMenu"
]);
const pressed = new Set();

function sendKey(code, down, e) {
	if (module && module._a2web_key) {
		module.ccall("a2web_key", null, ["string", "number", "number", "number", "number"],
			[code, down ? 1 : 0, e.ctrlKey ? 1 : 0, e.shiftKey ? 1 : 0, e.altKey ? 1 : 0]);
	}
}

function onKeyDown(e) {
	if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
	const infoModal = $("infoModal");
	if (infoModal && !infoModal.hidden) {
		e.preventDefault();
		infoSuppressKeyUp = true;
		if (e.code === "Escape" || e.code === "F1") closeInfoModal();
		return;
	}
	if (e.code === "F1" && !e.ctrlKey && !e.shiftKey && !e.altKey) {
		e.preventDefault();
		infoSuppressKeyUp = true;
		openInfoModal();
		return;
	}
	userGestureOccurred = true;
	resumeAudio();

	/* browser-side emulator controls (the native F9/F10/F11 keys) */
	if (e.code === "F9" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); cycleSpeed(); return; }
	if (e.code === "F10" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); togglePause(); return; }
	if (e.code === "F11" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); resetEmu(); return; }
	if (e.code === "F12" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); rebootEmu(); return; }
	if (e.code === "F2" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); saveState(); return; }
	if (e.code === "F3" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); requestLoadState(); return; }
	if (e.code === "F4" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); toggleMute(); return; }

	if (e.code === "Tab") { e.preventDefault(); return; }   /* Tab is not an Apple II key; keep page focus */
	/* lock Ctrl/Alt/Meta chords for the Apple II (Ctrl+P, Open-Apple+Q, ...);
	   preventDefault stops browser shortcuts/dialogs. */
	e.preventDefault();

	if (module) {
		sendKey(e.code, true, e);
		if (!MODIFIER_CODES.has(e.code)) {
			pressed.add(e.code);
			module._a2web_anykey(1);
		}
	}
}

function onKeyUp(e) {
	if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
	if (infoSuppressKeyUp) { infoSuppressKeyUp = false; return; }
	if (!$("infoModal").hidden) return;
	if (module) {
		sendKey(e.code, false, e);
		if (!MODIFIER_CODES.has(e.code)) {
			pressed.delete(e.code);
			module._a2web_anykey(pressed.size > 0 ? 1 : 0);
		}
	}
	e.preventDefault();
}

window.addEventListener("pointerdown", () => {
	userGestureOccurred = true;
	resumeAudio();
}, { capture: true });

window.addEventListener("keydown", onKeyDown, { capture: true });
window.addEventListener("keyup", onKeyUp, { capture: true });
window.addEventListener("blur", () => {
	pressed.clear();
	if (module) {
		module._a2web_anykey(0);
		module.ccall("a2web_key", null, ["string", "number", "number", "number", "number"], ["", 0, 0, 0, 0]);
		module._a2web_mouse_button(0);
	}
});

/* -------------------------------------------------------------------- mouse */
/* Both canvases map the host pointer position to the screen's pixel grid and
 * use the AppleMouse II card's absolute mode (mouse_move_abs): its clamp
 * window follows the pointer, so BEVERAGE's software cursor sits under the
 * host pointer instead of drifting from a relative-motion origin.  The VERA
 * canvas is 640x480 output pixels; the card's clamp window (0..319 / 0..239
 * in BEVERAGE) maps linearly, which puts the 2x-scaled sprite exactly under
 * the pointer. */
function bindCanvas(canvas, w, h) {
	let captured = false;

	const inRect = (e) => {
		const r = canvas.getBoundingClientRect();
		return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
	};

	const moveMouse = (e) => {
		if (!module) return;
		const [dw, dh] = canvas === appleCanvas ? appleSurfaceSize() : [w, h];
		const r = canvas.getBoundingClientRect();
		const x = Math.max(0, Math.min(dw - 1, (e.clientX - r.left) * dw / Math.max(1, r.width)));
		const y = Math.max(0, Math.min(dh - 1, (e.clientY - r.top) * dh / Math.max(1, r.height)));
		module._a2web_mouse_move_abs(Math.round(x), Math.round(y), dw, dh);
		/* while the card is enabled the guest draws its own pointer; show only one */
		if (module._a2web_mouse_on)
			canvas.style.cursor = module._a2web_mouse_on() ? "none" : "default";
	};

	canvas.addEventListener("pointerenter", (e) => {
		if (module) moveMouse(e);
	});
	canvas.addEventListener("pointerdown", (e) => {
		if (e.pointerType === "mouse" && e.button !== 0) return;
		userGestureOccurred = true;
		resumeAudio();
		try { canvas.setPointerCapture(e.pointerId); captured = true; } catch (err) { captured = false; }
		moveMouse(e);
		if (module) module._a2web_mouse_button(1);
		e.preventDefault();
	});
	canvas.addEventListener("pointermove", (e) => {
		if (!module) return;
		if (captured || inRect(e)) moveMouse(e);
	});
	const release = (e) => {
		if (captured) {
			try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
			captured = false;
		}
		if (module) module._a2web_mouse_button(0);
		if (e.type === "pointerup") e.preventDefault();
	};
	canvas.addEventListener("pointerup", release);
	canvas.addEventListener("pointercancel", release);
	canvas.addEventListener("contextmenu", (e) => e.preventDefault());
}
bindCanvas(appleCanvas, APPLE_W, APPLE_H);
bindCanvas(veraCanvas, VERA_W, VERA_H);

/* ------------------------------------------------------- visibility / audio */
document.addEventListener("visibilitychange", () => {
	updatePauseState();
	if (!audioCtx) return;
	if (document.hidden) {
		audioCtx.suspend().catch(() => {});
	} else {
		audioReset();
		audioGateClosed = true;
		audioCtx.resume().catch(() => {});
	}
});

/* --------------------------------------------------------------- boot sequence */
async function boot() {
	try {
		setLoad("讀取內嵌的 BEVERAGE.hdv.gz（8.6 MB）…");
		await nextPaint();
		const b64 = $("hdv-data").textContent.trim();
		if (!b64) throw new Error("頁面中找不到內嵌的 BEVERAGE.hdv.gz");
		const gz = decodeBase64ToBytes(b64);
		setLoad("解壓縮 BEVERAGE.hdv（32 MB ProDOS HDV）…");
		await nextPaint();
		const hdv = await gunzip(gz);
		if (hdv.length !== 33554432) console.warn("a2web: BEVERAGE.hdv is " + hdv.length + " bytes (expected 33554432)");

		setLoad("建立 WebAssembly 模組與 Apple II / VERA 核心…");
		await nextPaint();
		const Mod = await createA2Web({
			print: (s) => { if (s) console.log("[a2web]", s); },
			printErr: (s) => { if (s) console.warn("[a2web]", s); }
		});
		module = Mod;

		setLoad("掛載 ROM、字型、BEVERAGE.hdv 與 No-Slot Clock…");
		await nextPaint();
		installBundledFiles(Mod);
		fsWriteFile(Mod, "/BEVERAGE.hdv", hdv);
		fsWriteFile(Mod, "/nsc-clock.txt", new TextEncoder().encode(localClockString()));

		setupDisplays(Mod);
		setLoad("開機：Reinette //e (Enhanced) · VERA slot 2 · Mouse slot 5…");
		await nextPaint();

		const rc = Mod.callMain([
			"--model", "iiee",
			"--aux", "64K",
			"--hd", "/BEVERAGE.hdv",
			"--mouse", "5",
			"--vera-slot", "2"
		]);
		if (typeof rc === "number" && rc !== 0) throw new Error("a2web main() 回傳 " + rc + "；ROM 或設定可能有問題，請看 Console。");
	} catch (e) {
		console.error(e);
		showError("無法啟動 A2OS", e);
	}
}

window.A2WebState = {
	saveName: stateSaveStem,
	save: saveState,
	loadFile: loadStateFile,
	lastSaved: null,
	lastLoaded: null,
	lastSavedBase64: null,
	lastAction: null
};
initAudio();
boot();
