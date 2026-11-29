// magica/js/story/story-player.js — Magia Record ADV Story Stage & Turn Sequencer (Step 4).
//
// Manages the viewport-clipped 1024 x viewH Story Stage, PIXI Story BG & Live2D/sprite characters,
// curtain transitions, dialogue/narration rendering, audio/lip-sync, and the turn sequencer.

import { magicaUrl } from '../paths.js';
import { setBgVisible } from '../engine/bg.js';
import { setTapEffectSuppressed } from '../engine/common-events.js';
import { preloadStory, resolveStoryResourceBase } from './story-loader.js';
import { showStoryLoading, hideStoryLoading } from './story-loading.js';
import { startTypewriter, startNarrationReveal } from './story-text.js';
import { createStoryCharaManager } from './story-chara.js';
import { createStoryAudioManager } from './story-audio.js';

const WORLD_W = 1024;
const HOME16_H = 576;
const DEFAULT_FADE_MS = 450;
const FAST_FADE_MS = 180;
const BG_CROSSFADE_MS = 500;
const CHARA_POST_BG_CROSSFADE_DELAY_MS = 200;
const CHARA_POST_FADEOUT_DELAY_MS = 100;
const NARRATION_POST_FADEOUT_DELAY_MS = 250;
const NARRATION_TEXT_FADEOUT_MS = 80;
const DIALOGUE_PRE_TYPE_DELAY_MS = 100;
const DIALOGUE_ARROW_DELAY_MS = 200;
const DEFAULT_NARRATION_COVER_OPACITY = 185;
const NARRATION_VIGNETTE_URL = magicaUrl('resource/image_native/story/narration.png');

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

function syncStageBounds(overlayEl, stageEl, hudStageEl) {
    if (!overlayEl || !stageEl) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        overlayEl.style.left = `${Math.floor(camera.x)}px`;
        overlayEl.style.top = `${Math.floor(camera.y)}px`;
        overlayEl.style.width = `${Math.ceil(vp.viewW * scale)}px`;
        overlayEl.style.height = `${Math.ceil(vp.viewH * scale)}px`;
        stageEl.style.width = `${vp.viewW}px`;
        stageEl.style.height = `${vp.viewH}px`;
        stageEl.style.transform = `scale(${scale})`;
        if (hudStageEl) {
            hudStageEl.style.width = `${vp.viewW}px`;
            hudStageEl.style.height = `${vp.viewH}px`;
            hudStageEl.style.transform = `scale(${scale})`;
        }
    } else {
        const w = window.innerWidth || 1024;
        const h = window.innerHeight || 576;
        const scale = Math.min(w / 1024, h / 576);
        overlayEl.style.left = '0px';
        overlayEl.style.top = '0px';
        overlayEl.style.width = '100vw';
        overlayEl.style.height = '100vh';
        stageEl.style.width = '1024px';
        stageEl.style.height = '576px';
        stageEl.style.transform = `scale(${scale})`;
        if (hudStageEl) {
            hudStageEl.style.width = '1024px';
            hudStageEl.style.height = '576px';
            hudStageEl.style.transform = `scale(${scale})`;
        }
    }
}

