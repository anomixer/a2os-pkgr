# A2OS — 把 BEVERAGE 打包成單檔 HTML 的構想與調查筆記

## 接手狀態 / 下一步（2026-12-31 交接，custom profile + Packager Web UI + RBL-A2/VERAQD runtime packages 完成）

> 新 session 請先讀這一節；2026-12-31 交接後已補上 custom multi-file profile、Packager Web UI、RBL-A2/VERAQD 的 web 接線、可執行 HTML/ZIP package runtime、user 要求的 `<name>.zip` + `<name>.html` 多檔下載、Create File 裡 `Built-in GIF/PNG template` 左側縮圖可點開放大預覽（含修好重複點擊/PNG 無反應）、packaged runtime 隱藏 MEDIA 面板與可選 Hotkey footer、空 Slot II Disk II 卡在 package 自動 `--disk-ii off`（修 Ultima V HD boot）、ZIP 含 raw ROM/wasm/self-contained index + README、HTML/GIF/PNG 都是可雙擊自跑（GIF/PNG 是 graphic prefix + 同一 HTML runtime）、custom 頁自動載入 embedded ROM/media 並自動 boot、Save/Load（F2/F3）把 R6S1+VERA-tail+Mockingboard-tail snapshot 下載成 `<packagename>.sav`，以及 **dual Mockingboard**（Slot 4+5、四顆 AY-3-8913）與 **Slot 1 Super Serial Card printer / SNES MAX** 接進 core/web/native/Packager runtime（含 `--disk-ii off`、printout 下載）。最新一輪（2026-12-31 傍晚）：Apple2TS-style HGR color renderer；**Build profiles 改為 `custom` / `a2` / `a2vera`**（`a2` 建 Sample A2 Title Ultima V、`a2vera` 建 Sample A2VERA Title BEVERAGE、`custom` 是 Packager 的 package-creator runtime），Packager Hardware 新增 Preset（Customize / Sample A2 Title / Sample A2VERA Title），預設 Customize 改成 Enhanced IIe、VERA slot2、Mockingboard slot4、Mouse slot5。UI 版本字樣：Packager title/品牌副標與 bundled/generic/custom 頁副標加 `v1.0`，packaged runtime tab title 改 `<PackageName> - A2OS v1.0`。最新：bundled/generic 頁 toolbar 在 Save 左邊加 **Info** button（hotkey **F1**），pop-up `#infoModal` 顯示 A2OS 說明、Built from（build profile/preset/Packager/package/generatedAt/schema）、Hardware configuration（model/memory/ROMs/slots/cards/VERA/MB/mouse/SSC/media/default speed）、package notes；F1/Esc/× Close/backdrop 關閉，modal 開時 block Apple II keys；Packager `RUNTIME_REQUIRED_IDS` 加 btnInfo/infoModal/...，footer A2OS hotkeys 加 F1 Info；Info modal 最下方 CREDITS 列 anomixer、Apple2TS（Chris Torrence / Lawrence Sanchez / Michael Morrison / anomixer）、AppleWin contributors（Tom Charlesworth / Michael O'Brien / Oliver Schmidt / Michael Pohoreski / Nick Westgate）、Arthur Ferreira（Reinette II plus / puce6502）、sandlbn / gianlucarenzi a2emu-vera upstream、Aaron Giles / ymfm、Richard Garriott (Lord British) + Origin Systems（Ultima V）、Apple Computer Inc.。以下是最新狀態。
> 最新（2026-12-31 晚，VidHD + SoftCard）：Slot 3 加 None/VidHD，Slot 2/4 加 SoftCard Z80（單卡，2↔4 互斥）。Core `third_party/a2emu-vera` 增 `vidhd.c/.h`（$C300 signature 24 EA 4C 58 FF、$C022/$C029/$C034/$C035、NEWVIDEO bit7 SHR）與 `softcard.c/.h` + `z80.c/.h`（Apple2TS MIT z80.ts 完整 Z80；6502 寫 slot page $Cn00 切 Z80、Z80 寫 $En00 切回 6502；位址 remap 以 MAME/Apple2TS 為準；Z80 約 2× 6502）；`a2web.c` 加 --vidhd/--softcard 2|4、`_a2web_shr_active/_a2web_vidhd_slot/_a2web_softcard_slot/_a2web_z80_*` API，Apple renderer 增 SHR 640×400（palette $9E00/SCB $9D00/aux $2000-$9FFF，320 16-color 與 640 4-color/line）；Web UI 動態把 Apple canvas 560×384 ↔ 640×400、SHR 顯示 VidHD SHR meta，滑鼠 mapping 跟尺寸；Packager Slot3、Slot2/4 SoftCard、manifest `cards.vidhd={slot:3}` / `cards.softcard={slot:2|4}`、`slot3`、Info/mediaNote/README、`--vidhd`/`--softcard` boot args；`test-package-runtime` 加 VidHD SHR probe（640×400/16 colours）與 SoftCard slot2/4 Z80 CPU switch/LD-INC-T-state tests；手動用 Pitch_Dark/TotalReplay + Microsoft SoftCard CP/M 2.23 (slot2/4 DIR) 實機驗證；SSC/Beverage 既有測試照舊。尚未納入 snapshot：Z80 registers、VidHD NEWVIDEO/aux SHR page；native SDL renderer 尚未畫 SHR。子模組新增 `vidhd.*`/`softcard.*`/`z80.*`，Makefile/build-web source list 已加。修正：Mockingboard 6522 reset 的 Timer1 latch 必須是 `$FFFF`（照 AppleWin 6522.cpp Reset）；原本 0 會讓 4cade Mockingboard detection 在「slot4 MB + slot3 VidHD」時失敗，造成 Pitch Dark/Total Replay 畫面 80-col/HGR 條紋 corruption（S80STORE 被留成 0）；sub_mock reset 已改 t1_ll=t1_lh=0xFF，`test-package-runtime` 加 default latch 回歸，兩 title + user package cards 全部 clean。Packager preset 新增 `a2vidhd`（Sample A2 VidHD Title，Total Replay example：slot1 snesmax/slot2 none/slot3 vidhd/slot4 mockingboard/slot5 apple-mouse/slot6 disk-ii/slot7 hdc，無 VERA）與 `a2cpm`（Sample A2 CP/M Title，CP/M + ZORK example：slot1 none/slot2 softcard/slot3 none/slot4 none/slot5 none/slot6 disk-ii/slot7 hdc，無 VERA），UI 選單排在 a2vera 前；Info preset labels 已對應；`test-packager` preset assertions 已加。CLI build profiles 仍只有 custom/a2/a2vera。
> 最新（2027-01-01，AppleMouse II IRQ）：Pitch Dark 移動滑鼠會噴 System Monitor register dump 的根因是 AppleMouse card 模型把 host movement/button 一發生就 assert IRQ；WeeGUI 的 ProDOS interrupt handler stack 回復後 I=0，ProDOS handler restore 期間被 asynchronous motion IRQ 巢狀重入造成 stack corruption。照 Apple2TS `onMouseVBL` 做法，`mousecard.c` 用 `moved_event`/`button_event` 先把移動/按鈕事件 latch 起來，`mouse_tick` 每個 VBL pulse 才 assert `STATUS_IRQ_MOVEMENT`/`STATUS_IRQ_BUTTON`（且即使 mode 沒開 VBL IRQ 仍維持 VBL 時基）；VBL IRQ 照舊。實測 Pitch Dark 連續移動 25 次 + click + 再移動 25 次畫面乾淨；Total Replay 原本 user 那份 HTML 也重新確認 clean（舊截圖應是修好前舊分頁/舊檔）。submodule `mousecard.c` 修正。
> 最新（2027-01-01，Pitch Dark Artwork SHR + Total Replay PRINCE DHGR）：① Pitch Dark Artwork SHR 載入 BRK／menu top bar 直列斷裂的根因是 `readMemSlow`/`writeMemSlow` 讓 Mockingboard slot4（以及 mouse slot5 等）的 slot-page handler 在 `INTCXROM=1` 時搶先 IIe internal ROM；ROM IRQ epilogue 從 `$C4C1` 讀 switch-restore table 被 slot4 擋成 0，LC bank 沒復原，接著在 BlankTextAndHGR/ProDOS MLI 中 crash 或畫面錯亂。已把 `INTCXROM` internal ROM 的 read/write 放到 card slot-page handler 之前（寫入 `$C100-$C7FF` 抑制；slot I/O-select `$C0n0-$C0nF` 不受影響）；`test-package-runtime` MB probe 改用 canonical slot I/O-select `$C0C3/$C0D3`。② Total Replay 輸入 PRINCE 的 DHGR 封面直列間隔根因是 HDC DMA `hd_poke`/`hd_peek` 直接寫 `ram[]`，忽略 IIe aux RAMWRT/RAMRD/80STORE banking，標題 aux plane 沒載入；已照 `iie_bank` 路由並同步 `fetchMem`（現在 Prince 封面與 Apple2TS 參考一致，彩色華麗完整）。③ web DHGR 改回 Apple2TS default COLOR（`translateDHGR` 4-bit groups -> lores palette）；`g_vera_enabled`（A2DeskTop VERA mirror）仍保留 560×192 1bpp mono，維持 A2DeskTop 細字正常。
> 最新（2027-01-01，Packager result Launch）：result card 每列 `.html` 在 `⤓ Download` 左側新增 `Launch` 按鈕（`a.result-launch`，`target="_blank"`、`rel="noopener noreferrer"`，`href` 用同一個單檔 HTML blob URL），按下後直接在新 tab 開啟該 HTML runtime；GIF/PNG/ZIP rows 不顯示 Launch。`test-packager` 驗證 HTML row 的 Launch 位於 Download 左邊、blob href、新 tab 實際開啟（CDP `/json/list`）及非 HTML rows 沒有 Launch。
> 最新（2027-01-01，DHGR palette）：Total Replay Prince 封面偏粉彩／色相不對的根因是 DHGR color path 用了舊 `color[16]` 淡色表；已新增 `dhgr_rgb[16]` 直接採 Apple2TS `graphicscolors.ts` `loresHex` 標準色票（#DD0033/#000099/#DD22DD… vivid colors），`dhgr_pal32[dhgr_translate[cv]]` 只給 DHGR COLOR 用，保留其餘 low-res/text/HGR 色彩不被 test hashes 影響；VERA-enabled mono path 不變。
> 最新（2027-01-01，Packager Package Name）：`#packageName` 欄位加 cyan accent 顯眼樣式（label cyan、粗體大字、cyan border/background tint/glow；focus 更亮）。選 valid 的 Floppy Image D1（s6d1）或 Hard Disk Image D1（s7d1）時，`module packageNameFromDiskFile` 取檔名去最後 extension（trim、max 80）寫入 `state.package.name` 並同步 UI；D2 不改 Package Name。`test-packager` 加欄位顯眼 style check、floppy1→`floppy1`、hard disk D1→`harddisk`、D2 不覆寫 check。
> 最新（2027-01-01，Apple //e 命名修正）：monitor header tag 由 `APPLE II //E (ENHANCED)` 改為 `APPLE //E (ENHANCED)`（`index.template.html`/`generic.template.html` 同步）；brand/load-sub/Info/mediaSub 的冗餘 `Apple II //e` 全改 `Apple //e`；Packager model card 改 `Apple //e (Enhanced)`、unenhanced manifest label 改 `Apple //e (Unenhanced)`、preset hints/VIDHD note 用 `Apple //e (Enhanced)`；`build-web.mjs` README 文字同步。`test-web`/`test-generic`/`test-package-runtime` 加 monitor tag + brand assertion，`test-packager` 加 model card/preset hint/unenhanced label assertion。
> 最新（2027-01-01，DHGR NTSC blur）：Total Replay Prince 封面與 Apple2TS 仍有明顯差距的根因是 DHGR 只實作 aligned 4-bit block（Apple2TS RGB/no-blur 路徑），但 Apple2TS 預設 monitorMode=NTSC 會走 `getDoubleHiresColors(..., blurring=true)` 的每 fine pixel sliding 4-bit window、依 `i mod 4` 位權重組；已把非 VERA DHGR color path 改成逐 pixel sliding window + translateDHGR 標準色票，1px×2 垂直輸出。另補上 Apple2TS `doBlurring()` 的 RGBA post-pass（黑 pixel 前的彩色 pixel 以 `(pt1 + pt3)/4` 衰減）以及 `putImageDataDoubled` 的 192→384 smooth vertical 2x bilinear blend（Chrome drawImage high-quality；3/4 鄰近列 + 1/4 另一列，`dhgr_blend31`），完整對齊 Apple2TS NTSC COLOR 的柔和度；VERA-enabled 1bpp mono path 不變。
> 最新（2027-01-01，Packager Info）：Packager top-right `.packager-actions` 在 Theme 左側加 `ℹ Info`（`#btnInfo`，F1）；`#packagerInfoModal` 重用 shared `a2web-ui.css` 的 `.info-modal/.info-dialog/.info-body`，內容含 What it does / How to use / Credits（同 runtime credits：anomixer、Apple2TS/AppleWin、Reinette/puce6502、a2emu-vera、ymfm、Origin/Ultima V、Apple）；Esc/F1/× Close/backdrop/F1 open focus close button and close return focus；Restart 也 close Info。`test-packager` 加 action order、Info 開啟內容/role aria-modal/focus、Esc/F1/close button 回歸。
> 最新（2027-01-01，Packager ZIP external runtime）：ZIP 不再把 standalone embedded HTML 當 `index.html` 而重複塞 wasm/disk images。ZIP `index.html` 改由 `buildExternalRuntimeHtml()` 產生的小 runtime shell（generic 或 custom template，rewrite `<link href="ui/a2web-ui.css">`、`<script src="wasm/a2web.js">`、`<script src="ui/a2web-ui.js">`，驗證 required IDs，無 `A2WEB_*` 嵌入 globals）。ZIP entries 新增 raw `ui/a2web-ui.css` + `ui/a2web-ui.js`（共 22 entries）；raw wasm/UI/ROM/fonts/assets/manifest/README 被 index 以相對路徑載入。Standalone `.html` / GIF / PNG 仍 self-contained、file:// 直接開；extracted ZIP `index.html` 需 HTTP serve（file:// fetch 外部 wasm/media 不可行），README/Packager Info 文案與 `test-package-runtime` RBL ZIP 測試改 HTTP serve；`test-packager` 驗證 ZIP index 小、外部 links、無嵌入 wasm/media blobs、raw UI payload 相符。
> 最新（2027-01-01，Packager Info sharing step）：Info modal `How to use` 加第 6 步 `Share the right output`：`.html` 給朋友無腦點開 click-and-play；`.gif`/`.png` + HTML polyglot 可 email 或網頁嵌入供懂的人改名 `.html` 玩；`.zip` external-file package 給工程師朋友 inspect/replace（解壓後本地 HTTP serve）。`test-packager` 驗證分享步驟文案。
> 最新（2027-01-01，品牌改名 A2OS / A2OS-PKGR）：不再叫 A2VERAOS（產品不限 VERA）。Runtime/package 品牌改 `A2OS`（logo `A2`+`OS` 移除 VERA span、`<title>A2OS...`、generic sub `Apple //e · WebAssembly · v1.0`、footer `A2OS:`、Info `About A2OS`、credits、runtime title `${PackageName} - A2OS v1.0`、generic save fallback `A2OS`）；Packager 為 `A2OS-PKGR`（title `A2OS-PKGR v1.0`、badge PKGR、sub `Apple II package builder · v1.0`、Info `About A2OS-PKGR`）。Manifest schema 不保留舊相容改 `a2os.package/v1`；repo URL 改 `https://github.com/anomixer/a2os-pkgr`；localStorage keys `a2os-theme`/`a2os-save`；window API `A2OSPackager`/`A2OSPackagerTemplates`；預設 package name `A2OS_Customer_Package`、built-in templates `a2os-template.gif/png`；a2vera build outputs 改 `web/a2os.html`/`web/a2os.gif`；cover art title `- A2OS + BEVERAGE -`；ZIP index external runtime 保留。舊 repo 名/本機資料夾 `C:\dev\a2veraos` 尚未改，user 之後會 rename GitHub repo 為 `a2os-pkgr`。已同步更新 tests/README/AGENTS；重建 templates 與 profiles。
> 最新（2027-01-01，Packager subtitle）：Packager topbar subtitle 從 `Apple II package builder · v1.0` 改為精確的 `All-in-one Apple II Emulator+Disk Image Package Builder · v1.0`；README/test 同步。
> 最新（2027-01-01，ZIP index file:// fallback）：解壓後點 `index.html` 在 file:// 不再噴 wasm Aborted stack；generic runtime 的 `externalRuntimeNeedsFolder()` 偵測 file:// + 無 `A2WEB_PACKAGE_MANIFEST/EMBEDDED_ASSETS/WASM_BASE64` 時顯示 `Open the extracted A2OS package` overlay + `Choose package folder…` button（`<input type=file webkitdirectory multiple>`）。選取解壓資料夾後 `packageFilesMap()` 建構相對路徑 File map，`loadPackageRuntime()` 讀 manifest、`fetchRelative()` 讀 raw ROM/fonts/assets、`loadModule()` 以 `instantiateWasm` 載入 `wasm/a2web.wasm`，不需 HTTP 且不把 wasm/disk image 塞回 HTML。HTTP 路徑照舊。`test-package-runtime` 加 RBL ZIP file:// fallback boot（11 files、RBL card/slot2、Apple 畫面非黑）；Packager README.txt/Info/README 同步。
> 最新（2027-01-01，Packager template cache 修復）：browser cache 若殘留 rebrand 前 `packager-templates.js`（global `A2VeraPackagerTemplates`）配新 `packager.js`（讀 `A2OSPackagerTemplates`），built-in GIF/PNG template 會 unavailable 報錯。`initTemplateAssets()` 回傳成功數，缺 bundle 時 `reloadTemplateBundle()` 以 `?refresh=timestamp` 動態重載並 re-init/updateUI；`web/packager/index.html` 的 CSS/JS refs 加 `?v=20270101` cache-busting；`test-packager` 驗證 stale bundle reload 恢復 `a2os-template.gif/png`。
> 最新（2027-01-01，ZIP run.bat/run.sh launchers）：ZIP root 新增 `run.bat`、`run.sh`、`serve.js`（共 25 entries）讓解壓後不用手動 npx/python server：Windows 雙擊 `run.bat`、macOS/Linux `sh run.sh`，會啟動 zero-dependency localhost HTTP server（Node 優先、Python 3 fallback；`serve.js --no-open` 可測）並自動用預設瀏覽器開 `index.html`；不需下載，runtime 檔案已在 ZIP；`file://` folder-picker fallback 與 manual HTTP 保留。`test-packager` 驗證 launcher entries/內容/`serve.js --check`；`test-package-runtime` 驗證 launcher server 的 index.html 與 wasm MIME/payload，之後照常 RBL boot/file fallback。
> 最新（2027-01-01，GitHub Pages deployment + online ROM fetch）：repo 已 public；Pages `https://anomixer.github.io/a2os-pkgr/` build_type=workflow。新增 `.github/workflows/pages.yml`（push main/workflow_dispatch：checkout submodules → setup-node 22 → clone/install emsdk latest → `node scripts/build-web.mjs --profile custom` → artifact `site/{index.html,.nojekyll,web/a2web-ui.css,web/packager/,web/custom/}` → configure/upload/deploy pages）；landing `pages/index.html`。因 ROM 不進 repo/Pages，`web/packager/packager.js` 加 online fallback：`fetchRomFiles()` 先試本地 `../../rom/<name>`，404/缺檔則 `fetchOnlineRom(name)`，從 RetroBIOS pinned commit `af046aa564ce9e4b34fb433605958f0639abd205` raw GitHub 映射 `apple2-asoft-auto.rom`→appleII+.rom、`apple2e-character.rom`→342-0133/0265、`apple2e.zip::342-0134-a.64/342-0135-b.64`、`apple2e.rom` offset 8192/16384→342-0303/0304、`mouse_341-0270-c.bin`→342-0270、`a2diskiing.zip::341-0027-a.p5`→diskII、`a2ssc.zip::341-0065-a.bin`→ssc；browser 內 ZIP local-header deflate-raw 解壓、slice、SHA-256 驗證、memory cache；direct raw CORS + `proxy.corsfix.com` `?url=`/raw fallback；Pages artifact 不放 rom/。`test-packager` 加 `fetchOnlineRom` 全部 10 個 ROM size/hash 驗證（需網路）。README/Info 同步；本地測試仍用 ignored `rom/`。
> 最新（2027-01-01，Pages landing page redesign）：`pages/index.html` + `pages/style.css` + `pages/assets/{logo.svg,packager-top.png,packager-outputs.png,runtime-beverage.png,runtime-ultima.png,runtime-totalreplay.png,runtime-zork.png,output-files.png}` 參照 `beverage`/`veramusic` docs landing 做成完整產品 landing：sticky header/nav、hero（runtime-beverage 為主視覺、`Pack! Send! Play!`、Open Packager CTA、快速事實）、3 output cards（HTML/GIF-PNG/ZIP 25 entries+launchers）、下載清單 proof panel（output-files.png）、Packager showcase 兩張 screenshot+4 feature cards（preset/client-side/online ROM integrity/clean ZIP）、gallery 3 runtime screenshots、6 hardware spec cards、5 preset cards、4 step how-to、final CTA、legal note 與 footer credits/links。來源截圖由 user 放 repo `tmp/`，已改名搬入 `pages/assets/` 後刪除 `tmp/`；workflow `cp -R pages/. site/` 自動帶 assets/style，Pages 仍不含 ROM/outputs；README/AGENTS 同步。
> 最新（2027-01-01，landing GIF/PNG show-off）：landing 加 `#showoff` section「The show-off shell — A GIF that boots. A PNG that plays.」：3-col grid 放內建 `polyglot-gif.gif`（3-frame animated cover）與 `polyglot-png.png` 兩張封面＋ `showoff-copy` 說明 image decoders stop at cover、rename `.html` 後 browser executes appended runtime、Slack/email/web 分享、built-in/custom cover 與 optimizer 會 strip trailing data 提醒；nav 加 Show-off；`pages/assets` 複製 template covers；CSS responsive；README/AGENTS 同步。
> 最新（2027-01-01，License / SBOM）：repo 補 `LICENSE`（GNU GPLv3 全文，project `GPL-3.0-only`）、`NOTICE`、`SBOM.md`、`licenses/` 全文（Reinette/Puce6502 MIT、Apple2TS MIT、Mouse Interface MIT、X16 VERA BSD-2、VERA_ATARI_PBI BSD-2、ymfm BSD-3、Emscripten MIT/NCSA、AppleWin GPL-2 reference、RetroBIOS MIT metadata、Vera-Module-RBL-A2 GPL-3.0）。Root 選 GPL-3.0-only 是因為 compiled runtime 含 RBL-A2 `rbla2/` GPL-3.0-only firmware headers 與 `veraqd` GPL-2.0-or-later；Apple ROM/HDV/game disks/screenshots 明文不在 project license 內；`SBOM.md` 列 AppleWin GPL-2-only reference 的相容性提醒。Pages workflow 將 LICENSE/NOTICE/SBOM/licenses 複製進 site；landing footer 加 GPL License/SBOM links 與 GPL-3.0-only；README 加 License section。Generated packages 分享時仍需附 notices（目前 repo/Pages 有，package 本體未必）。 
> 最新（2027-01-02，Generated package license bundle）：Packager 每次建立 package 都先 `fetchLicenseBundle()` 抓 repo root 的 15 個檔案（`LICENSE`、`NOTICE`、`SBOM.md`、`licenses/` 12 份第三方全文；缺檔會中止建立，避免無 notice 的 package）。ZIP root 原樣加入這 15 entries（full ZIP 變 40 entries）；manifest 加 `license:{schema:"a2os.license-bundle/v1",spdx:"GPL-3.0-only",files:[...]}`；`buildReadme()` 加 License & notices 摘要。Standalone `.html`/`.gif`/`.png` 的 `buildRuntimeHtml()` 將 bundle 以 `A2WEB_LICENSE_BUNDLE`（大檔 gzip+base64）嵌入，package-readme 也如舊。Runtime `a2web-ui-generic.js` 的 Info modal 在 Credits 前加 **License & third-party notices** section + GPL 摘要 + 文件按鈕；`readInfoDocument()` 優先讀 `#package-readme` 或 `A2WEB_LICENSE_BUNDLE`，ZIP external/HTTP 或 folder-picker fallback 則走 `fetchRelative(name)` / `externalFileMap`；`#licenseViewerBox`/`#licenseViewer` 顯示完整 README/LICENSE/NOTICE/SBOM/第三方全文（gzip 用 DecompressionStream）。Shared `a2web-ui.css` 加 `.license-docs/.license-viewer` 樣式。`test-packager` 驗證 ZIP entries/byte payload/README/standalone global；`test-package-runtime` 每個 package boot 後開 Info 驗證摘要與 16 個 docs buttons，實際讀 README/LICENSE/SBOM/ymfm 全文，另 ZIP HTTP、file:// folder fallback 也讀 bundle。`test-generic` 照過；landing/README/Packager Info 同步（40 entries、license bundle 說明）。
> 最新（2027-01-02，Result VIEW popups）：Packager result card 的 `.gif`/`.png` row 在 Download 左側加 `VIEW` button（`button.result-view`，aria-label `View <filename> image`），click 開 `#resultViewer` popup 直接以同一個 blob URL 顯示生成的封面圖；ZIP row 加 `VIEW`（aria-label `... contents`），開 popup 的左側 archive entry list 與右側 preview：text entries（manifest/README/LICENSE/ui JS CSS/HTML 等）顯示原始文字，image entries（cover GIF/PNG、fonts）預覽圖，binary entries（ROM/wasm/media）顯示大小與前 64 bytes hex。`createPackage()` 的 ZIP result 新增 `viewer={entries: zipViewerEntries(parts)}`（只有 detached text strings / image Blob / binary hex，不保留大型 bytes）；viewer 有 active entry、manifest.json 預設選取、Esc/× Close/backdrop 關閉、關閉或 reset/invalidate 時 revoke 內建 object URL、focus 回原 VIEW button；modal 開時 block F1/Apple keys。也修了 browser `pngWithCharset()` 新 tEXt chunk 的 length/CRC 誤用 ZIP 的 little-endian `write32`（PNG 必須 big-endian，新增 `write32BE`），custom PNG cover 的 polyglot prefix 現在可正常 decode 為圖；`test-packager` 驗 GIF/PNG/ZIP VIEW button 位置與 aria-label、實際點開 GIF/PNG 圖解碼 + Esc/Close + focus、ZIP 40 entries 列表 + manifest/README/LICENSE/image/binary preview + Esc + focus、Reset 後 viewer hidden；HTML row 的 `a.result-launch` 也設 `font-weight:800`（Launch 粗體，與 VIEW 一致，test 以 computedStyle 驗證）；README/Packager Info/landing 同步。
> 下面 2026-12-30 起的歷史記錄保留；舊記錄寫 `a2web.c` 的地方，現在實際路徑
> 是 `src/a2web.c`，舊 repo `C:\dev\a2emu-vera` 已還原成上游原樣。

