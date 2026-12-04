# Magia Record Live2D home viewer — reverse‑engineering notes

This note collects the reverse‑engineering (RE) details that informed the viewer’s placement, scaling, and motion behavior. The goal is to keep the JS implementation readable while preserving the rationale.

## Coordinate spaces

### Home placement space (design space)
- Home UI placement is treated as a **1024×576** space.
- The in‑game draw matrix for 1024×576 shows a center translation at **(512, 288)**.
- Offsets from the game (example): `StoryCharaLive2DSprite setOffset: x=-132.00 y=-1.00`.

### Viewer “world” space
- The viewer keeps a **1024×768** world, with the 1024×576 home region centered vertically:
  - `HOME_TOP = (768 - 576) / 2 = 96`
  - The model is positioned in home coordinates, then converted into Pixi’s Y‑down coordinates.

### Tablet / 1024×768 logs (why it still matches)
When the device framebuffer is 1024×768, logs typically show:
- `draw Mat4: tx=512 ty=384` (center of 1024×768)
- `SetMvpMatrix: tx=-0.2578` which matches `-132/512`
- `SetMvpMatrix: sx=1.300000 sy=1.733333` where `1.733333 ≈ 1.3*(1024/768)`

This indicates the **same home placement** is being mapped through a different projection/aspect, rather than using a different per‑character placement.

## Placement (X, Y)

### X offset
- Home X placement uses a constant offset:
  - `HOME_OFFSET_X = -132`
  - `xGame = 512 + HOME_OFFSET_X`

### Y mapping from `params.json.height`
From hooked `CubismRenderer::SetMvpMatrix` logs across `1024×576`, `1024×672`, and `1024×768` (7 characters, max error `0.000048`):

- Normalized Cubism MVP Y translation:
  - `ty = ((height - 0.5) / 512) * (1024 / viewH)^2`
- Design-space Y (`0..viewH`, Y-up):
  - `yGame = (viewH / 2) + (height - 0.5) * (1024 / viewH)`
- Conversion to Pixi (Y-down) inside the `1024×768` world (`viewTop = (768 - viewH) / 2`):
  - `model.y = viewTop + (viewH - yGame) = 384 - (height - 0.5) * (1024 / viewH)`

(Note: an earlier 4:3 regression from 1200×900 tablet logs yielded slope `1.137932` due to a `1200/1024` scaling artifact; the true `1024×768` slope is `1024/768 = 1.333333`.)

At `height = 0.5`, all `viewH` values converge at `model.y = 384` (world center).

| viewH | slope (`1024/viewH`) | model.y (`height=0`) | model.y (`height=-80`) |
|-------|----------------------|----------------------|------------------------|
| 576 (16:9) | 1.7778 | 384.9 | 527.1 |
| 672 (mid) | 1.5238 | 384.8 | 506.7 |
| 768 (4:3) | 1.3333 | 384.7 | 491.3 |

### MyPage Portrait (90° CCW) mapping
From `1024×576`, `1024×672`, and `1024×768` portrait logs (`SetMvpMatrix` `tx` and screenshot proportions):

```
aspect         = 1024 / viewH
portraitFactor = min(2.0, 1.3 * aspect)
portraitScale  = (portraitFactor / 1.3) * 0.85
model.x        = 512 - (height + 35) * portraitFactor * aspect
model.y        = isDual ? (viewTop + (posIndex === 0 ? 0.75 * viewH : 0.25 * viewH)) : 384
```

### Viewport parameters summary
| Mode | viewW | viewH | viewTop | worldContainer.y |
|------|-------|-------|---------|------------------|
| home16 | 1024 | 576 | 96 | -96 |
| dynamic | 1024 | 576..768 | (768 - viewH) / 2 | -viewTop |
| full43 | 1024 | 768 | 0 | 0 |
| portrait | 576 | 768 | 0 | 0 |

`viewTop = (WORLD_H - viewH) / 2` for all landscape modes.

## Scale
- The viewer matches the game’s “screen half‑width” style scaling.
- Uses Cubism canvas width when available and the model’s `originalWidth` to derive a baseline, then multiplies by `params.json.modelScale`.

## Motion behavior policy (home idle)

The viewer tries to mimic Magia Record “home” behavior:

- **Only** `motion_0xx` loops smoothly (idle).
- `motion_1xx`, `motion_2xx`, … should **play once and hold** on the final pose.
- Random/auto idle restarts are disabled.

### Blink + breath without body sway
- Keep eye blinking and breathing.
- Disable “natural movements” sway by overriding the natural‑movement update to affect only `ParamBreath`.
- Ensure blink runs even while motions play (applied after motion updates).

## Snapshot capture
- Snapshot renders the model on a transparent background.
- A pixel‑perfect alpha crop is applied to remove empty margins.
- Extra padding + centering is applied before cropping to avoid clipping small parts (hair, beads, etc.).

---

## Native Binary Findings (`libmadomagi_native.so`)

Extracted from `magia-record-jp-apk/lib/arm64-v8a/libmadomagi_native.so` (primary engine/feature truth) and `magia-record-en-apk/lib/arm64-v8a/libmadomagi_native.so` (EN text/layout overrides).

