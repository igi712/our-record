// magica/js/story/story-loading.js — Magia Record Story Loading Screen overlay.
//
// Displays the full-black viewport-clipped Loading screen with the native Cocos
// bottom-right animation (loading_icon.png bubbles + "Loading..." and loading_char.png
// running Kyubey, each a 2x4 8-frame sprite sheet).

import { setBackgroundActivity } from '../engine/background-runtime.js';
import { applyViewportBounds, getStageViewportTransform } from './story-utils.js';

const FADE_MS = 240;

// 2x4 sprite sheet frame geometry. loading_icon.png is 542x283 (cropped 1px short of 284),
// so the true row stride is 71, not 283/4 = 70.75 (which drifts row 3 down by 1px).
const BUBBLES_COLS = 2;
const BUBBLES_FRAME_W = 271;
const BUBBLES_FRAME_H = 71;
const BUBBLES_FRAMES = 8;
const BUBBLES_FPS = 7.5;

const KYUBEY_COLS = 2;
const KYUBEY_FRAME_W = 128;
const KYUBEY_FRAME_H = 64;
const KYUBEY_FRAMES = 8;
const KYUBEY_FPS = 7.5;

const CREDIT_REVEAL_DELAY_MS = 900;
const CREDIT_VISIBLE_MS = 4200;

let overlayEl = null;
let stageEl = null;
let indicatorEl = null;
let bubblesEl = null;
let kyubeyEl = null;
let creditsEl = null;

let isVisible = false;
let animRafId = 0;
let animStartTime = 0;
let lastBubblesFrame = -1;
let lastKyubeyFrame = -1;
let showTimer = 0;
let hideTimer = 0;
let creditsRevealTimer = 0;
let creditsHideTimer = 0;
let creditsToken = 0;
let exitCurtainEl = null;
let exitCurtainTimer = 0;

function syncExitCurtainBounds() {
    applyViewportBounds(exitCurtainEl);
}

export function clearStoryExitCurtain() {
    if (exitCurtainTimer) {
        clearTimeout(exitCurtainTimer);
        exitCurtainTimer = 0;
    }
    window.removeEventListener('mrv2:viewportChange', syncExitCurtainBounds);
    window.removeEventListener('resize', syncExitCurtainBounds);
    if (exitCurtainEl) {
        exitCurtainEl.remove();
        exitCurtainEl = null;
    }
}

export function showStoryExitCurtain() {
    clearStoryExitCurtain();
    exitCurtainEl = document.createElement('div');
    exitCurtainEl.id = 'storyExitCurtain';
    exitCurtainEl.style.transition = 'none';
    exitCurtainEl.style.opacity = '1';
    applyViewportBounds(exitCurtainEl);
    window.addEventListener('mrv2:viewportChange', syncExitCurtainBounds);
    window.addEventListener('resize', syncExitCurtainBounds);
    document.body.appendChild(exitCurtainEl);
}

export function fadeOutStoryExitCurtain(fadeMs = 600) {
    const el = exitCurtainEl;
    if (!el) return;
    el.style.transition = `opacity ${Math.max(0, fadeMs)}ms ease-in`;
    void el.offsetWidth;
    el.style.opacity = '0';
    exitCurtainTimer = setTimeout(() => {
        clearStoryExitCurtain();
    }, Math.max(0, fadeMs) + 40);
}

function syncLoadingBounds() {
    if (!overlayEl || !stageEl) return;
    applyViewportBounds(overlayEl);
    const t = getStageViewportTransform();
    stageEl.style.width = `${t.viewW}px`;
    stageEl.style.height = `${t.viewH}px`;
    stageEl.style.transform = `scale(${t.scale})`;
}

function ensureOverlayDom() {
    if (overlayEl) return overlayEl;

    overlayEl = document.createElement('div');
    overlayEl.id = 'storyLoadingOverlay';
    overlayEl.setAttribute('aria-label', 'Story loading');

    stageEl = document.createElement('div');
    stageEl.className = 'storyLoadingStage';

    indicatorEl = document.createElement('div');
    indicatorEl.className = 'storyLoadingIndicator';

    bubblesEl = document.createElement('div');
    bubblesEl.className = 'storyLoadingBubbles';

    kyubeyEl = document.createElement('div');
    kyubeyEl.className = 'storyLoadingKyubey';

    creditsEl = document.createElement('div');
    creditsEl.className = 'storyLoadingCredits';
    creditsEl.setAttribute('aria-hidden', 'true');

    indicatorEl.appendChild(bubblesEl);
    indicatorEl.appendChild(kyubeyEl);
    stageEl.appendChild(indicatorEl);
    stageEl.appendChild(creditsEl);

    overlayEl.appendChild(stageEl);
    return overlayEl;
}

