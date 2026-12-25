# Reverse-engineering notes

Technical notes on how *Magia Record* handles Live2D placement, home quote scenarios, CocosStudio armatures, and the story engine. Most engine timings and behaviors come from disassembling `libmadomagi_native.so` (JP APK as primary truth, EN APK for font and text layout overrides), alongside hooked runtime logs and scenario JSON audits.

## Coordinate spaces and Live2D placement

### Design space vs. world space

- Home UI placement uses a `1024x576` design space with its center at `(512, 288)`.
- The viewer renders inside a `1024x768` world with the `1024x576` home area vertically centered (`HOME_TOP = (768 - 576) / 2 = 96`), converting game Y-up coordinates into Pixi Y-down.
- On `1024x768` (4:3) displays, hooked logs show `draw Mat4: tx=512 ty=384` and `SetMvpMatrix: tx=-0.2578` (`-132 / 512`), `sx=1.300000`, `sy=1.733333` (`1.3 * 1024 / 768`). The game keeps the same logical placement and changes the projection aspect rather than using separate per-character offsets.

### X and Y formulas

- Home default X offset is `HOME_OFFSET_X = -132` (`xGame = 512 + HOME_OFFSET_X`).
- From hooked `CubismRenderer::SetMvpMatrix` logs across `1024x576`, `1024x672`, and `1024x768` (7 characters, max error `0.000048`), Y depends on `params.json.height` and viewport height `viewH`:
  - Normalized MVP Y: `ty = ((height - 0.5) / 512) * (1024 / viewH)^2`
  - Design-space Y (`0..viewH`, Y-up): `yGame = (viewH / 2) + (height - 0.5) * (1024 / viewH)`
  - Pixi world Y (`1024x768`, Y-down, `viewTop = (768 - viewH) / 2`): `model.y = 384 - (height - 0.5) * (1024 / viewH)`
  - Note: an earlier 4:3 fit from `1200x900` tablet logs gave slope `1.137932` due to `1200 / 1024` scaling; the true `1024x768` slope is `1024 / 768 = 1.333333`.

At `height = 0.5`, all `viewH` values converge on `model.y = 384`:

| `viewH` | Slope (`1024 / viewH`) | `model.y` (`height=0`) | `model.y` (`height=-80`) |
|---|---|---|---|
| `576` (16:9) | `1.7778` | `384.9` | `527.1` |
| `672` (mid) | `1.5238` | `384.8` | `506.7` |
| `768` (4:3) | `1.3333` | `384.7` | `491.3` |

### MyPage portrait mode (90° CCW)

Derived from `1024x576`, `1024x672`, and `1024x768` portrait logs (`SetMvpMatrix` `tx` and screenshot proportions):

```js
aspect         = 1024 / viewH
portraitFactor = Math.min(2.0, 1.3 * aspect)
portraitScale  = (portraitFactor / 1.3) * 0.85
model.x        = 512 - (height + 35) * portraitFactor * aspect
model.y        = isDual ? (viewTop + (posIndex === 0 ? 0.75 * viewH : 0.25 * viewH)) : 384
```

### Viewport modes

| Mode | `viewW` | `viewH` | `viewTop` | `worldContainer.y` |
|---|---|---|---|---|
| `home16` | `1024` | `576` | `96` | `-96` |
| `dynamic` | `1024` | `576..768` | `(768 - viewH) / 2` | `-viewTop` |
| `full43` | `1024` | `768` | `0` | `0` |
| `portrait` | `576` | `768` | `0` | `0` |

### Scaling, home idle motion, and snapshots

- **Scale:** Derived from the Cubism canvas width (when available) and the model's `originalWidth`, then multiplied by `params.json.modelScale`.
- **Home idle motions:** Only `motion_0xx` loops smoothly; `motion_1xx`, `motion_2xx`, etc. play once and hold their final pose. Random/auto idle restarts are disabled.
- **Blink and breath:** Natural-movement body sway is disabled so only `ParamBreath` updates, and eye blinking runs after motion updates so it continues during playback.
- **Snapshots:** Rendered onto a transparent background with extra padding and centering before applying a pixel-perfect alpha crop, avoiding clipped hair/accessories.

## Home quote scenarios (`general/*.json`)

Home and archive quote sequences live in `resource/scenario/json/general/<live2dId>.json` as numbered groups (`group_1`, `group_2`, ...).

### Group-count generations

