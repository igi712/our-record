// magica/js/scene0-top.js — Scene0 Top Hub (#/Scene0Top).

import { magicaUrl } from './paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { prepareBgm, startBgm, stopBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { playUsmMovie, stopUsmMovie, isUsmMoviePlaying } from './engine/usm-player.js';
import { isDragScrollActive } from './engine/common-events.js';
import {
    SCENE0_BGM,
    SCENE0_OP_MOVIE,
    SCENE0_TOP_BG_BEFORE,
    SCENE0_TOP_BG_AFTER,
    loadScene0Catalog,
    hasWatchedScene0Op,
    markWatchedScene0Op,
    isScene0Film1Cleared,
    isScene0UnlockAll,
    setScene0UnlockAll,
    resetScene0Progress,
} from './scene0-state.js';

let activeToken = 0;
let boundRoot = null;
let cachedCatalog = null;
let activeTutorialEl = null;

function closeTutorialPopup() {
    if (activeTutorialEl) {
        activeTutorialEl.remove();
        activeTutorialEl = null;
    }
}

function openTutorialPopup() {
    closeTutorialPopup();
    const slides = ['navi_01.png', 'navi_02_a.png', 'navi_03_a.png'];
    let idx = 0;

    // Verbatim PopupClass({ popupType: 'tutorial' }) + TutorialNavi.html structure
    const curtain = document.createElement('div');
    curtain.className = 'scene0PopupCurtain popupContent tutorial';

    const inner = document.createElement('div');
    inner.className = 'popupInner';
    inner.innerHTML = `
        <span class="closeDefault se_cancel popupCloseBtn TE" role="button" tabindex="0" aria-label="Close"></span>
        <div id="naviCarousel" class="show">
            <div class="arrow right se_tabs" role="button" tabindex="0" aria-label="Next"></div>
            <div class="arrow left hide se_tabs" role="button" tabindex="0" aria-label="Previous"></div>
            <div class="imgWrap"></div>
            <div class="indicatorWrap"></div>
        </div>
    `;

    const imgWrap = inner.querySelector('.imgWrap');
    const indicatorWrap = inner.querySelector('.indicatorWrap');
    const prevBtn = inner.querySelector('.arrow.left');
    const nextBtn = inner.querySelector('.arrow.right');

    imgWrap.style.width = `${slides.length * 1024}px`;
    const dotEls = slides.map((file, i) => {
        const elm = document.createElement('div');
        elm.className = 'elm';
        elm.innerHTML = `<img src="${magicaUrl(`resource/image_web/page/quest/scene0/top/${file}`)}" alt="How to Play ${i + 1}">`;
        imgWrap.appendChild(elm);

        const dot = document.createElement('span');
        dot.className = 'indiIcon';
        dot.addEventListener('click', () => {
            idx = i;
            renderSlide();
        });
        indicatorWrap.appendChild(dot);
        return dot;
    });

    function renderSlide() {
        imgWrap.style.transform = `translateX(${-idx * 1024}px)`;
        prevBtn.classList.toggle('hide', idx === 0);
        nextBtn.classList.toggle('hide', idx === slides.length - 1);
        dotEls.forEach((d, i) => d.classList.toggle('on', i === idx));
    }

    prevBtn.addEventListener('click', () => {
        if (idx > 0) {
            idx--;
            renderSlide();
        }
    });
    nextBtn.addEventListener('click', () => {
        if (idx < slides.length - 1) {
            idx++;
            renderSlide();
        }
    });
    inner.querySelector('.closeDefault')?.addEventListener('click', closeTutorialPopup);
    curtain.addEventListener('click', (e) => {
        if (e.target === curtain) closeTutorialPopup();
    });

    curtain.appendChild(inner);
    const mountTarget = document.getElementById('ui-layer') || document.body;
    mountTarget.appendChild(curtain);
    activeTutorialEl = curtain;
    renderSlide();
}

async function playScene0OpeningMovie(token, { fadeInMs } = {}) {
    stopBgm();
    try {
        await playUsmMovie(SCENE0_OP_MOVIE, { skipMode: 'button', ...(typeof fadeInMs === 'number' ? { fadeInMs } : {}) });
    } catch (err) {
        console.warn('[scene0] OP movie playback skipped/failed:', err);
    }
    if (token !== activeToken) return false;
    return true;
}