### Story Engine (`Story*`)
- **Character Slots (`StoryCharaLive2DSprite::setPosNum`, `0x0176ca20`)**: `[216, 512, 808]` in `1024×768` world space; `pos >= 3` falls back to `512`.
- **Character Fades & Slides (`StoryCharaSpriteBase`, `StoryCharaUnit::setEffect` `0x00ccdd94`)**:
  - `fadeIn(delay)`: waits `delay`, then `FadeIn(0.2s)`.
  - `fadeOut()`: `FadeOut(0.2s)`.
  - `switchPosNum()`: `FadeOut(0.2s)` → `FadeIn(0.1s)`.
  - Slides: preset offset `600px` (`-0x258`); normal `0.5s` (`500ms`), fast `0.2s` (`200ms`).
- **Focus / Unfocus (`StoryCharaSpriteBase::focus` `0x00ca87e8` / `unFocus` `0x00ca8838`)**: Purely local z-order (`5` vs `4` when `zOrder <= 20`); does **not** dim inactive characters with RGB tint.
- **Character Shakes (`0x00ca8124` / `0x00ca8264`)**: `0.06s` (`60ms`) linear `MoveTo` steps:
  - `shake`: `(15, -12) → (-15, 12) → (12, -12) → (-12, 0) → (0, 0)` (Cocos +Y up).
  - `shakeModelOffset`: X `[15, -12, -30, 12, 27, -12, -24, 12, 0]`.
- **Curtains (`StoryTurnChangeUnit`)**: `fadeIn`/`fadeOut`/`whiteIn`/`whiteOut` = `0.5s` (`adv_fade.png` scaled `10.24 × 7.68`); `rollIn`/`rollOut` = `0.4s` (`1312px` travel); `rollInFast`/`rollOutFast` = `0.2s`; `fadeInLogo`/`fadeOutLogo` = `0.4s` fade (`1.0s` hold on `setEffectFadeOutLogo`).
- **Backgrounds (`StoryBgUnit`)**: Default scale `1.1`; `exitWitchSpace` `FadeOut(1.6s)` + `EaseOut(2.0)` + `FadeOut(0.4s)`. Shake sequences (`MoveTo`):
  - `shakeSmall` (`0.1s`/step): `(-7,-2) → (7,2) → (-3,1) → (5,-4) → (0,0)`
  - `shakeLarge` (`0.06s`/step): `(2,-3) → (-5,9) → (3,-6) → (6,0) → (0,0)`
  - `earthquake` (`0.06s`/step): `(15,3) → (-21,-9) → (17,21) → (-18,-15) → (9,-20) → (14,0) → (-3,0) → (0,0)`
- **Text, Narration & Colors (`StoryUnitBase`, `StoryMessageUnit`, `StoryNarrationUnit`, `StoryFreeNarrationUnit`)**:
  - Typewriter & progress narration step: `0.02s` (`50 chars/sec`).
  - Line-by-line narration reveal (`onNarrationStart`): `0.9s` line stagger, `0.7s` fade-in from `-30px` Y.
  - Exact `Color3B` map (`0x008acfd8`): `textRed=#fc5283`, `textBlue=#6f59a3`, `textYellow=#ffa800`, `textMabayu=#ccff33`, `textMadoka=#fb99ca`, `textHomura=#c4c4fe`, `textSayaka=#8ee0fa`, `textMami=#ffe380`, `textKyoko=#fe8f75`, `textNagisa=#e8c4f9`, `textWhite=#ffffff`, `textBlack=#000000`, plus comma-separated `"r,g,b"` fallback (`StoryUnitBase::getTextColor` `0x00cfe040`).
  - Typography: JP uses `fonts/mbm_20160902.ttf` (`27px` body / `38px` lh / `16px` name); EN uses `fonts/Koruri-Semibold.ttf` (`32px` body / `48px` lh / `810px` maxLineWidth / `25px` name).
- **Effects & Items (`StoryEffectUnit`, `StoryItemUnit`)**:
  - `setEffectFlash` (`0x00cd3d90`): `FadeIn(s) → Delay(0.05) → Delay(hold) → FadeOut(s)`; normal `s=0.05, hold=0` (`150ms`), `Slow` `s=0.4, hold=0.4` (`1250ms`), repeated 1× or 2×.
  - `setEffectExplosion` (`0x00cd43c0`): `FadeIn(0.1s) → FadeOut(1.3s)`.
  - `setFrame` / `setSepia` / `setThinking`: `FadeIn(0.1s)` (`setThinking` scale `1.1`); `setEffectStop`: `FadeOut(0.2s)`; `setAnimation` & `StoryItemUnit`: `FadeIn(0.3s)` / `FadeOut(0.3s)` (linear).
  - `StoryItemUnit::setPos` (`0x00ce12fc`): anchors `0` (center), `1` (`top`), `2` (`bottom`), `3` (`skip`). `StoryItemUnit::onAction` (`0x00cde3a4`) and `StoryCharaUnit::onAction` (`0x00cc8fd4`) use linear `MoveTo`/`MoveBy`/`ScaleTo`/`FadeTo`, whereas `slideIn`/`slideOut` use `StoryUnitBase::applyEasing` (`0x00cfe498`) with 15 Cocos curves (`EaseIn/Out/InOut`, `Sine`, `Back`, `Bounce`, `Exponential`).
