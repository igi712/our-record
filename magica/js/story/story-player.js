// magica/js/story/story-player.js — Magia Record ADV Story Stage & Turn Sequencer (Step 2).
//
// Manages the viewport-clipped 1024 x viewH Story Stage, background & curtain transitions,
// dialogue/narration rendering, and the delta-based turn sequencer across multi-part stories.

import { magicaUrl } from '../paths.js';
import { setBgVisible } from '../engine/bg.js';
import { preloadStory, resolveStoryResourceBase } from './story-loader.js';
import { showStoryLoading, hideStoryLoading } from './story-loading.js';
import { startTypewriter, startNarrationReveal } from './story-text.js';

const DEFAULT_FADE_MS = 450;
const FAST_FADE_MS = 180;
const BG_CROSSFADE_MS = 500;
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

    // Full-bleed native layers mounted directly in #storyPlayerOverlay (no fractional CSS scale)
    const bgLayer = document.createElement('div');
    bgLayer.className = 'storyBgLayer';

    const charaLayer = document.createElement('div');
    charaLayer.className = 'storyCharaLayer';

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

    overlay.appendChild(bgLayer);
    overlay.appendChild(charaLayer);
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
        bgLayer,
        charaLayer,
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

function applyBackground(dom, bgName, assets, resourceBase, { crossfade = false } = {}) {
    const raw = String(bgName || '').trim();
    if (!raw) return;

    const lower = raw.toLowerCase();
    const slide = document.createElement('div');
    slide.className = 'storyBgSlide';

    if (lower === 'white') {
        slide.style.backgroundColor = '#ffffff';
    } else if (BLACK_BG_KEYWORDS.has(lower)) {
        slide.style.backgroundColor = '#000000';
    } else if (/\.(jpg|jpeg|png|webp)$/i.test(raw)) {
        const preloaded = assets?.bgs?.get(raw);
        const url = preloaded?.src || `${resourceBase}/image_native/bg/story/${raw}`;
        slide.style.backgroundColor = '#000000';
        slide.style.backgroundImage = `url("${url}")`;
    } else {
        slide.style.backgroundColor = '#000000';
    }

    if (crossfade && dom.bgLayer.childElementCount > 0) {
        slide.classList.add('fade-in-init');
        dom.bgLayer.appendChild(slide);
        void slide.offsetWidth;
        slide.classList.remove('fade-in-init');
        setTimeout(() => {
            while (dom.bgLayer.childElementCount > 1) {
                dom.bgLayer.firstElementChild?.remove();
            }
        }, BG_CROSSFADE_MS + 30);
    } else {
        dom.bgLayer.textContent = '';
        dom.bgLayer.appendChild(slide);
    }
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
        const url = preloaded?.src || `${resourceBase}/image_native/bg/story/${raw}`;
        slide.style.backgroundColor = '#000000';
        slide.style.backgroundImage = `url("${url}")`;
    } else {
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
    if (!dom.narrationWrap.classList.contains('active')) return;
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
    let stopped = false;
    let partController = null;

    const skipCurrentPart = () => {
        if (stopped) return;
        if (partController) partController.abort();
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
    const syncHandler = () => syncStageBounds(dom.overlay, dom.stage, dom.hudStage);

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

    const onOverlayClick = (e) => {
        if (e.target.closest('.storySkipBtn')) return;
        handleAdvanceInput();
    };

    const onKeyDown = (e) => {
        if (stopped) return;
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

    const suspendUnderlyingScene = () => {
        if (underlyingSuspended) return;
        underlyingSuspended = true;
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
    };

    const restoreUnderlyingScene = () => {
        if (!underlyingSuspended) return;
        underlyingSuspended = false;
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            uiLayer.style.display = prevUiDisplay;
        }
        setBgVisible(true);
        if (window.sceneBgContainer) {
            window.sceneBgContainer.visible = prevSceneBgVisible;
        }
    };

    try {
        const resourceBase = await resolveStoryResourceBase();

        for (let partIdx = 0; partIdx < ids.length; partIdx++) {
            if (stopped || signal.aborted) break;
            const storyId = ids[partIdx];
            partController = new AbortController();
            const partSignal = partController.signal;

            // Show native Loading screen while fetching & preloading this part
            await showStoryLoading();
            if (stopped || signal.aborted) break;

            // Hide underlying SPA menu + Cocos BG while Story Player owns the viewport
            // (prevents 1-physical-pixel DPR edge bleed from web_0015 / #ui-layer)
            suspendUnderlyingScene();

            const bundle = await preloadStory(storyId, { signal });
            if (stopped || signal.aborted) break;

            console.info(`[story-player] Loaded part ${partIdx + 1}/${ids.length}: ${storyId}`, bundle.stats);

            // Mount stage behind the Loading screen on first part
            if (!dom.overlay.parentNode) {
                syncStageBounds(dom.overlay, dom.stage, dom.hudStage);
                document.body.appendChild(dom.overlay);
                window.addEventListener('mrv2:viewportChange', syncHandler);
                window.addEventListener('resize', syncHandler);
                dom.overlay.addEventListener('click', onOverlayClick);
                window.addEventListener('keydown', onKeyDown, true);
            }

            // Reset stage state cleanly for this part
            dom.bgLayer.textContent = '';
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

            for (let i = 0; i < turns.length; i++) {
                if (stopped || signal.aborted || partSignal.aborted) break;
                const turn = turns[i];
                if (!turn || Array.isArray(turn) || typeof turn !== 'object') continue;

                // 1. autoTurnFirst delay (if present)
                if (turn.autoTurnFirst != null && Number(turn.autoTurnFirst) > 0) {
                    await waitMs(Number(turn.autoTurnFirst) * 1000, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // 2. turnChangeIn (curtain closes over previous scene BEFORE swapping BG/text)
                const curtainClosed = Boolean(turn.turnChangeIn);
                if (turn.turnChangeIn) {
                    await runCurtainTransition(dom, turn.turnChangeIn, turn.turnChangeInTime, 'in', partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    // Closing the curtain always clears any previous dialogue box behind it
                    hideDialogue(dom);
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

                let didBgCrossfade = false;
                if (turn.bg !== undefined && turn.bg !== '') {
                    const useCrossfade = turn.bgChangeEffect === 'fade' && !curtainClosed && !turn.turnChangeOut;
                    applyBackground(dom, turn.bg, bundle.assets, resourceBase, {
                        crossfade: useCrossfade
                    });
                    if (useCrossfade) {
                        didBgCrossfade = true;
                    }
                }
                if (turn.narrationBg !== undefined) {
                    // Changing narrationBg while already visible always crossfades (~500ms) even without bgChangeEffect: "fade"
                    const isBehindCurtain = curtainClosed || Boolean(turn.turnChangeOut) || dom.curtain.style.opacity === '1';
                    const useNarBgFade = !isBehindCurtain && dom.narrationBg.childElementCount > 0;
                    setNarrationBg(dom, turn.narrationBg, bundle.assets, resourceBase, {
                        crossfade: useNarBgFade,
                        instant: isBehindCurtain
                    });
                    if (useNarBgFade) {
                        didBgCrossfade = true;
                    }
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

                // If narration is entering on a turn with turnChangeOut, set the dim cover
                // behind the curtain BEFORE lifting it so it never pops dark after fadeOut.
                const hasCurtainOut = Boolean(turn.turnChangeOut);
                if (narrationStr !== null && (turn.narrationEffect === 'in' || !narrationActive)) {
                    narrationActive = true;
                    dom.narrationText.textContent = '';
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        instant: hasCurtainOut || dom.curtain.style.opacity === '1'
                    });
                    if (!hasCurtainOut && dom.curtain.style.opacity !== '1') {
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
                    if (narrationStr !== null) {
                        await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, partSignal);
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (i === 0 && !turn.turnChangeIn && dom.curtain.style.opacity === '1') {
                    // First turn had neither turnChangeIn nor turnChangeOut: reveal stage
                    dom.curtain.style.transitionDuration = `${DEFAULT_FADE_MS}ms`;
                    void dom.curtain.offsetWidth;
                    dom.curtain.style.opacity = '0';
                } else if (didBgCrossfade && narrationStr !== null) {
                    // Crossfade runs concurrently (500ms); narration line 1 begins ~250ms in (matching 01:08.003 -> 01:08.271)
                    await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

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
                    await waitMs(DIALOGUE_PRE_TYPE_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;

                    const tw = startTypewriter(dom.speechText, dialogueText);
                    activeTypewriter = tw;
                    tw.promise.then(async () => {
                        if (stopped || signal.aborted || partSignal.aborted || activeTypewriter !== tw) return;
                        await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                        if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                            dom.nextIndicator.classList.add('visible');
                        }
                    });
                } else if (narrationStr !== null) {
                    hasText = true;
                    activeTypewriter = startNarrationReveal(dom.narrationText, narrationStr);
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
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        window.removeEventListener('mrv2:viewportChange', syncHandler);
        window.removeEventListener('resize', syncHandler);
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
