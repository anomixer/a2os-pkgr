#!/usr/bin/env node
/* packager-templates.mjs -- build the built-in GIF/PNG package templates.
 *
 *   node scripts/packager-templates.mjs [--chrome FILE]
 *
 * Renders two-line 640x360 instruction cards in headless Chrome:
 *   GIF: animated 3-frame GIF  "Rename this .GIF to .HTML" / "Then open it in your browser to play."
 *   PNG: static PNG             "Rename this .PNG to .HTML" / "Then open it in your browser to play."
 * Writes tracked web/packager/template.gif + template.png and the base64
 * web/packager/packager-templates.js consumed by packager.js (so file:// works).
 * Needs Node 22+, Chrome/Edge, and the repo's scripts/gif-polyglot.mjs encoder. */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildCoverGif } from "./gif-polyglot.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const packagerDir = path.join(root, "web", "packager");
const W = 640, H = 360;
const GIF_FRAMES = 3;
const GIF_DELAY = 90;               /* 1/100 s per frame = 0.9 s */
const PALETTE = ["#39d5ff", "#ff3ea5", "#ffd166"];

function parseArgs(argv) {
	let chrome = process.env.CHROME || "";
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a === "--chrome") chrome = argv[++i] || "";
		else if (a === "-h" || a === "--help") {
			console.log("usage: node scripts/packager-templates.mjs [--chrome FILE]");
			process.exit(0);
		} else { console.error("packager-templates: unknown argument " + a); process.exit(2); }
	}
	return chrome;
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

