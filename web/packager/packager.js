"use strict";
/* packager.js -- A2OS Packager web UI.
 *
 * The page is a front-end configurator: it collects the hardware, slot, VERA
 * and package-creation options, validates them, and assembles a package
 * recipe (a JSON manifest; optionally a ZIP bundle with manifest + README +
 * the selected assets).  Final emulator binaries (HTML/GIF/ZIP polyglot, ROM
 * embedding, Emscripten build) are left to the packager backend. */

const $ = (id) => {
	const el = document.getElementById(id);
	if (!el) throw new Error("packager: missing #" + id);
	return el;
};
function el(tag, className, text) {
	const e = document.createElement(tag);
	if (className) e.className = className;
	if (text !== undefined) e.textContent = text;
	return e;
}

const MODEL_INFO = {
	"ii+": {
		label: "Apple ][+",
		cpu: "6502",
		romDisplay: "appleII+.rom",
		roms: ["appleII+.rom", "diskII.rom"]
	},
	"iie": {
		label: "Apple //e (Unenhanced)",
		cpu: "6502",
		romDisplay: "342-0134/0135/0133",
		roms: ["diskII.rom", "342-0134.rom", "342-0135.rom", "342-0133.rom"]
	},
	"iiee": {
		label: "Apple //e (Enhanced)",
		cpu: "65C02",
		romDisplay: "342-0303/0304/0265",
		roms: ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom"]
	}
};

const MEMORY_IIE = [
	{ value: "128", label: "128 KB", detail: "64K aux (extended 80-col)", aux: "64K" },
	{ value: "512", label: "512 KB", detail: "512K aux RAM card", aux: "512K" },
	{ value: "1024", label: "1 MB", detail: "1M aux", aux: "1M" },
	{ value: "4096", label: "4 MB", detail: "4M aux", aux: "4M" },
	{ value: "8192", label: "8 MB", detail: "8M aux (RamWorks)", aux: "8M" },
	{ value: "ram2e", label: "8 MB RAM2E II", detail: "RAM2E II 8 MB + commands", aux: "RAM2E" }
];
const MEMORY_BY_MODEL = {
	"ii+": [{ value: "64", label: "64 KB", detail: "built-in, no aux slot", aux: "0" }],
	"iie": MEMORY_IIE,
	"iiee": MEMORY_IIE
};