- **工作目錄**：本地 checkout 目前仍為 `C:\dev\a2veraos`（public repo `https://github.com/anomixer/a2os-pkgr`，`main`；本機資料夾可在需要時 rename 為 `a2os-pkgr`）。
  - 初始 migration commit `08a836b Import A2OS browser frontend and BEVERAGE polyglot build`；
    AGENTS 交接 commit `8614c2e`；custom profile 的工作會在後續 commit。
  - tracked 內容：`.gitignore`、`.gitmodules`、`AGENTS.md`、`README.md`、`Makefile`、
    `src/a2web.c`、`scripts/{build-web,cover-art,gif-polyglot,zip-polyglot,test-web,test-a2,test-generic,test-packager,test-package-runtime,packager-templates}.mjs`、
    `web/{index.template.html,generic.template.html,a2web-ui.css,a2web-ui.js,a2web-ui-generic.js,cover/park-day.png,cover/park-night.png}`、
    `web/packager/{index.html,packager.css,packager.js,packager-templates.js,template.gif,template.png}`、`pages/index.html`、`.github/workflows/pages.yml`、`third_party/a2emu-vera` gitlink。
  - git-ignored 本機檔案：`rom/`（Apple ROM 副本）、`web/build/`（含 8.6MB
    `BEVERAGE.hdv.gz` 快取與 `.o`）、`web/a2os.html`、`web/a2os.gif`、`web/a2.html`、
    `web/a2.gif`、`web/custom/`
    （custom build 輸出；含編譯後的 wasm/UI copy）。
    不要 commit 這些（ROM/HDV 有版權；generated build 一律 ignore）。
- **舊 repo `C:\dev\a2emu-vera`**：
  - 現在在 `main` @ `74428e1`，tracked files 已 restore 成上游原樣；`web/`、`a2web.c`、
    新 scripts、`a2os.md` 都已移走；只剩原本就有的 untracked build/log 檔。
  - PR #2 branch `fix/vera-sprite-scanline-budget` @ `b945fc5` 仍存在 local 與
    `anomixer` remote：https://github.com/gianlucarenzi/a2emu-vera/pull/2
    （open、1 commit、僅 `veracore.c` +39/-34、截圖 before/after 已加）。
    Upstream 若要改 code，切回舊 repo 的該 branch 修改/push；不要去改新 repo 的 web 檔。