- **Shout Box, Choices, Branching & Delays**:
  - `StoryMessageUnit::messageAnimation` (`0x00cea12c`, `textBg: "shout"`): 6-step `0.05s` (`300ms` total) linear `MoveTo` box shake `(+30,0) → (-40,-20) → (+60,+10) → (-20,-10) → (+10,-40) → (0,-10)` (Cocos `+Y` up) + `sePlay(3)`.
  - `StoryNarrationUnit` / `StoryFreeNarrationUnit` (`0x00cef98c`, `0x00cd73e4`): `motionIn`/`motionOut` fade in/out is `0.5s` (`500ms`).
  - `StoryGroupSelectUnit` (`0x00cda6e8`, `0x00cdb14c`): Entrance `FadeIn(0.15s)` + `30px` `MoveTo(0.15s)` (`27px` font, `38px` lh, `440px` maxLineWidth); `onButton` scales selected `0.9` (`0.1s`) → `1.4` + `FadeOut(0.3s)`, unselected `FadeOut(0.1s)`.
  - `StoryTurnBranchAdvQueue::skip` (`0x00cad91c`): Reads `skipTransitionList` (`from`, `to`, `canSkip`) to block or jump on SKIP. `StoryDelayUnit` handles `autoTurnNoDelay` and `enableSkipAutoTurn`. `StoryLogUnit` (`0x00ce4234`) handles `nameNarration` / `nameFnarration`. `StoryCharaUnit::onDollMouthOpen` (`0x00cc51d8`) drives `ParamDollMouthOpenY`. `questPosY` is gated by `isQuestMode`.
  - `StoryArmatureUnit` (`0x00cbbbc8`, `0x00cbc388`): Non-looping `armatureList` movements (`lp: false`) block turn advance until completion; `.ExpansionJson` `displayVersion` (`0`/`2` vs `1`) scales by `viewH / 576`; frame events (`se_*`, `bgm_*`, `surround_*`) dispatch audio. `StoryBgUnit::setCameraPanEffect` (`0x00cbe610`) runs `general/camera_pan.ExportJson` (`right_bg`/`left_bg`, `sc: 0.5`, `dr: 36`). `fadeOutLogo_*` holds `1.0s` and `rollOutLogo_*` holds `0.8s` (`0.4s` logo fade) before curtain reveal. Inline `[freeze:N]` is `[wait:N]`, `[UserName]` is player name, and `[chara:ID:cmd1:cmd2:...]` / `[live2dName:...]` support compound commands and mid-line `lipSynch_0`→`lipSynch_1` pause/resume.

### Live2D & Web Bridge / Mini-Chara
- **`LAppModelCustom::Update` (`0x009d4158`)**: Confirms `ParamBreath` cycle `3.2345s` and `eyeClose` `±0.1` step.
- **`LAppModelCustom::MouthMotion` (`0x009d47ec`)**: Scales `SoundManager::voiceRmsGet()` by `10.0`, clamps `[0.15, 0.85]`, and applies `ParamMouthForm` offset `-0.3`.
- **`web::DisplayMiniChar` (`0x00d33558`)**: `FadeIn(0.25s)`, `web_ef_unit_marker` (`player_marker_01`).

### CocosStudio Armature Engine (`cocostudio::*`, `cocos2d::tweenfunc::tweenTo`)
- `ExportJson` timelines run at `60` design FPS (`ProcessBase` `1/60`), scaled by `mov_data.sc`.
- `cocos2d::tweenfunc::tweenTo` (`0x012cf44c`, jump table `0x017fdb48`): `-1` Cubic Bezier, `0` Linear, `1` `Sine_EaseIn`, `2` `Sine_EaseOut`, `3` `Sine_EaseInOut`, `4..6` Quad, `7..9` Cubic, `10..12` Quart, `13..15` Quint, `16..18` Expo (`ExpoIn` subtracts `0.001` so `f(1) = 0.999`), `19..21` Circ, `22..24` Elastic, `25..27` Back (`c1=1.70158`), `28..30` Bounce (`7.5625`, `1/2.75`); `twE === -2` disables tweening.

### Native Overlays & Audio
- **`AppDelegate::applicationDidFinishLaunching` (`0x008be9c8`)**: `setAnimationInterval(1/30)` = **30 FPS** app loop.
- **`LoadingSceneLayer::update` (`0x00b6ff30`)**: Steps both `loadingIcon` (`271×71`) and `loadingChar` (`128×64`) every **4** updates → `30 / 4 = 7.5 FPS`.
- **`TapSceneLayer::onEnter` (`0x00b8a514`)**: Plays `ef_tap` Cocos armature.
- **`CriSoundImpl::criBgmStart` (`0x0090e168`)**: `bgmPlayFade` uses `1500ms` (`0x5dc`) fade-in/out.
