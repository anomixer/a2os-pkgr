# A2OS-PKGR — Pack! Send! Play!

- **Pack** — bundle the emulator, games, ROMs and disk images into one package.
- **Send** — share the single file (or ZIP package) with a friend.
- **Play** — open it in a browser and play Apple II games with no installation
  or setup required.

Inspired by [LinuxPDF/DoomPDF](https://github.com/ading2210/linuxpdf),
[Dope OS](https://os.allar.lol/) / [PicOS](https://github.com/23x41/PicOS),
and [Win3.1.html](https://john-leitch.github.io/win31.html), A2OS-PKGR lets
retro-platform users package an emulator together with its software into one
shareable GIF, PNG, or HTML file, or a ZIP runtime package. Open a single-file
package directly in a browser, or extract a ZIP package and run its included
`run.bat`/`run.sh` launcher (or serve it over local HTTP), then test-drive the
retro-gaming experience directly — no emulator to install and no machine to
configure first. Just click and play!

Browser frontend and packaging for **A2OS** (built by **A2OS-PKGR**): an
Apple ][ plus / Unenhanced //e / Enhanced //e WebAssembly runtime with optional
A2VERA / RBL-A2 / VERAQD, VidHD, Z80 SoftCard CP/M, Mockingboard, serial, mouse
and storage slot cards, derived from the enhanced
[`a2emu-vera`](https://github.com/anomixer/a2emu-vera) core.

## Why package everything into one HTML file?

Packaging the emulator, software, ROMs, disk images and machine configuration
into one file makes the package the whole test-drive kit; the browser is the
runtime environment. The intended experience is simple: send the file, open
it, play.

- **Click and play** — double-click the file (or drag it into a browser tab)
  and the emulator starts, with no installer, launcher, command line or
  emulator setup.
- **Zero setup** — the recipient does not have to know which core, ROM set or
  disk images to choose, or where to put them.
- **Offline** — the runtime and its data live inside the file; no CDN,
  server, account or network connection is needed. (ps: Skynet will not find out you're playing an offline Apple II games. ;) )
- **Cross-platform** — WebAssembly runs in modern browsers on Windows, macOS
  and Linux with the same artifact, instead of separate native builds.
- **Pre-defined configuration** — hardware model, memory, slots, VERA board,
  ROM set, disk images and default speed are baked into the package, so the
  sender controls the exact setup and the recipient starts with the intended
  experience.
- **Easy sharing** — one self-contained file can travel by email, chat, USB
  stick or download link to a friend or reviewer.
- **Reproducible** — emulator, software and data versions travel together in
  one package instead of depending on a moving website or a local toolchain.

## Distribution method comparison

| Method | How it starts | Offline / platform | Trade-offs |
| --- | --- | --- | --- |
| Native executable + disk image | Download app + disk; run locally | Yes; per-OS build | Separate binaries/installers, antivirus trust friction, manual image setup — not click-and-play. |
| Website + disk image | Open a URL; load/upload the image | No; browser client | Hosting, CORS/MIME/cache, bandwidth and accounts; not a permanent single file. |
| Desktop wrapper / Electron-style app | Install + launch the app | Yes; per-OS build | Heavy per-OS bundles, signing/update burden; overkill for a quick test drive. |
| **Single-file HTML (A2OS)** | Open or rename `.html` in a browser | Yes; WebAssembly browsers | Runtime + manifest + ROM/HDV/media embedded; larger file, autoplay/sandbox policy, ROM/HDV rights clearance. |
| **GIF/PNG + HTML polyglot (A2OS)** | View as an image; rename/copy to `.html` to boot | Yes; WebAssembly browsers | Image cover + the same embedded runtime; larger file, optimizers may strip data. |
| **Single ZIP runtime (A2OS-PKGR)** | Extract, then run `run.bat`/`run.sh`, HTTP serve, or `file://` folder picker | Yes (localhost launcher); WebAssembly browsers | Tiny external shell + raw ROM/wasm/UI/assets + launchers; extract + launcher/server/picker needed; zero wasm/disk duplication in HTML. |

Native executable + disk image offers the most emulator capability, but
multiplies platform and setup friction. Website + disk image turns hosting,
network availability and CORS into part of the experience. The single-file
HTML approach keeps the web's portability while making the package as
self-contained as a native bundle. GIF/PNG cover forms are optional packaging
shells for image-first sharing.

## CLI build profiles (repository builds and tests)

The CLI profiles build the repository runtimes and sample artifacts; they are
not the Packager's end-user hardware presets (see
[Packager presets](#packager-presets)).

- **a2vera** (default): Sample A2VERA Title.  A single-file HTML page and a
  GIF+HTML+ZIP polyglot that embed the BEVERAGE HDV, the enhanced IIe ROM set,
  VERA slot 2, AppleMouse II slot 5, and the Emscripten module.
- **a2**: Sample A2 Title.  A packaged single-file HTML runtime and a
  GIF+HTML+ZIP polyglot for an Ultima V hard-disk example: enhanced IIe, no
  VERA, Mockingboard slots 4+5, Disk II slot 6 (empty floppy list -> runtime
  sends `--disk-ii off`), Hard Disk Controller slot 7 with `Ultima V.hdv`.
- **custom**: the general package-creator runtime (`web/custom/`): a multi-file
  page (`index.html` + `a2web.js` + `a2web.wasm` + UI) with no embedded media.
  The page's file pickers supply the ROM set and optional disk images, and the
  Packager Web UI fetches this directory to build HTML/ZIP packages.  Serve
  `web/custom/` over HTTP for standalone use.

`a2vera` and `a2` produce the sample outputs checked by `test-web` and
`test-a2`; `custom` produces the `web/custom/` runtime fetched by the Packager
Web UI.  The Packager reuses that `custom` runtime for every package, regardless
of the preset selected in its UI.

## Packager presets

The Packager Web UI has a **Hardware → Preset** selector.  Presets are package
configuration recipes, not Emscripten build profiles: they set the hardware
model, memory, slot cards and VERA options recorded in the generated manifest
(`hardware.preset`) without compiling wasm.  `Customize`, `a2` and `a2vera`
share the sample machine configurations with the CLI profiles above;
`a2vidhd` and `a2cpm` are additional Packager-only presets:

- **Customize** (`custom`): editable base setup — Enhanced IIe, VERA slot 2,
  Mockingboard slot 4, Apple Mouse slot 5, Disk II slot 6, Hard Disk Controller
  slot 7.
- **Sample A2 Title** (`a2`): Enhanced IIe, no VERA, Mockingboard slots 4+5,
  Disk II slot 6, Hard Disk Controller slot 7 (Ultima V example).
- **Sample A2 VidHD Title** (`a2vidhd`): Enhanced IIe, no VERA, VidHD slot 3,
  SNES MAX slot 1, Mockingboard slot 4, Apple Mouse slot 5, Disk II slot 6,
  Hard Disk Controller slot 7 (Total Replay / Pitch Dark SHR example).
- **Sample A2 CP/M Title** (`a2cpm`): Enhanced IIe, no VERA, SoftCard Z80 slot 2,
  slot 4 empty, slot 5 empty, Disk II slot 6, Hard Disk Controller slot 7
  (CP/M + ZORK example).
- **Sample A2VERA Title** (`a2vera`): Enhanced IIe, VERA slot 2, slot 4 empty,
  Apple Mouse slot 5, Disk II slot 6, Hard Disk Controller slot 7 (BEVERAGE
  example).

Presets can be edited freely; a manual hardware/slot/VERA change switches the
preset field back to Customize while keeping your edited values.  The chosen
preset is recorded as `hardware.preset` in the manifest and package README.

## Layout

```text
src/a2web.c              browser frontend (no SDL); exported controls + frame loop
web/index.template.html  bundled page markup
web/generic.template.html custom profile page markup with media pickers
web/a2web-ui.css         monitor/bezel/UI stylesheet (shared by both profiles)
web/a2web-ui.js          bundled boot, input, audio, UI glue
web/a2web-ui-generic.js  custom packaged-runtime module load, media pickers, boot/input/audio glue
web/packager/            Packager Web UI (index.html + packager.css/js, template.gif/png, generated packager-templates.js)
web/cover/*.png          captured park DAY/NIGHT frames for the GIF cover
scripts/build-web.mjs    compile Emscripten module; a2/a2vera onefile/GIF+ZIP or custom dir
scripts/cover-art.mjs    compose the 5-frame GIF cover
scripts/packager-templates.mjs  render/regenerate built-in GIF/PNG template images
scripts/gif-polyglot.mjs pure-Node GIF encoder (LZW, local palettes, median cut)
scripts/zip-polyglot.mjs ZIP tail writer for the GIF+HTML+ZIP polyglot
scripts/test-web.mjs     a2vera bundled headless Chrome/CDP smoke test
scripts/test-a2.mjs      a2 Ultima V packaged HTML + GIF polyglot smoke test
scripts/test-generic.mjs custom runtime local-HTTP + headless Chrome/CDP smoke test
scripts/test-packager.mjs packager UI local-HTTP + headless Chrome/CDP smoke test
scripts/test-package-runtime.mjs  packager HTML/ZIP output boot test (RBL-A2, VERAQD, no VERA, dual Mockingboard, slot-1 SSC printer, slot-1 SNES MAX, VidHD SHR, SoftCard slots 2+4)
third_party/a2emu-vera   git submodule for the Apple II / VERA core
.github/workflows/pages.yml  GitHub Pages build/deploy workflow
pages/index.html          public GitHub Pages landing page
pages/style.css           landing page stylesheet (no external requests)
pages/assets/             browser screenshots, polyglot template covers + logo used by the landing page
LICENSE                  project license (GPL-3.0-only, full GNU GPL v3 text)
NOTICE                   project copyright + GPL notice
SBOM.md                  third-party SBOM, notices and component license map
licenses/                full texts of the third-party licenses
AGENTS.md                engineering log and detailed verification notes
```

## Build requirements

- Node.js 22+ (built-in `WebSocket` for `test-web.mjs`)
- Emscripten SDK (`--emsdk DIR`, `$EMSDK`, `C:/dev/emsdk`, `~/emsdk`)
- Apple ROMs (not committed; copyrighted by Apple): local builds/tests use the
  git-ignored `rom/` directory with `diskII.rom`, `342-0303.rom`,
  `342-0304.rom`, `342-0265.rom`, optional Mouse EPROM `342-0270.rom`, and
  optional Super Serial Card firmware `ssc.rom` (2048 B, Apple 341-0065-A;
  required when a package selects Slot 1 Super Serial Card for printer
  output).  On static hosting such as GitHub Pages (where `rom/` is absent),
  the Packager fetches the canonical Apple II firmware online from
  RetroBIOS's raw GitHub mirror (pinned commit, SHA-256 validated) with
  Corsfix as a CORS fallback.  The bundled a2/a2vera profiles and default
  custom page boot an enhanced IIe only; `appleII+.rom` and unenhanced
  `342-0134/0135/0133` are not embedded.  Packaged runtimes can select II+ or
  unenhanced IIe (and II+ BMP fonts are copied into `web/custom/fonts/`), in
  which case the matching ROM files are picked in the custom runtime page.
- `BEVERAGE.hdv` default path: `../beverage/BEVERAGE.hdv` for `--profile a2vera`
  (override with `--hd`).  Embedded by a2vera and used by the custom HD-boot
  smoke test.
- `Ultima V.hdv` default path for `--profile a2`:
  `../apple2ts/public/disks/Ultima V.hdv` (override with `--hd`).  It is
  embedded in the Sample A2 Title packaged runtime; copyrighted, never commit.
- Chrome/Edge for the smoke tests.
- A2OS web UI version: the Packager page title is `A2OS-PKGR v1.0` with an
  `A2OS` logo + `PKGR` badge and subtitle
  `All-in-one Apple II Emulator+Disk Image Package Builder · v1.0`;
  the generic runtime brand subtitle is `Apple //e · WebAssembly · v1.0` (the
  bundled a2vera/BEVERAGE page keeps `Apple //e + A2VERA · WebAssembly · v1.0`),
  and packaged runtime tabs show `<PackageName> - A2OS v1.0`.

The submodule is currently pinned to `feature/slot1-ssc` (commit `482f5e7`) of
the `anomixer/a2emu-vera` fork; `feature/mockingboard` (`6108943`) and
`feature/web-save-load` (`2b9896d`) are preserved.  The upstream PR #2 branch
`fix/vera-sprite-scanline-budget` remains at `b945fc5`.  After PR #2 is merged
into upstream, update the submodule to `gianlucarenzi/a2emu-vera` `main`.
`build-web.mjs` also builds a temporary renamed copy of `ym2151.cpp`
(`logf` → `ymlog_f`) for Emscripten without modifying the submodule.

## Build

```powershell
git submodule update --init --recursive
node scripts/build-web.mjs --profile a2vera    # Sample A2VERA Title / BEVERAGE (default; also: make a2vera / make web)
node scripts/test-web.mjs                      # a2vera bundled smoke test (also: make test-web)
node scripts/build-web.mjs --profile a2        # Sample A2 Title / Ultima V package (also: make a2)
node scripts/test-a2.mjs                       # a2 Ultima V package smoke test (also: make test-a2)
node scripts/build-web.mjs --profile custom    # general package-creator runtime (also: make custom)
node scripts/test-generic.mjs                  # custom runtime smoke test (also: make test-generic)
node scripts/test-packager.mjs                 # packager UI smoke test (also: make test-packager)
node scripts/test-package-runtime.mjs          # boot packaged RBL-A2/VERAQD/no-VERA/dual Mockingboard/SSC/SNES slot1 (also: make test-package-runtime)
```

`test-packager` and `test-package-runtime` need the custom profile built first
because the packager fetches `web/custom/` runtime files for HTML/ZIP outputs.
`test-a2` needs `--profile a2` built first; `test-web` checks the a2vera output.

Outputs (git-ignored; they contain or derive from copyrighted ROMs/HDV):

- `web/a2os.html` — a2vera/BEVERAGE bundled single-file HTML
- `web/a2os.gif` — a2vera/BEVERAGE bundled GIF + HTML + ZIP polyglot
- `web/a2.html` — a2/Sample A2 Title Ultima V packaged single-file HTML
- `web/a2.gif` — a2/Sample A2 Title GIF+HTML+ZIP polyglot (extract `.zip` for
  `index.html` + manifest + `Ultima V.hdv` + ROMs + wasm + UI)
- `web/custom/` — `index.html`, `a2web.js`, `a2web.wasm`, `a2web-ui.css`,
  `a2web-ui.js`, `fonts/font-normal.bmp`, `fonts/font-reverse.bmp` (no ROM/HDV
  embedded; the fonts are only needed for II+ packaged runtimes)

`web/a2os.html` runs in Chrome/Edge/Firefox/Safari with WebAssembly and
`DecompressionStream` directly from disk (`file://`).  Copy the `.gif` to a
`.html` name to boot it, open it as `.gif` to view the cover, or rename/copy it
to `.zip` to extract the standalone HTML, README, HDV, ROMs, wasm/JS and UI.
The ZIP has 12 entries and is verified with `Expand-Archive` and Python
`zipfile`.

The custom profile is multi-file and needs an HTTP origin for `a2web.wasm`:
serve `web/custom/` (for example `python -m http.server 8000` from that
directory), open `http://localhost:8000/`, choose the ROM files (keep the
standard names) and optional disk images, then press **Boot**.  It defaults to
the same enhanced IIe / 64 KB aux / VERA slot 2 / AppleMouse II slot 5 machine.
The ROM set is required; the slot 7 hard disk and slot 6 floppy drives 1/2 are
optional, so it can boot ROM-only to the Applesoft prompt.  Media is read into
browser memory; reload the page to choose different files after booting.

The custom page also doubles as the Packager's packaged runtime: if
`manifest.json` (`a2os.package/v1`) is beside it, or a single-file package
sets `window.A2WEB_PACKAGE_MANIFEST` / `A2WEB_EMBEDDED_ASSETS` /
`A2WEB_WASM_BASE64`, it uses the manifest's model (II+, unenhanced IIe or
Enhanced IIe; ROM filenames/hints change accordingly), memory/aux, slots, VERA
board (A2VERA / RBL-A2 / VERAQD), YM2151, renderer/IRQ and optional embedded
media/fonts.  Slot-1 Super Serial Card (`--ssc 1`) and SNES MAX (`--snesmax 1`),
slot-4 SNES MAX, slot-4/5 Mockingboard (single or dual), slot-2/4 VERA,
slot-3 VidHD (`--vidhd`), slot-2/4 SoftCard Z80 (`--softcard 2` or
`--softcard 4`) and slot-7 HDC are forwarded; the Mockingboard package option
passes `--mockingboard 4` / `--mockingboard 5`.  When Slot 6 is None, or Slot 6 is Disk
II but the package has no embedded floppy D1/D2, the runtime passes
`--disk-ii off` so an empty Disk II card does not hold up an Applesoft boot or
an Ultima V hard-disk boot.  Slot-1
SSC captures transmitted printer bytes; packages with an SSC show a **🖨 Printout**
button that downloads `<packagename>.prn` (raw bytes).  Hard Disk D2 remains
unsupported by the current `a2web` core (shown as a manifest warning).  If neither slot 2 nor slot 4 has VERA, the
runtime boots with `--vera-slot 0 --ym off` and hides the VERA monitor and its
mouse hint.  In packaged mode the whole MEDIA setup panel is hidden; the footer
shows bottom-left `Running <package name> Hotkey: <text>` (or just
`Running <package name>` when the optional Packager Hotkey field is blank) and
bottom-right the A2OS hotkeys.  An SSC package keeps its **🖨 Printout**
download control in the topbar controls.  Standalone HTML/GIF/PNG packaged
runtimes embed their ROM images and selected media (`rom/...`, `assets/...`,
fonts), while the ZIP keeps those as external files (`rom/`, `assets/`, `fonts/`,
`wasm/`, `ui/`, `manifest.json`) referenced by its small `index.html` shell.
The packaged UI loads them through `fetchRelative()` (gzip-compressed embedded
blobs are unpacked in memory, or external files are fetched relative to
`index.html`), populates the ROM checklist automatically and boots without
choosing individual ROM/media files or pressing Boot.  GIF/PNG outputs begin
with their graphic prefix followed by the same standalone HTML runtime; the
packaged UI's prefix-cleanup pass drops the image bytes from the DOM before
running, and image decoders ignore the trailing HTML.  Standalone HTML/GIF/PNG
outputs work directly from `file://`.  An extracted ZIP can auto-start a
temporary localhost HTTP server with its included `run.bat` (Windows) or
`run.sh` (macOS/Linux) and open `index.html` automatically; manual HTTP serve
(for example `python -m http.server`) also works.  Opening external-file
`index.html` directly from `file://` in Chrome/Edge instead shows a **Choose
package folder…** button; selecting the extracted folder once reads the raw
wasm, ROMs, fonts and disk images through the browser folder picker without
duplicating them in HTML.  Plain `file://` `fetch()` of those external files is
blocked by browsers, which is why the launcher, HTTP, or picker fallback is
required.

## Packager Web UI

Serve the repo root over HTTP so the packager can fetch both the custom runtime
files it embeds in HTML/ZIP outputs and the ROM images from `rom/`. Build the
custom profile first (this also copies the II+ BMP fonts into
`web/custom/fonts/`). The matching ROM files must exist under the repo's
ignored `rom/` directory; missing required ROMs make Create Package fail with a
clear error:

```powershell
node scripts/build-web.mjs --profile custom
python -m http.server 8000   # from the repo root; open /web/packager/index.html
node scripts/test-packager.mjs
node scripts/test-package-runtime.mjs
node scripts/packager-templates.mjs   # optional: regenerate built-in template images
```

The Create File section no longer shows the large template showcase cards under
the output checkboxes.  Instead the small preview thumbnail at the left of
`Built-in GIF template` / `Built-in PNG template` (shown when that output is
checked) is clickable to open an enlarged preview dialog (Close button,
backdrop click or Escape).  The built-in GIF is an animated 3-frame 640×360
image (`Rename this .GIF to .HTML` / `Then open it in your browser to play.`)
and the PNG is the same static 640×360 card for `.PNG`; the enlarged dialog also
works for custom covers.  The selected `.gif`/`.png` output uses the built-in
template unless a custom file is uploaded; previews and `Clear` fall back to the
template.  The template bytes are in `web/packager/template.{gif,png}` and
embedded as base64 in `packager-templates.js` so the UI also works from
`file://`.  The standalone `.gif`/`.png` outputs are not just the covers: they
are valid GIF/PNG images with the same single-file HTML runtime appended, so
renaming/copying them to `.html` boots the package (GIF/PNG decoders ignore
the trailing HTML).

The form covers:

- Hardware: Apple ][+ / unenhanced //e / Enhanced //e, and memory mapped to
  `--aux` (][+ 64 KB built-in; //e 128 KB / 512 KB / 1 MB / 4 MB / 8 MB, plus
  8 MB RAM2E II).  The packaged runtime switches to the matching ROM set/hints
  from the manifest.
- Slots 1/2/3/4/5/6/7:
  - **Slot 1**: None / **Super Serial Card (printer)** / **SNES MAX**.  SSC needs
    the 2048-byte firmware `rom/ssc.rom` (embedded in packages as `rom/ssc.rom`);
    the 6551 ACIA is at `$C098-$C09B` in a printer personality, and transmitted
    bytes are captured for the runtime Printout download.  SNES MAX in slot 1 is
    forwarded as `--snesmax 1`; SNES MAX can live in slot 1 or slot 4, never both
    (selecting one clears the other).  Slot 1 SSC and SNES MAX are exclusive.
  - **Slot 2/4**: VERA (slot 2 or 4 only, mutually exclusive) with YM2151,
    SDCard image (≥ 512 KB), and advanced board/renderer/IRQ options.  The
    A2VERA / **RBL-A2** / **VERAQD** boards are wired into `a2web.c` and boot in
    packaged HTML/ZIP runtimes.  The same slots also accept the **SoftCard Z80**
    (one card only, slot 2 or slot 4; selecting one clears the other): the Z80
    shares the Apple II RAM and switches CPUs on writes to the slot page
    `$C2xx`/`$C4xx` (Z80 writes to `$E2xx`/`$E4xx` switch back).  Packages
    forward `--softcard 2|4` and run CP/M titles (verified with SoftCard CP/M
    2.23 `DIR`).
  - **Slot 3**: None / **VidHD (SHR)**.  VidHD exposes the slot-3 signature
    `$C300=$24/$EA/$4C/$58/$FF`, NEWVIDEO `$C029`, SCREENCOLOR `$C022`,
    BORDERCOLOR `$C034` and SHADOW `$C035`; SHR palette/scanline/bitmap data in
    aux RAM `$2000-$9FFF` is decoded by the web Apple renderer and shown on a
    640×400 canvas.  Packaged runtimes forward `--vidhd`; VidHD requires aux
    memory, so the Packager rejects Apple ][+ configurations.  Verified with
    Total Replay / Pitch Dark boots and the SHR test probe.
  - **Slot 6 Disk II**: when no Floppy Image D1/D2 is embedded, packaged runtimes
    omit the empty Disk II card (`--disk-ii off`); with a floppy present the card
    stays enabled.  This fixes ProDOS 8 v1.2 / Ultima V hard-disk boot failing
    when only an empty slot-6 Disk II card was present (not an iiee/no-VERA issue).
  - **Slot 4/5**: **Mockingboard** is available in slot 4 and/or slot 5:
    selecting both installs
  two cards (four 6522 VIAs, four AY-3-8913 PSGs, twelve tone channels) with
  stereo mixing via `--mockingboard 4 --mockingboard 5`; selecting slot 5
  Mockingboard replaces AppleMouse II there.  AppleMouse II in slot 5; Disk II with optional **Floppy Image
  D1 / D2** in slot 6; Hard Disk Controller with optional **Hard Disk Image
  D1 / D2** (`.hdv/.po/.2mg`, 1 B–32 MB) in slot 7.  Hard Disk D2 is recorded
  with a warning because the current `a2web` exposes only one slot-7 `--hd`
  image (D1); the runtime mounts D1 and ignores D2.
- **Mockingboard 6522 reset default**: Timer 1's latch resets to `$FFFF`
  (matching AppleWin `6522.cpp Reset`). 4cade's Mockingboard detection reads this
  default; resetting it to `$0000` made the detection fail when a slot-4
  Mockingboard sat beside the new VidHD slot-3 card, leaving S80STORE/display
  setup wrong (Pitch Dark and Total Replay showed 80-column/HGR corruption).
  With `$FFFF` both titles render correctly again.
- **AppleMouse II movement/button IRQ timing**: movement and button events are
  latched by the card and sampled at the next vertical blank (matching
  Apple2TS) before asserting the card IRQ; the VBL clock runs even when only
  motion/button interrupts are enabled.  Asserting a motion IRQ immediately
  from the host event could nest inside ProDOS interrupt-stack restoration
  while WeeGUI's mouse handler had restored a cleared I flag, corrupting the
  stack and dropping Pitch Dark into the System Monitor register dump after a
  mouse movement.  Pitch Dark now follows repeated movement and clicks
  cleanly, and Total Replay remains clean.
- **INTCXROM vs slot-card ROM pages**: when `INTCXROM` is on, the enhanced IIe
  internal ROM now takes precedence over slot-card slot-page handlers (Mockingboard
  slot 4, AppleMouse slot 5, etc.) for reads, and writes to `$C100-$C7FF` are
  inhibited while slot I/O-select `$C0n0-$C0nF` remains reachable.  Previously the
  Mockingboard handler shadowed the ROM IRQ epilogue's `$C4C1` switch-restore table,
  corrupting LC banking and causing Pitch Dark's Artwork SHR load to fail/BRK and its
  menu top bar to break; Pitch Dark Artwork now loads and renders cleanly.
- **HDC DMA banking**: slot-7 hard-disk block transfers now honor IIe RAM banking
  (`RAMWRT`/`RAMRD`, 80STORE) and synchronize `fetchMem` instead of always poking
  main RAM.  Total Replay's DHGR title pages load into aux memory correctly, so
  typing `PRINCE` shows the complete colorful Prince of Persia cover instead of
  alternating 7-pixel columns with gaps.
- **DHGR color rendering**: without VERA, double hi-res now follows Apple2TS's
  default COLOR + NTSC model: every fine pixel takes a sliding 4-bit window
  weighted at its `i mod 4` alignment, mapped through `translateDHGR` to
  Apple2TS's canonical `loresHex` palette, then an RGBA post-pass attenuates
  coloured pixels before black pixels (`(pt1 + pt3)/4`) to soften NTSC fringes,
  then blends adjacent scanlines with the same 3/4:1/4 vertical 2x smoothing as
  Apple2TS's scaled hidden canvas (instead of chunky 4-pixel blocks or the old
  washed-out table), so color DHGR artwork renders like the Apple2TS reference.
  With VERA enabled, the 560x192 1bpp monochrome bitstream is kept for
  A2DeskTop's VERA mirror driver.
- **Packager Info** (`ℹ Info`, top right beside Theme, hotkey F1): opens an
  About A2OS-PKGR dialog explaining what the Packager builds, step-by-step
  usage (hardware/slots, media/Package Name, outputs, Create Package, HTTP/rebuild
  requirements, and a sixth **Share the right output** step: `.html` for effortless
  click-and-play, `.gif`/`.png` + HTML polyglots for email/website/tech-savvy
  friends, `.zip` external-file packages for engineer/developer friends) and the
  same Credits list as the runtime Info dialog. Esc, × Close, or the backdrop
  closes it.
- Package options: package name/version (default name
  `A2OS_Customer_Package`; the Package Name field is highlighted with the cyan
  accent, and selecting a **Floppy Image D1** or **Hard Disk Image D1** automatically
  copies that image's filename stem into Package Name), **Hotkey Description of the title
  (optional)** (stored in
  `manifest.package.hotkey`; shown in the packaged footer after
  `Running <package name>` as `Hotkey: <text>`), SDL2/SDL3 (SDL3 labelled experimental), Canvas2D
  renderer with WebGL intentionally not offered, GIF / PNG / HTML / ZIP output
  targets, built-in animated GIF / static PNG templates with optional custom
  uploads, optional HTML template, ZIP asset embedding + deflate/store
  compression, default CPU speed, and a live validation summary.
- **Create Package** generates every selected file in the browser and triggers
  a download for each; the result card keeps a download link per file.  The
  single-file `<name>.html` row also has a **Launch** button to the left of its
  **⤓ Download** button, which opens that runnable HTML directly in a new tab.
  The GIF/PNG rows have a **VIEW** button to the left of Download that pops up
  the generated cover image; the ZIP row's **VIEW** button pops up an archive
  inspector listing all entries and previewing text files, cover images, or the
  first bytes of binary entries. Esc or × Close dismisses either viewer and
  returns focus to the VIEW button:
  - `<name>.zip` — archive package with a small external-file `index.html`:
    `README.txt`, `manifest.json`, the complete license/notice bundle
    (`LICENSE`, `NOTICE`, `SBOM.md`, and `licenses/*.txt`), raw `rom/<name>.rom`
    images, raw `wasm/a2web.wasm` + `wasm/a2web.js`, raw `ui/a2web-ui.css` +
    `ui/a2web-ui.js`, fonts, and selected `assets/` when ZIP embedding is on
    (SDCard/floppies/hard-disk D1/D2, covers, template).  `README.txt` includes
    the license summary and pointers to the bundled texts.  `index.html` only
    references those raw files and never duplicates wasm or disk images inside
    the HTML.  The archive also includes root `run.bat`, `run.sh`, and
    `serve.js`: on Windows double-click `run.bat`; on macOS/Linux run
    `sh run.sh`.  The launcher starts a temporary zero-dependency localhost HTTP
    server (Node.js preferred, Python 3 fallback) and opens `index.html` in the
    default browser automatically — no manual npx/python server command and no
    downloads (all runtime files are already in the ZIP).  Alternatively serve
    the folder over HTTP (for example `python -m http.server`) and open
    `index.html`, or open it directly from `file://` in Chrome/Edge and click
    **Choose package folder…** to select that extracted folder once; the runtime
    reads the raw external wasm/ROM/media files through the folder picker and
    boots, without duplicating data into `index.html`.  Direct `file://` fetching
    is blocked by browser security, so the launcher, local HTTP server, or
    picker fallback is needed.
  - `<name>.html` — single-file runnable runtime with the manifest, README,
    license/notice bundle (embedded as gzip-compressed `A2WEB_LICENSE_BUNDLE`),
    ROM images, fonts/media assets, wasm, CSS and UI embedded (large blobs are
    gzip-compressed inside and unpacked in memory).  It auto-loads ROMs/media
    and boots automatically.  It uses the built-in packaged runtime shell by default or
    the uploaded custom HTML template (which must contain the A2OS UI IDs;
    an invalid template is rejected at create time).  A raw custom template is
    also in `assets/template.html` in ZIP output.
  - `<name>.gif` / `<name>.png` — a valid animated GIF / static PNG graphic (the
    built-in template or uploaded custom cover; no custom file is required)
    followed by the same single-file HTML runtime.  View it as an image to see
    the graphic, or rename/copy it to `.html` and open it to boot; useful for
    embedding on a website/blog while remaining downloadable and offline-shareable.
  - Output filenames preserve the package name's case; spaces/unsafe characters
    become underscores.  Default outputs are HTML + ZIP.  If neither slot 2 nor
    slot 4 has VERA, the packaged runtime boots `--vera-slot 0 --ym off` and
    hides the VERA monitor and its mouse hint.
  - **Restart** resets all fields and the result card.  The separate
    `scripts/build-web.mjs` still produces the a2vera/BEVERAGE A2OS GIF+HTML+ZIP
    polyglot; this UI now builds its own runnable HTML/ZIP packages and
    GIF/PNG+HTML polyglots.
  - `window.A2OSPackager` exposes `getManifest()`, `getErrors()`,
    `getWarnings()`, `createPackage()`, `resetAll()` and `lastPackage` (now with
    a `files[]` list; each file has `format`, `filename`, `blob`, `size` and a
    `url`).

## Controls / hardware

- Enhanced Apple IIe, 64 KB aux, VERA in slot 2 (BEVERAGE probes slot 2 then 4;
  A2DeskTop's mirror driver hardcodes slot 2), AppleMouse II in slot 5,
  BEVERAGE HDV in slot 7, No-Slot Clock from host local time.
- Save / Load buttons sit left of Sound (F2 / F3): Save writes the core's R6S1
  machine snapshot (CPU/RAM/language-card banks/IIe switches/floppy stepper
  state), the VERA live-state tail (VRAM, palette, layers, sprites, FX,
  raster/PSG/PCM/SPI timing), and a Mockingboard tail (both 6522s, AY registers
  and phase/envelope/noise state per configured card; total **204,256 bytes**)
  to MEMFS, mirrors it in `localStorage` under `a2os-save:<packagename>` and
  downloads `<packagename>.sav`; Load opens that `.sav` file, validates the
  R6S1 magic, restores the base machine, VERA tail and Mockingboard tail,
  re-anchors VERA/No-Slot-Clock/Mockingboard timer timing, resets the YM2151
  and the audio queue, and resumes the game.  Old R6S1-only `.sav` files
  (66,370 B, no VERA tail) and older R6S2 `.sav` files (203,776 B, VERA tail but
  no Mockingboard tail) still load; the latter reset the Mockingboard to idle.
  The packaged runtime takes `<packagename>` from its manifest; the bundled page
  uses `A2OS_BEVERAGE.sav` and custom standalone uses `A2OS.sav`.
  YM2151 register state and hard-disk image contents are not stored in the
  snapshot; browsers place auto-downloads in their configured downloads folder
  (the `.sav` shares the HTML/package filename stem).
- Native `a2emu` / `a2run` expose `--mockingboard SLOTS` (e.g. `4` or `4,5`;
  environment `A2_MOCKINGBOARD`) and mix installed Mockingboard AY-3-8913 stereo
  output into the VERA audio stream.  `--vidhd` / `A2_VIDHD=1` installs the
  slot-3 VidHD card; `--softcard 2|4` / `A2_SOFTCARD` installs the Z-80
  SoftCard.  The web renderer includes VidHD SHR (640×400, 16 palettes, 4096
  colours); the native SDL Apple renderer still uses its old HGR/DHGR path.
  Save/Load snapshots currently store the 6502 state plus VERA/Mockingboard
  tails, not the Z80 registers or VidHD NEWVIDEO/aux SHR page.  They also expose `--ssc SLOT` (usually 1),
  `--ssc-rom FILE`, and `--printer-out FILE` (environment `A2_SSC`,
  `A2_SSC_ROM`, `A2_PRINTER_OUT`); without `ssc.rom` the 6551 registers work but
  the Apple PR#1 firmware has no code.  The captured printer buffer is not part
  of the `.sav` snapshot (it survives Load in the current browser session).
- F2 Save, F3 Load, F4 Sound, F9 cycles Speed 1MHz / 2MHz / 4MHz, F10 Pause,
  F11 warm Reset, F12 cold Reboot; toolbar order mirrors the footer.  A Theme
  button after Reboot toggles light/dark (`🌙 Dark` / `☀ Light`, persisted as
  `a2os-theme`, default dark).  The GitHub logo right of the topbar subtitle
  links to https://github.com/anomixer/a2os-pkgr.
- Ctrl/Alt/Meta chords are prevented so Apple II chords such as Ctrl+P and
  Open-Apple+Q reach the machine.
- Two monitors: Apple II 1x/1.5x/2x/2.5x(default)/3x; VERA 320x240/640x480
  (default)/Fullscreen.  Apple 1x + VERA 320x240 fits VERA to the Apple
  monitor width.
- Apple II color hi-res graphics on the web page follow Apple2TS's COLOR/NTSC
  fine-pixel model (MIT `graphicscolors.ts` / `graphicshgr.ts`): 20-color
  `hgrRGBcolors` palette, high-bit half-dot delay, cross-byte cut-off colors and
  white-bleed rules, so color artwork such as Ultima V menus renders with clean
  white text/blue borders instead of striped artifact fringes.  80-column,
  DHGR mono and low-res modes keep their existing renderers; the BEVERAGE
  launcher hash remains unchanged.
- Toolbar Info button sits left of Save and opens with **F1**: a modal explains
  what A2OS is, what built the runtime/package (Packager/build profile,
  preset, package metadata), and the active hardware configuration (model,
  memory, ROMs, slots 1/2/4/5/6/7, VERA/Mockingboard/Mouse/SSC/SNES cards,
  disks/media and default speed).  Packaged runtimes also show **License &
  third-party notices**: the GPL-3.0-only summary plus buttons to read the
  embedded (or ZIP-external) `README.txt`, `LICENSE`, `NOTICE`, `SBOM.md` and
  all `licenses/*.txt` full texts inside the dialog.  The modal ends with a **CREDITS** section
  acknowledging anomixer, Apple2TS contributors (Chris Torrence, Lawrence
  Sanchez, Michael Morrison), AppleWin contributors, Arthur Ferreira (puce6502),
  upstream a2emu-vera contributors, Aaron Giles / ymfm, Ultima V / Origin
  Systems and Apple Computer, Inc.  Close with Esc, the button or × Close.
- Audio via WebAudio `ScriptProcessorNode`; first click/key resumes audio
  (browser autoplay policy).  Audio drains at Speed 2/4MHz like the old Warp.
- VERA fps/frame status is centred in the VERA monitor header above the screen.
- Custom page media: enhanced IIe ROM filenames `diskII.rom` (256 B),
  `342-0303.rom` / `342-0304.rom` (8192 B each), `342-0265.rom` (4096 B) are
  required; `342-0270.rom` (2048 B) is optional.  Hard disk accepts any non-empty
  image; floppy 1/2 accept 143,360-byte `.dsk/.do/.po` or 232,960-byte `.nib`
  images and preserve the extension for the emulator's disk-order detection.
- The Packager Web UI has its own GitHub link and light/dark theme button and
  keeps the same `a2os-theme` key as the emulator pages.
- A2DeskTop/DHGR and the VERA sprite clock fix in `veracore.c` are covered in
  `AGENTS.md`; the latter is upstream PR #2.

## GitHub Pages deployment

The public site <https://anomixer.github.io/a2os-pkgr/> is rebuilt by
`.github/workflows/pages.yml` on every push to `main`.  The workflow installs
Emscripten, runs `node scripts/build-web.mjs --profile custom`, and publishes a
small Pages artifact containing the landing `pages/index.html`, `web/packager/`,
built `web/custom/`, shared `web/a2web-ui.css`, and the license/notice bundle
(`LICENSE`, `NOTICE`, `SBOM.md`, `licenses/`).  No ROM, HDV or generated
HTML/GIF media files are committed or hosted.  Because the Pages artifact has
no `rom/`, the Packager downloads the canonical Apple II firmware at package
creation time from RetroBIOS raw GitHub (pinned commit; SHA-256 verified) with
Corsfix as a CORS fallback; locally, `rom/` takes precedence when present.
Enable GitHub Pages with **Source: GitHub Actions**.

## License

Original A2OS-PKGR work is licensed under **GPL-3.0-only**; the full text is in
[`LICENSE`](LICENSE) and the project copyright notice is in [`NOTICE`](NOTICE).
The compiled web runtime includes third-party components under their own
licenses (MIT, BSD-2/3-Clause, GPL-2.0-or-later and GPL-3.0-only — the RBL-A2
firmware headers require GPLv3, and the VERAQD files declare GPL-2.0-or-later).
See [`SBOM.md`](SBOM.md) for the SBOM/component inventory and [`licenses/`](licenses/)
for the complete license texts.  Apple ROMs, firmware, game disks and
third-party demonstration screenshots are not covered by the project license.

Every generated package carries this bundle automatically: ZIP outputs include
`LICENSE`, `NOTICE`, `SBOM.md` and `licenses/` at the archive root, and
standalone HTML/GIF/PNG outputs embed the same files in `A2WEB_LICENSE_BUNDLE`
and expose them through the runtime Info dialog (F1 → **License & third-party
notices**, alongside the generated `README.txt`).  The manifest records the
bundle as `license: { schema: "a2os.license-bundle/v1", spdx: "GPL-3.0-only",
files: [...] }`.

## Copyright

Apple ROMs, `BEVERAGE.hdv` and the generated HTML/GIF bundles are copyrighted
and not committed.  Local builds require your own dumps; the GitHub Pages
Packager fetches the Apple II ROM images online from RetroBIOS at package
creation time and validates them.  Build or download only where you have the
right to use the hardware/ROMs.  The custom output directory is a git-ignored
generated build and embeds no media itself.  Disk writes stay in memory (no
IndexedDB persistence yet); reload resets.
