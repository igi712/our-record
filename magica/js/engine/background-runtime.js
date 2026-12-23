// magica/js/engine/background-runtime.js — Keeps rAF/PIXI/Live2D/Cocos/USM/Story running in background
// tabs while actively playing, and pauses only once truly idle in the background for IDLE_PAUSE_DELAY_MS.

export const IDLE_PAUSE_DELAY_MS = 5000;
const BG_TICK_INTERVAL_MS = 33; // ~30 FPS background pump

const activeKeys = new Set();
const pendingCallbacks = new Map(); // virtualId -> { cb, nativeId, cancelled }

let initialized = false;
let nativeRaf = null;
let nativeCancelRaf = null;
let nextVirtualId = 1;

let idleSince = performance.now();
let idlePaused = false;
let runtimeFrozen = false;
let pumpRunning = false;
let tickWorker = null;
let tickWorkerBlobUrl = null;
let fallbackIntervalId = 0;

function ensureTickWorker() {
    if (tickWorker || typeof Worker !== 'function') return tickWorker;
    try {
        const source = `
            let timer = null;
            self.onmessage = function (e) {
                const msg = e.data;
                if (msg && msg.cmd === 'start') {
                    if (timer !== null) clearInterval(timer);
                    const ms = Number(msg.interval) || 33;
                    timer = setInterval(function () { self.postMessage(0); }, ms);
                } else if (msg && msg.cmd === 'stop') {
                    if (timer !== null) {
                        clearInterval(timer);
                        timer = null;
                    }
                }
            };
        `;
        const blob = new Blob([source], { type: 'text/javascript' });
        tickWorkerBlobUrl = URL.createObjectURL(blob);
        tickWorker = new Worker(tickWorkerBlobUrl);
        tickWorker.onmessage = onBackgroundTick;
        tickWorker.onerror = () => {
            destroyTickWorker();
            if (pumpRunning && !fallbackIntervalId) {
                fallbackIntervalId = window.setInterval(onBackgroundTick, BG_TICK_INTERVAL_MS);
            }
        };
    } catch {
        destroyTickWorker();
    }
    return tickWorker;
}

function destroyTickWorker() {
    if (tickWorker) {
        try { tickWorker.terminate(); } catch {}
        tickWorker = null;
    }
    if (tickWorkerBlobUrl) {
        try { URL.revokeObjectURL(tickWorkerBlobUrl); } catch {}
        tickWorkerBlobUrl = null;
    }
}

function startPump() {
    if (pumpRunning) return;
    pumpRunning = true;
    const worker = ensureTickWorker();
    if (worker) {
        try {
            worker.postMessage({ cmd: 'start', interval: BG_TICK_INTERVAL_MS });
            return;
        } catch {
            destroyTickWorker();
        }
    }
    if (!fallbackIntervalId) {
        fallbackIntervalId = window.setInterval(onBackgroundTick, BG_TICK_INTERVAL_MS);
    }
}

function stopPump() {
    if (!pumpRunning) return;
    pumpRunning = false;
    if (tickWorker) {
        try { tickWorker.postMessage({ cmd: 'stop' }); } catch {}
    }
    if (fallbackIntervalId) {
        clearInterval(fallbackIntervalId);
        fallbackIntervalId = 0;
    }
}

function detachNativeRafs() {
    for (const entry of pendingCallbacks.values()) {
        if (entry.nativeId !== null) {
            nativeCancelRaf(entry.nativeId);
            entry.nativeId = null;
        }
    }
}

function scheduleEntryNative(id, entry) {
    if (entry.cancelled || entry.nativeId !== null) return;
    entry.nativeId = nativeRaf((ts) => {
        if (entry.cancelled) return;
        pendingCallbacks.delete(id);
        entry.nativeId = null;
        entry.cb(ts);
    });
}

function shouldStayAwake() {
    if (!document.hidden) return true;
    if (activeKeys.size > 0) return true;
    return (performance.now() - idleSince) < IDLE_PAUSE_DELAY_MS;
}

function enterIdlePause() {
    if (idlePaused) return;
    idlePaused = true;
    stopPump();
    detachNativeRafs();
    try {
        window.app?.ticker?.stop();
    } catch {}
}

function exitIdlePause() {
    if (!idlePaused) return;
    idlePaused = false;
    try {
        window.app?.ticker?.start();
    } catch {}
}

function enterFrozen() {
    stopPump();
    detachNativeRafs();
    try {
        window.app?.ticker?.stop();
    } catch {}
}