- **Core submodule**：`third_party/a2emu-vera`
  - `.gitmodules` 目前 URL=`https://github.com/anomixer/a2emu-vera.git`，
    fork branch=`feature/slot1-ssc`（`origin/feature/slot1-ssc`，已 push 到
    `anomixer/a2emu-vera`）、HEAD=`482f5e7`
    （`Add Super Serial Card printer support and optional Disk II slot`，在
    `feature/mockingboard` `6108943` 之上）；`feature/mockingboard` 保留在 fork remote
    （`6108943`，dual Mockingboard），`feature/web-save-load` 也保留（`2b9896d`，VERA
    live snapshot save/load 與 timing resync，基於 PR #2 `b945fc5`）。
    `fix/vera-sprite-scanline-budget` 本地與 `origin` 都留在 `b945fc5`，避免把 web
    Save/Load / Mockingboard / SSC commit 混進上游 PR #2。
    `6108943` 新增 `mockingboard.c/.h`：每張卡 2× 6522 VIA、2× AY-3-8913，最多兩張卡
    （一般 slot 4+5、可選 1–7）支援雙卡；含 VIA timer/IFR/IER/IRQ、AY latch/write/read
    protocol、stereo 混音（subunit 0 左、subunit 1 右，兩張卡相加）、snapshot tail
    `MBSNP1`、CLI/env `--mockingboard SLOTS` / `A2_MOCKINGBOARD=4,5`。
    `482f5e7` 新增 `ssc.c/.h`：Super Serial Card 6551 ACIA at slot IO select
    `$C080+16*slot+8..B`（slot1 即 `$C098-$C09B`），status 預設 `0x10`（TX empty、DCD/
    DSR inactive-low）符合 SSC firmware printer init；DIPSW1=`0xE2`（9600/PPC printer
    mode）、DIPSW2=`0x28`；支援 `$C100` slot page + `$C800-$CFFF` 2 KB firmware mapping，
    擷取 transmitted bytes 成 printer buffer，`--ssc`/`A2_SSC`、`--ssc-rom`/`A2_SSC_ROM`、
    `--printer-out`/`A2_PRINTER_OUT`；同時加 `--disk-ii off`/`g_diskii_enabled` 讓 Slot 6
    None 的 package 可 boot 到 Applesoft prompt。`ssc.rom`（2048 B 341-0065-A）不放 repo，
    由 `rom/ssc.rom` 提供（本地測試已從 AppleWin resource 複製，ignored）。
    `.gitmodules` 追蹤 fork 的 `feature/slot1-ssc`；若之後上游 PR #2 merge，再把
    `.gitmodules` 換回上游 main 並依需要另開/合併 VERA snapshot / Mockingboard / SSC PR。
  - PR #2 merge 後：把 `.gitmodules` 改成上游 `https://github.com/gianlucarenzi/a2emu-vera.git`
    / `main`（或移除 branch 追蹤），`git submodule update --remote`，commit `.gitmodules` 與
    gitlink；`482f5e7` 已在 fork remote `feature/slot1-ssc`，parent gitlink 可解析。
  - `scripts/build-web.mjs` 用 `--core-dir` 或預設 `third_party/a2emu-vera`；編譯時把
    `ym2151.cpp` 複製到 `web/build/ym2151.cpp` 並把 `logf`→`ymlog_f`，不改 submodule。
- **Build profiles / Presets（2026-12-31 傍晚 user 要求，最新）**：
  - `scripts/build-web.mjs` 的 `--profile` 改為只接受 `custom`、`a2`、`a2vera`（舊
    `generic`/`beverage` 移除；預設 `a2vera`）。
    * `custom`：一般 package-creator runtime，separate module + `web/generic.template.html`
      + `web/a2web-ui-generic.js` 拷到 `web/custom/`（index/a2web.js/wasm/UI/fonts），不
      embed media；Packager `fetchRuntimeFiles()` 抓 `../custom/`；`Makefile` `custom`
      （舊 `generic` target 保留 alias）與 `test-generic.mjs` 預設 dir 改 `web/custom`。
    * `a2`：Sample A2 Title（Ultima V），用 generic packaged-runtime template/UI 內嵌
      manifest + 資產：Enhanced IIe、128 KB、slot1 none/slot2 none/slot4+5 Mockingboard/
      slot6 disk-ii（無 floppy → runtime 自動 `--disk-ii off`）/slot7 HDC `Ultima V.hdv`、
      無 VERA；輸出預設 `web/a2.html` 與 GIF+HTML+ZIP polyglot `web/a2.gif`（cover 預設
      用 Packager built-in template.gif，ZIP entry HTML 名為 `index.html`；`--hd`/`--out`/
      `--gif-out`/`--gif`/`--no-gif` 可覆寫；manifest `package.name="Ultima V"`、
      `hardware.preset="a2"`）。`scripts/test-a2.mjs` 加 headless file:// smoke（title、
      manifest、MEDIA/VERA hidden、MB 2 slots 4+5、diskii=0、footer Running Ultima V、
      frames/CPU 前進、polyglot GIF/ZIP sanity）。
    * `a2vera`：Sample A2VERA Title（BEVERAGE），舊 beverage 流程不變，輸出
      `web/a2os.html/.gif`。
  - `web/packager` Hardware 最上面加 `#presetSelect` Preset 選單（`custom`=Customize、
    `a2`=Sample A2 Title、`a2vera`=Sample A2VERA Title）與 `#presetHint`；`initialState()`
    預設 `hardware.preset="custom"`、slots 改為 Customize base `[none, vera, mockingboard,
    apple-mouse, disk-ii, hard-disk-controller]`。Preset macro 設 model=iiee/memory=128、
    slots 與 VERA 預設（a2vera board/YM on/renderer auto/IRQ on；不動 sdcard/media/package
    設定）：a2 = `[none, none, mockingboard, mockingboard, disk-ii, hdc]`；a2vera =
    `[none, vera, none, apple-mouse, disk-ii, hdc]`。手動改 model/memory/slot/VERA option
    時 `markCustomized()` 把 preset 切回 `custom` 但保留已改值。Manifest 新增
    `hardware.preset`；README 加 Preset line；summary 加 `sumPreset` row；`test-packager`
    加三 preset UI/manifest/編輯切回 Customize 回歸 + Restart 預設 slots 更新。
  - 注意：現在 `fetchRuntimeFiles()`/`test-packager`/`test-package-runtime` 找
    `web/custom`；舊 `web/generic` 只留 ignored 殘檔。
- **Build（已實測）**：
  - 需求：Node 22+、Emscripten SDK（`EMSDK`/`C:/dev/emsdk`/`~/emsdk`）、
    `rom/` 下有 `diskII.rom`、`342-0303.rom`、`342-0304.rom`、`342-0265.rom`、可選
    `342-0270.rom`、可選 `ssc.rom`（2048 B Apple SSC firmware 341-0065-A，Slot1 SSC
    package 必需；本地測試從 AppleWin resource/SSC.rom 複製，ignored）；`../beverage/
    BEVERAGE.hdv`（或 `--hd FILE`）；Chrome/Edge 跑 test。
  - `node scripts/build-web.mjs` → 本機 `web/a2os.html` **11,992,995 bytes**、
    `web/a2os.gif` **20,858,262 bytes**（19.89 MiB；12 entries ZIP；extracted
    `wasm/a2web.wasm` 280,902 + `a2web.js` 70,315；12 entries `testzip()` clean）。
    最新增量來自 Save/Load F2/F3 toolbar、snapshot wrappers、VERA snapshot
    save/load + timing resync、dual Mockingboard core（`mockingboard.c`）、SSC printer
    （`ssc.c`）、Slot1/SNES/printout runtime helpers（functional boot 不變）。
    generic `a2web.wasm` 280,902 B + `a2web.js` 70,315 B、`index.html` 9,076 B、
    fonts 各 21,558 B。
  - `node scripts/test-web.mjs`（`make test-web`）→ `ALL PASS`。它會檢查 boot/overlay、
    `#app` 位置/無橫向溢出、audio started、VERA fps frame、Apple II hash `3524195845`、
    預設 Apple 2.5x=700x480/VERA 640x480、所有尺寸按鈕、Apple 1x+VERA320 fit
    （VERA canvas 280x210、兩台 monitor 外寬 318）、Ctrl+P/Alt+Z preventDefault、
    預設 Speed 1MHz、toolbar order（Theme 在 Reboot 後）、brand 的 GitHub link、theme
    dark→light→dark。注意：headless 的 audio `underruns` 計數最近會非零（如 4000–4100），
    test-web 目前只斷言 `audioStarted` 而未斷言 underrun=0；若 user 回報真實爆音再查。
    另：`test-web` 與其他 Chrome test 接連跑時偶發 gif target 的 Enter 沒進 game（hash 停在
    launcher）；solo 重跑通過，屬測試時序/前一個 Chrome 尚未完全退出，不是 core regression。
- **已完成的 A2OS 功能（本 repo 版本）**：
  - Boot：enhanced IIe，`--model iiee --aux 64K --hd /BEVERAGE.hdv --mouse 5 --vera-slot 2`；
    No-Slot Clock 檔 `/nsc-clock.txt` 寫 host local time；HD slot7。
    **VERA 改 slot2**（BEVERAGE probe slot2 再 slot4；A2DeskTop mirror driver 硬寫 slot2）。
    ROM 只嵌 enhanced set（不嵌 appleII+.rom / 342-013x / II+ BMP 字型）。
  - 雙螢幕：Apple canvas 560x384、VERA 640x480；Apple 尺寸 1x=280x192 /1.5x=420x288 /
    2x=560x384 /2.5x=700x480(default)/3x=840x576；VERA 320x240 /640x480(default)/Fullscreen。
    Apple1x+VERA320 時 VERA 以 `--screen-w:280px` fit 為 280x210，外框與 Apple 同寬；窄尺寸
    <420px 加 `.compact-head` 隱藏 VERA header 右側 meta。
  - UI：title `A2OS - BEVERAGE WebAssembly`；副標 `Apple //e + A2VERA · WebAssembly`
    （無 BEVERAGE）；toolbar 順序現在是 `Info / Save / Load / Sound / Speed 1MHz / Pause / Reset /
    Reboot / Theme`（Save/Load 在 Sound 左邊，2026-12-31 user 再加），
    F2/F3/F4/F9/F10/F11/F12；Speed 循環 1→2→4MHz（1.02/2.04/4.08 MHz；C `a2web_set_speed`，
    >1MHz drain audio；狀態 `· 2MHz/· 4MHz`）；F11 warm reset、F12 cold reboot
    （`a2web_cold_boot()` 清 ram/lgc/bk2、drives、VC init、YM init、a2_reset）；
    Ctrl/Alt/Meta 全部 preventDefault 並送 Apple II（含 Ctrl+Shift M/N/P 特別碼）。
    footer 居中英文：`Running BEVERAGE:` ... `Mouse over VERA controls.`；
    `A2OS:` F4/F9/F10/F11/F12 Sound/Speed/Pause/Reset/Reboot。
    VERA fps/frame 狀態移到 VERA header 正中央；外框 `.monitor-bezel` 圓角不變、內螢幕
    `.screen` 改 90° 方角；chin 底部兩行移除；VERA Fullscreen 只在尺寸列。
  - **Save / Load（2026-12-31 user 再加；Load 當機後補 VERA tail、再補 Mockingboard tail）**：
    bundled 與 generic 兩套 template/UI 都在 Sound 左邊加 `btnSave`（💾 Save）與 `btnLoad`
    （📂 Load），hotkey F2/F3；hidden `savInput` file picker 接受 `.sav`。`src/a2web.c` 加
    exported `a2web_save_state(path)`/`a2web_load_state(path)` wrapper。Save 先呼叫 core 原有
    `reinetteSaveState`（R6S1 base 66,370 bytes，CPU/RAM/language-card banks/IIe
    switches/floppy stepper state），再由 `vc_save_snapshot()`（veracore） append
    `VERASNP1` tail（VRAM 128K/palette/sprite_data/reg_layer/reg_composer + FX/raster/
    PSG/PCM/SPI/io scalars，tail 137,406 B → 203,776 bytes），再由
    `mockingboard_save_snapshot()` append `MBSNP1` tail（兩張卡的 VIA regs/timers/IFR/
    IER + AY registers/tone-noise-envelope phase，tail 480 B → 總檔 **204,256 bytes**）。
    Load 呼叫 `reinetteLoadState` 後 `vc_load_snapshot_from(path, 66370)` 讀 VERA tail、
    `mockingboard_load_snapshot_from(path, 203776)` 讀 MB tail；缺 tail 回傳 0（old R6S1
    66,370 B、203,776 B R6S2 仍可載；舊 R6S2 會 reset Mockingboard 為 idle），成功則
    `mockingboard_resync(ticks)`；之後 `a2_vera_resync()`/`a2_nsc_resync()`、speaker reset。
    UI Save mirror `localStorage` key `a2os-save:<packagename>`（base64）並下載
    `<packagename>.sav`；Load hidden input 驗 magic `R6S1`、寫 `/media/a2web-load.sav`。
    命名：packaged runtime 用 `manifest.package.name`（空白/不安全字元→`_`），generic
    無 package 用 `A2OS.sav`，bundled 用 `A2OS_BEVERAGE.sav`。`window.A2WebState`
    暴露 `saveName()/save()/loadFile()/lastSaved/lastLoaded/lastSavedBase64/lastAction`。
  - **2026-12-31 user 回報「Load 一載入就當機」的根因/fix**：① ticks 被 snapshot 倒回
    舊值，但 `a2core.c` 的 `cvs_last`/`cvs_carry`、No-Slot Clock `nsc_last`、Apple speaker
    timeline 還停在未來；已加 `a2_vera_resync()`/`a2_nsc_resync()`、speaker reset，
    避免 VERA tick delta wrap 成天文數字/時間跳飛。② 原 R6S1 不存 VERA，game 畫面/狀態
    不同步；已加上述 VERA tail restore (`vc_load_snapshot_from`)，且 reset
    `render_line_inner` 的 static caches (`y_prev/s_pos_x_p/eff_y_fp/eff_x_fp/vstarted/
    col_line` 透過 `vc_line_reset_requested`)、`prev_reg_composer` 同步、palette/layers/
    sprites refresh，避免 restore 後 framebuffer 卡死。③ YM2151 busy/timer 還停在未來
    ticks，Load 後 `ym_init(g_ym_enabled)`+`ym_audio_on()` reset（YM register state 不存）；
    `ringReset()`/audio gate/UI status counters reset。實測 BEVERAGE Enter 進 game → 7s
    後 F2 → 3s 後 Load：Apple hash 回到 snapshot、web frames 持續增加、VERA dump VRAM/
    composer 與 snapshot tail bytes 完全相等、遊戲 VRAM 繼續更新（畫面平穩時 hash 可
    相同，不代表凍結）。`test-web` 加 launcher + in-game Save/Load regression（game
    snapshot 204,256 B、VERA tail `VERASNP1`、MB tail `MBSNP1`）。
  - GitHub link / Theme（2026-12-31 再加）：topbar brand 的
    `Apple //e + A2VERA · WebAssembly` 右側放 `<a class="gh-link">` 的 GitHub logo SVG，
    連到 `https://github.com/anomixer/a2os-pkgr`（`target="_blank"`、
    `rel="noopener noreferrer"`）；controls 在 Reboot 右側加 `btnTheme`（`🌙 Dark` /
    `☀ Light`、`aria-pressed`），toggle `html[data-theme="light"]`，用 localStorage key
    `a2os-theme` 記住（file:///private mode try/catch），預設 dark。light theme 用 CSS
    覆寫 variables + monitor bezel/media panel/overlay/buttons 顏色（canvas 保持黑），
    `:root { color-scheme: dark }` / light `color-scheme: light`。bundled 與 generic 兩套
    template/UI 都有；test-web 與 test-generic 加了 toolbar order、GitHub link、
    theme dark→light→dark 斷言。QA 截圖（ignored）`web/build/test-light.png`、
    `web/build/test-generic-light.png`。
  - Renderer：`src/a2web.c` 80-col glyph／DHGR／Double LoRes 修成 1x 寬×2x 高；DHGR 改成
    A2DeskTop 的 560x192 1bpp monochrome bitstream（對齊 Apple2TS B&W / VERA mirror）；
    A2DeskTop 已實測 Apple+VERA 兩邊正常。**HGR 顏色渲染（2026-12-31 user 回報 Ultima V
    有 scanline/LCD matrix 條紋）**：web 舊版用 280-dot `hpal32` artifact 近似，白色文字/藍框
    出現整排原色 fringe；已移植 Apple2TS（MIT）`graphicscolors.ts` 的 `hgrRGBcolors` 20 色
    與 `graphicshgr.ts` `getHiresSingleLine` COLOR/NTSC 演算法到
    `src/a2web.c`（560 fine-pixel `hires_line_colors()`：high-bit 半 dot delay、cross-byte
    cut-off colors 8–19、previousWhite bleed；noDelay=false, extendEdge=false, default COLOR
    無 NOFRINGE filter），`render_apple()` HGR 分支直接輸出 560 寬 × 2 倍垂直 RGB。Ultima V
    HDV 的 Lord British/title/blue border 實測由條紋變成接近 Apple2TS 的乾淨白字/藍框；
    BEVERAGE 啟動畫面是文字/其他模式，所以 `3524195845` hash 不變、test-web/generic 照舊
    PASS。native `reinette.c` SDL renderer 仍用舊 hcolor/pbit 路徑（今回只改 web）。
    VERA sprite scanline clock fix 在 submodule `veracore.c`（PR #2），FreeGemas 已實測
    cursor/cyan selection frame 四邊完整。
