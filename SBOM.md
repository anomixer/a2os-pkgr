# A2OS-PKGR — SBOM & Third-Party Notices

This is a human-readable Software Bill of Materials (SBOM) and third-party
notice file for A2OS-PKGR. It lists the third-party source components compiled
into the web runtime, the license that applies to each one, attribution, and
where the full license text lives in this repository.

## Project license

Original A2OS-PKGR work — the Packager UI, landing page, scripts, documentation,
`src/a2web.c`, template assets, and original contributions in the
`third_party/a2emu-vera` fork — is licensed under **GPL-3.0-only**. See
[`LICENSE`](LICENSE) for the full GNU GPL v3 text and [`NOTICE`](NOTICE) for
the project copyright notice.

Why GPL-3.0-only: the compiled custom runtime includes:

- **Vera-Module-RBL-A2** firmware headers (`rbla2/`, GPL-3.0-only), and
- **VERAQD** QuickDraw engine files whose headers declare GPL-2.0-or-later.

GPL-2.0-or-later code can be combined and distributed under GPLv3, while the
RBL-A2 headers require GPLv3. Third-party MIT/BSD components remain under their
own licenses; their notices are preserved below and in `licenses/`.

## Component summary

| Component | SPDX license | Where it is used | Full text |
| --- | --- | --- | --- |
| Reinette II plus / Puce6502 | MIT | `third_party/a2emu-vera/{puce6502.c,puce6502.h,reinette.c,a2core.c,a2core.h}`, `assets/font-normal.bmp`, `assets/font-reverse.bmp` | `licenses/Reinette-II-plus-MIT.txt`, `licenses/Puce6502-MIT.txt` |
| X16-emulator VERA | BSD-2-Clause | `third_party/a2emu-vera/{veracore.c,veracore.h}` | `licenses/X16-Emulator-BSD-2-Clause.txt` |
| VERA_ATARI_PBI / VERAQD | GPL-2.0-or-later; upstream repo also BSD-2-Clause | `third_party/a2emu-vera/{veraqd.c,veraqd.h,veraqd_fw.h,qd_blit.c,qd_blit.h}` | `licenses/GPL-2.0.txt`, `licenses/VERA_ATARI_PBI-BSD-2-Clause.txt` |
| Vera-Module-RBL-A2 | GPL-3.0-only | `third_party/a2emu-vera/rbla2/{a2_slinky.h,prodos_format.h,slinky_rom.h}` | `licenses/Vera-Module-RBL-A2-GPL-3.0.txt` |
| Apple2TS | MIT | `z80.c/.h`, card models and HGR/DHGR renderer code in the runtime | `licenses/Apple2TS-MIT.txt` |
| Mouse Interface | MIT | `third_party/a2emu-vera/{mousecard.c,mousecard.h}` | `licenses/MouseInterface-MIT.txt` |
| ymfm | BSD-3-Clause | `third_party/a2emu-vera/extern/ymfm/`, `ym2151.cpp/.h` | `licenses/ymfm-BSD-3-Clause.txt` |
| Emscripten | MIT OR UIUC/NCSA | generated JavaScript runtime in built `a2web.js` and packages | `licenses/Emscripten-LICENSE.txt` |
| AppleWin | GPL-2.0-only | behavioral reference for 6522/AY, SSC, VidHD models; not vendored | `licenses/AppleWin-GPL-2.0.txt` |
| RetroBIOS | MIT (tooling/metadata only; ROMs excluded) | external ROM source at package creation time; not bundled | `licenses/RetroBIOS-MIT.txt` |

## Bundled / compiled-in components

### Reinette II plus / Puce6502 — MIT

- **Files:** `third_party/a2emu-vera/puce6502.c`, `puce6502.h`, `reinette.c`,
  MIT-licensed portions of `a2core.c` / `a2core.h`, and the bitmap fonts
  `assets/font-normal.bmp` / `assets/font-reverse.bmp` shipped with Reinette.
- **Copyright:** Arthur Ferreira (puce6502 © 2018; Reinette II plus / a2core
  portions © 2020).
- **Upstream:** <https://github.com/ArthurFerreira2/reinette-II-plus> and
  <https://github.com/ArthurFerreira2/puce6502>.
- **License text:** `licenses/Reinette-II-plus-MIT.txt`,
  `licenses/Puce6502-MIT.txt`.