| Generation | Groups | Voice range | Characters |
|---|---|---|---|
| Early (43-group) | `group_1`–`group_43` | up to `#66` | `1000`–`1018` range, all outfits |
| Transitional (48-group) | `group_1`–`group_48` | up to `#46` + `vo_game_*` | `102400` (Juri) and a few others |
| Newer (39-group) | `group_1`–`group_39` | up to `#46` | `1029+`, `1301+`, `1801+`, newer units |

- The 39-group generation dropped the Magia voice lines (`#63`–`#66`, which were `group_39`–`group_42` in 43-group files).
- In 43-group files, `group_1` is Self Introduction 1 (`#01`) and `group_43` is Self Introduction 2 (`#02`).
- Some characters have extra groups outside the standard counts (for example, Touka `1007` has 52 groups; `3047`, `3052`, and `3058` have extra `group_40`–`group_43`).

### Voice sharing and gaps

- **Outfit voice pattern:** For multi-outfit characters, `group_1`–`group_15` (intro, enhance, awaken) and `group_34`–`group_43` (quest, magia) usually share the base `00` outfit voice (`vo_char_XXXX_00_YY`), while `group_16`–`group_33` (login and tap 1–9) use outfit-specific voices (`vo_char_XXXX_LL_YY`). Exceptions exist: some outfits use unique voices for every group (such as `100851`), and a few seasonal outfits are stripped down to home-only groups `16`–`33` (`100452`, `103951`, `110401`).
- **Voice-only groups (no `textHome` subtitle):** `group_2`–`group_4` (Story Chapter End 1–3, `#03`–`#05`), `group_15` (Unused 2, `#23`), `group_24` (Unused 3, `#32`), and `group_39`–`group_42` (Magia 1–4, `#63`–`#66`).
- **Missing voice IDs:** `#06`–`#12` and `#47`–`#62` are absent from `general/` scenarios (battle, connect, and damage lines).

### Structural quirks across files

- **Step counts:** Always differ between outfits—the base Magical Girl outfit (`00`) typically has the most steps per group, while seasonal outfits have fewer and rewrite text/motions/expressions.
- **Paired/duo units:** Use 2-character arrays with `pos: 0` (left) and `pos: 1` (right), `zOrder` layering, expanded motion sets (`101`, `201`, `301`, `401`), and occasionally bare `chara` objects instead of arrays (e.g. `130100`, `180100`).
- **Format drift:** Expression files shift from Cubism 2 `.exp.json` to `.exp3.json` in newer units (`105300`, `180100`); newer files also add `eyeClose`, `lipSynch`, and `tear`.
- **Data oddities:** `104000.json` uses lowercase `textHomeStatus: "clear"` instead of `"Clear"`; `cheek` is normally `0`/`1`, but `103900` uses `2` and `100900` uses `-1`.

## Native binary findings (`libmadomagi_native.so`)

### Story engine (`Story*`)

- **Character slots (`StoryCharaLive2DSprite::setPosNum`, `0x0176ca20`):** `[216, 512, 808]` in `1024x768` world space; `pos >= 3` falls back to `512`.
- **Character fades and slides (`StoryCharaSpriteBase`, `StoryCharaUnit::setEffect`, `0x00ccdd94`):**
  - `fadeIn(delay)`: wait `delay`, then `FadeIn(0.2s)`.
  - `fadeOut()`: `FadeOut(0.2s)`.
  - `switchPosNum()`: `FadeOut(0.2s)` -> `FadeIn(0.1s)`.
  - Slides use a `600px` (`-0x258`) preset offset: `0.5s` normal, `0.2s` fast.
- **Focus / unfocus (`StoryCharaSpriteBase::focus` `0x00ca87e8` / `unFocus` `0x00ca8838`):** Local z-order only (`5` vs. `4` when `zOrder <= 20`). Inactive characters are not RGB-dimmed.
- **Character shakes (`0x00ca8124` / `0x00ca8264`):** `0.06s` linear `MoveTo` steps (Cocos `+Y` up):
  - `shake`: `(15, -12) -> (-15, 12) -> (12, -12) -> (-12, 0) -> (0, 0)`
  - `shakeModelOffset`: X `[15, -12, -30, 12, 27, -12, -24, 12, 0]`
