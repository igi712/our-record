// magica/js/engine/audio-lock.js — Covers the screen and freezes the app while AudioContext is suspended/locked.

import { getAudioLockContext, resumeAudioContext } from './audio.js';
import { setRuntimeFrozen } from './background-runtime.js';
import { resumeVoiceAudio } from './l2d-stage.js';

const BLOCKED_EVENTS = [
    'pointerdown',
    'pointerup',
    'mousedown',
    'mouseup',
    'touchstart',
    'touchend',
    'click',
    'keydown',
    'keyup',
    'wheel',
    'contextmenu'
];

const UNLOCK_GESTURE_EVENTS = new Set([
    'pointerdown',
    'pointerup',
    'touchstart',
    'touchend',
    'click',
    'keydown'
]);

const TRAILING_SUPPRESS_EVENTS = new Set([
    'pointerup',
    'mouseup',
    'touchend',
    'click',
    'keyup'
]);

let initialized = false;
let locked = false;
let overlayEl = null;
let stageEl = null;
let innerEl = null;
let monitoredCtx = null;
let suppressTrailingUntil = 0;
const unlockWaiters = new Set();

function syncOverlayScale() {
    if (!stageEl || !innerEl) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (!camera || !vp) {
        stageEl.style.left = '0px';
        stageEl.style.top = '0px';
        stageEl.style.width = '100%';
        stageEl.style.height = '100%';
        innerEl.style.transform = '';
        return;
    }
    const scale = camera.scale?.x ?? 1;
    stageEl.style.left = `${camera.x}px`;
    stageEl.style.top = `${camera.y}px`;
    stageEl.style.width = `${vp.viewW * scale}px`;
    stageEl.style.height = `${vp.viewH * scale}px`;
    innerEl.style.transform = `scale(${scale})`;
    innerEl.style.transformOrigin = 'center center';
}

function ensureOverlay() {
    if (overlayEl) {
        syncOverlayScale();
        return overlayEl;
    }
    overlayEl = document.getElementById('audioLockOverlay');
    if (overlayEl) {
        stageEl = overlayEl.querySelector('.audio-lock-stage');
        innerEl = overlayEl.querySelector('.popupInner');
        syncOverlayScale();
        return overlayEl;
    }

    const el = document.createElement('div');
    el.id = 'audioLockOverlay';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Audio Suspended');
    el.hidden = true;
    el.innerHTML = `
        <div class="audio-lock-stage">
            <div class="popupContent typeC">
                <div class="popupInner">
                    <div class="popupTitle">Audio Suspended</div>
                    <div class="popupTextArea">
                        Audio playback is suspended.<br>
                        Tap anywhere or press any key to resume.
                    </div>
                    <table class="popupBtnArea">
                        <tr>
                            <td><span class="btn b_pink">OK</span></td>
                        </tr>
                    </table>
                </div>
            </div>
        </div>
    `;
    document.body.appendChild(el);
    overlayEl = el;
    stageEl = el.querySelector('.audio-lock-stage');
    innerEl = el.querySelector('.popupInner');
    syncOverlayScale();
    return overlayEl;
}

function isCtxLocked(ctx) {
    return Boolean(ctx && ctx.state !== 'running' && ctx.state !== 'closed');
}

function flushUnlockWaiters() {
    if (unlockWaiters.size === 0) return;
    const waiters = Array.from(unlockWaiters);
    unlockWaiters.clear();
    for (const resolve of waiters) {
        try { resolve(); } catch {}
    }
}

function setLocked(nextLocked) {
    const next = Boolean(nextLocked);
    if (next === locked) {
        if (!next) flushUnlockWaiters();
        return;
    }
    locked = next;
    const el = ensureOverlay();
    el.hidden = !locked;
    document.body.classList.toggle('audio-locked', locked);
    setRuntimeFrozen(locked);

    if (!locked) {
        flushUnlockWaiters();
    }
}

function syncLockState() {
    const ctx = attachContext();
    if (!ctx) {
        setLocked(false);
        return false;
    }
    const nowLocked = isCtxLocked(ctx);
    setLocked(nowLocked);
    return nowLocked;
}

function attemptUnlock() {
    const ctx = attachContext();
    if (ctx && isCtxLocked(ctx)) {
        try {
            const p = ctx.resume();
            if (p && typeof p.then === 'function') {
                p.then(() => {
                    syncLockState();
                }).catch(() => {});
            }
        } catch {}
    }
    resumeAudioContext();
    resumeVoiceAudio();
    try {
        document.dispatchEvent(new Event('resume'));
    } catch {}
}

function onCapturedInput(e) {
    if (locked) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
        if (UNLOCK_GESTURE_EVENTS.has(e.type)) {
            suppressTrailingUntil = performance.now() + 300;
            attemptUnlock();
        }
        return;
    }

    if (TRAILING_SUPPRESS_EVENTS.has(e.type) && performance.now() < suppressTrailingUntil) {
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
    }
}

function onCtxStateChange() {
    syncLockState();
}

function attachContext() {
    const ctx = getAudioLockContext();
    if (ctx && ctx !== monitoredCtx) {
        if (monitoredCtx) {
            try { monitoredCtx.removeEventListener('statechange', onCtxStateChange); } catch {}
        }
        monitoredCtx = ctx;
        try { monitoredCtx.addEventListener('statechange', onCtxStateChange); } catch {}
    }
    return monitoredCtx;
}

export function isAudioLocked() {
    return locked;
}

export async function initAudioLock() {
    if (initialized) {
        if (!locked) return;
        return new Promise((resolve) => unlockWaiters.add(resolve));
    }
    initialized = true;

    for (const type of BLOCKED_EVENTS) {
        window.addEventListener(type, onCapturedInput, { capture: true, passive: false });
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            const ctx = attachContext();
            if (ctx && isCtxLocked(ctx)) {
                ctx.resume().catch(() => {});
            }
        }
        syncLockState();
    });
    window.addEventListener('focus', syncLockState);
    window.addEventListener('pageshow', syncLockState);
    window.addEventListener('resize', syncOverlayScale);
    window.addEventListener('mrv2:viewportChange', syncOverlayScale);

    const ctx = attachContext();
    if (!ctx || !isCtxLocked(ctx)) {
        return;
    }

    // Probe whether the browser permits immediate auto-resume (e.g. sticky user activation).
    try {
        ctx.resume().catch(() => {});
    } catch {}

    await new Promise((resolve) => setTimeout(resolve, 40));

    if (!syncLockState()) {
        return;
    }

    return new Promise((resolve) => {
        if (!locked) {
            resolve();
            return;
        }
        unlockWaiters.add(resolve);
    });
}
