"use strict";
/* a2web-ui-generic.js -- page glue for the multi-file A2OS build.
 *
 * Loads a2web.js + a2web.wasm, lets the user pick the enhanced IIe ROM set and
 * optional disk images with file inputs, writes them into the module's MEMFS
 * and boots the Apple //e + A2VERA machine.  The input/audio/display code
 * mirrors the bundled page, but this profile has no embedded media. */

/* GIF/PNG+HTML polyglot support: a packaged runtime may be appended after
 * image bytes.  Lift #app/overlays/styles to their proper places and drop the
 * binary-prefix garbage before the UI code reads DOM ids. */
(function cleanPolyglotPrefix() {
	const app = document.getElementById("app");
	if (!app || !document.body) return;
	const overlays = [document.getElementById("loadingOverlay"), document.getElementById("errorOverlay")].filter(Boolean);
	const head = document.head || document.documentElement;
	for (const st of Array.from(document.querySelectorAll("style")))
		if (st.parentNode !== head) head.appendChild(st);
	for (const id of ["package-readme"]) {
		const el = document.getElementById(id);
		if (el && el.parentNode !== head) head.appendChild(el);
	}
	document.body.appendChild(app);
	for (const o of overlays) document.body.appendChild(o);
	for (const n of Array.from(document.body.childNodes)) {
		if (n === app || overlays.includes(n) || n.nodeName === "SCRIPT") continue;
		n.remove();
	}
})();

const $ = (id) => document.getElementById(id);
const appleCanvas = $("appleCanvas");
const veraCanvas = $("veraCanvas");
const applePanel = $("applePanel");
const veraPanel = $("veraPanel");
const stage = $("stage");
const loadingOverlay = $("loadingOverlay");
const errorOverlay = $("errorOverlay");
let externalFileMap = null;
let runtimeStarted = false;
let packageFolderInput = null;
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
const mediaSubEl = $("mediaSub");
const romHintEl = $("romHint");
const mediaNoteEl = $("mediaNote");
const veraMouseHint = $("veraMouseHint");
const veraTagEl = $("veraTag");
const bootHintEl = $("bootHint");

const btnBoot = $("btnBoot");
const btnChooseRoms = $("btnChooseRoms");
const romInput = $("romInput");
const romList = $("romList");
const romStatus = $("romStatus");
const romMessage = $("romMessage");
const diskMessage = $("diskMessage");
const btnChooseHd = $("btnChooseHd");
const hdInput = $("hdInput");
const hdName = $("hdName");
const btnClearHd = $("btnClearHd");
const btnChooseFloppy1 = $("btnChooseFloppy1");
const floppy1Input = $("floppy1Input");
const floppy1Name = $("floppy1Name");
const btnClearFloppy1 = $("btnClearFloppy1");
const btnChooseFloppy2 = $("btnChooseFloppy2");
const floppy2Input = $("floppy2Input");
const floppy2Name = $("floppy2Name");
const btnClearFloppy2 = $("btnClearFloppy2");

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
const FLOPPY_BYTES = new Set([143360, 232960]);
const FLOPPY_EXTS = new Set([".dsk", ".do", ".po", ".nib"]);

/* ROM sets by machine.  a2core searches /rom for these substrings; we write
 * each selected file under its canonical name.  The packaged runtime can set
 * the machine from manifest.json (II+ / unenhanced IIe / Enhanced IIe). */
const ROM_SETS = {
	"ii+": {
		hint: "Keep the standard filenames: appleII+.rom · diskII.rom; optional 342-0270.rom.",
		specs: [
			{ name: "diskII.rom", size: 256, required: true, detail: "Disk II slot 6" },
			{ name: "appleII+.rom", size: 12288, required: true, detail: "Apple ][+ ROM" },
			{ name: "342-0270.rom", size: 2048, required: false, detail: "AppleMouse II EPROM" }
		]
	},
	"iie": {
		hint: "Keep the standard filenames: diskII.rom · 342-0134.rom · 342-0135.rom · 342-0133.rom; optional 342-0270.rom.",
		specs: [
			{ name: "diskII.rom", size: 256, required: true, detail: "Disk II slot 6" },
			{ name: "342-0134.rom", size: 8192, required: true, detail: "Unenhanced IIe EF ROM" },
			{ name: "342-0135.rom", size: 8192, required: true, detail: "Unenhanced IIe CD ROM" },
			{ name: "342-0133.rom", size: 4096, required: true, detail: "Unenhanced video ROM" },
			{ name: "342-0270.rom", size: 2048, required: false, detail: "AppleMouse II EPROM" }
		]
	},
	"iiee": {
		hint: "Keep the standard filenames: diskII.rom · 342-0303.rom · 342-0304.rom · 342-0265.rom; optional 342-0270.rom.",
		specs: [
			{ name: "diskII.rom", size: 256, required: true, detail: "Disk II slot 6" },
			{ name: "342-0303.rom", size: 8192, required: true, detail: "Enhanced IIe EF ROM" },
			{ name: "342-0304.rom", size: 8192, required: true, detail: "Enhanced IIe CD ROM" },
			{ name: "342-0265.rom", size: 4096, required: true, detail: "Enhanced video ROM" },
			{ name: "342-0270.rom", size: 2048, required: false, detail: "AppleMouse II EPROM" }
		]
	}
};
let ROM_SPECS = ROM_SETS.iiee.specs;
let ROM_BY_NAME = new Map(ROM_SPECS.map((spec) => [spec.name.toLowerCase(), spec]));
let REQUIRED_ROM_COUNT = ROM_SPECS.filter((spec) => spec.required).length;

function setRomModel(model) {
	const set = ROM_SETS[model] || ROM_SETS.iiee;
	ROM_SPECS = set.specs;
	ROM_BY_NAME = new Map(ROM_SPECS.map((spec) => [spec.name.toLowerCase(), spec]));
	REQUIRED_ROM_COUNT = ROM_SPECS.filter((spec) => spec.required).length;
	if (romHintEl) romHintEl.textContent = set.hint;
}

const DISKS = [
	{ key: "hd", input: hdInput, nameEl: hdName, clearBtn: btnClearHd, chooseBtn: btnChooseHd },
	{ key: "floppy1", input: floppy1Input, nameEl: floppy1Name, clearBtn: btnClearFloppy1, chooseBtn: btnChooseFloppy1 },
	{ key: "floppy2", input: floppy2Input, nameEl: floppy2Name, clearBtn: btnClearFloppy2, chooseBtn: btnChooseFloppy2 }
];

let module = null;
let moduleReady = false;
let appleCtx = null, veraCtx = null;
let appleImage = null, veraImage = null;
let audioBufferPtr = 0;
let booted = false;
let mediaLocked = false;

let userPaused = false, muted = false;
const SPEED_MHZ = [1, 2, 4];
let speedMHz = 1;
let appleZoom = 2.5, veraPixels = 640;
let userGestureOccurred = false;
let lastSavedState = null, lastLoadedState = null;

const romBytes = new Map();       /* canonical name -> Uint8Array */
const disks = { hd: null, floppy1: null, floppy2: null };   /* { name, bytes, ext? } */
let romErrors = [];
let diskError = "";

/* Packaged-runtime preset: generated by the A2OS Packager ZIP.  When the
 * page is served beside manifest.json (schema a2os.package/v1) the model,
 * memory, slots, VERA board and embedded media come from it. */
let packageManifest = null;
let packageFonts = { normal: null, reverse: null };
let packageSdcard = null;
let packageSscRom = null;
let packageDiskErrors = [];
let packageMediaLoaded = false;
let btnPrintout = null;