- **Custom 多檔 profile（原 generic，2026-12-31 實作；profile 名稱改 custom）**：
  - `node scripts/build-web.mjs --profile custom`（`make custom`）→ `web/custom/`
    的 `index.html` (9,076 B) + `a2web.js` (70,315 B) + `a2web.wasm` (280,902 B) +
    `a2web-ui.css` (21,673 B) + `a2web-ui.js` (47,642 B) + `fonts/font-normal.bmp`
    (21,558 B) + `fonts/font-reverse.bmp` (21,558 B)；不內嵌 ROM/HDV。
    同一 `build-web.mjs` 先編 shared `.o`，custom 分支 link 成 separate module 後
    copy template/UI，再從 core `assets/` copy II+ BMP fonts 到 `fonts/`；beverage
    分支維持 SINGLE_FILE + GIF/ZIP。
  - 頁面 file picker：ROM set 需保留標準檔名（`diskII.rom` 256B、`342-0303.rom`
    8192B、`342-0304.rom` 8192B、`342-0265.rom` 4096B，可選 `342-0270.rom` 2048B），
    UI 依大小驗證並寫入 MEMFS `/rom/<canonical>`；磁碟可選 slot7 hard disk（任何非空
    image）與 slot6 floppy 1/2（143360B `.dsk/.do/.po` 或 232960B `.nib`，保留原副檔名
    給 `insertFloppy`）。UI 有 ROM checklist、file name/大小、錯誤訊息、Clear、Boot；
    Boot 後鎖住 media picker，改檔要 reload。
  - Boot args：`--model iiee --aux 64K --mouse 5 --vera-slot 2 --speed N`，再依選擇加
    `--hd /media/harddisk.hdv`、`--disk1 /media/floppy1.<ext>`、`--disk2 ...`。
    packaged runtime 再依 manifest 加 `--mockingboard 4` / `--mockingboard 5`（slot4/5
    `mockingboard`；slot5 為 MB 時 `--mouse 0`）、`--ssc 1`（slot1 SSC）、
    `--snesmax 1` 或 `--snesmax 4`（slot1/4 互斥）、`--disk-ii off`（slot6 none
    **或 slot6=disk-ii 但沒有 embedded floppy D1/D2**；有 floppy 才保留 Disk II 卡）。
    `src/a2web.c` 的預設 `hd` 從 `/BEVERAGE.hdv` 改成 NULL（bundled page 有顯式
    `--hd /BEVERAGE.hdv`），所以 custom 可只靠 ROM 開機到 Applesoft prompt，或自行
    選 HDV。
  - UI：`web/generic.template.html` + `web/a2web-ui-generic.js`（沿用 bundled 的
    audio/input/display/controls，title/footer/media 文案沒有 BEVERAGE；boot 前
    emulator controls disabled，第一幀後啟用；loading overlay 在 a2web module 載入後
    關掉，error overlay 提示要 HTTP serve）。因為是多檔，需在 `web/custom/` 用 HTTP
    開（例如 `python -m http.server`），不能像 bundled onefile 用 file://。
  - **Packaged runtime（2026-12-31 再加，latest 再擴充）**：custom 頁若同目錄有
    `manifest.json` (`a2os.package/v1`)，或單檔 package 設定
    `window.A2WEB_PACKAGE_MANIFEST` / `A2WEB_EMBEDDED_ASSETS` / `A2WEB_WASM_BASE64`，
    會先讀 manifest 再 load module；`setRomModel()` 依 model 切換 spec，`loadPackageMedia()`
    現在會從 embedded ZIP/HTML 讀 `rom/<name>` 到 `romBytes`（驗大小、required 失敗記在
    `romErrors`）、II+ fonts、sdcard/floppies/HD D1；因此打包頁面**不用選 ROM/媒體**。
    大型 embedded blob 以 `{enc:"gzip", b64:"..."}` 存，`fetchRelative()` base64 decode
    後 `DecompressionStream("gzip")` 解壓到記憶體。`loadModule()` 設 `moduleReady` 後，
    若 `packageManifest && requiredRomsLoaded()` 立即 `bootMachine()`，實現
    **click-and-play / auto boot**；`bootArgs` 轉發 model/aux/slots/VERA board/YM/
    renderer/IRQ/SNESMAX/Mockingboard/SSC/SDCard 與 package 內 media；slot4/5
    `mockingboard` 各送 `--mockingboard 4` / `--mockingboard 5`，slot1 SSC 送 `--ssc 1`、
    slot1/4 SNES MAX 送 `--snesmax 1|4`，slot6 none **或 slot6 Disk II 卡但無 floppy**
    送 `--disk-ii off`（有 floppy 才保留卡）。`RBL-A2` 用
    `--vera-card rbl`、`VERAQD` 用 `--veraqd`；RBL/VERAQD 強制 `--ym off`；slot5 none 或
    Mockingboard 時 `--mouse 0`；slot6/7 none 時不掛對應 media；SSC packages fetch
    `rom/ssc.rom`（2048 B）到 memory/FS，顯示 `mediaNote` 的 `Super Serial Card slot 1
    (printer)` 與動態 `btnPrintout`（download `<packagename>.prn`）。VERA monitor header 的 tag/meta 會顯示
    `RBL-A2 · VERA` / `VERAQD` 與對應 audio/QuickDraw 說明。`cleanPolyglotPrefix()` 也
    加進 packaged/custom UI：GIF/PNG prefix 經 HTML parser 造成的假節點會先被搬正/清掉；
    GIF prefix 有早期 `<meta charset>` comment、PNG prefix 有 IHDR 後 tEXt hint，
    所以 image-prefixed `.html` 開起來是 UTF-8 無 mojibake。
  - **Ultima V HD boot / 空 Disk II 卡（2026-12-31 user 回報）**：screenshot 的
    A2OS_Customer_Package（iiee、無 VERA、Mockingboard slot4+5、slot6 Disk II 但
    無 floppy、slot7 Ultima V.hdv）卡在 IIe monitor 的 register dump + `*`（畫面
    `99E3- A=B2 X=FF Y=80 P=B1 S=F8` + ProDOS 8 V1.2）；根因不是 iiee / 無 VERA /
    Mockingboard：用抽出 package 的 Ultima V.hdv 在當前 runtime 做 variants，關掉
    slot6 DiskII（`--disk-ii off`）即可 boot 到 Lord British title；單關 Mockingboard
    仍失敗、加 blank floppy 仍失敗；把 diskII.rom 的 `$C6FF` 從 00 改非 0 讓 ProDOS
    DevSrch 不把它當 Disk II 也成功，所以是 ProDOS 8 v1.2 在有 Disk II 裝置時選錯
    boot volume/.SYSTEM 路徑（或該 HD image 的相容性）。修正放在 packaged runtime：
    `bootArgs()` 的 `diskII` = slot6 is disk-ii **且** `disks.floppy1 || disks.floppy2`
    才 true，否則送 `--disk-ii off`；有 floppy 時保持啟用；`a2web.c` 新增 exported
    `_a2web_diskii_enabled()` 供 test。`test-package-runtime` 所有 package 預設檢查
    diskii=0，另加 `A2OS_FloppyCard_Test` 上傳 143360 B .dsk → diskii=1。
  - **沒有 VERA 的 package**：slot2/slot4 都 none（manifest `vera:null`）時 boot args
    傳 `--vera-slot 0 --ym off`，並把 `veraPanel`（VERA monitor）與 footer 的
    `veraMouseHint` 以 `display:none` 隱藏；實測 no-VERA package 只顯示 Apple II
    monitor，core 回報 card=0/veraqd=0/ym=0/slot=0。`window.A2WEB_WASM_BASE64` 單檔時
    用 `options.instantiateWasm` 直接 `WebAssembly.instantiate(bytes, imports)`（這個
    Emscripten version 的 separated module 不讀 `Module.wasmBinary`，原本會 abort
    wasm fetch；已修）。
  - 新 test：`node scripts/test-generic.mjs`（`make test-generic`）→ `ALL PASS`：
    Node local HTTP + headless Chrome + CDP `DOM.setFileInputFiles`。先 ROM-only 開機
    （Applesoft prompt 非黑、audio started、無 disk、Boot 鎖住），再開另一個 Chrome
    profile 選臨時 copy 改名 `test-disk.hdv` 的 BEVERAGE.hdv 開機 → appleHash `3524195845`、
    VERA ~60 fps、audio started、預設 700x480/640x480、所有 size buttons/cap/lock、
    頁面/title/footer 無 BEVERAGE、toolbar order、GitHub link、theme dark→light→dark
    都過。測試 copy HDV 到 temp，不改原檔；headless
    underruns 仍非零（約 4100，照舊不 assert 0）。
  - `web/custom/` 加進 `.gitignore`；`test-generic`  screenshot 放 ignored
    `web/build/test-generic.png`。
  - **`scripts/test-package-runtime.mjs`（`make test-package-runtime`）→ `ALL PASS`**：
    server root 改為 repo root（packager 抓 `web/custom` 與 `rom/`）；產物都用
    `file://` 直接開，驗證雙擊即可跑、不用 HTTP。1) RBL-A2 slot2 ZIP 解壓 → **file://
    index.html** 自動載入 enhanced ROMs、自動 boot，core card=1/veraqd=0/ym=0/slot=2、
    tag `RBL-A2 · VERA`；同 package 的 `.gif`、`.png` 改存成 `.gif.html`/`.png.html`
    也 file:// 自動 boot（image prefix cleanup 成功）；2) VERAQD slot4 單檔 HTML
    file:// auto boot，veraqd=1/card=0/ym=0/slot=4、tag `VERAQD`、QuickDraw meta；
    3) slot2/slot4 都 none 的單檔 HTML 一樣 auto boot，VERA panel/hint `display:none`、
    card=0/slot=0/ym=0。5) slot1 SSC printer package（slot2/4/5/6/7 都 none，manifest
    `cards.ssc={slot:1,firmware:"ssc.rom"}`、`hardware.roms` 含 `ssc.rom`、ZIP 有
    `rom/ssc.rom` 2048 B）：單檔 HTML 自動 boot 到 Applesoft prompt（`--disk-ii off`），
    UI mediaNote 有 `Super Serial Card slot 1 (printer)` 且 `btnPrintout` 可見；runtime
    `_a2web_ssc_slot()==1` / `_a2web_ssc_have_rom()==1`；用 `a2web_key` 真實打
    `PR#1` → SSC firmware init 6551 cmd=0x0B ctl=0x1E status=0x10、`PR#1` 本身先送 3 B；
    再打 `PRINT "HELLO"` → 全螢幕輸出轉到 printer，捕獲 raw bytes（masked 文字含
    `PRINT "HELLO"` echo 與 `HELLO` 結果共兩次；實測 25–28 B 隨輸入時序）且
    `A2WebState.downloadPrintout()` 回 `A2OS_SSC_Test.prn`；此 package 另設
    `hotkey:"Arrows/WASD Select, Enter Launch"`，驗 MEDIA panel 全隱藏、`btnPrintout`
    移到 topbar `.controls` 且可見、footer 左 `Running A2OS_SSC_Test` +
    `Hotkey: Arrows/WASD Select, Enter Launch`、右 A2OS；6) slot1 SNES MAX package：
    manifest `cards.snesmax={slot:1}`，`_a2web_snesmax_slot()==1`、mediaNote 顯示
    `SNES MAX slot 1`；所有 package 共用 `bootAndInspect` 驗 `#mediaPanel` hidden/
    display:none、footer `.package-footer` 兩端對齊（左 Running <name>、右 A2OS）、
    空白 hotkey 時 `#bootHint` hidden 且 `#veraMouseHint` display:none。7) dual Mockingboard
    （slot4+slot5、no VERA）單檔 HTML：manifest
    `cards.mockingboard.slots=[4,5]`、mediaNote 顯示 `Mockingboard slot 4+5`，boot args 送
    兩個 `--mockingboard`；runtime 驗 `module._a2web_mockingboard_count()==2` /
    slots `[4,5]`、slot ROM bus `$C403`/`$C503` read/write 接到兩張卡、AY latch/write
    後 `_a2web_mockingboard_audio_peak()` 非零（實測 14336）、slot4 Timer1 IFR=0xC0 +
    `mockingboard_irq()` 1→讀 T1CL 後 0、slot5 Timer2 flag=0x20（IER disabled 仍 latched）、
    另存/載後 DDRB=0x3C/DDRA=0x5A 與兩張卡設定保留。RBL runtime 驗 Save/Load：dispatch F2
    → 檔名 `A2OS_RBL_Test.sav`、204,256 B、magic `R6S1`、offset 66370 `VERASNP1`、
    offset 203776 `MBSNP1`、localStorage mirror；dispatch F3 → `lastAction=loadRequest`，把
    `.sav` 寫入臨時檔再由 `#savInput` 載入 → no error、`lastLoaded` 正確、Load 後 2s web
    frames 仍增加（實測 23→29，solo；和別 test 並行時 rAF 變慢但 threshold 只要求正增加）。
    截圖 `web/build/test-runtime-{rbl,rbl-gif,rbl-png,veraqd,novera,mockingboard,
    ssc,snes1}.png`（ignored）。SSC 測試需要 ignored `rom/ssc.rom`（2048 B）。
