// magica/js/story/story-player.js — Magia Record ADV Story Stage & Turn Sequencer (Step 6).
//
// Manages the viewport-clipped 1024 x viewH Story Stage, PIXI Story BG, Live2D/sprite
// characters, `item` overlays, Cocos armatures/effects, chapter cards, `.usm` movies,
// curtain transitions, dialogue/narration/AV rendering, audio/lip-sync,
// HUD (`LOG`, `AUTO`, `PAUSE`, `SKIP`), Backlog modal, and branching (`select`/`changeGroup`).

import { magicaUrl } from '../paths.js';
import { getPlayerName, setPlayerName } from '../popups.js';
import { setBgVisible } from '../engine/bg.js';
import { setTapEffectSuppressed } from '../engine/common-events.js';
import { playUsmMovie, stopUsmMovie, isUsmMoviePlaying, resolveMovieBase } from '../engine/usm-player.js';
import { setBackgroundActivity } from '../engine/background-runtime.js';
import { preloadStory, resolveStoryResourceBase } from './story-loader.js';
import {
    showStoryLoading,
    hideStoryLoading,
    showStoryExitCurtain,
    fadeOutStoryExitCurtain
} from './story-loading.js';
import {
    startTypewriter,
    startNarrationReveal,
    parseStoryTextWithDirectives,
    renderStoryTokens,
    resolveStoryColor
} from './story-text.js';
import { createStoryCharaManager } from './story-chara.js';
import { createStoryAudioManager } from './story-audio.js';
import { createStoryItemManager } from './story-items.js';
import { createStoryEffectsManager } from './story-effects.js';

const WORLD_W = 1024;
const HOME16_H = 576;
const DEFAULT_FADE_MS = 400;
const ROLL_FADE_MS = 400;
const FAST_FADE_MS = 200;
const BG_CROSSFADE_MS = 500;
const BG_CAMERA_PAN_MS = 420;
const BG_EXIT_WITCH_SPACE_MS = 1600;
const EXIT_WITCH_SPACE_GRID = 50;
const EXIT_WITCH_SPACE_WAVES = 5;
const EXIT_WITCH_SPACE_AMPLITUDE = 12.0;
const CHARA_POST_BG_CROSSFADE_DELAY_MS = 200;
const CHARA_POST_FADEOUT_DELAY_MS = 100;
const CHARA_PRE_DIALOGUE_LEAD_MS = 150;
const NARRATION_POST_FADEOUT_DELAY_MS = 250;
const NARRATION_TEXT_FADEOUT_MS = 80;
const DIALOGUE_PRE_TYPE_DELAY_MS = 100;
const DIALOGUE_ARROW_DELAY_MS = 133;
const NARRATION_FADE_MS = 500;
const DEFAULT_NARRATION_COVER_OPACITY = 185;
const NARRATION_VIGNETTE_URL = magicaUrl('resource/image_native/story/narration.png');
const STORY_CHOICES_STORAGE_KEY = 'mrStorySelectedChoices';
const STORY_AUTO_MODE_STORAGE_KEY = 'mrStoryAutoMode';
const STORY_BOOKMARK_STORAGE_KEY = 'mrStoryBookmark';

export function getStoryBookmark() {
    try {
        const raw = localStorage.getItem(STORY_BOOKMARK_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.storyIds) || parsed.storyIds.length === 0) return null;
        return {
            storyIds: parsed.storyIds.map(String).filter(Boolean),
            partIndex: Math.max(0, Math.floor(Number(parsed.partIndex) || 0)),
            turnIndex: Math.max(0, Math.floor(Number(parsed.turnIndex) || 0)),
            groupKey: typeof parsed.groupKey === 'string' && parsed.groupKey ? parsed.groupKey : 'group_1'
        };
    } catch {
        return null;
    }
}

export function saveStoryBookmark(bookmark) {
    if (!bookmark || !Array.isArray(bookmark.storyIds) || bookmark.storyIds.length === 0) return;
    try {
        localStorage.setItem(STORY_BOOKMARK_STORAGE_KEY, JSON.stringify({
            storyIds: bookmark.storyIds.map(String).filter(Boolean),
            partIndex: Math.max(0, Math.floor(Number(bookmark.partIndex) || 0)),
            turnIndex: Math.max(0, Math.floor(Number(bookmark.turnIndex) || 0)),
            groupKey: typeof bookmark.groupKey === 'string' && bookmark.groupKey ? bookmark.groupKey : 'group_1'
        }));
    } catch {}
}

export function clearStoryBookmark() {
    try {
        localStorage.removeItem(STORY_BOOKMARK_STORAGE_KEY);
    } catch {}
}

let persistedAutoMode = false;

function loadAutoMode() {
    try {
        let raw = localStorage.getItem(STORY_AUTO_MODE_STORAGE_KEY);
        if (raw === null) {
            // Carry forward the previous session-only preference once.
            raw = sessionStorage.getItem(STORY_AUTO_MODE_STORAGE_KEY);
            if (raw !== null) {
                localStorage.setItem(STORY_AUTO_MODE_STORAGE_KEY, raw);
            }
        }
        if (raw !== null) {
            persistedAutoMode = raw === '1';
        }
    } catch {}
    return persistedAutoMode;
}

function saveAutoMode(enabled) {
    persistedAutoMode = !!enabled;
    try {
        localStorage.setItem(STORY_AUTO_MODE_STORAGE_KEY, persistedAutoMode ? '1' : '0');
    } catch {}
}

function loadSelectedChoiceIds() {
    try {
        const raw = localStorage.getItem(STORY_CHOICES_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr.map(Number).filter(Number.isFinite) : []);
    } catch {
        return new Set();
    }
}

function saveSelectedChoiceId(altId) {
    const id = Number(altId);
    if (!Number.isFinite(id)) return;
    try {
        const set = loadSelectedChoiceIds();
        set.add(id);
        localStorage.setItem(STORY_CHOICES_STORAGE_KEY, JSON.stringify([...set]));
    } catch {}
}

const BLACK_BG_KEYWORDS = new Set([
    'black',
    'balck',
    'blaxk',
    'bllack',
    'blac[textred:k]',
    'blackframe',
    'narration'
]);

let activeSession = null;

// The overlay is integer-bounded (floor/ceil) and unscaled; only the 1024 x viewH UI/text stages get
// transform: scale(). Full-bleed BG/vignette/cover/curtain layers must live directly in the overlay
// (inset: 0) and dim via rgba() background-color, never opacity < 1: with fractional scale in
// pillarboxed windows, Chromium rounds a scaled/opacity layer's GPU quad edge differently and leaves
// an undimmed 1px fringe.
function syncStageBounds(overlayEl, scaledStages) {
    if (!overlayEl) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        overlayEl.style.left = `${Math.floor(camera.x)}px`;
        overlayEl.style.top = `${Math.floor(camera.y)}px`;
        overlayEl.style.width = `${Math.ceil(vp.viewW * scale)}px`;
        overlayEl.style.height = `${Math.ceil(vp.viewH * scale)}px`;
        for (const el of scaledStages) {
            if (!el) continue;
            el.style.width = `${vp.viewW}px`;
            el.style.height = `${vp.viewH}px`;
            el.style.transform = `scale(${scale})`;
        }
    } else {
        const w = window.innerWidth || 1024;
        const h = window.innerHeight || 576;
        const scale = Math.min(w / 1024, h / 576);
        overlayEl.style.left = '0px';
        overlayEl.style.top = '0px';
        overlayEl.style.width = '100vw';
        overlayEl.style.height = '100vh';
        for (const el of scaledStages) {
            if (!el) continue;
            el.style.width = '1024px';
            el.style.height = '576px';
            el.style.transform = `scale(${scale})`;
        }
    }
}

function attachDragScroll(scrollEl) {
    if (!scrollEl) return;
    let pointerDown = false;
    let dragging = false;
    let startY = 0;
    let startScrollTop = 0;

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        pointerDown = true;
        dragging = false;
        startY = e.clientY;
        startScrollTop = scrollEl.scrollTop;
    });
    scrollEl.addEventListener('pointermove', (e) => {
        if (!pointerDown) return;
        const dy = e.clientY - startY;
        if (!dragging && Math.abs(dy) > 4) {
            dragging = true;
            scrollEl.style.cursor = 'grabbing';
        }
        if (dragging) {
            const scale = window.cameraContainer?.scale?.x || 1;
            scrollEl.scrollTop = startScrollTop - dy / scale;
        }
    });
    const endDrag = () => {
        pointerDown = false;
        dragging = false;
        scrollEl.style.cursor = 'grab';
    };
    scrollEl.addEventListener('pointerup', endDrag);
    scrollEl.addEventListener('pointercancel', endDrag);
    scrollEl.addEventListener('pointerleave', endDrag);
}

function createStageDom({
    onSkipClick,
    onLogClick,
    onAutoClick,
    onPauseClick,
    onLogClose,
    onPauseResume,
    onPauseExit
}) {
    const overlay = document.createElement('div');
    overlay.id = 'storyPlayerOverlay';
    overlay.setAttribute('aria-label', 'Story playback');

    const turnEffectLayer = document.createElement('div');
    turnEffectLayer.className = 'storyTurnEffectLayer';

    const narrationBg = document.createElement('div');
    narrationBg.className = 'storyNarrationBg';

    const fnarrationCover = document.createElement('div');
    fnarrationCover.className = 'storyFnarrationCover';

    const narrationCover = document.createElement('div');
    narrationCover.className = 'storyNarrationCover';

    // Scaled 1024 x viewH UI stage for dialogue, narration, Fnarration, AV subtitles & choices
    const stage = document.createElement('div');
    stage.className = 'storyStage';

    const dialogueLayer = document.createElement('div');
    dialogueLayer.className = 'storyDialogueLayer';

    const narrationWrap = document.createElement('div');
    narrationWrap.className = 'storyNarrationWrap';
    const narrationText = document.createElement('div');
    narrationText.className = 'storyNarrationText';
    narrationWrap.appendChild(narrationText);

    const fnarrationBox = document.createElement('div');
    fnarrationBox.className = 'storyFnarrationBox';
    const fnarrationText = document.createElement('div');
    fnarrationText.className = 'storyFnarrationText';
    fnarrationBox.appendChild(fnarrationText);

    const speechBox = document.createElement('div');
    speechBox.className = 'storySpeechBox pos-left has-name';

    const speakerName = document.createElement('div');
    speakerName.className = 'storySpeakerName';

    const speechText = document.createElement('div');
    speechText.className = 'storySpeechText';

    const nextIndicator = document.createElement('div');
    nextIndicator.className = 'storyNextIndicator';
    const nextShadow = document.createElement('div');
    nextShadow.className = 'storyNextShadow';
    const nextArrow = document.createElement('div');
    nextArrow.className = 'storyNextArrow';
    nextIndicator.appendChild(nextShadow);
    nextIndicator.appendChild(nextArrow);

    speechBox.appendChild(speakerName);
    speechBox.appendChild(speechText);
    speechBox.appendChild(nextIndicator);

    const avBox = document.createElement('div');
    avBox.className = 'storyAvBox';
    const avInner = document.createElement('div');
    avInner.className = 'storyAvInner';
    const avName = document.createElement('div');
    avName.className = 'storyAvName';
    const avTextWrap = document.createElement('div');
    avTextWrap.className = 'storyAvTextWrap';
    const avText = document.createElement('div');
    avText.className = 'storyAvText';
    const avNextIndicator = document.createElement('div');
    avNextIndicator.className = 'storyNextIndicator';
    const avNextShadow = document.createElement('div');
    avNextShadow.className = 'storyNextShadow';
    const avNextArrow = document.createElement('div');
    avNextArrow.className = 'storyNextArrow';
    avNextIndicator.appendChild(avNextShadow);
    avNextIndicator.appendChild(avNextArrow);
    avTextWrap.appendChild(avText);
    avTextWrap.appendChild(avNextIndicator);
    avInner.appendChild(avName);
    avInner.appendChild(avTextWrap);
    avBox.appendChild(avInner);

    const selectOverlay = document.createElement('div');
    selectOverlay.className = 'storySelectOverlay';

    dialogueLayer.appendChild(speechBox);
    dialogueLayer.appendChild(avBox);
    stage.appendChild(dialogueLayer);
    stage.appendChild(selectOverlay);

    // Scaled 1024 x viewH narration stage (native LayoutOrder = 14, above flash at 10 & dialogue at 8)
    const narrationStage = document.createElement('div');
    narrationStage.className = 'storyNarrationStage';
    narrationStage.appendChild(narrationWrap);
    narrationStage.appendChild(fnarrationBox);

    // Scaled 1024 x viewH stage for front items (`messageFront`, `top`, `anchor: "skip"`)
    const frontItemStage = document.createElement('div');
    frontItemStage.className = 'storyFrontItemStage';
    const frontItemLayer = document.createElement('div');
    frontItemLayer.className = 'storyFrontItemLayer';
    frontItemStage.appendChild(frontItemLayer);

    // Full-bleed flash overlay (`flashEffect`)
    const flashLayer = document.createElement('div');
    flashLayer.className = 'storyFlashLayer';

    // Full-bleed transition curtain (above dialogue/items/flash, below HUD)
    const curtain = document.createElement('div');
    curtain.className = 'storyCurtain';

    // Scaled 1024 x viewH faction logo curtain stage (native scale 1.0, fixed-center clip wipes)
    const curtainLogoStage = document.createElement('div');
    curtainLogoStage.className = 'storyCurtainLogoStage';

    // Scaled 1024 x viewH HUD stage (stays visible above fade curtains)
    const hudStage = document.createElement('div');
    hudStage.className = 'storyHudStage';

    const hudLayer = document.createElement('div');
    hudLayer.className = 'storyHudLayer';

    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.className = 'storySkipBtn se_decide';
    skipBtn.setAttribute('aria-label', 'Skip story');
    skipBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onSkipClick();
    });

    const logBtn = document.createElement('button');
    logBtn.type = 'button';
    logBtn.className = 'storyHudCircleBtn storyLogBtn se_decide';
    logBtn.setAttribute('aria-label', 'Story backlog');
    logBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onLogClick();
    });

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'storyHudCircleBtn storyAutoBtn se_decide';
    autoBtn.setAttribute('aria-label', 'Toggle auto advance');
    autoBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onAutoClick();
    });

    const pauseBtn = document.createElement('button');
    pauseBtn.type = 'button';
    pauseBtn.className = 'storyHudCircleBtn storyPauseBtn se_decide';
    pauseBtn.setAttribute('aria-label', 'Pause story');
    pauseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseClick();
    });

    hudLayer.appendChild(skipBtn);
    hudLayer.appendChild(logBtn);
    hudLayer.appendChild(autoBtn);
    hudLayer.appendChild(pauseBtn);
    hudStage.appendChild(hudLayer);

    // Backlog (`LOG`) modal
    const logOverlay = document.createElement('div');
    logOverlay.className = 'storyLogOverlay';
    logOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target === logOverlay) onLogClose();
    });
    const logStage = document.createElement('div');
    logStage.className = 'storyLogStage';
    const logScroll = document.createElement('div');
    logScroll.className = 'storyLogScroll';
    attachDragScroll(logScroll);
    const logCloseBtn = document.createElement('button');
    logCloseBtn.type = 'button';
    logCloseBtn.className = 'storyLogCloseBtn se_cancel';
    logCloseBtn.setAttribute('aria-label', 'Close backlog');
    logCloseBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onLogClose();
    });
    logStage.appendChild(logScroll);
    logStage.appendChild(logCloseBtn);
    logOverlay.appendChild(logStage);

    // Pause dialog (`PAUSE`) modal — native Magia Record popup frame (bg_popup + title ribbon + b_white buttons)
    const pauseOverlay = document.createElement('div');
    pauseOverlay.className = 'storyPauseOverlay';
    pauseOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target === pauseOverlay) onPauseResume();
    });
    const pauseStage = document.createElement('div');
    pauseStage.className = 'storyPauseStage';
    const pauseCard = document.createElement('div');
    pauseCard.className = 'storyPauseCard';
    const pauseTitle = document.createElement('h3');
    pauseTitle.className = 'storyPauseTitle';
    pauseTitle.textContent = 'Pause Story';
    const pauseMsg = document.createElement('div');
    pauseMsg.className = 'storyPauseMsg';
    pauseMsg.innerHTML = 'Pause watching this story?<br>Next time, you can resume from where you left off.<br>*If saved data already exists, it will be overwritten.';
    const pauseActions = document.createElement('div');
    pauseActions.className = 'storyPauseActions';
    const pauseResumeBtn = document.createElement('button');
    pauseResumeBtn.type = 'button';
    pauseResumeBtn.className = 'storyPauseActionBtn storyPauseNoBtn se_cancel';
    pauseResumeBtn.textContent = 'No';
    pauseResumeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseResume();
    });
    const pauseExitBtn = document.createElement('button');
    pauseExitBtn.type = 'button';
    pauseExitBtn.className = 'storyPauseActionBtn storyPauseYesBtn se_decide';
    pauseExitBtn.textContent = 'Yes';
    pauseExitBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        onPauseExit();
    });
    pauseActions.appendChild(pauseResumeBtn);
    pauseActions.appendChild(pauseExitBtn);
    pauseCard.appendChild(pauseTitle);
    pauseCard.appendChild(pauseMsg);
    pauseCard.appendChild(pauseActions);
    pauseStage.appendChild(pauseCard);
    pauseOverlay.appendChild(pauseStage);

    const tapLayer = document.createElement('div');
    tapLayer.className = 'storyTapLayer';
    hudStage.appendChild(tapLayer);

    // Player Name Input (`inputText`) modal
    const inputOverlay = document.createElement('div');
    inputOverlay.className = 'storyInputOverlay';
    inputOverlay.addEventListener('click', (e) => {
        e.stopPropagation();
    });
    const inputStage = document.createElement('div');
    inputStage.className = 'storyInputStage';
    const inputCard = document.createElement('form');
    inputCard.className = 'storyInputCard';
    const inputTitle = document.createElement('h3');
    inputTitle.className = 'storyInputTitle';
    inputTitle.textContent = 'Enter your name';
    const inputField = document.createElement('input');
    inputField.type = 'text';
    inputField.className = 'storyInputField';
    inputField.maxLength = 8;
    const inputSubmitBtn = document.createElement('button');
    inputSubmitBtn.type = 'submit';
    inputSubmitBtn.className = 'storyInputSubmitBtn se_decide';
    inputSubmitBtn.textContent = 'Confirm';
    inputCard.appendChild(inputTitle);
    inputCard.appendChild(inputField);
    inputCard.appendChild(inputSubmitBtn);
    inputStage.appendChild(inputCard);
    inputOverlay.appendChild(inputStage);

    overlay.appendChild(turnEffectLayer);
    overlay.appendChild(stage);
    overlay.appendChild(flashLayer);
    overlay.appendChild(narrationBg);
    overlay.appendChild(fnarrationCover);
    overlay.appendChild(narrationCover);
    overlay.appendChild(narrationStage);
    overlay.appendChild(frontItemStage);
    overlay.appendChild(curtain);
    overlay.appendChild(curtainLogoStage);
    overlay.appendChild(hudStage);
    overlay.appendChild(logOverlay);
    overlay.appendChild(pauseOverlay);
    overlay.appendChild(inputOverlay);

    return {
        overlay,
        stage,
        narrationStage,
        frontItemStage,
        frontItemLayer,
        hudStage,
        tapLayer,
        turnEffectLayer,
        flashLayer,
        narrationWrap,
        narrationBg,
        fnarrationCover,
        narrationCover,
        narrationText,
        fnarrationBox,
        fnarrationText,
        speechBox,
        speakerName,
        speechText,
        nextIndicator,
        avBox,
        avName,
        avTextWrap,
        avText,
        avNextIndicator,
        selectOverlay,
        curtain,
        curtainLogoStage,
        activeCurtainLogo: null,
        skipBtn,
        logBtn,
        autoBtn,
        pauseBtn,
        logOverlay,
        logStage,
        logScroll,
        logCloseBtn,
        pauseOverlay,
        pauseStage,
        inputOverlay,
        inputStage,
        inputTitle,
        inputCard,
        inputField
    };
}