function createStageDom(onSkipClick) {
    const overlay = document.createElement('div');
    overlay.id = 'storyPlayerOverlay';
    overlay.setAttribute('aria-label', 'Story playback');

    const itemLayer = document.createElement('div');
    itemLayer.className = 'storyItemLayer';

    const narrationBg = document.createElement('div');
    narrationBg.className = 'storyNarrationBg';

    const narrationCover = document.createElement('div');
    narrationCover.className = 'storyNarrationCover';

    // Scaled 1024 x viewH UI stage for dialogue & narration text
    const stage = document.createElement('div');
    stage.className = 'storyStage';

    const dialogueLayer = document.createElement('div');
    dialogueLayer.className = 'storyDialogueLayer';

    const narrationWrap = document.createElement('div');
    narrationWrap.className = 'storyNarrationWrap';
    const narrationText = document.createElement('div');
    narrationText.className = 'storyNarrationText';
    narrationWrap.appendChild(narrationText);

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

    dialogueLayer.appendChild(narrationWrap);
    dialogueLayer.appendChild(speechBox);
    stage.appendChild(dialogueLayer);

    // Full-bleed transition curtain (above dialogue/BG, below HUD)
    const curtain = document.createElement('div');
    curtain.className = 'storyCurtain';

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

    hudLayer.appendChild(skipBtn);
    hudStage.appendChild(hudLayer);

    const tapLayer = document.createElement('div');
    tapLayer.className = 'storyTapLayer';
    hudStage.appendChild(tapLayer);

    overlay.appendChild(itemLayer);
    overlay.appendChild(narrationBg);
    overlay.appendChild(narrationCover);
    overlay.appendChild(stage);
    overlay.appendChild(curtain);
    overlay.appendChild(hudStage);

    return {
        overlay,
        stage,
        hudStage,
        tapLayer,
        itemLayer,
        narrationWrap,
        narrationBg,
        narrationCover,
        narrationText,
        speechBox,
        speakerName,
        speechText,
        nextIndicator,
        curtain,
        skipBtn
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
        if (slide.__mrIsSolidBg) {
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

async function applyPixiBackground(bgContainer, bgState, bgName, assets, resourceBase, { crossfade = false, signal = null } = {}) {
    if (!bgContainer || bgContainer.destroyed) return { fadePromise: Promise.resolve() };
    const raw = String(bgName || '').trim();
    if (!raw) return { fadePromise: Promise.resolve() };

    const myLoadToken = ++bgState.loadToken;
    const lower = raw.toLowerCase();
    let slide;

    if (lower === 'white' || BLACK_BG_KEYWORDS.has(lower)) {
        const g = new PIXI.Graphics();
        g.__mrIsSolidBg = true;
        g.__mrSolidColor = lower === 'white' ? 0xffffff : 0x000000;
        slide = g;
    } else if (!/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        console.warn(`[story-player] Unrecognized background keyword "${raw}", falling back to black`);
        const g = new PIXI.Graphics();
        g.__mrIsSolidBg = true;
        g.__mrSolidColor = 0x000000;
        slide = g;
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
            const tex = new PIXI.Texture(new PIXI.BaseTexture(img));
            const sp = new PIXI.Sprite(tex);
            sp.anchor.set(0.5, 0.5);
            sp.__mrNaturalW = tex.width || img.naturalWidth || WORLD_W;
            sp.__mrNaturalH = tex.height || img.naturalHeight || 768;
            slide = sp;
        } else {
            const g = new PIXI.Graphics();
            g.__mrIsSolidBg = true;
            g.__mrSolidColor = 0x000000;
            slide = g;
        }
    }

    if (crossfade && bgContainer.children.length > 0) {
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
        if (bgContainer.children[0]) {
            bgContainer.children[0].alpha = 1;
        }
        slide.alpha = 0;
        bgContainer.addChild(slide);
        syncPixiBgLayout(bgContainer);

        const fadePromise = new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                if (bgState.fadeResolve === finish) bgState.fadeResolve = null;
                if (signal) signal.removeEventListener('abort', onAbort);
                resolve();
            };
            const onAbort = () => {
                if (myFadeToken === bgState.fadeToken && bgState.fadeRafId) {
                    cancelAnimationFrame(bgState.fadeRafId);
                    bgState.fadeRafId = 0;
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
                const t = Math.min(1, (now - start) / BG_CROSSFADE_MS);
                slide.alpha = t;
                if (t < 1) {
                    bgState.fadeRafId = requestAnimationFrame(step);
                } else {
                    bgState.fadeRafId = 0;
                    while (bgContainer.children.length > 1 && bgContainer.children[0] !== slide) {
                        destroyPixiSlide(bgContainer.children[0]);
                    }
                    finish();
                }
            };
            bgState.fadeRafId = requestAnimationFrame(step);
        });
        return { fadePromise };
    }

    clearPixiBg(bgContainer, bgState);
    bgContainer.addChild(slide);
    syncPixiBgLayout(bgContainer);
    return { fadePromise: Promise.resolve() };
}