- **Packager Web UI（2026-12-31 新增）**：
  - `web/packager/{index.html,packager.css,packager.js,packager-templates.js,template.gif,template.png}`，static 無 build step；link shared
    `../a2web-ui.css` + own CSS/JS，重用 `a2os-theme`；UI 本身可 file:// 開，但
    最新 **Create Package 的所有輸出都需要從 repo root HTTP serve**：先 `make custom`，
    且 repo `rom/` 要有 manifest.hardware.roms 對應的 ROM 檔；`fetchRuntimeFiles()` 抓
    `../custom/{index.html,a2web.js,a2web.wasm,a2web-ui.css,a2web-ui.js,fonts/*}`，
    `fetchRomFiles()` 從 `../../rom/<name>` 抓 raw ROM（`342-0270.rom` 為 optional，
    其他 required 缺檔會丟出 "ROM file rom/<name> unavailable..."）；
    抓不到 custom runtime 會顯示 "Package creation failed: Runnable runtime files unavailable..."。
    空系統沒有 `rom/` 就不能做 package（設計如此，ROM 不進 repo）。
    Typography（2026-12-31 再放大）：`PACKAGER` badge 15px，表單/選單整體放大（field label 12px、
    input/select 15px、choice strong 14/small 12、slot badge 12、asset hint 12、buttons
    13px、summary 12–13px），sidebar max-width 420px、asset label 欄 260px 避免 hint 斷字。
    Header 有 GitHub link/Theme；卡片 01 Hardware、02 Slot Configuration、03 Package
    Creation Options；sidebar live summary + result；footer action `Create Package` 在左、
    `Restart` 在右（順序照 user 規格；不是 sticky，避免遮住表單/結果）。
  - Hardware：model Apple ][+ / unenhanced //e / Enhanced //e（data model `ii+`/`iie`/`iiee`）；
    memory options 依 a2emu-vera `--aux` 動態：][+ 只有 64 KB (`aux 0`)、//e 128 KB (`64K`)、
    512 KB (`512K`，額外支援值)、1 MB (`1M`)、4 MB (`4M`)、8 MB (`8M`)、8 MB RAM2E II
    (`RAM2E`，額外)；chips 顯示 CPU/memory/aux/ROM set；manifest hardware 有 model/label/
    cpu/memory/memoryOption/aux/roms（model ROM set，Mouse slot5 時加 `342-0270.rom`）。
  - Slots：Slot1 none/**Super Serial Card (printer)**/SNES MAX、Slot2 none/A2VERA、Slot4
    none/A2VERA/Mockingboard/SNES MAX、Slot5 none/Apple Mouse II/Mockingboard、Slot6
    none/Disk II、Slot7 none/Hard Disk Controller。Slot1 SSC 需要 ignored `rom/ssc.rom`
    （2048 B，Apple 341-0065-A）；manifest `cards.ssc={slot:1,firmware:"ssc.rom"}`、
    `hardware.roms` 自動加 `ssc.rom`、ZIP 內含 raw `rom/ssc.rom`；package 缺此 ROM 時
    fetchRomFiles 會報 `ROM file rom/ssc.rom unavailable`。SNES MAX 可放 slot1 或 slot4，
    互斥（選一邊自動把另一邊設 none），manifest `cards.snesmax={slot:1|4}`；slot1
    SSC/SNES 也互斥（同一 select）。Slot6 none **或 slot6=Disk II 但沒選 Floppy
    Image D1/D2** 的 packaged runtime 送 `--disk-ii off`，不再因固定 Disk II firmware 卡在
    開機掃描，也避免空 Disk II 裝置擾亂 ProDOS 8 v1.2 / Ultima V HD boot。Slot7 HDC 同舊。
    **dual Mockingboard 已實作**（submodule `mockingboard.c/.h`，`6108943`）：slot4 與
    slot5 可同時選 Mockingboard（各一張卡 = 2× 6522 + 2× AY-3-8913），manifest
    `cards.mockingboard = { slot: first, slots: [4,5] }`；slot5 選 MB 時 `--mouse 0`；
    runtime 播兩張卡 stereo 音訊；packager warning 不再有 Mockingboard。Slot2↔Slot4
    VERA 互斥，選一邊會把另一邊自動設 none；VERA sub-panel 跟著 active slot 移動
    （slot2/slot4 details hidden 同步）；SNES MAX 的 warning 已移除（`src/a2web.c`
    接上 `--snesmax`，但仍沒有 host SNES controller input）。VERA sub-options：YM2151
    Enable/Disable、SDCard Image（raw ≥ 512 KB，file picker 驗大小後寫 manifest）、
    advanced details（Board A2VERA/**RBL-A2**/**VERAQD**、Renderer auto/exact/fast、
    IRQ on/off；RBL/VERAQD 自動關 YM 並 disable radio）。**RBL-A2/VERAQD 已接進
    `src/a2web.c`**：`--vera-card a2vera|rbl`、`--veraqd`、`--vera-fw/--veraqd-fw`、
    `--vera-renderer/--veraqd-renderer`、`--vera-irq/--veraqd-irq`、`--ym on|off`、
    `--snesmax N`、`--rbl-image`（256KB image 在 `vera_bus_init()` 格式化 `/SLINKY`
    後載入；短檔 zero-pad）；`--vera-slot/--veraqd-slot` 共用。RBL/VERAQD 與 YM on
    互斥，`--vera-card`/`--veraqd` 也互斥；`--veraqd` 走 core `A2_VERAQD` env、`--vera-card
    rbl` 走 `A2_VERA_CARD=rbl` env，皆在 `vera_bus_init()` 前設定；exported
    `_a2web_vera_card/_a2web_is_veraqd/_a2web_ym_enabled/_a2web_vera_slot` 供 runtime
    UI/test 查詢。Disk II 有 Floppy Image D1/D2 picker（`.dsk/.do/.po` 143,360 B、
    `.nib` 232,960 B）；HD controller 有 Hard Disk Image D1/D2 picker（`.hdv/.po/.2mg`
    1 B–32 MB）；D2 選檔會加 warning（現行 a2web 只 expose 一個 slot7 `--hd` = D1，
    runtime 只用 D1、D2 留在 ZIP assets/manifest 給未來 backend）。
  - Package Creation Options：package name/version（**default 改成
    `A2OS_Customer_Package`**）；SDL2（default）/SDL3（experimental）；Web renderer
    Canvas2D selected、WebGL 是 disabled choice + 說明（不放 active WebGL；manifest
    renderer=`canvas2d`, webgl=false）；Create File checkboxes GIF/PNG/HTML/ZIP
    （default HTML+ZIP）。**Built-in GIF/PNG templates（使用者最新要求：不再顯示獨立樣板圖卡）**：
    Create File grid 下方的 `templateSamples`/`gifTemplateCard`/`pngTemplateCard` 整段
    已移除；只在 checked 的 GIF/PNG upload-card 裡保留本來就有的左側小縮圖
    （`#gifPreview`/`#pngPreview`，`role=button`、`tabindex=0`、`cursor: zoom-in`）。
    點縮圖開 `#imageZoom` modal（`role=dialog`、`aria-modal=true`）放大顯示同一張圖
    （GIF 繼續動畫；標題為 `Built-in GIF template`/`Built-in PNG template` 或 custom
    檔名，meta 顯示大小/尺寸/built-in/animated）；可按 `× Close`、點 backdrop 或 Esc
    關閉，關閉後 focus 回縮圖；Restart 也會先關 modal。GIF 是 3 帧 animated GIF
    （每帧 900ms，`.GIF`/`.HTML` 與上下 bulb 色循环）、PNG 是静態圖；两行文字分别
    `Rename this .GIF to .HTML` / `Then open it in your browser to play.` 與 `.PNG` 版。`scripts/packager-templates.mjs`（`make packager-templates`）用 headless
    Chrome 渲染 `web/packager/template.gif`（29,784 B）、`template.png`（13,140 B；generator
    在 IHDR 後插入合法 tEXt chunk 含 `<meta charset="utf-8">` 供 PNG+HTML polyglot encoding
    sniff）並把 base64 寫進 `packager-templates.js`（57,879 B，
    `window.A2OSPackagerTemplates`，含 width/height/frames/text）。`packager.js` 啟動時 decode 成 `templateAssets`；
    `effectiveImageAsset(kind)` 回傳 custom override 或 built-in template。GIF/PNG
    勾選但未上传 custom 不再 validation error，preview 顯示樣板並標 `Built-in GIF/PNG
    template`（meta 有尺寸/`animated`/`built-in`）；上傳 `.gif/.png` 覆蓋，Clear 回到樣板。
    縮圖修復：`wireZoomPreview` 改監聽整個 `.preview-box`（不是只聽 `<img>` 內 painted
    pixels），且 `openImageZoom` 移除 `naturalWidth` 前置 guard（避免剛勾選、圖還在 decode
    時 PNG 點了沒反應）；GIF 關閉後可重複點開，PNG 用真實 CDP pointer click 驗證；
    `test-packager` 加 `clickReal()`（scrollIntoView + dispatchMouseEvent）連開兩次 GIF、
    關閉、再開 PNG。
    **套件 footer / MEDIA 隱藏（2026-12-31 使用者最新要求）**：Packager 新增 optional
    `#packageHotkey` 欄位（UI label 為 `Hotkey Description of the title (optional)`；
    `state.package.hotkey`，manifest `package.hotkey` trim 後字串，
    README 有值時記 `Hotkey:`）；packaged runtime `loadPackageRuntime` 把 `#mediaPanel`
    設 `hidden=true` + `style.display="none"`（`.media-panel` 的 flex 規則會蓋過 `[hidden]`）、
    `footer.helpbar` 加 `.package-footer`：CSS `justify-content:space-between` 讓左側
    `#runKeys` 貼左、右側 `#a2Hotkeys`（A2OS F2..F12）貼右；`#runLabel` 改
    `Running <PackageName>`，`#bootHint` 改 `Hotkey: <text>`（空白則 hidden），
    `#veraMouseHint` 永遠 none；SSC package 的 `btnPrintout` 改 append 到 `.controls`
    topbar，不再被隱藏 MEDIA panel 一起藏掉。custom 頁 footer 也把 A2OS 移到
    右側 span、MEDIA 在左側 span；standalone generic（無 manifest）維持置中。
    manifest `assets.gif/png` 記 `builtin:true` + name `a2os-template.{gif,png}` +
    frames。HTML checked 顯示 optional HTML template（`.html/.htm`；有做 template IDs 驗證
    並在單檔 `.html` 用它作 shell，ZIP 也把原檔放 `assets/template.html`）；ZIP checked
    顯示 embed selected files +
    compression deflate/store（default deflate）；Advanced package options：Default CPU
    speed 1/2/4 MHz。Sidebar 即時更新 package/hardware/slots/files/notes；warnings 現在只剩
    SDL3、RAM2E（nvm 不 persist）、Hard Disk Image D2（Mockingboard/RBL-A2/VERAQD/
    renderer/IRQ/SNES MAX 的 warning 已移除，因為已接線）。
  - 動作：Create Package 先 validate（package name/version、至少一 output、HTML template
    有 required IDs 等；GIF/PNG 未上传 custom 時用 built-in template），錯誤顯示在 sidebar `#formErrors` 並標
    invalid class。成功在瀏覽器生成**所有選定 output files**（順序 zip→html→gif→png，缺的
    略過），每個 file 自動觸發一次下載；result card 改為 `#resultFiles`，每個 file 一列
    （filename/meta + `⤓ Download` link，summary `N files ready: ...`）。`slugify()`
    保留 package name 的大小寫、空白/不安全字元→`_`（default
    `A2OS_Customer_Package.zip` / `.html` / ...）。
      * **ZIP**：`<name>.zip` new layout：`manifest.json`（`a2os.package/v1`，cards
        `diskII.drive1/drive2`、`hardDiskController.drive1/drive2`） + `README.txt` +
        `index.html`（self-contained runtime，內容同 `<name>.html`；wasm/UI/manifest/README/
        ROMs/media 全部內嵌，extract 後 double-click/file:// 直接 boot，不用 HTTP）+ raw ROMs
        `rom/<manifest.hardware.roms order>` + raw `wasm/a2web.wasm` + `wasm/a2web.js` +
        raw `fonts/font-{normal,reverse}.bmp`；`embedAssets` 時再加 media
        `assets/sdcard.img` / `hard-disk-1/2.<ext>` / `floppy-1/2.<ext>` 與 checked
        `assets/cover.gif` / `assets/cover.png`（raw built-in/custom）/
        `assets/template.html`。full test (iiee+Mouse) = 3 + 5 ROM + 2 wasm + 2 fonts +
        8 assets = **20 entries**、全 deflate；ZIP writer/CRC32 用
        `CompressionStream("deflate-raw")` 壓縮。raw ROM/wasm 放進 ZIP 是為檢查/重組，
        真正運行靠 self-contained index。
      * **HTML**：`<name>.html` 單檔；`buildRuntimeHtml()` 現在 async，取 generic index（或
        custom template）移除 external `<link href="a2web-ui.css">` / `<script src="a2web.js">` /
        `<script src="a2web-ui.js">`，內嵌 CSS/EM JS/generic UI JS + wasm base64 + manifest +
        `<script type="application/json" id="package-readme">` + ROM/media/fonts；>=1KB 且
        gzip 有變小的 blob 存成 `{enc:"gzip",b64}`，generic UI `fetchRelative()` base64
        decode 後用 `DecompressionStream("gzip")` 解到記憶體。用 DOMParser 驗證
        `RUNTIME_REQUIRED_IDS`（加入 btnSave/btnLoad/savInput/bootHint 等）。custom template
        必須有這些 IDs；原 template 仍放 ZIP `assets/template.html`。generic UI
        `loadPackageRuntime` 優先讀 embedded manifest，`fetchRelative` 先查 embedded
        assets（字串或 gzip object），`loadModule` 用 `options.instantiateWasm` 解 base64
        wasm；打包頁面不用選 ROM，loadModule 後自動 `bootMachine()`。單檔不需 external
        runtime files。
      * **GIF/PNG**：`<name>.gif` / `<name>.png` = **graphic prefix + 同一份 HTML runtime**：
        GIF prefix 是 built-in 3-frame template 或 custom cover，`gifWithCharset()` 確保前
        1024 bytes 有 `<meta charset="utf-8">`（已存在則不改）；PNG prefix 是 built-in
        template（generator 已插 tEXt charset）或 custom cover，`pngWithCharset()` 在 IHDR
        後插合法 tEXt chunk（已有則不改）。GIF/PNG decoder 忽略尾端 HTML，所以檔案直接當
        圖看；copy/rename 成 `.html` 開就是 runtime（generic UI `cleanPolyglotPrefix` 先清理
        binary prefix DOM）。result meta 標 `built-in/custom ... + HTML`；test 實際將
        `.gif`/`.png` 當 640×360 `Image` decode，也在 runtime test 用 `.gif.html`/
        `.png.html` file:// boot。
      * 舊「ZIP 未選就輸出 JSON manifest」已移除；選 GIF/PNG/HTML 就下載對應 image/HTML；
        沒選 ZIP 就沒有 zip/manifest 單獨檔（manifest embedded in HTML / inside ZIP）。
      * `window.A2OSPackager` API 不變（`getManifest/getErrors/getWarnings/createPackage/
        resetAll/lastPackage`）；`lastPackage` 形狀改成 `{manifest, runtime, files:[{format,
        filename, blob, size, url, entries?}]}`。Restart reset 所有欄位、上傳預覽、messages、
        errors、result（theme 是獨立 toggle）；theme dark→light→dark 與其他頁一致。
  - **Runtime 接線/狀態**：全部 output 已真的可自跑：RBL ZIP extract 的 self-contained
    `index.html`、RBL `.gif.html`/`.png.html`（graphic-prefix polyglot）、VERAQD 與
    no-Vera 單檔 `.html`，全部 file:// open 後自動載入內嵌 ROM/media 並 auto boot；
    Save/Load（R6S1 + VERA tail `VERASNP1` + Mockingboard tail `MBSNP1`，204,256 B）
    也在 RBL/MB runtime 用 F2/F3 + localStorage + file input 實測通過（含 Load 後
    frames 續跑與 MB register 保留）；dual Mockingboard（slot4+slot5、no VERA）單檔
    HTML 也實測 auto boot、兩張卡 register bus、AY 非零音訊、Timer1/IRQ、Timer2 flag。
    `src/a2web.c` 接 board/YM/SDCard/renderer/IRQ/SNESMAX/Mockingboard/RBL image flags
    （`--mockingboard 4|5`，可重複）與錄音前混音 `mockingboard_mix()`；native
    `a2emu`/`a2run` 也接 `--mockingboard SLOTS` / `A2_MOCKINGBOARD` 與混音。Hard Disk D2
    runtime 只用 D1、D2 放 assets/manifest warning，SDL3/RAM2E nvm persistence 仍沒有
    build backend。
    Slot1 SSC（`--ssc 1`，ROM `rom/ssc.rom` 2 KB firmware）現在也接進 `a2web.c` /
    packaged runtime：6551 在 `$C098-$C09B`，`$C100` slot page + `$C800-$CFFF` 2 KB
    firmware mapping，status idle=`0x10`；傳送 bytes 被 capture 成 printer buffer，
    package UI 顯示 `btnPrintout` 下載 `<packagename>.prn`；`a2web` API 加
    `_a2web_ssc_slot/_a2web_ssc_have_rom/_a2web_ssc_expansion_active/_a2web_printer_size/
    _a2web_printer_buffer/_a2web_printer_clear`。native `a2emu`/`a2run` 也接 `--ssc SLOT`、
    `--ssc-rom FILE`、`--printer-out FILE`（env 同上）。Slot1 SNES MAX 走既有 `--snesmax 1`；
    Slot6 none 或空 Disk II 卡（package 無 embedded floppy D1/D2）送 `--disk-ii off`。
    Packager 自己輸出 `<name>.gif`/`<name>.png` = image
    prefix + 同一 HTML runtime（不帶 ZIP tail）；`scripts/build-web.mjs` 的 beverage build
    仍是 5-frame GIF+HTML+ZIP 多容器。custom HTML template 在 HTML checkbox 有選時，會
    同時作為 ZIP index / `.html` / GIF/PNG tail 的 runtime shell；raw template 也放 ZIP
    `assets/template.html`。
  - 新 test：`node scripts/test-packager.mjs`（`make test-packager`）→ `ALL PASS`：
    server root 改 repo root（packager 抓 `web/custom` + `rom/`）；測 model/memory、
    slot 2↔4、slot1 SSC/SNES MAX（SSC manifest `cards.ssc` + `hardware.roms` 加 `ssc.rom`、
    hint/summary、SNES slot1↔slot4 互斥自動清另一邊、6 rows 預設 summary）、單/雙
    Mockingboard manifest（slot4+slot5 `cards.mockingboard.slots=[4,5]`、無 pending warning）、
    VERA YM/board/renderer/irq、SDCard/floppy/HD invalid+valid、manifest、
    built-in GIF/PNG template previews（樣板圖卡 DOM 不存在；`gifPreview`/`pngPreview`
    為 `role=button` tabindex 0；640×360 GIF 3 frames animated / PNG static、two-line
    metadata、preview fallback + custom override；實際點縮圖開 `#imageZoom` dialog，驗
    hidden=false、title/meta/src、640×360、顯示寬度 > 縮圖、focus close button，並用
    `× Close` 關閉後 focus 回縮圖；GIF 實際 parse 3 image frames）、custom HTML
    template（fixture 用 custom/index.html copy、含新 IDs）、validation、Create Package
    all outputs：`A2OS_Test_Package.zip` **~354,869 bytes**（timestamp 波動）、
    **20 entries** 全 deflate（manifest/README/self-contained index/5 ROM/2 wasm/2 fonts/
    8 assets），`.html` **~558,999 bytes**、`.gif` **~566,593 B**、`.png` **~574,870 B**；
    含 optional `packageHotkey` input 寫入 `manifest.package.hotkey`、Restart 清空 hotkey、
    defaults hotkey=""、`clickReal()` 真實 pointer 連續開兩次 GIF 再開 PNG；
    result UI 4 file download links；ZIP index.html == standalone HTML；raw ROM/wasm/font/
    asset payload 與來源檔相等；ZIP unchecked → 3 files html/gif/png、manifest.output.zip
    null；Restart defaults（`A2OS_Customer_Package`、HTML+ZIP checked；custom 清空回
    template）；no-custom template output 測試（只勾 GIF+PNG）：
    `A2OS_Customer_Package.gif` **~586,466 B** + `.png` **~569,822 B** = template prefix
    + HTML runtime，且兩者皆實際 `Image` decode 成 640×360；theme toggle。screenshot
    ignored `web/build/test-packager.png`（screenshot 時 GIF+PNG 都勾，只顯示 GIF/PNG
    upload-card 左側可點縮圖，沒有下方樣板圖卡；預設 HTML+ZIP 時 GIF/PNG fields 隱藏）。
  - README 開頭（2026-12-31 再加）：設計靈感 links（LinuxPDF/DoomPDF、Dope OS / PicOS、
    Win3.1.html）、單檔 HTML click-and-play/zero setup/offline/cross-platform/pre-defined
    config/easy sharing/reproducible 優點、6-way distribution comparison table（native
    executable + disk image、website + disk image、single-file HTML、GIF/PNG+HTML
    polyglot、ZIP runtime package、desktop wrapper）；現在 GIF/PNG+HTML polyglot 和
    double-click ZIP index 都已實作（README table 已同步，不再寫 PNG planned）。
- **尚未完成 / 下一步**：
  1. **Packager / Save 剩餘 backend**：HTML/ZIP 與 GIF/PNG+HTML polyglots 已真的自跑，
     RBL-A2/VERAQD、`--ym`、`--snesmax`、`--vera-renderer`、`--vera-irq`、dual
     Mockingboard（slot4+5）已接好並通過 boot/Save-Load test；仍未接的是：
     (a) Hard Disk D2 的第二個 slot7 image（a2web 只有一個 `--hd`，runtime 只用 D1）、
     (b) SDL3 build、(c) RAM2E nvm persistence、(d) beverage 的多容器 GIF+HTML+ZIP 由
     `scripts/build-web.mjs` 產生，Packager UI 目前的 GIF/PNG 是 graphic+HTML polyglot
     （不帶 ZIP tail），不是同一個多容器；(e) Save/Load 的 snapshot 仍未含 YM2151
     register state、mouse card live state、hard-disk 磁碟內容 / AUX RAM / SSC 6551
     register state（Load 時 YM 重置、硬碟影像維持目前 MEMFS 內容；Mockingboard 已納入
     480 B tail，SSC printer capture buffer 是 session 狀態而不在 snapshot）；(f) custom HTML
     template 只在 HTML checkbox checked 時套用，GIF/ZIP-only 模式下不會套（UI template
     field 仍只 HTML checked 顯示）。
  2. PR #2 upstream review／merge；之後更新 submodule 到上游 main。
  3. IndexedDB 磁碟持久化（兩個 profile 都還是 MEMFS reload 消失；generic reload 後
     還要重新選 ROM/磁碟）。
  4. Custom 測試覆蓋 ROM-only + HD boot；packaged runtime test 已補 RBL-A2/VERAQD/
     no-VERA、dual Mockingboard（slot4+5、AY 音訊/Timer IRQ/Save-Load）、Slot1 SSC
     printer（PR#1 + PRINT HELLO → .prn capture）與 SNES MAX slot1、ZIP self-contained
     index、GIF/PNG polyglot file:// auto boot 和 Save/Load；若取得可用 `.dsk` 再加
     floppy 1/2 mount 測試（UI 已支援），audio underrun 若要追再查。SSC 目前只做虛擬
     printer 輸出，未接 serial input/network。
  5. Repo 目前 public；ROM 不 commit（Pages/online 從 RetroBIOS fetch），不要 commit `web/a2os.*`、`web/a2.*`、`web/custom/`、`web/build/`。
- 以下舊記錄的 2026-12-30 驗證、GIF/polyglot 細節、A2DeskTop 調查仍有效；舊路徑
  `a2web.c` 對應現在的 `src/a2web.c`。

---

> 2026-12-30 討論整理。目標：一個 PNG/HTML 檔，雙擊開機就進 BEVERAGE 的
> A2VERA 遊戲選單。以下事實多為當日查證，估計值有標明。

## 背景：2026 年 12 月的「Linux 塞進奇怪檔案」軍備競賽

### LinuxPDF / DoomPDF（2025-01，前代）
- https://github.com/ading2210/linuxpdf
- 把 TinyEMU RISC-V 模擬器用舊版 Emscripten 編成 asm.js，塞進 PDF 的
  JavaScript 裡跑 32-bit Buildroot Linux。
- 缺點：Chrome PDF 引擎關 JIT，開機 30–60 秒（慢 100 倍以上）；畫面用
  文字欄位拼 ASCII，單色；只在 Chromium 內建 PDF viewer 能跑
  （2026-12 下旬實測 Chrome 158 仍可，約 40 秒到 shell）。
  桌面 Acrobat/Foxit、Firefox pdf.js 不行；Adobe 擴充套件還會劫持 PDF。
- 結論：歷史里程碑，已落伍。

### Dope OS（2026-12-21 上線，12-26 公開宣布）
- 官網 https://os.allar.lol/ ，作者 ProgrammingAllar，無公開 GitHub。
- 4.1MB PNG（另有 6.4MB GIF、4.0MB HTML、2.9MB 純 Doom 版），改副檔名
  .html 在瀏覽器開機，改 .zip 可解開零件（polyglot）。
- 架構：作者自製 VM，模擬單核 ARM64、約 97MB RAM，kernel 自報
  Linux 7.3.10（未獨立驗證）。內含 Doom。
- 路線：「自製 ARM VM 壓到最小」，所以能做到 4.1MB。

### PicOS（GitHub repo 2026-12-22 建立）
- https://github.com/23x41/PicOS ，releases 同 repo。
- 標準版約 6MB（picos.png/.gif/.iso），Full 版約 46MB。
  改副檔名 .html 用 Chromium/Firefox 開機，改 .zip 解開；
  ISO 也能在 VM 或 legacy BIOS 真 PC 開機（需 128MB+ RAM，
  不支援 UEFI-only、無 USB 鍵盤 driver）。
- 架構：x86 PC 模擬（host 是 v86，vendor/ 內有 libv86.js、v86.wasm、
  seabios、vgabios），guest 是 Linux 6.18.65 + BusyBox + Lua，
  Buildroot 2026.08.3 建置。同一份檔案真機/VM/瀏覽器都能開。
- 標準版內容：選單、桌面、paint、tracker、試算表、Lua、Doom
  （doomgeneric + 自寫 VGA/keyboard/sound driver，2–4 人跨分頁連線）、
  Penguin Floe 3D 等小遊戲；檔案拖放 /mnt、IndexedDB 持久化、
  freeze/resume、密碼加密、.picpack 擴充。
- Full 版多：Quake/LibreQuake、Freedoom、NetHack、Zork I–III、chess、
  Game Boy 遊戲（Peanut-GB core）、nano/mc/htop/tmux、MicroPython、
  SQLite、git、C compiler、links/irssi/ssh。
- 注意：Game Boy 模擬器只在 Full 版，標準版沒有。
- 時間軸：Dope OS 先上線（12-21），PicOS repo 12-22 建立，
  媒體報導寫「PicOS came out after Dope OS」。兩邊實作完全不同
  （x86 PC 模擬 vs 自製 ARM64 VM），概念互參、code 各寫。
  更早的共同祖先：12 月中的 SVG 開機 Linux、2025 的 LinuxPDF。

### 體積下限（Doom 專題）
- shareware doom1.wad 本身 4,196,020 bytes，壓縮後約 2.8–3.2MB（估計），
  佔 PicOS 標準版 6MB 的一半。
- PicOS 只放 Doom 估計可壓到約 4MB；Dope OS 純 Doom 版 2.9MB；
  doomgeneric 直接編 Wasm 有人做到 Brotli 後約 3.0MB（含音樂音色庫）。
- 結論：「圖片裡塞 Doom」物理下限約 3MB，差別只在還想多塞什麼。

### Windows 3.1 → WebAssembly（2026-12-29 Show HN）
- https://news.ycombinator.com/item?id=51104864
- https://john-leitch.github.io/win31.html
- 不是模擬：Win3.1 C 原始碼用 Clang 編成 Wasm，kernel/GDI/組語重寫，
  作者稱用 Opus 5.6 約 18 小時完成。apps、音效、列印、serial 大多可跑，
  整包約 11.2MB，檔案系統用 IndexedDB。
- 代價：不能跑真正的 Windows binary，上傳原版 MAIN.CPL 不會動；
  跑的都是移植過的 Wasm 版。
- 中文版會方塊字：中文 Win3.1 是 DBCS/Big5 另一版本（全形字寬、
  細明體點陣、輸入法），英文版 single-byte 假設塞中文資源只會亂碼/方塊。
- 啟示：直接把 C 程式編 Wasm 是最省的單檔路線，不必繞模擬器+Linux。

## 構想：A2OS

把 Apple II + VERA 模擬器塞進 PicOS，再把 BEVERAGE 整包丟進去，
做成一包 HTML/PNG：圖片 → Linux → Apple II + VERA → BEVERAGE 選單 → 遊戲。
A2VERA 是「fantasy peripheral」（硬體推手被動、主要活在模擬器裡），
這包等於整台機器都是 fantasy 的，還能用 email 寄。

### 現成零件（已 clone 查證，2026-12-30）
本機工作目錄：~/workspace/picos-beverage/{picos,a2emu-vera}

1. **PicOS guest 遊戲前端框架**
   - `guest/screen/screen.h`：320×200×256 色（mode 13h）與
     640×480×16 色（mode 12h），256 色 palette、鍵盤（linux/input-event-codes）、
     滑鼠、wheel。`screen.c` 直接 program VGA registers，無 framebuffer driver，
     需 root，結束還原文字模式。
   - `guest/screen/audio.h`：16-bit stereo，audio_open(rate, wait)，
     wait 模式用音訊緩衝定速。
   - 範本：`guest/gameboy/gameboy.c`（約 6KB）接 Peanut-GB single-header core；
     `guest/doom/picos.c` 是 Doom 的 PicOS driver。
   - 建置：`guest/build.sh`（Buildroot，下載約 270MB）、
     `guest/build-extras.sh`、`guest/build-games.sh`（i686-linux- 工具鏈，
     產物放 guest/build/data/root）。`build.py` 打包單檔。
   - dist/ 標準版實測：picos.png 5.9MB、picos.gif/iso 6.1MB。

2. **a2emu-vera（Chen 自己的 Apple II + VERA 模擬器）**
   - https://github.com/anomixer/a2emu-vera ，C 寫，約 17k 行（含 examples）。
   - Core 無 SDL 依賴：a2core.c + puce6502.c + veracore.c
     （+ qd_blit、veraqd、sdcard、mousecard、ym2151 C++）。
     SDL2 只在 reinette.c 前端；另有 headless runner a2run。
   - 機型：Apple ][+ / //e / enhanced //e，65C02，aux RAM 0–8M/RAM2E，
     double hi-res、Mouse card、Mockingboard 等。
   - VERA 卡 slot 可設（預設 4，A2_VERA_SLOT），VERA video + PSG + YM2151；
     slot 6 固定 Disk II、slot 7 硬碟，衝突會警告。
   - `insertHardDisk()` 支援 slot 7 ProDOS block device（.po/.hdv/.2mg），
     BEVERAGE HDV 掛上即可開機。`insertFloppy()` 支援 .dsk 等。
   - ROM 不含在 repo：需自備 rom/ 下的 Apple ROM（appleII+.rom、diskII.rom、
     IIe CPU/video ROM 等），README 有來源與版權警告。
     diskII.rom 必須以 A2 20 A0 00 開頭（線序修正版）。

3. **BEVERAGE**
   - BEyond VERA Gaming Experience：32MB 可開機 ProDOS 合輯，
     11 款 A2VERA 遊戲 + 音樂播放器、demo、工具，animated launcher。
     （見 anomixer/awesome-a2vera 清單）
   - 待取得：BEVERAGE HDV 檔案或下載連結（a2emu-vera repo 內沒有）。

### 體積估算
- PicOS 標準版 6MB + a2emu-vera core（幾百 KB，估計）
  + BEVERAGE 32MB 壓縮後約 10–20MB（估計）= 整包約 20–30MB。
- 專用版砍掉 Doom 與桌面，PicOS 骨架估計只剩 2–3MB。

### 待解問題
1. **解析度**：VERA 遊戲多半 320×240，PicOS screen 只有
   320×200×256 色與 640×480×16 色。候選解法（需實測 v86 支援度）：
   - 加 Mode X（320×240×256 planar）到 screen.c；
   - 直接用 Bochs VBE I/O port（0x01CE/0x01CF）開 640×480×256
     或 320×240×256 linear framebuffer（host 是 v86 的 Bochs VGA）；
   - 退而求其次：320×240 縮放/裁切到 320×200（畫面變形，不推薦）。
2. **ROM 版權**：Apple ROM 不能隨包散布。選項：比照 BEVERAGE 現行做法、
   或讓使用者自己丟 ROM 進 /mnt（PicOS 有拖放 + IndexedDB 持久化）。
3. **輸入**：Apple II 鍵盤對映、paddle/joystick（a2core 有 GCP/GCC paddle
   介面）、滑鼠（Mouse card）如何接 PicOS 的鍵盤/滑鼠事件。
4. **音訊定速**：VERA PSG/PCM + YM2151 + speaker 混音後餵 audio_play，
   用 wait 模式定速或獨立計時，需避免爆音/延遲。
5. **存檔持久化**：HDV 寫入要落到 /mnt/IndexedDB，關閉時 flush
   （a2core 有 a2_flush_disks）。

### 兩條路線
- **A. PicOS 路線（炫技）**：圖片→Linux→Apple II→BEVERAGE 三層 inception。
  每層都是效能/相容風險，但話題性滿分，還能真機開機。
- **B. 直接 Wasm 路線（實用）**：a2emu-vera 用 Emscripten 編 Wasm、
  HDV 內嵌單一 HTML。瀏覽器原生速度、無 x86 模擬/Linux、
  無 VGA mode 問題、體積小一個數量級。apple2ts 已證明此路通，
  差別只在打包成單檔。Win3.1 Wasm 移植是這條路的最新例證。
- 可兩條都做：B 先落地給人玩，A 當炫技版。

### 建議步驟（A 路線）
1. 寫 a2emu-vera 的 PicOS 前端（取代 reinette.c 的 SDL 層，
   接 screen/audio API），i686 static 編譯，先在 qemu-system-i386 驗證。
2. 解 320×240 顯示（Mode X 或 Bochs VBE，實測 v86）。
3. BEVERAGE HDV 打包進 guest rootfs，選單加一項或開機直達 launcher；
   ROM 處理方式定案。
4. 重建 PicOS 單檔 PNG/HTML，實測：雙擊開機 → BEVERAGE 選單 → 進遊戲，
   量測開機時間、FPS、音訊、存檔持久化。
5. 驗收標準（Chen 的白話）：能跑、順、聲音正常、不卡關。

## 進度（2026-12-30 晚）：路線 B Wasm 與 GIF+HTML polyglot 都落地

Chen 指示：任務一先做 a2emu-vera 的 Wasm 版本（路線 B），之後再試 GIF polyglot。
兩項當晚都已完成（GIF polyglot 為第二輪 CONT 後的工作）。

已完成：
- **Wasm 核心**：`a2web.c` 是無 SDL 的瀏覽器前端，和 `a2emu`/`a2run` 共用同一份 core
  （`a2core.c`、`puce6502.c`、`veracore.c`、`qd_blit.c`、`veraqd.c`、`sdcard.c`、
  `mousecard.c`、`ym2151`/`ymfm`），用 Emscripten 6.0.13 編成 MODULARIZE、
  SINGLE_FILE、`INVOKE_RUN=0` 的單一 JS/wasm；`main()` 只負責掛 HDV、reset 與
  `emscripten_set_main_loop`，JS 每幀提供 wall-clock 預算（A2_CPU_HZ，正常速度）。
- **雙螢幕（學 Apple2TS）**：`web/a2os.html` 左邊 Apple II 螢幕（560×384，2×
  scale，文字/低解析/高解析/雙解析都照 `reinette.c` 移植），右邊 VERA 640×480，
  兩個都放在各自的監視器 bezel 裡、響應式並排。Apple II 畫面和原生 `a2emu` 的
  參考截圖（同樣 IIe enhanced + 64K aux）做 FNV-1a 像素雜湊，值完全相同
  （3524195845）；VERA 由同一 core 的 framebuffer 直接轉 RGBA，BEVERAGE 啟動
  畫面與原生一致。
- **單檔 HTML 打包**：`scripts/build-web.mjs`（或 `make web`）編譯、gzip
  `BEVERAGE.hdv`（8.23 MiB）、把 Emscripten 模組（0.36 MiB）、UI、enhanced IIe/Mouse/Disk II
  ROM（base64 JSON；不再內嵌二進位字型）與 gz HDV 內嵌成 **11.4 MiB（11.95 MB）** 的
  `web/a2os.html`；瀏覽器用 `DecompressionStream` 解壓 32 MB HDV 後在 `callMain` 前
  寫入 MEMFS。file:// 直接開、不需 server；`--preload-file` 會另拉 `.data`，在 file://
  被 CORS 擋，所以 ROM 改走 base64 JSON。
  **ROM 精簡**：A2OS 只跑 enhanced IIe，嵌入 `/rom` 只放 `diskII.rom`、`342-0303.rom`、
  `342-0304.rom`、`342-0265.rom`、`342-0270.rom`（Mouse EPROM）；不再放 `appleII+.rom`、
  unenhanced `342-0134/0135/0133`、II+ BMP 字型。`a2web.c` 改成只有 `--model ii+` 才讀
  `appleII+.rom` 與 BMP 字型，IIe 模式必讀影片 ROM（342-0265/0133）並直接用其 glyph；
  native 的 `a2emu`/`a2run` 仍保留所有 ROM 組。
- **GIF+HTML+ZIP polyglot（第二輪 CONT；封面與 ZIP 再更新）**：同一 build 另產
  `web/a2os.gif`（20,806,474 bytes／19.84 MiB）。合法 GIF89a，5 幀、640×480，各幀
  delay 不同：1) landing
  page（anomixer.github.io/beverage/，本地 `../beverage/docs/index.html`）右側 live parkCanvas
  的 DAY 畫面（320×170 擷取存 `web/cover/park-day.png`，2× 放大置中、暗底、上方
  `LIVE PIXEL PREVIEW`、下方 `DAY - THE ENTERTAINER`）；2) 同 canvas 的 NIGHT
  （`web/cover/park-night.png`，caption `NIGHT - OVER THE WAVES`）；3)
  `../beverage/docs/screenshot_day.png`；4) `screenshot_night.png`；5) 說明卡：用 IIe 字型
  ROM 342-0265 寫「- A2OS + BEVERAGE -」（A2 cyan / VERA pink / OS 和 BEVERAGE amber）、
  「Rename this gif to html」（gif pink、html amber）、「Then open it on browser」（browser
  cyan）、「to play.」（play amber），上下 Theme Park 燈泡列與細線。合成在
  `scripts/cover-art.mjs`；park 動畫約 1500 色 gradient，所以 `scripts/gif-polyglot.mjs`
  改成每幀 local color table + median-cut 量化到 256 色（screenshot 兩幀保留精確 44/49 色；
  ffmpeg 解 frame 3/4 與原 PNG byte diff = 0），GIF LZW 的 codeSize 增長時機也修了（decoder
  比 encoder 慢一筆 table entry）。GIF 解碼器忽略 0x3B trailer 之後整段（ZIP header +
  11.4 MiB HTML + ZIP tail），HTML parser 則解析 GIF trailer／ZIP local header 後面的
  頁面。同一個檔案也是合法 ZIP（self-extracting 式 prefix），共 **12 entries**：改名/複製
  `.zip` 解壓可得 `README.txt`、standalone `a2os.html`、`BEVERAGE.hdv`（解出原
  33,554,432 bytes；archive 內 deflate 壓縮約 8.2 MiB）、`rom/*` 5 個 ROM
  （`diskII.rom`、`342-0303.rom`、`342-0304.rom`、`342-0265.rom`、`342-0270.rom`）、
  `wasm/a2web.wasm` + `wasm/a2web.js`（同一 core 另 link 的 separate Emscripten module：
  261,629 + 68,723 bytes）、`ui/a2web-ui.css` + `ui/a2web-ui.js`。沒有 `appleII+.rom`、
  unenhanced `342-0134/0135/0133`、II+ 字型（皆為 enhanced-only A2OS 不需要）。實作在 `scripts/zip-polyglot.mjs`：GIF 後放
  `a2os.html` 的 ZIP local header（method 0 stored，直接指向前方瀏覽器 parse 的那段
  HTML bytes，不重複拷貝）；HTML 尾端加未關閉 `<script type="text/plain">` opener，讓
  瀏覽器把後面緊接的 package entries、central directory、EOCD 當 inert raw text；package
  entries 用 method 8 deflate（HDV 32MB→~8.2MB，wasm/js/ROMs/UI 也 deflate，小檔必要時
  stored）；所有 ZIP offset 從 byte 0 起算。已用 Windows `Expand-Archive` 與 Python `zipfile`
  實測解出 12 entries、`testzip()` 乾淨；解壓出的 `BEVERAGE.hdv` SHA-256 與原檔相同
  （4A55788F...DBA5）、`wasm/a2web.wasm` magic 為 00 61 73 6D；解壓出的 `a2os.html`
  也通過 `test-web` 開機檢查；ffprobe 仍讀出 GIF 5 幀，ZIP tail 不干擾封面。因 archive 帶
  真正 HDV 與 wasm/js/ROMs/UI parts，檔案約 19.84 MiB（比純 GIF+HTML ~11.4 MiB 大）。
  關鍵：Comment
  Extension 帶 `<meta charset="utf-8">`，放在
  LSD／global color table 之後（本版無 GCT，所以在 offset 13，仍在前 1024 bytes 內），
  Chromium encoding sniff 因此選 UTF-8；少了它 binary prefix 會 fallback legacy charset、
  把 wasm 解碼弄壞。`a2web-ui.js` 最前面再把 `#app`、overlays、stylesheet、
  `fs-data`/`hdv-data` 從 binary prefix 造成的 bogus 解析樹搬到 body/head 並清掉垃圾；CSS
  `body{font-size:0}` 收掉 anonymous prefix text、`#app`/overlays 再設回。`a2os.gif`
  直接開 = 看 5 幀封面；改名/複製成 `.html` 開 = 完整 A2OS；改名/複製成 `.zip` 開 =
  解出 `README.txt` + `a2os.html`。headless Chrome 三種入口（純 HTML、GIF 改 html、
  解壓出的 html）都實測開機成功（~59.8 fps、audio started、underrun 0、app 位置/捲軸正常）。參數
  `--gif FILE` 換封面、`--no-gif` 不產 polyglot。封面擷取用臨時 Chrome CDP 開本地 landing
  page（腳本未留）；`web/cover/park-{day,night}.png` 是 repo 資產。
