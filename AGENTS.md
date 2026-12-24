# AGENTS.md

Static browser app — a Magia Record Live2D viewer (`index.html`, `viewer.html`, `magica/index.html`, `sound.html`; `quotes.html` redirects to `magica/index.html`). No build step, no package manager, no tests. CI deploys to GitHub Pages on push to `main`.

- **Run locally over HTTP** (ES modules + `fetch` fail on `file://`): e.g. `python3 -m http.server 8000`.

## Style & Engineering Rules
- **Don't overdesign or overengineer.** Keep solutions direct, minimal, and scoped to the request—no unnecessary abstractions, wrappers, or speculative refactors.
- **Prioritize Magia Record UI fidelity.** For game-style screens (`magica/`), match the original HTML/CSS/JS UI closely even when it isn't "good UX". Reuse HTML templates, CSS rules, and JS logic verbatim from the local-only reference assets instead of inventing markup, layouts, or transitions—check how higher-specificity selectors (e.g. `#baseContainer.fadein`) interact before copying isolated rules.
  - Optional local-only reference directories (all read-only; ask before writing outside this repo):
    - **Web UI & sprites (prioritize EN over JP):** `assets/puella-historia/magica/` (JP client) and `assets/todestrieb-na/docs/magica/` (NA gallery) inside `assets/`, plus sibling dirs `../assets/MagiRecoStatic/magica/` (official NA EN), `../assets/totentanz/en-image_web/magica/` (EN overlay sprites) + `en-data/`/`en-text/` (EN JSON/text), and `../todestrieb/magica/` (JP gallery).
    - **Game data JSONs:** `../connect/` and `../puella-historia-server-split/` (`master/`, `quest_battles_by_id/`, `quest_drops_by_battle/`).
    - **Native APK / engine reference (C++/Cocos/Live2D behavior, fonts, APK-bundled assets):** `../magia-record-en-apk/` (decompiled NA APK), `../magiatranslate/`, and `../totentanz/` (APK patch/hook sources). Native-rendered screens (Story, Loading, Title, Shop, Gacha) have exact layouts, sprite rects, and keyframes in `../totentanz/totentanz-apk/assets/package/` (e.g. `story/story_ui.json`, `loading/loading_relative.json`) and EN font/position overrides in `../totentanz/client-apk/src/MagiaClient.cpp`—use them instead of eyeballing. Cocos relative coords are `[-1, 1]` from center with `+Y` up.
- **Game UI typography:** `magica/css/app.css` loads `Open Sans` (`400;600`) with `'Hiragino Sans', 'Yu Gothic UI', sans-serif` fallbacks, plus `Noto Sans JP` (`400;500;600`, applied only via `#storyPlayerOverlay.story-jp-font` when story JSON falls back to JP `ma-re-data`). Use `font-weight: 600` on EN game UI text and explicitly on `h1`–`h6` (`700` triggers faux-bold; `400` is too thin), and `500` on `.story-jp-font`. The JP APK's story/choice fonts (`TT-ゴシックMB101 M`, `モトヤF4アポロ5KP`) are commercial and not fetchable—don't try.
- **Keep non-Magia Record UI simple.** Utility/non-game screens should stay plain like `viewer.html`.

