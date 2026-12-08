// magica/js/story/story-chara.js — Story Live2D & static 2D sprite character manager (Step 3).

import { findDefaultExpression, normalizeExpressionName, preloadModelToRam } from '../viewer/model-assets.js';

const WORLD_W = 1024;
const WORLD_H = 768;
const HOME16_H = 576;

// Horizontal centers in 1024x768 world space (StorySceneLayer slot positions)
const STORY_POS_X = { 0: 216, 1: 512, 2: 808 };

const CHARA_FADE_IN_MS = 200;
const CHARA_FADE_IN_DELAY_MS = 100;
const CHARA_FADE_OUT_MS = 200;
const CHARA_EVICT_FADE_MS = 200;
const CHARA_REPOS_FADE_OUT_MS = 200;
const CHARA_REPOS_FADE_IN_MS = 100;
const SLIDE_PRESET_OFFSET = 600;
const SLIDE_FAST_MS = 200;
const SLIDE_NORMAL_MS = 500;
const SHAKE_STEP_MS = 60;
// Native StoryCharaSpriteBase::shake() / shakeModelOffset() keyframe sequences (Cocos +Y up -> negated for Pixi +Y down)
const CHARA_SHAKE_KEYFRAMES = [
    [15, 12],
    [-15, 0],
    [12, 12],
    [-12, 0],
    [0, 0]
];
const CHARA_SHAKE_MODEL_OFFSET_KEYFRAMES = [
    [15, 0],
    [-12, 0],
    [-30, 0],
    [12, 0],
    [27, 0],
    [-12, 0],
    [-24, 0],
    [12, 0],
    [0, 0]
];
const EYE_TWEEN_MS = 420;
const LIP_ATTACK_MS = 70;
const LIP_RELEASE_MS = 100;
const SPEAKABLE_CHAR_RE = /[a-zA-Z0-9\u3040-\u309F\u30A0-\u30FF\u4E00-\u9FAF\u3400-\u4DBF]/;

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

function getCharaKey(ch) {
    const name = typeof ch.name === 'string' ? ch.name.trim() : '';
    if (/^sprite_/i.test(name)) return `sprite:${name}`;
    const l2dName = typeof ch.live2dName === 'string' ? ch.live2dName.trim() : '';
    if (l2dName) return `l2d:${ch.id}:${l2dName}`;
    return `l2d:${ch.id}`;
}

function isSpriteChara(ch) {
    return typeof ch?.name === 'string' && /^sprite_/i.test(ch.name.trim());
}

/**
 * Normalize story `effect` strings, repairing known official scenario typos
 * (e.g. fullwidth `ｓｌｉｄｅInRightFast`, `slideOutLefttFast`, `effect_shake`).
 */
function normalizeEffectName(raw) {
    if (typeof raw !== 'string') return '';
    return raw
        .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .trim()
        .replace(/^effect_/i, '')
        .replace(/slideOutLefttFast/i, 'slideOutLeftFast')
        .replace(/\s+effect$/i, '')
        .toLowerCase();
}

function loadImageSoft(url, signal) {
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
            reject(new Error(`Image load failed: ${url}`));
        };
        img.src = url;
    });
}

function computeLive2DBaseScale(model, modelId, params) {
    const coreModel = model?.internalModel?.coreModel;
    const readNum = (v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };
    const tryGet = (fn) => {
        try { return fn(); } catch { return null; }
    };
    const canvasWidthUnits =
        readNum(coreModel?.canvasWidth) ??
        readNum(coreModel?.CanvasWidth) ??
        readNum(tryGet(() => coreModel?.getCanvasWidth?.())) ??
        readNum(tryGet(() => coreModel?.GetCanvasWidth?.())) ??
        1;
    const modelScaleParam = String(modelId) === '160100' ? 1.3 : Number(params?.modelScale ?? 1.3);
    const origW = model?.internalModel?.originalWidth || 1024;
    return (((WORLD_W / 2) * canvasWidthUnits) / origW) * modelScaleParam;
}

function computeActorLayout(actor) {
    const slotX = STORY_POS_X[actor.pos] ?? 512;
    const x = slotX + (actor.posX || 0);
    let y;
    if (actor.isSprite) {
        y = (WORLD_H / 2) - (actor.posY || 0);
    } else {
        const viewH = window.VIEWPORT?.viewH || HOME16_H;
        const heightParam = Number(actor.params?.height ?? 0);
        y = ((WORLD_H / 2) - ((heightParam - 0.5) * (WORLD_W / viewH))) - (actor.posY || 0);
    }
    const absScale = Math.max(0.01, Math.abs((actor.baseScale || 1) * (actor.userScale ?? 1)));
    const flipSign = actor.flippedX ? -1 : 1;
    return { x, y, scaleX: absScale * flipSign, scaleY: absScale };
}

function applyActorTransform(actor) {
    const display = actor?.display;
    if (!display || display.destroyed) return;
    const layout = computeActorLayout(actor);
    display.x = layout.x + (actor.offsetX || 0);
    display.y = layout.y + (actor.offsetY || 0);
    display.scale.set(layout.scaleX, layout.scaleY);
}

function setActorAlpha(actor, alpha) {
    const display = actor?.display;
    if (!display || display.destroyed) return;
    const a = Math.max(0, Math.min(1, Number(alpha)));
    actor.currentAlpha = a;

    if (actor.isSprite) {
        display.alpha = a;
        return;
    }

    // Live2D models must fade via AlphaFilter with full-screen filterArea to avoid part clipping
    if (a >= 1) {
        if (actor.alphaFilter) {
            const fl = display.filters;
            if (fl) {
                const remaining = fl.filter((f) => f !== actor.alphaFilter);
                display.filters = remaining.length ? remaining : null;
                if (!remaining.length) display.filterArea = null;
            } else {
                display.filterArea = null;
            }
            actor.alphaFilter = null;
        }
        return;
    }

    if (!actor.alphaFilter) {
        const filter = new PIXI.filters.AlphaFilter(a);
        filter.resolution = window.app?.renderer?.resolution ?? 1;
        if (window.app?.screen) display.filterArea = window.app.screen;
        display.filters = [...(display.filters ?? []), filter];
        actor.alphaFilter = filter;
    } else {
        actor.alphaFilter.alpha = a;
        if (window.app?.screen && !display.filterArea) {
            display.filterArea = window.app.screen;
        }
    }
}

/**
 * Manage Story Viewer Live2D and static 2D sprite actors inside a world-space container.
 */