const SLOTS = ["1", "2", "3", "4", "5", "6", "7"];
const SLOT_OPTIONS = {
	"1": [
		{ value: "none", label: "None" },
		{ value: "ssc", label: "Super Serial Card (printer)" },
		{ value: "snesmax", label: "SNES MAX" }
	],
	"2": [
		{ value: "none", label: "None" },
		{ value: "vera", label: "A2VERA" },
		{ value: "softcard", label: "SoftCard Z80" }
	],
	"3": [{ value: "none", label: "None" }, { value: "vidhd", label: "VidHD (SHR)" }],
	"4": [
		{ value: "none", label: "None" },
		{ value: "vera", label: "A2VERA" },
		{ value: "mockingboard", label: "Mockingboard" },
		{ value: "snesmax", label: "SNES MAX" },
		{ value: "softcard", label: "SoftCard Z80" }
	],
	"5": [
		{ value: "none", label: "None" },
		{ value: "apple-mouse", label: "Apple Mouse II" },
		{ value: "mockingboard", label: "Mockingboard" }
	],
	"6": [{ value: "none", label: "None" }, { value: "disk-ii", label: "Disk II" }],
	"7": [{ value: "none", label: "None" }, { value: "hard-disk-controller", label: "Hard Disk Controller" }]
};
const SLOT_LABELS = {
	none: "Empty",
	vera: "A2VERA",
	ssc: "Super Serial Card",
	mockingboard: "Mockingboard",
	snesmax: "SNES MAX",
	"apple-mouse": "Apple Mouse II",
	"disk-ii": "Disk II",
	"hard-disk-controller": "Hard Disk Controller",
	vidhd: "VidHD",
	softcard: "SoftCard Z80"
};
const VERA_BOARD_LABELS = { a2vera: "A2VERA", rbl: "RBL-A2", veraqd: "VERAQD" };
const PRESETS = {
	custom: {
		label: "Customize",
		hint: "Customize base: Apple //e (Enhanced) Â· 128 KB Â· VERA slot 2 Â· Mockingboard slot 4 Â· Apple Mouse slot 5 Â· Disk II slot 6 Â· Hard Disk Controller slot 7. Edit any hardware, slot or VERA option freely.",
		model: "iiee",
		memory: "128",
		slots: {
			slot1: "none",
			slot2: "vera",
			slot3: "none",
			slot4: "mockingboard",
			slot5: "apple-mouse",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: { board: "a2vera", ym2151: true, ym2151Prev: true, renderer: "auto", irq: true }
	},
	a2: {
		label: "Sample A2 Title",
		hint: "Sample A2 Title (Ultima V example): Apple //e (Enhanced) Â· 128 KB Â· Mockingboard slots 4+5 Â· no VERA Â· Disk II slot 6 Â· Hard Disk Controller slot 7.",
		model: "iiee",
		memory: "128",
		slots: {
			slot1: "none",
			slot2: "none",
			slot3: "none",
			slot4: "mockingboard",
			slot5: "mockingboard",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: { board: "a2vera", ym2151: true, ym2151Prev: true, renderer: "auto", irq: true }
	},
	a2vidhd: {
		label: "Sample A2 VidHD Title",
		hint: "Sample A2 VidHD Title (Total Replay example): Apple //e (Enhanced) · 128 KB · VidHD slot 3 · SNES MAX slot 1 · Mockingboard slot 4 · Apple Mouse slot 5 · no VERA · Disk II slot 6 · Hard Disk Controller slot 7.",
		model: "iiee",
		memory: "128",
		slots: {
			slot1: "snesmax",
			slot2: "none",
			slot3: "vidhd",
			slot4: "mockingboard",
			slot5: "apple-mouse",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: { board: "a2vera", ym2151: true, ym2151Prev: true, renderer: "auto", irq: true }
	},
	a2cpm: {
		label: "Sample A2 CP/M Title",
		hint: "Sample A2 CP/M Title (CP/M + ZORK example): Apple //e (Enhanced) · 128 KB · SoftCard Z80 slot 2 · slot 4 none · slot 5 none · no VERA · Disk II slot 6 · Hard Disk Controller slot 7.",
		model: "iiee",
		memory: "128",
		slots: {
			slot1: "none",
			slot2: "softcard",
			slot3: "none",
			slot4: "none",
			slot5: "none",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: { board: "a2vera", ym2151: true, ym2151Prev: true, renderer: "auto", irq: true }
	},
	a2vera: {
		label: "Sample A2VERA Title",
		hint: "Sample A2VERA Title (BEVERAGE example): Apple //e (Enhanced) Â· 128 KB Â· VERA slot 2 Â· slot 4 none Â· Apple Mouse slot 5 Â· Disk II slot 6 Â· Hard Disk Controller slot 7.",
		model: "iiee",
		memory: "128",
		slots: {
			slot1: "none",
			slot2: "vera",
			slot3: "none",
			slot4: "none",
			slot5: "apple-mouse",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: { board: "a2vera", ym2151: true, ym2151Prev: true, renderer: "auto", irq: true }
	}
};
const FORMATS = ["gif", "png", "html", "zip"];
const FORMAT_LABELS = { gif: "GIF", png: "PNG", html: "HTML", zip: "ZIP" };
const FLOPPY_EXTS = new Set([".dsk", ".do", ".po", ".nib"]);

/* License/notice bundle shipped at the repo root and copied into every
 * generated package: ZIP outputs carry these files verbatim, while standalone
 * HTML/GIF/PNG outputs embed them in window.A2WEB_LICENSE_BUNDLE and expose
 * them through the runtime Info dialog. */
const LICENSE_BUNDLE_SCHEMA = "a2os.license-bundle/v1";
const LICENSE_BUNDLE_FILES = [
	"LICENSE",
	"NOTICE",
	"SBOM.md",
	"licenses/Reinette-II-plus-MIT.txt",
	"licenses/Puce6502-MIT.txt",
	"licenses/X16-Emulator-BSD-2-Clause.txt",
	"licenses/VERA_ATARI_PBI-BSD-2-Clause.txt",
	"licenses/GPL-2.0.txt",
	"licenses/Vera-Module-RBL-A2-GPL-3.0.txt",
	"licenses/Apple2TS-MIT.txt",
	"licenses/MouseInterface-MIT.txt",
	"licenses/ymfm-BSD-3-Clause.txt",
	"licenses/Emscripten-LICENSE.txt",
	"licenses/AppleWin-GPL-2.0.txt",
	"licenses/RetroBIOS-MIT.txt"
];

function initialState() {
	const base = PRESETS.custom;
	return {
		hardware: { preset: "custom", model: base.model, memory: base.memory },
		slots: { ...base.slots },
		vera: {
			board: base.vera.board,
			ym2151: base.vera.ym2151,
			ym2151Prev: base.vera.ym2151Prev,
			renderer: base.vera.renderer,
			irq: base.vera.irq,
			sdcard: null
		},
		disks: { floppy1: null, floppy2: null, hardDisk: null, hardDisk2: null },
		package: {
			name: "A2OS_Customer_Package",
			version: "1.0.0",
			hotkey: "",
			sdlVersion: "v2",
			defaultSpeedMHz: "1",
			createFiles: { gif: false, png: false, html: true, zip: true },
			assets: { gif: null, png: null, htmlTemplate: null },
			zipEmbedAssets: true,
			zipCompression: "deflate"
		}
	};
}

let state = initialState();
let busy = false;
let lastPackage = null;
let resultUrls = [];
let memorySelectModel = null;
const encoder = new TextEncoder();
const templateAssets = { gif: null, png: null };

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

/* ------------------------------------------------------------------ helpers */
function formatBytes(n) {
	if (n >= 1048576) return (n / 1048576).toFixed(n % 1048576 ? 2 : 0) + " MiB";
	if (n >= 1024) return (n / 1024).toFixed(n % 1024 ? 1 : 0) + " KiB";
	return n + " B";
}
function extensionOf(name) {
	const dot = name.lastIndexOf(".");
	return dot >= 0 ? name.slice(dot).toLowerCase() : "";
}
function packageNameFromDiskFile(name) {
	const ext = extensionOf(name);
	const stem = (ext ? name.slice(0, -ext.length) : name).trim();
	return (stem || name).slice(0, 80);
}
function slugify(name) {
	/* Preserve the user's package name (and case) for output filenames; spaces
	   and unsafe characters become underscores. */
	const s = String(name || "").trim().normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.replace(/[^\p{L}\p{N}._-]+/gu, "_")
		.replace(/_+/g, "_")
		.replace(/^[._-]+|[._-]+$/g, "")
		.slice(0, 80);
	return s || "A2OS_Package";
}
function getVeraSlot() {
	if (state.slots.slot2 === "vera") return 2;
	if (state.slots.slot4 === "vera") return 4;
	return 0;
}
function getMemoryOptions(model) { return MEMORY_BY_MODEL[model] || []; }
function memoryInfo(model, value) {
	const opts = getMemoryOptions(model);
	return opts.find((o) => o.value === value) || opts[0];
}
function initTemplateAssets() {
	const lib = window.A2OSPackagerTemplates || {};
	let loaded = 0;
	for (const kind of ["gif", "png"]) {
		const t = lib[kind];
		if (!t || typeof t.base64 !== "string") continue;
		const bytes = decodeBase64ToBytes(t.base64);
		const mime = t.mime || (kind === "gif" ? "image/gif" : "image/png");
		const blob = new Blob([bytes], { type: mime });
		templateAssets[kind] = {
			template: true,
			builtin: true,
			file: { name: t.name || `a2os-template.${kind}`, size: bytes.length, type: mime },
			bytes,
			url: URL.createObjectURL(blob),
			width: t.width,
			height: t.height,
			frames: t.frames || 1
		};
		loaded++;
	}
	return loaded === 2;
}
function reloadTemplateBundle() {
	/* A browser cache left over from before the A2OS rename can supply an old
	 * packager-templates.js whose global name no longer matches this script. */
	const url = new URL("packager-templates.js", location.href);
	if (location.protocol !== "file:") url.searchParams.set("refresh", String(Date.now()));
	const script = document.createElement("script");
	script.src = url.href;
	script.onload = () => {
		initTemplateAssets();
		updateUI();
	};
	script.onerror = () => console.error("[packager] built-in template bundle failed to reload");
	document.head.appendChild(script);
}
function effectiveImageAsset(kind) {
	return state.package.assets[kind] || templateAssets[kind] || null;
}
function assetInfo(asset) {
	if (!asset) return null;
	const f = asset.file;
	const info = {
		name: f.name,
		size: f.size,
		extension: extensionOf(f.name)
	};
	if (f.type) info.type = f.type;
	if (asset.width) info.width = asset.width;
	if (asset.height) info.height = asset.height;
	if (asset.builtin) info.builtin = true;
	if (asset.frames) info.frames = asset.frames;
	return info;
}
function outputFormats() {
	return FORMATS.filter((f) => state.package.createFiles[f]);
}

/* -------------------------------------------------------------- validation */
function collectErrors() {
	const errors = [];
	const model = state.hardware.model;
	if (!MODEL_INFO[model]) errors.push({ message: "Choose an Apple II model.", targetId: "modelLabel" });
	const memOk = getMemoryOptions(model).some((o) => o.value === state.hardware.memory);
	if (!memOk) errors.push({ message: "Choose a memory option valid for this model.", targetId: "memorySelect" });
	if (state.slots.slot2 === "vera" && state.slots.slot4 === "vera")
		errors.push({ message: "VERA cannot be in slot 2 and slot 4 at the same time.", targetId: "slot4Card" });
	if (state.slots.slot3 === "vidhd" && state.hardware.model === "ii+")
		errors.push({ message: "VidHD Super Hi-Res needs aux memory; choose a //e model with 128 KB memory (64 KB aux card).", targetId: "slot3Card" });
	if (!state.package.name.trim())
		errors.push({ message: "Package name is required.", targetId: "packageName" });
	if (!state.package.version.trim())
		errors.push({ message: "Package version is required.", targetId: "packageVersion" });
	if (!outputFormats().length)
		errors.push({ message: "Select at least one Create File format.", targetId: "createFileGrid" });
	if (state.package.createFiles.gif && !effectiveImageAsset("gif"))
		errors.push({ message: "GIF is checked — the built-in GIF template is unavailable; choose a GIF file or uncheck GIF.", targetId: "gifFields" });
	if (state.package.createFiles.png && !effectiveImageAsset("png"))
		errors.push({ message: "PNG is checked — the built-in PNG template is unavailable; choose a PNG file or uncheck PNG.", targetId: "pngFields" });
	if (state.package.createFiles.gif && state.package.assets.gif &&
		extensionOf(state.package.assets.gif.file.name) !== ".gif")
		errors.push({ message: "GIF File must be a .gif image.", targetId: "gifFields" });
	if (state.package.createFiles.png && state.package.assets.png &&
		extensionOf(state.package.assets.png.file.name) !== ".png")
		errors.push({ message: "PNG File must be a .png image.", targetId: "pngFields" });
	return errors;
}

function collectWarnings() {
	const warnings = [];
	if (state.package.sdlVersion === "v3")
		warnings.push("SDL3 is experimental; the current a2emu-vera Makefile builds with SDL2.");
	if (state.hardware.memory === "ram2e")
		warnings.push("RAM2E II settings (ram2e.nvm) are not persisted by the web frontend; --aux RAM2E itself is supported.");
	if (state.slots.slot7 === "hard-disk-controller" && state.disks.hardDisk2)
		warnings.push("Hard Disk Image D2 needs backend support; the current a2web exposes only one slot-7 --hd image (D1).");
	return warnings;
}

/* --------------------------------------------------------- UI sync / render */
function populateMemorySelect() {
	const sel = $("memorySelect");
	const opts = getMemoryOptions(state.hardware.model);
	if (!opts.some((o) => o.value === state.hardware.memory)) state.hardware.memory = opts[0].value;
	sel.replaceChildren();
	for (const o of opts) {
		const opt = document.createElement("option");
		opt.value = o.value;
		opt.textContent = `${o.label} — ${o.detail}`;
		sel.appendChild(opt);
	}
	sel.value = state.hardware.memory;
	const info = memoryInfo(state.hardware.model, state.hardware.memory);
	$("memoryHint").textContent = `Maps to a2emu-vera --aux ${info.aux} · ${info.detail}`;
	memorySelectModel = state.hardware.model;
}

function syncHardwareUI() {
	$("presetSelect").value = state.hardware.preset;
	$("presetHint").textContent = PRESETS[state.hardware.preset].hint;
	for (const r of document.querySelectorAll('input[name="model"]'))
		r.checked = r.value === state.hardware.model;
	if (memorySelectModel !== state.hardware.model || !$("memorySelect").options.length)
		populateMemorySelect();
	else
		$("memorySelect").value = state.hardware.memory;
	const model = MODEL_INFO[state.hardware.model];
	const mem = memoryInfo(state.hardware.model, state.hardware.memory);
	$("chipCpu").textContent = model.cpu;
	$("chipMemory").textContent = mem.label;
	$("chipAux").textContent = mem.aux;
	$("chipRoms").textContent = model.romDisplay;
}

function initSlotSelects() {
	for (const slot of SLOTS) {
		const sel = $("slot" + slot + "Card");
		sel.replaceChildren();
		for (const o of SLOT_OPTIONS[slot]) {
			const opt = document.createElement("option");
			opt.value = o.value;
			opt.textContent = o.label;
			sel.appendChild(opt);
		}
	}
}

function syncSlotControls() {
	for (const slot of SLOTS)
		$("slot" + slot + "Card").value = state.slots["slot" + slot];
}

function slot2HintText() {
	if (state.slots.slot2 === "softcard")
		return "Z-80 SoftCard in slot 2 (--softcard 2): Z80 CPU shares the Apple II RAM for CP/M; a write to the slot-ROM page $C2xx switches the machine to Z80.";
	return "";
}

function slot3HintText() {
	if (state.slots.slot3 === "vidhd")
		return "VidHD in slot 3 (--vidhd): Super Hi-Res video (320x200 / 640x200, 16 palettes, 4096 colours) using aux RAM $2000-$9FFF; works with Apple //e (Enhanced) + 64 KB aux.";
	return "";
}

function slot4HintText() {
	if (state.slots.slot4 === "snesmax")
		return "SNES MAX is supported by the core and passed to the runtime as --snesmax 4.";
	if (state.slots.slot4 === "softcard")
		return "Z-80 SoftCard in slot 4 (--softcard 4): Z80 CPU shares the Apple II RAM for CP/M; a write to the slot-ROM page $C4xx switches the machine to Z80.";
	return "";
}

function slot1HintText() {
	if (state.slots.slot1 === "ssc")
		return "Super Serial Card in printer mode (--ssc 1): embedded 6551 ACIA firmware rom/ssc.rom is required; transmitted bytes become the runtime printer printout.";
	if (state.slots.slot1 === "snesmax")
		return "SNES MAX is supported by the core and passed to the runtime as --snesmax 1.";
	return "";
}

function updateSlotsUI() {
	const veraSlot = getVeraSlot();
	for (const slot of SLOTS) {
		const card = state.slots["slot" + slot];
		const item = $("slot" + slot + "Item");
		item.classList.toggle("has-card", card !== "none");
		item.classList.toggle("is-vera", card === "vera");
		item.classList.toggle("is-disk", card === "disk-ii");
		item.classList.toggle("is-hdc", card === "hard-disk-controller");
		item.classList.toggle("is-mouse", card === "apple-mouse");
		item.classList.toggle("is-other", card === "ssc" || card === "mockingboard" || card === "snesmax");
	}
	const diskActive = state.slots.slot6 === "disk-ii";
	const hdActive = state.slots.slot7 === "hard-disk-controller";
	const hint = slot4HintText();
	const hintEl = $("slot4Hint");
	hintEl.textContent = hint;
	hintEl.hidden = !hint;
	const hint2 = slot2HintText();
	$("slot2Hint").textContent = hint2;
	$("slot2Hint").hidden = !hint2;
	const hint3 = slot3HintText();
	$("slot3Hint").textContent = hint3;
	$("slot3Hint").hidden = !hint3;
	const hint1 = slot1HintText();
	$("slot1Hint").textContent = hint1;
	$("slot1Hint").hidden = !hint1;
	$("slot1Details").hidden = !hint1;
	$("diskDetails").hidden = !diskActive;
	$("hdDetails").hidden = !hdActive;
	$("slot2Details").hidden = veraSlot !== 2 && !hint2;
	$("slot3Details").hidden = !hint3;
	$("slot4Details").hidden = !(veraSlot === 4 || hint);
	$("slot6Details").hidden = !diskActive;
	$("slot7Details").hidden = !hdActive;
}

function updateVeraUI() {
	const veraSlot = getVeraSlot();
	const vd = $("veraDetails");
	if (veraSlot) {
		const host = $("slot" + veraSlot + "Details");
		if (vd.parentNode !== host) host.appendChild(vd);
		vd.hidden = false;
		$("veraSlotLabel").textContent = String(veraSlot);
	} else {
		vd.hidden = true;
	}
	const noYm = state.vera.board !== "a2vera";
	$("ymOn").checked = state.vera.ym2151 && !noYm;
	$("ymOff").checked = !state.vera.ym2151 || noYm;
	$("ymOn").disabled = noYm;
	$("ymOff").disabled = noYm;
	$("veraYmNote").hidden = !noYm;
	$("veraYmNote").textContent = noYm
		? VERA_BOARD_LABELS[state.vera.board] + " has no YM2151; YM2151 audio is disabled."
		: "";
	$("veraBoard").value = state.vera.board;
	$("veraRenderer").value = state.vera.renderer;
	$("irqOn").checked = state.vera.irq;
	$("irqOff").checked = !state.vera.irq;
}

function syncPackageControls() {
	if ($("packageName").value !== state.package.name) $("packageName").value = state.package.name;
	if ($("packageVersion").value !== state.package.version) $("packageVersion").value = state.package.version;
	if ($("packageHotkey").value !== state.package.hotkey) $("packageHotkey").value = state.package.hotkey;
	for (const r of document.querySelectorAll('input[name="sdlVersion"]'))
		r.checked = r.value === state.package.sdlVersion;
	$("defaultSpeed").value = state.package.defaultSpeedMHz;
	$("chkGif").checked = state.package.createFiles.gif;
	$("chkPng").checked = state.package.createFiles.png;
	$("chkHtml").checked = state.package.createFiles.html;
	$("chkZip").checked = state.package.createFiles.zip;
	$("chkEmbedAssets").checked = state.package.zipEmbedAssets;
	$("zipCompression").value = state.package.zipCompression;
}

function setAssetName(nameEl, asset, emptyText) {
	if (asset) {
		nameEl.textContent = asset.file.name + " · " + formatBytes(asset.file.size);
		nameEl.classList.add("loaded");
		nameEl.title = asset.file.name + " · " + formatBytes(asset.file.size);
	} else {
		nameEl.textContent = emptyText || "None — optional";
		nameEl.classList.remove("loaded");
		nameEl.removeAttribute("title");
	}
}

function updateAssetUI() {
	setAssetName($("sdcardName"), state.vera.sdcard, "None — optional");
	setAssetName($("floppy1Name"), state.disks.floppy1, "None — optional");
	setAssetName($("floppy2Name"), state.disks.floppy2, "None — optional");
	setAssetName($("hdName"), state.disks.hardDisk, "None — optional");
	setAssetName($("hd2Name"), state.disks.hardDisk2, "None — optional");
	$("btnClearSdcard").disabled = !state.vera.sdcard;
	$("btnClearFloppy1").disabled = !state.disks.floppy1;
	$("btnClearFloppy2").disabled = !state.disks.floppy2;
	$("btnClearHd").disabled = !state.disks.hardDisk;
	$("btnClearHd2").disabled = !state.disks.hardDisk2;

	const gifCustom = state.package.assets.gif;
	const gif = effectiveImageAsset("gif");
	const gifPreview = $("gifPreview");
	if (gif) {
		if (gifPreview.getAttribute("src") !== gif.url) gifPreview.src = gif.url;
		gifPreview.hidden = false;
	} else {
		gifPreview.hidden = true;
		gifPreview.removeAttribute("src");
	}
	$("gifName").textContent = gifCustom ? gifCustom.file.name : (gif ? "Built-in GIF template" : "No GIF selected");
	$("gifName").classList.toggle("loaded", !!gifCustom);
	const gifPreviewTitle = gif ? "Click to enlarge " + (gifCustom ? gifCustom.file.name : "Built-in GIF template") : "No GIF selected";
	gifPreview.title = gifPreviewTitle;
	gifPreview.setAttribute("aria-label", gif ? "Enlarge " + (gifCustom ? gifCustom.file.name : "Built-in GIF template") : "Enlarge GIF preview");
	$("gifMeta").textContent = gif
		? formatBytes(gif.file.size) + (gif.width ? ` · ${gif.width}×${gif.height}` : "") +
			(gif.frames > 1 ? " · animated" : "") +
			(gif.builtin ? " · built-in" : "")
		: "";
	$("btnClearGif").disabled = !gifCustom;

	const pngCustom = state.package.assets.png;
	const png = effectiveImageAsset("png");
	const pngPreview = $("pngPreview");
	if (png) {
		if (pngPreview.getAttribute("src") !== png.url) pngPreview.src = png.url;
		pngPreview.hidden = false;
	} else {
		pngPreview.hidden = true;
		pngPreview.removeAttribute("src");
	}
	$("pngName").textContent = pngCustom ? pngCustom.file.name : (png ? "Built-in PNG template" : "No PNG selected");
	$("pngName").classList.toggle("loaded", !!pngCustom);
	const pngPreviewTitle = png ? "Click to enlarge " + (pngCustom ? pngCustom.file.name : "Built-in PNG template") : "No PNG selected";
	pngPreview.title = pngPreviewTitle;
	pngPreview.setAttribute("aria-label", png ? "Enlarge " + (pngCustom ? pngCustom.file.name : "Built-in PNG template") : "Enlarge PNG preview");
	$("pngMeta").textContent = png
		? formatBytes(png.file.size) + (png.width ? ` · ${png.width}×${png.height}` : "") +
			(png.builtin ? " · built-in" : "")
		: "";
	$("btnClearPng").disabled = !pngCustom;

	const tpl = state.package.assets.htmlTemplate;
	$("htmlName").textContent = tpl ? tpl.file.name + " · " + formatBytes(tpl.file.size) : "Default A2OS shell";
	$("htmlName").classList.toggle("loaded", !!tpl);
	$("htmlMeta").textContent = tpl ? "custom HTML template" : "";
	$("btnClearHtml").disabled = !tpl;
}

function updateConditionalFields() {
	const gifOn = state.package.createFiles.gif;
	const pngOn = state.package.createFiles.png;
	$("gifFields").hidden = !gifOn;
	$("pngFields").hidden = !pngOn;
	$("htmlFields").hidden = !state.package.createFiles.html;
	$("zipFields").hidden = !state.package.createFiles.zip;
}

/* ----------------------------------------------------------- enlarged cover */
let imageZoomTrigger = null;
function openImageZoom(kind) {
	const preview = $(kind === "gif" ? "gifPreview" : "pngPreview");
	const asset = effectiveImageAsset(kind);
	if (!asset || !preview || preview.hidden || !preview.getAttribute("src")) return;
	imageZoomTrigger = preview;
	const nameEl = $(kind === "gif" ? "gifName" : "pngName");
	const metaEl = $(kind === "gif" ? "gifMeta" : "pngMeta");
	const title = nameEl.textContent;
	const zoomImg = $("imageZoomImg");
	$("imageZoomTitle").textContent = title;
	$("imageZoomMeta").textContent = metaEl.textContent;
	zoomImg.src = asset.url;
	zoomImg.alt = title + " enlarged preview";
	$("imageZoom").hidden = false;
	document.documentElement.classList.add("image-zoom-open");
	$("imageZoomClose").focus();
}
function closeImageZoom() {
	const zoom = $("imageZoom");
	if (!zoom || zoom.hidden) return;
	zoom.hidden = true;
	$("imageZoomImg").removeAttribute("src");
	$("imageZoomImg").alt = "";
	$("imageZoomMeta").textContent = "";
	document.documentElement.classList.remove("image-zoom-open");
	const trigger = imageZoomTrigger;
	imageZoomTrigger = null;
	if (trigger && trigger.isConnected) trigger.focus();
}

/* ----------------------------------------------------------- Info dialog */
let packagerInfoReturnFocus = null;
function openPackagerInfo() {
	const modal = $("packagerInfoModal");
	if (!modal || !modal.hidden) return;
	packagerInfoReturnFocus = document.activeElement;
	modal.hidden = false;
	const close = $("packagerInfoClose");
	if (close) close.focus({ preventScroll: true });
}
function closePackagerInfo() {
	const modal = $("packagerInfoModal");
	if (!modal || modal.hidden) return;
	modal.hidden = true;
	const trigger = packagerInfoReturnFocus;
	packagerInfoReturnFocus = null;
	if (trigger && trigger.isConnected && typeof trigger.focus === "function")
		trigger.focus({ preventScroll: true });
}
function wireZoomPreview(kind, imgId) {
	const img = $(imgId);
	/* The whole thumbnail box is the hit target, not just the painted pixels;
	 * this also covers a cover image that is still decoding on first click. */
	const box = img.closest(".preview-box") || img;
	box.addEventListener("click", () => openImageZoom(kind));
	img.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			openImageZoom(kind);
		}
	});
}

function slotDetail(slot, card) {
	if (card === "none") return "—";
	if (card === "vera") {
		const bits = [VERA_BOARD_LABELS[state.vera.board]];
		if (state.vera.board === "a2vera")
			bits.push(state.vera.ym2151 ? "YM2151 on" : "YM2151 off");
		if (state.vera.renderer !== "auto") bits.push("renderer " + state.vera.renderer);
		if (!state.vera.irq) bits.push("IRQ off");
		if (state.vera.sdcard) bits.push("SD: " + state.vera.sdcard.file.name);
		return bits.join(" · ");
	}
	if (card === "mockingboard") return "2× 6522 VIA + 2× AY-3-8913 PSG (stereo)";
	if (card === "ssc") return "6551 ACIA · printer capture";
	if (card === "snesmax") return "SNES MAX card";
	if (card === "vidhd") return "Super Hi-Res · 320×200 / 640×200";
	if (card === "softcard") return "Z80 CPU · CP/M";
	if (card === "apple-mouse") return "EPROM 342-0270";
	if (card === "disk-ii") {
		const d1 = state.disks.floppy1 ? "D1: " + state.disks.floppy1.file.name : "D1: —";
		const d2 = state.disks.floppy2 ? "D2: " + state.disks.floppy2.file.name : "D2: —";
		return d1 + " · " + d2;
	}
	if (card === "hard-disk-controller") {
		const d1 = state.disks.hardDisk ? "D1: " + state.disks.hardDisk.file.name : "D1: —";
		const d2 = state.disks.hardDisk2 ? "D2: " + state.disks.hardDisk2.file.name : "D2: —";
		return d1 + " · " + d2;
	}
	return "";
}

function renderSummary() {
	const errors = collectErrors();
	const warnings = collectWarnings();
	const model = MODEL_INFO[state.hardware.model];
	const mem = memoryInfo(state.hardware.model, state.hardware.memory);
	const outputs = outputFormats();

	$("sumName").textContent = state.package.name.trim() || "(unnamed)";
	$("sumVersion").textContent = state.package.version.trim() || "(none)";
	$("sumPreset").textContent = PRESETS[state.hardware.preset].label;
	$("sumModel").textContent = model.label;
	$("sumMemory").textContent = mem.aux === "0" ? mem.label + " (no aux)" : mem.label + " · aux " + mem.aux;
	$("sumCpu").textContent = model.cpu;
	$("sumSdl").textContent = state.package.sdlVersion === "v2" ? "SDL2" : "SDL3 (experimental)";
	$("sumSpeed").textContent = state.package.defaultSpeedMHz + " MHz";

	const outEl = $("sumOutputs");
	outEl.replaceChildren();
	if (outputs.length) {
		for (const f of outputs) outEl.appendChild(el("span", "chip tag", FORMAT_LABELS[f]));
	} else {
		outEl.appendChild(el("span", "empty-note", "No output target selected."));
	}

	const slotsEl = $("sumSlots");
	slotsEl.replaceChildren();
	for (const slot of SLOTS) {
		const card = state.slots["slot" + slot];
		const row = el("div", "sum-slot" + (card === "none" ? " empty" : "") +
			(card === "vera" ? " is-vera" : card === "disk-ii" ? " is-disk" : card === "hard-disk-controller" ? " is-hdc" : ""));
		row.appendChild(el("span", "slot-k", "SLOT " + slot));
		row.appendChild(el("span", "slot-c", SLOT_LABELS[card] || card));
		const detail = slotDetail(slot, card);
		const d = el("span", "slot-d", detail);
		d.title = detail;
		row.appendChild(d);
		slotsEl.appendChild(row);
	}

	const fileRows = [];
	const veraSlot = getVeraSlot();
	if (veraSlot && state.vera.sdcard) fileRows.push(["SDCARD", state.vera.sdcard]);
	if (state.slots.slot6 === "disk-ii") {
		if (state.disks.floppy1) fileRows.push(["FLOPPY D1", state.disks.floppy1]);
		if (state.disks.floppy2) fileRows.push(["FLOPPY D2", state.disks.floppy2]);
	}
	if (state.slots.slot7 === "hard-disk-controller") {
		if (state.disks.hardDisk) fileRows.push(["HARD DISK D1", state.disks.hardDisk]);
		if (state.disks.hardDisk2) fileRows.push(["HARD DISK D2", state.disks.hardDisk2]);
	}
	if (state.package.createFiles.gif) {
		const a = effectiveImageAsset("gif");
		if (a) fileRows.push(["GIF", a]);
	}
	if (state.package.createFiles.png) {
		const a = effectiveImageAsset("png");
		if (a) fileRows.push(["PNG", a]);
	}
	if (state.package.createFiles.html && state.package.assets.htmlTemplate)
		fileRows.push(["HTML", state.package.assets.htmlTemplate]);

	const filesEl = $("sumFiles");
	filesEl.replaceChildren();
	if (!fileRows.length) {
		filesEl.appendChild(el("p", "empty-note", "No files selected."));
	} else {
		for (const [label, asset] of fileRows) {
			const row = el("div", "sum-file");
			row.appendChild(el("span", "file-k", label));
			const n = el("span", "file-n", asset.file.name);
			n.title = asset.file.name;
			row.appendChild(n);
			row.appendChild(el("span", "file-s", formatBytes(asset.file.size)));
			filesEl.appendChild(row);
		}
	}

	const hintsEl = $("sumHints");
	hintsEl.replaceChildren();
	for (const err of errors) hintsEl.appendChild(el("li", "error", err.message));
	for (const warn of warnings) hintsEl.appendChild(el("li", "warn", warn));
	if (!errors.length && !warnings.length) hintsEl.appendChild(el("li", "ok", "No known issues."));

	const status = $("summaryStatus");
	status.classList.remove("ready", "attention", "busy", "done");
	if (busy) {
		status.classList.add("busy");
		status.textContent = "Working";
	} else if (errors.length) {
		status.classList.add("attention");
		status.textContent = "Needs attention";
	} else if (lastPackage) {
		status.classList.add("done");
		status.textContent = "Package created";
	} else {
		status.classList.add("ready");
		status.textContent = "Ready";
	}

	const footerStatus = $("packagerStatus");
	if (busy) footerStatus.textContent = "Creating package…";
	else if (errors.length) footerStatus.textContent = `${errors.length} item(s) need attention before Create Package.`;
	else if (lastPackage) footerStatus.textContent = "Package created: " + lastPackage.files.map((f) => f.filename).join(" + ");
	else footerStatus.textContent = "Ready to create package.";
}

function updateActionState() {
	$("btnCreate").disabled = busy;
	$("btnRestart").disabled = busy;
	$("btnCreate").textContent = busy ? "Creating…" : "Create Package";
}

function updateUI() {
	$("app").classList.toggle("is-busy", busy);
	syncHardwareUI();
	syncSlotControls();
	updateSlotsUI();
	updateVeraUI();
	syncPackageControls();
	updateAssetUI();
	updateConditionalFields();
	renderSummary();
	updateActionState();
}

/* ----------------------------------------------------- errors / result state */
function clearInvalidClasses() {
	for (const e of document.querySelectorAll(".field-invalid")) e.classList.remove("field-invalid");
}
function hideFormErrors() {
	$("formErrors").classList.add("hidden");
	$("formErrorsList").replaceChildren();
	clearInvalidClasses();
}
function showFormErrors(errors) {
	clearInvalidClasses();
	const list = $("formErrorsList");
	list.replaceChildren();
	for (const e of errors) list.appendChild(el("li", undefined, e.message));
	$("formErrors").classList.remove("hidden");
	let firstTarget = null;
	for (const e of errors) {
		if (!e.targetId) continue;
		const target = document.getElementById(e.targetId);
		if (!target) continue;
		target.classList.add("field-invalid");
		if (!firstTarget) firstTarget = target;
	}
	if (firstTarget) {
		firstTarget.scrollIntoView({ block: "nearest" });
		if (firstTarget.matches("input, select") && !firstTarget.disabled) firstTarget.focus({ preventScroll: true });
	}
	$("packagerStatus").textContent = errors.length + " item(s) need attention before Create Package.";
}

function invalidateResult() {
	closeResultViewer();
	for (const u of resultUrls) URL.revokeObjectURL(u);
	resultUrls = [];
	lastPackage = null;
	if (window.A2OSPackager) window.A2OSPackager.lastPackage = null;
	$("resultCard").classList.add("hidden");
	$("resultFiles").replaceChildren();
	$("resultSummary").textContent = "";
}

function touch() {
	invalidateResult();
	hideFormErrors();
	updateUI();
}

/* --------------------------------------------------------- file input helpers */
function clearAllFieldMessages() {
	for (const e of document.querySelectorAll(".field-msg")) e.textContent = "";
}
function setFieldMessage(id, text) { $(id).textContent = text || ""; }
function revokeAssetUrls() {
	for (const kind of ["gif", "png"]) {
		const a = state.package.assets[kind];
		if (a && a.url) URL.revokeObjectURL(a.url);
	}
}

function wirePicker(buttonId, inputId, handler) {
	const btn = $(buttonId);
	const input = $(inputId);
	btn.addEventListener("click", () => {
		if (btn.disabled || busy) return;
		input.value = "";
		input.click();
	});
	input.addEventListener("change", async (e) => {
		const file = (e.target.files && e.target.files[0]) || null;
		if (!file) return;
		e.target.value = "";
		try { await handler(file); }
		catch (err) { console.error(err); }
	});
}

function handleSdcard(file) {
	if (busy) return;
	if (file.size < 512 * 1024) {
		setFieldMessage("sdcardMessage", `${file.name}: SD card image must be at least 512 KB (got ${formatBytes(file.size)}).`);
		touch();
		return;
	}
	state.vera.sdcard = { file };
	setFieldMessage("sdcardMessage", "");
	touch();
}
function handleFloppy(index, file) {
	if (busy) return;
	const ext = extensionOf(file.name);
	const msgId = "floppy" + index + "Message";
	if (!FLOPPY_EXTS.has(ext)) {
		setFieldMessage(msgId, `${file.name}: use .dsk, .do, .po or .nib.`);
		touch();
		return;
	}
	if (file.size !== 143360 && file.size !== 232960) {
		setFieldMessage(msgId, `${file.name}: floppy image must be 143,360 or 232,960 bytes (got ${file.size}).`);
		touch();
		return;
	}
	state.disks["floppy" + index] = { file };
	if (index === "1") state.package.name = packageNameFromDiskFile(file.name);
	setFieldMessage(msgId, "");
	touch();
}
function handleHardDisk(index, file) {
	if (busy) return;
	const ext = extensionOf(file.name);
	const msgId = index === "1" ? "hdMessage" : "hd2Message";
	const key = index === "1" ? "hardDisk" : "hardDisk2";
	const label = "Hard Disk Image D" + index;
	if (![".hdv", ".po", ".2mg"].includes(ext)) {
		setFieldMessage(msgId, `${file.name}: ${label} must use .hdv, .po or .2mg.`);
		touch();
		return;
	}
	if (file.size === 0 || file.size > 32 * 1024 * 1024) {
		setFieldMessage(msgId, `${file.name}: ${label} must be 1 B – 32 MB (got ${formatBytes(file.size)}).`);
		touch();
		return;
	}
	state.disks[key] = { file };
	if (index === "1") state.package.name = packageNameFromDiskFile(file.name);
	setFieldMessage(msgId, "");
	touch();
}

function loadImageFile(file) {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(file);
		const img = new Image();
		img.onload = () => {
			if (!img.naturalWidth || !img.naturalHeight) {
				URL.revokeObjectURL(url);
				reject(new Error("empty image"));
				return;
			}
			resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
		};
		img.onerror = () => {
			URL.revokeObjectURL(url);
			reject(new Error("cannot decode image"));
		};
		img.src = url;
	});
}
async function handleCustomImage(kind, file) {
	if (busy) return;
	const want = kind === "gif" ? ".gif" : ".png";
	const msgId = kind + "Message";
	if (extensionOf(file.name) !== want) {
		setFieldMessage(msgId, `${file.name}: choose a ${want} file.`);
		touch();
		return;
	}
	if (!file.size) {
		setFieldMessage(msgId, `${file.name}: the file is empty.`);
		touch();
		return;
	}
	try {
		const info = await loadImageFile(file);
		const old = state.package.assets[kind];
		if (old && old.url) URL.revokeObjectURL(old.url);
		state.package.assets[kind] = { file, url: info.url, width: info.width, height: info.height };
		setFieldMessage(msgId, "");
		touch();
	} catch (e) {
		setFieldMessage(msgId, `${file.name}: not a readable ${kind.toUpperCase()} image.`);
		touch();
	}
}
function handleHtmlTemplate(file) {
	if (busy) return;
	const ext = extensionOf(file.name);
	if (![".html", ".htm"].includes(ext)) {
		setFieldMessage("htmlMessage", `${file.name}: use .html or .htm.`);
		touch();
		return;
	}
	if (!file.size) {
		setFieldMessage("htmlMessage", `${file.name}: the file is empty.`);
		touch();
		return;
	}
	state.package.assets.htmlTemplate = { file };
	setFieldMessage("htmlMessage", "");
	touch();
}