## Codebase Invariants
- **Script load order is load-bearing:** `magica/js/viewer/pixi-patches.js` must load after the PIXI libs and *before* `magica/js/viewer/viewer.js` and `magica/js/viewer/live2d.js`.
- **Third-party `lib/`:** `lib/*.min.js` and `lib/hca.js` are vendored and read-only. `lib/cocos-to-pixi.js` is our own maintained CocosStudio engine and may be edited directly.
- **`magica/js/viewer/model-scenario.js` is shared** by `viewer` (`ui.js`) and the SPA (`l2d-stage.js`, `chara-collection-detail.js`, `mypage.js`); don't split viewer/SPA along it.
- **Missing `assets/ma-re-data/` is intentional.** It's local-only and stripped by CI; the app probes locally first and falls back to remote GitHub raw URLs (`resolveMaReAssetsBase()` in `magica/js/viewer/model-assets.js`, BGM base in `sound.html`). Missing optional assets (especially story audio—`sound_native/se/` isn't in remote `ma-re-data`, and official JSON has typos) must fail softly.
- **URLs:** Shared modules build URLs via `repoUrl()`/`magicaUrl()` in `magica/js/paths.js`, never page-relative (`viewer.html` and `magica/index.html` sit at different depths).
- **Placement & motion:** Read `docs/reverse-engineering.md` before touching placement or idle motion logic. `magica/index.html` uses `viewMode: 'dynamic'`: `1024 × viewH`, `viewH` from `576` (16:9) to `768` (4:3), pillarboxed >16:9, black-letterboxed <4:3. Never hardcode `'home16'` when resetting SPA viewport mode.
- **Dynamic aspect ratio (PIXI & DOM):**
  - Direct children of `cameraContainer` (`bg.js`, `vfx.js`, `mini-chara.js`) use viewport-local `1024 × viewH` coords (center at `viewH / 2`); `worldContainer` (Live2D) and `sceneBgContainer` are shifted by `-cameraTop` into fixed `1024 × 768` world coords. Reposition on `mrv2:viewportChange`.
  - Live2D Y depends on `viewH` (`model.y = 384 - (height - 0.5) * (1024 / viewH)`), so recompute placement on `mrv2:viewportChange`.
  - `#ui-layer` is `1024 × viewH`, not fixed `576px`: new screens use `height: 100%` and standard `calc()`/`bottom:`/`50%`. Overlays outside `#ui-layer` (popups in `#popupArea`, `#loading`, movie/story curtains) scale with the full `cameraContainer.scale.x` (never clamp to `Math.min(1, ...)`) and clip to the active viewport rect, not `100vw × 100vh`.
- **Live2D stage (`magica/js/engine/l2d-stage.js`):** Multi-model scenes spawn with `deferReveal: true` and reveal together after one `requestAnimationFrame`. When fading with `AlphaFilter`, set `model.filterArea = window.app.screen` (bounds clip wings) and clear it at `alpha >= 1`. Faithful to the original, MyPage menu toggles, Camera presets, and Portrait mode destroy/respawn models rather than moving `model.x`.
- **Mini-character Cocos rendering:** Reuse `MiniCharArmature` (`magica/js/engine/mini-chara.js`) for any future mini/enemy/Doppel Cocos animations.

## Audio
- **HCA:** All `.hca` files use cipher type `56` (`KEY1 = 0x01395C51`, `KEY2 = 0`, `subkey = 0`). In `bgm/`, ignore 1 MiB CDN shards (`.hca.aaa`, `.aab`, …) and load the full `.hca`.
- **Story audio paths** (under `sound_native/`): `se/<CueName>_hca.hca` (resolve by full cue name, never 4-digit prefix—prefixes like `6080` collide; the 4 core UI SEs are committed under `magica/resource/sound_native/se/`), `surround/<name>_hca.hca` (mostly one-shots—check the HCA `loop` chunk), `voice/<name>_hca.hca`, and `voiceFull` values that already include `fullvoice/section_XXXXXX/...` (append `_hca.hca`).
- **Playback (`magica/js/engine/audio.js`):** `HCAWorker.decode()`/`decrypt()` and `HCAWebAudioLoopPlayer.create()` transfer (detach) the input buffer—pass `.slice()` when reusing cached bytes. Ramp gain to `0` (~30ms) before stop and from `0` (~15ms) on start to avoid pops. `HCAWebAudioLoopPlayer.stop()` hangs on a suspended context—use `safeStopHcaPlayer`.
- **Volume & lip-sync:** Volumes persist in `localStorage['mrVolumeSettings']` (`0..10`; getters return `0..1`). New audio players must read the getters on start and subscribe to `onVoiceVolumeChange()` (or route one-shot SE through `seGainNode`). Keep `AnalyserNode` upstream of `gainNode` so lip-sync works at voice volume `0`. BGM, SE, and voice use separate audio contexts, all needing user-gesture resume.
- **UI SE:** `.se_*` click delegation in `common-events.js` runs in the capture phase so screens' `stopPropagation()` doesn't swallow it.
- **Movies:** Reuse `magica/js/engine/usm-player.js` (`playUsmMovie`/`stopUsmMovie`) for any `.usm` playback.

