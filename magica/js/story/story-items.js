// magica/js/story/story-items.js — Story ADV `item` overlay manager (Step 5).
//
// Manages persistent per-part `item` overlays across PIXI world-space layers
// (bgFront/charaBack behind characters, charaFront/messageBack in front of characters)
// and scaled 1024xviewH DOM front layer (messageFront / top / anchor: "skip"),
// with fade appear/hide, base64 data URLs, iPhoneXScale cover, and action tweens.

import { normalizeResourceRelPath, EN_DOWNLOAD_RESOURCE_BASE } from './story-loader.js';

const WORLD_W = 1024;
const WORLD_H = 768;
const HOME16_H = 576;
const ITEM_FADE_MS = 300;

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

const EASING_FNS = {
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

function resolveEasing(name, param) {
    const key = String(name || '').trim().toLowerCase();
    const fn = EASING_FNS[key] || EASING_FNS.linear;
    return (t) => fn(Math.max(0, Math.min(1, t)), Number(param) > 0 ? Number(param) : 2);
}

function normalizeZOrder(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (lower === 'messagebacl') return 'messageback';
    return lower;
}

function loadImageSoft(url, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const img = new Image();
        if (!url.startsWith('data:')) img.crossOrigin = 'anonymous';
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
            reject(new Error(`Item image load failed: ${url}`));
        };
        img.src = url;
    });
}

function detectMimeFromPath(rawPath, b64Head = '') {
    const lower = String(rawPath || '').toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (String(b64Head).startsWith('iVBOR')) return 'image/png';
    if (String(b64Head).startsWith('UklGR')) return 'image/webp';
    return 'image/jpeg';
}

function getTargetScale(rec) {
    const viewH = window.VIEWPORT?.viewH || HOME16_H;
    const baseScale = rec.userScale ?? 1;
    if (!rec.iPhoneXScale) return baseScale;
    const nw = rec.naturalW || WORLD_W;
    const nh = rec.naturalH || WORLD_H;
    const coverScale = Math.max(WORLD_W / nw, viewH / nh);
    return Math.max(baseScale, coverScale);
}

function applyItemTransform(rec) {
    if (rec.destroyed) return;
    const sc = getTargetScale(rec);
    const vp = window.VIEWPORT;
    const viewH = vp?.viewH || HOME16_H;
    if (rec.isDom) {
        const el = rec.domEl;
        if (!el) return;
        let ox = WORLD_W / 2;
        let oy = viewH / 2;
        if (rec.anchor === 'skip') {
            // SKIP button rect in story_ui.json: right 51px (84x38), top 2.5% -> center at (931, viewH*0.025 + 19)
            ox = WORLD_W - 51 - 42;
            oy = viewH * 0.025 + 19;
        } else if (rec.anchor === 'top') {
            oy = 0;
        } else if (rec.anchor === 'bottom') {
            oy = viewH;
        }
        el.style.left = `${ox + rec.posX}px`;
        el.style.top = `${oy - rec.posY}px`;
        // Prevent 2-4px CSS bilinear edge feathering on full-width scaled DOM items (e.g. 256px adv_roll_fade * 4 = 1024px)
        const edgeBleed = rec.anchor !== 'skip' && rec.posX === 0 && (rec.naturalW * sc) >= (WORLD_W - 4) ? 1.015 : 1;
        el.style.transform = `translate(-50%, -50%) rotate(${rec.rotation}deg) scale(${sc * edgeBleed}, ${sc})`;
        return;
    }

    const sp = rec.sprite;
    if (!sp || sp.destroyed) return;
    const viewTop = vp?.viewTop ?? ((WORLD_H - viewH) / 2);
    let worldOriginY = WORLD_H / 2;
    if (rec.anchor === 'top') {
        worldOriginY = viewTop;
    } else if (rec.anchor === 'bottom') {
        worldOriginY = viewTop + viewH;
    }
    sp.x = (WORLD_W / 2) + rec.posX;
    sp.y = worldOriginY - rec.posY;
    sp.rotation = (rec.rotation * Math.PI) / 180;
    sp.scale.set(sc);
}

function applyItemAlpha(rec, alpha) {
    if (rec.destroyed) return;
    const a = Math.max(0, Math.min(1, Number(alpha)));
    rec.currentAlpha = a;
    if (rec.isDom) {
        if (rec.domEl) rec.domEl.style.opacity = String(a);
    } else if (rec.sprite && !rec.sprite.destroyed) {
        rec.sprite.alpha = a;
    }
}

/**
 * Manage Story Viewer `item` image overlays across PIXI and DOM layers.
 */