### X16-emulator VERA — BSD-2-Clause

- **Files:** `third_party/a2emu-vera/veracore.c`, `veracore.h`. Portions cover
  VERA video/layers/FX, PSG and PCM audio; the source header names both
  copyright holders and the 2-clause BSD license.
- **Copyright:** Michael Steil © 2019; Frank van den Hoef © 2020.
- **Upstream:** <https://github.com/X16Community/x16-emulator>.
- **License text:** `licenses/X16-Emulator-BSD-2-Clause.txt`.

### VERA_ATARI_PBI / VERAQD QuickDraw engine — GPL-2.0-or-later

- **Files:** `third_party/a2emu-vera/veraqd.c`, `veraqd.h`, `veraqd_fw.h`, and
  the accompanying blitter `qd_blit.c` / `qd_blit.h`.
- **Copyright / headers:** `veraqd.c` and `veraqd.h` carry `Copyright (C) 2026
  Gianluca Renzi <gianlucarenzi@eurek.it>` and state GNU GPL version 2 or any
  later version. The VERA_ATARI_PBI project repository is BSD-2-Clause; its
  license text is included for the shared register/HDL documentation lineage.
- **Upstream:** <https://github.com/gianlucarenzi/VERA_ATARI_PBI>.
- **License text:** `licenses/GPL-2.0.txt`,
  `licenses/VERA_ATARI_PBI-BSD-2-Clause.txt`.

### Vera-Module-RBL-A2 firmware headers — GPL-3.0-only

- **Files:** `third_party/a2emu-vera/rbla2/a2_slinky.h`, `prodos_format.h`,
  `slinky_rom.h`; these are copies from the card firmware repository and are
  compiled into the RBL-A2 slot-ROM/register model.
- **Copyright / project:** Gianluca Renzi / Vera-Module-RBL-A2 contributors,
  distributed under GNU GPL v3 (repository `Vera-Module-RBL-A2` license).
- **Upstream:** <https://github.com/gianlucarenzi/Vera-Module-RBL-A2>.
- **License text:** `licenses/Vera-Module-RBL-A2-GPL-3.0.txt`.

### Apple2TS — MIT

- **Used in:**
  - `third_party/a2emu-vera/{z80.c,z80.h}` — port of Apple2TS
    `src/worker/z80.ts`;
  - Mockingboard/VIA, VidHD and serial/6551 behavioral models — following
    Apple2TS's MIT-licensed implementations;
  - `src/a2web.c` — HGR/DHGR palette, fine-pixel color model, blur pass and
    vertical 2× scaling adapted from Apple2TS `graphicscolors.ts`,
    `graphicshgr.ts` and `graphics.ts`;
  - Packager/runtime card models and metadata describe the same hardware.
- **Copyright:** Chris Torrence and the Apple2TS contributors (© 2026 per
  upstream LICENSE).
- **Upstream:** <https://github.com/ct6502/apple2ts>.
- **License text:** `licenses/Apple2TS-MIT.txt`.

### Mouse Interface — MIT

- **Files:** `third_party/a2emu-vera/mousecard.c`, `mousecard.h`; the PIA 6821
  and 68705 command model is adapted from the Mouse Interface emulation.
- **Copyright:** Thorsten Brehm © 2024; Oliver Schmidt © 2025.
- **Upstream:** <https://github.com/oliverschmidt/mouse-interface>.
- **License text:** `licenses/MouseInterface-MIT.txt`.

### ymfm — BSD-3-Clause

- **Files:** `third_party/a2emu-vera/extern/ymfm/` (the OPM/YM2151 subset copied
  from x16-emulator, per `README.a2emu`) and the wrapper
  `third_party/a2emu-vera/ym2151.cpp` / `ym2151.h`.
- **Copyright:** Aaron Giles © 2021.
- **Upstream:** <https://github.com/aaronsgiles/ymfm>, x16-emulator snapshot
  referenced in `extern/ymfm/README.a2emu`.
- **License text:** `licenses/ymfm-BSD-3-Clause.txt`.

### Emscripten — MIT OR University of Illinois/NCSA

- **Used in:** Emscripten-generated runtime JavaScript in built `a2web.js`
  (inside `.html` single-file packages and Pages `web/custom/`) and the bundling
  glue generated during `scripts/build-web.mjs`.