async function runCurtainTransition(dom, kind, customTimeSec, direction, signal) {
    if (!kind || signal?.aborted) return;
    const lower = String(kind).toLowerCase();
    const isWhite = lower.includes('white');
    const isFast = lower.includes('fast');
    const durationMs = Number.isFinite(Number(customTimeSec)) && Number(customTimeSec) >= 0
        ? Math.round(Number(customTimeSec) * 1000)
        : (isFast ? FAST_FADE_MS : DEFAULT_FADE_MS);

    dom.curtain.classList.toggle('white', isWhite);
    dom.curtain.style.transitionDuration = `${durationMs}ms`;

    // Force style flush so opacity transition always triggers
    void dom.curtain.offsetWidth;
    dom.curtain.style.opacity = direction === 'in' ? '1' : '0';

    await waitMs(durationMs, signal);
}

function hideDialogue(dom) {
    dom.speechBox.classList.remove('visible');
    dom.nextIndicator.classList.remove('visible');
}

function setNarrationBg(dom, bgName, assets, resourceBase, { instant = false, crossfade = false, durationMs = BG_CROSSFADE_MS } = {}) {
    const raw = String(bgName || '').trim();
    dom.narrationBg.style.transitionDuration = instant ? '0ms' : '350ms';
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
    dom.narrationCover.style.transitionDuration = instant ? '0ms' : '350ms';
    if (instant) void dom.narrationCover.offsetWidth;
    dom.narrationCover.style.backgroundColor = `rgba(0, 0, 0, ${alpha})`;
}

function showNarrationLayer(dom, { anchor, coverOpacity, fontSize, lineSpace, instant = false }) {
    hideDialogue(dom);
    dom.narrationWrap.classList.add('active');
    dom.narrationWrap.classList.toggle('anchor-bottom', anchor === 'bottom');
    dom.narrationText.style.fontSize = fontSize ? `${fontSize}px` : '';
    dom.narrationText.style.gap = lineSpace != null ? `${Math.max(8, Math.round(lineSpace))}px` : '';
    setNarrationCover(dom, coverOpacity, { instant });
}

async function hideNarrationLayer(dom, { instant = false, signal = null } = {}) {
    const hasVisual = dom.narrationWrap.classList.contains('active')
        || dom.narrationBg.childElementCount > 0
        || dom.narrationBg.style.opacity === '1';
    if (!hasVisual) return;
    if (instant) {
        dom.narrationText.textContent = '';
        dom.narrationText.classList.remove('fading-out');
        setNarrationBg(dom, '', null, '', { instant: true });
        setNarrationCover(dom, 0, { instant: true });
        dom.narrationWrap.classList.remove('active', 'anchor-bottom');
        return;
    }
    dom.narrationText.classList.add('fading-out');
    dom.narrationBg.style.transitionDuration = '350ms';
    dom.narrationBg.style.opacity = '0';
    setNarrationCover(dom, 0, { instant: false });
    await waitMs(350, signal);
    dom.narrationText.textContent = '';
    dom.narrationText.classList.remove('fading-out');
    dom.narrationBg.textContent = '';
    dom.narrationWrap.classList.remove('active', 'anchor-bottom');
}