- **Curtains (`StoryTurnChangeUnit`):** `fadeIn`/`fadeOut`/`whiteIn`/`whiteOut` = `0.4s` in the web player (`0.5s` in native `adv_fade.png` scaled `10.24 x 7.68`); `rollIn`/`rollOut` = `0.4s` (`1312px` travel); `rollInFast`/`rollOutFast` = `0.2s`; `fadeInLogo`/`fadeOutLogo` = `0.4s` fade (`0.2s` hold on `fadeInLogo_*`/`rollInLogo_*`, `1.0s` hold on `fadeOutLogo_*`, `1.0s` split wipe + `0.8s` hold on `rollOutLogo_*`).
- **Backgrounds (`StoryBgUnit`):** Default scale `1.1`. `fade` crossfade is `0.4s` (`0x00cbde38`); `exitWitchSpace` runs `FadeOut(1.6s)` + `EaseOut(2.0)` + `FadeOut(0.4s)`. `setCameraPanEffect` (`0x00cbe610`) runs `general/camera_pan.ExportJson` (`right_bg`/`left_bg`, `sc: 0.5`, `dr: 36`). BG shakes (`StoryBgUnit::setEffect`, `0x00cbe19c`, Cocos `+Y` up):
  - `shakeSmall` (`0.06s`/step, 5 steps): `(2,-3) -> (-5,9) -> (3,-6) -> (-3,6) -> (0,0)`
  - `shakeLarge` (`0.06s`/step, 10 steps): `(15,3) -> (-21,-9) -> (17,21) -> (-18,-15) -> (15,15) -> (9,-20) -> (-20,14) -> (9,-9) -> (-3,-3) -> (0,0)`
  - `earthquake` (`0.1s`/step, 4 steps, `RepeatForever` until `"stop"`): `(-7,-2) -> (7,2) -> (-3,1) -> (5,-4)`
- **Text, narration, and colors (`StoryUnitBase`, `StoryMessageUnit`, `StoryNarrationUnit`, `StoryFreeNarrationUnit`):**
  - Typewriter and progress narration step: `0.02s` (`50 chars/sec`).
  - Line-by-line narration reveal (`onNarrationStart`): `0.9s` stagger, `0.7s` fade-in from `-30px` Y. `motionIn`/`motionOut` fade (`0x00cef98c`, `0x00cd73e4`) is `0.5s`.
  - Exact `Color3B` map (`0x008acfd8`): `textRed=#fc5283`, `textBlue=#6f59a3`, `textYellow=#ffa800`, `textMabayu=#ccff33`, `textMadoka=#fb99ca`, `textHomura=#c4c4fe`, `textSayaka=#8ee0fa`, `textMami=#ffe380`, `textKyoko=#fe8f75`, `textNagisa=#e8c4f9`, `textWhite=#ffffff`, `textBlack=#000000`, plus comma-separated `"r,g,b"` fallback (`StoryUnitBase::getTextColor`, `0x00cfe040`).
  - Typography: JP uses `fonts/mbm_20160902.ttf` (`27px` body / `38px` line-height / `16px` name); EN uses `fonts/Koruri-Semibold.ttf` (`32px` body / `48px` line-height / `810px` max line width / `25px` name).
- **Effects and items (`StoryEffectUnit`, `StoryItemUnit`):**
  - `setEffectFlash` (`0x00cd3d90`): `[FadeIn(s) -> Delay(0.05) -> FadeOut(s) -> Delay(gap)]` per cycle; normal `s=0.05, gap=0` (`150ms`/cycle), `Slow` `s=0.4, gap=0.4` (`850ms` visible 1x, `2100ms` total 2x).
  - `setEffectExplosion` (`0x00cd43c0`): `FadeIn(0.1s) -> FadeOut(1.3s)`.
  - `setFrame` / `setSepia` / `setThinking`: `FadeIn(0.1s)` (`setThinking` scale `1.1`); `setEffectStop`: `FadeOut(0.2s)`; `setAnimation` and `StoryItemUnit`: `FadeIn(0.3s)` / `FadeOut(0.3s)` linear.
  - `StoryItemUnit::setPos` (`0x00ce12fc`): anchors `0` (center), `1` (`top`), `2` (`bottom`), `3` (`skip`). `StoryItemUnit::onAction` (`0x00cde3a4`) and `StoryCharaUnit::onAction` (`0x00cc8fd4`) use linear `MoveTo`/`MoveBy`/`ScaleTo`/`FadeTo`, while `slideIn`/`slideOut` use `StoryUnitBase::applyEasing` (`0x00cfe498`) with 15 Cocos easing curves (`EaseIn/Out/InOut`, `Sine`, `Back`, `Bounce`, `Exponential`).
