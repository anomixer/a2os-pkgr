#!/usr/bin/env node
/* build-web.mjs -- build the A2OS browser profiles.
 *
 *   node scripts/build-web.mjs [options]
 *     --profile NAME  "a2vera" (default): Sample A2VERA Title -> BEVERAGE
 *                     one-file HTML + GIF/ZIP polyglot (web/a2os.*)
 *                     "a2": Sample A2 Title -> Ultima V one-file packaged
 *                     runtime HTML + GIF/ZIP polyglot (web/a2.*)
 *                     "custom": general package-creator runtime: separate
 *                     index.html + a2web.js + a2web.wasm + UI (web/custom/),
 *                     no embedded media, used by the Packager Web UI
 *     --hd FILE       ProDOS hard disk to embed for a2/a2vera
 *                     a2 default: ../apple2ts/public/disks/Ultima V.hdv
 *                     a2vera default: ../beverage/BEVERAGE.hdv
 *     --out FILE|DIR  a2/a2vera: output HTML (a2: web/a2.html,
 *                     a2vera: web/a2os.html)
 *                     custom: output directory (default: web/custom)
 *     --gif-out FILE  output GIF+HTML polyglot (a2: web/a2.gif,
 *                     a2vera: web/a2os.gif)
 *     --gif FILE      use an existing GIF as the polyglot cover
 *                     (a2 default: built-in Packager template.gif)
 *     --no-gif        skip the GIF+HTML polyglot
 *     --emsdk DIR     Emscripten SDK root (default: $EMSDK, C:/dev/emsdk, ~/emsdk)
 *     --core-dir DIR  a2emu-vera checkout (default: third_party/a2emu-vera)
 *     --keep-js       a2vera: leave web/build/a2web.js around for inspection
 *
 * It compiles src/a2web.c + the Apple II / VERA core (third_party/a2emu-vera
 * submodule) + the YM2151 with Emscripten.  a2vera builds the branded A2OS
 * BEVERAGE page; a2 builds the Sample A2 Title (Ultima V, Mockingboard 4+5, no
 * VERA) packaged runtime using the generic packaged-runtime UI; custom builds
 * the separate multi-file runtime the Packager Web UI uses for general packages.
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildCoverGif, addCharsetComment } from "./gif-polyglot.mjs";
import { buildA2veraCover } from "./cover-art.mjs";
import { wrapGifHtmlZip } from "./zip-polyglot.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isWin = process.platform === "win32";

const POLYGLOT_README = `A2OS + BEVERAGE - GIF / HTML / ZIP polyglot
=================================================

This single file works three ways:
* GIF: open it in a browser or image viewer to watch the 5-frame cover
  (BEVERAGE park preview DAY/NIGHT, the two VERA screenshots, instruction card).
* HTML: copy or rename it to .html, then open it in Chrome/Edge/Firefox/Safari
  (WebAssembly + DecompressionStream) to boot A2OS.
* ZIP: copy or rename it to .zip and extract it; you get this README, a
  standalone a2os.html, and the parts the page was built from:
    BEVERAGE.hdv            32 MB bootable ProDOS hard-disk image
    wasm/a2web.wasm         the Apple II + VERA emulator core compiled to wasm
    wasm/a2web.js           its Emscripten JS glue (same module, separate files)
    rom/*                   enhanced IIe ROM set: 342-0303 + 342-0304 (enhanced CPU),
                            342-0265 (enhanced video/character ROM), diskII.rom
                            (Disk II slot 6) and 342-0270 (Mouse card EPROM).
                            No appleII+.rom, no unenhanced 342-0134/0135/0133 and
                            no II+ BMP fonts: A2OS runs an enhanced IIe only.
    ui/*                    page stylesheet and UI glue JS
  The extracted HTML boots the same machine.

WHAT BOOTS
- Apple //e (Enhanced), 64 KB aux, VERA in slot 2, AppleMouse II in slot 5,
  BEVERAGE.hdv (32 MB ProDOS) in slot 7; BEVERAGE loads in about 9-10 s.
- Audio starts after the first click/key (browser autoplay policy).
- Controls: arrows/WASD/IJKL and Enter/Space in BEVERAGE, T = DAY/NIGHT,
  M = mute the in-game music, Q/Esc = quit. F4 = mute browser audio,
  F9 = cycles CPU speed 1MHz / 2MHz / 4MHz, F10 = pause, F11 = warm reset, F12 = cold reboot (the
  Speed / Reboot toolbar buttons do the same); Ctrl/Alt/Meta chords are locked to the
  Apple II (Ctrl+P, Open-Apple+Q, ...).
  NumPad 1/3/5/2 = joystick; mouse over the VERA canvas drives the AppleMouse II
  cursor (absolute mapping, host cursor hidden while the card is on).
- Size buttons under the screens: Apple II 1x / 1.5x / 2x / 2.5x / 3x (default
  2.5x = 700x480), VERA 320x240 / 640x480 (default 640x480) and Fullscreen.
  At Apple 1x + VERA 320x240, VERA is fitted to the Apple monitor width
  (280x210 on screen) so the right monitor does not stick out wider.
- Apple ROMs and BEVERAGE.hdv are copyrighted. This package is for personal use
  where you own the hardware/ROMs; it is git-ignored in the a2os-pkgr repo.
- Disk writes stay in memory (no IndexedDB persistence yet); reload resets.
`;

function parseArgs(argv) {
	const o = {
		profile: "a2vera",
		hd: null,
		out: null,
		gifOut: null,
		gif: null,
		noGif: false,
		emsdk: process.env.EMSDK || "",
		coreDir: path.resolve(root, "third_party", "a2emu-vera"),
		keepJs: false
	};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--profile") o.profile = argv[++i] || "";
		else if (a === "--hd") o.hd = path.resolve(argv[++i] || "");
		else if (a === "--out") o.out = path.resolve(argv[++i] || "");
		else if (a === "--gif-out") o.gifOut = path.resolve(argv[++i] || "");
		else if (a === "--gif") o.gif = path.resolve(argv[++i] || "");
		else if (a === "--no-gif") o.noGif = true;
		else if (a === "--emsdk") o.emsdk = path.resolve(argv[++i] || "");
		else if (a === "--core-dir") o.coreDir = path.resolve(argv[++i] || "");
		else if (a === "--keep-js") o.keepJs = true;
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/build-web.mjs [--profile custom|a2|a2vera] [--hd FILE] [--out FILE|DIR] [--gif-out FILE] [--gif FILE] [--no-gif] [--emsdk DIR] [--core-dir DIR] [--keep-js]");
			process.exit(0);
		} else { console.error("build-web: unknown argument " + a); process.exit(2); }
	}
	if (o.profile !== "custom" && o.profile !== "a2" && o.profile !== "a2vera") {
		console.error("build-web: --profile must be custom, a2, or a2vera (got " + o.profile + ")");
		process.exit(2);
	}
	if (o.profile === "custom") {
		if (!o.out) o.out = path.resolve(root, "web", "custom");
	} else if (o.profile === "a2") {
		if (!o.hd) o.hd = path.resolve(root, "..", "apple2ts", "public", "disks", "Ultima V.hdv");
		if (!o.out) o.out = path.resolve(root, "web", "a2.html");
		if (!o.gifOut) o.gifOut = path.resolve(root, "web", "a2.gif");
	} else {
		if (!o.hd) o.hd = path.resolve(root, "..", "beverage", "BEVERAGE.hdv");
		if (!o.out) o.out = path.resolve(root, "web", "a2os.html");
		if (!o.gifOut) o.gifOut = path.resolve(root, "web", "a2os.gif");
	}
	return o;
}

function findEmsdk(explicit) {
	const cands = [explicit, process.env.EMSDK, "C:/dev/emsdk", path.join(os.homedir(), "emsdk")]
		.filter(Boolean);
	for (const dir of cands) {
		const bin = path.join(dir, "upstream", "emscripten", isWin ? "emcc.exe" : "emcc");
		if (fs.existsSync(bin)) {
			return {
				emcc: bin,
				emxx: path.join(dir, "upstream", "emscripten", isWin ? "em++.exe" : "em++"),
				cfg: fs.existsSync(path.join(dir, ".emscripten")) ? path.join(dir, ".emscripten") : null
			};
		}
	}
	return { emcc: "emcc", emxx: "em++", cfg: null };
}

function run(cmd, args, env, label) {
	process.stdout.write((label || path.basename(cmd)) + "\n");
	const r = spawnSync(cmd, args, { cwd: root, env, stdio: "inherit" });
	if (r.error) throw r.error;
	if (r.status !== 0) throw new Error((label || cmd) + " failed with exit code " + r.status);
}

function scriptJson(value) {
	/* Safe inline JSON for <script> blocks (JSON escapes optional '<'). */
	return JSON.stringify(value).replace(/</g, "\\u003c");
}

