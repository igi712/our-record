// magica/js/story/story-utils.js — Shared constants, easing, image loading, and viewport utilities for Story modules.

export const WORLD_W = 1024;
export const WORLD_H = 768;
export const HOME16_H = 576;

export function getViewHeight() {
    return window.VIEWPORT?.viewH || HOME16_H;
}

/**
 * Returns the active viewport rectangle & stage scale in CSS pixels.
 * Matches `cameraContainer` + `window.VIEWPORT` when mounted, falling back to
 * letterboxed 1024x576 inside the window.
 */
export function getStageViewportTransform() {
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        return {
            hasViewport: true,
            left: Math.floor(camera.x),
            top: Math.floor(camera.y),
            width: Math.ceil(vp.viewW * scale),
            height: Math.ceil(vp.viewH * scale),
            viewW: vp.viewW,
            viewH: vp.viewH,
            scale
        };
    }
    const w = window.innerWidth || WORLD_W;
    const h = window.innerHeight || HOME16_H;
    const scale = Math.min(w / WORLD_W, h / HOME16_H);
    return {
        hasViewport: false,
        left: 0,
        top: 0,
        width: w,
        height: h,
        viewW: WORLD_W,
        viewH: HOME16_H,
        scale
    };
}

export function applyViewportBounds(el) {
    if (!el) return;
    const t = getStageViewportTransform();
    if (t.hasViewport) {
        el.style.left = `${t.left}px`;
        el.style.top = `${t.top}px`;
        el.style.width = `${t.width}px`;
        el.style.height = `${t.height}px`;
    } else {
        el.style.left = '0px';
        el.style.top = '0px';
        el.style.width = '100vw';
        el.style.height = '100vh';
    }
}

export function waitMs(ms, signal) {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
        if (signal?.aborted) {
            resolve();
            return;
        }
        const timer = setTimeout(() => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve();
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
}

export function loadStoryImage(url, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const img = new Image();
        if (!String(url).startsWith('data:')) img.crossOrigin = 'anonymous';
        const onAbort = () => {
            img.src = '';
            reject(new DOMException('Aborted', 'AbortError'));
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        img.onload = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            if (typeof img.decode === 'function') {
                img.decode().catch(() => {}).finally(() => resolve(img));
            } else {
                resolve(img);
            }
        };
        img.onerror = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error(`Image load failed: ${url}`));
        };
        img.src = url;
    });
}

const BOUNCE_OUT_FN = (t) => {
    if (t < 1 / 2.75) return 7.5625 * t * t;
    if (t < 2 / 2.75) {
        const u = t - 1.5 / 2.75;
        return 7.5625 * u * u + 0.75;
    }
    if (t < 2.5 / 2.75) {
        const u = t - 2.25 / 2.75;
        return 7.5625 * u * u + 0.9375;
    }
    const u = t - 2.625 / 2.75;
    return 7.5625 * u * u + 0.984375;
};

export const EASING_FNS = {
    linear: (t) => t,
    easein: (t, p = 2) => Math.pow(t, p),
    easeout: (t, p = 2) => 1 - Math.pow(1 - t, p),
    easeinout: (t, p = 2) => (t < 0.5 ? 0.5 * Math.pow(t * 2, p) : 1 - 0.5 * Math.pow((1 - t) * 2, p)),
    easesinein: (t) => 1 - Math.cos((t * Math.PI) / 2),
    easesineout: (t) => Math.sin((t * Math.PI) / 2),
    easesineinout: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
    easebackin: (t) => {
        const c1 = 1.70158;
        return t * t * ((c1 + 1) * t - c1);
    },
    easebackout: (t) => {
        const c1 = 1.70158;
        const u = t - 1;
        return u * u * ((c1 + 1) * u + c1) + 1;
    },
    easebackinout: (t) => {
        const c1 = 1.70158;
        const c2 = c1 * 1.525;
        return t < 0.5
            ? (Math.pow(2 * t, 2) * ((c2 + 1) * 2 * t - c2)) / 2
            : (Math.pow(2 * t - 2, 2) * ((c2 + 1) * (t * 2 - 2) + c2) + 2) / 2;
    },
    easebouncein: (t) => 1 - BOUNCE_OUT_FN(1 - t),
    easebounceout: BOUNCE_OUT_FN,
    easebounceinout: (t) => (t < 0.5 ? (1 - BOUNCE_OUT_FN(1 - 2 * t)) * 0.5 : BOUNCE_OUT_FN(2 * t - 1) * 0.5 + 0.5),
    easeexponentialin: (t) => (t <= 0 ? 0 : (t >= 1 ? 1 : Math.pow(2, 10 * (t - 1)))),
    easeexponentialout: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
    easeexponentialinout: (t) => {
        if (t <= 0) return 0;
        if (t >= 1) return 1;
        return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
    }
};

export function resolveEasing(name, param) {
    const key = String(name || '').trim().toLowerCase();
    const fn = EASING_FNS[key] || EASING_FNS.linear;
    return (t) => fn(Math.max(0, Math.min(1, t)), Number(param) > 0 ? Number(param) : 2);
}

export function normalizeZOrderKey(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (lower === 'messagebacl') return 'messageback';
    return lower;
}
