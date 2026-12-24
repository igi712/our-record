// magica/js/scene0-story.js — Scene0 Story Select (Before Film.1 & After Film.1 + Story List + Recollections).

import { magicaUrl } from './paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { prepareBgm, startBgm, startSe, preloadSe } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { isDragScrollActive } from './engine/common-events.js';
import { playStory, stopStoryPlayer, isStoryPlaying } from './story/story-player.js';
import {
    SCENE0_BGM,
    SCENE0_STORY_BG_BEFORE,
    SCENE0_STORY_BG_AFTER,
    loadScene0Catalog,
    loadScene0Progress,
    ensureScene0ImageNativeBase,
    loadScene0NativeSprites,
    applyScene0Sprite,
    isScene0DayCleared,
    isScene0Film1Cleared,
    markScene0DayCleared,
    markBeforeFilm1AnimSeen,
    setLastScene0FilmKey,
    getScene0FilmThumbUrl,
    getScene0DayTagUrl,
    getScene0MonitorDayUrl,
    buildAfterFilm1ViewModel,
} from './scene0-state.js';

let activeToken = 0;
let transitionToken = 0;
let isSwitchingFilm = false;
let rollingTimer = null;
let cachedCatalog = null;
let spriteMap = null;
let activeRecollectionEl = null;
let activeShatterEl = null;

// AfterFilm1 state
let afterVm = null;
let selectedReelKey = '1_1';
let stripSlots = [];
let selectedDayIndex = 0; // slot index of the active non-empty day shown on the monitor
let centeredSlotIndex = 0; // slot index centered under the green frame (may be EMPTY)
let afterBoundRoot = null;
let chartTooltipOpen = false;
let chartDismissedOnPointerDown = false;
let storyListHidChrome = false;

const NATIVE_FRAME_CENTER_X = 456;
const NATIVE_CELL_STEP_X = 130;
const PADDING_LEFT_COUNT = 5;
// ui_scene0_story.ExportJson.gz "action" has sc = 0.6666667 (60 * sc = 40 FPS => 25ms/frame).
// Tween durations encoded in frame events (e.g. _F10, _F8, _F3) run on the 30 FPS game clock.
const F_ACTION = (frames) => Math.round((frames * 1000) / 40);
const F30 = (frames) => Math.round((frames * 1000) / 30);
const SCENE0_FILM_SE = 'surround/8092_film_hca.hca';
const SCENE0_REEL1_SE = 'surround/8090_reel1_hca.hca';
const SCENE0_REEL2_SE = 'surround/8091_reel2_hca.hca';

function closeRecollectionPopup() {
    if (activeRecollectionEl) {
        activeRecollectionEl.remove();
        activeRecollectionEl = null;
    }
}

function removeShatterOverlay() {
    if (activeShatterEl) {
        activeShatterEl.remove();
        activeShatterEl = null;
    }
}