/* ------------------------------------------------------------------ manifest */
function buildManifest() {
	const model = state.hardware.model;
	const modelInfo = MODEL_INFO[model];
	const mem = memoryInfo(model, state.hardware.memory);
	const veraSlot = getVeraSlot();
	const outputs = outputFormats();
	const roms = modelInfo.roms.slice();
	if (state.slots.slot5 === "apple-mouse") roms.push("342-0270.rom");
	if (state.slots.slot1 === "ssc") roms.push("ssc.rom");
	const veraActive = veraSlot !== 0;
	const veraYm = veraActive && state.vera.board === "a2vera" && state.vera.ym2151;
	const mockingboardSlots = [];
	if (state.slots.slot4 === "mockingboard") mockingboardSlots.push(4);
	if (state.slots.slot5 === "mockingboard") mockingboardSlots.push(5);

	return {
		schema: "a2os.package/v1",
		generatedAt: new Date().toISOString(),
		package: {
			name: state.package.name.trim(),
			version: state.package.version.trim(),
			hotkey: state.package.hotkey.trim(),
			sdlVersion: state.package.sdlVersion,
			renderer: "canvas2d",
			webgl: false,
			defaultSpeedMHz: Number(state.package.defaultSpeedMHz),
			outputs
		},
		hardware: {
			preset: state.hardware.preset,
			model,
			label: modelInfo.label,
			cpu: modelInfo.cpu,
			memory: mem.label,
			memoryOption: state.hardware.memory,
			aux: mem.aux,
			roms
		},
		slots: {
			slot1: state.slots.slot1,
			slot2: state.slots.slot2,
			slot3: state.slots.slot3,
			slot4: state.slots.slot4,
			slot5: state.slots.slot5,
			slot6: state.slots.slot6,
			slot7: state.slots.slot7
		},
		vera: veraActive ? {
			slot: veraSlot,
			board: state.vera.board,
			ym2151: veraYm,
			renderer: state.vera.renderer,
			irq: state.vera.irq,
			sdcard: assetInfo(state.vera.sdcard)
		} : null,
		cards: {
			mockingboard: mockingboardSlots.length ? { slot: mockingboardSlots[0], slots: mockingboardSlots } : null,
			snesmax: state.slots.slot1 === "snesmax" ? { slot: 1 } : state.slots.slot4 === "snesmax" ? { slot: 4 } : null,
			ssc: state.slots.slot1 === "ssc" ? { slot: 1, firmware: "ssc.rom" } : null,
			vidhd: state.slots.slot3 === "vidhd" ? { slot: 3 } : null,
			softcard: state.slots.slot2 === "softcard" ? { slot: 2 } : state.slots.slot4 === "softcard" ? { slot: 4 } : null,
			appleMouse: state.slots.slot5 === "apple-mouse" ? { slot: 5, eprom: "342-0270.rom" } : null,
			diskII: state.slots.slot6 === "disk-ii" ? {
				drive1: assetInfo(state.disks.floppy1),
				drive2: assetInfo(state.disks.floppy2)
			} : null,
			hardDiskController: state.slots.slot7 === "hard-disk-controller" ? {
				drive1: assetInfo(state.disks.hardDisk),
				drive2: assetInfo(state.disks.hardDisk2)
			} : null
		},
		assets: {
			gif: state.package.createFiles.gif ? assetInfo(effectiveImageAsset("gif")) : null,
			png: state.package.createFiles.png ? assetInfo(effectiveImageAsset("png")) : null,
			htmlTemplate: state.package.createFiles.html && state.package.assets.htmlTemplate
				? assetInfo(state.package.assets.htmlTemplate) : null
		},
		output: {
			formats: outputs,
			zip: state.package.createFiles.zip ? {
				embedAssets: state.package.zipEmbedAssets,
				compression: state.package.zipCompression
			} : null
		},
		license: {
			schema: LICENSE_BUNDLE_SCHEMA,
			spdx: "GPL-3.0-only",
			files: LICENSE_BUNDLE_FILES
		},
		warnings: collectWarnings()
	};
}