- **Shout box, choices, branching, and armatures:**
  - `StoryMessageUnit::messageAnimation` (`0x00cea12c`, `textBg: "shout"`): 6-step `0.05s` (`300ms`) linear `MoveTo` shake `(+30,0) -> (-40,-20) -> (+60,+10) -> (-20,-10) -> (+10,-40) -> (0,-10)` (Cocos `+Y` up) + `sePlay(3)`.
  - `StoryGroupSelectUnit` (`0x00cda6e8`, `0x00cdb14c`): entrance `FadeIn(0.15s)` + `30px` `MoveTo(0.15s)` (`27px` font, `38px` line-height, `440px` max line width); `onButton` scales selected `0.9` (`0.1s`) -> `1.4` + `FadeOut(0.3s)`, unselected `FadeOut(0.1s)`.
  - `StoryTurnBranchAdvQueue::skip` (`0x00cad91c`): reads `skipTransitionList` (`from`, `to`, `canSkip`) to block or jump on skip. `StoryDelayUnit` handles `autoTurnNoDelay` and `enableSkipAutoTurn`. `StoryLogUnit` (`0x00ce4234`) handles `nameNarration` / `nameFnarration`. `StoryCharaUnit::onDollMouthOpen` (`0x00cc51d8`) drives `ParamDollMouthOpenY`. `questPosY` is gated by `isQuestMode`.
  - `StoryArmatureUnit` (`0x00cbbbc8`, `0x00cbc388`): non-looping `armatureList` movements (`lp: false`) block turn advance until completion; `.ExpansionJson` `displayVersion` (`0`/`2` vs. `1`) scales by `viewH / 576`; frame events (`se_*`, `bgm_*`, `surround_*`) trigger audio.
  - Inline directives: `[freeze:N]` aliases `[wait:N]`, `[UserName]` substitutes the player name, and `[chara:ID:cmd1:cmd2:...]` / `[live2dName:...]` support compound commands including mid-line `lipSynch_0` -> `lipSynch_1` pause/resume.

### Live2D, web bridge, and mini-chara

- **`LAppModelCustom::Update` (`0x009d4158`):** `ParamBreath` cycle is `3.2345s`; `eyeClose` steps by `±0.1`.
- **`LAppModelCustom::MouthMotion` (`0x009d47ec`):** Multiplies `SoundManager::voiceRmsGet()` by `10.0`, clamps to `[0.15, 0.85]`, and applies a `ParamMouthForm` offset of `-0.3`.
- **`web::DisplayMiniChar` (`0x00d33558`):** `FadeIn(0.25s)`, `web_ef_unit_marker` (`player_marker_01`).

### CocosStudio armature engine (`cocostudio::*`, `cocos2d::tweenfunc::tweenTo`)

- `ExportJson` timelines run at `60` design FPS (`ProcessBase` `1/60`), scaled by `mov_data.sc`.
- `cocos2d::tweenfunc::tweenTo` (`0x012cf44c`, jump table `0x017fdb48`): `-1` Cubic Bezier, `0` Linear, `1` `Sine_EaseIn`, `2` `Sine_EaseOut`, `3` `Sine_EaseInOut`, `4..6` Quad, `7..9` Cubic, `10..12` Quart, `13..15` Quint, `16..18` Expo (`ExpoIn` subtracts `0.001` so `f(1) = 0.999`), `19..21` Circ, `22..24` Elastic, `25..27` Back (`c1 = 1.70158`, `c2 = 2.59491`), `28..30` Bounce (`7.5625`, `1 / 2.75`); `twE === -2` disables tweening.
- **Bone & tween quirks:** `Bone::updateDisplayedColor` / `updateDisplayedOpacity` cascade down child bones. `Tween::setBetween` disables tweening only across a visible/hidden transition (`(from.displayIndex < 0) !== (to.displayIndex < 0)`), not when both are `< 0` (empty parent transform bones). `Tween::arriveKeyFrame` (`0x013c7bc4`) snaps `zOrder` directly; `Tween::tweenNodeTo` (`0x013c7cb0`) never interpolates `zOrder`.
- **Y-flip skew (`TransformHelp::nodeToMatrix`):** Uses `c = +sin(kX)` rather than `-sin(kX)`, so flipping into Pixi Y-down requires negating both `kX` and `kY` (`skew.set(-kX, -kY)`).
- **Blend modes:** `bd_src: 774/772` with `bd_dst: 1` are additive (`PIXI.BLEND_MODES.ADD`). Native `bd_src: 770, bd_dst: 771` on premultiplied PNGs double-premultiplies (`a^2`), whereas Pixi 6 maps `NORMAL_NPM` to `NORMAL` on premultiplied textures.
- **Particles:** `DisplayManager::changeDisplayWithIndex` (`0x013c3ba0`) hides particles immediately on `dI < 0` and resets them (`ParticleSystem::resetSystem`, `0x013c443c`) on `dI >= 0`. `ParticleSystem::update` (`0x012b5340`) only advances `_emitCounter` while `_particleCount < maxParticles` and treats `finishParticleSize === -1` as `startSize`. Emitters parent directly to the `Armature` (not the `Bone`) and copy only position and unsigned scale magnitudes from `TransformHelp::matrixToNode` (`0x013c7224`)—bone rotation and skew are not applied to particles. `ParticleSystemQuad::updateParticleQuads` (`0x013decd0`) rotates quads by `-degToRad(p.rotation)` in Y-up (positive clockwise rotation in Pixi Y-down).