## Backgrounds
- `bg/web/` backgrounds are Cocos `.ExportJson` armatures (some late ones only as `.ExportJson.gz`); one file uses lowercase `.exportjson` (case-sensitive on GitHub Pages). Story `"bg"` values are static `.jpg`s in `image_native/bg/story/`.
- `bgAssetCache` (LRU) shares textures with live/crossfading armatures—never destroy a texture whose `baseTexture` is in `collectProtectedBgBaseTextures()`.

## Menu Screens & UI Porting
- **Bundled vs. remote assets:** Commit small, high-frequency menu UI assets (`magica/resource/image_web/`, `image_native/card/frame/`, `card_*_f.png`, `assets/*.json` catalogs). Keep heavy on-demand assets (Live2D models, `card_*_l/_c/_m.png`, `still/` CGs, scenario JSONs, `.usm`, non-UI audio) out of git and resolve via `resolveMaReAssetsBase()` (returns `.../image_native/live2d_v4`—strip suffixes for other roots). Apply the same split to future screens (e.g. Memoria).
- **Card IDs vs. `charaId`:** Card images are keyed by card ID (`<charaId><rank>`); many characters have no `<charaId>1`—resolve via `displayCardId` (`assets/charaCards.json`) or `defaultCardId` (`assets/charaList.json`).
- **Story catalog:** Scenario JSONs live at `resource/scenario/json/adv/scenario_<group>/<storyId>.json` (`<storyId>` may carry a `_<secret>` suffix). In `assets/storyCatalog.json`, event/campaign `storyIds` strings use both `,` and `:` as delimiters (`splitStoryIds()`); main/sub/chara entries use `storyArr` arrays; outline text uses fullwidth `＠` as newline.
- **Persistent mounted views (`router.js`):** Inactive route templates stay mounted in `#ui-layer` with `display: none`, and original HTML reuses generic IDs across screens (e.g. `#wearWrap`). Always scope DOM queries and CSS selectors to the screen root.
- **Porting scroll lists & CSS:** Original `.hiddenWrap` is `overflow: hidden` (iScroll); override at matching specificity with `overflow-y: auto; overflow-x: hidden; scrollbar-width: none;`, guard list clicks with `if (isDragScrollActive()) return;`, and divide drag deltas by `cameraContainer.scale.x`. Avoid blanket `padding: 0` resets, add `background-repeat: no-repeat` on oversized hitbox buttons (`.closeDefault`), include the screen root in `box-sizing: border-box`, and use `isolation: isolate` on 3-slice `.common_tab` buttons (`z-index: -1` on `:before, :after`). In original `common.css`, `.ts_white` is a white text-shadow halo over `#5b5b5b` text, not white text.
- **Templates & routing:** `loadViewTemplate()` auto-normalizes `img[src]` starting with `resource/`/`magica/resource/` via `magicaUrl()`. Archive sub-screens launch from `#/CollectionTop`, sit outside `isHomeFamilyRoute()`, and track entry provenance for Back routing. `initGlobalMenuForPage()` defaults `showHelp: true`—Archive/Memoria/Settings routes pass `{ showHelp: false }`.
- **Filter/sort persistence:** Reuse `localStorage['SortFilterMemoryList']` (JSON map keyed by screen bucket, e.g. `CharaTop_chara`) with a new bucket key for future filterable screens.