/* ZIP launcher files: a zero-dependency Node static server (serve.js) plus
 * double-click/shell wrappers (run.bat / run.sh).  They start a temporary
 * localhost HTTP server and open index.html automatically, so recipients do
 * not need to know npx/python server commands.  Runtime files already live in
 * this ZIP; nothing is downloaded. */
const ZIP_SERVE_JS = [
	"#!/usr/bin/env node",
	'"use strict";',
	'const http = require("http");',
	'const fs = require("fs");',
	'const path = require("path");',
	'const { spawn } = require("child_process");',
	"",
	"const ROOT = __dirname;",
	"const MIME = {",
	'  ".html": "text/html; charset=utf-8",',
	'  ".htm": "text/html; charset=utf-8",',
	'  ".js": "text/javascript; charset=utf-8",',
	'  ".css": "text/css; charset=utf-8",',
	'  ".json": "application/json; charset=utf-8",',
	'  ".wasm": "application/wasm",',
	'  ".png": "image/png",',
	'  ".gif": "image/gif",',
	'  ".bmp": "image/bmp"',
	"};",
	"",
	"function openBrowser(url) {",
	"  let command, args;",
	'  if (process.platform === "win32") {',
	'    command = process.env.ComSpec || "cmd.exe";',
	'    args = ["/c", "start", "", url];',
	'  } else if (process.platform === "darwin") {',
	'    command = "open";',
	"    args = [url];",
	"  } else {",
	'    command = "xdg-open";',
	"    args = [url];",
	"  }",
	"  try {",
	"    const child = spawn(command, args, { detached: true, stdio: \"ignore\", windowsHide: true });",
	'    child.on("error", () => console.log("Open this URL in your browser: " + url));',
	"    child.unref();",
	"  } catch (e) {",
	'    console.log("Open this URL in your browser: " + url);',
	"  }",
	"}",
	"",
	"const server = http.createServer((req, res) => {",
	"  let pathname;",
	'  try { pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname); }',
	"  catch (e) { res.writeHead(400); res.end(\"Bad request\"); return; }",
	'  const rel = pathname === "/" ? "index.html" : pathname.slice(1);',
	"  const abs = path.resolve(ROOT, rel);",
	"  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) {",
	'    res.writeHead(403); res.end("Forbidden"); return;',
	"  }",
	"  fs.stat(abs, (err, st) => {",
	"    if (err || !st.isFile()) { res.writeHead(404); res.end(\"Not found\"); return; }",
	'    const type = MIME[path.extname(abs).toLowerCase()] || "application/octet-stream";',
	'    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });',
	'    if (req.method === "HEAD") { res.end(); return; }',
	"    fs.createReadStream(abs).on(\"error\", () => res.destroy()).pipe(res);",
	"  });",
	"});",
	'server.on("error", (err) => { console.error("A2OS server error: " + err.message); process.exit(1); });',
	'server.listen(0, "127.0.0.1", () => {',
	"  const port = server.address().port;",
	'  const url = "http://127.0.0.1:" + port + "/index.html";',
	'  console.log("A2OS package server ready: " + url);',
	'  console.log("Press Ctrl+C to stop the server.");',
	"  if (!process.argv.includes(\"--no-open\")) openBrowser(url);",
	"});"
].join("\n") + "\n";

const ZIP_RUN_BAT = [
	"@echo off",
	"setlocal",
	'cd /d "%~dp0"',
	"where node >nul 2>nul",
	"if not errorlevel 1 goto :node",
	"where py >nul 2>nul",
	"if not errorlevel 1 (",
	"  set \"PY=py\"",
	"  goto :python",
	")",
	"where python >nul 2>nul",
	"if not errorlevel 1 (",
	"  set \"PY=python\"",
	"  goto :python",
	")",
	"echo Node.js or Python 3 is required to run the local A2OS server.",
	"echo Install Node.js from https://nodejs.org/ or Python from https://www.python.org/.",
	"pause",
	"exit /b 1",
	":node",
	"node serve.js",
	"exit /b %errorlevel%",
	":python",
	"start \"\" /min %PY% -m http.server 8000 --bind 127.0.0.1",
	"timeout /t 1 /nobreak >nul",
	"start \"\" \"http://127.0.0.1:8000/index.html\"",
	"echo A2OS local server started: http://127.0.0.1:8000/index.html",
	"echo Close the minimized server window to stop it.",
	"exit /b 0"
].join("\r\n") + "\r\n";

const ZIP_RUN_SH = [
	"#!/bin/sh",
	"set -eu",
	'cd "$(dirname "$0")"',
	"if command -v node >/dev/null 2>&1; then",
	"  exec node serve.js",
	"fi",
	'PY=""',
	"if command -v python3 >/dev/null 2>&1; then PY=python3",
	"elif command -v python >/dev/null 2>&1; then PY=python",
	"fi",
	'if [ -z "$PY" ]; then',
	'  echo "Node.js or Python 3 is required to run the local A2OS server." >&2',
	"  exit 1",
	"fi",
	'PORT="${PORT:-8000}"',
	'"$PY" -m http.server "$PORT" --bind 127.0.0.1 &',
	"SERVER_PID=$!",
	"trap 'kill \"$SERVER_PID\" 2>/dev/null || true' INT TERM EXIT",
	"sleep 0.5",
	'URL="http://127.0.0.1:$PORT/index.html"',
	"if command -v xdg-open >/dev/null 2>&1; then xdg-open \"$URL\" || true",
	"elif command -v open >/dev/null 2>&1; then open \"$URL\" || true",
	'else echo "Open this URL in your browser: $URL"',
	"fi",
	'echo "A2OS package server ready: $URL (Ctrl+C to stop)"',
	'wait "$SERVER_PID"'
].join("\n") + "\n";

function zipLauncherEntries() {
	return [
		{ name: "run.bat", data: encoder.encode(ZIP_RUN_BAT) },
		{ name: "run.sh", data: encoder.encode(ZIP_RUN_SH) },
		{ name: "serve.js", data: encoder.encode(ZIP_SERVE_JS) }
	];
}