### SparkGear (`SPFX`) mini-chara VFX

SparkGear drives 5★ uncap auras, weapon glows, and stance/reaction particles on `CommonAvatar` mini-characters via `.vfxj` / `.vfxb` / `.mobile.vfxt` files.

- **Wiring (`CommonAvatar::setup` `0x008f165c`, `setAnime` `0x008f26e0`, `CommonFrameEvent::onVfx` `0x008f5788`):** Loads `<name>.ExportJson` and `<name>.vfxj` (skipped for `mini_xxxxxx`). Bones containing `boneEvent` map `boneEvent@<animeName>@<eventStr>`. Changing animations calls `stopEffectExceptLoop()` (`0x00b8dcac`), keeping infinite-life (`life === -1`) loops running. Frame events dispatch `vfx_<keyframe>` (play/show if not playing), `vfx_<keyframe>_stop` (stop/hide), and `vfx_<keyframe>_finish<N>` (`kickTrigger(N)` fade-out). Each `.vfxj` `ef_list` entry attaches as an `SPFXBone` on `parent_bone` with `localZOrder = parentBone.zOrder + 1`.
- **2D projection and timing (`SPFXManager::draw` `0x00b91d2c`, `SPFXEngine_SetTransform` `0x00ebe398`):** Updates in **30 FPS** frame units (`dt * 30.0`). Orthographic 2D projection maps `1.0` SparkGear unit = `100.0` pixels (`+X` right, `+Y` up / `-Y` in Pixi, `+Z` toward camera).
- **Binary containers:** Chunked `[u32 tag_le][u32 size][4-byte padded payload]`. `.vfxb` stores `Guid` (`SPFX`), trigger metadata (`Trig`, `TL01..32`), and an LZ4-compressed `CMPS` (`SPCP`) block containing `Unit[]`, `Tmln[]`, `SchT[]` (explicit 1-based trigger-to-timeline `TlNo` mapping, `0x00f15ef0`—not guaranteed to match sequential `Trig` bit order), and optional `Mdl[]`/`Anim[]`. `.mobile.vfxt` holds `TexC` sequential `Tex` entries (index order; `Hash` ignored) as uncompressed DDS (`RGBA` / 8-bit luminance), ETC2 (`0x9278`), or ASTC 4x4 (`0x93b0`).
- **Simulation and shaders (`UnitInstance::UpdateTransform` `0x00eeb80c`, `ApplyRenderState` `0x00eb6c64`):** Parameter curves (`PrVT`) support Constant (`0`), Easing (`1`), Hermite/Linear/Step FCurve (`2`), and Loop (`3`). Rotations are in radians with configurable `RotO`/`TrsO` orders (`M_world = M_local * M_parent`). Playable mini-charas use `ModelParticle` (`2`), `QuadParticle` (`4`), `SimpleParticle` (`11`), `MassParticle` (`12`), and `BuiltInModelParticle` (`13`). Blend modes (`DMod`): `0` Opaque, `1` Normal, `2` Additive, `3` Subtractive, `4` Multiply, `5` Screen. Fragment shaders support UV distortion (`TDs1`), multi-texture color/alpha combiners (`TCo1..3`), and palette lookups (`TPlt`).