- **UI（2026-12-31 凌晨再更新）**：右上工具列全英文，順序對齊右下說明
  **`🔊 Sound`（F4）、`⏩ Speed 1MHz`/`2MHz`/`4MHz`（F9 循環）、`⏸ Pause`（F10）、
  `↺ Reset`（F11 warm reset）、`↻ Reboot`（F12 cold boot）**；**狀態列（原 topbar 右上）
  移到 VERA 螢幕上方 monitor-head 正中央**（`A2VERA · VERA` 標題列中間，三欄 grid：
  tag / status / meta；VERA 寬度 <420px 時加 `.compact-head` 隱藏 meta 避免重疊）。按下狀態
  動態：`▶ Resume`、`🔇 Muted`、Speed>1 時 active 與狀態列追加 `· 2MHz` / `· 4MHz`
  （audio 在 2/4MHz 時 drain，同舊 warp 行為）。C 端 `a2web_set_speed(mhz)` 把舊
  `web_warp=4x` 改成 `web_speed` 1/2/4 倍（1MHz=1.020484MHz，2MHz≈2.04MHz，
  4MHz≈4.08MHz；每幀上限 17050×mult）；預設 1MHz。頂列右上不再有 VERA Fullscreen
  （Fullscreen 只在 VERA 尺寸列的 `⛶ Fullscreen`/`⤢ Exit`）；狀態列 paused/speed 英文。
  頁尾 helpbar 改成**居中**、全英文並加兩段標題：`Running BEVERAGE:` Arrows/WASD Select,
  Enter Launch, T Theme, M Music, Q/Esc Quit, NumPad 1/3/5/2 Joystick, Mouse over VERA
  controls.；`A2OS:` F4 / F9 / F10 / F11 / F12 Sound/Speed/Pause/Reset/Reboot（後面原本的
  BEVERAGE 字樣拿掉）。標題右側副標改成
  `Apple //e + A2VERA · WebAssembly`（BEVERAGE 不顯示）；Apple/VERA 底下 chin 那兩行
  （Reinette //E … POWER、VERA [A2] … VERA）整段移除；VERA chin 的 Fullscreen 按鈕移到
  尺寸列。