function buildReadme(manifest, runtime) {
	const lines = [
		"A2OS-PKGR — package recipe",
		"==================================",
		"",
		`Package: ${manifest.package.name} v${manifest.package.version}`,
		`Schema:  ${manifest.schema}`,
		`Preset: ${PRESETS[manifest.hardware.preset]?.label || manifest.hardware.preset || "Customize"}`,
		`Hardware: ${manifest.hardware.label} · ${manifest.hardware.memory} · aux ${manifest.hardware.aux} · ${manifest.hardware.cpu}`,
		`ROMs: ${manifest.hardware.roms.join(", ")}`,
		`Slots: slot1=${manifest.slots.slot1}, slot2=${manifest.slots.slot2}, slot3=${manifest.slots.slot3}, slot4=${manifest.slots.slot4}, slot5=${manifest.slots.slot5}, slot6=${manifest.slots.slot6}, slot7=${manifest.slots.slot7}`,
		`SDL version: ${manifest.package.sdlVersion}`,
		`Web renderer: ${manifest.package.renderer} (WebGL ${manifest.package.webgl ? "on" : "not offered"})`,
		`Default CPU speed: ${manifest.package.defaultSpeedMHz} MHz`,
		`Output targets: ${manifest.package.outputs.map((f) => FORMAT_LABELS[f] || f.toUpperCase()).join(", ") || "(none)"}`
	];
	if (manifest.package.hotkey) lines.push(`Hotkey: ${manifest.package.hotkey}`);
	if (manifest.vera) {
		lines.push(`VERA: slot ${manifest.vera.slot} · ${manifest.vera.board} · YM2151 ${manifest.vera.ym2151 ? "on" : "off"}` +
			` · renderer ${manifest.vera.renderer} · IRQ ${manifest.vera.irq ? "on" : "off"}` +
			(manifest.vera.sdcard ? ` · SD card ${manifest.vera.sdcard.name}` : ""));
	}
	if (manifest.cards?.vidhd) lines.push("VidHD: slot 3 · Super Hi-Res video (320x200 / 640x200)");
	if (manifest.cards?.softcard) lines.push(`SoftCard Z80: slot ${manifest.cards.softcard.slot} · CP/M Z80 CPU`);
	if (manifest.output.zip) {
		lines.push(`ZIP: embedAssets=${manifest.output.zip.embedAssets ? "yes" : "no"}, compression=${manifest.output.zip.compression}`);
	}
	if (manifest.warnings.length) {
		lines.push("", "Notes:");
		for (const w of manifest.warnings) lines.push("- " + w);
	}
	lines.push(
		"",
		"License & notices (included in this package):",
		"  Project license: GPL-3.0-only — see LICENSE and NOTICE.",
		"  SBOM & third-party notices: SBOM.md.",
		"  Full third-party license texts: licenses/.",
		"  Components: Reinette II plus / Puce6502 (MIT), X16-emulator VERA (BSD-2-Clause),",
		"    VERA_ATARI_PBI / VERAQD (GPL-2.0-or-later; shared docs BSD-2-Clause),",
		"    Vera-Module-RBL-A2 (GPL-3.0-only), Apple2TS and Mouse Interface and RetroBIOS",
		"    tooling (MIT), ymfm (BSD-3-Clause), Emscripten runtime (MIT or UIUC/NCSA),",
		"    AppleWin behavioral reference (GPL-2.0-only; not vendored).",
		"  ZIP outputs place LICENSE, NOTICE, SBOM.md and licenses/ at the archive root;",
		"    standalone HTML/GIF/PNG outputs embed the same bundle for the runtime Info",
		"    dialog (F1 → License & third-party notices).",
		"  Apple ROMs/firmware, HDVs, game disks and third-party screenshots are not",
		"    covered by the project license; share only what you have the right to use."
	);
	if (runtime) {
		lines.push(
			"",
			"Runnable package included (index.html uses external files from this ZIP):",
			"  index.html       runtime shell; loads wasm, UI, manifest and media files beside it.",
			"  manifest.json    machine/slot/VERA/output configuration recipe.",
			"  run.bat / run.sh / serve.js  local launchers; start a temporary localhost HTTP server and open index.html.",
			"  rom/<name>.rom   raw Apple II ROM images used by this package.",
			"  wasm/a2web.wasm + wasm/a2web.js  raw Emscripten module referenced by index.html.",
			"  ui/a2web-ui.css + ui/a2web-ui.js  runtime stylesheet/UI glue referenced by index.html.",
			"  fonts/*, assets/*  raw fonts/media/covers included when embedded in ZIP.",
			"",
			"Boot options:",
			"  1) Launcher (easiest): Windows double-click run.bat (or run it from a terminal);",
			"     macOS/Linux run 'sh run.sh'.  It starts a temporary localhost HTTP server and opens",
			"     index.html in the default browser.  Node.js is preferred; Python 3 is the fallback.",
			"     No downloads are needed; all runtime files are already inside this ZIP.",
			"  2) Manual HTTP: extract this ZIP and serve its folder over HTTP (for example",
			"     python -m http.server), then open http://localhost:8000/index.html.",
			"  3) file:// fallback: open index.html in Chrome/Edge and click 'Choose package folder...',",
			"     then select this extracted folder once.  The runtime reads the external wasm/ROM/media",
			"     files via the browser folder picker.  The external-file layout keeps wasm and disk",
			"     images out of index.html (no duplicated bytes in HTML).",
			"  Standalone .html / GIF / PNG outputs are self-contained and open directly from file://.",
			"Audio starts after the first click/key (browser autoplay policy).",
			"GIF/PNG outputs (when selected) prepend the chosen graphic to the same standalone HTML runtime:",
			"open as an image to view the graphic, or rename/copy it to .html to boot.",
			"Included ROM/HDV images remain subject to Apple/software copyright clearance."
		);
	} else {
		lines.push(
			"",
			"Runnable web runtime was not available at package creation time",
			"(run: node scripts/build-web.mjs --profile custom). This archive contains",
			"the package recipe manifest and selected assets only."
		);
	}
	return lines.join("\n");
}

/* The custom-profile build supplies the runnable runtime files embedded in a package
   ZIP: index.html + a2web.js/wasm + UI + the II+ BMP fonts.  The runtime page
   reads manifest.json from its own directory, so hardware/slots/VERA board and
   the selected media travel with the package. */
const RUNTIME_FILES = [
	["index.html", "index.html"],
	["a2web.js", "a2web.js"],
	["a2web.wasm", "a2web.wasm"],
	["a2web-ui.css", "a2web-ui.css"],
	["a2web-ui.js", "a2web-ui.js"],
	["fonts/font-normal.bmp", "fonts/font-normal.bmp"],
	["fonts/font-reverse.bmp", "fonts/font-reverse.bmp"]
];

async function fetchRuntimeFiles() {
	try {
		const base = new URL("../custom/", location.href);
		const out = [];
		for (const [src, dst] of RUNTIME_FILES) {
			const res = await fetch(new URL(src, base), { cache: "no-store" });
			if (!res.ok) throw new Error(`${src}: HTTP ${res.status}`);
			out.push({ name: dst, data: new Uint8Array(await res.arrayBuffer()) });
		}
		return out;
	} catch (e) {
		console.warn("[packager] runnable runtime unavailable (run make custom first):", e);
		return null;
	}
}

/* Load LICENSE, NOTICE, SBOM.md and every licenses/*.txt from the repo root
 * for inclusion in the package.  A package must not be produced without the
 * notices for the compiled runtime, so missing bundle files abort creation. */
async function fetchLicenseBundle() {
	const base = new URL("../../", location.href);
	const out = [];
	for (const name of LICENSE_BUNDLE_FILES) {
		const rel = name.split("/").map(encodeURIComponent).join("/");
		const res = await fetch(new URL(rel, base), { cache: "no-store" });
		if (!res.ok) throw new Error(`License bundle file ${name} unavailable (HTTP ${res.status})`);
		const data = new Uint8Array(await res.arrayBuffer());
		if (!data.length) throw new Error(`License bundle file ${name} is empty`);
		out.push({ name, data });
	}
	return out;
}

/* -------------------------------------------------------------- ZIP writer */
let crcTable = null;
function crc32(u8) {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
			crcTable[n] = c >>> 0;
		}
	}
	let c = 0xFFFFFFFF;
	for (let i = 0; i < u8.length; i++) c = crcTable[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
	return (c ^ 0xFFFFFFFF) >>> 0;
}
function write16(buf, off, v) { buf[off] = v & 0xFF; buf[off + 1] = (v >>> 8) & 0xFF; }
function write32(buf, off, v) {
	v = v >>> 0;
	buf[off] = v & 0xFF; buf[off + 1] = (v >>> 8) & 0xFF;
	buf[off + 2] = (v >>> 16) & 0xFF; buf[off + 3] = (v >>> 24) & 0xFF;
}
/* PNG chunk lengths and CRCs are big-endian (unlike ZIP fields above). */
function write32BE(buf, off, v) {
	v = v >>> 0;
	buf[off] = (v >>> 24) & 0xFF; buf[off + 1] = (v >>> 16) & 0xFF;
	buf[off + 2] = (v >>> 8) & 0xFF; buf[off + 3] = v & 0xFF;
}
function dosDateTime() {
	const d = new Date();
	const time = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((d.getSeconds() >> 1) & 31);
	const date = (((Math.max(d.getFullYear(), 1980) - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
	return { time, date };
}
async function deflateRaw(data) {
	if (typeof CompressionStream !== "function") return null;
	try {
		const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"));
		const buf = await new Response(stream).arrayBuffer();
		return new Uint8Array(buf);
	} catch (e) {
		return null;
	}
}
async function gzipBytes(data) {
	if (typeof CompressionStream !== "function") return null;
	try {
		const stream = new Blob([data]).stream().pipeThrough(new CompressionStream("gzip"));
		const buf = await new Response(stream).arrayBuffer();
		return new Uint8Array(buf);
	} catch (e) {
		return null;
	}
}

async function makeZip(parts, compress) {
	const { time, date } = dosDateTime();
	const chunks = [];
	const central = [];
	let offset = 0;
	for (const part of parts) {
		const nameBytes = encoder.encode(part.name);
		const data = part.data;
		const crc = crc32(data);
		let method = 0;
		let payload = data;
		if (compress) {
			const z = await deflateRaw(data);
			if (z && z.length < data.length) { method = 8; payload = z; }
		}
		const local = new Uint8Array(30 + nameBytes.length);
		write32(local, 0, 0x04034b50);
		write16(local, 4, 20);
		write16(local, 6, 0x0800);
		write16(local, 8, method);
		write16(local, 10, time);
		write16(local, 12, date);
		write32(local, 14, crc);
		write32(local, 18, payload.length);
		write32(local, 22, data.length);
		write16(local, 26, nameBytes.length);
		write16(local, 28, 0);
		local.set(nameBytes, 30);

		const cd = new Uint8Array(46 + nameBytes.length);
		write32(cd, 0, 0x02014b50);
		write16(cd, 4, 20);
		write16(cd, 6, 20);
		write16(cd, 8, 0x0800);
		write16(cd, 10, method);
		write16(cd, 12, time);
		write16(cd, 14, date);
		write32(cd, 16, crc);
		write32(cd, 20, payload.length);
		write32(cd, 24, data.length);
		write16(cd, 28, nameBytes.length);
		write16(cd, 30, 0);
		write16(cd, 32, 0);
		write16(cd, 34, 0);
		write16(cd, 36, 0);
		write32(cd, 38, 0);
		write32(cd, 42, offset);
		cd.set(nameBytes, 46);

		chunks.push(local, payload);
		central.push(cd);
		offset += local.length + payload.length;
	}
	const cdStart = offset;
	let cdSize = 0;
	for (const cd of central) { chunks.push(cd); offset += cd.length; cdSize += cd.length; }
	const eocd = new Uint8Array(22);
	write32(eocd, 0, 0x06054b50);
	write16(eocd, 4, 0);
	write16(eocd, 6, 0);
	write16(eocd, 8, parts.length);
	write16(eocd, 10, parts.length);
	write32(eocd, 12, cdSize);
	write32(eocd, 16, cdStart);
	write16(eocd, 20, 0);
	chunks.push(eocd);
	return new Blob(chunks, { type: "application/zip" });
}

async function readAssetBytes(asset) {
	if (asset && asset.bytes) return new Uint8Array(asset.bytes);
	return new Uint8Array(await asset.file.arrayBuffer());
}

function assetZipPath(prefix, asset, fallbackExt) {
	const ext = extensionOf(asset.file.name) || fallbackExt;
	return prefix + ext;
}

function bytesToBase64(u8) {
	let s = "";
	for (let i = 0; i < u8.length; i += 0x8000)
		s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(u8.length, i + 0x8000)));
	return btoa(s);
}

async function collectMediaEntries() {
	const entries = [];
	const add = async (name, asset) => { if (asset) entries.push({ name, data: await readAssetBytes(asset) }); };
	if (getVeraSlot() && state.vera.sdcard) await add("assets/sdcard.img", state.vera.sdcard);
	if (state.slots.slot7 === "hard-disk-controller") {
		if (state.disks.hardDisk)
			await add(assetZipPath("assets/hard-disk-1", state.disks.hardDisk, ".hdv"), state.disks.hardDisk);
		if (state.disks.hardDisk2)
			await add(assetZipPath("assets/hard-disk-2", state.disks.hardDisk2, ".hdv"), state.disks.hardDisk2);
	}
	if (state.slots.slot6 === "disk-ii") {
		if (state.disks.floppy1) await add(assetZipPath("assets/floppy-1", state.disks.floppy1, ".dsk"), state.disks.floppy1);
		if (state.disks.floppy2) await add(assetZipPath("assets/floppy-2", state.disks.floppy2, ".dsk"), state.disks.floppy2);
	}
	return entries;
}

async function collectZipExtraEntries() {
	const entries = [];
	const add = async (name, asset) => { if (asset) entries.push({ name, data: await readAssetBytes(asset) }); };
	if (state.package.createFiles.gif) {
		const a = effectiveImageAsset("gif");
		if (a) await add("assets/cover.gif", a);
	}
	if (state.package.createFiles.png) {
		const a = effectiveImageAsset("png");
		if (a) await add("assets/cover.png", a);
	}
	if (state.package.createFiles.html && state.package.assets.htmlTemplate)
		await add("assets/template.html", state.package.assets.htmlTemplate);
	return entries;
}

function safeJson(obj) {
	return JSON.stringify(obj).replace(/</g, "\\u003c");
}

/* Online ROM fallback for static hosting (GitHub Pages): if the repo's local
 * rom/ directory is absent (or a required file is missing), fetch the Apple II
 * firmware from RetroBIOS's raw.githubusercontent.com mirror — the same
 * MAME-derived source POM2/AmpleWeb use — and extract/validate the canonical
 * bytes in the browser.  SHA-256 checks reject malformed or changed content;
 * the optional AppleMouse II EPROM may be absent. */
const RETROBIOS_COMMIT = "af046aa564ce9e4b34fb433605958f0639abd205";
const RETROBIOS_RAW_BASES = [
	"https://raw.githubusercontent.com/Abdess/retrobios/" + RETROBIOS_COMMIT + "/",
	"https://raw.githubusercontent.com/Abdess/retrobios/main/"
];
const ROM_ONLINE_SOURCES = {
	"appleII+.rom": [
		{ path: "bios/Apple/Apple%20II/apple2-asoft-auto.rom", size: 12288,
			sha256: "fc3e9d41e9428534a883df5aa10eb55b73ea53d2fcbb3ee4f39bed1b07a82905" }
	],
	"342-0133.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e-character.rom", size: 4096,
			sha256: "52c3b87900ac939f6525402cab1ccfd8f8259290fc6df54da48fb4c98ae3ed0f" }
	],
	"342-0134.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e.zip", zipMember: "342-0134-a.64", size: 8192,
			sha256: "ca06c6e6921d5709538fb1a60d3ecbb4623f13c69fca828985963753c95b6285" }
	],
	"342-0135.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e.zip", zipMember: "342-0135-b.64", size: 8192,
			sha256: "f119063639c04770ea4a8e6515304560c348ca9bd10da4055623efbbdc198c65" }
	],
	"342-0265.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e-character.rom", size: 4096,
			sha256: "52c3b87900ac939f6525402cab1ccfd8f8259290fc6df54da48fb4c98ae3ed0f" }
	],
	"342-0270.rom": [
		{ path: "bios/Apple/Apple%20II/mouse_341-0270-c.bin", size: 2048,
			sha256: "7f8e50c0e8a409991264201f9300f109b872b68e09c43f3e6c26af35fd8b89af" }
	],
	"342-0303.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e.rom", offset: 8192, size: 8192,
			sha256: "3ccfd0bf9f2c87b4555cf6763be14aab0a725339195ac3465afa586037a646be" }
	],
	"342-0304.rom": [
		{ path: "bios/Apple/Apple%20II/apple2e.rom", offset: 16384, size: 8192,
			sha256: "f5255e59b335e738a53e768cb04401738289642fbce5e4229d08d67f9eb3a246" }
	],
	"diskII.rom": [
		{ path: "bios/Apple/Apple%20II/a2diskiing.zip", zipMember: "341-0027-a.p5", size: 256,
			sha256: "de1e3e035878bab43d0af8fe38f5839c527e9548647036598ee6fe7ec74d2a7d" }
	],
	"ssc.rom": [
		{ path: "bios/Arcade/Arcade/a2ssc.zip", zipMember: "341-0065-a.bin", size: 2048,
			sha256: "4fa1323ba31f4bd562486838397b7744257c126806766e360876720daca6e2aa" }
	]
};
const onlineRomCache = new Map();
const onlineSourceCache = new Map();