- **Copyright:** Emscripten authors © 2010–2014 (and contributors; see upstream
  file). The toolchain itself is not vendored in this repository.
- **Upstream:** <https://github.com/emscripten-core/emscripten>.
- **License text:** `licenses/Emscripten-LICENSE.txt` (contains both MIT and
  UIUC/NCSA texts plus embedded third-party notices such as musl/Node).

## Referenced implementations (not vendored)

### AppleWin — GPL-2.0-only

- **Use:** behavioral reference for the Mockingboard AY-3-8913/stereo model,
  Super Serial Card 6551 ACIA protocol, VidHD registers and 6522 timer latch
  behavior. No AppleWin source files are bundled in this repository.
- **Upstream:** <https://github.com/AppleWin/AppleWin>.
- **License text:** `licenses/AppleWin-GPL-2.0.txt`.
- **Compatibility note:** AppleWin is GPL-2.0-only. Because the compiled
  runtime also contains GPL-3.0-only RBL-A2 headers, any future substantial
  code import from AppleWin must be reviewed for GPLv2-only/GPLv3-only
  compatibility, or the AppleWin-derived files replaced/removed.

### RetroBIOS — MIT tooling/metadata; firmware excluded

- **Use:** external source of canonical Apple II firmware at package creation
  time on the hosted Packager; A2OS-PKGR does not redistribute BIOS/firmware
  files. Locally, `rom/` is optional and git-ignored.
- **Copyright:** Abdess © 2020 and contributors; MIT covers scripts, tooling,
  schemas, documentation and metadata only. BIOS/firmware files are third-party
  system software and are not covered by that MIT license.
- **Upstream:** <https://github.com/Abdess/retrobios>, pinned raw commit used by
  `web/packager/packager.js`.
- **License text:** `licenses/RetroBIOS-MIT.txt`.

## Content and assets not covered by the project license

- **Apple ROMs / firmware:** copyrighted by Apple; not committed to this
  repository and not included in the Pages artifact. The Packager fetches
  canonical firmware only when a package is created; use and share only what
  you have the right to use.
- **Game disk images / HDVs:** `BEVERAGE.hdv`, `Ultima V.hdv`, commercial game
  images and similar media are not committed (`rom/`, `web/build/`, and output
  HTML/GIF files are git-ignored). They remain under their own copyright and
  terms.
- **Demonstration screenshots:** `pages/assets/runtime-beverage.png`,
  `runtime-ultima.png`, `runtime-totalreplay.png`, `runtime-zork.png`, and
  `output-files.png` are user-supplied capture images showing Ultima/Origin Systems
  (Ultima), Total Replay contributors, Infocom/Activision (Zork), CP/M,
  BEVERAGE and other third-party title content. They are used for
  identification/demonstration on the landing page and are **not** licensed
  under GPL-3.0-only; trademark and copyright remain with their respective
  owners. Replace or remove these captures if the required permission is not
  available.
- **Project artwork:** `web/cover/park-day.png`, `park-night.png`, the
  `A2OS` logo, layout CSS/HTML, Packager built-in templates and the polyglot
  template GIF/PNG are original project assets and are covered by GPL-3.0-only.

## Build / test tooling (not part of the distributed artifact)

These tools are used to develop, build or test but are not bundled in the
repository or Pages artifact: Node.js 22+ (MIT), Emscripten SDK toolchain
(MIT/NCSA; generated runtime license is included above), Chromium/Chrome or
Edge headless for tests (BSD-style and other upstream terms), Python 3 (PSF)
for tests/serve fallback, SDL2 (Zlib) for optional native builds, Git
(GPL-2.0), and GitHub Actions runners/services (platform terms; workflow uses
MIT-licensed `actions/*`). See each upstream project for its full license text.

## Distribution notes

- The repository and submodule source are public at
  <https://github.com/anomixer/a2os-pkgr> and
  <https://github.com/anomixer/a2emu-vera>; the Pages workflow copies this
  `LICENSE`, `NOTICE`, `SBOM.md` and `licenses/` into the published site so
  license texts accompany the distributed wasm/JS runtime.
- Packager-generated `.html`, `.gif`, `.png` and `.zip` packages embed the
  compiled runtime. When sharing such a package, also share/keep this project's
  license notices and source link; do not strip license/attribution notices
  from files. Generated packages are not covered by the Apple ROM/game rights
  described above.