export function createStoryCharaManager(container, { onCharaEffect = null, onCharaDestroyed = null } = {}) {
    if (container) container.sortableChildren = true;

    const actors = new Map(); // key -> actor
    const slotOccupants = new Map(); // pos -> key
    const dyingActors = new Set();
    let generation = 0;

    function cancelActorMotionList(actor) {
        if (!actor) return;
        actor.motionToken = (actor.motionToken || 0) + 1;
        if (actor.motionTimer) {
            clearTimeout(actor.motionTimer);
            actor.motionTimer = null;
        }
    }

    function cancelActorTweens(actor) {
        if (!actor?.tweens) return;
        for (const tw of actor.tweens) {
            tw.cancelled = true;
            if (tw.rafId) cancelAnimationFrame(tw.rafId);
            tw.resolve?.();
        }
        actor.tweens.clear();
    }

    function runTween(actor, durationMs, onStep, easingFn = EASING_FNS.linear) {
        if (!actor || !actor.display || actor.display.destroyed || durationMs <= 0) {
            try { onStep(1); } catch {}
            return Promise.resolve();
        }
        const myGen = generation;
        return new Promise((resolve) => {
            const tw = { rafId: 0, cancelled: false, resolve };
            actor.tweens.add(tw);
            let prev = 0;
            let elapsed = 0;
            const finish = () => {
                actor.tweens.delete(tw);
                resolve();
            };
            const tick = (now) => {
                if (tw.cancelled || actor.destroyed || myGen !== generation || !actor.display || actor.display.destroyed) {
                    finish();
                    return;
                }
                if (!prev) {
                    prev = now;
                } else {
                    // Clamp per-frame delta so a single texture-upload hitch never swallows a 200ms fade
                    elapsed += Math.min(50, Math.max(0, now - prev));
                    prev = now;
                }
                const t = Math.min(1, elapsed / durationMs);
                try { onStep(easingFn(t), t); } catch {}
                if (t < 1 && !tw.cancelled) {
                    tw.rafId = requestAnimationFrame(tick);
                } else {
                    finish();
                }
            };
            tw.rafId = requestAnimationFrame(tick);
        });
    }

    function cancelActorLipSync(actor, { instant = false } = {}) {
        if (!actor) return;
        actor.lipSyncToken = (actor.lipSyncToken || 0) + 1;
        if (actor.lipSyncRafId) {
            cancelAnimationFrame(actor.lipSyncRafId);
            actor.lipSyncRafId = 0;
        }
        const wasAudio = Boolean(actor.audioLipSyncActive);
        const wasAudioDoll = Boolean(actor.audioLipSyncDoll);
        const wasTextDoll = Boolean(actor.textLipSyncDoll);

        if (wasAudio) {
            actor.controller?.setMic?.(false);
            actor.audioLipSyncActive = false;
            actor.audioLipSyncDoll = false;
        }
        if (wasTextDoll) {
            actor.textLipSyncDoll = false;
        }
        if (wasAudioDoll || wasTextDoll) {
            const heldDoll = actor.dollMouthHeldOpen ? 1 : 0;
            actor.customParams?.set('ParamDollMouthOpenY', heldDoll);
            try { actor.display?.internalModel?.coreModel?.setParameterValueById?.('ParamDollMouthOpenY', heldDoll, 1); } catch {}
        }

        if (actor.destroyed || actor.isSprite || !actor.controller) return;
        if (wasAudio && wasAudioDoll && !actor.lipSyncCurrent) return;

        const targetMouth = actor.mouthHeldOpen ? 1 : 0;
        let fromVal = actor.lipSyncCurrent || 0;
        if (wasAudio && !wasAudioDoll) {
            try {
                const liveMouth = Number(actor.display?.internalModel?.coreModel?.getParameterValueById?.('ParamMouthOpenY'));
                if (Number.isFinite(liveMouth)) fromVal = Math.max(0, Math.min(1, liveMouth));
            } catch {}
        }
        if (instant || Math.abs(fromVal - targetMouth) <= 0.005) {
            actor.lipSyncCurrent = targetMouth;
            actor.controller.setMouth?.(targetMouth, false);
            return;
        }

        const myLipToken = actor.lipSyncToken;
        const myGen = generation;
        let start = 0;
        const step = (now) => {
            if (actor.destroyed || actor.lipSyncToken !== myLipToken || myGen !== generation) {
                actor.lipSyncRafId = 0;
                return;
            }
            if (!start) start = now;
            const k = Math.min(1, (now - start) / LIP_RELEASE_MS);
            const val = fromVal + (targetMouth - fromVal) * k;
            actor.lipSyncCurrent = val;
            actor.controller?.setMouth?.(val, false);
            if (k < 1) {
                actor.lipSyncRafId = requestAnimationFrame(step);
            } else {
                actor.lipSyncRafId = 0;
                actor.lipSyncCurrent = targetMouth;
                actor.controller?.setMouth?.(targetMouth, false);
            }
        };
        actor.lipSyncRafId = requestAnimationFrame(step);
    }

    function destroyActor(actor) {
        if (!actor || actor.destroyed) return;
        actor.destroyed = true;
        cancelActorLipSync(actor, { instant: true });
        cancelActorMotionList(actor);
        cancelActorTweens(actor);
        dyingActors.delete(actor);
        try { onCharaDestroyed?.(actor.key); } catch {}

        if (actor.slotPos != null && slotOccupants.get(actor.slotPos) === actor.key) {
            slotOccupants.delete(actor.slotPos);
        }
        if (actors.get(actor.key) === actor) {
            actors.delete(actor.key);
        }

        const display = actor.display;
        actor.display = null;

        if (!actor.isSprite && actor.customParamListener) {
            try { display?.internalModel?.off?.('afterMotionUpdate', actor.customParamListener); } catch {}
            actor.customParamListener = null;
        }
        if (actor.controller) {
            try { actor.controller.destroy(); } catch {}
            actor.controller = null;
        }
        actor.alphaFilter = null;

        if (display && !display.destroyed) {
            try { display.filters = null; } catch {}
            try { display.filterArea = null; } catch {}
            try { if (display.parent) display.parent.removeChild(display); } catch {}
            try {
                display.destroy(
                    actor.isSprite
                        ? { texture: true, baseTexture: true }
                        : { children: true, texture: true, baseTexture: true }
                );
            } catch {}
        }
    }

    function detachForExit(actor) {
        if (!actor || actor.destroyed) return;
        if (actors.get(actor.key) === actor) actors.delete(actor.key);
        if (actor.slotPos != null && slotOccupants.get(actor.slotPos) === actor.key) {
            slotOccupants.delete(actor.slotPos);
        }
        actor.slotPos = null;
        dyingActors.add(actor);
    }

    async function runEvictedFadeOutAndDestroy(actor, durationMs = CHARA_FADE_OUT_MS, instant = false) {
        if (!actor || actor.destroyed) return;
        if (instant || !actor.display?.visible) {
            destroyActor(actor);
            return;
        }
        const fromAlpha = actor.currentAlpha ?? 1;
        await runTween(actor, durationMs, (k) => {
            setActorAlpha(actor, fromAlpha * (1 - k));
        }, EASING_FNS.linear);
        destroyActor(actor);
    }

    async function fadeOutAndDestroy(actor, durationMs = CHARA_FADE_OUT_MS, instant = false) {
        if (!actor || actor.destroyed) return;
        detachForExit(actor);
        await runEvictedFadeOutAndDestroy(actor, durationMs, instant);
    }

    async function slideOutAndDestroy(actor, targetOffsetX, durationMs, easingFn, instant = false) {
        if (!actor || actor.destroyed) return;
        detachForExit(actor);
        if (instant || !actor.display?.visible) {
            destroyActor(actor);
            return;
        }
        const fromOff = actor.offsetX || 0;
        const fromAlpha = actor.currentAlpha ?? 1;
        await runTween(actor, durationMs, (eased, linearT) => {
            actor.offsetX = fromOff + (targetOffsetX - fromOff) * eased;
            applyActorTransform(actor);
            setActorAlpha(actor, fromAlpha * (1 - Math.max(0, (linearT - 0.3) / 0.7)));
        }, easingFn);
        destroyActor(actor);
    }

    function resetInitialLive2DMotionClock(model) {
        const mm = model?.internalModel?.motionManager;
        // Sync motion/expression start & fade-in start to model.elapsedTime so the motion
        // starts naturally at t=0 simultaneously with the 200ms alpha fade-in.
        const nowSec = (Number(model?.elapsedTime) || performance.now()) / 1000;
        const queues = [
            mm?.queueManager?._motions,
            mm?.expressionManager?.queueManager?._motions
        ];
        for (const list of queues) {
            if (!Array.isArray(list)) continue;
            for (const entry of list) {
                if (!entry) continue;
                try {
                    if (typeof entry.setStartTime === 'function') {
                        entry.setStartTime(nowSec);
                    } else if ('_startTimeSeconds' in entry) {
                        entry._startTimeSeconds = nowSec;
                    }
                    if (typeof entry.setFadeInStartTime === 'function') {
                        entry.setFadeInStartTime(nowSec);
                    } else if ('_fadeInStartTimeSeconds' in entry) {
                        entry._fadeInStartTimeSeconds = nowSec;
                    }
                    const dur = entry._motion?.getDuration?.();
                    if (Number.isFinite(dur) && dur > 0) {
                        if (typeof entry.setEndTime === 'function') {
                            entry.setEndTime(nowSec + dur);
                        } else if ('_endTimeSeconds' in entry) {
                            entry._endTimeSeconds = nowSec + dur;
                        }
                    }
                } catch {}
            }
        }
    }

    function applyLive2DParams(actor, ch) {
        const ctrl = actor.controller;
        const model = actor.display;
        if (!ctrl || !model || model.destroyed) return { motionPromise: null };

        if (ch.face !== undefined) {
            const rawFace = String(ch.face || '').trim();
            if (!rawFace) {
                ctrl.resetExpression?.();
            } else if (!ctrl.setExpressionByName?.(rawFace) && !ctrl.setExpressionByName?.(normalizeExpressionName(rawFace))) {
                console.warn(`[story-chara] Missing expression "${rawFace}" on model ${actor.id}`);
            }
        } else if (actor.isNew) {
            const defExpr = findDefaultExpression(actor.modelJson?.FileReferences?.Expressions ?? []);
            if (defExpr) ctrl.setExpressionByName?.(defExpr);
        }

        let motionPromise = null;
        const trackMotionRes = (res) => {
            if (res && typeof res.then === 'function') {
                motionPromise = res.catch(() => {});
            }
        };

        if (Array.isArray(ch.motionList) && ch.motionList.length > 0) {
            cancelActorMotionList(actor);
            const myMotionToken = actor.motionToken;
            const list = ch.motionList.map(Number).filter(Number.isFinite);
            const playStep = (idx) => {
                if (actor.destroyed || actor.motionToken !== myMotionToken || idx >= list.length) return;
                const num = list[idx];
                const mIdx = ctrl.motionIndexByNumber?.get(num);
                if (mIdx !== undefined) {
                    const res = ctrl.startMotion(ctrl.defaultMotionGroup, mIdx);
                    if (idx === 0) trackMotionRes(res);
                    if (idx + 1 < list.length) {
                        const waitAfterMotion = async () => {
                            try {
                                if (res && typeof res.then === 'function') await res;
                            } catch {}
                            if (actor.destroyed || actor.motionToken !== myMotionToken) return;
                            const durSec = Number(
                                model?.internalModel?.motionManager?.queueEntries?.[0]?.motion?._loopDurationSeconds ??
                                model?.internalModel?.motionManager?.queueEntries?.[0]?.motion?._motionData?.duration ??
                                1.6
                            );
                            const delayMs = Math.max(200, Math.round((Number.isFinite(durSec) && durSec > 0 ? durSec : 1.6) * 1000));
                            actor.motionTimer = setTimeout(() => playStep(idx + 1), delayMs);
                        };
                        waitAfterMotion();
                    }
                } else {
                    console.warn(`[story-chara] Missing motion ${num} in motionList on model ${actor.id}`);
                    if (idx + 1 < list.length) {
                        playStep(idx + 1);
                    }
                }
            };
            playStep(0);
        } else if (ch.motion !== undefined) {
            cancelActorMotionList(actor);
            const mNum = Number(ch.motion);
            const mIdx = ctrl.motionIndexByNumber?.get(mNum);
            if (mIdx !== undefined) {
                trackMotionRes(ctrl.startMotion(ctrl.defaultMotionGroup, mIdx));
            } else {
                console.warn(`[story-chara] Missing motion ${mNum} on model ${actor.id}`);
                if (actor.isNew) {
                    trackMotionRes(ctrl.startMotion(ctrl.defaultMotionGroup, ctrl.motionIndexByNumber?.get(0) ?? 0));
                }
            }
        } else if (actor.isNew) {
            trackMotionRes(ctrl.startMotion(ctrl.defaultMotionGroup, ctrl.motionIndexByNumber?.get(0) ?? 0));
        }

        if (ch.cheek !== undefined) ctrl.setCheek?.(ch.cheek, false);
        if (ch.eyeClose !== undefined) {
            if (typeof ctrl.setNativeEyeClose === 'function') {
                ctrl.setNativeEyeClose(Number(ch.eyeClose) === 1);
            } else {
                ctrl.setEyeClose?.(Number(ch.eyeClose) === 1, false, EYE_TWEEN_MS);
            }
        }
        if (ch.mouthOpen !== undefined) {
            const openVal = Number(ch.mouthOpen) ? 1 : 0;
            actor.mouthHeldOpen = openVal === 1;
            actor.lipSyncCurrent = openVal;
            ctrl.setMouthOpen?.(openVal, false);
        }
        if (ch.lipSynch !== undefined) {
            const close = Number(ch.lipSynch) === 0;
            actor.shouldCloseMouth = close;
            actor.lipSynchEnabled = !close;
        }
        if (ch.dollLipSynch !== undefined) {
            const closeDoll = Number(ch.dollLipSynch) === 0;
            actor.shouldCloseDollMouth = closeDoll;
            actor.dollLipSynchEnabled = !closeDoll;
        }
        if (ch.dollMouthOpen !== undefined) {
            const dollVal = Number(ch.dollMouthOpen) ? 1 : 0;
            actor.dollMouthHeldOpen = dollVal === 1;
            actor.customParams?.set('ParamDollMouthOpenY', dollVal);
            try { model?.internalModel?.coreModel?.setParameterValueById?.('ParamDollMouthOpenY', dollVal, 1); } catch {}
        }
        if (ch.tear !== undefined) ctrl.setTear?.(Number(ch.tear) ? 1 : 0, false);
        if (ch.soulGem !== undefined) ctrl.setSoulGem?.(Number(ch.soulGem) ? 1 : 0, false);

        if (ch.live2dParam && !Array.isArray(ch.live2dParam) && ch.live2dParam.name) {
            actor.customParams.set(String(ch.live2dParam.name), Number(ch.live2dParam.value ?? 0));
        }

        if (ch.freeze !== undefined) {
            actor.frozen = Number(ch.freeze) === 1;
            model.autoUpdate = !actor.frozen;
        }
        return { motionPromise };
    }

    function runActionStep(actor, step) {
        if (!step || typeof step !== 'object' || actor.destroyed) return Promise.resolve();

        if (Array.isArray(step.sequence)) {
            return step.sequence.reduce(
                (p, sub) => p.then(() => runActionStep(actor, sub)),
                Promise.resolve()
            );
        }
        if (Array.isArray(step.spawn)) {
            return Promise.all(step.spawn.map((sub) => runActionStep(actor, sub)));
        }

        const tasks = [];
        if (step.moveBy && typeof step.moveBy === 'object' && !Array.isArray(step.moveBy)) {
            const durMs = Math.max(0, Number(step.moveBy.duration || 0) * 1000);
            const fromX = actor.posX || 0;
            const fromY = actor.posY || 0;
            const dx = Number(step.moveBy.posX || 0);
            const dy = Number(step.moveBy.posY || 0);
            const easing = step.moveBy.easing ? resolveEasing(step.moveBy.easing, step.moveBy.easingParam) : EASING_FNS.linear;
            tasks.push(runTween(actor, durMs, (k) => {
                actor.posX = fromX + dx * k;
                actor.posY = fromY + dy * k;
                applyActorTransform(actor);
            }, easing));
        }
        if (step.moveTo && typeof step.moveTo === 'object' && !Array.isArray(step.moveTo)) {
            const durMs = Math.max(0, Number(step.moveTo.duration || 0) * 1000);
            const fromX = actor.posX || 0;
            const fromY = actor.posY || 0;
            const fromScale = actor.userScale ?? 1;
            const hasX = step.moveTo.posX !== undefined;
            const hasY = step.moveTo.posY !== undefined;
            const hasScale = step.moveTo.scale !== undefined;
            const toX = hasX ? Number(step.moveTo.posX) : fromX;
            const toY = hasY ? Number(step.moveTo.posY) : fromY;
            const toScale = hasScale ? Number(step.moveTo.scale) : fromScale;
            const easing = step.moveTo.easing ? resolveEasing(step.moveTo.easing, step.moveTo.easingParam) : EASING_FNS.linear;
            tasks.push(runTween(actor, durMs, (k) => {
                if (hasX) actor.posX = fromX + (toX - fromX) * k;
                if (hasY) actor.posY = fromY + (toY - fromY) * k;
                if (hasScale) actor.userScale = fromScale + (toScale - fromScale) * k;
                applyActorTransform(actor);
            }, easing));
        }
        if (step.scaleTo && typeof step.scaleTo === 'object' && !Array.isArray(step.scaleTo)) {
            const durMs = Math.max(0, Number(step.scaleTo.duration || 0) * 1000);
            const fromScale = actor.userScale ?? 1;
            const toScale = Number(step.scaleTo.scale ?? fromScale);
            const hasY = step.scaleTo.posY !== undefined;
            const fromY = actor.posY || 0;
            const toY = hasY ? Number(step.scaleTo.posY) : fromY;
            const easing = step.scaleTo.easing ? resolveEasing(step.scaleTo.easing, step.scaleTo.easingParam) : EASING_FNS.linear;
            tasks.push(runTween(actor, durMs, (k) => {
                actor.userScale = fromScale + (toScale - fromScale) * k;
                if (hasY) actor.posY = fromY + (toY - fromY) * k;
                applyActorTransform(actor);
            }, easing));
        }
        if (step.fadeTo && typeof step.fadeTo === 'object' && !Array.isArray(step.fadeTo)) {
            const durMs = Math.max(0, Number(step.fadeTo.duration || 0) * 1000);
            const fromA = actor.currentAlpha ?? 1;
            const toA = Math.max(0, Math.min(1, Number(step.fadeTo.opacity ?? 255) / 255));
            const easing = step.fadeTo.easing ? resolveEasing(step.fadeTo.easing, step.fadeTo.easingParam) : EASING_FNS.linear;
            tasks.push(runTween(actor, durMs, (k) => {
                setActorAlpha(actor, fromA + (toA - fromA) * k);
            }, easing));
        }
        return tasks.length ? Promise.all(tasks) : Promise.resolve();
    }

    async function spawnActor(key, ch, assets, resourceBase, signal) {
        const myGen = generation;
        const idStr = String(ch.id);
        const sprite = isSpriteChara(ch);

        if (sprite) {
            const hasCutIn = ch.cutInId != null && Number.isFinite(Number(ch.cutInId));
            const spriteKey = hasCutIn
                ? `${idStr}_${String(Number(ch.cutInId)).padStart(2, '0')}`
                : idStr;
            let img = assets?.charaSprites?.get(spriteKey) || null;
            if (!img) {
                const candidates = hasCutIn
                    ? [
                        `${resourceBase}/image_native/chara/chara_${spriteKey}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${idStr}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${idStr}_00_b.png`
                    ]
                    : [
                        `${resourceBase}/image_native/chara/chara_${idStr}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${idStr}_00_b.png`
                    ];
                for (const url of candidates) {
                    try {
                        img = await loadImageSoft(url, signal);
                        break;
                    } catch (err) {
                        if (err?.name === 'AbortError') return null;
                    }
                }
                if (!img) {
                    console.warn(`[story-chara] Missing/failed static sprite ${spriteKey} (${key})`);
                    return null;
                }
            }
            if (myGen !== generation || signal?.aborted) return null;

            const texture = new PIXI.Texture(new PIXI.BaseTexture(img));
            const spriteObj = new PIXI.Sprite(texture);
            spriteObj.anchor.set(0.5, 0.5);
            spriteObj.visible = false;

            const actor = {
                key,
                id: idStr,
                spriteKey,
                live2dName: typeof ch.live2dName === 'string' ? ch.live2dName.trim() : '',
                isSprite: true,
                isNew: true,
                display: spriteObj,
                controller: null,
                modelJson: null,
                params: null,
                baseScale: 1,
                userScale: Number(ch.scale ?? 1) || 1,
                flippedX: Number(ch.flippedX) === 1,
                slotPos: ch.pos != null ? Number(ch.pos) : 1,
                pos: ch.pos != null ? Number(ch.pos) : 1,
                posX: Number(ch.posX || 0),
                posY: Number(ch.posY || 0),
                offsetX: 0,
                offsetY: 0,
                currentAlpha: 1,
                alphaFilter: null,
                customParams: new Map(),
                customParamListener: null,
                tweens: new Set(),
                motionToken: 0,
                motionTimer: null,
                destroyed: false
            };
            spriteObj.zIndex = ch.zOrder !== undefined ? Number(ch.zOrder) || 0 : 0;
            container.addChild(spriteObj);
            applyActorTransform(actor);
            return actor;
        }

        // Live2D character
        let fileList = assets?.live2d?.get(idStr)?.fileList || null;
        let modelJson = assets?.live2d?.get(idStr)?.modelJson || null;
        let paramsJson = assets?.live2d?.get(idStr)?.paramsJson || null;

        if (!fileList) {
            try {
                fileList = await preloadModelToRam(idStr, { showConnecting: false });
            } catch (err) {
                console.warn(`[story-chara] Failed to preload Live2D ${idStr}:`, err?.message || err);
                return null;
            }
        }
        if (myGen !== generation || signal?.aborted) return null;

        let model;
        try {
            model = await PIXI.live2d.Live2DModel.from(fileList, { autoInteract: false });
        } catch (err) {
            console.warn(`[story-chara] Live2DModel.from failed for ${idStr}:`, err?.message || err);
            return null;
        }
        if (myGen !== generation || signal?.aborted) {
            try { model.destroy({ children: true, texture: true, baseTexture: true }); } catch {}
            return null;
        }

        if (!paramsJson) {
            try {
                const pf = fileList.find((f) => f.webkitRelativePath === 'params.json');
                paramsJson = pf ? JSON.parse(await pf.text()) : {};
            } catch {
                paramsJson = {};
            }
        }
        if (!modelJson) {
            try {
                const jf = fileList.find((f) => f.webkitRelativePath === 'model.model3.json' || f.webkitRelativePath === 'model.json');
                modelJson = jf ? JSON.parse(await jf.text()) : {};
            } catch {
                modelJson = {};
            }
        }

        model.anchor.set(0.5, 0.5);
        model.visible = false;
        try { model._autoInteract = false; } catch {}

        const controller = window.createMagirecoStyleControllerV2(model, modelJson);
        const customParams = new Map();
        const customParamListener = () => {
            const core = model?.internalModel?.coreModel;
            if (!core || typeof core.setParameterValueById !== 'function') return;
            for (const [pName, pVal] of customParams) {
                try { core.setParameterValueById(pName, pVal, 1); } catch {}
            }
        };
        try { model.internalModel?.on?.('afterMotionUpdate', customParamListener); } catch {}

        const actor = {
            key,
            id: idStr,
            live2dName: typeof ch.live2dName === 'string' ? ch.live2dName.trim() : '',
            isSprite: false,
            isNew: true,
            display: model,
            controller,
            modelJson,
            params: paramsJson,
            baseScale: computeLive2DBaseScale(model, idStr, paramsJson),
            userScale: Number(ch.scale ?? 1) || 1,
            flippedX: Number(ch.flippedX) === 1,
            slotPos: ch.pos != null ? Number(ch.pos) : 1,
            pos: ch.pos != null ? Number(ch.pos) : 1,
            posX: Number(ch.posX || 0),
            posY: Number(ch.posY || 0),
            offsetX: 0,
            offsetY: 0,
            currentAlpha: 1,
            alphaFilter: null,
            customParams,
            customParamListener,
            tweens: new Set(),
            motionToken: 0,
            motionTimer: null,
            lipSyncRafId: 0,
            lipSyncToken: 0,
            lipSyncCurrent: 0,
            lipSynchEnabled: true,
            shouldCloseMouth: false,
            dollLipSynchEnabled: false,
            shouldCloseDollMouth: true,
            audioLipSyncActive: false,
            audioLipSyncDoll: false,
            textLipSyncDoll: false,
            mouthHeldOpen: false,
            frozen: false,
            destroyed: false
        };

        model.zIndex = ch.zOrder !== undefined ? Number(ch.zOrder) || 0 : 0;
        container.addChild(model);
        applyActorTransform(actor);
        return actor;
    }

    function applyEntranceVisual(actor, ch, { isBehindCurtain, animations, skipFadeDelay = false }) {
        const eff = normalizeEffectName(ch.effect);
        // Sync motion clock to t=0 right as fade-in begins so motion & fade-in start together
        if (!actor.isSprite && actor.display && !actor.display.destroyed) {
            const nowMs = Number(actor.display.elapsedTime) || performance.now();
            actor.display.deltaTime = 0;
            resetInitialLive2DMotionClock(actor.display);
            try { actor.display.internalModel?.update?.(0, nowMs); } catch {}
        }
        actor.display.visible = true;

        if (isBehindCurtain) {
            actor.offsetX = 0;
            applyActorTransform(actor);
            setActorAlpha(actor, 1);
            return;
        }

        if (ch.slideIn && typeof ch.slideIn === 'object') {
            const durMs = Math.max(0, Number(ch.slideIn.duration || 0.5) * 1000);
            // Native StoryCharaUnit::freeSlideAction (0x00ccea40): slideIn starts at (targetX - offsetX)
            // and runs MoveBy(+offsetX, 0), so offsetX=-1000 slides in from the right (+1000 -> 0).
            const fromOff = -Number(ch.slideIn.offsetX || 0);
            const easing = resolveEasing(ch.slideIn.easing, ch.slideIn.easingParam);
            actor.offsetX = fromOff;
            applyActorTransform(actor);
            setActorAlpha(actor, 1);
            animations.push(runTween(actor, durMs, (k) => {
                actor.offsetX = fromOff * (1 - k);
                applyActorTransform(actor);
            }, easing));
            return;
        }

        if (eff === 'slideinleft' || eff === 'slideinleftfast' || eff === 'slideinright' || eff === 'slideinrightfast') {
            const isFast = eff.endsWith('fast');
            const fromOff = eff.includes('left') ? -SLIDE_PRESET_OFFSET : SLIDE_PRESET_OFFSET;
            actor.offsetX = fromOff;
            applyActorTransform(actor);
            setActorAlpha(actor, 1);
            animations.push(runTween(actor, isFast ? SLIDE_FAST_MS : SLIDE_NORMAL_MS, (k) => {
                actor.offsetX = fromOff * (1 - k);
                applyActorTransform(actor);
            }, EASING_FNS.easesineout));
            return;
        }

        // Native StoryCharaUnit::onPos calls fadeIn(0.1f) -> Delay(0.1s) + FadeIn(0.2s)
        actor.offsetX = 0;
        applyActorTransform(actor);
        setActorAlpha(actor, 0);
        animations.push((async () => {
            if (!skipFadeDelay && CHARA_FADE_IN_DELAY_MS > 0) {
                await runTween(actor, CHARA_FADE_IN_DELAY_MS, () => {});
                if (actor.destroyed) return;
            }
            await runTween(actor, CHARA_FADE_IN_MS, (k) => {
                setActorAlpha(actor, k);
            }, EASING_FNS.linear);
        })());
    }

    function applyTurnAnimationsAndEffects(actor, ch, { isBehindCurtain, animations, setupPromises = null }) {
        const eff = normalizeEffectName(ch.effect);

        if (eff === 'shake' || eff === 'shakemodeloffset') {
            const keyframes = eff === 'shakemodeloffset'
                ? CHARA_SHAKE_MODEL_OFFSET_KEYFRAMES
                : CHARA_SHAKE_KEYFRAMES;
            const totalMs = keyframes.length * SHAKE_STEP_MS;
            animations.push(runTween(actor, totalMs, (t) => {
                const scaled = Math.min(keyframes.length, Math.max(0, t * keyframes.length));
                const segIdx = Math.min(keyframes.length - 1, Math.floor(scaled));
                const frac = scaled - segIdx;
                const prev = segIdx === 0 ? [0, 0] : keyframes[segIdx - 1];
                const next = keyframes[segIdx];
                actor.offsetX = prev[0] + (next[0] - prev[0]) * frac;
                actor.offsetY = prev[1] + (next[1] - prev[1]) * frac;
                applyActorTransform(actor);
            }).then(() => {
                actor.offsetX = 0;
                actor.offsetY = 0;
                applyActorTransform(actor);
            }));
        }

        if (ch.slideOut && typeof ch.slideOut === 'object') {
            const durMs = Math.max(0, Number(ch.slideOut.duration || 0.5) * 1000);
            const toOff = Number(ch.slideOut.offsetX || 0);
            const easing = resolveEasing(ch.slideOut.easing, ch.slideOut.easingParam);
            animations.push(slideOutAndDestroy(actor, toOff, durMs, easing, isBehindCurtain));
        } else if (eff === 'slideoutleft' || eff === 'slideoutleftfast' || eff === 'slideoutright' || eff === 'slideoutrightfast') {
            const isFast = eff.endsWith('fast');
            const toOff = eff.includes('left') ? -SLIDE_PRESET_OFFSET : SLIDE_PRESET_OFFSET;
            animations.push(slideOutAndDestroy(
                actor,
                toOff,
                isFast ? SLIDE_FAST_MS : SLIDE_NORMAL_MS,
                EASING_FNS.easesineout,
                isBehindCurtain
            ));
        } else if (eff === 'fadeout') {
            animations.push(fadeOutAndDestroy(actor, CHARA_FADE_OUT_MS, isBehindCurtain));
        } else if (eff && eff !== 'shake' && eff !== 'shakemodeloffset' && !eff.startsWith('slidein')) {
            const fxPromise = onCharaEffect?.(actor.key, eff, () => computeActorLayout(actor), { isBehindCurtain });
            if (isBehindCurtain && fxPromise && typeof fxPromise.then === 'function' && Array.isArray(setupPromises)) {
                setupPromises.push(fxPromise);
            }
        }

        if (ch.action && typeof ch.action === 'object') {
            animations.push(runActionStep(actor, ch.action));
        }
    }

    /**
     * Apply a turn's `chara` array (spawns, state updates, slot evictions, moves, exits).
     */
    async function applyTurnChara(charaList, assets, resourceBase, { isBehindCurtain = false, deferEntrance = false, signal = null } = {}) {
        for (const actor of actors.values()) {
            actor.inlineLipSynchDisabled = false;
        }
        const list = Array.isArray(charaList) ? charaList : [];
        if (list.length === 0) {
            return { hasDeferredEntrances: false, hasImmediateEntrance: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve() };
        }

        const myGen = generation;
        const exitingKeys = new Set();
        const plannedSlotByKey = new Map();
        const transformClaimedSlots = new Set();

        // Pre-scan slot claims and explicit exits so actors moving away aren't mistakenly evicted
        for (const ch of list) {
            if (!ch || typeof ch !== 'object' || ch.id == null) continue;
            const key = getCharaKey(ch);
            const eff = normalizeEffectName(ch.effect);
            if (eff === 'fadeout' || eff.startsWith('slideout') || ch.slideOut) {
                exitingKeys.add(key);
                continue;
            }
            if (ch.pos !== undefined) {
                const slotPos = Number(ch.pos);
                plannedSlotByKey.set(key, slotPos);
                if (eff === 'ef_adv_05' && !actors.has(key)) {
                    transformClaimedSlots.add(slotPos);
                }
            } else if (actors.has(key)) {
                plannedSlotByKey.set(key, actors.get(key).slotPos);
            }
        }

        // Collect actors to evict from claimed slots before spawning
        const claimedSlots = new Set();
        for (const [key, pos] of plannedSlotByKey) {
            if (pos != null) claimedSlots.add(pos);
        }
        const pendingEvictions = [];
        const transformEvictionsBySlot = new Map();
        const destroyAllPendingEvictions = () => {
            for (const evicted of pendingEvictions) destroyActor(evicted);
            for (const evicted of transformEvictionsBySlot.values()) destroyActor(evicted);
            transformEvictionsBySlot.clear();
        };
        for (const [pos, occupantKey] of slotOccupants.entries()) {
            if (!claimedSlots.has(pos)) continue;
            const plannedForOccupant = plannedSlotByKey.get(occupantKey);
            const stayingInSameSlot = plannedForOccupant === pos && !exitingKeys.has(occupantKey);
            if (stayingInSameSlot) continue;
            // Occupant wasn't moved elsewhere or explicitly exiting -> detach slot now, fade out once new chara is ready
            const occupant = actors.get(occupantKey);
            if (occupant && !exitingKeys.has(occupantKey)) {
                if (!plannedSlotByKey.has(occupantKey)) {
                    detachForExit(occupant);
                    if (transformClaimedSlots.has(pos)) {
                        transformEvictionsBySlot.set(pos, occupant);
                    } else {
                        pendingEvictions.push(occupant);
                    }
                }
            }
        }

        // Spawn or look up actors for each entry
        const spawnedNew = [];
        const existingUpdates = [];
        const exitActions = [];

        const spawnJobs = [];
        for (const ch of list) {
            if (!ch || typeof ch !== 'object' || ch.id == null) continue;
            const key = getCharaKey(ch);
            const idStr = String(ch.id);
            const eff = normalizeEffectName(ch.effect);
            const isExit = eff === 'fadeout' || eff.startsWith('slideout') || Boolean(ch.slideOut);

            let existing = actors.get(key) || null;
            const spriteKey = isSpriteChara(ch)
                ? (ch.cutInId != null && Number.isFinite(Number(ch.cutInId))
                    ? `${idStr}_${String(Number(ch.cutInId)).padStart(2, '0')}`
                    : idStr)
                : idStr;
            if (existing && isSpriteChara(ch) && (existing.spriteKey || existing.id) !== spriteKey && !isExit) {
                // Reusing `sprite_0`/`sprite_1` for a different texture ID or cutInId: evict previous sprite once replacement is ready
                detachForExit(existing);
                pendingEvictions.push(existing);
                existing = null;
            }

            if (isExit) {
                if (existing) exitActions.push({ actor: existing, ch });
                continue;
            }

            if (!existing && ch.pos === undefined) {
                // Ignore orphan audio-only/voiceFullStop updates for characters not on stage
                continue;
            }

            if (existing) {
                existingUpdates.push({ actor: existing, ch });
            } else {
                spawnJobs.push(
                    spawnActor(key, ch, assets, resourceBase, signal).then((actor) => {
                        if (!actor) return;
                        if (myGen !== generation || signal?.aborted) {
                            destroyActor(actor);
                            return;
                        }
                        actors.set(key, actor);
                        slotOccupants.set(actor.slotPos, key);
                        spawnedNew.push({ actor, ch });
                    })
                );
            }
        }

        if (spawnJobs.length > 0) {
            await Promise.all(spawnJobs);
            if (myGen !== generation || signal?.aborted) {
                destroyAllPendingEvictions();
                return { hasDeferredEntrances: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve() };
            }
        }

        const immediateAnims = [];
        const setupPromises = [];

        // Apply state updates to existing actors (expression, motion, slot/pos moves, params).
        // When deferEntrance (turnChangeOut) is active, native CommandPriority runs turnChangeOut (0x2e)
        // before chara param/effect updates (e.g. eyeClose 0x1a, motion, face), so defer them until after reveal.
        const deferredExistingUpdates = [];
        for (const { actor, ch } of existingUpdates) {
            actor.isNew = false;
            const prevPos = actor.pos;
            const prevPosX = actor.posX;
            const prevPosY = actor.posY;

            if (ch.pos !== undefined) {
                const newPos = Number(ch.pos);
                if (actor.slotPos != null && slotOccupants.get(actor.slotPos) === actor.key && actor.slotPos !== newPos) {
                    slotOccupants.delete(actor.slotPos);
                }
                actor.slotPos = newPos;
                actor.pos = newPos;
                slotOccupants.set(newPos, actor.key);
            }
            if (ch.posX !== undefined) actor.posX = Number(ch.posX || 0);
            if (ch.posY !== undefined) actor.posY = Number(ch.posY || 0);
            if (ch.scale !== undefined) actor.userScale = Number(ch.scale) || 1;
            if (ch.flippedX !== undefined) actor.flippedX = Number(ch.flippedX) === 1;
            if (ch.zOrder !== undefined && actor.display) {
                actor.display.zIndex = Number(ch.zOrder) || 0;
            }

            const prevLayout = computeActorLayout({ ...actor, pos: prevPos, posX: prevPosX, posY: prevPosY });
            const targetLayout = computeActorLayout(actor);
            const movedDist = Math.hypot(targetLayout.x - prevLayout.x, targetLayout.y - prevLayout.y);

            if (movedDist > 1 && !isBehindCurtain && actor.display?.visible) {
                const startOffX = prevLayout.x - targetLayout.x;
                const startOffY = prevLayout.y - targetLayout.y;
                actor.offsetX = startOffX;
                actor.offsetY = startOffY;
                applyActorTransform(actor);
                const fromAlpha = actor.currentAlpha ?? 1;
                immediateAnims.push((async () => {
                    await runTween(actor, CHARA_REPOS_FADE_OUT_MS, (k) => {
                        setActorAlpha(actor, fromAlpha * (1 - k));
                    }, EASING_FNS.easeout);
                    if (actor.destroyed) return;
                    actor.offsetX = 0;
                    actor.offsetY = 0;
                    applyActorTransform(actor);
                    await runTween(actor, CHARA_REPOS_FADE_IN_MS, (k) => {
                        setActorAlpha(actor, k);
                    });
                })());
            } else {
                applyActorTransform(actor);
            }

            if (deferEntrance) {
                deferredExistingUpdates.push({ actor, ch });
            } else {
                if (!actor.isSprite) {
                    applyLive2DParams(actor, ch);
                }
                applyTurnAnimationsAndEffects(actor, ch, { isBehindCurtain, animations: immediateAnims, setupPromises });
            }
        }

        // Apply state + warm-up to newly spawned actors while still hidden
        const initialMotionPromises = [];
        for (const { actor, ch } of spawnedNew) {
            if (ch.zOrder !== undefined && actor.display) {
                actor.display.zIndex = Number(ch.zOrder) || 0;
            }
            slotOccupants.set(actor.slotPos, actor.key);
            applyActorTransform(actor);
            if (!actor.isSprite) {
                const { motionPromise } = applyLive2DParams(actor, ch) || {};
                if (motionPromise) initialMotionPromises.push(motionPromise);
            }
            // Run non-slide effects immediately when behind curtain / non-deferred
            // (ef_adv_05 transformation is sequenced below on its `transform` frame event)
            if (!deferEntrance) {
                const eff = normalizeEffectName(ch.effect);
                if ((eff && eff !== 'ef_adv_05' && !eff.startsWith('slidein') && eff !== 'fadeout') || (ch.action && eff !== 'ef_adv_05')) {
                    applyTurnAnimationsAndEffects(actor, ch, { isBehindCurtain, animations: immediateAnims, setupPromises });
                }
            }
        }

        if (setupPromises.length > 0) {
            await Promise.allSettled(setupPromises);
            if (myGen !== generation || signal?.aborted) {
                destroyAllPendingEvictions();
                return { hasDeferredEntrances: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve() };
            }
        }

        if (initialMotionPromises.length > 0) {
            await Promise.all(initialMotionPromises);
            if (myGen !== generation || signal?.aborted) {
                destroyAllPendingEvictions();
                return { hasDeferredEntrances: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve() };
            }
        }

        for (const { actor } of spawnedNew) {
            if (!actor.destroyed && !actor.isSprite && actor.display && !actor.display.destroyed) {
                const nowMs = Number(actor.display.elapsedTime) || performance.now();
                actor.display.deltaTime = 0;
                try { actor.display.internalModel?.update?.(0, nowMs); } catch {}
                resetInitialLive2DMotionClock(actor.display);
                try { actor.display.updateTransform(); } catch {}
            }
        }

        // Apply exits for actors leaving this turn
        for (const { actor, ch } of exitActions) {
            if (!actor.isSprite && (ch.face !== undefined || ch.motion !== undefined)) {
                applyLive2DParams(actor, ch);
            }
            applyTurnAnimationsAndEffects(actor, ch, { isBehindCurtain, animations: immediateAnims });
        }

        try { container?.sortChildren?.(); } catch {}

        // Wait 1 rAF so every newly spawned model settles its initial motion/expression frame together
        if (spawnedNew.length > 0) {
            await new Promise((resolve) => requestAnimationFrame(resolve));
            if (myGen !== generation || signal?.aborted) {
                destroyAllPendingEvictions();
                return { hasDeferredEntrances: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve(), exitPromise: Promise.resolve() };
            }
        }

        // Start slot eviction fade-outs now that replacement models are spawned and settled
        for (const evicted of pendingEvictions) {
            immediateAnims.push(runEvictedFadeOutAndDestroy(evicted, CHARA_EVICT_FADE_MS, isBehindCurtain));
        }

        // Native StoryCharaUnit::onPos + StoryCharaSpriteBase::transformEffect (`ef_adv_05`):
        // Keep old chara visible & new chara hidden while `ef_adv_05` ramps up; swap on `transform`
        // frame event (fi: 30 / 60fps = 500ms) and unblock the turn queue right then.
        const runTransformEntrance = async (actor, ch, { behindCurtain, animations, execSignal }) => {
            const oldActor = transformEvictionsBySlot.get(actor.slotPos) || null;
            transformEvictionsBySlot.delete(actor.slotPos);
            if (behindCurtain) {
                if (oldActor && !oldActor.destroyed) destroyActor(oldActor);
                applyEntranceVisual(actor, ch, { isBehindCurtain: true, animations, skipFadeDelay: true });
                if (ch.action && typeof ch.action === 'object') {
                    animations.push(runActionStep(actor, ch.action));
                }
                return;
            }
            const fxPromise = onCharaEffect?.(actor.key, 'ef_adv_05', () => computeActorLayout(actor), {
                isBehindCurtain: false,
                waitForFrameEvent: 'transform'
            });
            if (fxPromise && typeof fxPromise.then === 'function') {
                await fxPromise;
            }
            if (myGen !== generation || execSignal?.aborted || signal?.aborted) {
                if (oldActor && !oldActor.destroyed) destroyActor(oldActor);
                return;
            }
            if (oldActor && !oldActor.destroyed) {
                animations.push(runEvictedFadeOutAndDestroy(oldActor, CHARA_FADE_OUT_MS, false));
            }
            if (!actor.destroyed) {
                applyEntranceVisual(actor, ch, { isBehindCurtain: false, animations, skipFadeDelay: true });
                if (ch.action && typeof ch.action === 'object') {
                    animations.push(runActionStep(actor, ch.action));
                }
            }
        };

        const exitPromise = immediateAnims.length ? Promise.allSettled(immediateAnims) : Promise.resolve();

        const hasDeferredUpdates = deferredExistingUpdates.length > 0;
        const runDeferredUpdates = async (execSignal) => {
            if (!hasDeferredUpdates || myGen !== generation || execSignal?.aborted || signal?.aborted) return;
            const updAnims = [];
            const updSetup = [];
            for (const { actor, ch } of deferredExistingUpdates) {
                if (actor.destroyed) continue;
                if (!actor.isSprite) {
                    applyLive2DParams(actor, ch);
                }
                applyTurnAnimationsAndEffects(actor, ch, { isBehindCurtain: false, animations: updAnims, setupPromises: updSetup });
            }
            if (updSetup.length > 0) await Promise.allSettled(updSetup);
            if (updAnims.length > 0) await Promise.allSettled(updAnims);
        };

        if (deferEntrance && spawnedNew.length > 0) {
            const runDeferredEntrances = async (execSignal) => {
                if (myGen !== generation || execSignal?.aborted || signal?.aborted) {
                    destroyAllPendingEvictions();
                    return;
                }
                const deferredAnims = [];
                const transformJobs = [];
                for (const { actor, ch } of spawnedNew) {
                    if (actor.destroyed) continue;
                    if (normalizeEffectName(ch.effect) === 'ef_adv_05') {
                        transformJobs.push(runTransformEntrance(actor, ch, {
                            behindCurtain: false,
                            animations: deferredAnims,
                            execSignal
                        }));
                        continue;
                    }
                    applyEntranceVisual(actor, ch, { isBehindCurtain: false, animations: deferredAnims, skipFadeDelay: true });
                    if (ch.action) {
                        deferredAnims.push(runActionStep(actor, ch.action));
                    }
                }
                if (transformJobs.length > 0) {
                    await Promise.all(transformJobs);
                }
                if (deferredAnims.length > 0) {
                    await Promise.allSettled(deferredAnims);
                }
            };
            return {
                hasDeferredEntrances: true,
                hasDeferredUpdates,
                hasImmediateEntrance: false,
                runDeferredEntrances,
                runDeferredUpdates,
                entrancePromise: exitPromise,
                exitPromise
            };
        }

        const spawnAnims = [];
        const transformJobs = [];
        for (const { actor, ch } of spawnedNew) {
            if (actor.destroyed) continue;
            if (normalizeEffectName(ch.effect) === 'ef_adv_05') {
                transformJobs.push(runTransformEntrance(actor, ch, {
                    behindCurtain: isBehindCurtain,
                    animations: spawnAnims,
                    execSignal: signal
                }));
                continue;
            }
            applyEntranceVisual(actor, ch, { isBehindCurtain, animations: spawnAnims });
        }
        if (transformJobs.length > 0) {
            await Promise.all(transformJobs);
            if (myGen !== generation || signal?.aborted) {
                destroyAllPendingEvictions();
                return { hasDeferredEntrances: false, hasImmediateEntrance: false, runDeferredEntrances: async () => {}, entrancePromise: Promise.resolve(), exitPromise };
            }
        }
        // Clean up any leftover deferred evictions if their replacement failed to spawn
        for (const evicted of transformEvictionsBySlot.values()) {
            if (!evicted.destroyed) {
                spawnAnims.push(runEvictedFadeOutAndDestroy(evicted, CHARA_EVICT_FADE_MS, isBehindCurtain));
            }
        }
        transformEvictionsBySlot.clear();

        const entrancePromise = spawnAnims.length
            ? Promise.allSettled(spawnAnims)
            : Promise.resolve();

        return {
            hasDeferredEntrances: false,
            hasDeferredUpdates,
            hasImmediateEntrance: !isBehindCurtain && spawnedNew.length > 0,
            runDeferredEntrances: async () => {},
            runDeferredUpdates,
            entrancePromise,
            exitPromise
        };
    }

    function onViewportChange() {
        for (const actor of actors.values()) {
            applyActorTransform(actor);
            if (!actor.isSprite && actor.alphaFilter && window.app?.screen && actor.display && !actor.display.destroyed) {
                actor.display.filterArea = window.app.screen;
            }
        }
    }

    function resolveActorKey(ch) {
        if (!ch || typeof ch !== 'object') return null;
        const key = getCharaKey(ch);
        if (actors.has(key)) return key;
        if (ch.id != null) {
            const idStr = String(ch.id);
            for (const actor of actors.values()) {
                if (actor.id === idStr) return actor.key;
            }
        }
        return null;
    }

    function onMessageStart() {
        // Native StoryCharaUnit::setMessageStart (0x00cced60): lipSynch: 0 and dollLipSynch: 1
        // are one-turn overrides consumed at message start (main defaults ON, doll defaults OFF).
        for (const actor of actors.values()) {
            if (!actor || actor.destroyed) continue;
            if (!actor.shouldCloseMouth) {
                actor.lipSynchEnabled = true;
            }
            if (actor.shouldCloseDollMouth) {
                actor.dollLipSynchEnabled = false;
            }
            actor.shouldCloseMouth = false;
            actor.shouldCloseDollMouth = true;
        }
    }

    function getLipSynchState(actorKeyOrChara) {
        const key = typeof actorKeyOrChara === 'string'
            ? actorKeyOrChara
            : resolveActorKey(actorKeyOrChara);
        const actor = key ? actors.get(key) : null;
        return {
            mainLipSynch: actor ? actor.lipSynchEnabled !== false : true,
            dollLipSynch: actor ? Boolean(actor.dollLipSynchEnabled) : false
        };
    }

    function startAudioLipSync(actorKeyOrChara, analyser, freqBuf, { dollLipSynch = false } = {}) {
        const key = typeof actorKeyOrChara === 'string'
            ? actorKeyOrChara
            : resolveActorKey(actorKeyOrChara);
        const actor = key ? actors.get(key) : null;
        if (!actor || actor.destroyed || actor.isSprite || actor.frozen || !actor.controller || !analyser || !freqBuf) {
            return { stop: () => {} };
        }

        // Cancel any running synthetic text lip-sync RAF
        actor.lipSyncToken = (actor.lipSyncToken || 0) + 1;
        if (actor.lipSyncRafId) {
            cancelAnimationFrame(actor.lipSyncRafId);
            actor.lipSyncRafId = 0;
        }
        const myToken = ++actor.lipSyncToken;
        actor.audioLipSyncActive = true;
        actor.audioLipSyncDoll = Boolean(dollLipSynch);

        const paramId = dollLipSynch ? 'ParamDollMouthOpenY' : 'ParamMouthOpenY';
        if (dollLipSynch) {
            actor.customParams?.delete('ParamDollMouthOpenY');
        }
        actor.controller.setMic?.(true, analyser, freqBuf, 1, paramId);

        return {
            stop: ({ instant = false } = {}) => {
                if (!actor.destroyed && actor.lipSyncToken === myToken) {
                    cancelActorLipSync(actor, { instant });
                }
            }
        };
    }

    function startTextLipSync(slotPos, { charaList, text, signal } = {}) {
        const key = slotOccupants.get(slotPos);
        const actor = key ? actors.get(key) : null;
        if (!actor || actor.destroyed || actor.isSprite || actor.frozen || !actor.controller || actor.audioLipSyncActive) {
            return { stop: () => {} };
        }

        // Per-turn lipSynch / dollLipSynch state is resolved in onMessageStart() (StoryCharaUnit::setMessageStart)
        actor.inlineLipSynchDisabled = false;
        const turnEntry = Array.isArray(charaList)
            ? charaList.find((c) => c && typeof c === 'object' && (getCharaKey(c) === actor.key || String(c.id) === actor.id))
            : null;
        const useDoll = turnEntry && turnEntry.dollLipSynch !== undefined
            ? Number(turnEntry.dollLipSynch) === 1
            : Boolean(actor.dollLipSynchEnabled);
        const useMain = turnEntry && turnEntry.lipSynch !== undefined
            ? Number(turnEntry.lipSynch) !== 0
            : actor.lipSynchEnabled !== false;
        if (!useMain && !useDoll) {
            return { stop: () => {} };
        }

        const cleanText = String(text || '').replace(/\[[^\]]*\]/g, '').replace(/@/g, '');
        if (!SPEAKABLE_CHAR_RE.test(cleanText)) {
            return { stop: () => {} };
        }

        // Cancel any lingering release ease without snapping a held-open mouth down first
        actor.lipSyncToken = (actor.lipSyncToken || 0) + 1;
        if (actor.lipSyncRafId) {
            cancelAnimationFrame(actor.lipSyncRafId);
            actor.lipSyncRafId = 0;
        }
        const myLipToken = ++actor.lipSyncToken;
        const myGen = generation;
        actor.textLipSyncDoll = useDoll;
        let stoppedLocal = false;
        let start = 0;

        const stop = () => {
            if (stoppedLocal) return;
            stoppedLocal = true;
            if (signal) signal.removeEventListener('abort', onAbort);
            if (actor.lipSyncToken === myLipToken) {
                cancelActorLipSync(actor, { instant: false });
            }
        };

        const onAbort = () => {
            if (stoppedLocal) return;
            stoppedLocal = true;
            if (actor.lipSyncToken === myLipToken) {
                cancelActorLipSync(actor, { instant: true });
            }
        };
        if (signal?.aborted) {
            actor.textLipSyncDoll = false;
            return { stop: () => {} };
        }
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        const step = (now) => {
            if (stoppedLocal || actor.destroyed || actor.lipSyncToken !== myLipToken || myGen !== generation) {
                actor.lipSyncRafId = 0;
                return;
            }
            if (!start) start = now;
            if (actor.inlineLipSynchDisabled) {
                const restMain = actor.mouthHeldOpen ? 1 : 0;
                const restDoll = actor.dollMouthHeldOpen ? 1 : 0;
                if (useMain) {
                    actor.lipSyncCurrent = restMain;
                    actor.controller?.setMouth?.(restMain, false);
                }
                if (useDoll) {
                    actor.customParams?.set('ParamDollMouthOpenY', restDoll);
                }
                actor.lipSyncRafId = requestAnimationFrame(step);
                return;
            }
            const elapsedMs = now - start;
            const attack = Math.min(1, elapsedMs / LIP_ATTACK_MS);
            const tSec = elapsedMs / 1000;
            const wave = 0.50 + 0.30 * Math.sin(tSec * 23.0) + 0.16 * Math.sin(tSec * 11.7 + 0.9);
            const val = Math.max(0.05, Math.min(0.95, wave)) * attack;
            if (useMain) {
                actor.lipSyncCurrent = val;
                actor.controller?.setMouth?.(val, false);
            }
            if (useDoll) {
                actor.customParams?.set('ParamDollMouthOpenY', val);
            }
            actor.lipSyncRafId = requestAnimationFrame(step);
        };
        actor.lipSyncRafId = requestAnimationFrame(step);

        return { stop };
    }

    function stopAllLipSync({ instant = false } = {}) {
        for (const actor of actors.values()) {
            cancelActorLipSync(actor, { instant });
        }
    }

    function clearAll() {
        generation++;
        for (const actor of [...actors.values()]) {
            destroyActor(actor);
        }
        for (const actor of [...dyingActors]) {
            destroyActor(actor);
        }
        actors.clear();
        slotOccupants.clear();
        dyingActors.clear();
    }

    function getController(keyOrId) {
        if (actors.has(keyOrId)) return actors.get(keyOrId).controller || null;
        for (const actor of actors.values()) {
            if (actor.id === String(keyOrId)) return actor.controller || null;
        }
        return null;
    }

    function getControllersById(charaId) {
        const target = String(charaId);
        const list = [];
        for (const actor of actors.values()) {
            if (actor.id === target && actor.controller) list.push(actor.controller);
        }
        return list;
    }

    function getActorLayout(keyOrId) {
        let actor = actors.get(keyOrId) || null;
        if (!actor && keyOrId != null) {
            const target = String(keyOrId);
            for (const a of actors.values()) {
                if (a.id === target) {
                    actor = a;
                    break;
                }
            }
        }
        return actor && !actor.destroyed ? computeActorLayout(actor) : null;
    }

    function applyInlineCharaDirective(rawVal, { onPlayVoice = null, matchByLive2dName = false } = {}) {
        const str = String(rawVal || '').trim();
        const parts = str.split(':').map((s) => s.trim()).filter(Boolean);
        if (parts.length < 2) return;
        const target = parts[0];

        let actor = null;
        if (matchByLive2dName) {
            for (const a of actors.values()) {
                if (!a.destroyed && a.live2dName && a.live2dName === target) {
                    actor = a;
                    break;
                }
            }
        }
        if (!actor) {
            for (const a of actors.values()) {
                if (!a.destroyed && a.id === target) {
                    actor = a;
                    break;
                }
            }
        }
        if (!actor) return;

        for (let idx = 1; idx < parts.length; idx++) {
            const cmd = parts[idx];
            const usIdx = cmd.indexOf('_');
            const kind = (usIdx > 0 ? cmd.slice(0, usIdx) : cmd).toLowerCase();
            const arg = usIdx > 0 ? cmd.slice(usIdx + 1).trim() : '';

            if (kind === 'effect') {
                const eff = normalizeEffectName(arg);
                if (!eff) continue;
                if (eff === 'shake' || eff === 'shakemodeloffset' || eff === 'fadeout' || eff.startsWith('slideout')) {
                    applyTurnAnimationsAndEffects(actor, { effect: eff }, { isBehindCurtain: false, animations: [] });
                } else {
                    onCharaEffect?.(actor.key, eff, () => computeActorLayout(actor));
                }
            } else if (kind === 'face') {
                if (!actor.isSprite) applyLive2DParams(actor, { face: arg });
            } else if (kind === 'motion') {
                if (!actor.isSprite && Number.isFinite(Number(arg))) {
                    applyLive2DParams(actor, { motion: Number(arg) });
                }
            } else if (kind === 'cheek') {
                if (!actor.isSprite) applyLive2DParams(actor, { cheek: Number(arg) });
            } else if (kind === 'eyeclose') {
                if (!actor.isSprite) applyLive2DParams(actor, { eyeClose: Number(arg) });
            } else if (kind === 'mouthopen') {
                if (!actor.isSprite) applyLive2DParams(actor, { mouthOpen: Number(arg) });
            } else if (kind === 'dollmouthopen') {
                if (!actor.isSprite) applyLive2DParams(actor, { dollMouthOpen: Number(arg) });
            } else if (kind === 'tear') {
                if (!actor.isSprite) applyLive2DParams(actor, { tear: Number(arg) });
            } else if (kind === 'soulgem') {
                if (!actor.isSprite) applyLive2DParams(actor, { soulGem: Number(arg) });
            } else if (kind === 'lipsynch') {
                const enable = Number(arg) !== 0;
                actor.shouldCloseMouth = !enable;
                actor.lipSynchEnabled = enable;
                actor.inlineLipSynchDisabled = !enable;
                if (!enable && actor.audioLipSyncActive) {
                    cancelActorLipSync(actor);
                }
            } else if (kind === 'dolllipsynch') {
                const enable = Number(arg) !== 0;
                actor.shouldCloseDollMouth = !enable;
                actor.dollLipSynchEnabled = enable;
                if (!enable && actor.audioLipSyncActive && actor.audioLipSyncDoll) {
                    cancelActorLipSync(actor);
                }
            } else if (kind === 'pos') {
                const newPos = Number(arg);
                if (Number.isFinite(newPos)) {
                    if (actor.slotPos != null && slotOccupants.get(actor.slotPos) === actor.key) {
                        slotOccupants.delete(actor.slotPos);
                    }
                    actor.slotPos = newPos;
                    actor.pos = newPos;
                    slotOccupants.set(newPos, actor.key);
                    applyActorTransform(actor);
                }
            } else if (kind === 'voicefull' && arg) {
                onPlayVoice?.(actor.key, arg);
            }
        }
    }

    return {
        applyTurnChara,
        clearAll,
        onViewportChange,
        resolveActorKey,
        onMessageStart,
        getLipSynchState,
        startAudioLipSync,
        startTextLipSync,
        stopAllLipSync,
        getActorLayout,
        applyInlineCharaDirective,
        getController,
        getControllersById
    };
}