function applyTopVisualState(root, catalog, { skipBg = false } = {}) {
    if (!root || !catalog) return null;
    const afterFilm1 = isScene0Film1Cleared(catalog);
    const unlockAll = isScene0UnlockAll();

    root.classList.toggle('AfterFilm1', afterFilm1);
    root.classList.toggle('BeforeFilm1', !afterFilm1);

    const toggleBtn = root.querySelector('#scene0UnlockToggleBtn');
    if (toggleBtn) {
        toggleBtn.textContent = unlockAll ? 'UNLOCK: ON' : 'UNLOCK: OFF';
        toggleBtn.classList.toggle('active', unlockAll);
    }

    const bgDef = afterFilm1 ? SCENE0_TOP_BG_AFTER : SCENE0_TOP_BG_BEFORE;
    if (!skipBg) {
        changeBg(bgDef).catch((err) => console.warn('[scene0] top BG load failed:', err));
    }
    return bgDef;
}

function bindTopEvents(root) {
    if (boundRoot === root) return;
    boundRoot = root;

    root.querySelector('#mainStoryBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        const afterFilm1 = cachedCatalog ? isScene0Film1Cleared(cachedCatalog) : false;
        window.location.hash = afterFilm1
            ? '#/Scene0StorySelectAfterFilm1'
            : '#/Scene0StorySelectBeforeFilm1';
    });

    root.querySelector('#battleBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        window.location.hash = '#/Scene0BattleSelect';
    });

    root.querySelector('#sideStoryBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        window.location.hash = '#/Scene0SideStorySelect';
    });

    root.querySelector('#helpBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        openTutorialPopup();
    });

    root.querySelector('#movieBtn')?.addEventListener('click', async (e) => {
        e.preventDefault();
        if (isDragScrollActive() || isUsmMoviePlaying()) return;
        const token = activeToken;
        const ok = await playScene0OpeningMovie(token);
        if (ok) startBgm(SCENE0_BGM);
    });

    root.querySelector('#scene0UnlockToggleBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        const next = !isScene0UnlockAll();
        setScene0UnlockAll(next);
        applyTopVisualState(root, cachedCatalog);
    });

    root.querySelector('#scene0ResetProgressBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        resetScene0Progress();
        applyTopVisualState(root, cachedCatalog);
    });
}

export async function enterScene0Top({ onReveal } = {}) {
    const token = ++activeToken;
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    const root = document.getElementById('Scene0Top');
    if (!root) return;

    prepareBgm(SCENE0_BGM);
    const catalogPromise = loadScene0Catalog();

    if (!hasWatchedScene0Op()) {
        markWatchedScene0Op();
        // Hide connecting spinner and play OP immediately before revealing Scene0Top / GlobalMenu.
        document.body.classList.remove('connecting');
        const ok = await playScene0OpeningMovie(token, { fadeInMs: 0 });
        if (!ok || token !== activeToken) return;
        document.body.classList.add('connecting');
    }

    const catalog = await catalogPromise;
    if (token !== activeToken) return;
    cachedCatalog = catalog;

    bindTopEvents(root);
    const bgDef = applyTopVisualState(root, catalog, { skipBg: true });

    // Start the 1500ms BGM crossfade alongside BG preload/crossfade (matching MainQuest/StoryCollection).
    startBgm(SCENE0_BGM, { crossfadeMs: 1500 }).catch(() => {});
    if (bgDef) {
        await preloadBg(bgDef).catch((err) => console.warn('[scene0] top BG preload failed:', err));
        if (token !== activeToken) return;
        document.body.classList.remove('connecting');
        await changeBg(bgDef, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true })
            .catch((err) => console.warn('[scene0] top BG load failed:', err));
        if (token !== activeToken) return;
    }

    await onReveal?.();
}

export function leaveScene0Top() {
    activeToken++;
    closeTutorialPopup();
    if (isUsmMoviePlaying()) {
        stopUsmMovie({ fadeMs: 0 }).catch(() => {});
    }
}