async function fetchRemoteRomBytes(url) {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 15000);
	try {
		const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		const type = res.headers.get("content-type") || "";
		if (/text\/html/i.test(type)) throw new Error(`unexpected HTML response (${type})`);
		return new Uint8Array(await res.arrayBuffer());
	} finally { clearTimeout(timer); }
}

async function inflateZipEntryBytes(bytes) {
	if (typeof DecompressionStream === "undefined")
		throw new Error("this browser has no DecompressionStream for online ROM ZIP unpacking");
	const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
	return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function extractZipEntryBytes(zipBytes, memberName) {
	const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
	const decoder = new TextDecoder();
	let off = 0;
	while (off + 30 <= zipBytes.length && view.getUint32(off, true) === 0x04034b50) {
		const method = view.getUint16(off + 8, true);
		const compSize = view.getUint32(off + 18, true);
		const uncompSize = view.getUint32(off + 22, true);
		const fnLen = view.getUint16(off + 26, true);
		const extraLen = view.getUint16(off + 28, true);
		if (fnLen > 4096 || off + 30 + fnLen + extraLen + compSize > zipBytes.length) break;
		const name = decoder.decode(zipBytes.subarray(off + 30, off + 30 + fnLen));
		const dataStart = off + 30 + fnLen + extraLen;
		if (name === memberName) {
			const raw = zipBytes.subarray(dataStart, dataStart + compSize);
			let data;
			if (method === 0) data = raw;
			else if (method === 8) data = await inflateZipEntryBytes(raw);
			else throw new Error(`unsupported ZIP method ${method} for ${memberName}`);
			if (data.length !== uncompSize) throw new Error(`ZIP member ${memberName} size mismatch`);
			return data;
		}
		off += 30 + fnLen + extraLen + compSize;
	}
	throw new Error(`ZIP member ${memberName} not found`);
}

async function sha256HexBytes(bytes) {
	if (!globalThis.crypto || !crypto.subtle)
		throw new Error("crypto.subtle unavailable for ROM integrity check");
	const digest = await crypto.subtle.digest("SHA-256", bytes);
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function fetchOnlineRom(name) {
	if (onlineRomCache.has(name)) return onlineRomCache.get(name);
	const specs = ROM_ONLINE_SOURCES[name];
	if (!specs) throw new Error(`no online ROM source mapped for ${name}`);
	let lastErr = null;
	for (const spec of specs) {
		for (const base of RETROBIOS_RAW_BASES) {
			const directUrl = new URL(spec.path, base).href;
			const candidates = [
				directUrl,
				"https://proxy.corsfix.com/?url=" + encodeURIComponent(directUrl),
				"https://proxy.corsfix.com/?" + directUrl
			];
			for (const url of candidates) {
				try {
					let sourceBytes = onlineSourceCache.get(url);
					if (!sourceBytes) {
						console.log(`[packager] downloading ROM source ${url}`);
						sourceBytes = await fetchRemoteRomBytes(url);
						onlineSourceCache.set(url, sourceBytes);
					}
					let bytes;
					if (spec.zipMember) {
						if (sourceBytes.length < 2 || sourceBytes[0] !== 0x50 || sourceBytes[1] !== 0x4B)
							throw new Error("downloaded file is not a ZIP archive");
						bytes = await extractZipEntryBytes(sourceBytes, spec.zipMember);
					} else {
						const start = spec.offset || 0;
						bytes = sourceBytes.slice(start, start + spec.size);
					}
					if (bytes.length !== spec.size)
						throw new Error(`wrong size ${bytes.length}, expected ${spec.size}`);
					const digest = await sha256HexBytes(bytes);
					if (digest !== spec.sha256)
						throw new Error(`SHA-256 mismatch ${digest}, expected ${spec.sha256}`);
					onlineRomCache.set(name, bytes);
					return bytes;
				} catch (e) {
					lastErr = e;
					console.warn(`[packager] online ROM ${name} failed via ${url}: ${e.message || e}`);
				}
			}
		}
	}
	throw new Error(`Online ROM fetch failed for ${name}: ${lastErr ? (lastErr.message || lastErr) : "no sources"}`);
}

/* Fetch the ROM images the package manifest needs: use the repo's `rom/`
 * directory first (local development/test), otherwise fetch the canonical
 * firmware online from RetroBIOS with SHA-256 verification (GitHub Pages and
 * any static deployment).  The optional AppleMouse II EPROM may be absent when
 * the package does not use slot 5; required ROMs are mandatory. */
async function fetchRomFiles(manifest) {
	const names = manifest.hardware?.roms || [];
	const base = new URL("../../rom/", location.href);
	const out = [];
	for (const name of names) {
		const required = name !== "342-0270.rom";
		let data = null;
		let localErr = null;
		try {
			const res = await fetch(new URL(encodeURIComponent(name), base), { cache: "no-store" });
			if (res.ok) data = new Uint8Array(await res.arrayBuffer());
			else localErr = `HTTP ${res.status}`;
		} catch (e) { localErr = e.message || String(e); }
		if (!data) {
			try { data = await fetchOnlineRom(name); }
			catch (e) {
				if (!required) {
					console.warn(`[packager] optional ROM unavailable: rom/${name} (${e.message || e})`);
					continue;
				}
				throw new Error(`ROM file rom/${name} unavailable locally${localErr ? ` (${localErr})` : ""} and online fetch failed: ${e.message || e}`);
			}
		}
		out.push({ name: "rom/" + name, data, rom: name });
	}
	return out;
}

function concatBytes(...arrays) {
	const len = arrays.reduce((n, a) => n + a.length, 0);
	const out = new Uint8Array(len);
	let off = 0;
	for (const a of arrays) { out.set(a, off); off += a.length; }
	return out;
}

/* Browser counterpart of scripts/gif-polyglot.mjs addCharsetComment: ensure the
 * first GIF blocks carry <meta charset="utf-8"> before the HTML payload so an
 * image-prefixed file opened as .html decodes the inline UTF-8 JS correctly. */
function gifWithCharset(u8) {
	if (u8.length < 14 || !/^GIF8[79]a$/.test(String.fromCharCode(...u8.subarray(0, 6)))) return u8;
	const probe = new TextDecoder("latin1").decode(u8.subarray(0, Math.min(1024, u8.length)));
	if (probe.includes('<meta charset="utf-8">')) return u8;
	const packed = u8[10];
	let at = 13;
	if (packed & 0x80) at += 3 * (1 << ((packed & 7) + 1));
	const text = encoder.encode('<meta charset="utf-8">');
	const ext = new Uint8Array(3 + text.length + 1);
	ext[0] = 0x21; ext[1] = 0xFE; ext[2] = text.length & 0xFF;
	ext.set(text, 3); ext[3 + text.length] = 0;
	return concatBytes(u8.subarray(0, at), ext, u8.subarray(at));
}

/* Same charset hint for PNG prefixes: insert a valid ancillary tEXt chunk after
 * IHDR so an HTML parser opening a PNG+HTML polyglot decodes inline JS as UTF-8.
 * The PNG decoder ignores the chunk, so the graphic stays valid. */
function pngWithCharset(u8) {
	if (u8.length < 33 || u8[0] !== 0x89 || u8[1] !== 0x50 || u8[2] !== 0x4E || u8[3] !== 0x47) return u8;
	const probe = new TextDecoder("latin1").decode(u8.subarray(0, Math.min(1024, u8.length)));
	if (probe.includes('<meta charset="utf-8">')) return u8;
	const keyword = encoder.encode("A2OS");
	const text = encoder.encode('<meta charset="utf-8">');
	const data = concatBytes(keyword, new Uint8Array([0]), text);
	const type = encoder.encode("tEXt");
	const len = new Uint8Array(4);
	write32BE(len, 0, data.length);
	const crcBytes = new Uint8Array(4);
	write32BE(crcBytes, 0, crc32(concatBytes(type, data)));
	const chunk = concatBytes(len, type, data, crcBytes);
	return concatBytes(u8.subarray(0, 33), chunk, u8.subarray(33));
}

/* Build the runnable single-file HTML: generic index.html (or a user's custom
   A2OS HTML shell) with the shared CSS, separate Emscripten module, generic
   UI JS, wasm bytes (base64), manifest, README text, license/notice bundle,
   ROM images, selected media and fonts embedded.  Generic UI recognizes these
   globals, auto-loads ROMs and boots.  Large embedded blobs are
   gzip-compressed and unpacked again in memory by fetchRelative(). */
const RUNTIME_REQUIRED_IDS = [
	"app", "appleCanvas", "veraCanvas", "applePanel", "veraPanel", "stage",
	"loadingOverlay", "errorOverlay", "loadStatus", "status", "statusText",
	"btnPause", "btnWarp", "btnReset", "btnReboot", "btnInfo", "btnSave", "btnLoad", "btnMute",
	"infoModal", "infoModalClose", "infoModalTitle", "infoModalBody",
	"btnTheme", "btnVeraFull2", "savInput", "appleMeta", "veraMeta", "mediaSub",
	"romHint", "mediaNote", "veraMouseHint", "veraTag", "bootHint", "btnBoot",
	"btnChooseRoms", "romInput", "romList", "romStatus", "romMessage", "diskMessage",
	"btnChooseHd", "hdInput", "hdName", "btnClearHd", "btnChooseFloppy1",
	"floppy1Input", "floppy1Name", "btnClearFloppy1", "btnChooseFloppy2", "floppy2Input",
	"floppy2Name", "btnClearFloppy2"
];

async function buildRuntimeHtml(runtimeFiles, manifest, mediaEntries, templateText, romEntries, readmeText, licenseEntries) {
	const map = new Map(runtimeFiles.map((f) => [f.name, f.data]));
	const decoder = new TextDecoder();
	let html = templateText || decoder.decode(map.get("index.html"));
	const css = decoder.decode(map.get("a2web-ui.css"));
	const emjs = decoder.decode(map.get("a2web.js"));
	const ui = decoder.decode(map.get("a2web-ui.js"));
	const wasm = map.get("a2web.wasm");
	if (!html || !wasm) throw new Error("custom runtime files are incomplete (run make custom)");
	if (!licenseEntries || licenseEntries.length !== LICENSE_BUNDLE_FILES.length)
		throw new Error("license bundle is incomplete");
	html = html.replace(/[ \t]*<link\b[^>]*href=["']a2web-ui\.css["'][^>]*>\s*/gi, "");
	html = html.replace(/[ \t]*<script\b[^>]*src=["']a2web\.js["'][^>]*>\s*<\/script>\s*/gi, "");
	html = html.replace(/[ \t]*<script\b[^>]*src=["']a2web-ui\.js["'][^>]*>\s*<\/script>\s*/gi, "");
	if (typeof DOMParser !== "function") throw new Error("DOMParser is unavailable for HTML template validation");
	const doc = new DOMParser().parseFromString(html, "text/html");
	const missing = RUNTIME_REQUIRED_IDS.filter((id) => !doc.getElementById(id));
	if (missing.length)
		throw new Error("HTML template is missing required A2OS element(s): #" + missing.join(", #"));
	const embedded = {};
	const licenseBundle = {
		schema: LICENSE_BUNDLE_SCHEMA,
		project: "A2OS-PKGR",
		spdx: "GPL-3.0-only",
		files: {}
	};
	const encodeEmbedded = async (bytes) => {
		const copy = new Uint8Array(bytes);
		if (copy.length >= 1024) {
			const gz = await gzipBytes(copy);
			if (gz && gz.length < copy.length) return { enc: "gzip", b64: bytesToBase64(gz) };
		}
		return bytesToBase64(copy);
	};
	const embed = async (name, bytes) => {
		if (!bytes) return;
		embedded[name] = await encodeEmbedded(bytes);
	};
	for (const name of ["fonts/font-normal.bmp", "fonts/font-reverse.bmp"]) {
		if (map.has(name)) await embed(name, map.get(name));
	}
	for (const e of mediaEntries || []) await embed(e.name, e.data);
	for (const e of romEntries || []) await embed(e.name, e.data);
	for (const e of licenseEntries) licenseBundle.files[e.name] = await encodeEmbedded(e.data);
	const configTag = `<script>
window.A2WEB_PACKAGE_MANIFEST = ${safeJson(manifest)};
window.A2WEB_EMBEDDED_ASSETS = ${safeJson(embedded)};
window.A2WEB_WASM_BASE64 = ${JSON.stringify(bytesToBase64(wasm))};
window.A2WEB_LICENSE_BUNDLE = ${safeJson(licenseBundle)};
</script>`;
	const readmeTag = readmeText
		? `<script type="application/json" id="package-readme">${safeJson(readmeText)}</script>`
		: "";
	const cssTag = `<style>\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
	const emTag = `<script>\n${emjs.replace(/<\/script/gi, "<\\/script")}\n</script>`;
	const uiTag = `<script>\n${ui.replace(/<\/script/gi, "<\\/script")}\n</script>`;
	if (html.includes("</head>")) html = html.replace("</head>", cssTag + "\n</head>");
	else html = cssTag + "\n" + html;
	const injected = configTag + "\n" + readmeTag + "\n" + emTag + "\n" + uiTag;
	if (html.includes("</body>")) html = html.replace("</body>", injected + "\n</body>");
	else html = html + "\n" + injected;
	return html;
}

/* Build the small external-file runtime shell used as ZIP/index.html.  Unlike
   the standalone single-file HTML/GIF/PNG outputs, the ZIP already carries raw
   rom/, wasm/a2web.js + wasm/a2web.wasm, ui/a2web-ui.css + ui/a2web-ui.js,
   fonts/, assets/ and manifest.json, so index.html only references those files
   and never duplicates wasm or disk-image bytes inside the HTML. */
function buildExternalRuntimeHtml(runtimeFiles, templateText) {
	const map = new Map(runtimeFiles.map((f) => [f.name, f.data]));
	const decoder = new TextDecoder();
	const html = templateText || decoder.decode(map.get("index.html"));
	if (!html) throw new Error("custom runtime template is missing (run make custom)");
	let shell = html;
	shell = shell.replace(/[ \t]*<link\b[^>]*href=["'](?:[^"']*\/)?a2web-ui\.css["'][^>]*>/gi,
		'<link rel="stylesheet" href="ui/a2web-ui.css">');
	shell = shell.replace(/[ \t]*<script\b[^>]*src=["'](?:[^"']*\/)?a2web\.js["'][^>]*>\s*<\/script>/gi,
		'<script src="wasm/a2web.js"></script>');
	shell = shell.replace(/[ \t]*<script\b[^>]*src=["'](?:[^"']*\/)?a2web-ui\.js["'][^>]*>\s*<\/script>/gi,
		'<script src="ui/a2web-ui.js"></script>');
	if (!/<link\b[^>]*href=["']ui\/a2web-ui\.css["']/i.test(shell)) {
		const link = '<link rel="stylesheet" href="ui/a2web-ui.css">\n';
		shell = /<\/head>/i.test(shell) ? shell.replace(/<\/head>/i, link + '</head>') : link + shell;
	}
	if (!/<script\b[^>]*src=["']wasm\/a2web\.js["']/i.test(shell)) {
		const script = '<script src="wasm/a2web.js"></script>\n';
		shell = /<\/body>/i.test(shell) ? shell.replace(/<\/body>/i, script + '</body>') : shell + script;
	}
	if (!/<script\b[^>]*src=["']ui\/a2web-ui\.js["']/i.test(shell)) {
		const script = '<script src="ui/a2web-ui.js"></script>\n';
		shell = /<\/body>/i.test(shell) ? shell.replace(/<\/body>/i, script + '</body>') : shell + script;
	}
	if (typeof DOMParser !== "function") throw new Error("DOMParser is unavailable for HTML template validation");
	const doc = new DOMParser().parseFromString(shell, "text/html");
	const missing = RUNTIME_REQUIRED_IDS.filter((id) => !doc.getElementById(id));
	if (missing.length)
		throw new Error("HTML template is missing required A2OS element(s): #" + missing.join(", #"));
	return shell;
}

/* ------------------------------------------------------------------- result */
const ZIP_IMAGE_MIME = {
	".gif": "image/gif", ".png": "image/png", ".bmp": "image/bmp",
	".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"
};
const ZIP_TEXT_EXTENSIONS = new Set([
	".txt", ".md", ".json", ".html", ".htm", ".js", ".css", ".sh", ".bat", ".prn"
]);
const ZIP_TEXT_NAMES = new Set(["LICENSE", "NOTICE"]);

/* Small, detached preview model for the ZIP result VIEW popup.  Text entries
 * keep their decoded source; image entries keep a Blob for an object URL; other
 * entries keep only the first bytes as hex so selecting one can explain it. */
function zipViewerEntries(parts) {
	const decoder = new TextDecoder();
	return parts.map((part) => {
		const ext = extensionOf(part.name);
		const imageType = ZIP_IMAGE_MIME[ext];
		let kind = "binary";
		if (imageType) kind = "image";
		else if (ZIP_TEXT_EXTENSIONS.has(ext) || ZIP_TEXT_NAMES.has(part.name)) kind = "text";
		const entry = { name: part.name, size: part.data.length, kind };
		if (kind === "text") {
			entry.text = decoder.decode(part.data);
		} else if (kind === "image") {
			entry.blob = new Blob([part.data], { type: imageType });
		} else {
			const head = part.data.subarray(0, Math.min(64, part.data.length));
			entry.hex = Array.from(head, (b) => b.toString(16).padStart(2, "0")).join(" ");
		}
		return entry;
	});
}

let resultViewerTrigger = null;
let resultViewerObjectUrls = [];
function clearResultViewerObjectUrls() {
	for (const url of resultViewerObjectUrls) URL.revokeObjectURL(url);
	resultViewerObjectUrls = [];
}

function buildZipViewer(file, body) {
	const entries = file.viewer && Array.isArray(file.viewer.entries) ? file.viewer.entries : [];
	const browser = el("div", "zip-browser");
	const sidebar = el("aside", "zip-sidebar");
	const sidebarHead = el("div", "zip-sidebar-head");
	sidebarHead.append(
		el("span", undefined, "ZIP CONTENTS"),
		el("span", "zip-sidebar-count", `${entries.length} files`)
	);
	const list = el("ul", "zip-entry-list");
	const preview = el("section", "zip-preview");
	const previewHead = el("div", "zip-preview-head");
	const previewName = el("span", "zip-preview-name");
	const previewMeta = el("span", "zip-preview-meta");
	previewHead.append(previewName, previewMeta);
	const previewContent = el("div", "zip-preview-content");
	preview.append(previewHead, previewContent);

	let activeButton = null;
	const showEntry = (entry, button) => {
		if (activeButton) {
			activeButton.classList.remove("active");
			activeButton.setAttribute("aria-pressed", "false");
		}
		activeButton = button;
		activeButton.classList.add("active");
		activeButton.setAttribute("aria-pressed", "true");
		previewName.textContent = entry.name;
		const kindLabel = entry.kind === "text" ? "text" : entry.kind === "image" ? "image" : "binary";
		previewMeta.textContent = `${formatBytes(entry.size)} · ${kindLabel}`;
		previewContent.replaceChildren();
		clearResultViewerObjectUrls();
		if (entry.kind === "text") {
			previewContent.append(el("pre", "zip-text", entry.text));
		} else if (entry.kind === "image" && entry.blob) {
			const wrap = el("div", "zip-image-preview");
			const img = el("img");
			const url = URL.createObjectURL(entry.blob);
			resultViewerObjectUrls.push(url);
			img.src = url;
			img.alt = entry.name + " preview";
			wrap.append(img);
			previewContent.append(wrap);
		} else {
			const note = el("div", "zip-binary-note");
			note.append(
				el("strong", undefined, "Binary file"),
				el("p", undefined, `This ${formatBytes(entry.size)} entry is binary data and is not rendered as text in the browser. Extract it from the ZIP to inspect the full bytes.`)
			);
			if (entry.hex) {
				note.append(
					el("p", undefined, "First bytes (hex):"),
					el("pre", "zip-hex", entry.hex)
				);
			}
			previewContent.append(note);
		}
	};

	for (const entry of entries) {
		const row = el("li", "zip-entry-row");
		const button = el("button", "zip-entry");
		button.type = "button";
		button.dataset.entry = entry.name;
		button.title = entry.name;
		button.setAttribute("aria-pressed", "false");
		button.append(
			el("span", "zip-entry-name", entry.name),
			el("span", "zip-entry-size", formatBytes(entry.size))
		);
		button.addEventListener("click", () => showEntry(entry, button));
		row.append(button);
		list.append(row);
	}
	sidebar.append(sidebarHead, list);
	browser.append(sidebar, preview);
	body.append(browser);

	const initialIndex = Math.max(0, entries.findIndex((entry) => entry.name === "manifest.json"));
	const initialButton = list.querySelectorAll("button.zip-entry")[initialIndex];
	if (initialButton) initialButton.click();
}

function openResultViewer(file, trigger, metaText) {
	const viewer = $("resultViewer");
	if (!file || !viewer || !viewer.hidden) return;
	resultViewerTrigger = trigger || null;
	const body = $("resultViewerBody");
	clearResultViewerObjectUrls();
	body.replaceChildren();
	body.classList.remove("is-image", "is-zip");
	$("resultViewerTitle").textContent = file.filename;
	$("resultViewerMeta").textContent = metaText || formatBytes(file.size);
	if (file.format === "gif" || file.format === "png") {
		body.classList.add("is-image");
		const img = el("img");
		img.src = file.url;
		img.alt = file.filename + " package image";
		body.append(img);
	} else if (file.format === "zip") {
		body.classList.add("is-zip");
		buildZipViewer(file, body);
	} else {
		body.append(el("p", "zip-binary-note", "This output format has no in-page viewer."));
	}
	viewer.hidden = false;
	document.documentElement.classList.add("result-viewer-open");
	$("resultViewerClose").focus({ preventScroll: true });
}
function closeResultViewer() {
	const viewer = $("resultViewer");
	if (!viewer || viewer.hidden) return;
	viewer.hidden = true;
	clearResultViewerObjectUrls();
	const body = $("resultViewerBody");
	body.replaceChildren();
	body.classList.remove("is-image", "is-zip");
	$("resultViewerTitle").textContent = "Package output";
	$("resultViewerMeta").textContent = "";
	document.documentElement.classList.remove("result-viewer-open");
	const trigger = resultViewerTrigger;
	resultViewerTrigger = null;
	if (trigger && trigger.isConnected) trigger.focus({ preventScroll: true });
}

function showResult(result) {
	const card = $("resultCard");
	card.classList.remove("hidden");
	const n = result.files.length;
	$("resultTitle").textContent = n > 1 ? "Packages ready" : "Package ready";
	$("resultSummary").textContent = `${n} file${n === 1 ? "" : "s"} ready: ${result.files.map((f) => f.filename).join(" + ")}.`;
	const filesEl = $("resultFiles");
	filesEl.replaceChildren();
	for (const f of result.files) {
		const row = el("div", "result-file");
		const main = el("div", "result-file-main");
		const name = el("span", "result-file-name", f.filename);
		name.title = f.filename;
		const metaBits = [formatBytes(f.size)];
		if (f.format === "zip") metaBits.push(`${f.entries.length} entries`, "runnable runtime");
		else if (f.format === "html") metaBits.push("single-file runtime");
		else if (f.format === "gif") metaBits.push(result.manifest?.assets?.gif?.builtin ? "built-in GIF template + HTML" : "custom GIF cover + HTML");
		else if (f.format === "png") metaBits.push(result.manifest?.assets?.png?.builtin ? "built-in PNG template + HTML" : "custom PNG cover + HTML");
		const metaText = metaBits.join(" · ");
		main.append(name, el("span", "result-file-meta", metaText));
		const link = el("a", "btn compact result-download", "⤓ Download");
		link.href = f.url;
		link.download = f.filename;
		link.title = "Download " + f.filename;
		if (f.format === "html") {
			const launch = el("a", "btn compact result-launch", "Launch");
			launch.href = f.url;
			launch.target = "_blank";
			launch.rel = "noopener noreferrer";
			launch.title = "Launch " + f.filename + " in a new tab";
			row.append(main, launch, link);
		} else if (f.format === "gif" || f.format === "png" || f.format === "zip") {
			const view = el("button", "btn compact result-view", "VIEW");
			view.type = "button";
			view.title = "View " + f.filename + (f.format === "zip" ? " contents" : " image");
			view.setAttribute("aria-label", "View " + f.filename + (f.format === "zip" ? " contents" : " image"));
			view.addEventListener("click", () => openResultViewer(f, view, metaText));
			row.append(main, view, link);
		} else {
			row.append(main, link);
		}
		filesEl.appendChild(row);
	}
}

async function createPackage() {
	if (busy) return null;
	const errors = collectErrors();
	if (errors.length) {
		showFormErrors(errors);
		updateUI();
		return null;
	}
	hideFormErrors();
	invalidateResult();
	busy = true;
	updateUI();
	try {
		await new Promise((resolve) => setTimeout(resolve, 25));
		const manifest = buildManifest();
		const runtimeFiles = await fetchRuntimeFiles();
		if (!runtimeFiles)
			throw new Error("Runnable runtime files unavailable. Serve this page over HTTP from the repo after `node scripts/build-web.mjs --profile custom`.");
		const licenseEntries = await fetchLicenseBundle();
		const romFiles = await fetchRomFiles(manifest);
		const mediaEntries = await collectMediaEntries();
		let customTemplateText = null;
		if (state.package.createFiles.html && state.package.assets.htmlTemplate) {
			const bytes = await readAssetBytes(state.package.assets.htmlTemplate);
			customTemplateText = new TextDecoder().decode(bytes);
		}
		const readmeText = buildReadme(manifest, true) + "\n";
		const needStandalone = state.package.createFiles.html || state.package.createFiles.gif || state.package.createFiles.png;
		const htmlText = needStandalone
			? await buildRuntimeHtml(runtimeFiles, manifest, mediaEntries, customTemplateText, romFiles, readmeText, licenseEntries)
			: null;
		const runtimeMap = new Map(runtimeFiles.map((f) => [f.name, f.data]));
		const base = slugify(state.package.name);
		const files = [];

		if (state.package.createFiles.zip) {
			const externalHtmlText = buildExternalRuntimeHtml(runtimeFiles, customTemplateText);
			const parts = [
				{ name: "manifest.json", data: encoder.encode(JSON.stringify(manifest, null, 2) + "\n") },
				{ name: "README.txt", data: encoder.encode(readmeText) },
				{ name: "index.html", data: encoder.encode(externalHtmlText) },
				...zipLauncherEntries(),
				...licenseEntries
			];
			parts.push(...romFiles);
			if (runtimeMap.has("a2web.wasm"))
				parts.push({ name: "wasm/a2web.wasm", data: runtimeMap.get("a2web.wasm") });
			if (runtimeMap.has("a2web.js"))
				parts.push({ name: "wasm/a2web.js", data: runtimeMap.get("a2web.js") });
			if (runtimeMap.has("a2web-ui.css"))
				parts.push({ name: "ui/a2web-ui.css", data: runtimeMap.get("a2web-ui.css") });
			if (runtimeMap.has("a2web-ui.js"))
				parts.push({ name: "ui/a2web-ui.js", data: runtimeMap.get("a2web-ui.js") });
			for (const name of ["fonts/font-normal.bmp", "fonts/font-reverse.bmp"]) {
				if (runtimeMap.has(name)) parts.push({ name, data: runtimeMap.get(name) });
			}
			if (state.package.zipEmbedAssets) {
				parts.push(...mediaEntries);
				parts.push(...await collectZipExtraEntries());
			}
			const blob = await makeZip(parts, state.package.zipCompression === "deflate");
			files.push({
				format: "zip",
				filename: base + ".zip",
				blob,
				size: blob.size,
				entries: parts.map((p) => ({ name: p.name, size: p.data.length })),
				viewer: { entries: zipViewerEntries(parts) }
			});
		}
		if (state.package.createFiles.html) {
			const blob = new Blob([htmlText], { type: "text/html;charset=utf-8" });
			files.push({ format: "html", filename: base + ".html", blob, size: blob.size, entries: null });
		}
		const htmlBytes = htmlText ? encoder.encode(htmlText) : null;
		if (state.package.createFiles.gif) {
			const cover = await readAssetBytes(effectiveImageAsset("gif"));
			const blob = new Blob([gifWithCharset(cover), htmlBytes], { type: "image/gif" });
			files.push({ format: "gif", filename: base + ".gif", blob, size: blob.size, entries: null });
		}
		if (state.package.createFiles.png) {
			const cover = await readAssetBytes(effectiveImageAsset("png"));
			const blob = new Blob([pngWithCharset(cover), htmlBytes], { type: "image/png" });
			files.push({ format: "png", filename: base + ".png", blob, size: blob.size, entries: null });
		}
		if (!files.length) throw new Error("No output files were created.");
		resultUrls = files.map((f) => URL.createObjectURL(f.blob));
		files.forEach((f, i) => { f.url = resultUrls[i]; });
		const result = { manifest, files, runtime: !!runtimeFiles };
		lastPackage = result;
		busy = false;
		updateUI();
		showResult(result);
		if (window.A2OSPackager) window.A2OSPackager.lastPackage = result;
		/* Trigger one download for each selected output file; the result card
		   also keeps links for re-downloading. */
		for (const f of files) {
			const a = document.createElement("a");
			a.href = f.url;
			a.download = f.filename;
			a.style.display = "none";
			document.body.appendChild(a);
			a.click();
			a.remove();
		}
		return result;
	} catch (err) {
		busy = false;
		updateUI();
		showFormErrors([{ message: "Package creation failed: " + (err && err.message || err), targetId: null }]);
		console.error(err);
		return null;
	}
}

/* ------------------------------------------------------------------- reset */
function resetAll() {
	if (busy) return;
	closeImageZoom();
	closeResultViewer();
	closePackagerInfo();
	invalidateResult();
	revokeAssetUrls();
	hideFormErrors();
	clearAllFieldMessages();
	state = initialState();
	memorySelectModel = null;
	for (const input of document.querySelectorAll(".file-input")) input.value = "";
	updateUI();
}

/* -------------------------------------------------------------------- theme */
const THEME_KEY = "a2os-theme";
function applyTheme(theme, persist) {
	const light = theme === "light";
	document.documentElement.dataset.theme = light ? "light" : "dark";
	const btn = $("btnTheme");
	btn.textContent = light ? "☀ Light" : "🌙 Dark";
	btn.title = light ? "Switch to dark theme" : "Switch to light theme";
	btn.setAttribute("aria-pressed", light ? "true" : "false");
	if (persist) {
		try { localStorage.setItem(THEME_KEY, light ? "light" : "dark"); } catch (e) { /* unavailable */ }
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

/* ------------------------------------------------------------------ wiring */
function applyPreset(id) {
	const key = PRESETS[id] ? id : "custom";
	const p = PRESETS[key];
	state.hardware.preset = key;
	state.hardware.model = p.model;
	state.hardware.memory = p.memory;
	state.slots = { ...p.slots };
	state.vera.board = p.vera.board;
	state.vera.ym2151 = p.vera.ym2151;
	state.vera.ym2151Prev = p.vera.ym2151Prev;
	state.vera.renderer = p.vera.renderer;
	state.vera.irq = p.vera.irq;
	memorySelectModel = null;
	touch();
}
function markCustomized() {
	/* Any manual hardware/slot/VERA edit after a sample preset is a custom setup. */
	if (state.hardware.preset !== "custom") state.hardware.preset = "custom";
}

function wireEvents() {
	$("btnTheme").addEventListener("click", toggleTheme);
	$("btnInfo").addEventListener("click", openPackagerInfo);
	$("packagerInfoClose").addEventListener("click", closePackagerInfo);
	$("packagerInfoModal").addEventListener("click", (e) => {
		if (e.target === $("packagerInfoModal")) closePackagerInfo();
	});
	$("presetSelect").addEventListener("change", (e) => {
		if (busy) return;
		applyPreset(e.target.value);
	});

	wireZoomPreview("gif", "gifPreview");
	wireZoomPreview("png", "pngPreview");
	$("imageZoomClose").addEventListener("click", closeImageZoom);
	$("imageZoom").addEventListener("click", (e) => {
		if (e.target === $("imageZoom")) closeImageZoom();
	});
	$("resultViewerClose").addEventListener("click", closeResultViewer);
	$("resultViewer").addEventListener("click", (e) => {
		if (e.target === $("resultViewer")) closeResultViewer();
	});
	window.addEventListener("keydown", (e) => {
		if (!$("packagerInfoModal").hidden) {
			if (e.key === "Escape" || e.code === "F1") {
				e.preventDefault();
				closePackagerInfo();
			}
			return;
		}
		if (!$("resultViewer").hidden) {
			if (e.key === "Escape") {
				e.preventDefault();
				closeResultViewer();
			}
			return;
		}
		if (e.code === "F1" && !e.ctrlKey && !e.shiftKey && !e.altKey) {
			e.preventDefault();
			openPackagerInfo();
			return;
		}
		if (e.key === "Escape" && !$("imageZoom").hidden) {
			e.preventDefault();
			closeImageZoom();
		}
	});

	for (const r of document.querySelectorAll('input[name="model"]'))
		r.addEventListener("change", () => {
			if (!r.checked) return;
			state.hardware.model = r.value;
			const opts = getMemoryOptions(r.value);
			if (!opts.some((o) => o.value === state.hardware.memory))
				state.hardware.memory = opts[0].value;
			markCustomized();
			touch();
		});
	$("memorySelect").addEventListener("change", (e) => {
		state.hardware.memory = e.target.value;
		markCustomized();
		touch();
	});

	for (const slot of SLOTS) {
		$("slot" + slot + "Card").addEventListener("change", (e) => {
			const value = e.target.value;
			state.slots["slot" + slot] = value;
			if (slot === "2" && value === "vera" && state.slots.slot4 === "vera")
				state.slots.slot4 = "none";
			if (slot === "4" && value === "vera" && state.slots.slot2 === "vera")
				state.slots.slot2 = "none";
			/* one SNES MAX at a time: slot 1 or slot 4 */
			if (slot === "1" && value === "snesmax" && state.slots.slot4 === "snesmax")
				state.slots.slot4 = "none";
			if (slot === "4" && value === "snesmax" && state.slots.slot1 === "snesmax")
				state.slots.slot1 = "none";
			/* one Z-80 SoftCard at a time: slot 2 or slot 4 */
			if (value === "softcard" && slot !== "3") {
				const other = slot === "2" ? "4" : "2";
				if (state.slots["slot" + other] === "softcard")
					state.slots["slot" + other] = "none";
			}
			markCustomized();
			touch();
		});
	}

	for (const r of document.querySelectorAll('input[name="veraYm"]'))
		r.addEventListener("change", () => {
			if (!r.checked) return;
			state.vera.ym2151 = r.value === "on";
			if (state.vera.board === "a2vera") state.vera.ym2151Prev = state.vera.ym2151;
			markCustomized();
			touch();
		});
	$("veraBoard").addEventListener("change", (e) => {
		const value = e.target.value;
		const old = state.vera.board;
		if (value !== "a2vera") {
			if (old === "a2vera") state.vera.ym2151Prev = state.vera.ym2151;
			state.vera.ym2151 = false;
		} else {
			state.vera.ym2151 = state.vera.ym2151Prev !== false;
		}
		state.vera.board = value;
		markCustomized();
		touch();
	});
	$("veraRenderer").addEventListener("change", (e) => {
		state.vera.renderer = e.target.value;
		markCustomized();
		touch();
	});
	for (const r of document.querySelectorAll('input[name="veraIrq"]'))
		r.addEventListener("change", () => {
			if (!r.checked) return;
			state.vera.irq = r.value === "on";
			markCustomized();
			touch();
		});

	for (const r of document.querySelectorAll('input[name="sdlVersion"]'))
		r.addEventListener("change", () => {
			if (!r.checked) return;
			state.package.sdlVersion = r.value;
			touch();
		});
	$("packageName").addEventListener("input", (e) => {
		state.package.name = e.target.value;
		touch();
	});
	$("packageVersion").addEventListener("input", (e) => {
		state.package.version = e.target.value;
		touch();
	});
	$("packageHotkey").addEventListener("input", (e) => {
		state.package.hotkey = e.target.value;
		touch();
	});
	$("defaultSpeed").addEventListener("change", (e) => {
		state.package.defaultSpeedMHz = e.target.value;
		touch();
	});
	$("chkGif").addEventListener("change", (e) => { state.package.createFiles.gif = e.target.checked; touch(); });
	$("chkPng").addEventListener("change", (e) => { state.package.createFiles.png = e.target.checked; touch(); });
	$("chkHtml").addEventListener("change", (e) => { state.package.createFiles.html = e.target.checked; touch(); });
	$("chkZip").addEventListener("change", (e) => { state.package.createFiles.zip = e.target.checked; touch(); });
	$("chkEmbedAssets").addEventListener("change", (e) => { state.package.zipEmbedAssets = e.target.checked; touch(); });
	$("zipCompression").addEventListener("change", (e) => { state.package.zipCompression = e.target.value; touch(); });

	wirePicker("btnChooseSdcard", "sdcardInput", handleSdcard);
	wirePicker("btnChooseFloppy1", "floppy1Input", (file) => handleFloppy("1", file));
	wirePicker("btnChooseFloppy2", "floppy2Input", (file) => handleFloppy("2", file));
	wirePicker("btnChooseHd", "hdInput", (file) => handleHardDisk("1", file));
	wirePicker("btnChooseHd2", "hd2Input", (file) => handleHardDisk("2", file));
	wirePicker("btnChooseGif", "gifInput", (file) => handleCustomImage("gif", file));
	wirePicker("btnChoosePng", "pngInput", (file) => handleCustomImage("png", file));
	wirePicker("btnChooseHtml", "htmlInput", handleHtmlTemplate);

	$("btnClearSdcard").addEventListener("click", () => {
		if (busy || !state.vera.sdcard) return;
		state.vera.sdcard = null; setFieldMessage("sdcardMessage", ""); touch();
	});
	$("btnClearFloppy1").addEventListener("click", () => {
		if (busy || !state.disks.floppy1) return;
		state.disks.floppy1 = null; setFieldMessage("floppy1Message", ""); touch();
	});
	$("btnClearFloppy2").addEventListener("click", () => {
		if (busy || !state.disks.floppy2) return;
		state.disks.floppy2 = null; setFieldMessage("floppy2Message", ""); touch();
	});
	$("btnClearHd").addEventListener("click", () => {
		if (busy || !state.disks.hardDisk) return;
		state.disks.hardDisk = null; setFieldMessage("hdMessage", ""); touch();
	});
	$("btnClearHd2").addEventListener("click", () => {
		if (busy || !state.disks.hardDisk2) return;
		state.disks.hardDisk2 = null; setFieldMessage("hd2Message", ""); touch();
	});
	$("btnClearGif").addEventListener("click", () => {
		if (busy) return;
		const a = state.package.assets.gif;
		if (a && a.url) URL.revokeObjectURL(a.url);
		state.package.assets.gif = null; setFieldMessage("gifMessage", ""); touch();
	});
	$("btnClearPng").addEventListener("click", () => {
		if (busy) return;
		const a = state.package.assets.png;
		if (a && a.url) URL.revokeObjectURL(a.url);
		state.package.assets.png = null; setFieldMessage("pngMessage", ""); touch();
	});
	$("btnClearHtml").addEventListener("click", () => {
		if (busy || !state.package.assets.htmlTemplate) return;
		state.package.assets.htmlTemplate = null; setFieldMessage("htmlMessage", ""); touch();
	});

	$("btnCreate").addEventListener("click", createPackage);
	$("btnRestart").addEventListener("click", resetAll);
}

/* --------------------------------------------------------------------- init */
loadTheme();
initSlotSelects();
const templatesReady = initTemplateAssets();
wireEvents();
updateUI();
if (!templatesReady) reloadTemplateBundle();

window.A2OSPackager = {
	ready: true,
	schema: "a2os.package/v1",
	getManifest: buildManifest,
	getErrors: collectErrors,
	getWarnings: collectWarnings,
	createPackage,
	resetAll,
	lastPackage: null
};