function waitMs(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        if (signal?.aborted) {
            resolve();
            return;
        }
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        const timer = setTimeout(() => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
}

function destroyPixiSlide(slide) {
    if (!slide || slide.destroyed) return;
    try { if (slide.parent) slide.parent.removeChild(slide); } catch {}
    try {
        if (slide.__mrIsSolidBg || slide.__mrBorrowedTexture) {
            slide.destroy({ children: true });
        } else {
            slide.destroy({ children: true, texture: true, baseTexture: true });
        }
    } catch {}
}

function clearPixiBg(bgContainer, bgState) {
    if (bgState) {
        bgState.loadToken++;
        bgState.fadeToken++;
        bgState.currentSpec = null;
        if (bgState.fadeRafId) {
            cancelAnimationFrame(bgState.fadeRafId);
            bgState.fadeRafId = 0;
        }
        if (bgState.fadeResolve) {
            const resolve = bgState.fadeResolve;
            bgState.fadeResolve = null;
            resolve();
        }
    }
    if (!bgContainer || bgContainer.destroyed) return;
    while (bgContainer.children.length > 0) {
        destroyPixiSlide(bgContainer.children[0]);
    }
}

function syncPixiBgLayout(bgContainer) {
    if (!bgContainer || bgContainer.destroyed) return;
    const viewH = window.VIEWPORT?.viewH || HOME16_H;
    for (const slide of bgContainer.children) {
        if (!slide || slide.destroyed) continue;
        if (slide.__mrIsSolidBg) {
            slide.clear();
            slide.beginFill(slide.__mrSolidColor ?? 0x000000);
            slide.drawRect(-2, -2, WORLD_W + 4, viewH + 4);
            slide.endFill();
        } else {
            slide.position.set(WORLD_W / 2, viewH / 2);
            const nw = slide.__mrNaturalW || WORLD_W;
            const nh = slide.__mrNaturalH || 768;
            slide.scale.set(Math.max(WORLD_W / nw, viewH / nh));
        }
    }
}

function loadBgImageFallback(url, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const onAbort = () => {
            img.src = '';
            reject(new DOMException('Aborted', 'AbortError'));
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        img.onload = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve(img);
        };
        img.onerror = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error(`BG load failed: ${url}`));
        };
        img.src = url;
    });
}

async function resolveBgSpec(bgName, assets, resourceBase, signal) {
    const raw = String(bgName || '').trim();
    if (!raw) return { kind: 'solid', color: 0x000000 };
    const lower = raw.toLowerCase();
    if (lower === 'white') return { kind: 'solid', color: 0xffffff };
    if (BLACK_BG_KEYWORDS.has(lower) || !/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        return { kind: 'solid', color: 0x000000 };
    }
    let img = assets?.bgs?.get(raw) || null;
    if (!img) {
        try {
            img = await loadBgImageFallback(`${resourceBase}/image_native/bg/story/${raw}`, signal);
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            img = null;
        }
    }
    return img ? { kind: 'image', img } : { kind: 'solid', color: 0x000000 };
}

async function applyPixiBackground(bgContainer, bgState, bgName, assets, resourceBase, { crossfade = false, cameraPan = false, exitWitchSpace = false, signal = null } = {}) {
    if (!bgContainer || bgContainer.destroyed) return { fadePromise: Promise.resolve() };
    const raw = String(bgName || '').trim();
    if (!raw) return { fadePromise: Promise.resolve() };

    const myLoadToken = ++bgState.loadToken;
    const lower = raw.toLowerCase();
    let slide;
    let nextSpec = null;

    if (lower === 'white' || BLACK_BG_KEYWORDS.has(lower)) {
        const g = new PIXI.Graphics();
        g.__mrIsSolidBg = true;
        g.__mrSolidColor = lower === 'white' ? 0xffffff : 0x000000;
        slide = g;
        nextSpec = { kind: 'solid', color: g.__mrSolidColor };
    } else if (!/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        console.warn(`[story-player] Unrecognized background keyword "${raw}", falling back to black`);
        const g = new PIXI.Graphics();
        g.__mrIsSolidBg = true;
        g.__mrSolidColor = 0x000000;
        slide = g;
        nextSpec = { kind: 'solid', color: 0x000000 };
    } else {
        let img = assets?.bgs?.get(raw) || null;
        if (!img) {
            console.warn(`[story-player] Background image not preloaded, loading fallback: ${raw}`);
            try {
                img = await loadBgImageFallback(`${resourceBase}/image_native/bg/story/${raw}`, signal);
            } catch (err) {
                if (err?.name === 'AbortError') return { fadePromise: Promise.resolve() };
                console.warn(`[story-player] Failed to load background image "${raw}":`, err?.message || err);
                img = null;
            }
        }
        if (myLoadToken !== bgState.loadToken || bgContainer.destroyed || signal?.aborted) {
            return { fadePromise: Promise.resolve() };
        }

        if (img) {
            // Not PIXI.Texture.from(img): that registers in PIXI's global BaseTextureCache, which
            // destroy({ texture: true, baseTexture: true }) would then corrupt for other users of img.
            const tex = new PIXI.Texture(new PIXI.BaseTexture(img));
            const sp = new PIXI.Sprite(tex);
            sp.anchor.set(0.5, 0.5);
            sp.__mrNaturalW = tex.width || img.naturalWidth || WORLD_W;
            sp.__mrNaturalH = tex.height || img.naturalHeight || 768;
            slide = sp;
            nextSpec = { kind: 'image', img };
        } else {
            const g = new PIXI.Graphics();
            g.__mrIsSolidBg = true;
            g.__mrSolidColor = 0x000000;
            slide = g;
            nextSpec = { kind: 'solid', color: 0x000000 };
        }
    }

    if ((crossfade || cameraPan || exitWitchSpace) && bgContainer.children.length > 0) {
        bgState.currentSpec = nextSpec;
        const myFadeToken = ++bgState.fadeToken;
        if (bgState.fadeRafId) {
            cancelAnimationFrame(bgState.fadeRafId);
            bgState.fadeRafId = 0;
        }
        if (bgState.fadeResolve) {
            const prevResolve = bgState.fadeResolve;
            bgState.fadeResolve = null;
            prevResolve();
        }
        // Keep only the most recent underlying slide during quick taps
        while (bgContainer.children.length > 1) {
            destroyPixiSlide(bgContainer.children[0]);
        }
        const prevSlide = bgContainer.children[0];
        if (prevSlide) {
            prevSlide.alpha = 1;
        }
        let wavePlane = null;
        let waveVertBuf = null;
        let waveOrigVerts = null;
        if (exitWitchSpace) {
            // Native StoryBgUnit::setBgChangeEffect("exitWitchSpace"):
            // New BG sits behind old BG; old BG fades out over 1.6s with
            // EaseOut(Waves3D(1.6s, Size(50,50), waves=5, amp=12.0), 2.0) in 3D perspective.
            slide.alpha = 1;
            bgContainer.addChildAt(slide, 0);
            if (prevSlide && !prevSlide.destroyed && !prevSlide.__mrIsSolidBg && prevSlide.texture && typeof PIXI !== 'undefined' && PIXI.SimplePlane) {
                try {
                    const plane = new PIXI.SimplePlane(prevSlide.texture, EXIT_WITCH_SPACE_GRID + 1, EXIT_WITCH_SPACE_GRID + 1);
                    const nw = prevSlide.__mrNaturalW || prevSlide.texture.width || WORLD_W;
                    const nh = prevSlide.__mrNaturalH || prevSlide.texture.height || 768;
                    plane.__mrNaturalW = nw;
                    plane.__mrNaturalH = nh;
                    plane.__mrBorrowedTexture = true;
                    plane.pivot.set(nw * 0.5, nh * 0.5);
                    plane.alpha = 1;
                    prevSlide.visible = false;
                    bgContainer.addChild(plane);
                    wavePlane = plane;
                    waveVertBuf = plane.geometry.getBuffer('aVertexPosition');
                    waveOrigVerts = waveVertBuf?.data ? new Float32Array(waveVertBuf.data) : null;
                } catch {
                    wavePlane = null;
                    waveVertBuf = null;
                    waveOrigVerts = null;
                    prevSlide.visible = true;
                }
            }
        } else {
            slide.alpha = 0;
            bgContainer.addChild(slide);
        }
        syncPixiBgLayout(bgContainer);

        const panOffset = cameraPan ? 90 : 0;
        const durMs = exitWitchSpace
            ? BG_EXIT_WITCH_SPACE_MS
            : (cameraPan ? BG_CAMERA_PAN_MS : BG_CROSSFADE_MS);
        if (cameraPan && !slide.__mrIsSolidBg) {
            slide.x = (WORLD_W / 2) + panOffset;
        }

        const fadePromise = new Promise((resolve) => {
            let done = false;
            const cleanupWavePlane = () => {
                if (wavePlane && !wavePlane.destroyed) {
                    destroyPixiSlide(wavePlane);
                }
                wavePlane = null;
                waveVertBuf = null;
                waveOrigVerts = null;
            };
            const finish = () => {
                if (done) return;
                done = true;
                cleanupWavePlane();
                if (!slide.destroyed && !slide.__mrIsSolidBg) slide.x = WORLD_W / 2;
                if (bgState.fadeResolve === finish) bgState.fadeResolve = null;
                if (signal) signal.removeEventListener('abort', onAbort);
                resolve();
            };
            const onAbort = () => {
                if (myFadeToken === bgState.fadeToken && bgState.fadeRafId) {
                    cancelAnimationFrame(bgState.fadeRafId);
                    bgState.fadeRafId = 0;
                }
                cleanupWavePlane();
                if (exitWitchSpace && prevSlide && !prevSlide.destroyed && prevSlide !== slide) {
                    destroyPixiSlide(prevSlide);
                }
                finish();
            };
            bgState.fadeResolve = finish;
            if (signal?.aborted) {
                onAbort();
                return;
            }
            if (signal) signal.addEventListener('abort', onAbort, { once: true });

            let start = 0;
            const step = (now) => {
                if (myFadeToken !== bgState.fadeToken || bgContainer.destroyed || slide.destroyed || signal?.aborted) {
                    finish();
                    return;
                }
                if (!start) start = now;
                const linear = Math.min(1, (now - start) / durMs);
                if (exitWitchSpace) {
                    if (wavePlane && !wavePlane.destroyed && waveVertBuf && waveOrigVerts) {
                        wavePlane.alpha = 1 - linear;
                        const viewH = window.VIEWPORT?.viewH || HOME16_H;
                        const zEye = viewH / 1.1566;
                        // Cocos EaseOut(rate=2.0): pow(t, 1 / 2.0) = sqrt(t); 5 waves * 2*PI = 10*PI
                        const phase = Math.sqrt(linear) * Math.PI * 2 * EXIT_WITCH_SPACE_WAVES;
                        const halfW = wavePlane.__mrNaturalW * 0.5;
                        const halfH = wavePlane.__mrNaturalH * 0.5;
                        const sc = wavePlane.scale.x || 1;
                        const data = waveVertBuf.data;
                        for (let k = 0; k < data.length; k += 2) {
                            const ox = waveOrigVerts[k];
                            const oy = waveOrigVerts[k + 1];
                            const vx = (WORLD_W * 0.5) + (ox - halfW) * sc;
                            const vy = (viewH * 0.5) + (oy - halfH) * sc;
                            // Cocos2d-x Waves3D::update (+Y up -> viewH - vy):
                            // v.z = sin(phase + (v.x + v.y) * 0.01) * 12.0
                            const z = Math.sin(phase + (vx + (viewH - vy)) * 0.01) * EXIT_WITCH_SPACE_AMPLITUDE;
                            const persp = zEye / (zEye - z);
                            data[k] = halfW + (ox - halfW) * persp;
                            data[k + 1] = halfH + (oy - halfH) * persp;
                        }
                        waveVertBuf.update();
                    } else if (prevSlide && !prevSlide.destroyed) {
                        prevSlide.alpha = 1 - linear;
                    }
                } else {
                    const eased = cameraPan ? Math.sin((linear * Math.PI) / 2) : linear;
                    slide.alpha = eased;
                    if (cameraPan) {
                        if (!slide.__mrIsSolidBg) slide.x = (WORLD_W / 2) + panOffset * (1 - eased);
                        if (prevSlide && !prevSlide.destroyed && !prevSlide.__mrIsSolidBg) {
                            prevSlide.x = (WORLD_W / 2) - panOffset * eased;
                        }
                    }
                }
                if (linear < 1) {
                    bgState.fadeRafId = requestAnimationFrame(step);
                } else {
                    bgState.fadeRafId = 0;
                    for (let i = bgContainer.children.length - 1; i >= 0; i -= 1) {
                        const ch = bgContainer.children[i];
                        if (ch !== slide) destroyPixiSlide(ch);
                    }
                    finish();
                }
            };
            bgState.fadeRafId = requestAnimationFrame(step);
        });
        return { fadePromise };
    }

    clearPixiBg(bgContainer, bgState);
    bgState.currentSpec = nextSpec;
    bgContainer.addChild(slide);
    syncPixiBgLayout(bgContainer);
    return { fadePromise: Promise.resolve() };
}