- **尺寸 / 寬度修正**：`.monitor` 寬度由 `--screen-w` 決定（`calc(screen-w + 2×bez-pad +
  4px)`，含 bezel 與 screen 邊框），不再被 header 文字或按鈕排撐寬（先前 Apple 1x 外框被
  撐到 370px）。兩台都 `flex:0 1 auto; max-width:100%`、`flex-wrap` 居中；canvas 用
  `max-width:100%; height:auto` 保比例。兩個螢幕下方仍有 `.size-row`：Apple II
  `1x / 1.5x / 2x / 2.5x / 3x`（280×192 ×倍率，預設 2.5x=700×480）、VERA
  `320×240 / 640×480`（預設 640×480）+ Fullscreen；active、meta 文字（`Reinette ·
  280×192 · 2.5×`、`640×480 · PSG…`）同步，framebuffer 不變。**Apple 1x + VERA 320×240
  時 VERA 監視器套用 `--screen-w:280px` fit（canvas 顯示 280×210、meta 也寫 280×210），
  兩台外框同為 318px，右邊不再比左邊寬**；改 Apple 其他倍率或 VERA 640 就恢復。
  CDP 實測所有尺寸：Apple 1x=280×192、1.5x=420×288、2x=560×384、2.5x=700×480、
  3x=840×576；VERA 320=320×240、640=640×480；Fullscreen 進 `veraPanel`（canvas
  725×544 in 849 高視窗）後 exit 還原 640×480；test-web 逐按鈕量測 + 1x/320 cap +
  lock 檢查。README.txt（ZIP 內）也更新了。