function reconcileState() {
    if (!initialized) return;
    if (runtimeFrozen) {
        enterFrozen();
        return;
    }
    if (!document.hidden) {
        stopPump();
        exitIdlePause();
        try {
            if (window.app?.ticker && !window.app.ticker.started) {
                window.app.ticker.start();
            }
        } catch {}
        for (const [id, entry] of pendingCallbacks.entries()) {
            if (!entry.cancelled && entry.nativeId === null) {
                scheduleEntryNative(id, entry);
            }
        }
        return;
    }

    if (shouldStayAwake()) {
        exitIdlePause();
        try {
            if (window.app?.ticker && !window.app.ticker.started) {
                window.app.ticker.start();
            }
        } catch {}
        detachNativeRafs();
        startPump();
    } else {
        enterIdlePause();
    }
}

function onBackgroundTick() {
    if (!initialized || runtimeFrozen) return;
    if (!document.hidden) {
        reconcileState();
        return;
    }
    if (!shouldStayAwake()) {
        enterIdlePause();
        return;
    }
    if (pendingCallbacks.size === 0) return;

    const batch = Array.from(pendingCallbacks.entries());
    pendingCallbacks.clear();
    const now = performance.now();

    for (const [, entry] of batch) {
        if (entry.cancelled) continue;
        try {
            entry.cb(now);
        } catch (err) {
            console.error('[bg-runtime] rAF callback error:', err);
        }
    }
}

function wrappedRequestAnimationFrame(cb) {
    if (typeof cb !== 'function') return 0;
    const id = nextVirtualId++;
    const entry = { cb, nativeId: null, cancelled: false };
    pendingCallbacks.set(id, entry);
    if (!document.hidden && !runtimeFrozen) {
        scheduleEntryNative(id, entry);
    }
    return id;
}

function wrappedCancelAnimationFrame(id) {
    const entry = pendingCallbacks.get(id);
    if (entry) {
        entry.cancelled = true;
        pendingCallbacks.delete(id);
        if (entry.nativeId !== null) {
            nativeCancelRaf(entry.nativeId);
            entry.nativeId = null;
        }
        return;
    }
    // Fallback for any native rAF IDs scheduled prior to initBackgroundRuntime().
    if (nativeCancelRaf) {
        try { nativeCancelRaf(id); } catch {}
    }
}

export function setBackgroundActivity(key, active) {
    if (!key) return;
    const name = String(key);
    if (active) {
        const wasEmpty = activeKeys.size === 0;
        activeKeys.add(name);
        if (wasEmpty || idlePaused) {
            reconcileState();
        }
    } else {
        const hadKey = activeKeys.delete(name);
        if (hadKey && activeKeys.size === 0) {
            idleSince = performance.now();
            reconcileState();
        }
    }
}

export function touchBackgroundActivity() {
    idleSince = performance.now();
    if (idlePaused && document.hidden) {
        reconcileState();
    }
}

export function isBackgroundIdlePaused() {
    return idlePaused;
}

export function setRuntimeFrozen(frozen) {
    const next = Boolean(frozen);
    if (next === runtimeFrozen) return;
    runtimeFrozen = next;
    if (!initialized) return;
    if (runtimeFrozen) {
        enterFrozen();
    } else {
        reconcileState();
    }
}

export function initBackgroundRuntime() {
    if (initialized) return;
    initialized = true;
    idleSince = performance.now();

    nativeRaf = window.requestAnimationFrame.bind(window);
    nativeCancelRaf = window.cancelAnimationFrame.bind(window);

    window.requestAnimationFrame = wrappedRequestAnimationFrame;
    window.cancelAnimationFrame = wrappedCancelAnimationFrame;

    // Re-bind PIXI's shared ticker through our wrapped rAF so it is tracked
    // across foreground <-> background transitions (including background tab opens).
    try {
        if (window.app?.ticker?.started) {
            window.app.ticker.stop();
            window.app.ticker.start();
        }
    } catch {}

    document.addEventListener('visibilitychange', reconcileState);
    window.addEventListener('pointerdown', touchBackgroundActivity, { capture: true, passive: true });
    window.addEventListener('keydown', touchBackgroundActivity, { capture: true, passive: true });
    window.addEventListener('hashchange', touchBackgroundActivity);
    window.addEventListener('pagehide', () => {
        stopPump();
        destroyTickWorker();
    });

    reconcileState();
}