function stopRollingReelTimer() {
    if (rollingTimer) {
        clearInterval(rollingTimer);
        rollingTimer = null;
    }
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function filmSpriteSuffix(reel) {
    return `${String(reel.filmNo).padStart(2, '0')}_${reel.version}`;
}

function getStageScale() {
    return window.cameraContainer?.scale?.x || 1;
}

// --- Film.1 Clear Shatter Transition ---

function playFilm1ShatterAnimation(token) {
    return new Promise((resolve) => {
        removeShatterOverlay();
        startSe(SCENE0_FILM_SE).catch(() => {});

        const anim = document.createElement('div');
        anim.id = 'Scene0FilmAnimation';
        anim.innerHTML = `
            <div class="mainWrap">
                <div class="flowWrap">
                    <div class="filmWrap"><div class="filmImg"></div></div>
                    <div class="noiseWrap">
                        <div class="noise1"></div>
                        <div class="noise2"></div>
                        <div class="noise3"></div>
                        <div class="noise4"></div>
                        <div class="noise5"></div>
                        <div class="noise6"></div>
                        <div class="noise7"></div>
                    </div>
                    <div class="fadeWrap"></div>
                    <div class="frameWrap"></div>
                </div>
            </div>
        `;
        const mount = document.getElementById('ui-layer') || document.body;
        mount.appendChild(anim);
        activeShatterEl = anim;

        const filmWrap = anim.querySelector('.filmWrap');
        const filmImg = anim.querySelector('.filmImg');
        filmWrap?.addEventListener('animationend', () => {
            filmImg?.classList.add('vibration');
        }, { once: true });

        const finish = () => {
            removeShatterOverlay();
            resolve(token === activeToken);
        };

        const frameWrap = anim.querySelector('.frameWrap');
        let finished = false;
        const doneOnce = () => {
            if (finished) return;
            finished = true;
            setTimeout(finish, 900);
        };
        frameWrap?.addEventListener('animationend', doneOnce, { once: true });
        setTimeout(doneOnce, 4300);
    });
}

// --- Before Film.1 ---

function renderBeforeFilm1List(root, catalog) {
    const listEl = root.querySelector('#scene0BeforeQuestList');
    if (!listEl) return;

    const f1 = catalog.films.find((f) => f.webFilmNo === 1);
    if (!f1) return;

    const progress = loadScene0Progress();
    const visible = [];
    let foundUncleared = false;
    for (const d of f1.days) {
        const cleared = isScene0DayCleared(1, d.day, progress);
        if (cleared || !foundUncleared) {
            visible.push({ ...d, cleared });
            if (!cleared) foundUncleared = true;
        }
    }

    listEl.innerHTML = '';
    for (const d of visible.slice().reverse()) {
        const li = document.createElement('li');
        li.className = 'scene0QuestListSecWrap';
        const statusClass = d.cleared ? 'cleared' : 'noClear';
        li.innerHTML = `
            <div class="scene0QuestListSec ${statusClass} TE se_decide" role="button" tabindex="0">
                <div class="cleardSec">
                    <span class="space"></span>DAY.${d.day}
                </div>
                <div class="noClearSec">
                    <div class="newIcon"></div>
                    DAY.${d.day}
                    <div class="itemSec">
                        <div class="icon"></div>
                        <div class="numSec">×${d.needItemNum || 20}</div>
                    </div>
                </div>
            </div>
        `;
        li.querySelector('.scene0QuestListSec')?.addEventListener('click', async (e) => {
            e.preventDefault();
            if (isDragScrollActive() || isStoryPlaying()) return;
            const token = activeToken;
            try {
                await playStory(d.storyIds, {
                    title: `Scene0 Film.1 DAY.${d.day}`,
                    allowSave: false,
                });
            } catch (err) {
                console.warn('[scene0] story playback error:', err);
            }
            if (token !== activeToken) return;

            markScene0DayCleared(1, d.day);
            startBgm(SCENE0_BGM);

            const latestProgress = loadScene0Progress();
            if (isScene0Film1Cleared(catalog, latestProgress) && !latestProgress.beforeFilm1AnimSeen) {
                markBeforeFilm1AnimSeen();
                const ok = await playFilm1ShatterAnimation(token);
                if (ok) {
                    window.location.hash = '#/Scene0StorySelectAfterFilm1';
                }
                return;
            }
            renderBeforeFilm1List(root, catalog);
        });
        listEl.appendChild(li);
    }
}

export async function enterScene0StoryBefore({ onReveal } = {}) {
    const token = ++activeToken;
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    const root = document.getElementById('Scene0StorySelectBeforeFilm1');
    if (!root) return;

    prepareBgm(SCENE0_BGM);
    preloadSe(SCENE0_FILM_SE);
    const catalog = await loadScene0Catalog();
    if (token !== activeToken) return;
    cachedCatalog = catalog;

    const p = loadScene0Progress();
    if (isScene0Film1Cleared(catalog, p) && (p.unlockAll || p.beforeFilm1AnimSeen)) {
        window.location.hash = '#/Scene0StorySelectAfterFilm1';
        return;
    }

    startBgm(SCENE0_BGM, { crossfadeMs: 1500 }).catch(() => {});
    await preloadBg(SCENE0_STORY_BG_BEFORE).catch(() => {});
    if (token !== activeToken) return;
    document.body.classList.remove('connecting');
    await changeBg(SCENE0_STORY_BG_BEFORE, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch(() => {});
    if (token !== activeToken) return;
    renderBeforeFilm1List(root, catalog);
    await onReveal?.();
}

export function leaveScene0StoryBefore() {
    activeToken++;
    removeShatterOverlay();
    if (isStoryPlaying()) stopStoryPlayer();
}

// --- After Film.1 (Native ScenarioPageView / Frame / Monitor / ChartView) ---

function getActiveReel() {
    if (!afterVm || !afterVm.reels.length) return null;
    return afterVm.reels.find((r) => r.key === selectedReelKey) || afterVm.reels[0];
}

function applyStaticStageSprites(root) {
    if (!spriteMap) return;
    applyScene0Sprite(root.querySelector('#scene0MonitorBg'), spriteMap, 'bg_story_screen.png');
    applyScene0Sprite(root.querySelector('#scene0MonitorFront'), spriteMap, 'front_story_screen.png');
    applyScene0Sprite(root.querySelector('#scene0MonitorUnreleasePlate'), spriteMap, 'monitor_unrelease_plate.png');
    applyScene0Sprite(root.querySelector('#scene0MonitorUnreleaseIcon'), spriteMap, 'item_icon.png');
    const itemTextEl = root.querySelector('#scene0MonitorUnreleaseText');
    applyScene0Sprite(itemTextEl, spriteMap, 'item_text.png');
    // Native ScenarioPageMonitor::setInfo places item_text.png at x=30 with plist trim offsetX (-10 => visual x=20).
    if (itemTextEl) {
        const tf = spriteMap.get('item_text.png');
        itemTextEl.style.left = `${30 + (tf?.offsetX || 0)}px`;
    }
    applyScene0Sprite(root.querySelector('#scene0SelectFrame'), spriteMap, 'select_frame.png');
    applyScene0Sprite(root.querySelector('#scene0DayPrevBtn'), spriteMap, 'select_arrow.png');
    applyScene0Sprite(root.querySelector('#scene0DayNextBtn'), spriteMap, 'select_arrow.png');
    applyScene0Sprite(root.querySelector('#scene0NavCenter'), spriteMap, 'select_center.png');
    applyScene0Sprite(root.querySelector('#scene0LatestInfo'), spriteMap, 'ui_info_latest.png');
    applyScene0Sprite(root.querySelector('#scene0MonitorBrokenMask'), spriteMap, 'film_broken.png');
    applyScene0Sprite(root.querySelector('#scene0RollingReelSprite'), spriteMap, 'btn_film_motion_a.png');
    applyScene0Sprite(root.querySelector('#scene0RollingStripSprite'), spriteMap, 'film_s.png');
    applyScene0Sprite(root.querySelector('#scene0LargeFilm01'), spriteMap, 'film_l.png');
    applyScene0Sprite(root.querySelector('#scene0LargeFilm02'), spriteMap, 'film_l.png');
    applyScene0Sprite(root.querySelector('#scene0ChartBgTop'), spriteMap, 'chart_bg_top.png');
    applyScene0Sprite(root.querySelector('#scene0ChartBgCenter'), spriteMap, 'chart_bg_center.png');
    applyScene0Sprite(root.querySelector('#scene0ChartBgBottom'), spriteMap, 'chart_bg_bottom.png');
    applyScene0Sprite(root.querySelector('#scene0ChartExplainTop'), spriteMap, 'chart_explain_top.png');
    applyScene0Sprite(root.querySelector('#scene0ChartExplainCenter'), spriteMap, 'chart_explain_center.png');
    applyScene0Sprite(root.querySelector('#scene0ChartExplainBottom'), spriteMap, 'chart_explain_bottom.png');
}

function getTrackOffsetForDay(slotIndex) {
    const selectedCellCenterX = (PADDING_LEFT_COUNT + slotIndex) * NATIVE_CELL_STEP_X;
    return NATIVE_FRAME_CENTER_X - selectedCellCenterX;
}

// Expand gap days inside each daySection as EMPTY frames (matching FilmData::addSection +
// ScenarioPageView::setFilmLine). Separate Film.12 sections don't bridge across section boundaries.
function buildFilmStripSlots(reel) {
    const slots = [];
    if (!reel || !Array.isArray(reel.days)) return slots;
    reel.days.forEach((d, idx) => {
        if (idx > 0) {
            const prev = reel.days[idx - 1];
            const prevSec = prev.daySection || 0;
            const curSec = d.daySection || 0;
            if (prevSec === curSec && d.day > prev.day + 1) {
                for (let gapDay = prev.day + 1; gapDay < d.day; gapDay++) {
                    slots.push({ day: gapDay, daySection: curSec, status: 'EMPTY', dayRefIdx: -1 });
                }
            }
        }
        slots.push({ ...d, dayRefIdx: idx });
    });
    return slots;
}

function findAdjacentNonEmptySlot(fromSlotIdx, dir) {
    for (let i = fromSlotIdx + dir; i >= 0 && i < stripSlots.length; i += dir) {
        if (stripSlots[i].status !== 'EMPTY') return i;
    }
    return -1;
}

function updateMonitorForDay(root, reel, dayObj) {
    const dayImg = root.querySelector('#scene0MonitorDayImg');
    const thumb = root.querySelector('#scene0MonitorThumb');
    const brokenMask = root.querySelector('#scene0MonitorBrokenMask');
    const unreleaseWrap = root.querySelector('#scene0MonitorUnrelease');
    const unreleaseCost = root.querySelector('#scene0MonitorUnreleaseCost');
    const monitorFront = root.querySelector('#scene0MonitorFront');
    const playBtn = root.querySelector('#scene0PlaybackBtn');

    if (!dayObj || dayObj.status === 'BROKEN') {
        if (dayImg) {
            dayImg.src = '';
            dayImg.style.display = 'none';
        }
        if (thumb) {
            thumb.src = '';
            thumb.style.display = 'none';
        }
        if (brokenMask) brokenMask.style.display = 'block';
        if (unreleaseWrap) unreleaseWrap.hidden = true;
        if (monitorFront) monitorFront.style.display = 'none';
        if (playBtn) {
            playBtn.disabled = true;
            applyScene0Sprite(playBtn, spriteMap, 'btn_start_disable.png');
        }
        return;
    }

    // Exact ScenarioPageMonitor::setInfo(): screen_dayXX[_s].png at (0, +106)
    if (dayImg) {
        dayImg.src = getScene0MonitorDayUrl(dayObj.day, reel.isExtra);
        dayImg.alt = `DAY.${dayObj.day}`;
        dayImg.style.display = 'block';
    }
    const thumbUrl = getScene0FilmThumbUrl(dayObj.thumb);
    if (thumb) {
        thumb.src = thumbUrl;
        thumb.style.display = thumbUrl ? 'block' : 'none';
    }
    if (brokenMask) brokenMask.style.display = 'none';

    const isUnreleased = dayObj.status === 'NEW';
    if (unreleaseWrap) unreleaseWrap.hidden = !isUnreleased;
    if (unreleaseCost && isUnreleased) {
        unreleaseCost.textContent = String(dayObj.needItemNum || 20);
    }
    // Native: monitor front pulse only runs when released; unreleased shows plate+icon+cost
    if (monitorFront) {
        monitorFront.style.display = isUnreleased ? 'none' : 'block';
    }
    if (playBtn) {
        playBtn.disabled = false;
        applyScene0Sprite(playBtn, spriteMap, 'btn_start.png');
    }
}

function selectDay(root, index, { instant = false, skipTransform = false } = {}) {
    const reel = getActiveReel();
    if (!reel || !stripSlots.length) return;
    const clamped = Math.max(0, Math.min(stripSlots.length - 1, index));
    if (stripSlots[clamped].status === 'EMPTY') return;
    selectedDayIndex = clamped;

    const track = root.querySelector('#scene0FilmStripTrack');
    const cells = track ? [...track.querySelectorAll('.filmDayCell[data-slot-index]')] : [];
    cells.forEach((cell) => {
        const idx = Number(cell.dataset.slotIndex);
        cell.classList.toggle('selected', idx === selectedDayIndex);
    });

    if (track && !skipTransform) {
        centeredSlotIndex = selectedDayIndex;
        const offsetX = getTrackOffsetForDay(selectedDayIndex);
        track.style.transition = instant ? 'none' : 'transform 220ms cubic-bezier(0.22, 0.8, 0.25, 1)';
        track.style.transform = `translateX(${offsetX}px)`;
    }

    const prevBtn = root.querySelector('#scene0DayPrevBtn');
    const nextBtn = root.querySelector('#scene0DayNextBtn');
    if (prevBtn) prevBtn.style.visibility = findAdjacentNonEmptySlot(selectedDayIndex, -1) >= 0 ? 'visible' : 'hidden';
    if (nextBtn) nextBtn.style.visibility = findAdjacentNonEmptySlot(selectedDayIndex, 1) >= 0 ? 'visible' : 'hidden';

    const dayObj = stripSlots[selectedDayIndex];
    updateMonitorForDay(root, reel, dayObj);

    // ui_info_latest.png: hidden by default (only shown if a story wait state exists)
    const latestInfo = root.querySelector('#scene0LatestInfo');
    if (latestInfo) latestInfo.style.display = 'none';
}

function updateFilmHeaderSprites(root, reel) {
    if (!reel) return;
    const suffix = filmSpriteSuffix(reel);

    // ScenarioPageView::setFilmBg() — scroll_bg.png or scroll_bg_another.png
    const bgEl = root.querySelector('#scene0FilmBg');
    if (bgEl && spriteMap) {
        const bgName = reel.isExtra && spriteMap.has('scroll_bg_another.png')
            ? 'scroll_bg_another.png'
            : 'scroll_bg.png';
        applyScene0Sprite(bgEl, spriteMap, bgName);
    }

    // ScenarioPageView::setFilmNumber() — film_plateXX_Y.png at (250, 272) inside filmBg
    const titlePlate = root.querySelector('#scene0FilmTitlePlate');
    if (titlePlate) {
        const applied = applyScene0Sprite(titlePlate, spriteMap, `film_plate${suffix}.png`);
        titlePlate.textContent = applied ? '' : reel.label;
    }
}

function renderActiveFilmStrip(root, { hideDetails = false } = {}) {
    const reel = getActiveReel();
    if (!reel) return;

    updateFilmHeaderSprites(root, reel);

    const track = root.querySelector('#scene0FilmStripTrack');
    if (!track) return;
    track.innerHTML = '';
    track.classList.toggle('daysHidden', hideDetails);
    track.classList.toggle('thumbsHidden', hideDetails);

    const makeBlankCell = (slotIdx) => {
        const blank = document.createElement('div');
        blank.className = 'filmDayCell filmBlankCell';
        blank.style.left = `${slotIdx * NATIVE_CELL_STEP_X}px`;
        const frame = document.createElement('div');
        frame.className = 'filmFrameSprite';
        applyScene0Sprite(frame, spriteMap, 'film_parts.png');
        blank.appendChild(frame);
        return blank;
    };

    for (let i = 0; i < PADDING_LEFT_COUNT; i++) {
        track.appendChild(makeBlankCell(i));
    }

    stripSlots = buildFilmStripSlots(reel);
    stripSlots.forEach((d, idx) => {
        const slotIdx = PADDING_LEFT_COUNT + idx;
        const cell = document.createElement('div');
        cell.className = 'filmDayCell';
        cell.style.left = `${slotIdx * NATIVE_CELL_STEP_X}px`;
        if (d.status === 'BROKEN') cell.classList.add('broken');
        if (d.status === 'EMPTY') cell.classList.add('empty');
        if (d.status === 'NEW') cell.classList.add('isNew');
        cell.dataset.slotIndex = String(idx);
        if (d.status !== 'BROKEN') cell.dataset.dayNum = String(d.day);

        // Day paper tag at (cellX - 10, cellY + 96) — shown on EMPTY days too, _s for extra (green) films
        if (d.status !== 'BROKEN') {
            const tagImg = document.createElement('img');
            tagImg.className = 'filmDayTagImg';
            tagImg.src = getScene0DayTagUrl(d.day, reel.isExtra);
            tagImg.alt = `DAY.${d.day}`;
            tagImg.draggable = false;
            cell.appendChild(tagImg);
        }

        // 35mm frame (film_parts.png or film_broken.png)
        const frameSprite = document.createElement('div');
        frameSprite.className = 'filmFrameSprite';
        applyScene0Sprite(frameSprite, spriteMap, d.status === 'BROKEN' ? 'film_broken.png' : 'film_parts.png');
        cell.appendChild(frameSprite);

        // Thumbnail at (filmW*0.5 + 2, filmH*0.5 + 1), scale = 0.54 (non-empty, non-broken only)
        if (d.status !== 'BROKEN' && d.status !== 'EMPTY') {
            const thumbUrl = getScene0FilmThumbUrl(d.thumb);
            if (thumbUrl) {
                const img = document.createElement('img');
                img.className = 'filmThumbImg';
                img.src = thumbUrl;
                img.alt = `DAY.${d.day}`;
                img.loading = 'lazy';
                img.draggable = false;
                cell.appendChild(img);
            }
        }

        // NEW icon at (cellX + 36, cellY + 34) with native 40f pulse
        if (d.status === 'NEW') {
            const newBadge = document.createElement('div');
            newBadge.className = 'filmNewSprite';
            applyScene0Sprite(newBadge, spriteMap, 'new_icon.png');
            cell.appendChild(newBadge);
        }

        // ScenarioPageView::getTapDayFilm() only hits non-empty DayData entries
        if (d.status !== 'EMPTY') {
            cell.addEventListener('click', () => {
                if (isDragScrollActive() || isSwitchingFilm) return;
                startSe(1002);
                selectDay(root, idx);
            });
        }
        track.appendChild(cell);
    });

    for (let i = 0; i < 6; i++) {
        track.appendChild(makeBlankCell(PADDING_LEFT_COUNT + stripSlots.length + i));
    }

    let initialIdx = stripSlots.findIndex((d) => d.status === 'NEW');
    if (initialIdx < 0) initialIdx = stripSlots.findIndex((d) => d.status !== 'BROKEN' && d.status !== 'EMPTY');
    if (initialIdx < 0) initialIdx = stripSlots.findIndex((d) => d.status !== 'EMPTY');
    if (initialIdx < 0) initialIdx = 0;

    selectDay(root, initialIdx, { instant: true });
}

// --- 110-frame ui_scene0_story.ExportJson.gz film-switch choreography ---

function resetFilmSwitchVisuals(root) {
    stopRollingReelTimer();
    const shrinkWrap = root.querySelector('#scene0FilmStripShrinkWrap');
    const track = root.querySelector('#scene0FilmStripTrack');
    const frame = root.querySelector('#scene0PageFrame');
    const titlePlate = root.querySelector('#scene0FilmTitlePlate');
    const monitorPanel = root.querySelector('#scene0MonitorPanel');
    const monitorInfo = root.querySelector('#scene0MonitorInfoNode');
    const rolling = root.querySelector('#scene0RollingFilm');
    const large = root.querySelector('#scene0LargeFilm');

    if (shrinkWrap) {
        shrinkWrap.style.transition = 'none';
        shrinkWrap.style.transform = '';
    }
    if (track) {
        track.classList.remove('daysHidden', 'daysFadingIn', 'thumbsHidden');
    }
    if (frame) {
        frame.style.transition = 'none';
        frame.style.opacity = '1';
    }
    if (titlePlate) {
        titlePlate.style.transition = 'none';
        titlePlate.style.opacity = '1';
    }
    if (monitorPanel) {
        monitorPanel.style.transition = 'none';
        monitorPanel.style.transform = '';
    }
    if (monitorInfo) {
        monitorInfo.style.transition = 'none';
        monitorInfo.style.opacity = '1';
    }
    if (rolling) {
        rolling.classList.remove('active');
    }
    if (large) {
        large.classList.remove('active');
    }
    isSwitchingFilm = false;
}

function playFilmSwitchSequence(root, targetReel, tappedBtn, tappedX) {
    if (isSwitchingFilm || selectedReelKey === targetReel.key) return;
    isSwitchingFilm = true;
    const myTok = ++transitionToken;

    const schedule = (frames, fn) => {
        setTimeout(() => {
            if (myTok !== transitionToken) return;
            fn();
        }, F_ACTION(frames));
    };

    const shrinkWrap = root.querySelector('#scene0FilmStripShrinkWrap');
    const frame = root.querySelector('#scene0PageFrame');
    const monitorPanel = root.querySelector('#scene0MonitorPanel');
    const monitorInfo = root.querySelector('#scene0MonitorInfoNode');
    const rolling = root.querySelector('#scene0RollingFilm');
    const rollingReelSprite = root.querySelector('#scene0RollingReelSprite');
    const large = root.querySelector('#scene0LargeFilm');

    // f0: tap bounce ScaleBy(0.05s, 1.25) -> ScaleTo(0.05s, 1.0)
    tappedBtn.classList.remove('tapBounce');
    void tappedBtn.offsetWidth;
    tappedBtn.classList.add('tapBounce');

    // f10: monitorThumbOff_F10
    schedule(10, () => {
        if (monitorInfo) {
            monitorInfo.style.transition = `opacity ${F30(10)}ms linear`;
            monitorInfo.style.opacity = '0';
        }
    });

    // f15: rollingFilmAnime (sc=0.6667 => 40fps) + surround_8090_reel1
    schedule(15, () => {
        startSe(SCENE0_REEL1_SE).catch(() => {});
        if (rolling) {
            rolling.style.left = `${tappedX}px`;
            // Show frame 1 (btn_film_motion_b) synchronously so hiding tappedBtn at f16 leaves no blank frame.
            let showB = true;
            applyScene0Sprite(rollingReelSprite, spriteMap, 'btn_film_motion_b.png');
            rolling.classList.remove('active');
            void rolling.offsetWidth;
            rolling.classList.add('active');

            // Native rollingFilm alternates motion_film0_nomal_b / _a every frame at 40fps (25ms).
            stopRollingReelTimer();
            rollingTimer = setInterval(() => {
                if (myTok !== transitionToken) {
                    stopRollingReelTimer();
                    return;
                }
                showB = !showB;
                applyScene0Sprite(
                    rollingReelSprite,
                    spriteMap,
                    showB ? 'btn_film_motion_b.png' : 'btn_film_motion_a.png'
                );
            }, 25);
        }
    });

    // f16: frameOff_F10 + hideTapFilm
    schedule(16, () => {
        if (frame) {
            frame.style.transition = `opacity ${F30(10)}ms linear`;
            frame.style.opacity = '0';
        }
        tappedBtn.style.visibility = 'hidden';
    });

    // f19: daysOff_F5
    schedule(19, () => {
        root.querySelector('#scene0FilmStripTrack')?.classList.add('daysHidden');
    });

    // f21: thumbsOff_F0
    schedule(21, () => {
        root.querySelector('#scene0FilmStripTrack')?.classList.add('thumbsHidden');
    });

    // f23: monitorOut_F2 + surround_8091_reel2
    schedule(23, () => {
        startSe(SCENE0_REEL2_SE).catch(() => {});
        if (monitorPanel) {
            monitorPanel.style.transition = `transform ${F30(2)}ms ease-in`;
            monitorPanel.style.transform = 'translateX(260px)';
        }
    });

    // f24: filmShrink_F3_65 (ScaleTo(3f, 0.65, 1.0))
    schedule(24, () => {
        if (shrinkWrap) {
            shrinkWrap.style.transition = `transform ${F30(3)}ms linear`;
            shrinkWrap.style.transform = 'scaleX(0.65)';
        }
    });

    // f27: filmLineOut_F8 (EaseIn MoveBy(-4096, 0))
    schedule(27, () => {
        if (shrinkWrap) {
            shrinkWrap.style.transition = `transform ${F30(8)}ms cubic-bezier(0.7, 0, 1, 1)`;
            shrinkWrap.style.transform = 'translateX(-1600px) scaleX(0.65)';
        }
    });

    // f31: largeFilmAnime (diagonal film_l wipe, sc=0.6667 => 40fps)
    schedule(31, () => {
        if (large) {
            large.classList.remove('active');
            void large.offsetWidth;
            large.classList.add('active');
        }
    });

    // f34: filmNumber_F20 — swap film_plate & scroll_bg, FadeTo(20f, 255); strip rebuild waits until filmLineIn (f65)
    schedule(34, () => {
        selectedReelKey = targetReel.key;
        setLastScene0FilmKey(targetReel.key);
        updateFilmHeaderSprites(root, targetReel);
        const titlePlate = root.querySelector('#scene0FilmTitlePlate');
        if (titlePlate) {
            titlePlate.style.transition = 'none';
            titlePlate.style.opacity = '0';
            void titlePlate.offsetWidth;
            titlePlate.style.transition = `opacity ${F30(20)}ms linear`;
            titlePlate.style.opacity = '1';
        }
    });

    // f59: monitorIn_F9
    schedule(59, () => {
        if (monitorPanel) {
            monitorPanel.style.transition = `transform ${F30(9)}ms cubic-bezier(0.2, 0.85, 0.3, 1)`;
            monitorPanel.style.transform = 'translateX(0)';
        }
    });

    // f65: filmLineIn_F8 — rebuild strip offscreen left (matching ScenarioPageView::refreshFilmLine()), then EaseOut in
    schedule(65, () => {
        renderActiveFilmStrip(root, { hideDetails: true });
        if (shrinkWrap) {
            shrinkWrap.style.transition = 'none';
            shrinkWrap.style.transform = 'translateX(-1600px) scaleX(0.65)';
            void shrinkWrap.offsetWidth;
            shrinkWrap.style.transition = `transform ${F30(8)}ms cubic-bezier(0.16, 1, 0.3, 1)`;
            shrinkWrap.style.transform = 'translateX(0) scaleX(0.65)';
        }
    });

    // f73: filmExpansion_F3 (ScaleTo 1.0)
    schedule(73, () => {
        if (shrinkWrap) {
            shrinkWrap.style.transition = `transform ${F30(3)}ms linear`;
            shrinkWrap.style.transform = 'translateX(0) scaleX(1)';
        }
    });

    // f74: monitorThumbOn_F10 + daysOn_F3
    schedule(74, () => {
        if (monitorInfo) {
            monitorInfo.style.transition = `opacity ${F30(10)}ms linear`;
            monitorInfo.style.opacity = '1';
        }
        const track = root.querySelector('#scene0FilmStripTrack');
        if (track) {
            track.classList.add('daysFadingIn');
            track.classList.remove('daysHidden');
        }
    });

    // f90: thumbsOn_F10
    schedule(90, () => {
        root.querySelector('#scene0FilmStripTrack')?.classList.remove('thumbsHidden');
    });

    // f95: frameOn_F10
    schedule(95, () => {
        if (frame) {
            frame.style.transition = `opacity ${F30(10)}ms linear`;
            frame.style.opacity = '1';
        }
    });

    // f107: rollingFilm ends (15 + dr=92, dI=-1000 hides motion_film0_nomal_a/b)
    schedule(107, () => {
        stopRollingReelTimer();
        if (rolling) rolling.classList.remove('active');
    });

    // f110: complete (2750ms)
    schedule(110, () => {
        resetFilmSwitchVisuals(root);
        renderFilmShelf(root);
    });
}

function renderFilmShelf(root) {
    const shelf = root.querySelector('#scene0FilmShelfRow');
    if (!shelf || !afterVm) return;
    shelf.innerHTML = '';

    // Exact ScenarioPageView::setRingFilms() spacing formula:
    // startX = 78; stepX = (1024 - 2*78 - (hasExtra ? 12 : 0)) / (max(N, 10) - 1);
    // +12px extra gap between extra reels (Film.0, Film.1 green) and normal reels.
    const reels = afterVm.reels;
    const count = reels.length;
    const hasExtra = reels.some((r) => r.isExtra);
    const startX = 78;
    const stepX = (1024 - 2 * startX - (hasExtra ? 12 : 0)) / (Math.max(count, 10) - 1);

    let extraGapAdded = false;
    reels.forEach((reel, i) => {
        if (hasExtra && !reel.isExtra && !extraGapAdded) {
            extraGapAdded = true;
        }
        const x = startX + i * stepX + (extraGapAdded ? 12 : 0);

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'filmReelSpriteBtn se_tabs';
        btn.style.left = `${x}px`;
        if (reel.key === selectedReelKey) btn.classList.add('active');
        btn.setAttribute('aria-label', reel.label);

        // Native ScenarioPageView::setRingFilms() — every reel uses film_buttonXX_Y.png (even active)
        const spriteName = `film_button${filmSpriteSuffix(reel)}.png`;
        const applied = applyScene0Sprite(btn, spriteMap, spriteName);
        if (!applied) btn.textContent = reel.label;

        btn.addEventListener('click', () => {
            if (isDragScrollActive() || isSwitchingFilm) return;
            if (selectedReelKey === reel.key) return;
            playFilmSwitchSequence(root, reel, btn, x);
        });
        shelf.appendChild(btn);
    });
}

function renderRecollectionButton(root) {
    const btn = root.querySelector('#scene0RecollectionBtn');
    if (!btn || !afterVm) return;
    const hasRecollections = afterVm.clearRecollectionFilms.length > 0;
    btn.classList.toggle('off', !hasRecollections);
    btn.style.display = hasRecollections ? 'block' : 'none';
}

function openRecollectionPopup() {
    if (!afterVm || !afterVm.clearRecollectionFilms.length) return;
    closeRecollectionPopup();

    const films = afterVm.clearRecollectionFilms;
    let activeFilm = films[films.length - 1];

    const curtain = document.createElement('div');
    curtain.className = 'scene0PopupCurtain popupContent typeA scene0RecollectionPopup';

    const inner = document.createElement('div');
    inner.className = 'popupInner';
    inner.innerHTML = `
        <span class="closeDefault se_cancel popupCloseBtn TE" role="button" tabindex="0" aria-label="Close"></span>
        <div class="popupTextArea">
            <div class="recollectionPopupSec">
                <img class="mainImg" src="${magicaUrl('resource/image_web/page/quest/scene0/storySelect/recollectionPopup/popup_base_recollection.png')}" alt="Mabayu">
                <div class="mainTextSec">
                    <div class="textTitle"><div id="titleImg"></div></div>
                    <div class="textWrap">
                        <div id="recollectionPopupScrollWrap">
                            <div class="scrollInner" id="textSec"></div>
                        </div>
                    </div>
                </div>
                <div class="filmBtnListSec">
                    <ul class="filmBtnList"></ul>
                </div>
            </div>
        </div>
    `;

    const titleImgEl = inner.querySelector('#titleImg');
    const textInnerEl = inner.querySelector('#textSec');
    const textScrollEl = inner.querySelector('#recollectionPopupScrollWrap');
    const btnListEl = inner.querySelector('.filmBtnList');

    const btnEls = films.map((f) => {
        const li = document.createElement('li');
        li.className = 'filmBtnSec se_tabs';
        li.textContent = `Film${f.filmNo}`;
        li.addEventListener('click', () => {
            activeFilm = f;
            renderFilmSummary();
        });
        btnListEl.appendChild(li);
        return { film: f, el: li };
    });

    function renderFilmSummary() {
        titleImgEl.className = `film${activeFilm.filmNo}`;
        const html = escapeHtml(activeFilm.outline || '').replace(/＠/g, '<br>');
        textInnerEl.innerHTML = html;
        if (textScrollEl) textScrollEl.scrollTop = 0;
        btnEls.forEach(({ film, el }) => el.classList.toggle('on', film.filmNo === activeFilm.filmNo));
    }

    inner.querySelector('.closeDefault')?.addEventListener('click', closeRecollectionPopup);
    curtain.addEventListener('click', (e) => {
        if (e.target === curtain) closeRecollectionPopup();
    });

    curtain.appendChild(inner);
    (document.getElementById('ui-layer') || document.body).appendChild(curtain);
    activeRecollectionEl = curtain;
    renderFilmSummary();
}

// --- ScenarioChartView (Mabayu's Film) + Native Check Tooltip ---

function hideChartExplainTooltip(root) {
    const tip = root.querySelector('#scene0ChartExplain');
    if (tip) tip.hidden = true;
    chartTooltipOpen = false;
    root.querySelectorAll('.storyChartCheckSprite').forEach((el) => {
        el.style.visibility = 'visible';
    });
}

function showChartExplainTooltip(root, checkX, checkY, message) {
    const tip = root.querySelector('#scene0ChartExplain');
    const center = root.querySelector('#scene0ChartExplainCenter');
    const bottom = root.querySelector('#scene0ChartExplainBottom');
    const linesEl = root.querySelector('#scene0ChartExplainLines');
    const scrollEl = root.querySelector('#scene0StoryListScroll');
    if (!tip || !linesEl) return;

    // Native ScenarioChartView::onTapOut(): hide all check badges while tooltip is open
    root.querySelectorAll('.storyChartCheckSprite').forEach((el) => {
        el.style.visibility = 'hidden';
    });

    const rawLines = String(message || '').split('@');
    const lineCount = Math.max(1, rawLines.length);
    const bodyH = lineCount * 21 + 1;
    const topFrame = spriteMap?.get('chart_explain_top.png');
    const topH = topFrame ? topFrame.h : 22;
    const tipW = topFrame ? topFrame.w : 302;

    if (center) {
        const cf = spriteMap?.get('chart_explain_center.png');
        const baseH = cf ? cf.h : 20;
        center.style.top = `${topH - 1}px`;
        center.style.height = `${baseH}px`;
        center.style.transformOrigin = 'top left';
        center.style.transform = `scaleY(${bodyH / baseH})`;
    }
    if (bottom) {
        bottom.style.top = `${topH + bodyH - 1}px`;
    }

    linesEl.style.top = `${topH}px`;
    linesEl.innerHTML = '';
    for (const line of rawLines) {
        const div = document.createElement('div');
        div.className = 'storyChartExplainLine';
        div.textContent = line;
        linesEl.appendChild(div);
    }

    tip.style.left = `${checkX}px`;
    tip.style.top = `${checkY}px`;
    tip.style.width = `${tipW}px`;
    tip.hidden = false;
    chartTooltipOpen = true;
    startSe(1002);

    // Native inFraming(): ensure tooltip stays within visible scroll viewport
    if (scrollEl) {
        const halfW = tipW / 2;
        const leftEdge = checkX - halfW;
        const rightEdge = checkX + halfW;
        if (leftEdge < scrollEl.scrollLeft + 12) {
            scrollEl.scrollLeft = Math.max(0, leftEdge - 12);
        } else if (rightEdge > scrollEl.scrollLeft + scrollEl.clientWidth - 12) {
            scrollEl.scrollLeft = rightEdge - scrollEl.clientWidth + 12;
        }
    }
}

function renderStoryListOverlay(root) {
    const rowsEl = root.querySelector('#scene0StoryListRows');
    const bgCenter = root.querySelector('#scene0ChartBgCenter');
    const bgBottom = root.querySelector('#scene0ChartBgBottom');
    const canvas = root.querySelector('#scene0StoryChartCanvas');
    if (!rowsEl || !afterVm) return;
    rowsEl.innerHTML = '';
    hideChartExplainTooltip(root);

    // Exact ScenarioChartView::layout() using native chart_bg_top/center/bottom,
    // chart_plateXX_Y.png, and pre-baked chart_filmXX_Y.png sprites.
    let curY = 47;
    for (const reel of afterVm.reels) {
        const suffix = filmSpriteSuffix(reel);
        const filmSpriteName = `chart_film${suffix}.png`;
        const filmFrame = spriteMap?.get(filmSpriteName);
        const stripH = filmFrame ? filmFrame.h : 33;
        const rowH = stripH + 24;

        const row = document.createElement('div');
        row.className = 'storyChartRow';
        row.style.top = `${curY}px`;
        row.style.height = `${rowH}px`;

        const label = document.createElement('div');
        label.className = 'storyChartPlate se_decide';
        const plateApplied = applyScene0Sprite(label, spriteMap, `chart_plate${suffix}.png`);
        if (!plateApplied) label.textContent = reel.label;
        label.addEventListener('click', () => {
            if (chartDismissedOnPointerDown) return;
            jumpToReelDay(root, reel.key, 0);
        });
        row.appendChild(label);

        const filmStrip = document.createElement('div');
        filmStrip.className = 'storyChartFilmSprite se_decide';
        if (reel.filmNo === 1 && reel.version === 0) filmStrip.style.marginLeft = '14px';
        else if (reel.filmNo === 12) filmStrip.style.marginLeft = '4px';
        applyScene0Sprite(filmStrip, spriteMap, filmSpriteName);
        filmStrip.addEventListener('click', (e) => {
            if (chartDismissedOnPointerDown) return;
            const rect = filmStrip.getBoundingClientRect();
            const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0;
            const estDay = Math.max(1, Math.min(32, Math.round(relX * 32) + 1));
            let bestIdx = 0;
            let bestDist = Infinity;
            reel.days.forEach((d, idx) => {
                if (d.status === 'BROKEN') return;
                const dist = Math.abs(d.day - estDay);
                if (dist < bestDist) {
                    bestDist = dist;
                    bestIdx = idx;
                }
            });
            jumpToReelDay(root, reel.key, bestIdx);
        });
        row.appendChild(filmStrip);

        // Place native chart_check.png badges under checkpoint days
        const rowBaseY = curY;
        reel.days.forEach((d) => {
            if (!d.checkMessage || d.status === 'BROKEN') return;
            const checkX = 142 + (d.day - 1) * 38.4 + 19;
            const check = document.createElement('div');
            check.className = 'storyChartCheckSprite';
            applyScene0Sprite(check, spriteMap, 'chart_check.png');
            check.style.left = `${checkX}px`;
            check.addEventListener('click', (e) => {
                e.stopPropagation();
                if (chartDismissedOnPointerDown) return;
                showChartExplainTooltip(root, checkX, rowBaseY + 26, d.checkMessage);
            });
            row.appendChild(check);
        });

        rowsEl.appendChild(row);
        curY += rowH;
    }

    const bodyH = Math.max(24, curY - 47);
    if (bgCenter) {
        const cf = spriteMap?.get('chart_bg_center.png');
        const baseH = cf ? cf.h : 28;
        bgCenter.style.top = '47px';
        bgCenter.style.height = `${baseH}px`;
        bgCenter.style.transformOrigin = 'top left';
        bgCenter.style.transform = `scaleY(${(bodyH + 4) / baseH})`;
    }
    if (bgBottom) {
        bgBottom.style.top = `${47 + bodyH}px`;
    }
    if (canvas) {
        canvas.style.height = `${47 + bodyH + 64}px`;
    }
}

function jumpToReelDay(root, reelKey, dayIdx) {
    closeStoryListOverlay(root);
    selectedReelKey = reelKey;
    setLastScene0FilmKey(reelKey);
    renderFilmShelf(root);
    renderActiveFilmStrip(root);
    requestAnimationFrame(() => {
        const slotIdx = stripSlots.findIndex((s) => s.dayRefIdx === dayIdx);
        if (slotIdx >= 0) selectDay(root, slotIdx);
    });
}

function openStoryListOverlay(root) {
    const overlay = root.querySelector('#scene0StoryListOverlay');
    if (!overlay) return;
    renderStoryListOverlay(root);
    overlay.hidden = false;
    // Match ScenarioPageView::visibleChart(true) + NativeAfterFilm1.js: hide stage, Story List button, and top chrome
    root.querySelector('#scene0FilmStage')?.style.setProperty('visibility', 'hidden');
    root.querySelector('#changeStoryAllListBtn')?.classList.remove('disp');
    storyListHidChrome = true;
    document.getElementById('globalMenu')?.style.setProperty('display', 'none');
    document.getElementById('globalBackBtn')?.style.setProperty('display', 'none');
    document.getElementById('sideMenu')?.style.setProperty('visibility', 'hidden');
}

function closeStoryListOverlay(root) {
    const overlay = root.querySelector('#scene0StoryListOverlay');
    if (overlay) {
        hideChartExplainTooltip(root);
        overlay.hidden = true;
    }
    root.querySelector('#scene0FilmStage')?.style.removeProperty('visibility');
    root.querySelector('#changeStoryAllListBtn')?.classList.add('disp');
    if (storyListHidChrome) {
        storyListHidChrome = false;
        const gm = document.getElementById('globalMenu');
        const gb = document.getElementById('globalBackBtn');
        const sm = document.getElementById('sideMenu');
        if (gm) gm.style.display = 'block';
        if (gb) gb.style.display = 'block';
        if (sm) sm.style.visibility = '';
    }
}

export function handleScene0StoryAfterBack() {
    const root = document.getElementById('Scene0StorySelectAfterFilm1');
    const overlay = root?.querySelector('#scene0StoryListOverlay');
    if (overlay && !overlay.hidden) {
        if (chartTooltipOpen) {
            hideChartExplainTooltip(root);
            return true;
        }
        closeStoryListOverlay(root);
        return true;
    }
    if (activeRecollectionEl) {
        closeRecollectionPopup();
        return true;
    }
    return false;
}

async function launchSelectedDayStory(root, { playClickSe = false } = {}) {
    if (isStoryPlaying() || isSwitchingFilm) return;
    const reel = getActiveReel();
    const dayObj = stripSlots[selectedDayIndex];
    if (!dayObj || dayObj.status === 'BROKEN' || dayObj.status === 'EMPTY' || !dayObj.storyIds?.length) return;

    const token = activeToken;
    if (playClickSe) startSe(1002);
    try {
        await playStory(dayObj.storyIds, {
            title: `Scene0 ${reel.label} DAY.${dayObj.day}`,
            allowSave: false,
        });
    } catch (err) {
        console.warn('[scene0] story playback error:', err);
    }
    if (token !== activeToken) return;

    markScene0DayCleared(dayObj.webFilmNo, dayObj.day);
    startBgm(SCENE0_BGM);

    afterVm = buildAfterFilm1ViewModel(cachedCatalog);
    if (!afterVm.progress.unlockAll && afterVm.latestUnlockedDay !== null) {
        selectedReelKey = afterVm.activeFilmKey;
    }
    renderFilmShelf(root);
    renderRecollectionButton(root);
    renderActiveFilmStrip(root);
}

function bindFilmStripDrag(root) {
    const viewport = root.querySelector('#scene0FilmStripViewport');
    if (!viewport) return;

    let dragging = false;
    let dragged = false;
    let startClientX = 0;
    let startOffsetX = 0;
    let currentOffsetX = 0;

    viewport.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || isSwitchingFilm) return;
        if (stripSlots.length <= 1) return;

        dragging = true;
        dragged = false;
        startClientX = e.clientX;
        startOffsetX = getTrackOffsetForDay(centeredSlotIndex);
        currentOffsetX = startOffsetX;
        viewport.setPointerCapture?.(e.pointerId);
    });

    viewport.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        if (!stripSlots.length) return;

        const dx = (e.clientX - startClientX) / getStageScale();
        if (!dragged && Math.abs(dx) < 6) return;
        dragged = true;

        const minOffset = getTrackOffsetForDay(stripSlots.length - 1) - 40;
        const maxOffset = getTrackOffsetForDay(0) + 40;
        currentOffsetX = Math.max(minOffset, Math.min(maxOffset, startOffsetX + dx));

        const track = root.querySelector('#scene0FilmStripTrack');
        if (track) {
            track.style.transition = 'none';
            track.style.transform = `translateX(${currentOffsetX}px)`;
        }

        // ScenarioPageView::update(): monitor only advances when crossing prev/next non-empty day
        // past +-1px of frame center (455 / 457), playing SE #3 (1004_adv_word_hca.hca).
        let changed = false;
        while (true) {
            const prevIdx = findAdjacentNonEmptySlot(selectedDayIndex, -1);
            const nextIdx = findAdjacentNonEmptySlot(selectedDayIndex, 1);
            if (prevIdx >= 0 && currentOffsetX > getTrackOffsetForDay(prevIdx) - 1) {
                selectedDayIndex = prevIdx;
                changed = true;
            } else if (nextIdx >= 0 && currentOffsetX < getTrackOffsetForDay(nextIdx) + 1) {
                selectedDayIndex = nextIdx;
                changed = true;
            } else {
                break;
            }
        }
        if (changed) {
            startSe(1004);
            selectDay(root, selectedDayIndex, { skipTransform: true });
        }
    });

    const endDrag = (e) => {
        if (!dragging) return;
        dragging = false;
        viewport.releasePointerCapture?.(e.pointerId);
        if (dragged) {
            const snapIdx = Math.max(
                0,
                Math.min(
                    stripSlots.length - 1,
                    Math.round((NATIVE_FRAME_CENTER_X - currentOffsetX) / NATIVE_CELL_STEP_X - PADDING_LEFT_COUNT)
                )
            );
            centeredSlotIndex = snapIdx;
            const track = root.querySelector('#scene0FilmStripTrack');
            if (track) {
                track.style.transition = 'transform 220ms cubic-bezier(0.22, 0.8, 0.25, 1)';
                track.style.transform = `translateX(${getTrackOffsetForDay(snapIdx)}px)`;
            }
            // ScenarioPageView::fittingFilm(): empty day keeps monitor unchanged with no SE;
            // snapping onto a different non-empty day plays SE #3 (1004) and updates monitor.
            if (stripSlots[snapIdx]?.status !== 'EMPTY' && snapIdx !== selectedDayIndex) {
                startSe(1004);
                selectDay(root, snapIdx, { skipTransform: true });
            }
        }
    };

    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
}