### Quest native scenes

- **Another Story Part 1 (`anotherQuest::AnotherQuestPart1View`):** `web_0021.ExportJson.gz` over `web_0021.jpg`, 5 Soul Gem slots around `transform` (`x=-255, y=40`) with Holy Quintet IDs `[2001, 2002, 2004, 2005, 2006]` skin-swapped onto `gem_off_0N` / `gem_on_0N`. Movements run at `sc=0.5` (`stay` `4.033s` loop, `rotation_r`/`rotation_l` `0.367s` `±72°` ring rotation with counter-rotating slots).
- **Another Story Part 2 (`anotherQuest::AnotherQuestPart2View`):** `another_quest_2nd_bg.ExportJson.gz` over `bg_adv_21075.jpg` (`sc=1.0`), skin-swapping `logo_team` (`01..07`) and `sub_chap_text` (`01..11`) across `cover_page`, `open_page` (`0.35s` page turn), and `stay_page`.
- **Puella Historia (`puellaHistoria::EventPuellaHistoriaSceneLayer`):** `web_PuellaHistoria_19094_01.ExportJson` BG + `bgm21_system02`, `PuellaHistoria_soulvessel` (or `erode` variant) and 6 `PuellaHistoria_mirror_01..06` armatures (`z=0`, effect armatures `z=10`). Skin swaps (`logo_event`, `clear_event`, `gray_event`, `soulvessel_divination_signs`) use default `(0.5, 0.5)` anchors with no C++ offsets. Mirror states `0..6` select `before_event`, `open_event_*`, and `after_event_*`, with surround cues `9000_historia`–`9005_historia` and an 8-layer CSS/DOM ripple transition (`RippleAnimationView`) when entering an era.
- **Main Story Branch & SingleRaid (`EventBranchSceneLayer`, `EventSingleRaidSceneLayer`):**
  - Branch (Ch.18, 19, 29) uses `evt_branch.plist`, `evt_branch_anime.ExportJson.gz`, and per-chapter `evt_branch_anime_map{18,19,29}.ExportJson.gz`.
  - SingleRaid (`raidType`: `0` normal/Ch.17, `1` Huge, `2` `HISTORIA` / PH Last Battle, `3` Memoria) layers map tiles (`z=1`, stride `2047.5`), map FX (`z=5`), connecting lines (`z=10`), and nodes (`z = Math.trunc(rawY / 2) + 20`, with raw JSON `y` top-down). `SingleRaidView::tapQuest` uses a fixed `60px` screen-space hit radius and edge guards; zoom (`±5` steps) has no native clamp (`50..100` / `60..100` are web-side).
- **Quest episode Live2D (`web::SceneCommand::pushSceneGeneralStory`, `0x00d1f31c`):** Spawns idle-loop Live2D (`type: 1`) on `QuestBattleSelect` at `x=280` (`xOffset ≈ -232`) alongside `.charaSerif`.

### Native overlays and audio

- **`AppDelegate::applicationDidFinishLaunching` (`0x008be9c8`):** `setAnimationInterval(1/30)` -> **30 FPS** app loop.
- **`LoadingSceneLayer::update` (`0x00b6ff30`):** Steps both `loadingIcon` (`271x71`) and `loadingChar` (`128x64`) every 4 updates -> `30 / 4 = 7.5 FPS`.
- **`TapSceneLayer::onEnter` (`0x00b8a514`):** Plays the `ef_tap` Cocos armature.
- **`CriSoundImpl::criBgmStart` (`0x0090e168`):** `bgmPlayFade` uses a `1500ms` (`0x5dc`) fade-in/out.
- **`MovieSceneLayer` / `CriMovieLayer` (`0x00b77a9c`, `0x0090b718`, `0x0090c6ec`, `0x0090cb44`):**
  - `MovieSceneLayer::RegistCharaMovieList` queues `movie_<id>.usm` followed by `movie_<id>_1.usm`, `_2.usm`, … until the first missing index (2 files for most characters, 4 for 10 characters like `2002`–`2007`, 6 for `1701`).
  - `CriMovieLayer::loadMovieFile` enables looping (`m_isLoop`) iff the `.usm` header has a `@CUE` (`CUEPOINT_INFO`) chunk (`criManaPlayer_GetCuePointInfo != NULL`), and displays `package/movie/ui_touchscreen.ExportJson` (`action`, 81 frames @ 60fps = `1.35s` loop, `TouchBase` at 42px / `TouchTxt` at 45px above the bottom edge regardless of aspect ratio).
  - Between segments, `addScreenshot()`/`removeScreenshot()` holds the previous frame until the next clip enters `PLAYING`. Taps are locked out while preparing (`m_state == 1`) or transitioning (`m_isTouchSkip`); accepted taps advance to the next queued `.usm` and exit only on the final segment.

