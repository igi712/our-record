# Story Viewer Step 5 & Step 6 Verification & Tuning Checklist

Comprehensive itemized checklist of every unique visual, overlay, effect, narration, armature, HUD, and branching variant across Steps 5 and 6 so each can be tested and tuned one by one against the original Magia Record client using actual in-game `#/StoryCollection` archive paths.

---

## 1. Step 5 — `item` Overlays ([story-items.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-items.js), [story-player.css](file:///D:/Data/Magia-Record-stuff/our-record/magica/css/story-player.css))

- [x] **Prologue silhouette panels (`visible: "appear"` / `"hide"`):** Test **Main Story (Arc 1) → Prologue (Part 1/7)** (`000001-1`, Turns 0–5: `adv_prologue_01.png`–`adv_prologue_05.jpg` over `bg: "black"`). Check positioning (`posX: 0, posY: 0`), fade-in/fade-out timing (`300ms`), and layering relative to `narration`.
- [x] **Full-screen diary / Memoria items (`iPhoneXScale: 1`):** Test **Arc 2 Ch.1 Ep.1: 約束の少女たち (Foreword and Footfalls) — Part 1/15** (`102201-1`, `51030_homura_dairy.jpg`) and **Arc 2 Ch.2 Ep.1: 思惑モーモーファーム (Smiles and Fireworks) — Part 11/20** (`102301-11`, `memoria_1385.jpg`). Verify cover scaling across both 16:9 and 4:3/dynamic aspect ratios without letterbox gaps or cropping important framing.
- [x] **`setVisible` (`1` / `0`) & `opacity` (`0..255`):**
  - **Arc 1 Ch.7 Ep.15: What Happened in Paradise — Part 1/5** (`101715-1`): right after Iroha's *"Just one..."* (Turn 14→16), `black.png` blinks behind Iroha & Yachiyo before Iroha's *"Huh?"*.
  - **Arc 1 Ch.9 Ep.36: Mifuyu: Part 7 — Part 1/1** (`101907-13`): Uwasa Queen Bear appears right at the start on `｜!!0｡*ｰ(●(工)●)ｰ*｡0!!｜` (Turn 3, `appear`), and later with `setVisible: 1` + `zOrder: "bgFront"` right after *"Madoka!"* (Turn 68) and again at Turn 79. Verify instant show/hide vs smooth `visible: "appear"`/`"hide"`.