function bindAfterEvents(root) {
    if (afterBoundRoot === root) return;
    afterBoundRoot = root;

    bindFilmStripDrag(root);

    root.querySelector('#scene0DayPrevBtn')?.addEventListener('click', () => {
        if (isSwitchingFilm) return;
        const prevIdx = findAdjacentNonEmptySlot(selectedDayIndex, -1);
        if (prevIdx >= 0) selectDay(root, prevIdx);
    });
    root.querySelector('#scene0DayNextBtn')?.addEventListener('click', () => {
        if (isSwitchingFilm) return;
        const nextIdx = findAdjacentNonEmptySlot(selectedDayIndex, 1);
        if (nextIdx >= 0) selectDay(root, nextIdx);
    });

    root.querySelector('#scene0PlaybackBtn')?.addEventListener('click', () => {
        launchSelectedDayStory(root);
    });

    // Native ScenarioPageMonitor::checkTap() also allows tapping the monitor when unreleased
    root.querySelector('#scene0MonitorPanel')?.addEventListener('click', (e) => {
        if (e.target.closest('#scene0PlaybackBtn')) return;
        const dayObj = stripSlots[selectedDayIndex];
        if (dayObj && dayObj.status === 'NEW') {
            launchSelectedDayStory(root, { playClickSe: true });
        }
    });

    root.querySelector('#scene0RecollectionBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        openRecollectionPopup();
    });

    root.querySelector('#changeStoryAllListBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive() || isSwitchingFilm) return;
        openStoryListOverlay(root);
    });

    root.querySelector('#returnStoryListBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        closeStoryListOverlay(root);
    });

    // Native ScenarioChartView::onTapIn() — any tap dismisses open check tooltip cleanly
    const overlay = root.querySelector('#scene0StoryListOverlay');
    overlay?.addEventListener('pointerdown', () => {
        if (chartTooltipOpen) {
            hideChartExplainTooltip(root);
            chartDismissedOnPointerDown = true;
            setTimeout(() => { chartDismissedOnPointerDown = false; }, 250);
        }
    }, true);
}