### Fate Weave / Gacha native scene (`GachaSceneLayer`, `GachaState*`)

- **State machine (`GachaStateFactory`, states `1..8`):** `1` `ParseJson` -> `2` `MovieStandby` -> `3` `WaitingForStart` -> `4` `ExpectationDirection` -> `5` `CardExpectationDirection` -> `7` `MovieDirection` (when `type == CARD && charaId != 0 && isNew`, regardless of rarity) or `6` `CardResultDirection` -> loops back to `5` while items remain -> `8` `Finalize` (`nativeCallback("GachaResult")`).
- **Armature & SparkGear (`scene/gacha_v2/Gacha.ExportJson`):**
  - `WaitingForStart`: plays `GachaIN` (`241f`: `whiteout`@90 shows `Txt_Back.png` 850px dialogue + plays `vo_game_0003_<messageId>`, `se_1301`@143/218) -> `GachaINLoop` (`81f`, `se_1301`@63) + `touchScreen` (`80f`) over Mitama Live2D (`101700`, `live2dDetail` motion/expression on tap).
  - `ExpectationDirection`: swaps `memory20` (`direction1`: `memoria0000[a].png`), `memory16` (`direction2` + `direction2AttributeId`: `memoria0004[a..f].png`), and `memory11` (`direction3`: `memoria0009[a|b].png`), attaches `Gacha_ef10.vfxj` (`concentrated`@75), plays `Gacha` (`320f`, `se_1302`@1 -> `jingle/1302_gacha_animation`).
  - `CardExpectationDirection` & `CardResultDirection` (`item.direction - 1` in `0..7`): `0` Memoria Normal (`Gacha_ef03.vfxj`, `CardMemoria`), `1` Memoria Rare (`Gacha_ef02.vfxj`, `CardMemoriaRare`), `2` Card Normal (`Gacha_ef01.vfxj`, `CardIN`), `3` Card Rare (`Gacha_ef00.vfxj`, `CardIN`), `4` Gem Normal (`Gacha_ef05.vfxj`, `CardGem`), `5` Gem Rare (`Gacha_ef04.vfxj`, `CardGemRare`), `6` Gift Normal (`Gacha_ef07.vfxj`, `CardGift`), `7` Gift Rare (`Gacha_ef06.vfxj`, `CardGiftRare`).
  - **Elemental vortex trigger override (`CardExpectation` `vfx_cardin`, `0x009c10b0`):** for `CARD` items, overrides `vfx_02` trigger by `attributeId` (`FIRE:6, WATER:7, TIMBER:8, LIGHT:9, DARK:10, VOID:13`).
  - **Audio cues:** BGM `bgm01_anime10` (stopped during `MovieDirection`, resumed on exit); `se_cardin` -> `jingle_1303` (`CARD`) / `jingle_1304` (`PIECE`); `se_cardout` -> `se_1305` (even `direction` 0/2/4/6) / `se_1306` (odd 1/3/5/7); new Magical Girl voice `vo_char_<charaId>_00_02`; `DestinyGem` (`vfx_gem,se_1307`@20).
  - **Card compositing (`GachaStateBase::createCardTexture` `0x009cb5ac`, `createItemTexture` `0x009cb738`):** `652x990` RenderTexture placed on bone `CardDammy00` (`CARD`: card bottom + frame top; `ITEM`/`GIFT`: frame bottom + item top; `PIECE`: `memoria_<id>_c.png`). On `CardOUT` complete -> `CardLoop` (hides `NEW` bone when `!isNew`); on `CardLoop` loop complete for duplicate `CARD` (`!isNew`), transitions to `DestinyGem` with `chara_<charaId>_h.png` on bone `ITEM`.
  - **Skip (`gacha_ui.json`, `GachaStateBase::onSkipBase`):** Mode 1 (`gacha_skip_b01.png`) swaps to `gacha_skip_b02.png` and prunes remaining items where `!isNew && rarity <= 1` (`RANK_1`/`RANK_2`); Mode 2 jumps directly to `Finalize`.