## Story Viewer & Native-Style Overlays (`magica/js/story/`)
- **PIXI + DOM hybrid:** Live2D is WebGL, so native-style screens render BGs + Live2D/sprites in PIXI (`storyPixiRoot` inside `cameraContainer`, before `cameraMask`, with `worldContainer` hidden) under a transparent DOM overlay for curtains/text/UI. Full-screen overlays suspend the underlying scene (`suspendUnderlyingScene()` in `story-player.js`); follow its comments and those on `syncStageBounds()` (`story-stage-dom.js`) for future overlays.
- **Native tap effect:** Native Cocos screens (Story, Title, Shop, Gacha) use the APK `ef_tap` ripple (`story-player.css`) and suppress the web ripple via `setTapEffectSuppressed(true)`.
- **EN-first scenarios, items & armatures:** Fetch ADV JSONs, `item` images, and `armatureList` files from `Puella-Care/en-download` (`https://raw.githubusercontent.com/Puella-Care/en-download/refs/heads/main/magica/resource/download/asset/master/resource`) first, falling back to `igi712/ma-re-data` (untranslated JP). `en-download`'s file layout differs from JP (standalone `scenario/img/...` instead of inline `base64` panels, translated sheets without `.ExportJson`, extra numbered `.plist`s), so resolve per-file.
- **Direct story URLs (for testing):** `#/StoryPlayer/<id>?turn=N` (and `#/StoryCollection?story=<id>&turn=N`) auto-resolves bare IDs to `_<secret>` via `storyCatalog.json`.
- **ADV JSON is messy:** official data has typos and non-image keywords in `bg`/`narrationBg`, Cubism 2 `.exp.json` names (models ship `.exp3.json`), inline directive tags inside dialogue text, and state-only turns (e.g. `narrationEffect` with no text). When adding commands, check the handling in `story-loader.js`/`story-player.js` rather than assuming the JSON is clean.

## Large Files & Context
These files are huge and have previously blown the main context past 500k tokens when read iteratively: local-only `.context/native-re/disasm/*.asm` and `symbols_*.tsv` (~8.4 MB each—never scan), `story-player.js`, `story-player.css`, the reference clients' `css/_common/base.css`, and the reference clients in general. Locate targets with `rg -n` (for `.asm`: `rg -n "^; === "`) and read narrow slices (~120 lines). Offload multi-file `.asm` or reference-client sweeps to a `research` subagent with one focused question, and have it return as soon as it's answered (flagging spec-vs-`.asm` mismatches rather than chasing them).

## Native Binary (`libmadomagi_native.so`)
Check `docs/reverse-engineering.md` (committed summary) and local-only `.context/native-re/specs/*.md` (when present) before reading `.asm`.
- **JP `.so` is primary truth** for engine/features/timings; EN diverges mainly for `Koruri-Semibold` font/line-height/width overrides.
- **30 FPS app loop vs. 60 FPS Cocos timelines:** the app runs at `30 FPS` (`setAnimationInterval(1/30)`), `ExportJson` armatures at `60` design FPS, and the story turn queue dispatches at most 1 command per 30 FPS frame.
- **Where findings go:** durable RE summaries go in `docs/reverse-engineering.md`, local deep notes in `.context/native-re/specs/`, and the reasoning behind a specific implementation in a code comment next to it. Only add to this file for cross-cutting rules that apply beyond one module.

## Checks
- `node scripts/check-imports.js` — checks ES module import/export wiring. Only run when changing JS module imports/exports or boundaries; add any new ES module under `magica/js/` to its `FILES` list so it gets validated.
- Catalog builders (require local sibling dirs under `../`): `node scripts/build-story-catalog.js`, then `node scripts/build-quest-catalog.js` (reads `assets/storyCatalog.json`, so run story first; both exit `1` if `../connect/userChapterList.json` isn't readable), `node scripts/build-scene0-catalog.js`, and `node scripts/build-bg-catalog.js --verify`.