function clearCurtainLogos(dom) {
    if (!dom) return;
    if (dom.curtainLogoStage) {
        dom.curtainLogoStage.innerHTML = '';
    }
    dom.activeCurtainLogo = null;
}

function createCurtainLogoWrap(logoUrl) {
    const wrap = document.createElement('div');
    wrap.className = 'storyCurtainLogoWrap';
    const img = document.createElement('img');
    img.className = 'storyCurtainLogo';
    img.alt = '';
    img.draggable = false;
    img.src = logoUrl;
    wrap.appendChild(img);
    return wrap;
}

async function runCurtainTransition(dom, kind, customTimeSec, direction, { assets = null, resourceBase = '', effectsManager = null, signal = null } = {}) {
    if (!kind || signal?.aborted) return;
    const raw = String(kind).trim();
    const lower = raw.toLowerCase();
    const isWhite = lower.includes('white');
    const isFast = lower.includes('fast');
    const isRoll = lower.includes('roll');
    const isFilm = lower.includes('film');
    const logoMatch = raw.match(/logo_([a-z0-9]+)/i);
    const faction = logoMatch ? logoMatch[1].toLowerCase() : null;

    const durationMs = Number.isFinite(Number(customTimeSec)) && Number(customTimeSec) >= 0
        ? Math.round(Number(customTimeSec) * 1000)
        : (isFast ? FAST_FADE_MS : (isRoll ? ROLL_FADE_MS : DEFAULT_FADE_MS));

    dom.curtain.classList.toggle('white', isWhite);

    if (isFilm && effectsManager) {
        void effectsManager.playFilmCutTransition({ signal });
    }

    const preloadedLogo = faction ? assets?.logos?.get(faction) : null;
    const logoUrl = faction
        ? (preloadedLogo?.src || (resourceBase ? `${resourceBase}/image_native/effect/story/logo_${faction}.png` : ''))
        : '';

    // Native StoryTurnChangeUnit faction logo transitions (`rollInLogo_*`, `rollOutLogo_*`, `fadeInLogo_*`, `fadeOutLogo_*`):
    // Logos render at native 1.0 scale centered in 1024xviewH, clipped right-to-left while staying visually fixed.
    if (faction && logoUrl && dom.curtainLogoStage) {
        if (isRoll && direction === 'in') {
            clearCurtainLogos(dom);
            const logoWrap = createCurtainLogoWrap(logoUrl);
            logoWrap.style.opacity = '1';
            logoWrap.style.transition = 'none';
            logoWrap.style.clipPath = 'inset(0% 0% 0% 100%)';
            dom.curtainLogoStage.appendChild(logoWrap);
            dom.activeCurtainLogo = logoWrap;

            dom.curtain.classList.add('roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.curtain.style.transform = 'translateX(100%)';
            void dom.curtain.offsetWidth;
            void logoWrap.offsetWidth;

            dom.curtain.style.transitionProperty = 'transform';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            dom.curtain.style.transform = 'translateX(0%)';

            logoWrap.style.transition = `clip-path ${durationMs}ms linear`;
            logoWrap.style.clipPath = 'inset(0% 0% 0% 0%)';
            await waitMs(durationMs, signal);
            if (signal?.aborted) return;
            // Native setEffectRollInLogo built-in holdDelay = 0.2s
            await waitMs(200, signal);
            return;
        }

        if (isRoll && direction === 'out') {
            // Phase 1: 1.0s simultaneous right-to-left split wipe from previous logo (if any) into new logo
            const oldLogo = dom.activeCurtainLogo;
            const newLogo = createCurtainLogoWrap(logoUrl);
            newLogo.style.opacity = '1';
            newLogo.style.transition = 'none';
            newLogo.style.clipPath = 'inset(0% 0% 0% 100%)';
            dom.curtainLogoStage.appendChild(newLogo);
            dom.activeCurtainLogo = newLogo;

            dom.curtain.classList.add('roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.curtain.style.transform = 'translateX(0%)';
            void newLogo.offsetWidth;

            if (oldLogo) {
                oldLogo.style.transition = 'none';
                oldLogo.style.clipPath = 'inset(0% 0% 0% 0%)';
                void oldLogo.offsetWidth;
                oldLogo.style.transition = 'clip-path 1000ms linear';
                oldLogo.style.clipPath = 'inset(0% 100% 0% 0%)';
            }
            newLogo.style.transition = 'clip-path 1000ms linear';
            newLogo.style.clipPath = 'inset(0% 0% 0% 0%)';
            await waitMs(1000, signal);
            if (oldLogo && oldLogo.parentNode) oldLogo.parentNode.removeChild(oldLogo);
            if (signal?.aborted) return;

            // Phase 2: Native setEffectRollOutLogo built-in holdDelay = 0.8s
            await waitMs(800, signal);
            if (signal?.aborted) return;

            // Phase 3: Roll out new logo + curtain together right-to-left
            dom.curtain.style.transitionProperty = 'transform';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            dom.curtain.style.transform = 'translateX(-100%)';

            newLogo.style.transition = `clip-path ${durationMs}ms linear`;
            newLogo.style.clipPath = 'inset(0% 100% 0% 0%)';
            await waitMs(durationMs, signal);

            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '0';
            dom.curtain.style.transform = '';
            dom.curtain.classList.remove('roll-mode');
            clearCurtainLogos(dom);
            return;
        }

        if (!isRoll && direction === 'in') {
            clearCurtainLogos(dom);
            dom.curtain.classList.remove('roll-mode');
            dom.curtain.style.transform = '';
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'opacity';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            void dom.curtain.offsetWidth;
            dom.curtain.style.opacity = '1';
            await waitMs(durationMs, signal);
            if (signal?.aborted) return;

            const logoWrap = createCurtainLogoWrap(logoUrl);
            logoWrap.style.opacity = '0';
            logoWrap.style.transition = 'none';
            dom.curtainLogoStage.appendChild(logoWrap);
            dom.activeCurtainLogo = logoWrap;
            void logoWrap.offsetWidth;
            logoWrap.style.transition = 'opacity 400ms linear';
            logoWrap.style.opacity = '1';
            await waitMs(400, signal);
            if (signal?.aborted) return;
            await waitMs(200, signal);
            return;
        }

        if (!isRoll && direction === 'out') {
            // Native setEffectFadeOutLogo: fade out previous logo (if any) & fade in new logo (0.4s) -> hold 1.0s -> fade out logo (0.4s) -> fade out curtain
            const oldLogo = dom.activeCurtainLogo;
            const newLogo = createCurtainLogoWrap(logoUrl);
            newLogo.style.opacity = '0';
            newLogo.style.transition = 'none';
            dom.curtainLogoStage.appendChild(newLogo);
            dom.activeCurtainLogo = newLogo;
            void newLogo.offsetWidth;

            if (oldLogo) {
                oldLogo.style.transition = 'opacity 400ms linear';
                oldLogo.style.opacity = '0';
            }
            newLogo.style.transition = 'opacity 400ms linear';
            newLogo.style.opacity = '1';
            await waitMs(400, signal);
            if (oldLogo && oldLogo.parentNode) oldLogo.parentNode.removeChild(oldLogo);
            if (signal?.aborted) return;

            await waitMs(1000, signal);
            if (signal?.aborted) return;

            newLogo.style.transition = 'opacity 400ms linear';
            newLogo.style.opacity = '0';
            await waitMs(400, signal);
            clearCurtainLogos(dom);
            if (signal?.aborted) return;

            dom.curtain.classList.remove('roll-mode');
            dom.curtain.style.transform = '';
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transitionProperty = 'opacity';
            dom.curtain.style.transitionDuration = `${durationMs}ms`;
            dom.curtain.style.transitionTimingFunction = 'linear';
            void dom.curtain.offsetWidth;
            dom.curtain.style.opacity = '0';
            await waitMs(durationMs, signal);
            return;
        }
    } else if (direction === 'in') {
        clearCurtainLogos(dom);
    }

    if (isRoll) {
        dom.curtain.classList.add('roll-mode');
        dom.curtain.style.clipPath = '';
        dom.curtain.style.transitionProperty = 'none';
        dom.curtain.style.transitionDuration = '0ms';
        dom.curtain.style.opacity = '1';
        dom.curtain.style.transform = direction === 'in' ? 'translateX(100%)' : 'translateX(0%)';
        void dom.curtain.offsetWidth;
        dom.curtain.style.transitionProperty = 'transform';
        dom.curtain.style.transitionDuration = `${durationMs}ms`;
        dom.curtain.style.transitionTimingFunction = 'linear';
        dom.curtain.style.transform = direction === 'in' ? 'translateX(0%)' : 'translateX(-100%)';
        await waitMs(durationMs, signal);
        if (direction === 'out') {
            dom.curtain.style.transitionProperty = 'none';
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '0';
            dom.curtain.style.transform = '';
            dom.curtain.classList.remove('roll-mode');
        }
    } else {
        dom.curtain.classList.remove('roll-mode');
        dom.curtain.style.transform = '';
        dom.curtain.style.clipPath = '';
        dom.curtain.style.transitionProperty = 'opacity';
        dom.curtain.style.transitionDuration = `${durationMs}ms`;
        dom.curtain.style.transitionTimingFunction = 'linear';
        void dom.curtain.offsetWidth;
        dom.curtain.style.opacity = direction === 'in' ? '1' : '0';
        await waitMs(durationMs, signal);
    }

    if (direction === 'out') {
        clearCurtainLogos(dom);
    }
}

function hideDialogue(dom) {
    dom.speechBox.classList.remove('visible', 'shout-shaking');
    dom.nextIndicator.classList.remove('visible');
}

function hideAvDialogue(dom) {
    dom.avBox.classList.remove('visible');
    dom.avNextIndicator.classList.remove('visible');
    dom.avNextIndicator.style.left = '';
    dom.avName.textContent = '';
    dom.avText.textContent = '';
}

function prepareAvBox(dom, { speaker, textColor, nameColor }) {
    hideDialogue(dom);
    dom.avBox.className = 'storyAvBox visible';
    dom.avNextIndicator.classList.remove('visible');
    dom.avNextIndicator.style.left = '';
    const resolvedText = resolveStoryColor(textColor) || '#ffffff';
    const resolvedName = resolveStoryColor(nameColor || textColor) || '#ffffff';
    // Native StorySubtitleUnit::createMessageArea wraps non-empty names symmetrically in horizontal bars.
    dom.avName.textContent = speaker ? `\u2015${speaker}\u2015` : '';
    dom.avName.style.display = speaker ? '' : 'none';
    dom.avName.style.color = resolvedName;
    dom.avText.textContent = '';
    dom.avText.style.color = resolvedText;
}

function setNarrationBg(dom, bgName, assets, resourceBase, { instant = false, crossfade = false, durationMs = NARRATION_FADE_MS } = {}) {
    const raw = String(bgName || '').trim();
    dom.narrationBg.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    if (!raw) {
        if (instant) {
            dom.narrationBg.style.opacity = '0';
            dom.narrationBg.textContent = '';
        } else {
            dom.narrationBg.style.opacity = '0';
        }
        return;
    }

    const slide = document.createElement('div');
    slide.className = 'storyNarrationBgSlide';
    slide.style.transitionDuration = `${durationMs}ms`;

    const lower = raw.toLowerCase();
    if (lower === 'narration') {
        // narration.png is a transparent-center black vignette overlay (RGBA 0,0,0,1 -> 0,0,0,191)
        slide.style.backgroundColor = 'transparent';
        slide.style.backgroundImage = `url("${NARRATION_VIGNETTE_URL}")`;
    } else if (lower === 'white') {
        slide.style.backgroundColor = '#ffffff';
    } else if (BLACK_BG_KEYWORDS.has(lower)) {
        slide.style.backgroundColor = '#000000';
    } else if (/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        const preloaded = assets?.bgs?.get(raw);
        if (!preloaded) {
            console.warn(`[story-player] Narration background image not preloaded, using fallback URL: ${raw}`);
        }
        const url = preloaded?.src || `${resourceBase}/image_native/bg/story/${raw}`;
        slide.style.backgroundColor = '#000000';
        slide.style.backgroundImage = `url("${url}")`;
    } else {
        console.warn(`[story-player] Unrecognized narration background "${raw}", falling back to black`);
        slide.style.backgroundColor = '#000000';
    }

    if (crossfade && dom.narrationBg.childElementCount > 0 && dom.narrationBg.style.opacity === '1') {
        slide.classList.add('fade-in-init');
        dom.narrationBg.appendChild(slide);
        void slide.offsetWidth;
        slide.classList.remove('fade-in-init');
        setTimeout(() => {
            while (dom.narrationBg.childElementCount > 1) {
                dom.narrationBg.firstElementChild?.remove();
            }
        }, durationMs + 30);
    } else {
        dom.narrationBg.textContent = '';
        dom.narrationBg.appendChild(slide);
        if (instant) void dom.narrationBg.offsetWidth;
        dom.narrationBg.style.opacity = '1';
    }
}

function setNarrationCover(dom, opacityByte, { instant = false } = {}) {
    const alpha = Math.max(0, Math.min(1, Number(opacityByte) / 255));
    dom.narrationCover.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    if (instant) void dom.narrationCover.offsetWidth;
    dom.narrationCover.style.backgroundColor = `rgba(0, 0, 0, ${alpha})`;
}

function showNarrationLayer(dom, {
    anchor,
    coverOpacity,
    fontSize,
    lineSpace,
    hAlign = 'center',
    posX = 0,
    lineMargin = null,
    progressMode = false,
    instant = false
}) {
    hideDialogue(dom);
    dom.narrationWrap.classList.add('active');
    dom.narrationWrap.classList.toggle('anchor-bottom', anchor === 'bottom');
    dom.narrationCover.classList.toggle('anchor-bottom', anchor === 'bottom');
    const isLeft = String(hAlign || '').toLowerCase() === 'left';
    dom.narrationWrap.classList.toggle('align-left', isLeft);
    dom.narrationText.classList.toggle('align-left', isLeft || progressMode);
    dom.narrationText.style.marginLeft = isLeft && posX ? `${Number(posX)}px` : '';
    dom.narrationText.style.fontSize = fontSize != null ? `${fontSize}px` : '';
    dom.narrationText.style.visibility = fontSize === 0 ? 'hidden' : '';
    dom.narrationText.style.gap = lineSpace != null ? `${Math.max(8, Math.round(lineSpace))}px` : '';
    dom.narrationText.style.padding = lineMargin != null && isLeft ? `0 ${Number(lineMargin)}px 0 0` : '';
    setNarrationCover(dom, coverOpacity, { instant });
}

async function hideNarrationLayer(dom, { instant = false, signal = null } = {}) {
    const hasVisual = dom.narrationWrap.classList.contains('active')
        || dom.narrationBg.childElementCount > 0
        || dom.narrationBg.style.opacity === '1';
    if (!hasVisual) return;
    if (instant) {
        dom.narrationText.textContent = '';
        dom.narrationText.classList.remove('fading-out', 'align-left');
        dom.narrationText.style.marginLeft = '';
        dom.narrationText.style.padding = '';
        dom.narrationText.style.visibility = '';
        setNarrationBg(dom, '', null, '', { instant: true });
        setNarrationCover(dom, 0, { instant: true });
        dom.narrationCover.classList.remove('anchor-bottom');
        dom.narrationWrap.classList.remove('active', 'anchor-bottom', 'align-left');
        return;
    }
    dom.narrationText.classList.add('fading-out');
    dom.narrationBg.style.transitionDuration = `${NARRATION_FADE_MS}ms`;
    dom.narrationBg.style.opacity = '0';
    setNarrationCover(dom, 0, { instant: false });
    await waitMs(NARRATION_FADE_MS, signal);
    dom.narrationText.textContent = '';
    dom.narrationText.classList.remove('fading-out', 'align-left');
    dom.narrationText.style.marginLeft = '';
    dom.narrationText.style.padding = '';
    dom.narrationText.style.visibility = '';
    dom.narrationBg.textContent = '';
    dom.narrationCover.classList.remove('anchor-bottom');
    dom.narrationWrap.classList.remove('active', 'anchor-bottom', 'align-left');
}

function applyFnarrationCover(dom, state, assets, resourceBase, { instant = false } = {}) {
    // Native StoryFreeNarrationUnit: m_bgCover is the positioned (coverW x coverH) box itself,
    // not a full-screen curtain; keep legacy fnarrationCover transparent.
    dom.fnarrationCover.style.transitionDuration = '0ms';
    dom.fnarrationCover.style.backgroundImage = '';
    dom.fnarrationCover.style.backgroundColor = 'rgba(0, 0, 0, 0)';

    dom.fnarrationBox.style.transitionDuration = instant ? '0ms' : `${NARRATION_FADE_MS}ms`;
    void dom.fnarrationBox.offsetWidth;
    if (state.coverBg) {
        const preloaded = assets?.bgs?.get(state.coverBg) || assets?.items?.get(state.coverBg);
        const rel = String(state.coverBg).replace(/^\/+/, '').replace(/^resource\//i, '');
        const url = preloaded?.src || `${resourceBase}/${rel}`;
        dom.fnarrationBox.style.backgroundImage = `url("${url}")`;
    } else {
        dom.fnarrationBox.style.backgroundImage = '';
    }
    const alpha = Math.max(0, Math.min(1, Number(state.coverOpacity ?? 0) / 255));
    const coverCol = resolveStoryColor(state.coverColor) || '#000000';
    if (coverCol.startsWith('#') && coverCol.length === 7) {
        const r = parseInt(coverCol.slice(1, 3), 16);
        const g = parseInt(coverCol.slice(3, 5), 16);
        const b = parseInt(coverCol.slice(5, 7), 16);
        dom.fnarrationBox.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    } else {
        dom.fnarrationBox.style.backgroundColor = `rgba(0, 0, 0, ${alpha})`;
    }
}

function showFnarrationLayer(dom, state, assets, resourceBase, { progressMode = false, instant = false } = {}) {
    hideDialogue(dom);
    const viewH = window.VIEWPORT?.viewH || HOME16_H;
    const coverW = Number(state.width) > 0 ? Number(state.width) : WORLD_W;
    const coverH = Number(state.height) > 0 ? Number(state.height) : viewH;
    const offX = Number(state.x || 0);
    const offY = Number(state.y || 0);
    const leftPx = (WORLD_W - coverW) * 0.5 + offX;
    let topPx;
    if (state.anchor === 'top') {
        topPx = -offY;
    } else if (state.anchor === 'bottom') {
        topPx = viewH - coverH - offY;
    } else {
        topPx = (viewH - coverH) * 0.5 - offY;
    }

    dom.fnarrationBox.style.left = `${leftPx}px`;
    dom.fnarrationBox.style.top = `${topPx}px`;
    dom.fnarrationBox.style.width = `${coverW}px`;
    dom.fnarrationBox.style.height = `${coverH}px`;

    // Native StoryFreeNarrationUnit applies scale = 0.9f to all narration labels.
    const baseFs = Number(state.fontSize) > 0 ? Number(state.fontSize) : 22;
    const scaledFs = baseFs * 0.9;
    dom.fnarrationText.classList.toggle('progress-mode', progressMode);
    dom.fnarrationText.classList.toggle('align-left', state.hAlignment === 'left');
    dom.fnarrationText.classList.toggle('align-right', state.hAlignment === 'right');
    dom.fnarrationText.style.fontSize = `${scaledFs.toFixed(2)}px`;
    if (progressMode) {
        const ls = state.lineSpace != null ? Number(state.lineSpace) : 20;
        const lh = (baseFs + Math.max(0, ls - 8)) * 0.9;
        dom.fnarrationText.style.lineHeight = `${lh.toFixed(2)}px`;
        dom.fnarrationText.style.gap = '0px';
        dom.fnarrationText.style.width = '100%';
    } else {
        const ls = state.lineSpace != null ? Number(state.lineSpace) : 24;
        const lineBoxH = scaledFs * 1.25;
        const step = (baseFs + ls) * 0.9;
        dom.fnarrationText.style.lineHeight = `${lineBoxH.toFixed(2)}px`;
        dom.fnarrationText.style.gap = `${Math.max(0, step - lineBoxH).toFixed(2)}px`;
        dom.fnarrationText.style.width = `${WORLD_W}px`;
    }
    dom.fnarrationText.style.transform = state.posX ? `translateX(${Number(state.posX)}px)` : '';

    const txtCol = resolveStoryColor(state.textColorRGB || state.textColor) || '#ffffff';
    dom.fnarrationText.style.color = txtCol;

    const outCol = resolveStoryColor(state.outlineColor) || '#000000';
    const ow = Number(state.outlineWeight ?? 0);
    if (ow > 0) {
        dom.fnarrationText.style.webkitTextStroke = `${(ow * 2 * 0.9).toFixed(2)}px ${outCol}`;
        dom.fnarrationText.style.paintOrder = 'stroke fill';
        dom.fnarrationText.style.textShadow = 'none';
    } else {
        dom.fnarrationText.style.webkitTextStroke = '';
        dom.fnarrationText.style.paintOrder = '';
        dom.fnarrationText.style.textShadow = 'none';
    }
    applyFnarrationCover(dom, state, assets, resourceBase, { instant });
    dom.fnarrationBox.classList.add('visible');
}

async function hideFnarrationLayer(dom, { instant = false, signal = null } = {}) {
    const hasVisual = dom.fnarrationBox.classList.contains('visible')
        || dom.fnarrationText.childElementCount > 0;
    if (!hasVisual) return;
    if (instant) {
        dom.fnarrationText.textContent = '';
        dom.fnarrationText.classList.remove('fading-out', 'progress-mode', 'align-left', 'align-right');
        dom.fnarrationBox.style.transitionDuration = '0ms';
        dom.fnarrationBox.classList.remove('visible');
        dom.fnarrationBox.style.backgroundImage = '';
        dom.fnarrationBox.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        return;
    }
    dom.fnarrationText.classList.add('fading-out');
    dom.fnarrationBox.style.transitionDuration = `${NARRATION_FADE_MS}ms`;
    dom.fnarrationBox.classList.remove('visible');
    await waitMs(NARRATION_FADE_MS, signal);
    dom.fnarrationText.textContent = '';
    dom.fnarrationText.classList.remove('fading-out', 'progress-mode', 'align-left', 'align-right');
    dom.fnarrationBox.style.backgroundImage = '';
    dom.fnarrationBox.style.backgroundColor = 'rgba(0, 0, 0, 0)';
}

function prepareDialogueBox(dom, { position, speaker, isShout }) {
    hideNarrationLayer(dom, { instant: true });
    hideAvDialogue(dom);
    const hasName = Boolean(speaker && !isShout);
    dom.speechBox.className = 'storySpeechBox visible';
    if (isShout) {
        dom.speechBox.classList.add('style-shout');
        void dom.speechBox.offsetWidth;
        dom.speechBox.classList.add('shout-shaking');
    } else {
        dom.speechBox.classList.add(`pos-${position}`);
        dom.speechBox.classList.add(hasName ? 'has-name' : 'no-name');
    }
    dom.speakerName.textContent = speaker || '';
    dom.speechText.textContent = '';
    dom.nextIndicator.classList.remove('visible');
}

function getStoryGroup(storyJson, groupKey = 'group_1') {
    const raw = storyJson?.story;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') {
        return Array.isArray(raw[groupKey]) ? raw[groupKey] : [];
    }
    return [];
}

export function isStoryPlaying() {
    return Boolean(activeSession);
}

export function stopStoryPlayer() {
    if (!activeSession) return;
    activeSession.stop({ immediate: true });
}

/**
 * Play one or more story part IDs sequentially using the Magia Record Loading Screen
 * and Turn Sequencer.
 */
export async function playStory(storyIds, meta = {}) {
    if (activeSession) return;
    const ids = Array.isArray(storyIds) ? storyIds.filter(Boolean) : [storyIds].filter(Boolean);
    if (ids.length === 0) return;

    const controller = new AbortController();
    const { signal } = controller;

    let tapResolver = null;
    let activeTypewriter = null;
    let activeLipSync = null;
    let audioManager = null;
    let stopped = false;
    let externalStop = false;
    let partController = null;
    let dom = null;

    const storyLog = [];
    let autoMode = loadAutoMode();
    let autoAdvanceTimer = 0;
    let autoWaitToken = 0;
    let logOpen = false;
    let pauseOpen = false;
    let selectOpen = false;
    let inputOpen = false;
    let waitingTapMediaDone = true;
    let tapMediaToken = 0;
    let activeTurnAutoContext = null;
    let autoTurnSkipResolver = null;
    let skipHandlerFn = () => {
        if (partController) partController.abort();
    };

    const syncStoryBackgroundActivity = () => {
        if (stopped || logOpen || pauseOpen || selectOpen || inputOpen) {
            setBackgroundActivity('story-playback', false);
            return;
        }
        if (tapResolver && waitingTapMediaDone && !autoMode) {
            setBackgroundActivity('story-playback', false);
            return;
        }
        setBackgroundActivity('story-playback', true);
    };

    setBackgroundActivity('story-playback', true);

    const clearAutoTimer = () => {
        autoWaitToken++;
        if (autoAdvanceTimer) {
            clearTimeout(autoAdvanceTimer);
            autoAdvanceTimer = 0;
        }
    };

    const pushLogEntry = ({ kind, pos = 'left', speaker = '', text = '' }) => {
        const { tokens } = parseStoryTextWithDirectives(String(text || ''));
        if (tokens.length === 0) return;
        const hasVisibleChar = tokens.some((t) => t.type === 'char' && t.text.trim().length > 0);
        if (!hasVisibleChar && !speaker) return;
        storyLog.push({ kind, pos, speaker: String(speaker || '').trim(), tokens });
        if (storyLog.length > 400) storyLog.shift();
    };

    const scheduleAutoAdvanceIfReady = () => {
        clearAutoTimer();
        if (!autoMode || logOpen || pauseOpen || selectOpen || stopped || !tapResolver || !activeTurnAutoContext) {
            return;
        }
        const ctx = activeTurnAutoContext;
        const myToken = ++autoWaitToken;
        const isStale = () => (
            myToken !== autoWaitToken || !autoMode || logOpen || pauseOpen || selectOpen || stopped || !tapResolver
        );
        // Native StoryDelayUnit::onAutoTime (1.3s) starts right after text + onMessageEnd (0.1s)
        // in parallel with voice playback; StoryTurnQueueBase::update then polls isVoicePlaying()
        // and calls gotoNextTurn() immediately (0ms extra delay) once voice ends.
        // Unvoiced turns keep the calibrated 1685ms total (0.1s + 1.3s + 30fps dispatch overhead).
        const textAutoDelayMs = ctx.hasVoice
            ? (ctx.isDialogue ? 1400 : 1300)
            : 1685;
        const textAutoDone = (ctx.textPromise || Promise.resolve()).then(() => new Promise((resolve) => {
            if (isStale()) {
                resolve();
                return;
            }
            const elapsedMs = ctx.textDoneAt != null ? Math.max(0, performance.now() - ctx.textDoneAt) : 0;
            const remainingMs = Math.max(0, textAutoDelayMs - elapsedMs);
            if (remainingMs <= 0) {
                resolve();
                return;
            }
            autoAdvanceTimer = setTimeout(() => {
                autoAdvanceTimer = 0;
                resolve();
            }, remainingMs);
        }));
        Promise.all([
            textAutoDone,
            ctx.voiceDonePromise || Promise.resolve()
        ]).then(() => {
            if (isStale()) {
                return;
            }
            const r = tapResolver;
            tapResolver = null;
            r();
        });
    };

    const closeLogModal = () => {
        if (!logOpen || !dom) return;
        logOpen = false;
        dom.logOverlay.classList.remove('visible');
        scheduleAutoAdvanceIfReady();
        syncStoryBackgroundActivity();
    };

    const openLogModal = () => {
        if (stopped || !dom) return;
        clearAutoTimer();
        if (pauseOpen) {
            pauseOpen = false;
            dom.pauseOverlay.classList.remove('visible');
        }
        dom.logScroll.textContent = '';
        for (const entry of storyLog) {
            const item = document.createElement('div');
            if (entry.kind === 'dialogue') {
                const posClass = entry.pos === 'right'
                    ? 'pos-right'
                    : (entry.pos === 'center' ? 'pos-center' : (entry.pos === 'etc' ? 'pos-etc' : 'pos-left'));
                item.className = `storyLogItem kind-dialogue ${posClass}`;
                if (entry.speaker) {
                    const spEl = document.createElement('div');
                    spEl.className = 'storyLogSpeaker';
                    spEl.textContent = entry.speaker;
                    item.appendChild(spEl);
                } else {
                    item.classList.add('no-name');
                }
                const body = document.createElement('div');
                body.className = 'storyLogBody';
                renderStoryTokens(body, entry.tokens, entry.tokens.length);
                item.appendChild(body);
            } else {
                item.className = `storyLogItem kind-${entry.kind}`;
                if (entry.speaker) {
                    const spEl = document.createElement('div');
                    spEl.className = 'storyLogSpeaker';
                    spEl.textContent = entry.speaker;
                    item.appendChild(spEl);
                }
                const body = document.createElement('div');
                body.className = 'storyLogBody';
                renderStoryTokens(body, entry.tokens, entry.tokens.length);
                item.appendChild(body);
            }
            dom.logScroll.appendChild(item);
        }
        logOpen = true;
        dom.logOverlay.classList.add('visible');
        dom.logScroll.scrollTop = dom.logScroll.scrollHeight;
        syncStoryBackgroundActivity();
    };

    const toggleAutoMode = () => {
        if (stopped || !dom) return;
        autoMode = !autoMode;
        saveAutoMode(autoMode);
        dom.autoBtn.classList.toggle('active', autoMode);
        if (autoMode) {
            scheduleAutoAdvanceIfReady();
        } else {
            clearAutoTimer();
        }
        syncStoryBackgroundActivity();
    };

    const openPauseModal = () => {
        if (stopped || !dom) return;
        clearAutoTimer();
        if (logOpen) {
            logOpen = false;
            dom.logOverlay.classList.remove('visible');
        }
        pauseOpen = true;
        dom.pauseOverlay.classList.add('visible');
        syncStoryBackgroundActivity();
    };

    const closePauseModal = () => {
        if (!pauseOpen || !dom) return;
        pauseOpen = false;
        dom.pauseOverlay.classList.remove('visible');
        scheduleAutoAdvanceIfReady();
        syncStoryBackgroundActivity();
    };

    const skipCurrentPart = () => {
        if (stopped || inputOpen) return;
        skipHandlerFn();
    };

    const stop = ({ immediate = false } = {}) => {
        if (immediate) externalStop = true;
        if (stopped) return;
        stopped = true;
        syncStoryBackgroundActivity();
        clearAutoTimer();
        if (partController) partController.abort();
        controller.abort();
        audioManager?.stopAll({ fadeMs: 80 });
        if (activeLipSync) {
            activeLipSync.stop();
            activeLipSync = null;
        }
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        if (tapResolver) {
            const r = tapResolver;
            tapResolver = null;
            r();
        }
    };

    const startPartIdx = Math.min(ids.length - 1, Math.max(0, Math.floor(Number(meta?.startPart) || 0)));
    let currentPartIdx = startPartIdx;
    let currentTurnIdx = Math.max(0, Math.floor(Number(meta?.startTurn) || 0));
    let currentBookmarkGroupKey = typeof meta?.startGroup === 'string' && meta.startGroup ? meta.startGroup : 'group_1';
    let pausedByUser = false;

    const pauseAndExit = () => {
        pausedByUser = true;
        saveStoryBookmark({
            storyIds: ids,
            partIndex: currentPartIdx,
            turnIndex: 0,
            groupKey: 'group_1'
        });
        stop();
    };

    activeSession = { stop, meta, ids };

    dom = createStageDom({
        onSkipClick: skipCurrentPart,
        onLogClick: () => (logOpen ? closeLogModal() : openLogModal()),
        onAutoClick: toggleAutoMode,
        onPauseClick: () => (pauseOpen ? closePauseModal() : openPauseModal()),
        onLogClose: closeLogModal,
        onPauseResume: closePauseModal,
        onPauseExit: pauseAndExit
    });
    dom.autoBtn.classList.toggle('active', autoMode);
    const storyPixiRoot = new PIXI.Container();
    const storyBgContainer = new PIXI.Container();
    const storyCharaBackFxContainer = new PIXI.Container();
    const storyCharaContainer = new PIXI.Container();
    const storyCharaFrontFxContainer = new PIXI.Container();
    storyCharaBackFxContainer.sortableChildren = true;
    storyCharaContainer.sortableChildren = true;
    storyCharaFrontFxContainer.sortableChildren = true;
    storyPixiRoot.addChild(storyBgContainer);
    storyPixiRoot.addChild(storyCharaBackFxContainer);
    storyPixiRoot.addChild(storyCharaContainer);
    storyPixiRoot.addChild(storyCharaFrontFxContainer);

    const bgState = { loadToken: 0, fadeToken: 0, fadeRafId: 0, fadeResolve: null, currentSpec: null };
    let effectsManager = null;
    const itemManager = createStoryItemManager({
        pixiBackContainer: storyCharaBackFxContainer,
        pixiFrontContainer: storyCharaFrontFxContainer,
        domFrontLayer: dom.frontItemLayer
    });
    const charaManager = createStoryCharaManager(storyCharaContainer, {
        onCharaEffect: (actorKey, effName, getPosFn, opts) => effectsManager?.playCharaEffect(actorKey, effName, getPosFn, {
            signal: partController?.signal,
            prewarmSec: opts?.isBehindCurtain ? 0.30 : 0,
            waitForFrameEvent: opts?.waitForFrameEvent || null
        }),
        onCharaDestroyed: (actorKey) => {
            effectsManager?.clearCharaEffects(actorKey);
        }
    });

    const spawnNativeTapEffect = (e) => {
        if (stopped || !dom.tapLayer) return;
        const camera = window.cameraContainer;
        const vp = window.VIEWPORT;
        let x;
        let y;
        if (camera && vp) {
            const scale = camera.scale?.x || 1;
            const activeW = vp.viewW * scale;
            const activeH = vp.viewH * scale;
            if (e.clientX < camera.x || e.clientX > camera.x + activeW || e.clientY < camera.y || e.clientY > camera.y + activeH) {
                return;
            }
            x = (e.clientX - camera.x) / scale;
            y = (e.clientY - camera.y) / scale;
        } else {
            const w = window.innerWidth || 1024;
            const h = window.innerHeight || 576;
            const scale = Math.min(w / 1024, h / 576) || 1;
            x = e.clientX / scale;
            y = e.clientY / scale;
        }

        const fx = document.createElement('div');
        fx.className = 'storyTapEffect';
        fx.style.left = `${x}px`;
        fx.style.top = `${y}px`;

        const ring = document.createElement('div');
        ring.className = 'storyTapRing';
        const dots = document.createElement('div');
        dots.className = 'storyTapDots';
        const stars = document.createElement('div');
        stars.className = 'storyTapStars';

        fx.appendChild(ring);
        fx.appendChild(dots);
        fx.appendChild(stars);
        dom.tapLayer.appendChild(fx);
        setTimeout(() => fx.remove(), 480);
    };

    const syncPixiContainers = () => {
        const vp = window.VIEWPORT;
        if (vp) {
            const ox = -(vp.viewLeft || 0);
            const oy = -(vp.viewTop || 0);
            storyCharaBackFxContainer.position.set(ox, oy);
            storyCharaContainer.position.set(ox, oy);
            storyCharaFrontFxContainer.position.set(ox, oy);
        }
        syncPixiBgLayout(storyBgContainer);
        charaManager.onViewportChange();
        itemManager.onViewportChange();
        effectsManager?.onViewportChange();
    };

    const syncHandler = () => {
        syncStageBounds(dom.overlay, [dom.stage, dom.narrationStage, dom.frontItemStage, dom.curtainLogoStage, dom.hudStage, dom.logStage, dom.pauseStage, dom.inputStage]);
        syncPixiContainers();
    };

    let activeChapterHandle = null;

    const handleAdvanceInput = () => {
        if (stopped || isUsmMoviePlaying() || logOpen || pauseOpen || selectOpen || inputOpen) return;
        clearAutoTimer();
        if (autoTurnSkipResolver) {
            const r = autoTurnSkipResolver;
            autoTurnSkipResolver = null;
            r();
            return;
        }
        if (activeChapterHandle && activeChapterHandle.isInPhase()) {
            activeChapterHandle.skipToStay();
            return;
        }
        if (activeTypewriter && !activeTypewriter.isFinished()) {
            activeTypewriter.finishNow();
            return;
        }
        if (tapResolver) {
            const r = tapResolver;
            tapResolver = null;
            r();
        }
    };

    const onOverlayPointerDown = (e) => {
        audioManager?.resume();
        spawnNativeTapEffect(e);
    };

    const onOverlayClick = (e) => {
        if (e.target.closest('.storySkipBtn, .storyHudCircleBtn, .storyLogOverlay, .storyPauseOverlay, .storySelectOverlay, .storyInputOverlay')) {
            return;
        }
        handleAdvanceInput();
    };

    const onKeyDown = (e) => {
        if (stopped || isUsmMoviePlaying()) return;
        if (inputOpen) return;
        audioManager?.resume();
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (logOpen) {
                closeLogModal();
            } else if (pauseOpen) {
                closePauseModal();
            } else {
                stop();
            }
        } else if (e.key === ' ' || e.key === 'Enter') {
            if (logOpen || pauseOpen || selectOpen) return;
            e.preventDefault();
            e.stopPropagation();
            handleAdvanceInput();
        }
    };

    const waitForTap = (partSignal, autoContext = null) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted) {
            resolve();
            return;
        }
        activeTurnAutoContext = autoContext;
        const mediaToken = ++tapMediaToken;
        waitingTapMediaDone = false;
        tapResolver = () => {
            tapMediaToken++;
            waitingTapMediaDone = true;
            activeTurnAutoContext = null;
            syncStoryBackgroundActivity();
            resolve();
        };
        syncStoryBackgroundActivity();
        const textPromise = autoContext?.textPromise || Promise.resolve();
        textPromise.then(() => {
            if (autoContext && autoContext.textDoneAt == null) {
                autoContext.textDoneAt = performance.now();
            }
        });
        Promise.all([
            textPromise,
            autoContext?.voiceDonePromise || Promise.resolve()
        ]).then(() => {
            if (mediaToken !== tapMediaToken || !tapResolver) return;
            waitingTapMediaDone = true;
            syncStoryBackgroundActivity();
        });
        scheduleAutoAdvanceIfReady();
    });

    const waitForChoice = (choices, partSignal) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted || !Array.isArray(choices) || choices.length === 0) {
            resolve(null);
            return;
        }
        clearAutoTimer();
        hideDialogue(dom);
        hideAvDialogue(dom);
        selectOpen = true;
        syncStoryBackgroundActivity();
        dom.selectOverlay.textContent = '';

        const savedChoices = loadSelectedChoiceIds();
        const btns = [];
        let resolved = false;
        let picking = false;
        let pickTimer = 0;
        let showTimer = 0;

        const finish = (choice) => {
            if (resolved) return;
            resolved = true;
            if (showTimer) {
                clearTimeout(showTimer);
                showTimer = 0;
            }
            if (pickTimer) {
                clearTimeout(pickTimer);
                pickTimer = 0;
            }
            if (partSignal) partSignal.removeEventListener('abort', onAbort);
            dom.selectOverlay.classList.remove('visible');
            dom.selectOverlay.textContent = '';
            selectOpen = false;
            syncStoryBackgroundActivity();
            resolve(choice);
        };
        const onAbort = () => finish(null);
        if (partSignal) partSignal.addEventListener('abort', onAbort, { once: true });

        showTimer = setTimeout(() => {
            showTimer = 0;
            if (!resolved && selectOpen) {
                dom.selectOverlay.classList.add('visible');
            }
        }, 90);

        choices.forEach((choice) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'storyChoiceBtn se_decide';
            if (choice?.alternativeId != null && savedChoices.has(Number(choice.alternativeId))) {
                btn.classList.add('previously-selected');
            }
            const { tokens } = parseStoryTextWithDirectives(String(choice?.textSelect || ''));
            const inner = document.createElement('span');
            renderStoryTokens(inner, tokens, tokens.length);
            btn.appendChild(inner);
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (resolved || picking) return;
                picking = true;
                if (choice?.alternativeId != null) {
                    saveSelectedChoiceId(choice.alternativeId);
                }
                for (const b of btns) {
                    if (b === btn) {
                        b.classList.add('selected', 'choice-picked');
                    } else {
                        b.classList.add('choice-unpicked');
                    }
                }
                pushLogEntry({ kind: 'choice', text: String(choice?.textSelect || '') });
                pickTimer = setTimeout(() => {
                    pickTimer = 0;
                    finish(choice);
                }, 400);
            });
            btns.push(btn);
            dom.selectOverlay.appendChild(btn);
        });
    });

    const waitForInputText = (promptText, partSignal) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted) {
            resolve();
            return;
        }
        clearAutoTimer();
        inputOpen = true;
        syncStoryBackgroundActivity();
        const trimmedPrompt = typeof promptText === 'string' ? promptText.trim() : '';
        dom.inputTitle.textContent = (trimmedPrompt && trimmedPrompt !== '1' && trimmedPrompt.toLowerCase() !== 'username')
            ? trimmedPrompt
            : 'Enter your name';
        dom.inputField.value = getPlayerName();
        dom.inputOverlay.classList.add('visible');
        setTimeout(() => {
            if (inputOpen) dom.inputField.focus();
        }, 0);

        let done = false;
        const cleanup = () => {
            if (done) return;
            done = true;
            dom.inputCard.removeEventListener('submit', onSubmit);
            if (partSignal) partSignal.removeEventListener('abort', onAbort);
            dom.inputOverlay.classList.remove('visible');
            inputOpen = false;
            syncStoryBackgroundActivity();
            resolve();
        };
        const onSubmit = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const val = dom.inputField.value.trim();
            if (val) setPlayerName(val);
            cleanup();
        };
        const onAbort = () => cleanup();
        dom.inputCard.addEventListener('submit', onSubmit);
        if (partSignal) partSignal.addEventListener('abort', onAbort, { once: true });
    });

    const waitAutoTurnDelay = (ms, turnSignal, skippable) => {
        if (ms <= 0) return Promise.resolve();
        if (!skippable) return waitMs(ms, turnSignal);
        return new Promise((resolve) => {
            if (stopped || signal.aborted || turnSignal?.aborted) {
                resolve();
                return;
            }
            let done = false;
            let timer = 0;
            const finish = () => {
                if (done) return;
                done = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = 0;
                }
                if (autoTurnSkipResolver === finish) autoTurnSkipResolver = null;
                if (turnSignal) turnSignal.removeEventListener('abort', finish);
                resolve();
            };
            autoTurnSkipResolver = finish;
            if (turnSignal) turnSignal.addEventListener('abort', finish, { once: true });
            timer = setTimeout(finish, ms);
        });
    };

    let underlyingSuspended = false;
    let prevUiDisplay = '';
    let prevSceneBgVisible = true;
    let prevWorldVisible = true;

    const suspendUnderlyingScene = () => {
        if (underlyingSuspended) return;
        underlyingSuspended = true;
        setTapEffectSuppressed(true);
        // display: none, not visibility: hidden: #globalMenuContainer's inline visibility: visible
        // would override it and the gold MENU button peeks out at subpixel edges.
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            prevUiDisplay = uiLayer.style.display;
            uiLayer.style.display = 'none';
        }
        setBgVisible(false); // bg.js parents bgArmature to cameraContainer, not sceneBgContainer
        if (window.sceneBgContainer) {
            prevSceneBgVisible = window.sceneBgContainer.visible;
            window.sceneBgContainer.visible = false;
        }
        if (window.worldContainer) {
            prevWorldVisible = window.worldContainer.visible;
            window.worldContainer.visible = false;
        }
    };

    const restoreUnderlyingScene = () => {
        if (!underlyingSuspended) return;
        underlyingSuspended = false;
        setTapEffectSuppressed(false);
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            uiLayer.style.display = prevUiDisplay;
        }
        setBgVisible(true);
        if (window.sceneBgContainer) {
            window.sceneBgContainer.visible = prevSceneBgVisible;
        }
        if (window.worldContainer) {
            window.worldContainer.visible = prevWorldVisible;
        }
    };

    try {
        const resourceBase = await resolveStoryResourceBase();
        audioManager = createStoryAudioManager({ resourceBase });
        effectsManager = createStoryEffectsManager({
            storyPixiRoot,
            bgContainer: storyBgContainer,
            pixiBackContainer: storyCharaBackFxContainer,
            pixiFrontContainer: storyCharaFrontFxContainer,
            turnEffectEl: dom.turnEffectLayer,
            flashEffectEl: dom.flashLayer,
            resourceBase,
            onFrameEventAudio: (kind, name) => {
                if (!audioManager || stopped) return;
                if (kind === 'se') audioManager.playSe(name).catch(() => {});
                else if (kind === 'bgm') audioManager.playBgm(name).catch(() => {});
                else if (kind === 'surround') audioManager.playSurround(name).catch(() => {});
            }
        });

        for (let partIdx = startPartIdx; partIdx < ids.length; partIdx++) {
            currentPartIdx = partIdx;
            if (stopped || signal.aborted) break;
            if (partIdx > startPartIdx) {
                await audioManager.stopAll({ fadeMs: 120 });
                await stopUsmMovie({ fadeMs: 0 });
            }
            const storyId = ids[partIdx];
            partController = new AbortController();
            const partSignal = partController.signal;

            // Show native Loading screen (fade menu to black first on initial UI launch,
            // instant on black between parts or direct URL entry).
            const shouldFadeBackdrop = partIdx === startPartIdx && !meta?.fromUrl;
            await showStoryLoading({ fadeBackdrop: shouldFadeBackdrop, fadeMs: 500 });
            if (stopped || signal.aborted) break;

            // Hide underlying SPA menu + Cocos BG/world while Story Player owns the viewport
            suspendUnderlyingScene();

            const bundle = await preloadStory(storyId, { signal });
            if (stopped || signal.aborted) break;
            if (bundle.manifest?.movies?.length > 0) {
                resolveMovieBase().catch(() => {});
            }

            const isJpStory = bundle.storySource !== 'en-download';
            dom.overlay.classList.toggle('story-jp-font', isJpStory);
            if (isJpStory && document.fonts?.load && bundle.json?.story) {
                // Pre-fetch all Google Fonts unicode-range subsets for kanji/kana in this part
                // while the Loading screen is up so glyphs never flash in a fallback font mid-typewriter.
                const chars = new Set();
                const addStr = (s) => {
                    if (typeof s !== 'string') return;
                    for (const ch of s) {
                        if (ch.charCodeAt(0) > 0x7f) chars.add(ch);
                    }
                };
                for (const group of Object.values(bundle.json.story)) {
                    if (!Array.isArray(group)) continue;
                    for (const t of group) {
                        if (!t || typeof t !== 'object') continue;
                        addStr(t.textLeft); addStr(t.textRight); addStr(t.textCenter);
                        addStr(t.nameLeft); addStr(t.nameRight); addStr(t.nameCenter);
                        addStr(t.narration); addStr(t.nameNarration); addStr(t.Fnarration);
                        addStr(t.textAvLeft); addStr(t.textAvRight); addStr(t.textAvCenter);
                        if (Array.isArray(t.select)) {
                            for (const opt of t.select) addStr(opt?.textSelect);
                        }
                    }
                }
                if (chars.size > 0) {
                    const sample = [...chars].join('');
                    await Promise.race([
                        document.fonts.load('500 27px "Noto Sans JP"', sample).catch(() => {}),
                        new Promise((r) => setTimeout(r, 2000))
                    ]);
                    if (stopped || signal.aborted) break;
                }
            }
            audioManager.setPartAssets(bundle.assets);
            effectsManager.setPartAssets(bundle.assets);
            console.info(`[story-player] Loaded part ${partIdx + 1}/${ids.length}: ${storyId}`, bundle.stats);

            // Mount PIXI containers & DOM stage behind the Loading screen on first part
            if (!dom.overlay.parentNode) {
                if (window.cameraContainer) {
                    const mask = window.cameraContainer.mask;
                    const maskIdx = mask && mask.parent === window.cameraContainer
                        ? window.cameraContainer.getChildIndex(mask)
                        : -1;
                    if (maskIdx >= 0) {
                        window.cameraContainer.addChildAt(storyPixiRoot, maskIdx);
                    } else {
                        window.cameraContainer.addChild(storyPixiRoot);
                    }
                }
                syncStageBounds(dom.overlay, [dom.stage, dom.narrationStage, dom.frontItemStage, dom.curtainLogoStage, dom.hudStage, dom.logStage, dom.pauseStage, dom.inputStage]);
                syncPixiContainers();
                document.body.appendChild(dom.overlay);
                window.addEventListener('mrv2:viewportChange', syncHandler);
                window.addEventListener('resize', syncHandler);
                dom.overlay.addEventListener('pointerdown', onOverlayPointerDown);
                dom.overlay.addEventListener('click', onOverlayClick);
                window.addEventListener('keydown', onKeyDown, true);
            }

            // Reset stage state cleanly for this part
            activeChapterHandle = null;
            selectOpen = false;
            dom.selectOverlay.classList.remove('visible');
            dom.selectOverlay.textContent = '';
            clearPixiBg(storyBgContainer, bgState);
            charaManager.clearAll();
            itemManager.clearAll();
            effectsManager.clearAll();
            hideDialogue(dom);
            hideAvDialogue(dom);
            hideNarrationLayer(dom, { instant: true });
            hideFnarrationLayer(dom, { instant: true });
            dom.curtain.classList.remove('white', 'roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transform = '';
            clearCurtainLogos(dom);
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.hudStage.style.visibility = 'hidden';

            await hideStoryLoading({ instant: true });
            if (stopped || signal.aborted || partSignal.aborted) continue;

            // Brief black screen between LoadingScreen exit and StoryView::preloadFinished()
            await waitMs(120, partSignal);
            if (stopped || signal.aborted || partSignal.aborted) continue;
            dom.hudStage.style.visibility = '';

            let currentGroupKey = (partIdx === startPartIdx && typeof meta?.startGroup === 'string' && getStoryGroup(bundle.json, meta.startGroup).length > 0)
                ? meta.startGroup
                : 'group_1';
            currentBookmarkGroupKey = currentGroupKey;
            let turns = getStoryGroup(bundle.json, currentGroupKey);
            const skipTransitionMap = new Map();
            if (Array.isArray(bundle.json?.skipTransitionList)) {
                for (const st of bundle.json.skipTransitionList) {
                    if (!st || typeof st !== 'object' || !st.from) continue;
                    skipTransitionMap.set(String(st.from), {
                        to: st.to ? String(st.to) : '',
                        canSkip: st.canSkip !== false
                    });
                }
            }
            const updateSkipButtonState = () => {
                const trans = skipTransitionMap.get(currentGroupKey);
                dom.skipBtn.classList.toggle('disabled', Boolean(trans && trans.canSkip === false));
            };
            updateSkipButtonState();

            let pendingSkipGroup = null;
            let activeGroupController = new AbortController();
            const onPartAbortForGroup = () => activeGroupController.abort();
            partSignal.addEventListener('abort', onPartAbortForGroup);

            skipHandlerFn = () => {
                const trans = skipTransitionMap.get(currentGroupKey);
                if (trans) {
                    if (trans.canSkip === false) return;
                    if (trans.to && getStoryGroup(bundle.json, trans.to).length > 0) {
                        clearAutoTimer();
                        if (logOpen) closeLogModal();
                        if (pauseOpen) closePauseModal();
                        pendingSkipGroup = trans.to;
                        activeGroupController.abort();
                        audioManager?.stopAll({ fadeMs: 80 });
                        if (activeLipSync) {
                            activeLipSync.stop();
                            activeLipSync = null;
                        }
                        if (activeTypewriter) {
                            activeTypewriter.cancel();
                            activeTypewriter = null;
                        }
                        if (autoTurnSkipResolver) {
                            const r = autoTurnSkipResolver;
                            autoTurnSkipResolver = null;
                            r();
                        }
                        if (tapResolver) {
                            const r = tapResolver;
                            tapResolver = null;
                            r();
                        }
                        return;
                    }
                }
                clearAutoTimer();
                if (logOpen) closeLogModal();
                if (pauseOpen) closePauseModal();
                partController.abort();
                audioManager?.stopAll({ fadeMs: 80 });
                if (activeLipSync) {
                    activeLipSync.stop();
                    activeLipSync = null;
                }
                if (activeTypewriter) {
                    activeTypewriter.cancel();
                    activeTypewriter = null;
                }
                if (autoTurnSkipResolver) {
                    const r = autoTurnSkipResolver;
                    autoTurnSkipResolver = null;
                    r();
                }
                if (tapResolver) {
                    const r = tapResolver;
                    tapResolver = null;
                    r();
                }
            };

            const names = { left: '', right: '', center: '' };
            const avNames = { left: '', right: '', center: '' };
            let textAvColor = '255255255';
            let textAvColorRGB = null;
            let nameAvColor = '';
            let nameAvColorRGB = '';
            let narrationLogName = '';
            let fnarrationLogName = '';

            let narrationActive = false;
            let narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
            let narrationAnchor = 'center';
            let narrationFontSize = null;
            let narrationLineSpace = null;
            let narrationLineMargin = null;
            let narrationHAlignment = 'center';
            let narrationPosX = 0;

            const fnarrationState = {
                active: false,
                anchor: 'center',
                coverColor: 'textBlack',
                coverOpacity: 110,
                coverBg: '',
                fontSize: 22,
                width: 0,
                height: 0,
                x: 0,
                y: 0,
                posX: 0,
                hAlignment: 'center',
                lineSpace: 20,
                lineMargin: 30,
                textColor: 'textWhite',
                textColorRGB: null,
                outlineColor: 'textBlack',
                outlineWeight: 2
            };
            const resetFnarrationState = () => {
                fnarrationState.active = false;
                fnarrationState.anchor = 'center';
                fnarrationState.coverColor = 'textBlack';
                fnarrationState.coverOpacity = 110;
                fnarrationState.coverBg = '';
                fnarrationState.fontSize = 22;
                fnarrationState.width = 0;
                fnarrationState.height = 0;
                fnarrationState.x = 0;
                fnarrationState.y = 0;
                fnarrationState.posX = 0;
                fnarrationState.hAlignment = 'center';
                fnarrationState.lineSpace = 20;
                fnarrationState.lineMargin = 30;
                fnarrationState.textColor = 'textWhite';
                fnarrationState.textColorRGB = null;
                fnarrationState.outlineColor = 'textBlack';
                fnarrationState.outlineWeight = 2;
            };

            const handleInlineDirective = (d) => {
                if (!d || stopped || signal.aborted || partSignal.aborted) return;
                const tag = d.tag;
                const val = d.value;
                if (tag === 'se') audioManager?.playSe(val).catch(() => {});
                else if (tag === 'surround') audioManager?.playSurround(val).catch(() => {});
                else if (tag === 'jingle') audioManager?.playJingle(val).catch(() => {});
                else if (tag === 'bgm') audioManager?.playBgm(val).catch(() => {});
                else if (tag === 'voice') audioManager?.playVoice({ kind: 'voice', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefull') audioManager?.playVoice({ kind: 'voiceFull', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefullauto') audioManager?.playVoice({ kind: 'voiceFull', name: val, isAutoStop: true }).catch(() => {});
                else if (tag === 'voicestop' || tag === 'voicefullstop') audioManager?.stopVoiceByKey(val);
                else if (tag === 'flasheffect') effectsManager?.playFlashEffect(val);
                else if (tag === 'bgeffect') effectsManager?.playBgEffect(val);
                else if (tag === 'turneffect') effectsManager?.setTurnEffect(val, { signal: partSignal }).catch(() => {});
                else if (tag === 'chara' || tag === 'live2dname') {
                    charaManager.applyInlineCharaDirective(val, {
                        matchByLive2dName: tag === 'live2dname',
                        onPlayVoice: (actorKey, voicePath) => {
                            audioManager?.playVoice({
                                kind: 'voiceFull',
                                name: voicePath,
                                isAutoStop: false,
                                actorKey
                            }).catch(() => {});
                        }
                    });
                }
            };

            const resolveSpeakerName = (raw) => {
                const s = String(raw || '');
                if (s === 'userName') return getPlayerName();
                return s.replace(/\[userName\]/gi, () => getPlayerName());
            };

            let i = 0;
            const requestedStartTurn = partIdx === startPartIdx ? Math.max(0, Math.floor(Number(meta?.startTurn) || 0)) : 0;
            if (requestedStartTurn > 0 && requestedStartTurn < turns.length) {
                let lastBg = '';
                let lastBgm = '';
                for (let k = 0; k < requestedStartTurn; k++) {
                    const pt = turns[k];
                    if (!pt || typeof pt !== 'object') continue;
                    const ptBg = (pt.bg !== undefined && pt.bg !== '') ? pt.bg : pt.questBg;
                    if (ptBg !== undefined && ptBg !== '') lastBg = String(ptBg);
                    if (pt.bgm !== undefined) lastBgm = String(pt.bgm);
                    if (pt.nameLeft !== undefined) names.left = resolveSpeakerName(pt.nameLeft);
                    if (pt.nameRight !== undefined) names.right = resolveSpeakerName(pt.nameRight);
                    if (pt.nameCenter !== undefined) names.center = resolveSpeakerName(pt.nameCenter);
                    if (pt.nameAvLeft !== undefined) avNames.left = resolveSpeakerName(pt.nameAvLeft);
                    if (pt.nameAvRight !== undefined) avNames.right = resolveSpeakerName(pt.nameAvRight);
                    if (pt.nameAvCenter !== undefined) avNames.center = resolveSpeakerName(pt.nameAvCenter);
                }
                if (lastBg) {
                    await applyPixiBackground(storyBgContainer, bgState, lastBg, bundle.assets, resourceBase, {
                        crossfade: false,
                        signal: partSignal
                    });
                }
                if (lastBgm && lastBgm.toLowerCase() !== 'stop') {
                    audioManager.playBgm(lastBgm).catch(() => {});
                }
                if (!turns[requestedStartTurn]?.turnChangeOut && !turns[requestedStartTurn]?.questTurnChangeOut) {
                    dom.curtain.style.transition = 'none';
                    dom.curtain.style.opacity = '0';
                }
                i = requestedStartTurn;
            }
            const applyPendingSkipIfNeeded = () => {
                if (!pendingSkipGroup || stopped || signal.aborted || partSignal.aborted) return false;
                const nextGroup = pendingSkipGroup;
                pendingSkipGroup = null;
                const nextTurns = getStoryGroup(bundle.json, nextGroup);
                if (nextTurns.length === 0) return false;
                activeGroupController = new AbortController();
                currentGroupKey = nextGroup;
                turns = nextTurns;
                i = 0;
                updateSkipButtonState();
                hideDialogue(dom);
                hideAvDialogue(dom);
                hideNarrationLayer(dom, { instant: true });
                hideFnarrationLayer(dom, { instant: true });
                charaManager.clearAll();
                itemManager.clearAll();
                effectsManager.clearAll();
                narrationActive = false;
                resetFnarrationState();
                narrationLogName = '';
                fnarrationLogName = '';
                dom.curtain.classList.remove('white', 'roll-mode');
                dom.curtain.style.clipPath = '';
                dom.curtain.style.transform = '';
                clearCurtainLogos(dom);
                dom.curtain.style.transitionDuration = '0ms';
                dom.curtain.style.opacity = '0';
                return true;
            };
            while (i < turns.length) {
                if (applyPendingSkipIfNeeded()) continue;
                if (stopped || signal.aborted || partSignal.aborted) break;
                const turnSignal = activeGroupController.signal;
                currentTurnIdx = i;
                currentBookmarkGroupKey = currentGroupKey;
                const turn = turns[i++];
                if (!turn || Array.isArray(turn) || typeof turn !== 'object') continue;

                if (turn.changeGroup && typeof turn.changeGroup === 'string') {
                    const nextTurns = getStoryGroup(bundle.json, turn.changeGroup);
                    if (nextTurns.length > 0) {
                        currentGroupKey = turn.changeGroup;
                        turns = nextTurns;
                        i = 0;
                        updateSkipButtonState();
                        continue;
                    }
                }

                // Stop auto-stop voices from previous turn and any explicit stop cues right at turn boundary.
                // Non-auto voice/voiceFull must NOT be stopped here or on turnChangeIn: they run until
                // voiceStop/voiceFullStop, same-actor replacement, or part end (000001-1 Turns 4-7 trail
                // past turnChangeIn until Turn 7's voiceStop).
                audioManager.stopAutoVoices();
                if (turn.voiceStop) audioManager.stopVoiceByKey(turn.voiceStop);
                if (turn.voiceFullStop) audioManager.stopVoiceByKey(turn.voiceFullStop);
                if (Array.isArray(turn.chara)) {
                    for (const ch of turn.chara) {
                        if (!ch || typeof ch !== 'object') continue;
                        if (ch.voiceStop) audioManager.stopVoiceByKey(ch.voiceStop);
                        if (ch.voiceFullStop) audioManager.stopVoiceByKey(ch.voiceFullStop);
                    }
                }

                const skippableAutoTurn = Number(turn.enableSkipAutoTurn) === 1;
                const turnChangeIn = turn.turnChangeIn || turn.questTurnChangeIn || '';
                const turnChangeOut = turn.turnChangeOut || turn.questTurnChangeOut || '';
                const turnBg = (turn.bg !== undefined && turn.bg !== '')
                    ? turn.bg
                    : (turn.questBg !== undefined && turn.questBg !== '' ? turn.questBg : '');

                // 1. autoTurnFirst: starts a non-blocking countdown at turn start (StoryDelayUnit::onAutoTurnFirst)
                // running concurrently with turnChangeOut / item actions / dialogue and auto-advancing once expired.
                const hasAutoTurnFirst = turn.autoTurnFirst != null && Number.isFinite(Number(turn.autoTurnFirst));
                const autoTurnFirstDeadline = hasAutoTurnFirst
                    ? performance.now() + Math.max(0, Number(turn.autoTurnFirst)) * 1000
                    : null;

                // 2. Native CommandPriority order: se (0x4a) and bgmFadeOut (0x48) execute BEFORE
                // turnChangeIn (0x44), so transition SEs (e.g. 7208_wander_into on whiteIn) play
                // as the curtain closes rather than after it finishes closing.
                if (turn.se !== undefined) {
                    audioManager.playSe(turn.se).catch(() => {});
                }
                if (turn.bgmFadeOut != null && Number(turn.bgmFadeOut) > 0) {
                    audioManager.fadeOutBgm(Number(turn.bgmFadeOut));
                }

                // 2b. turnChangeIn / questTurnChangeIn (curtain closes over previous scene BEFORE swapping BG/chara/text)
                const curtainClosed = Boolean(turnChangeIn);
                if (turnChangeIn) {
                    await runCurtainTransition(dom, turnChangeIn, turn.turnChangeInTime, 'in', {
                        assets: bundle.assets,
                        resourceBase,
                        effectsManager,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    // Closing the curtain always clears previous dialogue, characters & items behind it
                    // (new-scene items on the same turn are applied afterwards in Step 3; armatures persist)
                    hideDialogue(dom);
                    hideAvDialogue(dom);
                    charaManager.clearAll();
                    itemManager.clearAll();
                }

                // Dispatch turn-level BGM, surround, and jingle (priority 0xc/0xb, after turnChangeIn)
                if (turn.bgm !== undefined) {
                    audioManager.playBgm(turn.bgm).catch(() => {});
                }
                if (turn.surround !== undefined) {
                    audioManager.playSurround(turn.surround).catch(() => {});
                }
                if (turn.jingle !== undefined) {
                    audioManager.playJingle(turn.jingle).catch(() => {});
                }

                // 3. Apply persistent state & visual updates
                if (turn.nameLeft !== undefined) names.left = resolveSpeakerName(turn.nameLeft);
                if (turn.nameRight !== undefined) names.right = resolveSpeakerName(turn.nameRight);
                if (turn.nameCenter !== undefined) names.center = resolveSpeakerName(turn.nameCenter);

                if (turn.nameAvLeft !== undefined) avNames.left = resolveSpeakerName(turn.nameAvLeft);
                if (turn.nameAvRight !== undefined) avNames.right = resolveSpeakerName(turn.nameAvRight);
                if (turn.nameAvCenter !== undefined) avNames.center = resolveSpeakerName(turn.nameAvCenter);
                if (turn.textAvColor !== undefined) {
                    textAvColor = String(turn.textAvColor || '');
                    textAvColorRGB = '';
                    nameAvColor = '';
                    nameAvColorRGB = '';
                }
                if (turn.textAvColorRGB !== undefined) {
                    textAvColorRGB = String(turn.textAvColorRGB || '');
                    textAvColor = '';
                    nameAvColor = '';
                    nameAvColorRGB = '';
                }
                if (turn.nameAvColor !== undefined) {
                    nameAvColor = String(turn.nameAvColor || '');
                    nameAvColorRGB = '';
                }
                if (turn.nameAvColorRGB !== undefined) {
                    nameAvColorRGB = String(turn.nameAvColorRGB || '');
                    nameAvColor = '';
                }
                if (turn.nameNarration !== undefined) narrationLogName = resolveSpeakerName(turn.nameNarration);
                if (turn.nameFnarration !== undefined) fnarrationLogName = resolveSpeakerName(turn.nameFnarration);

                if (turn.narrationCoverOpacity !== undefined) {
                    narrationCoverOpacity = Number(turn.narrationCoverOpacity);
                }
                if (turn.narrationAnchor !== undefined) {
                    narrationAnchor = String(turn.narrationAnchor || 'center');
                }
                if (turn.narrationFontSize !== undefined) {
                    const fs = Number(turn.narrationFontSize);
                    narrationFontSize = Number.isFinite(fs) ? fs : null;
                }
                if (turn.narrationLineSpace !== undefined) {
                    narrationLineSpace = Number(turn.narrationLineSpace);
                }
                if (turn.narrationLineMargin !== undefined) {
                    narrationLineMargin = Number(turn.narrationLineMargin);
                }
                if (turn.narrationHAlignment !== undefined) {
                    narrationHAlignment = String(turn.narrationHAlignment || 'center');
                }
                if (turn.narrationPosX !== undefined) {
                    narrationPosX = Number(turn.narrationPosX) || 0;
                }

                if (turn.FnarrationAnchor !== undefined) fnarrationState.anchor = String(turn.FnarrationAnchor || 'center');
                if (turn.FnarrationCoverColor !== undefined) fnarrationState.coverColor = String(turn.FnarrationCoverColor || 'textBlack');
                if (turn.FnarrationCoverOpacity !== undefined) fnarrationState.coverOpacity = Number(turn.FnarrationCoverOpacity);
                if (turn.FnarrationCoverBg !== undefined) fnarrationState.coverBg = String(turn.FnarrationCoverBg || '');
                if (turn.FnarrationFontSize !== undefined) fnarrationState.fontSize = Number(turn.FnarrationFontSize) || 22;
                if (turn.FnarrationWidth !== undefined) fnarrationState.width = Number(turn.FnarrationWidth) || 0;
                if (turn.FnarrationHeight !== undefined) fnarrationState.height = Number(turn.FnarrationHeight) || 0;
                if (turn.FnarrationX !== undefined) fnarrationState.x = Number(turn.FnarrationX) || 0;
                if (turn.FnarrationY !== undefined) fnarrationState.y = Number(turn.FnarrationY) || 0;
                if (turn.FnarrationPosX !== undefined) fnarrationState.posX = Number(turn.FnarrationPosX) || 0;
                if (turn.FnarrationHAlignment !== undefined) fnarrationState.hAlignment = String(turn.FnarrationHAlignment || 'center').toLowerCase();
                if (turn.FnarrationLineSpace !== undefined) fnarrationState.lineSpace = Number(turn.FnarrationLineSpace);
                if (turn.FnarrationLineMargin !== undefined) fnarrationState.lineMargin = Number(turn.FnarrationLineMargin);
                if (turn.FnarrationTextColor !== undefined) {
                    fnarrationState.textColor = String(turn.FnarrationTextColor || 'textWhite');
                    fnarrationState.textColorRGB = null;
                }
                if (turn.FnarrationTextColorRGB !== undefined) {
                    fnarrationState.textColorRGB = String(turn.FnarrationTextColorRGB || '');
                    fnarrationState.textColor = '';
                }
                if (turn.FnarrationOutlineColor !== undefined) fnarrationState.outlineColor = String(turn.FnarrationOutlineColor || 'textBlack');
                if (turn.FnarrationOutlineWeight !== undefined) fnarrationState.outlineWeight = Number(turn.FnarrationOutlineWeight);

                if (turn.textClear === 1) {
                    hideDialogue(dom);
                }
                if (turn.textAvClear === 1) {
                    hideAvDialogue(dom);
                }
                if (turn.narrationEffect === 'out') {
                    await hideNarrationLayer(dom, { instant: curtainClosed, signal: turnSignal });
                    narrationActive = false;
                    narrationLogName = '';
                    narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
                    narrationAnchor = 'center';
                    narrationFontSize = null;
                    narrationLineSpace = null;
                    narrationLineMargin = null;
                    narrationHAlignment = 'center';
                    narrationPosX = 0;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (turn.FnarrationEffect === 'out') {
                    await hideFnarrationLayer(dom, { instant: curtainClosed, signal: turnSignal });
                    resetFnarrationState();
                    fnarrationLogName = '';
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.deleteArmatureList) {
                    effectsManager.deleteArmatureList(turn.deleteArmatureList);
                }
                if (turn.chapterOut) {
                    await effectsManager.playChapterOut({ signal: partSignal });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const narrationStr = turn.narration !== undefined
                    ? String(turn.narration)
                    : (turn.progressNarration !== undefined ? String(turn.progressNarration) : null);
                const isProgressNarration = turn.progressNarration !== undefined;

                const fnarrationStr = turn.Fnarration !== undefined
                    ? String(turn.Fnarration)
                    : (turn.progressFnarration !== undefined ? String(turn.progressFnarration) : null);
                const isProgressFnarration = turn.progressFnarration !== undefined;

                if (narrationActive && dom.narrationText.childElementCount > 0 && !curtainClosed && narrationStr !== null) {
                    dom.narrationText.classList.add('fading-out');
                    await waitMs(NARRATION_TEXT_FADEOUT_MS, partSignal);
                    dom.narrationText.textContent = '';
                    dom.narrationText.classList.remove('fading-out');
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (fnarrationState.active && dom.fnarrationText.childElementCount > 0 && !curtainClosed && fnarrationStr !== null) {
                    dom.fnarrationText.classList.add('fading-out');
                    await waitMs(NARRATION_TEXT_FADEOUT_MS, partSignal);
                    dom.fnarrationText.textContent = '';
                    dom.fnarrationText.classList.remove('fading-out');
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const hasCurtainOut = Boolean(turnChangeOut);
                const isBehindCurtain = curtainClosed || hasCurtainOut || dom.curtain.style.opacity === '1';
                const bgChangeEff = String(turn.bgChangeEffect || '').trim();
                const isEnterWitchSpace = bgChangeEff === 'enterWitchSpace'
                    && !curtainClosed
                    && !hasCurtainOut;
                const isExitWitchSpace = bgChangeEff === 'exitWitchSpace'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;
                const isCameraPan = bgChangeEff === 'cameraPan'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;
                const willBgCrossfade = turnBg !== ''
                    && bgChangeEff === 'fade'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;

                // If BG crossfades on this turn AND characters enter, spawn/warm them up hidden BEFORE
                // the crossfade starts so decoding doesn't hitch the BG fade, then reveal after it completes.
                let charaResult = null;
                if (willBgCrossfade && Array.isArray(turn.chara) && turn.chara.length > 0) {
                    charaResult = await charaManager.applyTurnChara(turn.chara, bundle.assets, resourceBase, {
                        isBehindCurtain,
                        deferEntrance: true,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                let didBgCrossfade = false;
                // Native StoryDataParseJson::parseTurn runs narrationBg (0x47) and
                // narrationEffect: "in" (0x38) BEFORE bg (0x31). Running them in this order
                // ensures e.g. turn 1 `bg:"white" + narrationBg:"narration" + narrationEffect:"in"`
                // fades the dark narration layer over turn 0's black screen before white BG snaps
                // underneath, avoiding a visible white flash.
                const enteringNarration = turn.narrationEffect === 'in' || (narrationStr !== null && !narrationActive);
                if (turn.narrationBg !== undefined) {
                    // Mid-narration BG swap crossfades over 0.4s (StoryNarrationUnit::setBg).
                    const useNarBgFade = !isBehindCurtain && dom.narrationBg.childElementCount > 0;
                    setNarrationBg(dom, turn.narrationBg, bundle.assets, resourceBase, {
                        crossfade: useNarBgFade,
                        instant: isBehindCurtain,
                        durationMs: useNarBgFade ? DEFAULT_FADE_MS : NARRATION_FADE_MS
                    });
                    if (useNarBgFade) {
                        didBgCrossfade = true;
                    }
                }
                if (enteringNarration) {
                    narrationActive = true;
                    dom.narrationText.textContent = '';
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        hAlign: narrationHAlignment,
                        posX: narrationPosX,
                        lineMargin: narrationLineMargin,
                        progressMode: isProgressNarration,
                        instant: isBehindCurtain
                    });
                    if (!isBehindCurtain) {
                        await waitMs(NARRATION_FADE_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (narrationStr !== null && narrationActive) {
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        hAlign: narrationHAlignment,
                        posX: narrationPosX,
                        lineMargin: narrationLineMargin,
                        progressMode: isProgressNarration,
                        instant: false
                    });
                }

                if (turnBg !== '') {
                    if (isEnterWitchSpace) {
                        await effectsManager.playWitchSpaceTransition(
                            () => applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, { signal: turnSignal }),
                            { signal: turnSignal }
                        );
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else if (isExitWitchSpace) {
                        const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                            exitWitchSpace: true,
                            signal: turnSignal
                        });
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (bgResult?.fadePromise) {
                            await bgResult.fadePromise;
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                        }
                    } else if (isCameraPan) {
                        let newSpec = null;
                        try {
                            newSpec = await resolveBgSpec(turnBg, bundle.assets, resourceBase, turnSignal);
                        } catch (err) {
                            if (err?.name !== 'AbortError') newSpec = { kind: 'solid', color: 0x000000 };
                        }
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        const usedCocosPan = newSpec
                            ? await effectsManager.playCameraPanTransition({
                                oldSpec: bgState.currentSpec,
                                newSpec,
                                onCompleteSwap: () => applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, { crossfade: false, signal: turnSignal }),
                                signal: turnSignal
                            })
                            : false;
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (!usedCocosPan) {
                            const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                                crossfade: false,
                                cameraPan: true,
                                signal: turnSignal
                            });
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                            if (bgResult?.fadePromise) {
                                await bgResult.fadePromise;
                                if (applyPendingSkipIfNeeded()) continue;
                                if (stopped || signal.aborted || partSignal.aborted) break;
                            }
                        }
                    } else {
                        const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                            crossfade: willBgCrossfade,
                            cameraPan: false,
                            signal: turnSignal
                        });
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (willBgCrossfade && bgResult?.fadePromise) {
                            await bgResult.fadePromise;
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                        }
                    }
                }

                const willEnterNarration = !curtainClosed && enteringNarration;
                const deferItemsAfterPostReveal = !curtainClosed && (
                    hasCurtainOut ||
                    Boolean(turn.flashEffect) ||
                    willEnterNarration
                );
                let pendingItemPromise = null;
                if (Array.isArray(turn.item) && turn.item.length > 0 && !deferItemsAfterPostReveal) {
                    if (curtainClosed) {
                        await itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                            isBehindCurtain: true,
                            signal: partSignal
                        });
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else {
                        // Mid-scene item appear/hide runs concurrently with chara fadeout/appear
                        pendingItemPromise = itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                            isBehindCurtain: false,
                            signal: partSignal
                        });
                    }
                }

                let armatureWaitPromise = null;
                if (!hasCurtainOut && Array.isArray(turn.armatureList) && turn.armatureList.length > 0) {
                    const armRes = await effectsManager.applyArmatureList(turn.armatureList, bundle.assets, { signal: turnSignal });
                    armatureWaitPromise = armRes?.waitPromise || null;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.turnEffect !== undefined) {
                    await effectsManager.setTurnEffect(turn.turnEffect, {
                        instant: isBehindCurtain,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (!willBgCrossfade && Array.isArray(turn.chara) && turn.chara.length > 0) {
                    charaResult = await charaManager.applyTurnChara(turn.chara, bundle.assets, resourceBase, {
                        isBehindCurtain,
                        deferEntrance: hasCurtainOut,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // Check for dialogue / AV / narration / Fnarration on this turn
                let hasText = false;
                let dialoguePos = null;
                let dialogueText = null;
                let dialogueSpeaker = '';
                let avPos = null;
                let avDialogueText = null;
                let avSpeaker = '';

                if (turn.textLeft !== undefined) {
                    dialoguePos = 'left';
                    dialogueText = String(turn.textLeft);
                    dialogueSpeaker = names.left;
                } else if (turn.textRight !== undefined) {
                    dialoguePos = 'right';
                    dialogueText = String(turn.textRight);
                    dialogueSpeaker = names.right;
                } else if (turn.textCenter !== undefined) {
                    dialoguePos = 'center';
                    dialogueText = String(turn.textCenter);
                    dialogueSpeaker = names.center;
                } else if (turn.text !== undefined) {
                    dialoguePos = 'center';
                    dialogueText = String(turn.text);
                    dialogueSpeaker = names.center || names.left || names.right;
                } else if (turn.textAvLeft !== undefined) {
                    avPos = 'left';
                    avDialogueText = String(turn.textAvLeft);
                    avSpeaker = avNames.left;
                } else if (turn.textAvRight !== undefined) {
                    avPos = 'right';
                    avDialogueText = String(turn.textAvRight);
                    avSpeaker = avNames.right;
                } else if (turn.textAvCenter !== undefined) {
                    avPos = 'center';
                    avDialogueText = String(turn.textAvCenter);
                    avSpeaker = avNames.center;
                }

                const enteringFnarration = turn.FnarrationEffect === 'in' || (fnarrationStr !== null && !fnarrationState.active);
                if (enteringFnarration) {
                    fnarrationState.active = true;
                    dom.fnarrationText.textContent = '';
                    showFnarrationLayer(dom, fnarrationState, bundle.assets, resourceBase, {
                        progressMode: isProgressFnarration,
                        instant: isBehindCurtain
                    });
                    if (!isBehindCurtain) {
                        await waitMs(NARRATION_FADE_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (fnarrationStr !== null && fnarrationState.active) {
                    showFnarrationLayer(dom, fnarrationState, bundle.assets, resourceBase, {
                        progressMode: isProgressFnarration,
                        instant: false
                    });
                }

                // 4. turnChangeOut / questTurnChangeOut (curtain opens to reveal the new scene)
                if (turnChangeOut) {
                    await runCurtainTransition(dom, turnChangeOut, turn.turnChangeOutTime, 'out', {
                        assets: bundle.assets,
                        resourceBase,
                        effectsManager,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (charaResult?.hasDeferredUpdates) {
                        await charaResult.runDeferredUpdates(turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    if (charaResult?.hasDeferredEntrances) {
                        await waitMs(CHARA_POST_FADEOUT_DELAY_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        await charaResult.runDeferredEntrances(turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else if (narrationStr !== null || fnarrationStr !== null) {
                        await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (willBgCrossfade && charaResult?.hasDeferredEntrances) {
                    // BG crossfade finished; wait ~200ms then fade character(s) in (~200ms) right before narration/dialogue
                    await waitMs(CHARA_POST_BG_CROSSFADE_DELAY_MS, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    await charaResult.runDeferredEntrances(turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                } else if (i === 0 && !turnChangeIn && dom.curtain.style.opacity === '1') {
                    // First turn had neither turnChangeIn nor turnChangeOut: reveal stage
                    dom.curtain.style.transitionDuration = `${DEFAULT_FADE_MS}ms`;
                    void dom.curtain.offsetWidth;
                    dom.curtain.style.opacity = '0';
                } else if (didBgCrossfade && (narrationStr !== null || fnarrationStr !== null)) {
                    // Crossfade runs concurrently (500ms); narration line 1 begins ~250ms in (matching 01:08.003 -> 01:08.271)
                    await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // Post-reveal turn-level one-shot effects (`bgEffect`, `flashEffect`, deferred `item`/`armatureList`) & `chapterIn`
                if (hasCurtainOut && Array.isArray(turn.armatureList) && turn.armatureList.length > 0) {
                    const armRes = await effectsManager.applyArmatureList(turn.armatureList, bundle.assets, { signal: turnSignal });
                    armatureWaitPromise = armRes?.waitPromise || null;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (turn.bgEffect) {
                    effectsManager.playBgEffect(turn.bgEffect);
                }
                if (turn.flashEffect) {
                    effectsManager.playFlashEffect(turn.flashEffect);
                }
                if (deferItemsAfterPostReveal && Array.isArray(turn.item) && turn.item.length > 0) {
                    // In native StoryTurnQueueBase, flashEffect is dispatched before item commands
                    // (~5 frames / ~167ms), so fast flashes (150ms) finish before item actions begin.
                    if (turn.flashEffect && !hasCurtainOut) {
                        await waitMs(160, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    pendingItemPromise = itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                        isBehindCurtain: false,
                        signal: partSignal
                    });
                }
                if (armatureWaitPromise) {
                    await armatureWaitPromise;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.movie) {
                    await audioManager.stopAll({ fadeMs: 120 });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    const rawMovie = String(turn.movie).trim();
                    const movieRel = rawMovie.includes('/')
                        ? rawMovie
                        : (/^movie_\d+/i.test(rawMovie) ? `char/${rawMovie}` : `other/${rawMovie}`);
                    const onAbortMovie = () => {
                        void stopUsmMovie({ fadeMs: 0 });
                    };
                    partSignal.addEventListener('abort', onAbortMovie, { once: true });
                    // Native StoryMovieUnit::onMovie calls StoryView::onButtonVisible(false)
                    // before starting CriMovieLayer, then restores buttons in its callback.
                    const prevHudVisibility = dom.hudStage.style.visibility;
                    dom.hudStage.style.visibility = 'hidden';
                    try {
                        await playUsmMovie(movieRel, {
                            fadeInMs: 0,
                            fadeOutMs: 0
                        });
                    } catch (err) {
                        console.warn(`[story-player] Movie playback failed for "${rawMovie}":`, err?.message || err);
                    } finally {
                        dom.hudStage.style.visibility = prevHudVisibility;
                        partSignal.removeEventListener('abort', onAbortMovie);
                    }
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.chapterIn) {
                    activeChapterHandle = await effectsManager.playChapterIn(storyId, { signal: partSignal });
                    if (stopped || signal.aborted || partSignal.aborted) {
                        activeChapterHandle = null;
                        break;
                    }
                    if (activeChapterHandle) {
                        await activeChapterHandle.stayReadyPromise;
                        activeChapterHandle = null;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                }

                const startTurnVoices = () => {
                    // Turn-level voices are off-screen speakers/narration: actorKey null so they never
                    // drive on-stage lip-sync. Only chara[] voices bind to an actor.
                    const specs = [];
                    if (turn.voice) {
                        specs.push({ kind: 'voice', name: turn.voice, isAutoStop: false, actorKey: null });
                    }
                    if (turn.voiceFull) {
                        specs.push({ kind: 'voiceFull', name: turn.voiceFull, isAutoStop: false, actorKey: null });
                    }
                    if (turn.voiceFullAuto) {
                        specs.push({ kind: 'voiceFull', name: turn.voiceFullAuto, isAutoStop: true, actorKey: null });
                    }
                    if (Array.isArray(turn.chara)) {
                        for (const ch of turn.chara) {
                            if (!ch || typeof ch !== 'object') continue;
                            let kind = null;
                            let name = null;
                            let isAutoStop = false;
                            if (ch.voice) {
                                kind = 'voice';
                                name = ch.voice;
                            } else if (ch.voiceFull) {
                                kind = 'voiceFull';
                                name = ch.voiceFull;
                            } else if (ch.voiceFullAuto) {
                                kind = 'voiceFull';
                                name = ch.voiceFullAuto;
                                isAutoStop = true;
                            }
                            if (!name) continue;
                            const actorKey = charaManager.resolveActorKey(ch);
                            const lipState = actorKey
                                ? charaManager.getLipSynchState(actorKey)
                                : { mainLipSynch: true, dollLipSynch: false };
                            specs.push({
                                kind,
                                name,
                                isAutoStop,
                                actorKey,
                                mainLipSynch: ch.lipSynch !== undefined ? Number(ch.lipSynch) !== 0 : lipState.mainLipSynch,
                                dollLipSynch: ch.dollLipSynch !== undefined ? Number(ch.dollLipSynch) === 1 : lipState.dollLipSynch
                            });
                        }
                    }

                    if (specs.length === 0) {
                        return {
                            hasVoice: false,
                            anyStartedPromise: Promise.resolve(false),
                            allEndedPromise: Promise.resolve()
                        };
                    }

                    const endedPromises = [];
                    const promises = specs.map((spec) => {
                        let lipHandle = null;
                        let resolveEnd = null;
                        endedPromises.push(new Promise((res) => { resolveEnd = res; }));
                        const onAbortVoice = () => resolveEnd?.();
                        if (partSignal) partSignal.addEventListener('abort', onAbortVoice, { once: true });

                        return audioManager.playVoice({
                            kind: spec.kind,
                            name: spec.name,
                            isAutoStop: spec.isAutoStop,
                            actorKey: spec.actorKey,
                            onAnalyserReady: (analyser, freqBuf) => {
                                if (spec.actorKey && (spec.mainLipSynch || spec.dollLipSynch)) {
                                    lipHandle = charaManager.startAudioLipSync(spec.actorKey, analyser, freqBuf, {
                                        dollLipSynch: spec.dollLipSynch && !spec.mainLipSynch
                                    });
                                }
                            },
                            onEnded: () => {
                                lipHandle?.stop();
                                lipHandle = null;
                                if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
                                resolveEnd?.();
                            }
                        }).then((started) => {
                            if (!started) {
                                if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
                                resolveEnd?.();
                            }
                            return started;
                        }).catch(() => {
                            if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
                            resolveEnd?.();
                            return false;
                        });
                    });

                    return {
                        hasVoice: true,
                        anyStartedPromise: Promise.all(promises).then((results) => results.some(Boolean)),
                        allEndedPromise: Promise.all(endedPromises).then(() => {})
                    };
                };

                // Start text animation AFTER curtain opens
                const activeDlgText = dialogueText !== null ? dialogueText : avDialogueText;
                const activeDlgPos = dialoguePos || avPos;
                let turnVoiceStatus = null;
                let turnLogCharCount = 0;

                if (activeDlgText !== null) {
                    // In native StoryTurnQueueBase (1 cmd / 30fps frame), chara onPos and
                    // post-curtain turn commands (bgm/chara/name/textBg) run ~4-5 frames
                    // (~150ms) before text* opens the dialogue box.
                    const isOpeningFreshBox = !dom.speechBox.classList.contains('visible')
                        && !dom.avBox.classList.contains('visible');
                    if (charaResult?.hasImmediateEntrance || hasCurtainOut || (isOpeningFreshBox && Array.isArray(turn.chara) && turn.chara.length > 0)) {
                        await waitMs(CHARA_PRE_DIALOGUE_LEAD_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    hasText = true;
                    narrationActive = false;
                    const activeSpeaker = dialogueText !== null ? dialogueSpeaker : avSpeaker;
                    const logPos = (dialogueText !== null && turn.text !== undefined
                        && turn.textLeft === undefined && turn.textRight === undefined && turn.textCenter === undefined)
                        ? 'etc'
                        : (activeDlgPos || 'left');
                    pushLogEntry({ kind: 'dialogue', pos: logPos, speaker: activeSpeaker, text: activeDlgText });
                    turnLogCharCount = parseStoryTextWithDirectives(activeDlgText).tokens.length;
                    if (dialogueText !== null) {
                        const replacingBox = dom.speechBox.classList.contains('visible');
                        prepareDialogueBox(dom, {
                            position: dialoguePos,
                            speaker: dialogueSpeaker,
                            isShout: turn.textBg === 'shout'
                        });
                        // Native StoryMessageUnit::messageAnimation plays SE #3 (1004_adv_word)
                        // whenever a new dialogue box replaces an already-visible one.
                        if (replacingBox) {
                            audioManager.playSe('1004_adv_word').catch(() => {});
                        }
                    } else {
                        const replacingAvBox = dom.avBox.classList.contains('visible');
                        prepareAvBox(dom, {
                            position: avPos,
                            speaker: avSpeaker,
                            textColor: textAvColorRGB || textAvColor,
                            nameColor: nameAvColorRGB || nameAvColor
                        });
                        // Native StorySubtitleUnit::textStart also plays SE #3 (1004_adv_word)
                        // when replacing an already-visible subtitle box.
                        if (replacingAvBox) {
                            audioManager.playSe('1004_adv_word').catch(() => {});
                        }
                    }
                    const speakerSlotPos = activeDlgPos === 'left' ? 0 : (activeDlgPos === 'right' ? 2 : 1);
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    charaManager.onMessageStart();
                    turnVoiceStatus = startTurnVoices();
                    if (!turnVoiceStatus.hasVoice) {
                        activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                            charaList: turn.chara,
                            text: activeDlgText,
                            signal: partSignal
                        });
                    }
                    await waitMs(DIALOGUE_PRE_TYPE_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;

                    const targetTextEl = dialogueText !== null ? dom.speechText : dom.avText;
                    const tw = startTypewriter(targetTextEl, activeDlgText, { onDirective: handleInlineDirective });
                    activeTypewriter = tw;
                    if (turnVoiceStatus.hasVoice) {
                        turnVoiceStatus.anyStartedPromise.then((started) => {
                            if (!started && !stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw && !tw.isFinished() && !activeLipSync) {
                                activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                                    charaList: turn.chara,
                                    text: activeDlgText,
                                    signal: partSignal
                                });
                            }
                        });
                    }
                    const lipForTurn = activeLipSync;
                    tw.promise.then(async () => {
                        if (!turnVoiceStatus.hasVoice && lipForTurn && activeLipSync === lipForTurn) {
                            lipForTurn.stop();
                            activeLipSync = null;
                        } else if (activeLipSync) {
                            activeLipSync.stop();
                            activeLipSync = null;
                        }
                        if (stopped || signal.aborted || partSignal.aborted || activeTypewriter !== tw) return;
                        if (dialogueText !== null) {
                            await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                            if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                                dom.nextIndicator.classList.add('visible');
                            }
                        } else if (avDialogueText !== null) {
                            await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                            if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                                // Native StorySubtitleUnit::addText scales glyphs via adjustFontSprite for [fontSize:N]
                                // without shrinking the 23px Label::getContentSize().width, so ef_adv_tap sits at
                                // unscaledWidth + 30 (left = unscaledWidth + 5 for 50px indicator).
                                const avFsMatch = avDialogueText.match(/\[fontSize:(\d+(?:\.\d+)?)\]/i);
                                const avFs = avFsMatch ? Number(avFsMatch[1]) : 23;
                                const wrapW = dom.avTextWrap.offsetWidth || 0;
                                if (wrapW > 0 && Number.isFinite(avFs) && avFs > 0 && avFs < 23) {
                                    const nativeUnscaledW = wrapW * (23 / avFs);
                                    const clampedLeft = Math.min(nativeUnscaledW + 5, 1024 - 332 - 50);
                                    dom.avNextIndicator.style.left = `${Math.round(clampedLeft)}px`;
                                } else {
                                    dom.avNextIndicator.style.left = '';
                                }
                                dom.avNextIndicator.classList.add('visible');
                            }
                        }
                    });
                } else if (narrationStr !== null) {
                    hasText = true;
                    pushLogEntry({ kind: 'narration', speaker: narrationLogName, text: narrationStr });
                    turnLogCharCount = parseStoryTextWithDirectives(narrationStr).tokens.length;
                    turnVoiceStatus = startTurnVoices();
                    activeTypewriter = isProgressNarration
                        ? startTypewriter(dom.narrationText, narrationStr, { charsPerSec: 50, onDirective: handleInlineDirective, reserveLayout: true })
                        : startNarrationReveal(dom.narrationText, narrationStr, { onDirective: handleInlineDirective });
                } else if (fnarrationStr !== null) {
                    hasText = true;
                    pushLogEntry({ kind: 'narration', speaker: fnarrationLogName, text: fnarrationStr });
                    turnLogCharCount = parseStoryTextWithDirectives(fnarrationStr).tokens.length;
                    turnVoiceStatus = startTurnVoices();
                    activeTypewriter = isProgressFnarration
                        ? startTypewriter(dom.fnarrationText, fnarrationStr, { charsPerSec: 50, onDirective: handleInlineDirective, reserveLayout: true })
                        : startNarrationReveal(dom.fnarrationText, fnarrationStr, {
                            lineAnimMs: 700,
                            lineDelayMs: 900,
                            onDirective: handleInlineDirective
                        });
                } else {
                    turnVoiceStatus = startTurnVoices();
                }

                if (turn.inputText) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    await waitForInputText(turn.inputText, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // 5. Branch choice (`select`) vs Advance trigger (`autoTurnNoDelay` / `autoTurnLast` vs tap/auto)
                const hasSelect = Array.isArray(turn.select) && turn.select.length > 0;
                if (hasSelect) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const chosen = await waitForChoice(turn.select, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (chosen && chosen.group) {
                        const branchTurns = getStoryGroup(bundle.json, chosen.group);
                        if (branchTurns.length > 0) {
                            currentGroupKey = chosen.group;
                            turns = branchTurns;
                            i = 0;
                            updateSkipButtonState();
                            continue;
                        }
                    }
                } else if (Number(turn.autoTurnNoDelay) === 1) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    if (applyPendingSkipIfNeeded()) continue;
                } else if (turn.autoTurnLast != null) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    let autoLastMs = Math.max(0, Number(turn.autoTurnLast)) * 1000;
                    // Native 30fps command dispatch + synchronous Live2D creation places the next turn's
                    // chara crossfade right around peak white (~350ms into 400ms FadeIn + 50ms Hold) and
                    // its dialogue box ~150ms later (via CHARA_PRE_DIALOGUE_LEAD_MS) on non-text slow-flash
                    // transition turns (e.g. flashWhiteSlow1 + autoTurnLast: 0.1).
                    if (!hasText && turn.flashEffect && String(turn.flashEffect).toLowerCase().includes('slow')) {
                        autoLastMs = Math.max(autoLastMs, 350);
                    }
                    // Native StoryTurnQueueBase dispatches 1 command per 30fps frame (~133-167ms for
                    // chara cheek/face/motion + autoTurnLast), allowing Live2D pose FadeInTime (0.2s)
                    // to settle before the next turn's wipe/curtain reveals the character.
                    if (!hasText && Array.isArray(turn.chara) && turn.chara.length > 0 && parallelVisuals.length === 0) {
                        if (charaResult?.hasImmediateEntrance) {
                            autoLastMs += 150;
                        } else {
                            autoLastMs = Math.max(autoLastMs, 160);
                        }
                    }
                    await waitAutoTurnDelay(autoLastMs, turnSignal, skippableAutoTurn);
                    if (applyPendingSkipIfNeeded()) continue;
                } else if (hasAutoTurnFirst) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    const remainingMs = Math.max(0, autoTurnFirstDeadline - performance.now());
                    if (remainingMs > 0) {
                        await waitAutoTurnDelay(remainingMs, turnSignal, skippableAutoTurn);
                        if (applyPendingSkipIfNeeded()) continue;
                    }
                } else if (!isBehindCurtain || hasText || turn.chapterIn || turnChangeOut) {
                    if (!hasText && pendingItemPromise) {
                        await pendingItemPromise;
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    await waitForTap(turnSignal, {
                        textPromise: activeTypewriter?.promise || Promise.resolve(),
                        voiceDonePromise: turnVoiceStatus?.allEndedPromise || Promise.resolve(),
                        hasVoice: Boolean(turnVoiceStatus?.hasVoice),
                        isDialogue: activeDlgText !== null,
                        charCount: turnLogCharCount
                    });
                    clearAutoTimer();
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (activeTypewriter) {
                        activeTypewriter.cancel();
                        activeTypewriter = null;
                    }
                    if (applyPendingSkipIfNeeded()) continue;
                } else {
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    // Pure setup/transition turn with no text and no autoTurnLast
                    await waitMs(60, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                }
            }
            partSignal.removeEventListener('abort', onPartAbortForGroup);
            dom.skipBtn.classList.remove('disabled');
        }
        if (!pausedByUser && !stopped) {
            const bm = getStoryBookmark();
            if (meta?.resumed || (bm && bm.storyIds[0] === ids[0])) {
                clearStoryBookmark();
            }
        }
    } finally {
        stopped = true;
        setBackgroundActivity('story-playback', false);
        clearAutoTimer();
        activeChapterHandle = null;
        logOpen = false;
        pauseOpen = false;
        selectOpen = false;
        inputOpen = false;
        autoTurnSkipResolver = null;
        await stopUsmMovie({ fadeMs: 0 });
        if (activeLipSync) {
            activeLipSync.stop();
            activeLipSync = null;
        }
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        const showExitFade = !externalStop && Boolean(dom.overlay.parentNode);
        if (showExitFade) {
            dom.hudStage.style.visibility = 'hidden';
            showStoryExitCurtain();
        }
        const disposeAudioPromise = audioManager
            ? audioManager.dispose()
            : Promise.resolve();
        audioManager = null;
        charaManager.stopAllLipSync({ instant: true });
        charaManager.clearAll();
        itemManager.clearAll();
        effectsManager?.clearAll();
        clearPixiBg(storyBgContainer, bgState);
        try {
            if (storyPixiRoot.parent) storyPixiRoot.parent.removeChild(storyPixiRoot);
            storyPixiRoot.destroy({ children: true });
        } catch {}
        window.removeEventListener('mrv2:viewportChange', syncHandler);
        window.removeEventListener('resize', syncHandler);
        dom.overlay.removeEventListener('pointerdown', onOverlayPointerDown);
        dom.overlay.removeEventListener('click', onOverlayClick);
        window.removeEventListener('keydown', onKeyDown, true);
        if (dom.overlay.parentNode) {
            dom.overlay.parentNode.removeChild(dom.overlay);
        }
        await hideStoryLoading({ instant: showExitFade });
        if (showExitFade) {
            await Promise.all([
                disposeAudioPromise,
                new Promise((r) => setTimeout(r, 300))
            ]);
            restoreUnderlyingScene();
            if (!externalStop) {
                fadeOutStoryExitCurtain(550);
            }
        } else {
            await disposeAudioPromise;
            restoreUnderlyingScene();
        }
        activeSession = null;
    }
}