export async function enterScene0StoryAfter({ onReveal } = {}) {
    const token = ++activeToken;
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    const root = document.getElementById('Scene0StorySelectAfterFilm1');
    if (!root) return;

    prepareBgm(SCENE0_BGM);
    const [catalog, sprites] = await Promise.all([
        loadScene0Catalog(),
        loadScene0NativeSprites(),
        ensureScene0ImageNativeBase(),
        preloadSe(SCENE0_REEL1_SE),
        preloadSe(SCENE0_REEL2_SE),
    ]);
    if (token !== activeToken) return;
    cachedCatalog = catalog;
    spriteMap = sprites;

    startBgm(SCENE0_BGM, { crossfadeMs: 1500 }).catch(() => {});
    await preloadBg(SCENE0_STORY_BG_AFTER).catch(() => {});
    if (token !== activeToken) return;
    document.body.classList.remove('connecting');
    await changeBg(SCENE0_STORY_BG_AFTER, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch(() => {});
    if (token !== activeToken) return;

    afterVm = buildAfterFilm1ViewModel(catalog);
    selectedReelKey = afterVm.activeFilmKey;

    bindAfterEvents(root);
    resetFilmSwitchVisuals(root);
    applyStaticStageSprites(root);
    closeStoryListOverlay(root);
    renderFilmShelf(root);
    renderRecollectionButton(root);
    renderActiveFilmStrip(root);
    await onReveal?.();
}

export function leaveScene0StoryAfter() {
    activeToken++;
    transitionToken++;
    stopRollingReelTimer();
    closeRecollectionPopup();
    const root = document.getElementById('Scene0StorySelectAfterFilm1');
    if (root) {
        resetFilmSwitchVisuals(root);
        closeStoryListOverlay(root);
    }
    if (isStoryPlaying()) stopStoryPlayer();
}
