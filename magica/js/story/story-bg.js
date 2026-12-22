// magica/js/story/story-bg.js — PIXI Story Background renderer, crossfade, cameraPan fallback, and exitWitchSpace wave mesh.

import { WORLD_W, HOME16_H, loadStoryImage } from './story-utils.js';

const BG_CROSSFADE_MS = 400; // Native StoryBgUnit::setBgChangeEffect("fade"): FadeOut(0.4f) @ 0x00cbde38
const BG_CAMERA_PAN_MS = 420;
const BG_EXIT_WITCH_SPACE_MS = 1600;
const EXIT_WITCH_SPACE_GRID = 50;
const EXIT_WITCH_SPACE_WAVES = 5;
const EXIT_WITCH_SPACE_AMPLITUDE = 12.0;

export const BLACK_BG_KEYWORDS = new Set([
    'black',
    'balck',
    'blaxk',
    'bllack',
    'blac[textred:k]',
    'blackframe',
    'narration'
]);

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

export function clearPixiBg(bgContainer, bgState) {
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

export function syncPixiBgLayout(bgContainer) {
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

export async function resolveBgSpec(bgName, assets, resourceBase, signal) {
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
            img = await loadStoryImage(`${resourceBase}/image_native/bg/story/${raw}`, signal);
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            img = null;
        }
    }
    return img ? { kind: 'image', img } : { kind: 'solid', color: 0x000000 };
}

export async function applyPixiBackground(bgContainer, bgState, bgName, assets, resourceBase, { crossfade = false, cameraPan = false, exitWitchSpace = false, signal = null } = {}) {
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
                img = await loadStoryImage(`${resourceBase}/image_native/bg/story/${raw}`, signal);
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