function prepareDialogueBox(dom, { position, speaker, isShout }) {
    hideNarrationLayer(dom, { instant: true });
    const hasName = Boolean(speaker && !isShout);
    dom.speechBox.className = 'storySpeechBox visible';
    if (isShout) {
        dom.speechBox.classList.add('style-shout');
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
    activeSession.stop();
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
    let partController = null;

    const skipCurrentPart = () => {
        if (stopped) return;
        if (partController) partController.abort();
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

    const stop = () => {
        if (stopped) return;
        stopped = true;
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

    activeSession = { stop, meta, ids };

    const dom = createStageDom(skipCurrentPart);
    const storyPixiRoot = new PIXI.Container();
    const storyBgContainer = new PIXI.Container();
    const storyCharaContainer = new PIXI.Container();
    storyCharaContainer.sortableChildren = true;
    storyPixiRoot.addChild(storyBgContainer);
    storyPixiRoot.addChild(storyCharaContainer);

    const bgState = { loadToken: 0, fadeToken: 0, fadeRafId: 0, fadeResolve: null };
    const charaManager = createStoryCharaManager(storyCharaContainer);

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
            storyCharaContainer.position.set(-(vp.viewLeft || 0), -(vp.viewTop || 0));
        }
        syncPixiBgLayout(storyBgContainer);
        charaManager.onViewportChange();
    };

    const syncHandler = () => {
        syncStageBounds(dom.overlay, dom.stage, dom.hudStage);
        syncPixiContainers();
    };

    const handleAdvanceInput = () => {
        if (stopped) return;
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
        if (e.target.closest('.storySkipBtn')) return;
        handleAdvanceInput();
    };

    const onKeyDown = (e) => {
        if (stopped) return;
        audioManager?.resume();
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            stop();
        } else if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            handleAdvanceInput();
        }
    };

    const waitForTap = (partSignal) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted) {
            resolve();
            return;
        }
        tapResolver = resolve;
    });

    let underlyingSuspended = false;
    let prevUiDisplay = '';
    let prevSceneBgVisible = true;
    let prevWorldVisible = true;

    const suspendUnderlyingScene = () => {
        if (underlyingSuspended) return;
        underlyingSuspended = true;
        setTapEffectSuppressed(true);
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            prevUiDisplay = uiLayer.style.display;
            uiLayer.style.display = 'none';
        }
        setBgVisible(false);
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

        for (let partIdx = 0; partIdx < ids.length; partIdx++) {
            if (stopped || signal.aborted) break;
            if (partIdx > 0) {
                await audioManager.stopAll({ fadeMs: 120 });
            }
            const storyId = ids[partIdx];
            partController = new AbortController();
            const partSignal = partController.signal;

            // Show native Loading screen while fetching & preloading this part
            await showStoryLoading();
            if (stopped || signal.aborted) break;

            // Hide underlying SPA menu + Cocos BG/world while Story Player owns the viewport
            suspendUnderlyingScene();

            const bundle = await preloadStory(storyId, { signal });
            if (stopped || signal.aborted) break;

            audioManager.setPartAssets(bundle.assets);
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
                syncStageBounds(dom.overlay, dom.stage, dom.hudStage);
                syncPixiContainers();
                document.body.appendChild(dom.overlay);
                window.addEventListener('mrv2:viewportChange', syncHandler);
                window.addEventListener('resize', syncHandler);
                dom.overlay.addEventListener('pointerdown', onOverlayPointerDown);
                dom.overlay.addEventListener('click', onOverlayClick);
                window.addEventListener('keydown', onKeyDown, true);
            }

            // Reset stage state cleanly for this part
            clearPixiBg(storyBgContainer, bgState);
            charaManager.clearAll();
            hideDialogue(dom);
            hideNarrationLayer(dom, { instant: true });
            dom.curtain.classList.remove('white');
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';

            await hideStoryLoading();
            if (stopped || signal.aborted || partSignal.aborted) continue;

            const turns = getStoryGroup(bundle.json, 'group_1');
            const names = { left: '', right: '', center: '' };
            let narrationActive = false;
            let narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
            let narrationAnchor = 'center';
            let narrationFontSize = null;
            let narrationLineSpace = null;

            const handleInlineDirective = (d) => {
                if (!d || !audioManager || stopped || signal.aborted || partSignal.aborted) return;
                const tag = d.tag;
                const val = d.value;
                if (tag === 'se') audioManager.playSe(val).catch(() => {});
                else if (tag === 'surround') audioManager.playSurround(val).catch(() => {});
                else if (tag === 'jingle') audioManager.playJingle(val).catch(() => {});
                else if (tag === 'bgm') audioManager.playBgm(val).catch(() => {});
                else if (tag === 'voice') audioManager.playVoice({ kind: 'voice', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefull') audioManager.playVoice({ kind: 'voiceFull', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefullauto') audioManager.playVoice({ kind: 'voiceFull', name: val, isAutoStop: true }).catch(() => {});
                else if (tag === 'voicestop' || tag === 'voicefullstop') audioManager.stopVoiceByKey(val);
            };

            for (let i = 0; i < turns.length; i++) {
                if (stopped || signal.aborted || partSignal.aborted) break;
                const turn = turns[i];
                if (!turn || Array.isArray(turn) || typeof turn !== 'object') continue;

                // Stop auto-stop voices from previous turn and any explicit stop cues right at turn boundary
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

                // 1. autoTurnFirst delay (if present)
                if (turn.autoTurnFirst != null && Number(turn.autoTurnFirst) > 0) {
                    await waitMs(Number(turn.autoTurnFirst) * 1000, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // 2. turnChangeIn (curtain closes over previous scene BEFORE swapping BG/chara/text)
                const curtainClosed = Boolean(turn.turnChangeIn);
                if (turn.turnChangeIn) {
                    await runCurtainTransition(dom, turn.turnChangeIn, turn.turnChangeInTime, 'in', partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    // Closing the curtain always clears previous dialogue & characters behind it
                    hideDialogue(dom);
                    charaManager.clearAll();
                }

                // Dispatch turn-level BGM, surround, jingle, and SE
                if (turn.bgmFadeOut != null && Number(turn.bgmFadeOut) > 0) {
                    audioManager.fadeOutBgm(Number(turn.bgmFadeOut));
                }
                if (turn.bgm !== undefined) {
                    audioManager.playBgm(turn.bgm).catch(() => {});
                }
                if (turn.surround !== undefined) {
                    audioManager.playSurround(turn.surround).catch(() => {});
                }
                if (turn.jingle !== undefined) {
                    audioManager.playJingle(turn.jingle).catch(() => {});
                }
                if (turn.se !== undefined) {
                    audioManager.playSe(turn.se).catch(() => {});
                }

                // 3. Apply persistent state & visual updates
                if (turn.nameLeft !== undefined) names.left = String(turn.nameLeft || '');
                if (turn.nameRight !== undefined) names.right = String(turn.nameRight || '');
                if (turn.nameCenter !== undefined) names.center = String(turn.nameCenter || '');

                if (turn.narrationCoverOpacity !== undefined) {
                    narrationCoverOpacity = Number(turn.narrationCoverOpacity);
                }
                if (turn.narrationAnchor !== undefined) {
                    narrationAnchor = String(turn.narrationAnchor || 'center');
                }
                if (turn.narrationFontSize !== undefined) {
                    narrationFontSize = Number(turn.narrationFontSize) || null;
                }
                if (turn.narrationLineSpace !== undefined) {
                    narrationLineSpace = Number(turn.narrationLineSpace);
                }

                if (turn.textClear === 1) {
                    hideDialogue(dom);
                }
                if (turn.narrationEffect === 'out') {
                    await hideNarrationLayer(dom, { instant: curtainClosed, signal: partSignal });
                    narrationActive = false;
                    narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
                    narrationAnchor = 'center';
                    narrationFontSize = null;
                    narrationLineSpace = null;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // If we're already in narration and this turn transitions BG/text, fade out old
                // narration text quickly (~80ms) before crossfading the BG (matching in-game).
                const narrationStr = turn.narration !== undefined
                    ? String(turn.narration)
                    : (turn.Fnarration !== undefined ? String(turn.Fnarration) : null);

                if (narrationActive && dom.narrationText.childElementCount > 0 && !curtainClosed) {
                    dom.narrationText.classList.add('fading-out');
                    await waitMs(NARRATION_TEXT_FADEOUT_MS, partSignal);
                    dom.narrationText.textContent = '';
                    dom.narrationText.classList.remove('fading-out');
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const hasCurtainOut = Boolean(turn.turnChangeOut);
                const isBehindCurtain = curtainClosed || hasCurtainOut || dom.curtain.style.opacity === '1';
                const willBgCrossfade = turn.bg !== undefined
                    && turn.bg !== ''
                    && turn.bgChangeEffect === 'fade'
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
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                let didBgCrossfade = false;
                if (turn.bg !== undefined && turn.bg !== '') {
                    const bgResult = await applyPixiBackground(storyBgContainer, bgState, turn.bg, bundle.assets, resourceBase, {
                        crossfade: willBgCrossfade,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (willBgCrossfade && bgResult?.fadePromise) {
                        await bgResult.fadePromise;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                }

                if (turn.narrationBg !== undefined) {
                    // Changing narrationBg while already visible always crossfades (~500ms) even without bgChangeEffect: "fade"
                    const useNarBgFade = !isBehindCurtain && dom.narrationBg.childElementCount > 0;
                    setNarrationBg(dom, turn.narrationBg, bundle.assets, resourceBase, {
                        crossfade: useNarBgFade,
                        instant: isBehindCurtain
                    });
                    if (useNarBgFade) {
                        didBgCrossfade = true;
                    }
                }

                if (!willBgCrossfade && Array.isArray(turn.chara) && turn.chara.length > 0) {
                    charaResult = await charaManager.applyTurnChara(turn.chara, bundle.assets, resourceBase, {
                        isBehindCurtain,
                        deferEntrance: hasCurtainOut,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // Check for dialogue or narration on this turn
                let hasText = false;
                let dialoguePos = null;
                let dialogueText = null;
                let dialogueSpeaker = '';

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
                }

                // If narration is entering (including silent `narrationEffect: "in"` flashbacks),
                // set the dim cover behind the curtain BEFORE lifting it so it never pops dark.
                const enteringNarration = turn.narrationEffect === 'in' || (narrationStr !== null && !narrationActive);
                if (enteringNarration) {
                    narrationActive = true;
                    dom.narrationText.textContent = '';
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        instant: isBehindCurtain
                    });
                    if (!isBehindCurtain) {
                        await waitMs(350, partSignal);
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (narrationStr !== null && narrationActive) {
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        instant: false
                    });
                }

                // 4. turnChangeOut (curtain opens to reveal the new scene)
                if (turn.turnChangeOut) {
                    await runCurtainTransition(dom, turn.turnChangeOut, turn.turnChangeOutTime, 'out', partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (charaResult?.hasDeferredEntrances) {
                        await waitMs(CHARA_POST_FADEOUT_DELAY_MS, partSignal);
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        await charaResult.runDeferredEntrances(partSignal);
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else if (narrationStr !== null) {
                        await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, partSignal);
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (willBgCrossfade && charaResult?.hasDeferredEntrances) {
                    // BG crossfade finished; wait ~200ms then fade character(s) in (~200ms) right before narration/dialogue
                    await waitMs(CHARA_POST_BG_CROSSFADE_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    await charaResult.runDeferredEntrances(partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                } else if (i === 0 && !turn.turnChangeIn && dom.curtain.style.opacity === '1') {
                    // First turn had neither turnChangeIn nor turnChangeOut: reveal stage
                    dom.curtain.style.transitionDuration = `${DEFAULT_FADE_MS}ms`;
                    void dom.curtain.offsetWidth;
                    dom.curtain.style.opacity = '0';
                } else if (didBgCrossfade && narrationStr !== null) {
                    // Crossfade runs concurrently (500ms); narration line 1 begins ~250ms in (matching 01:08.003 -> 01:08.271)
                    await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                } else if (charaResult?.entrancePromise && dialogueText !== null) {
                    // Wait for mid-scene character entrance (~200ms) before dialogue box pops in
                    await charaResult.entrancePromise;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const startTurnVoices = () => {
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
                            specs.push({
                                kind,
                                name,
                                isAutoStop,
                                actorKey: charaManager.resolveActorKey(ch),
                                mainLipSynch: ch.lipSynch === undefined ? true : Number(ch.lipSynch) !== 0,
                                dollLipSynch: Number(ch.dollLipSynch) === 1
                            });
                        }
                    }

                    if (specs.length === 0) {
                        return { hasVoice: false, anyStartedPromise: Promise.resolve(false) };
                    }

                    const promises = specs.map((spec) => {
                        let lipHandle = null;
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
                            }
                        }).catch(() => false);
                    });

                    return {
                        hasVoice: true,
                        anyStartedPromise: Promise.all(promises).then((results) => results.some(Boolean))
                    };
                };

                // Start text animation AFTER curtain opens
                if (dialogueText !== null) {
                    hasText = true;
                    narrationActive = false;
                    // Show box + speaker name & clear previous text, then wait ~100ms before typing starts
                    prepareDialogueBox(dom, {
                        position: dialoguePos,
                        speaker: dialogueSpeaker,
                        isShout: turn.textBg === 'shout'
                    });
                    const speakerSlotPos = dialoguePos === 'left' ? 0 : (dialoguePos === 'right' ? 2 : 1);
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    const voiceStatus = startTurnVoices();
                    if (!voiceStatus.hasVoice) {
                        activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                            charaList: turn.chara,
                            text: dialogueText,
                            signal: partSignal
                        });
                    }
                    await waitMs(DIALOGUE_PRE_TYPE_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;

                    const tw = startTypewriter(dom.speechText, dialogueText, { onDirective: handleInlineDirective });
                    activeTypewriter = tw;
                    if (voiceStatus.hasVoice) {
                        voiceStatus.anyStartedPromise.then((started) => {
                            if (!started && !stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw && !tw.isFinished() && !activeLipSync) {
                                activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                                    charaList: turn.chara,
                                    text: dialogueText,
                                    signal: partSignal
                                });
                            }
                        });
                    }
                    const lipForTurn = activeLipSync;
                    tw.promise.then(async () => {
                        if (!voiceStatus.hasVoice && lipForTurn && activeLipSync === lipForTurn) {
                            lipForTurn.stop();
                            activeLipSync = null;
                        } else if (activeLipSync) {
                            activeLipSync.stop();
                            activeLipSync = null;
                        }
                        if (stopped || signal.aborted || partSignal.aborted || activeTypewriter !== tw) return;
                        await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                        if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                            dom.nextIndicator.classList.add('visible');
                        }
                    });
                } else if (narrationStr !== null) {
                    hasText = true;
                    startTurnVoices();
                    activeTypewriter = startNarrationReveal(dom.narrationText, narrationStr, { onDirective: handleInlineDirective });
                } else {
                    startTurnVoices();
                }

                // 5. Advance trigger: autoTurnLast vs user tap
                if (turn.autoTurnLast != null) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    await waitMs(Math.max(0, Number(turn.autoTurnLast)) * 1000, partSignal);
                } else if (hasText) {
                    await waitForTap(partSignal);
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (activeTypewriter) {
                        activeTypewriter.cancel();
                        activeTypewriter = null;
                    }
                } else {
                    // Pure setup/transition turn with no text and no autoTurnLast
                    await waitMs(60, partSignal);
                }
            }
        }
    } finally {
        stopped = true;
        if (activeLipSync) {
            activeLipSync.stop();
            activeLipSync = null;
        }
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        if (audioManager) {
            await audioManager.dispose();
            audioManager = null;
        }
        charaManager.stopAllLipSync({ instant: true });
        charaManager.clearAll();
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
        restoreUnderlyingScene();
        await hideStoryLoading();
        activeSession = null;
    }
}