function templateHtml(kind, phase) {
	const isGif = kind === "gif";
	const ext = isGif ? ".GIF" : ".PNG";
	const line1 = `Rename this ${ext} to .HTML`;
	const line2 = "Then open it in your browser to play.";
	const tagColor = isGif ? PALETTE[(1 + phase) % 3] : PALETTE[2];
	const targetColor = isGif ? PALETTE[(0 + phase) % 3] : PALETTE[0];
	const dots = (row) => Array.from({ length: 24 }, (_, i) =>
		`<span class="dot" style="background:${PALETTE[(i + phase + (isGif ? 0 : 1)) % 3]}"></span>`).join("");
	const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
	return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:${W}px;height:${H}px;overflow:hidden;background:#070812;
font-family:"Cascadia Mono",Consolas,"Courier New",monospace;}
.wrap{position:absolute;inset:24px 36px;border:1px solid #253044;border-radius:16px;background:#0b0f1e;
display:flex;flex-direction:column;align-items:center;justify-content:center;padding:0 26px;box-sizing:border-box;}
.dots{position:absolute;left:18px;right:18px;display:flex;justify-content:space-between;}
.dots.top{top:14px}.dots.bot{bottom:14px}
.dot{width:6px;height:6px;border-radius:50%;display:block;}
.line{text-align:center;white-space:nowrap;line-height:1.22;}
.l1{font-size:32px;font-weight:700;letter-spacing:.01em;color:#d9e2f2;margin-bottom:16px;}
.l2{font-size:22px;font-weight:600;letter-spacing:.01em;color:#c4d0e6;}
.tag{color:${tagColor};}.target{color:${targetColor};}
</style></head><body>
<div class="wrap">
<div class="dots top">${dots("top")}</div>
<div class="line l1">Rename this <span class="tag">${esc(ext)}</span> to <span class="target">${esc(".HTML")}</span></div>
<div class="line l2">${esc(line2)}</div>
<div class="dots bot">${dots("bot")}</div>
</div>
</body></html>
`;
}

const PNG_CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
		t[n] = c >>> 0;
	}
	return t;
})();
function pngCrc32(buf) {
	let c = 0xFFFFFFFF;
	for (let i = 0; i < buf.length; i++) c = PNG_CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
	return (c ^ 0xFFFFFFFF) >>> 0;
}
/* Insert an ancillary tEXt chunk after IHDR carrying an HTML charset hint.
 * PNG decoders skip it; an HTML parser opening a PNG+HTML polyglot can sniff
 * <meta charset="utf-8"> in the first 1024 bytes and decode inline JS as UTF-8. */
function pngWithCharset(png) {
	if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47) return png;
	if (png.subarray(0, Math.min(1024, png.length)).toString("latin1").includes('<meta charset="utf-8">')) return png;
	const keyword = Buffer.from("A2OS", "ascii");
	const text = Buffer.from('<meta charset="utf-8">', "ascii");
	const data = Buffer.concat([keyword, Buffer.from([0]), text]);
	const type = Buffer.from("tEXt", "ascii");
	const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
	const crc = Buffer.alloc(4); crc.writeUInt32BE(pngCrc32(Buffer.concat([type, data])), 0);
	return Buffer.concat([png.subarray(0, 33), len, type, data, crc, png.subarray(33)]);
}

function render(chrome, profileDir, htmlPath, pngPath) {
	const args = [
		"--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
		"--no-default-browser-check", "--force-device-scale-factor=1",
		`--window-size=${W},${H}`, "--user-data-dir=" + profileDir,
		"--screenshot=" + pngPath, pathToFileURL(htmlPath).href
	];
	const r = spawnSync(chrome, args, { stdio: "ignore", timeout: 30000 });
	if (r.error) throw new Error("Chrome failed: " + r.error.message);
	if (r.status !== 0) throw new Error("Chrome exited with " + r.status);
	if (!fs.existsSync(pngPath)) throw new Error("Chrome wrote no screenshot: " + pngPath);
}

function main() {
	const chrome = findChrome(parseArgs(process.argv.slice(2)));
	const work = fs.mkdtempSync(path.join(os.tmpdir(), "a2os-packager-tpl-"));
	const profile = path.join(work, "profile");
	fs.mkdirSync(profile, { recursive: true });
	try {
		/* PNG: static one-shot card */
		const pngHtml = path.join(work, "png.html");
		const pngShot = path.join(work, "template.png");
		fs.writeFileSync(pngHtml, templateHtml("png", 0), "utf8");
		render(chrome, profile, pngHtml, pngShot);

		/* GIF: 3 animated frames (moving accent palette dots + tag/target colours) */
		const gifShots = [];
		for (let phase = 0; phase < GIF_FRAMES; phase++) {
			const html = path.join(work, `gif-${phase}.html`);
			const shot = path.join(work, `gif-${phase}.png`);
			fs.writeFileSync(html, templateHtml("gif", phase), "utf8");
			render(chrome, profile, html, shot);
			gifShots.push(shot);
		}
		const gifBytes = buildCoverGif(gifShots, GIF_DELAY);

		fs.mkdirSync(packagerDir, { recursive: true });
		const pngBytes = pngWithCharset(fs.readFileSync(pngShot));
		fs.writeFileSync(path.join(packagerDir, "template.png"), pngBytes);
		fs.writeFileSync(path.join(packagerDir, "template.gif"), gifBytes);

		const data = {
			gif: {
				name: "a2os-template.gif",
				mime: "image/gif",
				width: W,
				height: H,
				frames: GIF_FRAMES,
				delayMs: GIF_DELAY * 10,
				text: ["Rename this .GIF to .HTML", "Then open it in your browser to play."],
				base64: gifBytes.toString("base64")
			},
			png: {
				name: "a2os-template.png",
				mime: "image/png",
				width: W,
				height: H,
				frames: 1,
				text: ["Rename this .PNG to .HTML", "Then open it in your browser to play."],
				base64: pngBytes.toString("base64")
			}
		};
		const js = `"use strict";\n/* Generated by scripts/packager-templates.mjs -- do not edit by hand. */\n` +
			`window.A2OSPackagerTemplates = ${JSON.stringify(data, null, 2)};\n`;
		fs.writeFileSync(path.join(packagerDir, "packager-templates.js"), js, "utf8");

		const sizes = {
			"template.gif": fs.statSync(path.join(packagerDir, "template.gif")).size,
			"template.png": fs.statSync(path.join(packagerDir, "template.png")).size,
			"packager-templates.js": fs.statSync(path.join(packagerDir, "packager-templates.js")).size
		};
		console.log(`wrote web/packager/template.gif (${sizes["template.gif"]} B, ${GIF_FRAMES} frames, ` +
			`${GIF_DELAY * 10} ms/frame), template.png (${sizes["template.png"]} B), ` +
			`packager-templates.js (${sizes["packager-templates.js"]} B)`);
	} finally {
		try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* Chrome profile may be locked on Windows */ }
	}
}

try { main(); } catch (e) { console.error("packager-templates: " + (e && e.stack || e)); process.exit(1); }