export function createStoryItemManager({ pixiBackContainer, pixiFrontContainer, domFrontLayer }) {
    if (pixiBackContainer) pixiBackContainer.sortableChildren = true;
    if (pixiFrontContainer) pixiFrontContainer.sortableChildren = true;

    const items = new Map(); // path -> record
    const dying = new Set();
    let generation = 0;

    function cancelTweens(rec) {
        if (!rec?.tweens) return;
        for (const tw of rec.tweens) {
            tw.cancelled = true;
            if (tw.rafId) cancelAnimationFrame(tw.rafId);
            tw.resolve?.();
        }
        rec.tweens.clear();
    }

    function runTween(rec, durationMs, onStep, easingFn = EASING_FNS.linear) {
        if (!rec || rec.destroyed || durationMs <= 0) {
            try { onStep(1, 1); } catch {}
            return Promise.resolve();
        }
        const myGen = generation;
        return new Promise((resolve) => {
            const tw = { rafId: 0, cancelled: false, resolve };
            rec.tweens.add(tw);
            let start = 0;
            const finish = () => {
                rec.tweens.delete(tw);
                resolve();
            };
            const tick = (now) => {
                if (tw.cancelled || rec.destroyed || myGen !== generation) {
                    finish();
                    return;
                }
                if (!start) start = now;
                const linearT = Math.min(1, (now - start) / durationMs);
                try { onStep(easingFn(linearT), linearT); } catch {}
                if (linearT < 1 && !tw.cancelled) {
                    tw.rafId = requestAnimationFrame(tick);
                } else {
                    finish();
                }
            };
            tw.rafId = requestAnimationFrame(tick);
        });
    }

    function destroyRecord(rec) {
        if (!rec || rec.destroyed) return;
        rec.destroyed = true;
        cancelTweens(rec);
        dying.delete(rec);
        if (items.get(rec.key) === rec) items.delete(rec.key);

        if (rec.isDom) {
            if (rec.domEl?.parentNode) rec.domEl.parentNode.removeChild(rec.domEl);
            rec.domEl = null;
            return;
        }
        const sp = rec.sprite;
        rec.sprite = null;
        if (sp && !sp.destroyed) {
            try { if (sp.parent) sp.parent.removeChild(sp); } catch {}
            try { sp.destroy({ texture: true, baseTexture: true }); } catch {}
        }
    }

    async function hideAndDestroy(rec, { instant = false } = {}) {
        if (!rec || rec.destroyed) return;
        if (items.get(rec.key) === rec) items.delete(rec.key);
        dying.add(rec);
        cancelTweens(rec);
        const fromA = rec.currentAlpha ?? 1;
        if (instant || fromA <= 0.005) {
            destroyRecord(rec);
            return;
        }
        await runTween(rec, ITEM_FADE_MS, (k) => {
            applyItemAlpha(rec, fromA * (1 - k));
        }, EASING_FNS.linear);
        destroyRecord(rec);
    }

    function runActionStep(rec, step) {
        if (!step || typeof step !== 'object' || rec.destroyed) return Promise.resolve();
        if (Array.isArray(step.sequence)) {
            return step.sequence.reduce(
                (p, sub) => p.then(() => runActionStep(rec, sub)),
                Promise.resolve()
            );
        }
        if (Array.isArray(step.spawn)) {
            return Promise.all(step.spawn.map((sub) => runActionStep(rec, sub)));
        }

        const tasks = [];
        if (step.moveBy && typeof step.moveBy === 'object' && !Array.isArray(step.moveBy)) {
            const durMs = Math.max(0, Number(step.moveBy.duration || 0) * 1000);
            const fromX = rec.posX;
            const fromY = rec.posY;
            const dx = Number(step.moveBy.posX || 0);
            const dy = Number(step.moveBy.posY || 0);
            const easing = resolveEasing(step.moveBy.easing, step.moveBy.easingParam);
            tasks.push(runTween(rec, durMs, (k) => {
                rec.posX = fromX + dx * k;
                rec.posY = fromY + dy * k;
                applyItemTransform(rec);
            }, easing));
        }
        if (step.moveTo && typeof step.moveTo === 'object' && !Array.isArray(step.moveTo)) {
            const durMs = Math.max(0, Number(step.moveTo.duration || 0) * 1000);
            const fromX = rec.posX;
            const fromY = rec.posY;
            const fromS = rec.userScale ?? 1;
            const hasX = step.moveTo.posX !== undefined;
            const hasY = step.moveTo.posY !== undefined;
            const hasS = step.moveTo.scale !== undefined;
            const toX = hasX ? Number(step.moveTo.posX) : fromX;
            const toY = hasY ? Number(step.moveTo.posY) : fromY;
            const toS = hasS ? Number(step.moveTo.scale) : fromS;
            const easing = resolveEasing(step.moveTo.easing, step.moveTo.easingParam);
            tasks.push(runTween(rec, durMs, (k) => {
                if (hasX) rec.posX = fromX + (toX - fromX) * k;
                if (hasY) rec.posY = fromY + (toY - fromY) * k;
                if (hasS) rec.userScale = fromS + (toS - fromS) * k;
                applyItemTransform(rec);
            }, easing));
        }
        if (step.scaleTo && typeof step.scaleTo === 'object' && !Array.isArray(step.scaleTo)) {
            const durMs = Math.max(0, Number(step.scaleTo.duration || 0) * 1000);
            const fromS = rec.userScale ?? 1;
            const toS = Number(step.scaleTo.scale ?? fromS);
            const hasY = step.scaleTo.posY !== undefined;
            const fromY = rec.posY;
            const toY = hasY ? Number(step.scaleTo.posY) : fromY;
            const easing = resolveEasing(step.scaleTo.easing, step.scaleTo.easingParam);
            tasks.push(runTween(rec, durMs, (k) => {
                rec.userScale = fromS + (toS - fromS) * k;
                if (hasY) rec.posY = fromY + (toY - fromY) * k;
                applyItemTransform(rec);
            }, easing));
        }
        if (step.fadeTo && typeof step.fadeTo === 'object' && !Array.isArray(step.fadeTo)) {
            const durMs = Math.max(0, Number(step.fadeTo.duration || 0) * 1000);
            const fromA = rec.currentAlpha ?? 1;
            const toA = Math.max(0, Math.min(1, Number(step.fadeTo.opacity ?? 255) / 255));
            const easing = resolveEasing(step.fadeTo.easing, step.fadeTo.easingParam);
            tasks.push(runTween(rec, durMs, (k) => {
                applyItemAlpha(rec, fromA + (toA - fromA) * k);
            }, easing));
        }
        return tasks.length ? Promise.all(tasks) : Promise.resolve();
    }

    async function loadItemImage(it, assets, resourceBase, signal) {
        if (it.base64) {
            const mime = detectMimeFromPath(it.path, it.base64);
            return loadImageSoft(`data:${mime};base64,${it.base64}`, signal);
        }
        const preloaded = assets?.items?.get(it.path);
        if (preloaded) return preloaded;
        const rel = normalizeResourceRelPath(it.path);
        try {
            return await loadImageSoft(`${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`, signal);
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
        }
        return loadImageSoft(`${resourceBase}/${rel}`, signal);
    }

    function resolvePlacementLayer(it) {
        const zKey = normalizeZOrder(it.zOrder);
        const anchor = String(it.anchor || '').trim().toLowerCase();
        if (anchor === 'skip' || zKey === 'messagefront' || zKey === 'top') {
            return { isDom: true, container: domFrontLayer, zIndex: zKey === 'top' ? 30 : 20 };
        }
        if (zKey === 'charafront' || zKey === 'messageback') {
            return { isDom: false, container: pixiFrontContainer, zIndex: zKey === 'messageback' ? 20 : 10 };
        }
        // Default (omitted zOrder), bgFront, and charaBack render behind Live2D characters
        return {
            isDom: false,
            container: pixiBackContainer,
            zIndex: zKey === 'bgfront' ? 10 : 20
        };
    }

    async function applyTurnItems(itemList, assets, resourceBase, { isBehindCurtain = false, signal = null } = {}) {
        const list = Array.isArray(itemList) ? itemList : [];
        if (list.length === 0) return;

        const myGen = generation;
        const animPromises = [];

        for (const it of list) {
            if (!it || typeof it !== 'object') continue;
            const key = String(it.path || '').trim();
            if (!key) continue;

            const visStr = typeof it.visible === 'string' ? it.visible.trim().toLowerCase() : '';
            const hasSetVis = it.setVisible !== undefined;
            const isHide = visStr === 'hide' || visStr === 'out' || visStr === 'stop' || (hasSetVis && Number(it.setVisible) === 0);
            const existing = items.get(key) || null;

            if (isHide) {
                if (existing) {
                    const instant = isBehindCurtain || (hasSetVis && Number(it.setVisible) === 0);
                    animPromises.push(hideAndDestroy(existing, { instant }));
                }
                continue;
            }

            if (existing) {
                if (it.zOrder !== undefined && !existing.isDom && existing.sprite && !existing.sprite.destroyed) {
                    const nextLayer = resolvePlacementLayer(it);
                    if (!nextLayer.isDom && nextLayer.container) {
                        if (existing.sprite.parent !== nextLayer.container) {
                            try { existing.sprite.parent?.removeChild(existing.sprite); } catch {}
                            nextLayer.container.addChild(existing.sprite);
                        }
                        existing.sprite.zIndex = nextLayer.zIndex;
                        try { nextLayer.container.sortChildren?.(); } catch {}
                    }
                }
                if (it.anchor !== undefined) existing.anchor = String(it.anchor || '').trim().toLowerCase();
                if (it.posX !== undefined) existing.posX = Number(it.posX) || 0;
                if (it.posY !== undefined) existing.posY = Number(it.posY) || 0;
                if (it.scale !== undefined) existing.userScale = Number(it.scale) || 1;
                if (it.iPhoneXScale !== undefined) existing.iPhoneXScale = Boolean(Number(it.iPhoneXScale));
                if (it.rotation !== undefined) existing.rotation = Number(it.rotation) || 0;
                if (it.opacity !== undefined) applyItemAlpha(existing, Number(it.opacity) / 255);
                applyItemTransform(existing);

                if (visStr === 'appear' && existing.currentAlpha < 1 && !it.action) {
                    const targetA = it.opacity !== undefined ? Math.max(0, Math.min(1, Number(it.opacity) / 255)) : 1;
                    if (isBehindCurtain) {
                        applyItemAlpha(existing, targetA);
                    } else {
                        const startA = existing.currentAlpha;
                        animPromises.push(runTween(existing, ITEM_FADE_MS, (k) => {
                            applyItemAlpha(existing, startA + (targetA - startA) * k);
                        }));
                    }
                }

                if (it.action && typeof it.action === 'object') {
                    animPromises.push(runActionStep(existing, it.action));
                }
                continue;
            }

            // Spawn new item overlay
            let img;
            try {
                img = await loadItemImage(it, assets, resourceBase, signal);
            } catch (err) {
                if (err?.name === 'AbortError') return;
                console.warn(`[story-items] Failed to load item "${key}":`, err?.message || err);
                continue;
            }
            if (myGen !== generation || signal?.aborted) return;

            const layer = resolvePlacementLayer(it);
            if (!layer.container) continue;

            const targetAlpha = it.opacity !== undefined
                ? Math.max(0, Math.min(1, Number(it.opacity) / 255))
                : 1;

            const rec = {
                key,
                isDom: layer.isDom,
                domEl: null,
                sprite: null,
                naturalW: img.naturalWidth || WORLD_W,
                naturalH: img.naturalHeight || WORLD_H,
                posX: Number(it.posX || 0),
                posY: Number(it.posY || 0),
                userScale: it.scale !== undefined ? Number(it.scale) || 1 : 1,
                iPhoneXScale: Boolean(Number(it.iPhoneXScale)),
                rotation: Number(it.rotation || 0),
                anchor: String(it.anchor || '').trim().toLowerCase(),
                currentAlpha: targetAlpha,
                tweens: new Set(),
                destroyed: false
            };

            if (layer.isDom) {
                const imgEl = document.createElement('img');
                imgEl.className = 'storyDomItem';
                imgEl.src = img.src;
                imgEl.alt = '';
                imgEl.draggable = false;
                imgEl.style.zIndex = String(layer.zIndex);
                layer.container.appendChild(imgEl);
                rec.domEl = imgEl;
            } else {
                const tex = new PIXI.Texture(new PIXI.BaseTexture(img));
                const sp = new PIXI.Sprite(tex);
                sp.anchor.set(0.5, 0.5);
                sp.zIndex = layer.zIndex;
                layer.container.addChild(sp);
                rec.sprite = sp;
                try { layer.container.sortChildren?.(); } catch {}
            }

            items.set(key, rec);
            applyItemTransform(rec);

            const shouldFadeIn = visStr === 'appear' && !isBehindCurtain && it.opacity === undefined;
            if (shouldFadeIn) {
                applyItemAlpha(rec, 0);
                animPromises.push(runTween(rec, ITEM_FADE_MS, (k) => {
                    applyItemAlpha(rec, targetAlpha * k);
                }));
            } else {
                applyItemAlpha(rec, targetAlpha);
            }

            if (it.action && typeof it.action === 'object') {
                animPromises.push(runActionStep(rec, it.action));
            }
        }

        if (animPromises.length > 0) {
            await Promise.allSettled(animPromises);
        }
    }

    function onViewportChange() {
        for (const rec of items.values()) {
            applyItemTransform(rec);
        }
    }

    function clearAll() {
        generation++;
        for (const rec of [...items.values()]) destroyRecord(rec);
        for (const rec of [...dying]) destroyRecord(rec);
        items.clear();
        dying.clear();
    }

    return {
        applyTurnItems,
        onViewportChange,
        clearAll
    };
}