- **Reboot（cold boot）**：`a2web.c` 的 `a2web_cold_boot()` 清 `ram`/`lgc`/`bk2`、把兩台
  軟碟的 motor/writeMode/track/nibble 歸零、`vc_init(&g_vera)` 重設 VERA 暫存器與 VRAM
  （保留已配置的 `framebuffer` 指標、`vc_palette_dirty()`）、`ym_init(g_ym_enabled)` +
  `ym_audio_on()`、再 `a2_reset()`、重設開機 guard `ram[$4D]/[$D0]=$AA` 與
  `fetchSyncAll()`、重置 speaker event timeline 與 wall-clock budget；JS `rebootEmu()` 先
  `a2web_audio_drain()` 再呼叫、`ringReset()`、重置狀態計數、若暫停則恢復。
  實測從 BEVERAGE 進 Time Pilot（Apple hash 1658774213）按 F12：`preventDefault`=true，
  11.5 秒後回到 BEVERAGE launcher、Apple hash 恢復 3524195845、VERA 60.1 fps、
  audio started、underrun 0。
- **A2DeskTop VERA Mirror（2026-12-31 再修）**：跑 A2DeskTop 變藍屏／Apple 螢幕亂碼不是
  缺 Video-7，也不是不支援 80 欄；IIe enhanced + aux 64K 本來就有 80 欄／DHGR 560×192。
  兩個真因與修法：
  1. `a2d-vera/vera-mirror` 的 driver 自動偵測被 bypass、`vera_init` 硬寫 slot 2
     (`lda #$C2`；VERA slot4 時寫 $C200 而不是原卡)，所以舊 A2OS 的 VERA slot4
     完全沒收到畫面（BEVERAGE 啟動後殘留藍屏）。把 web boot 改 `--vera-slot 2`
     （BEVERAGE 先 probe slot2 再 slot4；A2DeskTop 參考設定就是 slot2=vera）。
  2. `a2web.c` 80 欄文字 `glyph_iie1`、DHGR、Double LoRes 之前用 `fill1` 但沿用了邏輯
     192 行 y 未乘 2，只畫上半 192/384；已把 80 欄 glyph、DHGR、DLR 都改成 1x 寬 ×
     2x 高。DHGR 再照 A2DeskTop 的 560×192 1bpp monochrome 用法直接由 aux/main
     bitstream（aux byte, main byte, … bit0→6）逐 bit 畫白/黑，對齊 VERA mirror 與
     Apple2TS 黑白模式；先前的 4-bit color-palette 分組會把細字/視窗弄成彩色亂碼。
     2027-01-01：此 mono path 只保留在 `g_vera_enabled`（A2DeskTop VERA mirror）；
     no-VERA package（a2vidhd 的 Pitch Dark / Total Replay）恢復 Apple2TS COLOR
     4-bit `translateDHGR`，Prince DHGR 封面才正確顯示彩色 Artwork。
  CDP 用滑鼠選 A2DeskTop 按 Enter，~16 秒後兩邊同時顯示 File Edit … 選單列、桌面
  icon、Trash 與 VERA 640×480 鏡像（VA 60 fps）；不再藍屏。native `reinette.c` 的
  color DHGR/DHGR renderer 照舊，只有 web 這條 A2OS 改成 mono DHGR。
- **VERA sprite line clock / FreeGemas 修正**：FreeGemas 用 64 顆常駐 gem sprites（slot 0–63）
  + slot64 手形游標（16×16 4bpp）+ slot66/67 游標框與選取框（32×32 8bpp）；每條掃描線
  有 800 clocks 預算。舊 `veracore.c` 的 `render_sprite_line` 每顆 active sprite 多算
  START +2、每個 fetch 計 2 clocks、且掃到 slot127（未停在最高 active），比 Apple2TS/AppleWin
  多花 >100 clocks，晚順位 sprite 被截掉：cyan 選取框只剩左右兩條豎線（上下邊不見）、
  手形游標只剩残片。已照 Apple2TS `video.ts render_sprite_line` 改為 budget=801、lookup/
  fetch/pixel 各 1 clock、依 `max_active_sprite` 停掃，reset 時清 `sprite_properties` 與
  max；碰撞 mask 也依 Apple2TS 在非透明 pixel 一律 OR。CDP 實測啟動 FreeGemas
  （Title Enter → Time Trial，等約 18 秒 GAME START）後 cyan 框四邊完整、游標黑框白心
  完整、gem 正常；`test-web` 仍 ALL PASS。
- **螢幕內緣改方角**：`.monitor-bezel` 外框維持圓角 `clamp(14px,1.7vw,22px)`，但 `.screen`
  的 `border-radius` 從 `clamp(8px,1vw,13px)` 改成 `0`（90°）；邊邊的 Apple II 文字（例如
  標題列最右 `v1.0`／最左 `a`）不會再被圓角 overflow 裁掉，VERA 內螢幕也同步方角。
- **修飾鍵鎖定**：window keydown/keyup 都用 capture 並一律 `preventDefault()`（除 Tab 直接
  block 不送），Ctrl/Alt/Meta 和弦不再觸發瀏覽器快捷/對話框；`apple_code_for()` 補回
  reinette.c 的 Ctrl+Shift M/N/P（0x9D/0x9E/0x80），Ctrl+P=0x90、Alt(Open-Apple)+Q 同時
  PB0=0xFF 與 KBD=Q code。合成事件實測 Ctrl+P、Alt+Z `defaultPrevented` 都 true；
  `test-web` 也加了 lock 檢查。
- **開機設定**：IIe enhanced、aux 64K、VERA slot 2、AppleMouse II slot 5、No-Slot
  Clock 檔案寫入主機本地時間（launcher 依時間選 DAY/NIGHT，實測 18:23 為 NIGHT）、
  32 MB HDV 放 slot 7。實測開機到 BEVERAGE 選單約 9–10 秒（59.5–60 fps 的
  VERA frame）；headless 12 秒後 frame 約 650–680、開機畫面正確。
- **輸入**：KeyboardEvent.code 對映同 `reinette.c` 表（含 IIe AKD any-key-down）；
  VERA 與 Apple 顯示區的 pointer 都走 `mouse_move_abs`（指標位置正規化到 canvas
  的 640×480 / 560×384，Mouse card 的 clamp window 跟着指標走），所以 BEVERAGE
  的軟體游標直接落在 host 指標下方；`mouse_on()` 為真時 Canvas 隱藏 host 游標
  （避免雙游標）。2026-12-30 晚最初用 `mouse_move_rel` 有原點偏移，已修掉；CDP
  實測指標放 Othello 卡中心 → 軟體游標在卡上、選取變 Othello/資訊牌 CX16-Othello，
  再移到 DAY/ NIGHT 按鈕 click 成功切換主題。NumPad 1/3/5/2 當搖桿；F4/F9/F10/F11
  與頁面按鈕可靜音/Speed 1→2→4MHz/暫停/重置（F10 停幀、4MHz 實測 ~234 VERA fps、F11 重開已驗證）。
- **音效**：VERA PSG+PCM 與 YM2151（+ speaker 以 $C030 toggle 事件混入）走
  ScriptProcessorNode 重新取樣到 AudioContext 速率；畫面與音訊佇列用 ~4096 frames
  gate 啟動、量測 underrun=0（20 秒 launcher 執行）；首次點擊/按鍵才 resume（瀏覽器
  autoplay policy）。原本的 AudioWorklet blob: URL 在 file:// origin 被 Chrome 拒絕
  （`Not allowed to load local resource`），因此改用 ScriptProcessor（有 deprecated
  警告但可用）。
- **驗證方法**：headless Chrome + CDP（臨時測試腳本，未留在 repo）實際
  開 HTML、按 Enter/滑鼠 click、等 20 秒後截圖；`a2run.exe` 原生 headless 對照
  同一台機器與 Time Pilot 標題畫面。兩項成品現在另有可重跑的自動 smoke test：
  `node scripts/test-web.mjs`（`make test-web`）會把 GIF copy 成暫存 `.html`、開
  headless Chrome 驗 boot、cleanup、audio、VERA frame 與 Apple II hash（3524195845），
  截圖放 `web/build/test-{html,gif}.png`；已實測兩個都 PASS。`web/build/` 其餘
  測試產物都清掉、只留 gz 快取（已 git-ignore）。

還沒做（後續）：
- （當時 2026-12-30 PNG/HTML polyglot 尚未完成；2026-12-31 top 節的 Packager 已把
  GIF/PNG+HTML polyglot 做完。）以及真正的 PicOS/Dope OS 式「圖片→Linux→…」多層版本。
- HDV 寫入暫存在 MEMFS（reload 會消失、無 IndexedDB flush）；要持久化需再加
  IndexedDB/下載功能。
- 路線 A（PicOS 雙層）未動。
- 音效有 ScriptProcessor 的 deprecation 警告；滑鼠已改 absolute pointer mapping
  同步軟體游標（不需要 pointer lock，游標在 VERA 畫布內/拖曳擷取時跟隨）；效能上
  VERA exact renderer ~4 ms/frame，餘裕約 16.8 ms/frame。

## 相關連結
- PicOS: https://github.com/23x41/PicOS
- Dope OS: https://os.allar.lol/
- LinuxPDF: https://github.com/ading2210/linuxpdf
- a2emu-vera: https://github.com/anomixer/a2emu-vera
- awesome-a2vera: https://github.com/anomixer/awesome-a2vera
- Win3.1 Wasm HN: https://news.ycombinator.com/item?id=51104864
- Win3.1 Wasm demo: https://john-leitch.github.io/win31.html
