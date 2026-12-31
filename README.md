# our-record

Unofficial web viewer and partial UI port of *Magia Record*, written in plain HTML, CSS, and JS with no build step.

> ![Ai-chan](assets/ai-chan.webp)
>
> AI disclosure:
>
> I asked Ai-chan to build much of the code here (and to make no mistakes)

Live site: [igi712.github.io/our-record](https://igi712.github.io/our-record/)

## Pages

- [**Homescreen**](https://igi712.github.io/our-record/magica/index.html#/MyPage): Switch your favorite unit, outfit, and animated background, open Camera mode (with optional webcam backgrounds), or adjust settings (player name, shopkeeper, audio volumes, local story overrides, and saved progress).
- [**Quests**](https://igi712.github.io/our-record/magica/index.html#/MainQuest): Browse quest maps and play episodes from [Main Story](https://igi712.github.io/our-record/magica/index.html#/MainQuest) (Arc 1, Arc 2, and Puella Historia), [Another Story](https://igi712.github.io/our-record/magica/index.html#/SubQuest), [Magical Girl Story](https://igi712.github.io/our-record/magica/index.html#/CharaQuest), [Labyrinth Quests](https://igi712.github.io/our-record/magica/index.html#/EventQuest), and [scene0](https://igi712.github.io/our-record/magica/index.html#/Scene0Top), with a Story Guide reading-order popup.
- [**Fate Weave**](https://igi712.github.io/our-record/magica/index.html#/GachaTop): Gacha simulator with banners, pull history, selectable Magical Girls, and native-style pull animations.
- [**Shop**](https://igi712.github.io/our-record/magica/index.html#/ShopTop) & [**Items**](https://igi712.github.io/our-record/magica/index.html#/ItemListTop): Browse shops, inventory, Destiny Gem exchange, and Magical Girl Stickers.
- [**Archive**](https://igi712.github.io/our-record/magica/index.html#/CollectionTop): Open [Quotes](https://igi712.github.io/our-record/magica/index.html#/CharaCollection) for playable units, outfits, motions, character details, and translated voice lines, [Story Viewer](https://igi712.github.io/our-record/magica/index.html#/StoryCollection) for ADV scripts (with Live2D, backgrounds, audio, choices, backlog, and [MagiRepo](https://igi712.github.io/our-record/magica/index.html#/MagiRepo)), OP/ED movies, and [Memoria](https://igi712.github.io/our-record/magica/index.html#/MemoriaCollection), [Doppel](https://igi712.github.io/our-record/magica/index.html#/DoppelCollection), and [Witch/Rumor](https://igi712.github.io/our-record/magica/index.html#/EnemyCollection) collections.
- [**Sound Mode**](https://igi712.github.io/our-record/sound.html): Play the game's BGM tracks.
- [**Live2D Viewer**](https://igi712.github.io/our-record/viewer.html): Standalone model viewer with expression, motion, and face parameter controls, mic lipsync, backgrounds, and PNG snapshots.

## URL shortcuts

Append `?id=1001` to `#/MyPage` or `#/CharaCollectionDetail` (for example, `magica/index.html#/MyPage?id=1001`) to jump to a specific character. For stories, `#/StoryPlayer/101101-1` opens an episode, and you can add `?turn=N` to start at a specific turn.

You can look up character IDs on a character's [Magia Record Wiki](https://magireco.fandom.com/wiki/Magia_Record_English_Wiki) page, in [Magical Girl by ID](https://magireco.fandom.com/wiki/Category:Magical_Girl_by_ID), or on the [Puella Magi Wiki](https://wiki.puella-magi.net/Category:Magia_Record_Units_by_ID).

- `1XXX`: Main story characters original to Magia Record.
- `2XXX`: Characters from the original anime (including Nagisa).
- `3XXX`: Side story characters original to Magia Record.
- `4XXX`: Crossover characters from other Madoka branches and collaborations.

## Story Viewer controls

- **Advance:** Left-click / tap, `Space`, `Enter`, `ArrowDown`, or `ArrowRight`.
- **Backlog (`LOG`):** `LOG` button, `L`, `ArrowUp`, `PageUp`, or mouse wheel up.
  - Click / tap a voiced entry to replay its voice line (glows pink while playing).
  - Right-click, `Shift+Click`, or two-finger tap (touch) an entry to jump back to that line.
- **Replay current voice:** `R` or `V`.
- **Step back one line:** `Backspace` or `ArrowLeft`.
- **Fast-forward:** Hold `Ctrl`, `F`, or long-press on touch (~500ms); stops on choices, name input, or release.
- **Hide UI:** `H`, right-click, or two-finger tap on touch (click/tap, `H`, `Esc`, `Space`, or `Enter` restores without advancing).
- **Auto / Skip / Pause:** `A` (auto), `S` (skip), `P` (pause), `Esc` (close modal or exit). `Auto Speed` and `Instant Text` can be configured in `#/ConfigTop` → Game Settings.
- **Copy scene permalink:** `C` (copies `#/StoryPlayer/<id>?turn=N`).
- **EN / JP toggle:** `J` (only when a JP scenario JSON is available).

## Running locally

The app uses ES modules and `fetch`, so opening the HTML files via `file://` will not work. From the repo root, start a local HTTP server:

```sh
python -m http.server 8000
```

Then open `http://localhost:8000/`.

## Notes

- Heavy assets (Live2D models, BGM, voices, stills, scenarios) live in `assets/ma-re-data/` locally and are not committed to this repo. When they are missing locally, the app fetches English scripts and sprites from [Puella-Care/en-download](https://github.com/Puella-Care/en-download) and Live2D, audio, and untranslated JP assets from [igi712/ma-re-data](https://github.com/igi712/ma-re-data).
- The browser decodes `.hca` audio and `.usm` movies using Web Audio, WebCodecs, and a built-in MPEG-1 decoder (for Sofdec.Prime clips), so you don't need to decrypt or convert files manually.
- Game screens scale dynamically between `16:9` and `4:3` (`1024x576` to `1024x768`) and support mouse, touch, keyboard (`Arrow` keys, `Enter`/`Space`, `Esc`), and gamepads.
- In `viewer.html`, press `S` to stop the active motion and `C` to save a PNG snapshot.
- Mic lipsync (`viewer.html`) and webcam backgrounds (Camera mode) require `https` or `localhost`.

## Credits

Built with [Pixi.js](https://pixijs.com/), [pixi-live2d-display](https://github.com/guansss/pixi-live2d-display) (Live2D Cubism 2 and 4), [hca.js](https://github.com/y2361547758/hca.js), and USM unmasking from [usm.js](https://github.com/y2361547758/usm.js). English fan translations and translator credits come from [Magia Union Translations / Puella Care](https://github.com/Puella-Care/en-download).

This is an unofficial fan project. *Magia Record: Puella Magi Madoka Magica Side Story* assets belong to Magica Quartet / Aniplex / Magia Record Partners.