- [ ] **`zOrder` layer stack:** Verify exact depth order relative to BG, Live2D characters, dialogue box, and curtains:
  - [x] `bgFront` (**Arc 1 Ch.9 Ep.36: Mifuyu: Part 7 — Part 1/1**, `101907-13`, right after *"Madoka!"* at Turn 68)
  - [x] `charaBack` (**Arc 1 Ch.9 Ep.36**, `101907-13`, Mami's ribbons right after *"Haaaaaah!"* at Turn 70 & *"I'll untie the ribbons..."* at Turn 75)
  - [x] `charaFront` / default omitted `zOrder` (**Main Story (Arc 1) → Prologue — Part 1/7**, `000001-1`; **Magical Girl Stories → Mabayu Aki — Part 1/3**, `320091-1` Turn 8)
  - [ ] `messageBack` (including official typo `messageBacl`)
  - [x] `messageFront` (**Arc 1 Ch.7 Ep.16: The Meaning of Paradise — Part 8/8**, `101716-8` Turn 6–8 `adv_roll_fade.png` wipe near the start; **Magical Girl Stories → Mabayu Aki → A Repeating Everyday Life — Part 1/3**, `320091-1` Turn 10 calendar) — renders above `.storyStage` dialogue box
  - [ ] `top`
- [x] **`anchor: "skip"` HUD-anchored items:** Test **Magical Girl Stories → Mabayu Aki → A Repeating Everyday Life — Part 1/3** (`320091-1`, Turn 10 & Turn 52: `calender_day02.png` under top-right `SKIP` button). Verify exact offset at both 16:9 and 4:3.
- [x] **`rotation` & `scale`:** Test **Magical Girl Stories → Iroha-chan → Iroha-chan Falls to the Dark Side — Part 2/2** (`312012-2`, right at the start from Turn 0; rotating manga panel right after *"Now that I've invaded the original world, victory is mine!"* before *"Behold, as I transcend Live2D's one weakness..."*). Check clockwise vs counter-clockwise sign in PIXI vs Cocos.
- [x] **Inline `base64` items:** Test **Events → Kamihama Rarity Star** (`505601-1`, manga panels right after the opening narration *"近くて遠い / 別の神浜で起こった事件のお話です"*).
- [ ] **`action` tweens:**
  - [x] `moveTo` (**Arc 1 Ch.7 Ep.16: The Meaning of Paradise — Part 8/8**, `101716-8` Turn 6–8 near the start; **Arc 1 Ch.8 Ep.46: Yachiyo: Part 13 — Part 3/3**, `101802-21` Turn 18–20 — vertical wipe `adv_roll_fade.png`)
  - [ ] `scaleTo`
  - [x] `fadeTo` (**Arc 1 Ch.9 Ep.38: Mifuyu: Part 9 — Part 3/3**, `101907-17`, right after *"I wanted to go home, to Mikazuki Villa..."* — cracking portrait crossfade)
  - [x] `sequence` (**Arc 1 Ch.7 Ep.15: What Happened in Paradise — Part 1/5**, `101715-1`, right after Iroha's *"Just one..."* — blinking black background behind Iroha & Yachiyo)
  - [x] `spawn` (**Arc 1 Ch.9 Ep.41: Team Mikazuki: Part 7 — Part 2/2**, `101908-16`, right after *"Hey, guys... Look at that."* — 7s pan across Embryo Eve longshot)
- [x] **`visible: "out"` / `"stop"` cleanup & `turnChangeIn` clearing:** Confirm `turnChangeIn` clears previous scene's `item` overlays before spawning any new `item[]` on that same turn (**Arc 1 Ch.9 Ep.36**, `101907-13` Turn 65→68→75; **Arc 2 Ch.1 Ep.1**, `102201-1` Turn 5→6→13).

---

## 2. Step 5 — `turnEffect` Overlays & Armatures ([story-effects.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-effects.js), [story-player.css](file:///D:/Data/Magia-Record-stuff/our-record/magica/css/story-player.css))

- [ ] **`thinking` (and typo `thinkin` in Events → Halloween Castle of Prayer and Mourning, `511503-2`):** Test **Main Story (Arc 1) → Prologue (Part 1/7)** (`000001-1`, Turn 9: `bg_adv_think.png`). Verify radial/border vignette look, brightness/opacity, and clearing on `turnEffect: "stop"`.
- [x] **`blackFrame` (and `blackEffect` in Events → Let's See What You're Maid Of, `502802-10`):** Test **Arc 1 Ch.2 Ep.1: Two Best Friends — Part 7/7** (`101201-7`, Turn 40: `blackFrame.png`, *"Listen..."*).
- [ ] **`sepiaFrame`:** Test **Arc 1 Ch.2 Ep.1: Two Best Friends — Part 2/7** (`101201-2`, Turn 32: `sepiaFrame.png` + `.effect-sepia` tint intensity/color tone).
- [ ] **`promist` (and `Promist` in Magical Girl Stories → Ultimate Madoka → Upending Mortality — Part 4/4, `321012-4`):** Test **Main Story (Arc 1) → Prologue (Part 6/7)** (`000003-4`, Turn 7) — check white mist density/gradient against game footage.
- [ ] **`blackPromist`:** Test **Arc 1 Ch.1 Ep.3: The Girl in My Dream — Part 9/10** (`101103-9`, Turn 45) — check dark mist density/gradient against game footage.
- [ ] **`ef_adv_02`:** Test **Arc 1 Ch.6 Ep.1: Invitation to a Lecture — Part 7/9** (`101601-7`, Turn 55, Cocos looping ripple/grain effect). Verify texture scroll, alpha, scale, and positioning.
- [ ] **`ef_adv_06`:** Test **Arc 1 Ch.1 Ep.1: The Small Kyubey — Part 1/7** (`101101-1`, Turn 35, floating memory orbs). Verify particle/sprite motion and visibility above BG/chara.
- [ ] **`ef_adv_10`:** Test **Arc 1 Ch.1 Ep.2: Kamihama Magical Girls — Part 4/8** (`101102-4`, Turn 12, Cocos overlay armature).
- [ ] **`turnEffect: "stop"` & `shakeSmall` edge value (Scene 0 JSON only: `912121-010`):** Confirm clean fade-out and armature teardown on `stop`.

---

## 3. Step 5 — `bgEffect`, `flashEffect`, `bgChangeEffect` & Curtain Variants ([story-effects.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-effects.js), [story-player.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-player.js))

- [ ] **`bgEffect` screen shakes:**
  - [ ] `shakeSmall` (including typos `smallshake`, `shakesmal`) — amplitude, frequency, duration (**Main Story (Arc 1) → Prologue (Part 1/7)**, `000001-1` Turn 8 `[bgEffect:shakeSmall]`)
  - [ ] `shakeLarge` (including typo `shakelarg`) — amplitude, frequency, duration
  - [ ] `stop` / `thinking` edge values
- [ ] **`flashEffect` pulses (both turn-level and inline):**
  - [ ] `flashWhite1` (`flashWhite`, `flashwhite1`)
  - [ ] `flashWhite2`
  - [ ] `flashWhiteSlow1` (`flashWhiteSlow`) — **Main Story (Arc 1) → Prologue (Part 1/7)** (`000001-1`, Turn 8)
  - [ ] `flashWhiteSlow2`
  - [ ] `flashRed1` (`flashRed`)
  - [ ] `flashRed2` (`flashaRed2`)
  - [ ] `explosion` (combined flash + `shakeLarge`)
  - [ ] `stop`
- [ ] **`bgChangeEffect` transitions:**
  - [ ] `enterWitchSpace` (**Arc 1 Ch.1 Ep.1: The Small Kyubey — Part 5/7**, `101101-5` Turn 11; **Arc 1 Ch.1 Ep.3: The Girl in My Dream — Part 5/10**, `101103-5` Turn 7 — `ef_adv_03` swirl timing & BG swap point)
  - [ ] `exitWitchSpace` (**Arc 1 Ch.1 Ep.1: The Small Kyubey — Part 4/7**, `101101-4` Turn 1; **Arc 1 Ch.1 Ep.3: The Girl in My Dream — Part 7/10**, `101103-7` Turn 1)
  - [ ] `cameraPan` (**Arc 2 Prologue Ep.1: Two Paths — Part 6/8**, `102101-6` Turn 21; **Arc 2 Ch.1 Ep.1: 約束の少女たち — Part 9/15**, `102201-9` Turn 53 — slide direction, distance, easing, no pillarbox edge exposure)
- [ ] **`turnChangeIn` / `turnChangeOut` curtain variants:**
  - [ ] `rollIn` / `rollOut` / `rollInFast` / `rollOutFast` (wipe direction left-to-right vs right-to-left, easing, cleanup)
  - [ ] Faction logo curtains (**Arc 2 Ch.2 Ep.1: 思惑モーモーファーム — Part 1/20 & Part 11/20**, `102301-1`, `102301-11`): `fadeInLogo_*` / `fadeOutLogo_*` and `rollInLogo_*` / `rollOutLogo_*` for `Tokime`/`tokime`, `Union`, `PB`, `Neomagi`, `Folklore`/`folklore` (check logo size, hold timing, and preloaded cache)
  - [ ] `fadeInFilm` / `fadeOutFilm` (**Scene 0 — not yet listed in Story Archive UI; JSON only**: `901332-020`, `902401-005` — `film_cut.ExportJson.gz` overlay timing)

---

## 4. Step 5 — Character VFX, `armatureList` & Inline Directives ([story-effects.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-effects.js), [story-chara.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-chara.js), [story-text.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-text.js))

- [ ] **Emotion popups (`chara[].effect` & inline `[chara:id:effect_*]`):**
  - [ ] `emotion_surprise_0` (**Main Story (Arc 1) → Prologue (Part 6/7)**, `000003-4`; **Arc 1 Ch.1 Ep.1: The Small Kyubey — Part 4/7**, `101101-4`)
  - [ ] `emotion_joy_0` (**Arc 1 Ch.1 Ep.2: Kamihama Magical Girls — Part 3/8**, `101102-3`)
  - [ ] `emotion_sad_0` (**Arc 1 Ch.1 Ep.2: Kamihama Magical Girls — Part 3/8**, `101102-3`, including typo `effect_emotion_sad_0`)
  - [ ] `emotion_angry_0` & `emotion_angry_1`
  - [ ] Check anchor/offset above different-height Live2D characters (currently anchored at `(pos.x, 384)` — verify if vertical offset should scale with character height / `posY`).
- [ ] **Action & battle VFX (`chara[].effect` & inline):**
  - [ ] `ef_adv_01` (**Main Story (Arc 1) → Prologue (Part 2/7)**, `000002-1` — diagonal speedlines/flash)
  - [ ] `ef_adv_05` (hit/impact spark)
  - [ ] `ef_adv_07` & `ef_adv_08` (looping front overlays — check position & stop condition)
  - [ ] `ef_adv_09`
  - [ ] `7000_attack01`, `7001_attack02`, `7002_damage01`, `7003_damage02`
  - [ ] `7006_ribbon` (**Scene 0 — not yet listed in Story Archive UI; JSON only**: `902106-010` — composite `7006_ribbon_back` + `7006_ribbon_front`)
- [ ] **Persistent back auras:**
  - [ ] `kimochiaura` / `7004_kimochiaura01` / `7005_kimochiaura02` (**Arc 2 Ch.5 Ep.3: Screams from Prison — Part 16/18**, `102603-16`)
  - [ ] `shizuku_darkaura` (**Events → Magia Clash!**, `506301-0`)
  - [ ] Verify aura tracks actor `posX` / slot shifts and clears on `stop` / actor exit / `turnChangeIn`.
- [ ] **`armatureList` & `deleteArmatureList`:**
  - [ ] Single animation `["action"]` (**Arc 1 Ch.5 Ep.4: Suspicious Messages — Part 10/10**, `101504-10` `1500_ai_memory`; **Arc 1 Ch.5 Ep.6: Alina's Work of Art — Part 1/13**, `101506-1` `5000_alina_gate`; **Arc 1 Ch.6 Ep.3: The Magius' Lecture — Part 5/10**, `101603-5` `3001_fog`; **Scene 0 JSON only**: `901332-020` `3507_film_frame`)
  - [ ] Multi-step animation `["in", "stay"]` (**Magical Girl Stories → Uwasa Mikoto → Happiness Spills Out of My Hands — Part 1/4**, `311442-1` `4000_darkmist`)
  - [ ] `deleteArmatureList` cleanup & `zOrder` layering
- [ ] **Inline text directives (`[...]` in dialogue/narration):**
  - [ ] `[flashEffect:...]` & `[bgEffect:...]` (including typo `[bhEffect:...]`) & `[turnEffect:...]`
  - [ ] `[wait:N]` (**Main Story (Arc 1) → Prologue (Part 7/7)**, `000003-5`; **Arc 1 Ch.3 Ep.2: The Shrine's Rumor — Part 5/6**, `101302-5` — pause mid-sentence before following `[chara:...]` tag, skip cleanly on tap)
  - [ ] `[fontSize:N]` (**Magical Girl Stories → Mabayu Aki → A Repeating Everyday Life — Part 1/3**, `320091-1` `[fontSize:20]...`)
  - [ ] `[chara:<id>:...]` subcommands: `effect_*`, `face_*`, `motion_*`, `cheek_*`, `eyeClose_*`, `mouthOpen_*`, `tear_*`, `lipSynch_0` / `lipSynch_1`, `pos_*`, `voiceFull_*`
  - [ ] Stripping unknown/typo tags without leaking brackets (`[name:...]`, `[live2dName:...]`, `[eyeClose:...]`, `[curse:...]`, `[chara101101:...]`, `[sprite_0:...]`)

---

## 5. Step 5 — Narration Variants & Scene 0 UI ([story-player.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-player.js), [story-player.css](file:///D:/Data/Magia-Record-stuff/our-record/magica/css/story-player.css), [story-text.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-text.js))

- [ ] **`progressNarration` (Arc 2 Ch.1 Ep.1: 約束の少女たち (Foreword and Footfalls) — Part 1/15, `102201-1`):**
  - [ ] `narrationHAlignment: "left"`, `narrationPosX` (`0`..`700`, especially `150` / `180`), `narrationLineMargin`, `narrationCoverOpacity: 0`, `[textBlack:...]`, typewriter speed (`38 cps`) vs voice timing.
  - [ ] Verify whether vertical centering vs top anchoring inside Kagome's diary lines matches game footage, and whether multi-turn accumulation vs per-turn replacement is right.
- [ ] **`Fnarration` & `progressFnarration` (Magical Girl Stories → Mabayu Aki → A Repeating Everyday Life — Part 1/3, `320091-1`):**
  - [ ] `FnarrationCoverColor`, `FnarrationCoverOpacity`, `FnarrationCoverBg` (`black.png`)
  - [ ] `FnarrationAnchor` (`center` vs `top`), `FnarrationX`, `FnarrationY`, `FnarrationWidth`, `FnarrationHeight`
  - [ ] `FnarrationFontSize`, `FnarrationLineSpace`, `FnarrationLineMargin`, `FnarrationTextColor` (`textMabayu`, `textMadoka`, `textHomura`, `textMami`, `textSayaka`, `textKyoko`), `FnarrationTextColorRGB`, `FnarrationOutlineColor`, `FnarrationOutlineWeight`
  - [ ] Check whether `progressFnarration` accumulates lines in one box across consecutive turns or replaces per turn in the original client.
- [ ] **Scene 0 bottom subtitles (`textAvLeft` / `textAvRight` / `textAvCenter`, Magical Girl Stories → Mabayu Aki → A Repeating Everyday Life — Part 1/3, `320091-1`):**
  - [ ] Exact vertical positioning, font sizes, `textAvColor` / `textAvColorRGB`, speaker name placement, `textAvClear: 1`, and lip-sync.

---

## 6. Step 5 — Chapter Cards & Movies ([story-effects.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-effects.js), [usm-player.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/engine/usm-player.js), [story-player.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-player.js))

- [x] **Chapter title cards (`chapterIn` / `chapterOut`):** Initial check good (`ef_adv_chapter` + `story_chapter_<sectionId>.png` / `story_title_<sectionId>.png`); re-verify edge cases like tapping during `in` to jump to `stay`, `SKIP` mid-card, and Arc 2 cards (**Arc 2 Ch.1 Ep.1: 約束の少女たち — Part 1/15**, `102201-1` through **Arc 2 Ch.12 Ep.1: 鏡に映る滅びの景色 — Part 1/18**, `103301-1`).
- [x] **`.usm` movies (`turn.movie`):** Initial check good (`other/*.usm` & `char/movie_*.usm` in **Main Story (Arc 1) → Prologue — Part 1/7**, `000001-1`; **Arc 1 Ch.1 Ep.1: The Small Kyubey — Part 1/7**, `101101-1`; **Arc 1 Ch.1 Ep.3: The Girl in My Dream — Part 10/10**, `101103-10`); re-verify audio ducking/stop before playback, clicking/pressing `Escape` to skip movie back to story, and `SKIP` button behavior around movie turns.

---

## 7. Step 6 — HUD (`LOG`, `AUTO`, `PAUSE`), Backlog Modal & Branching ([story-player.js](file:///D:/Data/Magia-Record-stuff/our-record/magica/js/story/story-player.js), [story-player.css](file:///D:/Data/Magia-Record-stuff/our-record/magica/css/story-player.css))

- [ ] **Left HUD buttons (`story_ui.json`):** Verify `LOG`, `AUTO` (inactive vs `.active` sprite), and `PAUSE` icon positions (`left: 40px, top: 2.5% / 15.5% / 28.5%`) and click hitboxes across 16:9 and 4:3.
- [ ] **Backlog (`LOG`) modal (`story_log_ui.json`):**
  - [ ] Verify card sprites (`adv_log_l.png` — optionally differentiate `adv_log_ce.png` / `adv_log_etc.png` if needed to match left/right/center entries), `storyLogSpeaker` alignment, narration banners, choice entries, drag-scrolling 1:1 with pointer scale, and close button (`story_ui_close_b.png`).
  - [ ] Verify `LOG` pauses `AUTO` cleanly and `Escape` closes `LOG` without exiting the story.
- [ ] **`AUTO` mode:**
  - [ ] Verify voiced turns wait for full voice playback (`turnVoiceStatus.allEndedPromise`) + reading pause, and unvoiced turns scale sensibly with text length.
  - [ ] Verify manual tap cancels the pending auto timer cleanly and `AUTO` stops at `select` choices.
- [ ] **`PAUSE` modal:** Verify `PAUSE` pauses `AUTO`, **Resume** returns cleanly, **Exit Story** cleans up PIXI/DOM/audio and returns to Story Archive, and `Escape` closes the modal first.
- [ ] **Branching (`select` & `changeGroup`):**
  - [ ] Test **Arc 1 Ch.1 Ep.3: The Girl in My Dream — Part 10/10** (`101103-10`: single choice → `group_2`), **Arc 1 Ch.2 Ep.1: Two Best Friends — Part 1/7** (`101201-1`: 2 choices → `group_2` / `group_3`), and **Arc 1 Ch.2 Ep.1: Two Best Friends — Part 2/7** (`101201-2`: `group_2`/`group_3` converging via `changeGroup: "group_4"`).
  - [ ] Verify choice button visual state (`.selected`), font sizing on 2-line `@` choices, and selected choice appearing in `LOG`.