function buildEmbeddedRecord(entries) {
	const embedded = {};
	for (const [name, bytes] of entries) {
		if (!bytes) continue;
		let value;
		if (bytes.length >= 1024) {
			const gz = zlib.gzipSync(bytes, { level: 9 });
			if (gz.length < bytes.length) value = { enc: "gzip", b64: gz.toString("base64") };
		}
		if (!value) value = bytes.toString("base64");
		embedded[name] = value;
	}
	return embedded;
}

function buildA2Package(o, es, env, buildDir, romDir, requiredRoms, commonLinkArgs, linkDeps) {
	const hdBuf = fs.readFileSync(o.hd);
	const hdName = path.basename(o.hd);
	const hdExt = path.extname(hdName).toLowerCase() || ".hdv";
	const outputs = o.noGif ? ["html"] : ["gif", "html", "zip"];
	const templateGifPath = path.join(root, "web", "packager", "template.gif");
	let templateGifBytes = null;
	if (!o.noGif) templateGifBytes = fs.existsSync(templateGifPath) ? fs.readFileSync(templateGifPath) : null;

	const manifest = {
		schema: "a2os.package/v1",
		generatedAt: new Date().toISOString(),
		package: {
			name: "Ultima V",
			version: "1.0.0",
			hotkey: "",
			sdlVersion: "v2",
			renderer: "canvas2d",
			webgl: false,
			defaultSpeedMHz: 1,
			outputs
		},
		hardware: {
			preset: "a2",
			model: "iiee",
			label: "Apple //e (Enhanced)",
			cpu: "65C02",
			memory: "128 KB",
			memoryOption: "128",
			aux: "64K",
			roms: requiredRoms.slice()
		},
		slots: {
			slot1: "none",
			slot2: "none",
			slot3: "none",
			slot4: "mockingboard",
			slot5: "mockingboard",
			slot6: "disk-ii",
			slot7: "hard-disk-controller"
		},
		vera: null,
		cards: {
			mockingboard: { slot: 4, slots: [4, 5] },
			snesmax: null,
			ssc: null,
			vidhd: null,
			softcard: null,
			appleMouse: null,
			diskII: { drive1: null, drive2: null },
			hardDiskController: {
				drive1: { name: hdName, size: hdBuf.length, extension: hdExt },
				drive2: null
			}
		},
		assets: {
			gif: templateGifBytes ? {
				name: "a2os-template.gif", size: templateGifBytes.length, width: 640, height: 360,
				frames: 3, builtin: true
			} : null,
			png: null,
			htmlTemplate: null
		},
		output: {
			formats: outputs,
			zip: outputs.includes("zip") ? { embedAssets: true, compression: "deflate" } : null
		},
		warnings: []
	};

	const partsDir = path.join(buildDir, "parts-a2");
	fs.mkdirSync(partsDir, { recursive: true });
	const sepJs = path.join(partsDir, "a2web.js");
	const sepWasm = path.join(partsDir, "a2web.wasm");
	run(es.emxx, [...commonLinkArgs, "-o", sepJs, ...linkDeps], env, "link a2web.js + a2web.wasm (separate module)");
	if (!fs.existsSync(sepJs) || !fs.existsSync(sepWasm))
		throw new Error("emcc did not produce the a2 package parts");
	const jsBytes = fs.readFileSync(sepJs);
	const wasmBytes = fs.readFileSync(sepWasm);

	/* Self-contained single-file package HTML built from the custom/generic
	   packaged-runtime template + UI. */
	const template = fs.readFileSync(path.join(root, "web", "generic.template.html"), "utf8");
	const cssBytes = fs.readFileSync(path.join(root, "web", "a2web-ui.css"));
	const uiBytes = fs.readFileSync(path.join(root, "web", "a2web-ui-generic.js"));
	const css = cssBytes.toString("utf8").replace(/<\/style/gi, "<\\/style");
	const emjs = jsBytes.toString("utf8").replace(/<\/script/gi, "<\\/script");
	const ui = uiBytes.toString("utf8").replace(/<\/script/gi, "<\\/script");
	const embeddedEntries = [];
	for (const r of requiredRoms) embeddedEntries.push([`rom/${r}`, fs.readFileSync(path.join(romDir, r))]);
	embeddedEntries.push([`assets/hard-disk-1${hdExt}`, hdBuf]);
	const embedded = buildEmbeddedRecord(embeddedEntries);
	const readmeText = [
		"A2OS — Sample A2 Title (Ultima V)",
		"=====================================",
		"",
		`Package: ${manifest.package.name} v${manifest.package.version}`,
		`Preset: ${manifest.hardware.preset} (Sample A2 Title, Ultima V example)`,
		`Hardware: ${manifest.hardware.label} · ${manifest.hardware.memory} · aux ${manifest.hardware.aux} · ${manifest.hardware.cpu}`,
		"Slots: slot1=none, slot2=none, slot3=none, slot4=mockingboard, slot5=mockingboard, slot6=disk-ii, slot7=hard-disk-controller",
		`Cards: Mockingboard slots 4+5 · Hard Disk D1: ${hdName}`,
		"",
		"Boot: open a2.html directly in a modern browser (no server needed); it embeds",
		"the enhanced IIe ROMs, Ultima V hard disk, Emscripten wasm, UI and manifest.",
		"If a GIF polyglot was generated, rename/copy a2.gif to .zip to extract",
		"index.html + manifest.json + raw ROM/HDV/wasm/UI assets, or open it as an",
		"image to view the cover.",
		"Keyboard: Ultima V uses standard Apple II keys; Mockingboard music is active",
		"in slots 4+5. Audio starts after the first click/key.",
		"",
		"Included ROM/HDV images remain subject to Apple/software copyright clearance."
	].join("\n") + "\n";

	const configTag = `<script>
window.A2WEB_PACKAGE_MANIFEST = ${scriptJson(manifest)};
window.A2WEB_EMBEDDED_ASSETS = ${scriptJson(embedded)};
window.A2WEB_WASM_BASE64 = ${JSON.stringify(wasmBytes.toString("base64"))};
</script>`;
	const readmeTag = `<script type="application/json" id="package-readme">${scriptJson(readmeText)}</script>`;
	const cssTag = `<style>\n${css}\n</style>`;
	const emTag = `<script>\n${emjs}\n</script>`;
	const uiTag = `<script>\n${ui}\n</script>`;
	let html = template;
	html = html.replace(/[ \t]*<link\b[^>]*href=["']a2web-ui\.css["'][^>]*>\s*/gi, "");
	html = html.replace(/[ \t]*<script\b[^>]*src=["']a2web\.js["'][^>]*>\s*<\/script>\s*/gi, "");
	html = html.replace(/[ \t]*<script\b[^>]*src=["']a2web-ui\.js["'][^>]*>\s*<\/script>\s*/gi, "");
	if (html.includes("</head>")) html = html.replace("</head>", cssTag + "\n</head>");
	else html = cssTag + "\n" + html;
	const injected = configTag + "\n" + readmeTag + "\n" + emTag + "\n" + uiTag;
	if (html.includes("</body>")) html = html.replace("</body>", injected + "\n</body>");
	else html = html + "\n" + injected;

	fs.mkdirSync(path.dirname(o.out), { recursive: true });
	const htmlBuf = Buffer.from(html, "utf8");
	fs.writeFileSync(o.out, htmlBuf);
	console.log("wrote " + path.relative(root, o.out) + "  (" + (htmlBuf.length / 1048576).toFixed(2) +
		" MiB HTML; Sample A2 Title Ultima V package; no VERA; Mockingboard 4+5)");

	if (!o.noGif) {
		let cover = null;
		if (o.gif) {
			if (!fs.existsSync(o.gif)) throw new Error("GIF cover not found: " + o.gif);
			cover = addCharsetComment(fs.readFileSync(o.gif));
		} else if (templateGifBytes) {
			cover = addCharsetComment(templateGifBytes);
		}
		if (cover) {
			const archiveFiles = [
				{ name: "manifest.json", data: Buffer.from(JSON.stringify(manifest, null, 2) + "\n") },
				...requiredRoms.map((r) => ({ name: `rom/${r}`, data: fs.readFileSync(path.join(romDir, r)) })),
				{ name: `assets/hard-disk-1${hdExt}`, data: hdBuf },
				{ name: "wasm/a2web.wasm", data: wasmBytes },
				{ name: "wasm/a2web.js", data: jsBytes },
				{ name: "ui/a2web-ui.css", data: cssBytes },
				{ name: "ui/a2web-ui.js", data: uiBytes }
			];
			const poly = wrapGifHtmlZip({
				gif: cover, html: htmlBuf, readme: readmeText, files: archiveFiles, htmlName: "index.html"
			});
			fs.mkdirSync(path.dirname(o.gifOut), { recursive: true });
			fs.writeFileSync(o.gifOut, poly);
			console.log("wrote " + path.relative(root, o.gifOut) + "  (" + (poly.length / 1048576).toFixed(2) +
				" MiB GIF+HTML+ZIP polyglot; .gif shows cover, .html boots, .zip extracts index.html + manifest.json + Ultima V.hdv + ROMs + wasm + UI)");
		}
	}
	fs.rmSync(partsDir, { recursive: true, force: true });
}

function main() {
	const o = parseArgs(process.argv.slice(2));
	const isCustom = o.profile === "custom";
	const isA2 = o.profile === "a2";
	if (!isCustom && !fs.existsSync(o.hd)) {
		console.error("build-web: hard disk image not found: " + o.hd +
			"\n  use --hd FILE to point at " + (isA2 ? "Ultima V.hdv" : "BEVERAGE.hdv"));
		process.exit(2);
	}
	if (!fs.existsSync(path.join(o.coreDir, "a2core.c"))) {
		console.error("build-web: a2emu-vera core not found at " + o.coreDir +
			"\n  run: git submodule update --init --recursive (or pass --core-dir DIR)");
		process.exit(2);
	}
	const romDir = path.join(root, "rom");
	/* a2/a2vera embedded profiles run an enhanced IIe only, so the embedded
	   /rom set is just the enhanced CPU pair + video ROM + Disk II + optional
	   Mouse EPROM.  appleII+.rom, unenhanced IIe 342-0134/0135/0133 and II+ BMP
	   fonts are not needed.  The custom profile embeds no ROMs: the page's
	   file pickers supply them. */
	const requiredRoms = ["diskII.rom", "342-0303.rom", "342-0304.rom", "342-0265.rom"];
	if (!isCustom) {
		for (const r of requiredRoms) {
			if (!fs.existsSync(path.join(romDir, r))) {
				console.error("build-web: " + path.join(romDir, r) + " missing (the Apple ROMs are not in the repo; see README.md)");
				process.exit(2);
			}
		}
		if (o.profile === "a2vera" && !fs.existsSync(path.join(romDir, "342-0270.rom")))
			console.warn("build-web: rom/342-0270.rom (AppleMouse II EPROM) not found; the emulator will use the mouse-card stub");
	}
	const es = findEmsdk(o.emsdk);
	const env = { ...process.env };
	if (es.cfg) env.EM_CONFIG = es.cfg;

	const buildDir = path.join(root, "web", "build");
	fs.mkdirSync(buildDir, { recursive: true });

	const srcDir = path.join(root, "src");
	const cObjects = [];
	const webObj = path.join(buildDir, "a2web.o");
	cObjects.push(webObj);
	run(es.emcc, ["-O2", "-std=gnu17", "-I", o.coreDir, "-I", srcDir, "-c",
		path.join(srcDir, "a2web.c"), "-o", webObj], env, "cc src/a2web.c");
	for (const s of ["a2core", "puce6502", "veracore", "qd_blit", "veraqd", "sdcard", "mousecard", "mockingboard", "ssc", "vidhd", "softcard", "z80"]) {
		const obj = path.join(buildDir, s + ".o");
		cObjects.push(obj);
		run(es.emcc, ["-O2", "-std=gnu17", "-I", o.coreDir, "-c",
			path.join(o.coreDir, s + ".c"), "-o", obj], env, "cc " + s + ".c");
	}
	/* Upstream ym2151.cpp has a local FILE *logf that collides with math.h's
	   logf() under Emscripten; build a renamed copy without touching the submodule. */
	const ymObj = path.join(buildDir, "ym2151.o");
	const ymTmp = path.join(buildDir, "ym2151.cpp");
	let ymSrcText = fs.readFileSync(path.join(o.coreDir, "ym2151.cpp"), "utf8");
	ymSrcText = ymSrcText.replace(/\blogf\b/g, "ymlog_f");
	fs.writeFileSync(ymTmp, ymSrcText);
	run(es.emxx, ["-O2", "-std=c++17", "-I", o.coreDir, "-c", ymTmp, "-o", ymObj], env, "cxx ym2151.cpp");
	const ymfmObj = path.join(buildDir, "ymfm_opm.o");
	run(es.emxx, ["-O2", "-std=c++17", "-I", o.coreDir, "-w", "-c",
		path.join(o.coreDir, "extern", "ymfm", "ymfm_opm.cpp"), "-o", ymfmObj], env, "cxx ymfm_opm.cpp");

	const outJs = path.join(buildDir, "a2web.js");
	const exportedFunctions = [
		"_main",
		"_a2web_audio_take", "_a2web_audio_drain", "_a2web_audio_buffer",
		"_a2web_apple_buffer", "_a2web_vera_buffer", "_a2web_frame_count",
		"_a2web_key", "_a2web_anykey", "_a2web_mouse_on",
		"_a2web_mouse_move", "_a2web_mouse_move_abs", "_a2web_mouse_button",
		"_a2web_paddle", "_a2web_pushbutton",
		"_a2web_set_paused", "_a2web_set_speed", "_a2web_reset", "_a2web_cold_boot",
		"_a2web_vera_card", "_a2web_is_veraqd", "_a2web_ym_enabled", "_a2web_vera_slot",
		"_a2web_snesmax_slot", "_a2web_diskii_enabled",
		"_a2web_vidhd_slot", "_a2web_shr_active", "_a2web_vidhd_newvideo",
		"_a2web_apple_width", "_a2web_apple_height",
		"_a2web_softcard_slot", "_a2web_z80_active", "_a2web_z80_pc",
		"_a2web_z80_reg", "_a2web_z80_set_reg", "_a2web_z80_mem_write", "_a2web_z80_step",
		"_a2web_mockingboard_count", "_a2web_mockingboard_slot", "_a2web_mockingboard_irq",
		"_a2web_mockingboard_write_reg", "_a2web_mockingboard_read_reg",
		"_a2web_mockingboard_advance", "_a2web_mockingboard_audio_peak",
		"_a2web_ssc_slot", "_a2web_ssc_have_rom", "_a2web_ssc_expansion_active",
		"_a2web_cpu_pc", "_a2web_ram_read",
		"_a2web_printer_size", "_a2web_printer_buffer", "_a2web_printer_clear",
		"_a2web_bus_read", "_a2web_bus_write",
		"_a2web_save_state", "_a2web_load_state"
	];
	const commonLinkArgs = [
		"-O2", "-I", o.coreDir, "-I", srcDir,
		"-sMODULARIZE=1",
		"-sEXPORT_NAME=createA2Web",
		"-sINVOKE_RUN=0",
		"-sFORCE_FILESYSTEM=1",
		"-sENVIRONMENT=web,worker",
		"-sINITIAL_MEMORY=134217728",
		"-sALLOW_MEMORY_GROWTH=0",
		"-sSTACK_SIZE=2097152",
		"-sEXPORTED_FUNCTIONS=" + JSON.stringify(exportedFunctions),
		"-sEXPORTED_RUNTIME_METHODS=" + JSON.stringify(["FS", "callMain", "ccall", "UTF8ToString", "HEAPU8"])
	];
	const linkDeps = [...cObjects, ymObj, ymfmObj, "-lm"];
	if (isCustom) {
		/* Separate module: index.html + a2web.js + a2web.wasm + UI, no media.
		   This is the general package-creator runtime fetched by the Packager. */
		const outDir = o.out;
		if (fs.existsSync(outDir) && !fs.statSync(outDir).isDirectory()) {
			console.error("build-web: custom --out must be a directory: " + outDir);
			process.exit(2);
		}
		fs.mkdirSync(outDir, { recursive: true });
		const genJs = path.join(outDir, "a2web.js");
		const genWasm = path.join(outDir, "a2web.wasm");
		run(es.emxx, [...commonLinkArgs, "-o", genJs, ...linkDeps], env, "link a2web.js + a2web.wasm (separate module)");
		if (!fs.existsSync(genJs) || !fs.existsSync(genWasm))
			throw new Error("emcc did not produce a2web.js / a2web.wasm");
		const copied = [
			["a2web-ui.css", "a2web-ui.css"],
			["a2web-ui-generic.js", "a2web-ui.js"],
			["generic.template.html", "index.html"]
		];
		for (const [src, dst] of copied)
			fs.copyFileSync(path.join(root, "web", src), path.join(outDir, dst));
		/* The upstream II+ BMP fonts are needed only when a packaged runtime
		   selects --model ii+; copy them beside the custom output (small). */
		const fontsDir = path.join(outDir, "fonts");
		fs.mkdirSync(fontsDir, { recursive: true });
		for (const name of ["font-normal.bmp", "font-reverse.bmp"]) {
			const src = path.join(o.coreDir, "assets", name);
			if (!fs.existsSync(src))
				throw new Error("custom build: missing core asset " + src);
			fs.copyFileSync(src, path.join(fontsDir, name));
		}
		const mb = (n) => (n / 1048576).toFixed(2) + " MiB";
		console.log("wrote " + path.relative(root, outDir) +
			"  (index.html + " + mb(fs.statSync(genJs).size) + " a2web.js + " +
			mb(fs.statSync(genWasm).size) + " a2web.wasm + UI + fonts; no ROM/HDV embedded; package-creator runtime)");
		return;
	}
	if (isA2) {
		buildA2Package(o, es, env, buildDir, romDir, requiredRoms, commonLinkArgs, linkDeps);
		return;
	}
	run(es.emxx, [...commonLinkArgs, "-sSINGLE_FILE=1", "-o", outJs, ...linkDeps], env, "link a2web.js (single file)");
	if (!fs.existsSync(outJs)) throw new Error("emcc did not produce " + outJs);
	for (const stray of [outJs + ".data", outJs + ".wasm", outJs + ".mem"]) {
		if (fs.existsSync(stray)) {
			console.warn("build-web: note: " + path.basename(stray) + " was emitted beside the single-file module");
		}
	}

	/* Separate wasm + JS glue for the ZIP package (same core, no SINGLE_FILE).
	   Extracted as wasm/a2web.wasm and wasm/a2web.js. */
	let parts = null;
	if (!o.noGif) {
		const partsDir = path.join(buildDir, "parts");
		fs.mkdirSync(partsDir, { recursive: true });
		const sepJs = path.join(partsDir, "a2web.js");
		const sepWasm = path.join(partsDir, "a2web.wasm");
		run(es.emxx, [...commonLinkArgs, "-o", sepJs, ...linkDeps], env, "link parts/a2web.js + a2web.wasm (separate module)");
		if (!fs.existsSync(sepJs) || !fs.existsSync(sepWasm))
			throw new Error("emcc did not produce the separate JS/wasm parts");
		parts = { js: fs.readFileSync(sepJs), wasm: fs.readFileSync(sepWasm) };
		fs.rmSync(partsDir, { recursive: true, force: true });
	}

	/* gzip the HDV (cached until the image changes) */
	const gzPath = path.join(buildDir, "BEVERAGE.hdv.gz");
	let gz;
	const stHd = fs.statSync(o.hd), stGz = fs.existsSync(gzPath) ? fs.statSync(gzPath) : null;
	if (stGz && stGz.mtimeMs >= stHd.mtimeMs) {
		gz = fs.readFileSync(gzPath);
		console.log("reusing gz cache " + path.relative(root, gzPath));
	} else {
		console.log("gzip " + path.relative(root, o.hd) + " (level 9)");
		gz = zlib.gzipSync(fs.readFileSync(o.hd), { level: 9 });
		fs.writeFileSync(gzPath, gz);
	}
	const b64 = gz.toString("base64");

	/* ROMs travel in the page as base64 JSON, written into MEMFS by the UI
	   before main() (--preload-file would emit an external .data file, which
	   cannot be fetched from a file:// page).  Only the enhanced IIe bundle is
	   embedded: Disk II, 342-0303/0304 (enhanced CPU), 342-0265 (video ROM)
	   and 342-0270 (Mouse EPROM, optional).  No II+ fonts / appleII+.rom /
	   unenhanced 342-013x. */
	const bundle = {};
	for (const r of [...requiredRoms, "342-0270.rom"]) {
		const full = path.join(romDir, r);
		if (fs.existsSync(full)) bundle["/rom/" + r] = fs.readFileSync(full).toString("base64");
	}
	/* (a2 uses buildA2Package above; this path is a2vera/BEVERAGE.) */
	const fsJson = JSON.stringify(bundle).replace(/<\/script/gi, "<\\/script");

	const template = fs.readFileSync(path.join(root, "web", "index.template.html"), "utf8");
	const css = fs.readFileSync(path.join(root, "web", "a2web-ui.css"), "utf8").replace(/<\/style/gi, "<\\/style");
	const ui = fs.readFileSync(path.join(root, "web", "a2web-ui.js"), "utf8").replace(/<\/script/gi, "<\\/script");
	const emjs = fs.readFileSync(outJs, "utf8").replace(/<\/script/gi, "<\\/script");

	/* string.replace with a function avoids $-pattern expansion in code/CSS */
	let html = template;
	html = html.replace("__A2WEB_CSS__", () => css);
	html = html.replace("__A2WEB_FS_JSON__", () => fsJson);
	html = html.replace("__A2WEB_HDV_GZ_B64__", () => b64);
	html = html.replace("__A2WEB_EMSCRIPTEN_JS__", () => emjs);
	html = html.replace("__A2WEB_UI_JS__", () => ui);
	for (const marker of ["__A2WEB_CSS__", "__A2WEB_FS_JSON__", "__A2WEB_HDV_GZ_B64__", "__A2WEB_EMSCRIPTEN_JS__", "__A2WEB_UI_JS__"]) {
		if (html.includes(marker)) throw new Error("template marker not replaced: " + marker);
	}
	fs.mkdirSync(path.dirname(o.out), { recursive: true });
	const htmlBuf = Buffer.from(html, "utf8");
	fs.writeFileSync(o.out, htmlBuf);

	if (!o.keepJs) fs.rmSync(outJs, { force: true });   /* the module is inlined; objects stay for incremental rebuilds */
	const mb = (n) => (n / 1048576).toFixed(2) + " MiB";
	console.log("wrote " + path.relative(root, o.out) +
		"  (" + mb(htmlBuf.length) + " HTML, " + mb(gz.length) + " gz HDV, " +
		mb(Buffer.byteLength(emjs, "utf8")) + " Emscripten JS)");

	/* GIF+HTML+ZIP polyglot: the cover animation comes first (park DAY/NIGHT
	   from the BEVERAGE landing page, then the VERA DAY/NIGHT screenshots, then
	   the instruction card), then the HTML page, then the ZIP structures with
	   its central directory at the very end (scripts/zip-polyglot.mjs).  A
	   comment extension carries <meta charset>, and the UI moves #app out of
	   the binary-prefix parse before boot. */
	if (!o.noGif) {
		let cover = null;
		if (o.gif) {
			if (!fs.existsSync(o.gif)) throw new Error("GIF cover not found: " + o.gif);
			cover = addCharsetComment(fs.readFileSync(o.gif));
		} else {
			const day = path.resolve(root, "..", "beverage", "docs", "screenshot_day.png");
			const night = path.resolve(root, "..", "beverage", "docs", "screenshot_night.png");
			const coverDir = path.join(root, "web", "cover");
			const parkDay = path.join(coverDir, "park-day.png");
			const parkNight = path.join(coverDir, "park-night.png");
			const vrom = path.join(romDir, "342-0265.rom");
			if (fs.existsSync(parkDay) && fs.existsSync(parkNight) &&
			    fs.existsSync(day) && fs.existsSync(night) && fs.existsSync(vrom)) {
				cover = buildA2veraCover({
					parkDayPath: parkDay, parkNightPath: parkNight,
					shotDayPath: day, shotNightPath: night, vromPath: vrom
				});
			} else if (fs.existsSync(day)) {
				console.warn("build-web: park frames / IIe video ROM missing; falling back to the two-screenshot cover");
				const pngs = [day];
				if (fs.existsSync(night)) pngs.push(night);
				cover = buildCoverGif(pngs, 140);
			} else {
				console.warn("build-web: cover screenshots not found (" + day + "); skipping GIF polyglot (use --gif FILE)");
			}
		}
		if (cover) {
			const archiveFiles = [
				{ name: "BEVERAGE.hdv", data: fs.readFileSync(o.hd) },
				...Object.entries(bundle).map(([k, v]) => ({
					name: k.replace(/^\//, ""), data: Buffer.from(v, "base64")
				})),
				{ name: "wasm/a2web.wasm", data: parts.wasm },
				{ name: "wasm/a2web.js", data: parts.js },
				{ name: "ui/a2web-ui.css", data: fs.readFileSync(path.join(root, "web", "a2web-ui.css")) },
				{ name: "ui/a2web-ui.js", data: fs.readFileSync(path.join(root, "web", "a2web-ui.js")) }
			];
			const poly = wrapGifHtmlZip({
				gif: cover, html: htmlBuf, readme: POLYGLOT_README, files: archiveFiles
			});
			fs.mkdirSync(path.dirname(o.gifOut), { recursive: true });
			fs.writeFileSync(o.gifOut, poly);
			console.log("wrote " + path.relative(root, o.gifOut) +
				"  (" + mb(poly.length) + " GIF+HTML+ZIP polyglot; .gif shows the cover, .html boots, " +
				".zip extracts README.txt + a2os.html + BEVERAGE.hdv + rom/ (enhanced IIe set) + wasm/ + ui/)");
		}
	}
}

try { main(); } catch (e) { console.error("build-web: " + (e && e.stack || e)); process.exit(1); }