/* ------------------------------------------------------------------ errors */
async function nextPaint() {
	await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function showError(title, detail) {
	loadingOverlay.classList.add("hidden");
	errorOverlay.classList.remove("hidden");
	const t = errorOverlay.querySelector(".error-title");
	if (t) { t.textContent = title || "Unable to start A2OS"; t.classList.remove("help-title"); }
	const b = $("errorBody");
	if (b) b.textContent = (detail && detail.stack) ? (detail.message || String(detail)) + "\n\n" + detail.stack : String(detail || "");
}

/* file:// pages cannot fetch external wasm/ROM/disk files.  For an extracted
 * A2OS ZIP package, offer a folder picker instead: browsers expose the chosen
 * directory's files as File objects, so the generic runtime can load the raw
 * external assets without an HTTP server or any data duplicated in HTML. */
function externalRuntimeNeedsFolder() {
	return location.protocol === "file:" &&
		!window.A2WEB_PACKAGE_MANIFEST && !window.A2WEB_EMBEDDED_ASSETS && !window.A2WEB_WASM_BASE64;
}

function packageFilesMap(fileList) {
	const files = Array.from(fileList || []);
	let manifestFile = null;
	let manifestParts = null;
	for (const f of files) {
		if (f.name !== "manifest.json") continue;
		const rel = f.webkitRelativePath || f.name || "";
		const parts = rel.split("/");
		if (!manifestFile || parts.length < manifestParts.length) {
			manifestFile = f;
			manifestParts = parts;
		}
	}
	if (!manifestFile) return null;
	const prefix = manifestParts.slice(0, -1).join("/");
	const map = new Map();
	for (const f of files) {
		const rel = f.webkitRelativePath || f.name || "";
		if (prefix) {
			if (!rel.startsWith(prefix + "/")) continue;
			map.set(rel.slice(prefix.length + 1), f);
		} else {
			map.set(rel, f);
		}
	}
	return map;
}

function showFileProtocolHelp(message) {
	loadingOverlay.classList.add("hidden");
	errorOverlay.classList.remove("hidden");
	const title = errorOverlay.querySelector(".error-title");
	if (title) {
		title.textContent = "Open the extracted A2OS package";
		title.classList.add("help-title");
	}
	const body = $("errorBody");
	if (body) {
		body.textContent = "";
		const note = document.createElement("div");
		note.className = "error-pick";
		note.textContent = message || "Browsers block direct file:// reads of external wasm, ROM and disk-image files. Choose the extracted package folder once below; no local HTTP server is needed.";
		body.appendChild(note);
		const pick = document.createElement("button");
		pick.type = "button";
		pick.className = "btn primary";
		pick.textContent = "Choose package folder…";
		pick.addEventListener("click", () => { if (packageFolderInput) packageFolderInput.click(); });
		body.appendChild(pick);
	}
	const status = errorOverlay.querySelector(".load-status");
	if (status) status.textContent = "Opened via file://: browsers block direct reads of local wasm/ROM/disk files. Pick the extracted folder containing index.html + manifest.json, or serve that folder over HTTP (for example python -m http.server) and open http://localhost:8000/index.html.";
	if (!packageFolderInput) {
		packageFolderInput = document.createElement("input");
		packageFolderInput.type = "file";
		packageFolderInput.id = "packageFolderInput";
		packageFolderInput.multiple = true;
		packageFolderInput.setAttribute("webkitdirectory", "");
		packageFolderInput.hidden = true;
		packageFolderInput.addEventListener("change", () => {
			if (!packageFolderInput.files || !packageFolderInput.files.length) return;
			const map = packageFilesMap(packageFolderInput.files);
			if (!map || !map.has("manifest.json")) {
				showFileProtocolHelp("No manifest.json was found in that folder. Choose the extracted A2OS ZIP package folder that contains index.html and manifest.json.");
				return;
			}
			externalFileMap = map;
			packageFolderInput.value = "";
			startRuntime();
		});
		document.body.appendChild(packageFolderInput);
	}
}

function setLoad(text) {
	if (loadStatus) loadStatus.textContent = text;
}

function formatBytes(n) {
	if (n >= 1048576) return (n / 1048576).toFixed(n % 1048576 ? 2 : 0) + " MiB";
	if (n >= 1024) return (n / 1024).toFixed(n % 1024 ? 1 : 0) + " KiB";
	return n + " B";
}

/* ------------------------------------------------------------------ file I/O */
function fsWriteFile(Mod, path, data) {
	const FS = Mod.FS;
	if (!FS) throw new Error("Emscripten FS is not exported");
	const slash = path.lastIndexOf("/");
	const parent = slash <= 0 ? "/" : path.slice(0, slash);
	const name = path.slice(slash + 1);
	try { FS.unlink(path); } catch (e) { /* not there */ }
	if (typeof FS.createDataFile === "function")
		FS.createDataFile(parent, name, data, true, true, true);
	else if (typeof FS.writeFile === "function")
		FS.writeFile(path, data);
	else
		throw new Error("FS.createDataFile / FS.writeFile not found");
}

function localClockString() {
	const d = new Date();
	const p = (n) => String(n).padStart(2, "0");
	/* The No-Slot Clock parses this with timegm (as UTC); writing the host's
	   local wall-clock values makes the emulated clock show local time. */
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

async function fileBytes(file) {
	if (typeof file.arrayBuffer === "function") return new Uint8Array(await file.arrayBuffer());
	return await new Promise((resolve, reject) => {
		const fr = new FileReader();
		fr.onload = () => resolve(new Uint8Array(fr.result));
		fr.onerror = () => reject(fr.error || new Error("cannot read " + file.name));
		fr.readAsArrayBuffer(file);
	});
}

function extensionOf(name) {
	const dot = name.lastIndexOf(".");
	return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}

/* ---------------------------------------------------------- packaged runtime */
function decodeBase64ToBytes(b64) {
	if (typeof Uint8Array.fromBase64 === "function") {
		try { return Uint8Array.fromBase64(b64); } catch (e) { /* fall through */ }
	}
	const bin = atob(b64);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 0x8000) {
		const end = Math.min(bin.length, i + 0x8000);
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
async function decompressGzipBytes(u8) {
	if (typeof DecompressionStream === "undefined")
		throw new Error("this browser has no DecompressionStream for embedded gzip assets");
	const stream = new Blob([u8]).stream().pipeThrough(new DecompressionStream("gzip"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function fetchRelative(rel) {
	/* A single-file package embeds ROMs/media/fonts in A2WEB_EMBEDDED_ASSETS:
	 * either a raw base64 string or {enc:"gzip", b64:"..."}. */
	const embedded = window.A2WEB_EMBEDDED_ASSETS;
	const emb = embedded && embedded[rel];
	if (typeof emb === "string") return decodeBase64ToBytes(emb);
	if (emb && typeof emb === "object" && typeof emb.b64 === "string") {
		let bytes = decodeBase64ToBytes(emb.b64);
		if (emb.enc === "gzip") bytes = await decompressGzipBytes(bytes);
		return bytes;
	}
	if (externalFileMap) {
		const file = externalFileMap.get(rel);
		if (!file) throw new Error(`${rel}: not found in the selected package folder`);
		return new Uint8Array(await file.arrayBuffer());
	}
	const url = new URL(rel, location.href);
	const res = await fetch(url, { cache: "no-store" });
	if (!res.ok) throw new Error(`${rel}: HTTP ${res.status}`);
	return new Uint8Array(await res.arrayBuffer());
}

function packageVeraText(v) {
	if (!v) return "VERA: none";
	const board = v.board === "rbl" ? "RBL-A2" : v.board === "veraqd" ? "VERAQD" : "A2VERA";
	const ym = v.board === "a2vera" ? (v.ym2151 ? "YM2151 on" : "YM2151 off") : "no YM2151";
	const bits = [`VERA slot ${v.slot}`, board, ym];
	if (v.renderer && v.renderer !== "auto") bits.push("renderer " + v.renderer);
	if (v.irq === false) bits.push("IRQ off");
	if (v.sdcard) bits.push("SD: " + v.sdcard.name);
	return bits.join(" · ");
}

function updatePackageNote() {
	if (!packageManifest || !mediaNoteEl) return;
	const m = packageManifest;
	const bits = [];
	const hw = m.hardware || {};
	bits.push(`${hw.label || hw.model || "Apple II"} · ${hw.memory || ""}${hw.aux ? ` (aux ${hw.aux})` : ""}`);
	bits.push(packageVeraText(m.vera));
	const slots = m.slots || {};
	if (slots.slot1 === "ssc") bits.push("Super Serial Card slot 1 (printer)");
	else if (slots.slot1 === "snesmax") bits.push("SNES MAX slot 1");
	if (slots.slot4 === "snesmax" && slots.slot1 !== "snesmax") bits.push("SNES MAX slot 4");
	if (slots.slot3 === "vidhd") bits.push("VidHD slot 3 (SHR)");
	if (slots.slot2 === "softcard") bits.push("SoftCard Z80 slot 2");
	else if (slots.slot4 === "softcard") bits.push("SoftCard Z80 slot 4");
	const mbSlots = [];
	if (slots.slot4 === "mockingboard") mbSlots.push(4);
	if (slots.slot5 === "mockingboard") mbSlots.push(5);
	if (mbSlots.length) bits.push("Mockingboard slot " + mbSlots.join("+") + " (2x 6522 + 2x AY-3-8913)");
	if (slots.slot5 !== "apple-mouse") bits.push("AppleMouse: none");
	if (slots.slot6 === "disk-ii") {
		const d = m.cards?.diskII || {};
		bits.push("Disk II slot 6" + (d.drive1 ? ` · D1: ${d.drive1.name}` : "") + (d.drive2 ? ` · D2: ${d.drive2.name}` : ""));
	}
	if (slots.slot7 === "hard-disk-controller") {
		const h = m.cards?.hardDiskController || {};
		if (h.drive1) bits.push("HD D1: " + h.drive1.name);
		if (h.drive2) bits.push("HD D2: " + h.drive2.name + " (ignored: one --hd max)");
	}
	if (packageSdcard) bits.push("SD loaded");
	if (packageFonts.normal) bits.push("II+ fonts loaded");
	const warn = [...(m.warnings || []), ...packageDiskErrors].filter(Boolean);
	mediaNoteEl.textContent = bits.join(" · ") + (warn.length ? " · Notes: " + warn.join(" / ") : "");
	updatePrintoutButton(m);
}

function ensurePrintoutButton() {
	if (btnPrintout || !mediaNoteEl) return btnPrintout;
	/* Packaged runtimes hide the MEDIA panel; keep an SSC package's printout
	 * download control accessible in the topbar controls row. */
	const host = document.querySelector(".controls") || mediaNoteEl.parentElement;
	if (!host) return null;
	btnPrintout = document.createElement("button");
	btnPrintout.id = "btnPrintout";
	btnPrintout.type = "button";
	btnPrintout.className = "btn printout-btn";
	btnPrintout.textContent = "🖨 Printout";
	btnPrintout.title = "Download the captured Super Serial Card printer output (.prn)";
	btnPrintout.hidden = true;
	btnPrintout.addEventListener("click", downloadPrintout);
	host.appendChild(btnPrintout);
	return btnPrintout;
}

function updatePrintoutButton(m) {
	const b = ensurePrintoutButton();
	if (!b) return;
	const hasSsc = packageManifest && packageManifest.slots?.slot1 === "ssc";
	b.hidden = !hasSsc;
	b.disabled = !hasSsc || !booted || !module;
}

async function loadPackageMedia(m) {
	const errors = [];
	const slots = m.slots || {};
	const cards = m.cards || {};
	packageSscRom = null;
	const fetchOne = async (rel, label) => {
		try { return await fetchRelative(rel); }
		catch (e) { errors.push(`${label}: ${e.message || e}`); return null; }
	};
	try {
		const model = m.hardware?.model || "iiee";
		/* Embedded ROM set: populate the same map the manual picker uses, so a
		 * packaged runtime boots without asking the recipient for ROM files. */
		for (const spec of ROM_SPECS) {
			try {
				const bytes = await fetchRelative(`rom/${spec.name}`);
				if (bytes.length !== spec.size)
					throw new Error(`wrong size ${bytes.length}, expected ${spec.size}`);
				romBytes.set(spec.name, bytes);
			} catch (e) {
				if (spec.required) errors.push(`ROM ${spec.name}: ${e.message || e}`);
			}
		}
		if (slots.slot1 === "ssc") {
			try {
				const bytes = await fetchRelative("rom/ssc.rom");
				if (bytes.length !== 2048)
					throw new Error(`wrong size ${bytes.length}, expected 2048`);
				packageSscRom = bytes;
			} catch (e) {
				errors.push(`ROM ssc.rom: ${e.message || e}`);
			}
		}
		romErrors = errors.filter((e) => /^ROM /.test(e));
		if (model === "ii+") {
			packageFonts.normal = await fetchOne("fonts/font-normal.bmp", "font-normal.bmp");
			packageFonts.reverse = await fetchOne("fonts/font-reverse.bmp", "font-reverse.bmp");
		}
		if (m.vera?.sdcard) {
			const bytes = await fetchOne("assets/sdcard.img", "SDCard image");
			if (bytes) {
				if (bytes.length < 512 * 1024) errors.push("SDCard image is smaller than 512 KB");
				else packageSdcard = { name: m.vera.sdcard.name || "sdcard.img", bytes };
			}
		}
		if (slots.slot6 === "disk-ii") {
			const drives = [
				["floppy1", "1", cards.diskII?.drive1],
				["floppy2", "2", cards.diskII?.drive2]
			];
			for (const [key, num, drive] of drives) {
				if (!drive) continue;
				const ext = drive.extension || extensionOf(drive.name || "");
				const bytes = await fetchOne(`assets/floppy-${num}${ext}`, `Floppy D${num}`);
				if (!bytes) continue;
				if (!FLOPPY_BYTES.has(bytes.length)) {
					errors.push(`Floppy D${num}: bad image size ${bytes.length}`);
					continue;
				}
				disks[key] = { name: drive.name || `floppy${num}${ext}`, bytes, ext };
			}
		}
		if (slots.slot7 === "hard-disk-controller" && cards.hardDiskController?.drive1) {
			const drive = cards.hardDiskController.drive1;
			const ext = drive.extension || extensionOf(drive.name || "");
			const bytes = await fetchOne(`assets/hard-disk-1${ext}`, "Hard Disk Image D1");
			if (bytes && bytes.length > 0) disks.hd = { name: drive.name || `harddisk${ext}`, bytes, ext: "" };
		}
	} catch (e) {
		errors.push(String(e && e.message || e));
	}
	packageDiskErrors = errors;
	packageMediaLoaded = true;
	updatePackageNote();
}

async function loadPackageRuntime() {
	let m = window.A2WEB_PACKAGE_MANIFEST || null;
	if (!m && externalFileMap) {
		const manifestFile = externalFileMap.get("manifest.json");
		if (manifestFile) {
			try { m = JSON.parse(await manifestFile.text()); }
			catch (e) { throw new Error("manifest.json in the selected package folder is invalid: " + (e.message || e)); }
		}
	}
	if (!m) {
		if (typeof fetch !== "function") return;
		let res;
		try { res = await fetch(new URL("manifest.json", location.href), { cache: "no-store" }); }
		catch (e) { return; }
		if (!res.ok) return;
		try { m = await res.json(); }
		catch (e) { return; }
	}
	if (!m || m.schema !== "a2os.package/v1") return;
	packageManifest = m;
	setRomModel(m.hardware?.model || "iiee");
	if (m.package?.name) document.title = `${m.package.name} - A2OS v1.0`;
	/* Packaged runtimes are click-and-play: no MEDIA panel on screen.
	 * Footer: bottom-left Running <PackageName> Hotkey: <optional text>,
	 * bottom-right the A2OS hotkeys. */
	const mediaPanelEl = $("mediaPanel");
	if (mediaPanelEl) {
		mediaPanelEl.hidden = true;
		mediaPanelEl.style.display = "none";   /* .media-panel's flex rule overrides [hidden] */
	}
	const packageFooter = document.querySelector("footer.helpbar");
	if (packageFooter) packageFooter.classList.add("package-footer");
	const runLabelEl = $("runLabel");
	if (runLabelEl) runLabelEl.textContent = "Running " + (m.package?.name || "A2OS package");
	const hotkey = String(m.package?.hotkey || "").trim();
	if (bootHintEl) {
		bootHintEl.textContent = hotkey ? "Hotkey: " + hotkey : "";
		bootHintEl.hidden = !hotkey;
	}
	if (veraMouseHint) veraMouseHint.style.display = "none";   /* footer-left belongs to the package text */
	/* No VERA card in slot 2/4: hide the VERA monitor. */
	const hasVera = !!m.vera;
	if (veraPanel) veraPanel.style.display = hasVera ? "" : "none";
	if (hasVera && veraTagEl)
		veraTagEl.textContent = m.vera.board === "rbl" ? "RBL-A2 · VERA" : m.vera.board === "veraqd" ? "VERAQD" : "A2VERA · VERA";
	updateMonitorWidths();
	if (mediaSubEl) {
		const ver = m.package?.version ? " v" + m.package.version : "";
		mediaSubEl.textContent = `Package preset: ${m.package?.name || "A2OS package"}${ver} — embedded ROMs and media auto-load; booting automatically.`;
	}
	if (m.package?.defaultSpeedMHz && SPEED_MHZ.includes(Number(m.package.defaultSpeedMHz))) {
		speedMHz = Number(m.package.defaultSpeedMHz);
		updateSpeedUI();
	}
	updatePackageNote();
	await loadPackageMedia(m);
	updateMediaUI();
}

/* ------------------------------------------------------------------ Info modal */
const INFO_PRESET_LABELS = { custom: "Customize", a2: "Sample A2 Title", a2vidhd: "Sample A2 VidHD Title", a2cpm: "Sample A2 CP/M Title", a2vera: "Sample A2VERA Title" };
const INFO_BOARD_LABELS = { a2vera: "A2VERA", rbl: "RBL-A2", veraqd: "VERAQD" };
let infoReturnFocus = null;
let infoSuppressKeyUp = false;

const INFO_CREDITS_HTML = `
<ul class="info-list info-credits-list">
	<li><strong>anomixer</strong> — A2OS, A2OS-PKGR Packager Web UI, a2emu-vera fork and the A2VERA title collection.</li>
	<li><strong>Chris Torrence (ct6502)</strong> — Apple2TS creator/maintainer; <strong>Lawrence Sanchez (@boredsenseless)</strong> and <strong>Michael Morrison (codebythepound)</strong> — Apple2TS contributors; <strong>anomixer</strong> — Apple2TS expansion cards (CP/M SoftCard, VidHD, Videx, RamWorks III), dynamic slot manager, multi-disk support and VERA optimizations.</li>
	<li><strong>Tom Charlesworth, Michael O'Brien, Oliver Schmidt, Michael Pohoreski, Nick Westgate</strong> and contributors — AppleWin.</li>
	<li><strong>Arthur Ferreira</strong> — Reinette II plus / puce6502 core (MIT).</li>
	<li><strong>sandlbn and gianlucarenzi/a2emu-vera contributors</strong> — upstream a2emu-vera and VERA/VERAQD/RBL-A2 models.</li>
	<li><strong>Aaron Giles</strong> and ymfm contributors — YM2151 FM synthesis core (BSD-3-Clause).</li>
	<li><strong>Richard Garriott (Lord British)</strong> and the <strong>Origin Systems</strong> team — Ultima V: Warriors of Destiny (Sample A2 Title).</li>
	<li><strong>Apple Computer, Inc.</strong> — Apple II platform, ROMs and firmware copyrights.</li>
</ul>`;

/* Documents included in every generated package: ZIP outputs carry them as
 * files, standalone HTML/GIF/PNG outputs embed the same bundle.  The runtime
 * Info dialog reads the embedded copy (or the external ZIP files) on demand. */
const INFO_LICENSE_DOCS = [
	{ name: "README.txt", label: "README" },
	{ name: "LICENSE", label: "LICENSE" },
	{ name: "NOTICE", label: "NOTICE" },
	{ name: "SBOM.md", label: "SBOM" },
	{ name: "licenses/Reinette-II-plus-MIT.txt", label: "Reinette II plus — MIT" },
	{ name: "licenses/Puce6502-MIT.txt", label: "Puce6502 — MIT" },
	{ name: "licenses/X16-Emulator-BSD-2-Clause.txt", label: "X16-emulator VERA — BSD-2-Clause" },
	{ name: "licenses/VERA_ATARI_PBI-BSD-2-Clause.txt", label: "VERA_ATARI_PBI — BSD-2-Clause" },
	{ name: "licenses/GPL-2.0.txt", label: "GNU GPL v2" },
	{ name: "licenses/Vera-Module-RBL-A2-GPL-3.0.txt", label: "Vera-Module-RBL-A2 — GPL-3.0-only" },
	{ name: "licenses/Apple2TS-MIT.txt", label: "Apple2TS — MIT" },
	{ name: "licenses/MouseInterface-MIT.txt", label: "Mouse Interface — MIT" },
	{ name: "licenses/ymfm-BSD-3-Clause.txt", label: "ymfm — BSD-3-Clause" },
	{ name: "licenses/Emscripten-LICENSE.txt", label: "Emscripten — MIT / UIUC-NCSA" },
	{ name: "licenses/AppleWin-GPL-2.0.txt", label: "AppleWin — GPL-2.0-only (reference)" },
	{ name: "licenses/RetroBIOS-MIT.txt", label: "RetroBIOS — MIT (tooling/metadata)" }
];

function infoLicenseSection() {
	const buttons = INFO_LICENSE_DOCS.map((doc) =>
		`<button type="button" class="btn tiny license-doc" data-info-doc="${infoEsc(doc.name)}" title="Read ${infoEsc(doc.name)}">${infoEsc(doc.label)}</button>`).join("");
	return '<section class="info-section"><h3>License &amp; third-party notices</h3>' +
		'<p class="info-note"><strong>Project license: GPL-3.0-only.</strong> The A2OS runtime and this package are ' +
		'distributed under the GNU General Public License v3; see <strong>LICENSE</strong> and <strong>NOTICE</strong>. ' +
		'Compiled-in third-party components remain under their own licenses (MIT, BSD-2/3-Clause, GPL-2.0-or-later, ' +
		'GPL-3.0-only), listed in <strong>SBOM.md</strong> with full texts under <strong>licenses/</strong>.</p>' +
		'<p class="info-note">The complete license bundle travels with every generated package: ZIP outputs carry it at ' +
		'the archive root; standalone HTML/GIF/PNG outputs embed the same files. Apple ROMs, firmware, game disk images ' +
		'and commercial game content are not covered by the project license — share only what you have the right to use. ' +
		'AppleWin is a GPL-2.0-only behavioral reference, not vendored; review GPLv2-only/GPLv3 compatibility before importing ' +
		'substantial AppleWin code.</p>' +
		'<div class="license-docs" role="group" aria-label="Package license documents">' + buttons + '</div>' +
		'<div class="license-viewer-box" id="licenseViewerBox" hidden>' +
		'<div class="license-viewer-title" id="licenseViewerTitle"></div>' +
		'<pre class="license-viewer" id="licenseViewer" tabindex="0" aria-live="polite"></pre>' +
		'</div></section>';
}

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

async function decodeInfoBundleFile(entry) {
	if (typeof entry === "string") return decodeBase64ToBytes(entry);
	if (entry && typeof entry === "object" && typeof entry.b64 === "string") {
		let bytes = decodeBase64ToBytes(entry.b64);
		if (entry.enc === "gzip") bytes = await decompressGzipBytes(bytes);
		return bytes;
	}
	throw new Error("unknown license bundle entry encoding");
}

async function readInfoDocument(name) {
	if (name === "README.txt") {
		const el = $("package-readme");
		if (el) {
			try {
				const parsed = JSON.parse(el.textContent);
				return typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2);
			} catch (e) { /* fall through to embedded/external bundle */ }
		}
	}
	const bundle = window.A2WEB_LICENSE_BUNDLE;
	if (bundle && bundle.files && Object.prototype.hasOwnProperty.call(bundle.files, name)) {
		const bytes = await decodeInfoBundleFile(bundle.files[name]);
		return new TextDecoder().decode(bytes);
	}
	const bytes = await fetchRelative(name);
	return new TextDecoder().decode(bytes);
}

let infoDocumentRequest = 0;
async function showInfoDocument(name) {
	const box = $("licenseViewerBox");
	const title = $("licenseViewerTitle");
	const viewer = $("licenseViewer");
	if (!box || !title || !viewer) return;
	const request = ++infoDocumentRequest;
	box.hidden = false;
	title.textContent = "Loading " + name + "…";
	viewer.textContent = "";
	try {
		const text = await readInfoDocument(name);
		if (request !== infoDocumentRequest) return;
		title.textContent = name + " · " + text.length.toLocaleString() + " characters";
		viewer.textContent = text;
		if (typeof viewer.scrollIntoView === "function") viewer.scrollIntoView({ block: "nearest" });
	} catch (e) {
		if (request !== infoDocumentRequest) return;
		title.textContent = name;
		viewer.textContent = "Unable to load " + name + ": " + (e && e.message || e);
	}
}

function infoSlotText(m, slot) {
	const s = m.slots || {}, c = m.cards || {};
	const key = "slot" + slot;
	const card = s[key];
	if (slot === "1") {
		if (card === "ssc") return "Super Serial Card (printer mode; 6551 ACIA at $C098-$C09B; firmware ssc.rom)";
		if (card === "snesmax") return "SNES MAX";
		return "Empty";
	}
	if (slot === "2" || slot === "4") {
		if (card === "vera") return "A2VERA" + (m.vera ? ` (${INFO_BOARD_LABELS[m.vera.board] || m.vera.board || "A2VERA"} card)` : "");
		if (card === "mockingboard") return "Mockingboard";
		if (card === "snesmax") return "SNES MAX";
		if (card === "softcard") return "SoftCard Z80 (Z-80 CPU · CP/M)";
		return "Empty";
	}
	if (slot === "3") {
		if (card === "vidhd") return "VidHD (Super Hi-Res video · 320x200 / 640x200)";
		return "Empty";
	}
	if (slot === "5") {
		if (card === "apple-mouse") return "Apple Mouse II (EPROM 342-0270.rom)";
		if (card === "mockingboard") return "Mockingboard";
		return "Empty";
	}
	if (slot === "6") {
		if (card !== "disk-ii") return "Empty";
		const d = c.diskII || {}, drives = [];
		if (d.drive1?.name) drives.push("D1: " + d.drive1.name);
		if (d.drive2?.name) drives.push("D2: " + d.drive2.name);
		return "Disk II" + (drives.length ? " (" + drives.join(", ") + ")" :
			" (no floppy mounted; omitted at boot with --disk-ii off)");
	}
	if (slot === "7") {
		if (card !== "hard-disk-controller") return "Empty";
		const h = c.hardDiskController || {}, bits = [];
		if (h.drive1?.name) bits.push("D1: " + h.drive1.name);
		else bits.push("no HD mounted");
		if (h.drive2?.name) bits.push("D2: " + h.drive2.name + " (ignored; one --hd max)");
		return "Hard Disk Controller (" + bits.join("; ") + ")";
	}
	return "Empty";
}

function updateInfoModal() {
	const body = $("infoModalBody");
	if (!body) return;
	const m = packageManifest;
	const intro = '<p class="info-lead"><strong>A2OS</strong> is a browser-based Apple II emulator package ' +
		'for Apple ][+, Unenhanced //e and Enhanced //e, with optional A2VERA/RBL-A2/VERAQD, VidHD, ' +
		'Z80 SoftCard, Mockingboard, serial, mouse and storage cards. It runs the Apple II CPU, memory ' +
		'and slot cards in WebAssembly directly in this page, with embedded ROM/disk media ' +
		'and browser Save/Load snapshots. No installer is required.</p>';
	let builtRows, hwRows, details = [];
	if (m) {
		const preset = m.hardware?.preset || "unknown";
		const presetLabel = INFO_PRESET_LABELS[preset] || preset;
		const outputs = (m.package?.outputs || []).map((x) => String(x).toUpperCase()).join(", ") || "manifest only";
		builtRows = [
			["Built by", "A2OS-PKGR / build-web v1.0 (package runtime)"],
			["Build profile / preset", `${presetLabel} (${preset})`],
			["Package", `${m.package?.name || "A2OS package"}${m.package?.version ? " v" + m.package.version : ""}`],
			["Generated", m.generatedAt || "unknown"],
			["Manifest schema", m.schema || "a2os.package/v1"],
			["Runtime UI", "A2OS v1.0"]
		];
		const hw = m.hardware || {};
		hwRows = [
			["Preset", `${presetLabel} (${preset})`],
			["Model", `${hw.label || hw.model || "Apple II"} (${hw.cpu || "unknown CPU"})`],
			["Memory", `${hw.memory || "unknown"} · aux ${hw.aux || "unknown"}`],
			["ROMs", (hw.roms || []).join(", ") || "embedded in runtime"],
			["Slot 1", infoSlotText(m, "1")],
			["Slot 2", infoSlotText(m, "2")],
			["Slot 3", infoSlotText(m, "3")],
			["Slot 4", infoSlotText(m, "4")],
			["Slot 5", infoSlotText(m, "5")],
			["Slot 6", infoSlotText(m, "6")],
			["Slot 7", infoSlotText(m, "7")]
		];
		details.push(packageVeraText(m.vera));
		const mbSlots = m.cards?.mockingboard?.slots || [];
		details.push(mbSlots.length
			? `Mockingboard slots ${mbSlots.join("+")} (each card: 2x 6522 VIA + 2x AY-3-8913)`
			: "Mockingboard: none");
		details.push(m.cards?.appleMouse
			? `Apple Mouse: slot ${m.cards.appleMouse.slot} (EPROM ${m.cards.appleMouse.eprom || "342-0270.rom"})`
			: "Apple Mouse: none");
		if (m.slots?.slot3 === "vidhd")
			details.push("VidHD: slot 3 · Super Hi-Res (320x200 / 640x200 · 16 palettes · 4096 colours · aux $2000-$9FFF)");
		const scSlot = m.slots?.slot2 === "softcard" ? 2 : m.slots?.slot4 === "softcard" ? 4 : 0;
		if (scSlot) details.push(`SoftCard Z80: slot ${scSlot} · Z-80 CPU sharing Apple II RAM (CP/M)`);
		const media = [];
		if (m.cards?.diskII?.drive1?.name) media.push("Floppy D1: " + m.cards.diskII.drive1.name);
		if (m.cards?.diskII?.drive2?.name) media.push("Floppy D2: " + m.cards.diskII.drive2.name);
		if (m.cards?.hardDiskController?.drive1?.name) media.push("HD D1: " + m.cards.hardDiskController.drive1.name);
		if (m.cards?.hardDiskController?.drive2?.name) media.push("HD D2: " + m.cards.hardDiskController.drive2.name + " (ignored at runtime)");
		if (m.vera?.sdcard?.name) media.push("SDCard: " + m.vera.sdcard.name);
		details.push(media.length ? "Embedded media: " + media.join("; ") : "Embedded media: none");
		details.push("Default CPU speed: " + (m.package?.defaultSpeedMHz || 1) + " MHz (F9 cycles 1/2/4 MHz)");
		details.push("Hotkey description: " + (String(m.package?.hotkey || "").trim() || "(none)"));
		details.push("Package outputs: " + outputs);
		if (m.assets?.gif?.name) details.push("Cover GIF: " + m.assets.gif.name);
		if (m.assets?.png?.name) details.push("Cover PNG: " + m.assets.png.name);
		if (m.assets?.htmlTemplate?.name) details.push("HTML template: " + m.assets.htmlTemplate.name);
		const notes = [...(m.warnings || []), ...packageDiskErrors].filter(Boolean);
		let html = intro;
		html += '<section class="info-section"><h3>Built from</h3>' + infoKvRows(builtRows) + '</section>';
		html += '<section class="info-section"><h3>Hardware configuration</h3>' + infoKvRows(hwRows) + '</section>';
		html += '<section class="info-section"><h3>Cards & package details</h3>' + infoListItems(details) + '</section>';
		if (notes.length) html += '<section class="info-section"><h3>Notes</h3>' + infoListItems(notes) + '</section>';
		if (m.license || window.A2WEB_LICENSE_BUNDLE) html += infoLicenseSection();
		html += '<section class="info-section info-credits-section"><h3>Credits</h3>' + INFO_CREDITS_HTML + '</section>';
		body.innerHTML = html;
		return;
	}
	/* Standalone custom page: no package manifest. */
	const romCount = [...romBytes.keys()].length;
	const romReady = requiredRomsLoaded();
	const media = [];
	if (disks.hd) media.push("HD: " + disks.hd.name);
	if (disks.floppy1) media.push("Floppy D1: " + disks.floppy1.name);
	if (disks.floppy2) media.push("Floppy D2: " + disks.floppy2.name);
	const floppyDrives = [];
	if (disks.floppy1) floppyDrives.push("D1: " + disks.floppy1.name);
	if (disks.floppy2) floppyDrives.push("D2: " + disks.floppy2.name);
	builtRows = [
		["Built by", "A2OS build-web custom profile v1.0"],
		["Build profile / preset", "custom (general package-creator runtime)"],
		["Package", "None — standalone custom page (no manifest embedded)"],
		["Runtime UI", "A2OS v1.0"],
		["Manifest schema", "n/a"]
	];
	hwRows = [
		["Preset", "Customize (standalone default runtime)"],
		["Model", "Apple //e (Enhanced) (65C02)"],
		["Memory", "128 KB · aux 64K"],
		["ROMs", `${romCount} loaded${romReady ? "" : " (incomplete)"}`],
		["Slot 1", "Empty"],
		["Slot 2", "A2VERA (default runtime)"],
		["Slot 3", "Empty"],
		["Slot 4", "Empty"],
		["Slot 5", "Apple Mouse II (default runtime)"],
		["Slot 6", "Disk II" + (floppyDrives.length ? " (" + floppyDrives.join(", ") + ")" : " (no floppy selected)")],
		["Slot 7", "Hard Disk Controller (" + (disks.hd ? "D1: " + disks.hd.name : "no HD selected") + ")"]
	];
	details.push("Default CPU speed: 1 MHz initially (F9 cycles 1/2/4 MHz)");
	details.push("Selected media: " + (media.length ? media.join("; ") : "none yet"));
	details.push("Standalone custom page: choose ROM files and optional disk images in MEDIA, then press Boot.");
	let html = intro;
	html += '<section class="info-section"><h3>Built from</h3>' + infoKvRows(builtRows) + '</section>';
	html += '<section class="info-section"><h3>Hardware configuration</h3>' + infoKvRows(hwRows) + '</section>';
	html += '<section class="info-section"><h3>Cards & package details</h3>' + infoListItems(details) + '</section>';
	html += '<section class="info-section info-credits-section"><h3>Credits</h3>' + INFO_CREDITS_HTML + '</section>';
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

/* -------------------------------------------------------------------- audio */
/* A small source-rate ring in plain JS, filled by a2web_audio_take() once per
 * frame and drained by a ScriptProcessorNode callback at the device rate.
 * ScriptProcessor is used on purpose: a blob: worklet module cannot be loaded
 * from a file:// page (opaque origin).  The ring resamples 48,828.125 Hz
 * linearly to the AudioContext rate and only starts playing after ~4,096 source
 * frames (about 84 ms) are queued. */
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
		if (!AC) throw new Error("Web Audio is not supported");
		audioCtx = new AC({ latencyHint: "interactive" });
		if (typeof audioCtx.createScriptProcessor !== "function")
			throw new Error("this browser has no ScriptProcessorNode");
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
		setEmulatorControlsEnabled(true);
		if (packageManifest) updatePrintoutButton(packageManifest);
		requestAnimationFrame(() => loadingOverlay.classList.add("hidden"));
		updateMediaUI();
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
const emuButtons = [btnSave, btnLoad, btnMute, btnWarp, btnPause, btnReset, btnReboot];

function setEmulatorControlsEnabled(on) {
	for (const b of emuButtons) b.disabled = !on;
}

function updatePauseState() {
	if (module && module._a2web_set_paused)
		module._a2web_set_paused((userPaused || document.hidden) ? 1 : 0);
	btnPause.classList.toggle("active", userPaused);
	btnPause.textContent = userPaused ? "▶ Resume" : "⏸ Pause";
	statusEl.classList.toggle("paused", userPaused || document.hidden);
}

function togglePause() {
	if (!booted) return;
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
	if (!booted) return;
	if (module && module._a2web_reset) module._a2web_reset();
}

function rebootEmu() {
	if (!booted) return;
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
	const raw = (typeof packageManifest !== "undefined" && packageManifest?.package?.name)
		? packageManifest.package.name : "A2OS";
	const stem = String(raw || "A2OS").trim()
		.replace(/[\\/:*?"<>|]+/g, "_")
		.replace(/\s+/g, "_")
		.replace(/^_+|_+$/g, "");
	return stem || "A2OS";
}
function printoutName() { return stateSaveStem() + ".prn"; }
function printerSize() {
	if (!module || !module._a2web_printer_size) return 0;
	return module._a2web_printer_size();
}
function printerBytes() {
	const n = printerSize();
	if (!n) return new Uint8Array(0);
	const ptr = module._a2web_printer_buffer();
	return module.HEAPU8.slice(ptr, ptr + n);
}
function downloadPrintout() {
	if (!booted || !module) return null;
	try {
		const bytes = printerBytes();
		const blob = new Blob([bytes], { type: "application/octet-stream" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		const name = printoutName();
		a.href = url; a.download = name; a.style.display = "none";
		document.body.appendChild(a); a.click(); a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 10000);
		if (window.A2WebState) window.A2WebState.lastAction = "printout";
		statusText.textContent = bytes.length ? `Printout saved (${bytes.length} bytes)` : "Printout is empty";
		return { name, size: bytes.length };
	} catch (e) {
		console.error("[a2web] printout download failed:", e);
		statusText.textContent = "Printout failed";
		return null;
	}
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
		const bytes = await fileBytes(file);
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
function veraFeatureLabel() {
	const v = packageManifest && packageManifest.vera;
	if (!v) return "PSG + PCM + YM2151";
	if (v.board === "rbl") return "PSG + PCM · no YM2151";
	if (v.board === "veraqd") return "QuickDraw · 1bpp · no audio";
	return v.ym2151 ? "PSG + PCM + YM2151" : "PSG + PCM · YM2151 off";
}

function updateMonitorWidths() {
	const [, , alw] = appleSurfaceSize();
	const aw = Math.round(alw * appleZoom);
	const effectiveVera = (appleZoom === 1 && veraPixels === 320) ? alw : veraPixels;
	applePanel.style.setProperty("--screen-w", aw + "px");
	veraPanel.style.setProperty("--screen-w", effectiveVera + "px");
	veraPanel.classList.toggle("compact-head", effectiveVera < 420);
	if (veraMeta) {
		const vh = Math.round(effectiveVera * (VERA_H / VERA_W));
		veraMeta.textContent = `${effectiveVera}×${vh} · ${veraFeatureLabel()}`;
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

/* --------------------------------------------------------------- media setup */
function requiredRomsLoaded() {
	return ROM_SPECS.filter((spec) => spec.required).every((spec) => romBytes.has(spec.name));
}

function mediaLabelForDisk(key, disk) {
	if (!disk) return "None — optional";
	return disk.name + " · " + formatBytes(disk.bytes.length);
}

function updateMediaUI() {
	/* ROM checklist */
	romList.replaceChildren();
	let loadedRequired = 0;
	for (const spec of ROM_SPECS) {
		const isLoaded = romBytes.has(spec.name);
		if (isLoaded && spec.required) loadedRequired++;
		const row = document.createElement("div");
		row.className = "rom-row " + (isLoaded ? "loaded" : "missing") + (spec.required ? " required" : "");
		const mark = document.createElement("span");
		mark.className = "rom-mark";
		mark.textContent = isLoaded ? "✓" : "○";
		const name = document.createElement("span");
		name.className = "rom-name";
		name.textContent = spec.name;
		const detail = document.createElement("span");
		detail.className = "rom-detail";
		detail.textContent = `${spec.detail} · ${formatBytes(spec.size)}`;
		const state = document.createElement("span");
		state.className = "rom-state";
		state.textContent = isLoaded ? "loaded" : (spec.required ? "missing" : "optional");
		row.append(mark, name, detail, state);
		romList.appendChild(row);
	}
	romStatus.textContent = `${loadedRequired} / ${REQUIRED_ROM_COUNT} required`;
	romMessage.textContent = romErrors.join("; ");

	/* disk slots */
	for (const slot of DISKS) {
		const disk = disks[slot.key];
		slot.nameEl.textContent = mediaLabelForDisk(slot.key, disk);
		slot.nameEl.classList.toggle("loaded", !!disk);
		slot.clearBtn.disabled = mediaLocked || booted || !disk;
		slot.chooseBtn.disabled = mediaLocked || booted || !moduleReady;
	}
	diskMessage.textContent = diskError;

	const locked = mediaLocked || booted;
	btnChooseRoms.disabled = locked || !moduleReady;
	btnBoot.disabled = !moduleReady || locked || !requiredRomsLoaded();
	btnBoot.textContent = booted ? "▶ Running" : (mediaLocked ? "… Booting" : "▶ Boot");
}

async function handleRomFiles(files) {
	const errors = [];
	for (const file of files) {
		const spec = ROM_BY_NAME.get(file.name.trim().toLowerCase());
		if (!spec) {
			errors.push(`${file.name}: not a recognized ROM filename for this machine`);
			continue;
		}
		if (file.size !== spec.size) {
			errors.push(`${file.name}: expected ${spec.size} bytes, got ${file.size}`);
			continue;
		}
		try {
			romBytes.set(spec.name, await fileBytes(file));
		} catch (e) {
			errors.push(`${file.name}: ${e && e.message || e}`);
		}
	}
	romErrors = errors;
	updateMediaUI();
}

async function handleDiskFile(key, file) {
	if (!file) {
		disks[key] = null;
		diskError = "";
		updateMediaUI();
		return;
	}
	try {
		const bytes = await fileBytes(file);
		if (bytes.length === 0) throw new Error("the image is empty");
		let ext = "";
		if (key !== "hd") {
			ext = extensionOf(file.name);
			if (!FLOPPY_EXTS.has(ext))
				throw new Error("a floppy image must use .dsk, .do, .po or .nib");
			if (!FLOPPY_BYTES.has(bytes.length))
				throw new Error(`floppy image must be 143360 or 232960 bytes (got ${bytes.length})`);
		}
		disks[key] = { name: file.name, bytes, ext };
		diskError = "";
	} catch (e) {
		/* keep the previous valid selection when the new pick is rejected */
		diskError = `${file.name}: ${e && e.message || e}`;
	}
	updateMediaUI();
}

function wireMediaInputs() {
	btnChooseRoms.addEventListener("click", () => {
		if (btnChooseRoms.disabled) return;
		romInput.value = "";
		romInput.click();
	});
	romInput.addEventListener("change", async (e) => {
		const files = Array.from(e.target.files || []);
		if (!files.length) return;
		e.target.value = "";
		await handleRomFiles(files);
	});

	for (const slot of DISKS) {
		slot.chooseBtn.addEventListener("click", () => {
			if (slot.chooseBtn.disabled) return;
			slot.input.value = "";
			slot.input.click();
		});
		slot.input.addEventListener("change", async (e) => {
			const file = (e.target.files && e.target.files[0]) || null;
			if (!file) return;      /* cancel/empty event: keep the current mount */
			e.target.value = "";
			await handleDiskFile(slot.key, file);
		});
		slot.clearBtn.addEventListener("click", () => {
			if (slot.clearBtn.disabled) return;
			disks[slot.key] = null;
			slot.input.value = "";
			diskError = "";
			updateMediaUI();
		});
	}
}

function installSelectedMedia(Mod) {
	const FS = Mod.FS;
	if (!FS) throw new Error("Emscripten FS is not exported");
	for (const dir of ["/rom", "/media", "/assets"]) {
		try { FS.mkdir(dir); } catch (e) { /* maybe exists */ }
	}
	for (const spec of ROM_SPECS) {
		const bytes = romBytes.get(spec.name);
		if (bytes) fsWriteFile(Mod, "/rom/" + spec.name, bytes);
	}
	if (packageFonts.normal) fsWriteFile(Mod, "/assets/font-normal.bmp", packageFonts.normal);
	if (packageFonts.reverse) fsWriteFile(Mod, "/assets/font-reverse.bmp", packageFonts.reverse);
	if (disks.hd) fsWriteFile(Mod, "/media/harddisk.hdv", disks.hd.bytes);
	if (disks.floppy1) fsWriteFile(Mod, "/media/floppy1" + disks.floppy1.ext, disks.floppy1.bytes);
	if (disks.floppy2) fsWriteFile(Mod, "/media/floppy2" + disks.floppy2.ext, disks.floppy2.bytes);
	if (packageSdcard) fsWriteFile(Mod, "/media/sdcard.img", packageSdcard.bytes);
	if (packageSscRom) fsWriteFile(Mod, "/rom/ssc.rom", packageSscRom);
	fsWriteFile(Mod, "/nsc-clock.txt", new TextEncoder().encode(localClockString()));
}

function bootArgs() {
	const args = [];
	const model = packageManifest?.hardware?.model || "iiee";
	const aux = packageManifest?.hardware?.aux || "64K";
	args.push("--model", model, "--aux", aux, "--speed", String(speedMHz));
	if (packageManifest) {
		const slots = packageManifest.slots || {};
		args.push("--mouse", String(slots.slot5 === "apple-mouse" ? 5 : 0));
		const v = packageManifest.vera;
		if (v) {
			args.push("--vera-slot", String(v.slot ?? 2));
			if (v.board === "rbl") args.push("--vera-card", "rbl");
			else if (v.board === "veraqd") args.push("--veraqd");
			if (v.board === "a2vera") args.push("--ym", v.ym2151 ? "on" : "off");
			else args.push("--ym", "off");
			if (v.renderer) args.push("--vera-renderer", v.renderer);
			args.push("--vera-irq", v.irq === false ? "off" : "on");
			if (packageSdcard) args.push("--sdcard", "/media/sdcard.img");
		} else {
			args.push("--vera-slot", "0", "--ym", "off");
		}
		if (slots.slot1 === "snesmax") args.push("--snesmax", "1");
		else if (slots.slot4 === "snesmax") args.push("--snesmax", "4");
		if (slots.slot3 === "vidhd") args.push("--vidhd");
		if (slots.slot2 === "softcard") args.push("--softcard", "2");
		else if (slots.slot4 === "softcard") args.push("--softcard", "4");
		if (slots.slot1 === "ssc") args.push("--ssc", "1");
		if (slots.slot4 === "mockingboard") args.push("--mockingboard", "4");
		if (slots.slot5 === "mockingboard") args.push("--mockingboard", "5");
	} else {
		args.push("--mouse", "5", "--vera-slot", "2");
	}
	/* A packaged runtime has no interactive media picker (MEDIA panel hidden).
	 * Slot 6 Disk II is only useful when a floppy image is actually embedded;
	 * passing an empty Disk II card made ProDOS 8 v1.2/Ultima V boot fail when
	 * booting from the slot-7 hard disk.  Omit the empty card; keep it when a
	 * floppy D1/D2 is present. */
	const diskII = !packageManifest ||
		(packageManifest.slots?.slot6 === "disk-ii" && !!(disks.floppy1 || disks.floppy2));
	const hdc = !packageManifest || packageManifest.slots?.slot7 === "hard-disk-controller";
	if (hdc && disks.hd) args.push("--hd", "/media/harddisk.hdv");
	if (!diskII) args.push("--disk-ii", "off");
	if (diskII && disks.floppy1) args.push("--disk1", "/media/floppy1" + disks.floppy1.ext);
	if (diskII && disks.floppy2) args.push("--disk2", "/media/floppy2" + disks.floppy2.ext);
	return args;
}

async function bootMachine() {
	if (!moduleReady || !module || mediaLocked || booted || !requiredRomsLoaded()) return;
	mediaLocked = true;
	diskError = "";
	updateMediaUI();
	statusText.textContent = "Booting…";
	try {
		installSelectedMedia(module);
		await nextPaint();
		const rc = module.callMain(bootArgs());
		if (typeof rc === "number" && rc !== 0)
			throw new Error("a2web main() returned " + rc + "; check the browser console for the ROM/media error.");
		updateMediaUI();
	} catch (e) {
		console.error(e);
		mediaLocked = false;
		updateMediaUI();
		statusText.textContent = "Boot failed";
		showError("Unable to boot A2OS", e);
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

function wireButtons() {
	$("btnInfo").addEventListener("click", openInfoModal);
	$("infoModalClose").addEventListener("click", closeInfoModal);
	$("infoModal").addEventListener("click", (e) => {
		if (e.target === $("infoModal")) closeInfoModal();
	});
	$("infoModalBody").addEventListener("click", (e) => {
		const btn = e.target && e.target.closest ? e.target.closest("button[data-info-doc]") : null;
		if (!btn) return;
		showInfoDocument(btn.getAttribute("data-info-doc"));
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
	btnBoot.addEventListener("click", bootMachine);
	for (const b of appleSizeBtns)
		b.addEventListener("click", () => setAppleZoom(b.dataset.appleZoom));
	for (const b of veraSizeBtns)
		b.addEventListener("click", () => setVeraSize(b.dataset.veraSize));
	document.addEventListener("fullscreenchange", updateFullscreenUI);
	wireMediaInputs();
}
loadTheme();
wireButtons();
setAppleZoom(2.5);   /* default: Apple II 280x192 at 2.5x = 700x480 */
setVeraSize(640);    /* default: VERA 640x480 */
updateSpeedUI();     /* default: CPU Speed 1MHz */
setEmulatorControlsEnabled(false);
updateMediaUI();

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
	if (e.code === "F9" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) cycleSpeed(); return; }
	if (e.code === "F10" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) togglePause(); return; }
	if (e.code === "F11" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) resetEmu(); return; }
	if (e.code === "F12" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) rebootEmu(); return; }
	if (e.code === "F2" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) saveState(); return; }
	if (e.code === "F3" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) requestLoadState(); return; }
	if (e.code === "F4" && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); if (booted) toggleMute(); return; }

	if (e.code === "Tab") { e.preventDefault(); return; }   /* Tab is not an Apple II key; keep page focus */
	/* lock Ctrl/Alt/Meta chords for the Apple II (Ctrl+P, Open-Apple+Q, ...);
	   preventDefault stops browser shortcuts/dialogs. */
	e.preventDefault();
	if (!module || !booted) return;

	sendKey(e.code, true, e);
	if (!MODIFIER_CODES.has(e.code)) {
		pressed.add(e.code);
		module._a2web_anykey(1);
	}
}

function onKeyUp(e) {
	if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
	if (infoSuppressKeyUp) { infoSuppressKeyUp = false; return; }
	if (!$("infoModal").hidden) return;
	if (module && booted) {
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
	if (module && booted) {
		module._a2web_anykey(0);
		module.ccall("a2web_key", null, ["string", "number", "number", "number", "number"], ["", 0, 0, 0, 0]);
		module._a2web_mouse_button(0);
	}
});

/* -------------------------------------------------------------------- mouse */
/* Both canvases map the host pointer position to the screen's pixel grid and
 * use the AppleMouse II card's absolute mode (mouse_move_abs): its clamp
 * window follows the pointer, so the guest's software cursor sits under the
 * host pointer instead of drifting from a relative-motion origin. */
function bindCanvas(canvas, w, h) {
	let captured = false;

	const inRect = (e) => {
		const r = canvas.getBoundingClientRect();
		return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
	};

	const moveMouse = (e) => {
		if (!module || !booted) return;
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
		if (module && booted) moveMouse(e);
	});
	canvas.addEventListener("pointerdown", (e) => {
		if (e.pointerType === "mouse" && e.button !== 0) return;
		userGestureOccurred = true;
		resumeAudio();
		if (!module || !booted) return;
		try { canvas.setPointerCapture(e.pointerId); captured = true; } catch (err) { captured = false; }
		moveMouse(e);
		module._a2web_mouse_button(1);
		e.preventDefault();
	});
	canvas.addEventListener("pointermove", (e) => {
		if (module && booted && (captured || inRect(e))) moveMouse(e);
	});
	const release = (e) => {
		if (captured) {
			try { canvas.releasePointerCapture(e.pointerId); } catch (err) {}
			captured = false;
		}
		if (module && booted) module._a2web_mouse_button(0);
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
	if (module && booted) updatePauseState();
	if (!audioCtx) return;
	if (document.hidden) {
		audioCtx.suspend().catch(() => {});
	} else {
		audioReset();
		audioGateClosed = true;
		audioCtx.resume().catch(() => {});
	}
});

/* --------------------------------------------------------------- module load */
async function loadModule() {
	try {
		setLoad("Loading a2web.js + a2web.wasm…");
		await nextPaint();
		if (typeof createA2Web !== "function")
			throw new Error("a2web.js did not define createA2Web (missing or failed to load)");
		const options = {
			print: (s) => { if (s) console.log("[a2web]", s); },
			printErr: (s) => { if (s) console.warn("[a2web]", s); }
		};
		let wasmBytes = null;
		if (typeof window.A2WEB_WASM_BASE64 === "string" && window.A2WEB_WASM_BASE64) {
			wasmBytes = decodeBase64ToBytes(window.A2WEB_WASM_BASE64);
		} else if (externalFileMap) {
			const wasmFile = externalFileMap.get("wasm/a2web.wasm");
			if (!wasmFile) throw new Error("wasm/a2web.wasm: not found in the selected package folder");
			wasmBytes = new Uint8Array(await wasmFile.arrayBuffer());
		}
		if (wasmBytes) {
			options.instantiateWasm = (imports, successCallback) => {
				WebAssembly.instantiate(wasmBytes, imports)
					.then((result) => successCallback(result.instance))
					.catch((err) => console.error("[a2web] packaged wasm instantiate failed:", err));
				return {};
			};
		}
		const Mod = await createA2Web(options);
		module = Mod;
		setupDisplays(Mod);
		moduleReady = true;
		requestAnimationFrame(() => loadingOverlay.classList.add("hidden"));
		updateMediaUI();
		/* A packaged runtime is click-and-play: embedded ROMs/media load and the
		 * machine boots without the recipient picking files or pressing Boot. */
		if (packageManifest && requiredRomsLoaded() && !booted && !mediaLocked)
			bootMachine();
	} catch (e) {
		console.error(e);
		moduleReady = false;
		showError("Unable to start A2OS", e);
	}
}

window.A2WebState = {
	saveName: stateSaveStem,
	printoutName: printoutName,
	printoutSize: printerSize,
	downloadPrintout: downloadPrintout,
	save: saveState,
	loadFile: loadStateFile,
	lastSaved: null,
	lastLoaded: null,
	lastSavedBase64: null,
	lastAction: null
};
async function startRuntime() {
	if (runtimeStarted) return;
	runtimeStarted = true;
	errorOverlay.classList.add("hidden");
	loadingOverlay.classList.remove("hidden");
	try { await loadPackageRuntime(); }
	catch (e) {
		runtimeStarted = false;
		console.error(e);
		if (externalRuntimeNeedsFolder())
			showFileProtocolHelp("Could not read the package manifest from that folder: " + (e.message || e));
		else
			showError("Unable to load A2OS package", e);
		return;
	}
	await loadModule();
}

initAudio();
if (externalRuntimeNeedsFolder())
	showFileProtocolHelp();
else
	startRuntime();