function stepSpriteAnimation(now) {
    if (!isVisible) {
        animRafId = 0;
        return;
    }
    if (!animStartTime) animStartTime = now;
    const elapsedSec = (now - animStartTime) / 1000;

    const bFrame = Math.floor(elapsedSec * BUBBLES_FPS) % BUBBLES_FRAMES;
    if (bFrame !== lastBubblesFrame && bubblesEl) {
        lastBubblesFrame = bFrame;
        const col = bFrame % BUBBLES_COLS;
        const row = Math.floor(bFrame / BUBBLES_COLS);
        bubblesEl.style.backgroundPosition = `${-col * BUBBLES_FRAME_W}px ${-row * BUBBLES_FRAME_H}px`;
    }

    const kFrame = Math.floor(elapsedSec * KYUBEY_FPS) % KYUBEY_FRAMES;
    if (kFrame !== lastKyubeyFrame && kyubeyEl) {
        lastKyubeyFrame = kFrame;
        const col = kFrame % KYUBEY_COLS;
        const row = Math.floor(kFrame / KYUBEY_COLS);
        kyubeyEl.style.backgroundPosition = `${-col * KYUBEY_FRAME_W}px ${-row * KYUBEY_FRAME_H}px`;
    }

    animRafId = requestAnimationFrame(stepSpriteAnimation);
}

function startAnimation() {
    if (animRafId) return;
    animStartTime = 0;
    lastBubblesFrame = -1;
    lastKyubeyFrame = -1;
    animRafId = requestAnimationFrame(stepSpriteAnimation);
}

function stopAnimation() {
    if (animRafId) {
        cancelAnimationFrame(animRafId);
        animRafId = 0;
    }
}

export function isStoryLoadingVisible() {
    return isVisible;
}

function clearStoryLoadingCredits() {
    creditsToken += 1;
    if (creditsRevealTimer) {
        clearTimeout(creditsRevealTimer);
        creditsRevealTimer = 0;
    }
    if (creditsHideTimer) {
        clearTimeout(creditsHideTimer);
        creditsHideTimer = 0;
    }
    if (creditsEl) {
        creditsEl.classList.remove('visible');
        creditsEl.textContent = '';
    }
}

export function setStoryLoadingCredits(credits) {
    clearStoryLoadingCredits();
    if (!isVisible || !creditsEl) return;
    const text = Array.isArray(credits) ? credits.filter(Boolean).join('\n') : String(credits || '').trim();
    if (!text) return;

    creditsEl.textContent = text;
    const token = creditsToken;
    creditsRevealTimer = setTimeout(() => {
        creditsRevealTimer = 0;
        if (!isVisible || token !== creditsToken || !creditsEl) return;
        creditsEl.classList.add('visible');
        creditsHideTimer = setTimeout(() => {
            creditsHideTimer = 0;
            if (token !== creditsToken || !creditsEl) return;
            creditsEl.classList.remove('visible');
            creditsEl.textContent = '';
        }, CREDIT_VISIBLE_MS);
    }, CREDIT_REVEAL_DELAY_MS);
}

export function showStoryLoading({ fadeBackdrop = true, fadeMs = 500 } = {}) {
    clearStoryExitCurtain();
    clearStoryLoadingCredits();
    if (showTimer) {
        clearTimeout(showTimer);
        showTimer = 0;
    }
    if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = 0;
    }

    ensureOverlayDom();
    if (indicatorEl) {
        indicatorEl.style.display = '';
        indicatorEl.classList.remove('visible');
    }

    if (!overlayEl.parentNode) {
        document.body.appendChild(overlayEl);
    }

    syncLoadingBounds();
    window.addEventListener('mrv2:viewportChange', syncLoadingBounds);
    window.addEventListener('resize', syncLoadingBounds);

    isVisible = true;
    setBackgroundActivity('story-loading', true);

    if (!fadeBackdrop || fadeMs <= 0) {
        overlayEl.style.transition = 'none';
        overlayEl.classList.add('visible');
        void overlayEl.offsetWidth;
        if (indicatorEl) indicatorEl.classList.add('visible');
        startAnimation();
        return Promise.resolve();
    }

    overlayEl.classList.remove('visible');
    overlayEl.style.transition = `opacity ${fadeMs}ms ease-in`;
    void overlayEl.offsetWidth;
    overlayEl.classList.add('visible');

    return new Promise((resolve) => {
        showTimer = setTimeout(() => {
            showTimer = 0;
            if (isVisible) {
                if (indicatorEl) indicatorEl.classList.add('visible');
                startAnimation();
            }
            resolve();
        }, fadeMs);
    });
}

export function hideStoryLoading({ instant = false } = {}) {
    clearStoryLoadingCredits();
    if (showTimer) {
        clearTimeout(showTimer);
        showTimer = 0;
    }
    if (hideTimer) {
        clearTimeout(hideTimer);
        hideTimer = 0;
    }
    if (!overlayEl || (!isVisible && !overlayEl.parentNode)) return Promise.resolve();
    isVisible = false;
    setBackgroundActivity('story-loading', false);

    stopAnimation();
    if (indicatorEl) indicatorEl.classList.remove('visible');
    window.removeEventListener('mrv2:viewportChange', syncLoadingBounds);
    window.removeEventListener('resize', syncLoadingBounds);

    if (instant) {
        overlayEl.style.transition = 'none';
        overlayEl.classList.remove('visible');
        if (overlayEl.parentNode) {
            overlayEl.parentNode.removeChild(overlayEl);
        }
        return Promise.resolve();
    }

    overlayEl.style.transition = `opacity ${FADE_MS}ms ease`;
    overlayEl.classList.remove('visible');

    return new Promise((resolve) => {
        hideTimer = setTimeout(() => {
            hideTimer = 0;
            if (overlayEl && overlayEl.parentNode) {
                overlayEl.parentNode.removeChild(overlayEl);
            }
            resolve();
        }, FADE_MS + 20);
    });
}
