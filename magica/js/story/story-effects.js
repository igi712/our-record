// magica/js/story/story-effects.js — Story ADV Armatures, Turn/BG/Flash Effects, Chara VFX & Chapter Cards (Step 5).

import { CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { magicaUrl } from '../paths.js';
import { collectCocosBaseTextures, disposeCocosAssets } from '../engine/bg.js';
import {
    EN_DOWNLOAD_RESOURCE_BASE,
    TURN_ARMATURE_EFFECTS,
    loadStoryArmatureAssets,
    normalizeResourceRelPath
} from './story-loader.js';
import { WORLD_W, WORLD_H, normalizeZOrderKey, loadStoryImage } from './story-utils.js';

const THINK_FRAME_URL = magicaUrl('resource/image_native/story/bg_adv_think.png');
const BLACK_FRAME_URL = magicaUrl('resource/image_native/story/blackFrame.png');
const SEPIA_FRAME_URL = magicaUrl('resource/image_native/story/sepiaFrame.png');

const CHARA_FRONT_ONESHOT_EFFECTS = new Set([
    'ef_adv_05',
    'ef_adv_09',
    '7000_attack01',
    '7001_attack02',
    '7002_damage01',
    '7003_damage02'
]);

// Native StoryCharaSpriteBase::emotionEffect and witchSencingEffect (ef_adv_01)
// attach with localZOrder = -1 so they render behind the character mesh.
const CHARA_BACK_ONESHOT_EFFECTS = new Set([
    'ef_adv_01',
    'emotion_angry_0',
    'emotion_angry_1',
    'emotion_joy_0',
    'emotion_sad_0',
    'emotion_surprise_0'
]);

const CHARA_BACK_LOOP_EFFECTS = new Set([
    'ef_adv_07',
    'ef_adv_08',
    '7005_kimochiaura02'
]);

const CHARA_FRONT_LOOP_EFFECTS = new Set([
    'shizuku_darkaura',
    '7004_kimochiaura01'
]);

// Native StoryCharaUnit::setEffect / StoryCharaSpriteBase::witchSencingEffect / cleanEffect offsets
// (Cocos +Y up -> negated for PIXI +Y down):
// - ef_adv_01: Cocos (-100, +150) -> PIXI (-100, -150)
// - ef_adv_07: Cocos (0, -50) -> PIXI (0, +50)
// - ef_adv_08: Cocos (0, -80) -> PIXI (0, +80)
// - ef_adv_09: Cocos (0, -90) -> PIXI (0, +90)
const CHARA_EFFECT_X_OFFSET = Object.freeze({
    ef_adv_01: -100
});
const CHARA_EFFECT_Y_OFFSET = Object.freeze({
    ef_adv_01: -150,
    ef_adv_07: 50,
    ef_adv_08: 80,
    ef_adv_09: 90
});

function applyMovementScale(armature) {
    const sc = Number(armature?.currentMovement?.sc);
    if (Number.isFinite(sc) && sc > 0) {
        armature.animationScale = sc;
    }
    if (Array.isArray(armature?.nestedArmatures)) {
        for (const sub of armature.nestedArmatures) {
            applyMovementScale(sub);
        }
    }
}

function getMovShouldLoop(armAssets, movName) {
    const movs = armAssets?.json?.animation_data?.[0]?.mov_data;
    if (!Array.isArray(movs) || movs.length === 0) return true;
    const m = typeof movName === 'number'
        ? movs[movName]
        : movs.find((entry) => entry && entry.name === movName);
    if (!m) return true;
    return m.lp !== false;
}

function resolveZOrderValue(rawZ, defaultVal = 45) {
    const key = normalizeZOrderKey(rawZ);
    if (key === 'bgfront') return { isBack: true, zIndex: 10 };
    if (key === 'charaback') return { isBack: true, zIndex: 20 };
    if (key === 'charafront') return { isBack: false, zIndex: 10 };
    if (key === 'messageback') return { isBack: false, zIndex: 25 };
    if (key === 'messagefront') return { isBack: false, zIndex: 40 };
    if (key === 'top') return { isBack: false, zIndex: 60 };
    return { isBack: false, zIndex: defaultVal };
}

function estimateMovementsDurationMs(armAssets, seq) {
    const movs = armAssets?.json?.animation_data?.[0]?.mov_data;
    if (!Array.isArray(movs) || movs.length === 0) return 0;
    let totalMs = 0;
    for (const movName of seq) {
        const m = typeof movName === 'number'
            ? movs[movName]
            : movs.find((entry) => entry && entry.name === movName);
        if (!m) continue;
        const dr = Number(m.dr || 0);
        const sc = Number(m.sc) > 0 ? Number(m.sc) : 1;
        if (dr > 0) totalMs += (dr / (60 * sc)) * 1000;
    }
    return Math.round(totalMs);
}

function normalizeTurnEffectName(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (!lower || lower === 'stop') return 'stop';
    if (lower === 'thinkin' || lower === 'thinking') return 'thinking';
    if (lower === 'blackeffect' || lower === 'blackframe') return 'blackframe';
    if (lower === 'sepiaframe') return 'sepiaframe';
    if (lower === 'promist') return 'promist';
    if (lower === 'blackpromist') return 'blackpromist';
    if (lower === 'bloom') return 'bloom';
    if (lower === 'shakesmall') return 'shakesmall';
    return lower;
}

function normalizeBgEffectName(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (!lower || lower === 'stop') return 'stop';
    if (lower === 'smallshake' || lower === 'shakesmal' || lower === 'shakesmall') return 'shakesmall';
    if (lower === 'shakelarg' || lower === 'shakelarge') return 'shakelarge';
    if (lower === 'thinking' || lower === 'thinkin') return 'thinking';
    return lower;
}

function normalizeFlashEffectName(raw) {
    const lower = String(raw || '').trim().toLowerCase();
    if (!lower || lower === 'stop') return 'stop';
    if (lower === 'flashwhite' || lower === 'flashwhite1') return 'flashwhite1';
    if (lower === 'flashwhite2') return 'flashwhite2';
    if (lower === 'flashwhiteslow' || lower === 'flashwhiteslow1') return 'flashwhiteslow1';
    if (lower === 'flashwhiteslow2') return 'flashwhiteslow2';
    if (lower === 'flashblack' || lower === 'flashblack1') return 'flashblack1';
    if (lower === 'flashblack2') return 'flashblack2';
    if (lower === 'flashblackslow' || lower === 'flashblackslow1') return 'flashblackslow1';
    if (lower === 'flashblackslow2') return 'flashblackslow2';
    if (lower === 'flashred' || lower === 'flashred1') return 'flashred1';
    if (lower === 'flashred2' || lower === 'flashared2') return 'flashred2';
    if (lower === 'flashredslow' || lower === 'flashredslow1') return 'flashredslow1';
    if (lower === 'flashredslow2') return 'flashredslow2';
    if (lower === 'explosion') return 'explosion';
    return lower;
}

function normalizeCharaEffectName(raw) {
    const lower = String(raw || '').trim().toLowerCase().replace(/^effect_/, '');
    if (!lower || lower === 'stop') return 'stop';
    return lower;
}

/**
 * Manage Story Viewer Cocos armatures, turn/BG/flash effects, chara VFX, and chapter cards.
 */
export function createStoryEffectsManager({
    storyPixiRoot,
    bgContainer = null,
    pixiBackContainer,
    pixiFrontContainer,
    turnEffectEl,
    flashEffectEl,
    resourceBase,
    onFrameEventAudio = null
}) {
    if (pixiBackContainer) pixiBackContainer.sortableChildren = true;
    if (pixiFrontContainer) pixiFrontContainer.sortableChildren = true;

    const armatureAssetCache = new Map(); // url -> Promise<{ json, textures, particles }>
    const resolvedAssets = new Map(); // url -> { json, textures, particles }
    const activeEntries = new Set(); // { arm, onUpdate?, destroyed }
    const persistentArmatures = new Map(); // armatureId -> entry
    const charaLoopVfx = new Map(); // actorKey -> Set<entry>

    let turnEffectEntry = null;
    const dyingTurnEffectEntries = new Set();
    const activeDimmers = new Set();
    let thinkingSprite = null;
    let thinkingFadeRaf = 0;
    let turnEffectFilter = null;
    let activeChapter = null; // { entry, customTextures: [], phase, onCompleteStay? }
    let tickerFn = null;
    let shakeRafId = 0;
    let activeFlashAnim = null;
    let partAssets = null;
    let generation = 0;

    function setPartAssets(assets) {
        partAssets = assets || null;
    }

    function ensureTicker() {
        if (tickerFn || !window.app?.ticker) return;
        tickerFn = (delta) => {
            const dt = delta / 60;
            for (const entry of [...activeEntries]) {
                if (entry.destroyed || !entry.arm || entry.arm.destroyed) {
                    activeEntries.delete(entry);
                    continue;
                }
                try { entry.onTick?.(); } catch {}
                try { entry.arm.update(dt); } catch {}
            }
        };
        window.app.ticker.add(tickerFn);
    }

    function stopTicker() {
        if (tickerFn && window.app?.ticker) {
            window.app.ticker.remove(tickerFn);
            tickerFn = null;
        }
    }

    async function getOrLoadArmature(url, preloaded = null, signal = null, opts = undefined) {
        if (preloaded) return preloaded;
        if (partAssets?.armatures && resourceBase && url.startsWith(`${resourceBase}/`)) {
            const rel = normalizeResourceRelPath(url.slice(resourceBase.length + 1));
            if (partAssets.armatures.has(rel)) {
                return partAssets.armatures.get(rel);
            }
        }
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!armatureAssetCache.has(url)) {
            const p = loadStoryArmatureAssets(url, signal, opts)
                .then((data) => {
                    resolvedAssets.set(url, data);
                    return data;
                })
                .catch((err) => {
                    armatureAssetCache.delete(url);
                    throw err;
                });
            armatureAssetCache.set(url, p);
        }
        return armatureAssetCache.get(url);
    }

    function attachArmatureFrameEvents(arm) {
        if (!arm || arm.destroyed) return;
        arm.onFrameEvent = (evtName) => {
            const raw = String(evtName || '').trim();
            if (!raw || !onFrameEventAudio) return;
            let m = raw.match(/^se_(.+)$/i);
            if (m) {
                onFrameEventAudio('se', m[1]);
                return;
            }
            m = raw.match(/^bgm_(.+)$/i);
            if (m) {
                onFrameEventAudio('bgm', m[1]);
                return;
            }
            m = raw.match(/^surround_(.+)$/i);
            if (m) {
                onFrameEventAudio('surround', m[1]);
            }
        };
        if (Array.isArray(arm.nestedArmatures)) {
            for (const sub of arm.nestedArmatures) {
                attachArmatureFrameEvents(sub);
            }
        }
    }

    function syncArmatureDisplayVersion(entry) {
        const arm = entry?.arm;
        if (!arm || arm.destroyed) return;
        if (entry.displayVersion === 2 || entry.displayVersion === 0) {
            const viewH = window.VIEWPORT?.viewH || 576;
            arm.scale.set(viewH / 576);
        } else if (entry.displayVersion === 1) {
            arm.scale.set(1);
        }
    }

    function destroyArmatureEntry(entry) {
        if (!entry || entry.destroyed) return;
        entry.destroyed = true;
        activeEntries.delete(entry);
        const arm = entry.arm;
        entry.arm = null;
        if (entry.extraTextures) {
            for (const tex of entry.extraTextures) {
                try { tex.destroy(true); } catch {}
            }
            entry.extraTextures.length = 0;
        }
        if (arm && !arm.destroyed) {
            try { arm.onMovementEvent = null; } catch {}
            try { arm.onFrameEvent = null; } catch {}
            try { arm.stop(); } catch {}
            try { if (arm.parent) arm.parent.removeChild(arm); } catch {}
            try { arm.destroy({ children: true }); } catch {}
        }
    }

    function mountArmature(armAssets, { isBack = false, zIndex = 10, x = WORLD_W / 2, y = WORLD_H / 2 } = {}) {
        const container = isBack ? pixiBackContainer : pixiFrontContainer;
        if (!container || container.destroyed) return null;
        // Match cocostudio::Armature flat bone rendering so child bones with lower zOrder
        // than their parent (e.g. adv_eve_1150 cut3_chara02 z=35 under cut3_chara01 z=36)
        // sort behind their parent's display.
        const arm = new CocosStudioArmature(armAssets.json, armAssets.textures, armAssets.particles, { flatBones: true });
        arm.x = x;
        arm.y = y;
        arm.zIndex = zIndex;
        container.addChild(arm);
        try { container.sortChildren?.(); } catch {}

        const entry = { arm, destroyed: false, extraTextures: [] };
        activeEntries.add(entry);
        ensureTicker();
        return entry;
    }

    function playAnimationList(entry, armAssets, animList, { onSequenceComplete = null } = {}) {
        const arm = entry?.arm;
        if (!arm || arm.destroyed) return;
        const seq = Array.isArray(animList)
            ? animList.filter(Boolean)
            : (animList ? [String(animList)] : ['action']);
        if (seq.length === 0) {
            const firstMov = armAssets?.json?.animation_data?.[0]?.mov_data?.[0]?.name;
            if (firstMov) seq.push(firstMov);
            else return;
        }

        let idx = 0;
        const playIdx = (i) => {
            if (entry.destroyed || arm.destroyed || i >= seq.length) return;
            const movName = seq[i];
            const isLast = i === seq.length - 1;
            const shouldLoop = isLast ? getMovShouldLoop(armAssets, movName) : false;
            arm.play(movName, shouldLoop);
            applyMovementScale(arm);
            arm.update(0);

            arm.onMovementEvent = (evt) => {
                if (entry.destroyed || arm.destroyed) return;
                if (evt === 'complete') {
                    if (!isLast) {
                        idx = i + 1;
                        playIdx(idx);
                    } else {
                        onSequenceComplete?.();
                    }
                }
            };
        };
        playIdx(0);
    }

    // --- 1. armatureList & deleteArmatureList ---

    async function applyArmatureList(armList, preloadedAssets, { signal = null } = {}) {
        const list = Array.isArray(armList) ? armList : [];
        if (list.length === 0) return { waitPromise: null };
        const myGen = generation;
        const blockingPromises = [];

        for (const spec of list) {
            if (!spec || typeof spec !== 'object' || !spec.filePath) continue;
            const idKey = spec.armatureId != null ? String(spec.armatureId) : String(spec.filePath);
            if (persistentArmatures.has(idKey)) {
                destroyArmatureEntry(persistentArmatures.get(idKey));
                persistentArmatures.delete(idKey);
            }

            const preloaded = preloadedAssets?.armatures?.get(spec.filePath) || null;
            const rel = normalizeResourceRelPath(spec.filePath);
            const enUrl = `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`;
            const fallbackUrl = `${resourceBase}/${rel}`;
            let armAssets;
            try {
                armAssets = await getOrLoadArmature(enUrl, preloaded, signal, {
                    fetchExpansion: true,
                    fallbackExportJsonUrl: enUrl !== fallbackUrl ? fallbackUrl : null
                });
            } catch (err) {
                if (err?.name === 'AbortError') return { waitPromise: null };
                console.warn(`[story-effects] Failed to load armature "${spec.filePath}":`, err?.message || err);
                continue;
            }
            if (myGen !== generation || signal?.aborted) return { waitPromise: null };

            const placement = resolveZOrderValue(spec.zOrder, 45);
            const entry = mountArmature(armAssets, {
                isBack: placement.isBack,
                zIndex: placement.zIndex
            });
            if (!entry) continue;

            entry.displayVersion = Number.isFinite(Number(armAssets?.displayVersion))
                ? Number(armAssets.displayVersion)
                : null;
            syncArmatureDisplayVersion(entry);
            attachArmatureFrameEvents(entry.arm);
            persistentArmatures.set(idKey, entry);

            const animList = spec.animation ?? ['action'];
            const seq = Array.isArray(animList)
                ? animList.filter(Boolean)
                : (animList ? [String(animList)] : ['action']);
            const lastMov = seq[seq.length - 1];
            const isNonLooping = lastMov !== undefined && !getMovShouldLoop(armAssets, lastMov);

            if (isNonLooping) {
                const estMs = estimateMovementsDurationMs(armAssets, seq);
                const timeoutMs = Math.max(5000, estMs + 3000);
                blockingPromises.push(new Promise((resolve) => {
                    let done = false;
                    const finish = () => {
                        if (done) return;
                        done = true;
                        clearTimeout(safetyTimer);
                        if (signal) signal.removeEventListener('abort', finish);
                        if (persistentArmatures.get(idKey) === entry) {
                            persistentArmatures.delete(idKey);
                        }
                        destroyArmatureEntry(entry);
                        resolve();
                    };
                    if (signal?.aborted) {
                        finish();
                        return;
                    }
                    if (signal) signal.addEventListener('abort', finish, { once: true });
                    const safetyTimer = setTimeout(finish, timeoutMs);
                    playAnimationList(entry, armAssets, animList, {
                        onSequenceComplete: finish
                    });
                }));
            } else {
                playAnimationList(entry, armAssets, animList);
            }
        }

        return {
            waitPromise: blockingPromises.length > 0
                ? Promise.all(blockingPromises).then(() => {})
                : null
        };
    }

    function deleteArmatureList(ids) {
        const list = Array.isArray(ids) ? ids : [ids];
        for (const id of list) {
            if (id == null) continue;
            const key = String(id);
            const entry = persistentArmatures.get(key);
            if (entry) {
                persistentArmatures.delete(key);
                destroyArmatureEntry(entry);
            }
        }
    }

    // --- 2. turnEffect ---

    function stopThinkingFade() {
        if (thinkingFadeRaf) {
            cancelAnimationFrame(thinkingFadeRaf);
            thinkingFadeRaf = 0;
        }
    }

    function destroyThinkingSprite() {
        stopThinkingFade();
        const sp = thinkingSprite;
        thinkingSprite = null;
        if (sp && !sp.destroyed) {
            try { if (sp.parent) sp.parent.removeChild(sp); } catch {}
            try { sp.destroy({ texture: true, baseTexture: true }); } catch {}
        }
    }

    function clearThinkingEffect(instant = false) {
        if (!thinkingSprite || thinkingSprite.destroyed) {
            destroyThinkingSprite();
            return;
        }
        if (instant) {
            destroyThinkingSprite();
            return;
        }
        stopThinkingFade();
        const sp = thinkingSprite;
        const startAlpha = sp.alpha;
        const durMs = 200;
        let start = 0;
        const step = (now) => {
            if (thinkingSprite !== sp || sp.destroyed) {
                thinkingFadeRaf = 0;
                return;
            }
            if (!start) start = now;
            const t = Math.min(1, (now - start) / durMs);
            sp.alpha = startAlpha * (1 - t);
            if (t >= 1) {
                thinkingFadeRaf = 0;
                destroyThinkingSprite();
                return;
            }
            thinkingFadeRaf = requestAnimationFrame(step);
        };
        thinkingFadeRaf = requestAnimationFrame(step);
    }

    function syncThinkingSpriteSize() {
        if (turnEffectFilter && storyPixiRoot && !storyPixiRoot.destroyed && window.app?.screen) {
            storyPixiRoot.filterArea = window.app.screen;
            const filterRes = window.app?.renderer?.resolution ?? 1;
            turnEffectFilter.resolution = filterRes;
            if (turnEffectFilter.blurXFilter) turnEffectFilter.blurXFilter.resolution = filterRes;
            if (turnEffectFilter.blurYFilter) turnEffectFilter.blurYFilter.resolution = filterRes;
        }
        if (!thinkingSprite || thinkingSprite.destroyed) return;
        const viewH = window.VIEWPORT?.viewH || 576;
        thinkingSprite.position.set(WORLD_W / 2, WORLD_H / 2);
        thinkingSprite.width = WORLD_W * 1.1;
        thinkingSprite.height = viewH * 1.1;
    }

    async function showThinkingEffect({ instant = false, signal = null } = {}) {
        if (!pixiBackContainer || pixiBackContainer.destroyed) return;
        const myGen = generation;
        let img = partAssets?.uiImages?.get('thinking') || null;
        if (!img) {
            try {
                img = await loadStoryImage(THINK_FRAME_URL, signal);
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn('[story-effects] Failed to load bg_adv_think.png:', err?.message || err);
                }
                return;
            }
        }
        if (myGen !== generation || signal?.aborted || !pixiBackContainer || pixiBackContainer.destroyed) return;

        destroyThinkingSprite();
        const tex = PIXI.Texture.from(img);
        if (tex.baseTexture) {
            tex.baseTexture.scaleMode = PIXI.SCALE_MODES.LINEAR;
        }
        const sp = new PIXI.Sprite(tex);
        sp.anchor.set(0.5);
        sp.zIndex = 0;
        sp.alpha = instant ? 1 : 0;
        thinkingSprite = sp;
        syncThinkingSpriteSize();
        pixiBackContainer.addChild(sp);
        try { pixiBackContainer.sortChildren?.(); } catch {}

        if (!instant) {
            const durMs = 100;
            let start = 0;
            const step = (now) => {
                if (thinkingSprite !== sp || sp.destroyed || myGen !== generation) {
                    thinkingFadeRaf = 0;
                    return;
                }
                if (!start) start = now;
                const t = Math.min(1, (now - start) / durMs);
                sp.alpha = t;
                if (t >= 1) {
                    thinkingFadeRaf = 0;
                    return;
                }
                thinkingFadeRaf = requestAnimationFrame(step);
            };
            thinkingFadeRaf = requestAnimationFrame(step);
        }
    }

    function clearTurnEffectFilter() {
        if (!turnEffectFilter) return;
        const f = turnEffectFilter;
        turnEffectFilter = null;
        if (storyPixiRoot && !storyPixiRoot.destroyed) {
            if (Array.isArray(storyPixiRoot.filters)) {
                const next = storyPixiRoot.filters.filter((item) => item !== f);
                storyPixiRoot.filters = next.length > 0 ? next : null;
            }
            if (!storyPixiRoot.filters) {
                storyPixiRoot.filterArea = null;
            }
        }
    }

    function applyTurnEffectFilter(mode) {
        if (!storyPixiRoot || storyPixiRoot.destroyed || !window.PIXI?.filters) return;
        clearTurnEffectFilter();
        let filter = null;
        const filterRes = window.app?.renderer?.resolution ?? 1;
        // Exact GLSL shaders from AdaptShader::setShader in libmadomagi_native.so:
        if (mode === 'sepia' && PIXI.filters.ColorMatrixFilter) {
            // sepia_fsh: color.rgb * vec3(1.07, 0.84, 0.53)
            filter = new PIXI.filters.ColorMatrixFilter();
            filter.matrix = [
                1.07, 0, 0, 0, 0,
                0, 0.84, 0, 0, 0,
                0, 0, 0.53, 0, 0,
                0, 0, 0, 1, 0
            ];
        } else if (mode === 'promist' && PIXI.filters.ColorMatrixFilter) {
            // ShaderType 4: clamp(color.rgb + vec3(0.2, 0.2, 0.2), 0.0, 1.0)
            filter = new PIXI.filters.ColorMatrixFilter();
            filter.matrix = [
                1, 0, 0, 0, 0.2,
                0, 1, 0, 0, 0.2,
                0, 0, 1, 0, 0.2,
                0, 0, 0, 1, 0
            ];
        } else if (mode === 'blackpromist' && PIXI.filters.ColorMatrixFilter) {
            // ShaderType 3 (contrast_fsh): contrast = remap(0.3, 0, 1, 0.2, 4.0) = 1.34
            // clamp((color.rgb - 0.7) * 1.34 + 0.5, 0.0, 1.0) = 1.34 * color.rgb - 0.438
            filter = new PIXI.filters.ColorMatrixFilter();
            filter.matrix = [
                1.34, 0, 0, 0, -0.438,
                0, 1.34, 0, 0, -0.438,
                0, 0, 1.34, 0, -0.438,
                0, 0, 0, 1, 0
            ];
        } else if (mode === 'bloom' && PIXI.filters.BlurFilter) {
            // ShaderType 2 (bloom_fsh): 5x5 Gaussian blur (radius 2px)
            filter = new PIXI.filters.BlurFilter(2, 4, filterRes);
        }
        if (!filter) return;
        filter.resolution = filterRes;
        turnEffectFilter = filter;
        if (window.app?.screen) {
            storyPixiRoot.filterArea = window.app.screen;
        }
        const prev = Array.isArray(storyPixiRoot.filters) ? storyPixiRoot.filters : [];
        storyPixiRoot.filters = [...prev, filter];
    }

    let domTurnEffectClearTimer = 0;

    function clearDomTurnEffect(instant = false) {
        if (!turnEffectEl) return;
        if (domTurnEffectClearTimer) {
            clearTimeout(domTurnEffectClearTimer);
            domTurnEffectClearTimer = 0;
        }
        if (instant) {
            turnEffectEl.style.transitionDuration = '0ms';
            turnEffectEl.className = 'storyTurnEffectLayer';
            turnEffectEl.style.backgroundImage = '';
            void turnEffectEl.offsetWidth;
            return;
        }
        // Native StoryEffectUnit::setEffectStop uses FadeOut(0.2s) for frame/sepia overlays.
        turnEffectEl.style.transitionDuration = '200ms';
        turnEffectEl.classList.remove('active');
        domTurnEffectClearTimer = setTimeout(() => {
            domTurnEffectClearTimer = 0;
            if (!turnEffectEl || turnEffectEl.classList.contains('active')) return;
            turnEffectEl.className = 'storyTurnEffectLayer';
            turnEffectEl.style.backgroundImage = '';
        }, 210);
    }

    function fadeArmatureAlpha(entry, fromAlpha, toAlpha, durMs, onDone = null) {
        if (!entry || entry.destroyed || !entry.arm || entry.arm.destroyed) {
            onDone?.();
            return;
        }
        if (entry.fadeRafId) {
            cancelAnimationFrame(entry.fadeRafId);
            entry.fadeRafId = 0;
        }
        entry.arm.alpha = fromAlpha;
        if (durMs <= 0) {
            entry.arm.alpha = toAlpha;
            onDone?.();
            return;
        }
        const myGen = generation;
        let start = 0;
        const step = (now) => {
            if (entry.destroyed || !entry.arm || entry.arm.destroyed || myGen !== generation) {
                entry.fadeRafId = 0;
                return;
            }
            if (!start) start = now;
            const t = Math.min(1, (now - start) / durMs);
            entry.arm.alpha = fromAlpha + (toAlpha - fromAlpha) * t;
            if (t >= 1) {
                entry.fadeRafId = 0;
                onDone?.();
                return;
            }
            entry.fadeRafId = requestAnimationFrame(step);
        };
        entry.fadeRafId = requestAnimationFrame(step);
    }

    function clearTurnEffectArmature(instant = false) {
        if (!turnEffectEntry) return;
        const entry = turnEffectEntry;
        turnEffectEntry = null;
        if (instant || !entry.arm || entry.arm.destroyed) {
            if (entry.fadeRafId) {
                cancelAnimationFrame(entry.fadeRafId);
                entry.fadeRafId = 0;
            }
            destroyArmatureEntry(entry);
            return;
        }
        // Native StoryEffectUnit::stopAnimation: FadeOut(0.2f) then removeChild
        dyingTurnEffectEntries.add(entry);
        fadeArmatureAlpha(entry, entry.arm.alpha, 0, 200, () => {
            dyingTurnEffectEntries.delete(entry);
            destroyArmatureEntry(entry);
        });
    }

    function playWitchSensingDimmer() {
        // Native StoryCharaSpriteBase::witchSencingEffect (0x00ca8be4):
        // Black LayerColor at LayoutOrder = 3 (behind characters at 4, above BG/turnEffect at 0..2):
        // FadeTo(0.1s, 0xaa) -> DelayTime(0.3s) -> FadeTo(0.3s, 0) -> remove
        if (!pixiBackContainer || pixiBackContainer.destroyed) return;
        const g = new PIXI.Graphics();
        g.beginFill(0x000000);
        g.drawRect(-32, -32, WORLD_W + 64, WORLD_H + 64);
        g.endFill();
        g.alpha = 0;
        g.zIndex = 20;
        pixiBackContainer.addChild(g);
        try { pixiBackContainer.sortChildren?.(); } catch {}

        const rec = { gfx: g, rafId: 0, destroyed: false };
        activeDimmers.add(rec);
        const myGen = generation;
        const peakAlpha = 0xaa / 255;
        let start = 0;

        const destroyDimmer = () => {
            if (rec.destroyed) return;
            rec.destroyed = true;
            if (rec.rafId) {
                cancelAnimationFrame(rec.rafId);
                rec.rafId = 0;
            }
            activeDimmers.delete(rec);
            if (rec.gfx && !rec.gfx.destroyed) {
                try { if (rec.gfx.parent) rec.gfx.parent.removeChild(rec.gfx); } catch {}
                try { rec.gfx.destroy(); } catch {}
            }
        };
        rec.destroy = destroyDimmer;

        const step = (now) => {
            if (rec.destroyed || myGen !== generation || !rec.gfx || rec.gfx.destroyed) {
                destroyDimmer();
                return;
            }
            if (!start) start = now;
            const elapsed = now - start;
            if (elapsed < 100) {
                rec.gfx.alpha = peakAlpha * (elapsed / 100);
            } else if (elapsed < 400) {
                rec.gfx.alpha = peakAlpha;
            } else if (elapsed < 700) {
                rec.gfx.alpha = peakAlpha * (1 - (elapsed - 400) / 300);
            } else {
                destroyDimmer();
                return;
            }
            rec.rafId = requestAnimationFrame(step);
        };
        rec.rafId = requestAnimationFrame(step);
    }

    async function setTurnEffect(rawName, { instant = false, signal = null } = {}) {
        const norm = normalizeTurnEffectName(rawName);
        if (norm === 'shakesmall') {
            playBgEffect('shakeSmall');
            return;
        }

        if (norm === 'stop') {
            clearTurnEffectArmature(instant);
            clearDomTurnEffect(instant);
            clearThinkingEffect(instant);
            clearTurnEffectFilter();
            return;
        }

        if (norm === 'thinking') {
            clearDomTurnEffect(true);
            await showThinkingEffect({ instant, signal });
            return;
        }

        if (TURN_ARMATURE_EFFECTS.has(norm)) {
            clearTurnEffectArmature(true);
            const myGen = generation;
            const url = `${resourceBase}/image_native/effect/story/${norm}.ExportJson`;
            try {
                const armAssets = await getOrLoadArmature(url, null, signal);
                if (myGen !== generation || signal?.aborted) return;
                // Native StoryEffectUnit::setAnimation uses LayoutOrder = 2 (behind characters at LayoutOrder = 4)
                // and fades in over 0.3s (setOpacity(0) -> FadeIn(0.3f)).
                const entry = mountArmature(armAssets, { isBack: true, zIndex: 15 });
                if (entry) {
                    turnEffectEntry = entry;
                    playAnimationList(entry, armAssets, ['action']);
                    if (!instant) {
                        fadeArmatureAlpha(entry, 0, 1, 300);
                    }
                }
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn(`[story-effects] Failed to load turnEffect "${norm}":`, err?.message || err);
                }
            }
            return;
        }

        if (norm === 'blackframe') {
            if (!turnEffectEl) return;
            clearThinkingEffect(true);
            clearDomTurnEffect(true);
            turnEffectEl.style.backgroundImage = `url("${partAssets?.uiImages?.get('blackframe')?.src || BLACK_FRAME_URL}")`;
            // Native StoryEffectUnit::setFrame uses FadeIn(0.1s).
            turnEffectEl.style.transitionDuration = instant ? '0ms' : '100ms';
            if (instant) void turnEffectEl.offsetWidth;
            turnEffectEl.classList.add('active', 'effect-frame');
        } else if (norm === 'sepiaframe') {
            if (!turnEffectEl) return;
            clearThinkingEffect(true);
            clearDomTurnEffect(true);
            applyTurnEffectFilter('sepia');
            turnEffectEl.style.backgroundImage = `url("${partAssets?.uiImages?.get('sepiaframe')?.src || SEPIA_FRAME_URL}")`;
            // Native StoryEffectUnit::setSepia uses FadeIn(0.1s).
            turnEffectEl.style.transitionDuration = instant ? '0ms' : '100ms';
            if (instant) void turnEffectEl.offsetWidth;
            turnEffectEl.classList.add('active', 'effect-frame', 'effect-sepia');
        } else if (norm === 'promist') {
            applyTurnEffectFilter('promist');
        } else if (norm === 'blackpromist') {
            applyTurnEffectFilter('blackpromist');
        } else if (norm === 'bloom') {
            applyTurnEffectFilter('bloom');
        } else {
            console.warn(`[story-effects] Unrecognized turnEffect "${rawName}"`);
        }
    }

    // --- 3. bgEffect (screen shake) ---

    const getShakeTarget = () => bgContainer || storyPixiRoot;

    function stopShake() {
        if (shakeRafId) {
            cancelAnimationFrame(shakeRafId);
            shakeRafId = 0;
        }
        const target = getShakeTarget();
        if (target && !target.destroyed) {
            target.position.set(0, 0);
        }
    }

    function playBgEffect(rawName) {
        const norm = normalizeBgEffectName(rawName);
        if (norm === 'stop') {
            stopShake();
            return;
        }
        if (norm === 'thinking') {
            setTurnEffect('thinking');
            return;
        }
        if (norm !== 'shakesmall' && norm !== 'shakelarge' && norm !== 'earthquake') return;
        const target = getShakeTarget();
        if (!target || target.destroyed) return;

        stopShake();
        // Native StoryBgUnit::setEffect() (0x00cbe19c) MoveTo sequences on BG sprite only
        // (Cocos +Y up -> negated for Pixi +Y down):
        // - shakeSmall: 60ms/step, 5 steps (300ms)
        // - shakeLarge: 60ms/step, 10 steps (600ms)
        // - earthquake: 100ms/step, 4 steps, RepeatForever until "stop"
        const loop = norm === 'earthquake';
        const stepMs = loop ? 100 : 60;
        const keyframes = norm === 'shakesmall'
            ? [[2, 3], [-5, -9], [3, 6], [-3, -6], [0, 0]]
            : norm === 'shakelarge'
                ? [[15, -3], [-21, 9], [17, -21], [-18, 15], [15, -15], [9, 20], [-20, -14], [9, 9], [-3, 3], [0, 0]]
                : [[-7, 2], [7, -2], [-3, -1], [5, 4]];
        const durMs = keyframes.length * stepMs;
        const myGen = generation;

        let start = 0;
        const step = (now) => {
            if (myGen !== generation || !target || target.destroyed) {
                shakeRafId = 0;
                return;
            }
            if (!start) start = now;
            const elapsed = now - start;
            if (!loop && elapsed >= durMs) {
                target.position.set(0, 0);
                shakeRafId = 0;
                return;
            }
            const cycle = loop ? Math.floor(elapsed / durMs) : 0;
            const cycleElapsed = loop ? (elapsed % durMs) : elapsed;
            const scaled = (cycleElapsed / durMs) * keyframes.length;
            const segIdx = Math.min(keyframes.length - 1, Math.floor(scaled));
            const frac = scaled - segIdx;
            const prev = segIdx === 0
                ? (cycle === 0 ? [0, 0] : keyframes[keyframes.length - 1])
                : keyframes[segIdx - 1];
            const next = keyframes[segIdx];
            const dx = prev[0] + (next[0] - prev[0]) * frac;
            const dy = prev[1] + (next[1] - prev[1]) * frac;
            target.position.set(dx, dy);
            shakeRafId = requestAnimationFrame(step);
        };
        shakeRafId = requestAnimationFrame(step);
    }

    // --- 4. flashEffect ---

    function stopFlash() {
        if (activeFlashAnim) {
            try { activeFlashAnim.cancel(); } catch {}
            activeFlashAnim = null;
        }
        if (flashEffectEl) {
            flashEffectEl.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        }
    }

    function playFlashEffect(rawName) {
        const norm = normalizeFlashEffectName(rawName);
        if (norm === 'stop') {
            stopFlash();
            return;
        }
        if (!flashEffectEl) return;
        stopFlash();

        const makeKeyframes = () => {
            if (norm === 'explosion') {
                // Native StoryEffectUnit::setEffectExplosion: FadeIn(0.1) -> FadeOut(1.3)
                return {
                    dur: 1400,
                    frames: [
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 0 },
                        { backgroundColor: 'rgba(255, 255, 255, 1)', offset: 100 / 1400 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 1 }
                    ]
                };
            }
            // Native StoryEffectUnit::setEffectFlash:
            // [FadeIn(s), Delay(0.05), FadeOut(s), Delay(gap)] per cycle
            // Normal: fade=0.05, hold=0.05, gap=0     -> 150ms per cycle
            // Slow:   fade=0.4,  hold=0.05, gap=0.4   -> 850ms visible (1x), 2100ms total (2x)
            const isSlow = norm.includes('slow');
            const isDouble = norm.endsWith('2');
            const rgb = norm.includes('black')
                ? '0, 0, 0'
                : norm.includes('red')
                    ? '255, 0, 0'
                    : '255, 255, 255';
            const fadeMs = isSlow ? 400 : 50;
            const holdMs = 50;
            const gapMs = isSlow ? 400 : 0;
            const pulseMs = fadeMs * 2 + holdMs;
            const cycles = isDouble ? 2 : 1;
            const totalMs = cycles * pulseMs + (cycles > 1 ? gapMs * (cycles - 1) : 0);
            const frames = [];
            for (let c = 0; c < cycles; c++) {
                const base = c * (pulseMs + gapMs);
                frames.push({ backgroundColor: `rgba(${rgb}, 0)`, offset: base / totalMs });
                frames.push({ backgroundColor: `rgba(${rgb}, 1)`, offset: (base + fadeMs) / totalMs });
                frames.push({ backgroundColor: `rgba(${rgb}, 1)`, offset: (base + fadeMs + holdMs) / totalMs });
                frames.push({ backgroundColor: `rgba(${rgb}, 0)`, offset: (base + pulseMs) / totalMs });
            }
            return { dur: totalMs, frames };
        };

        const spec = makeKeyframes();
        if (!spec || typeof flashEffectEl.animate !== 'function') return;
        activeFlashAnim = flashEffectEl.animate(spec.frames, {
            duration: spec.dur,
            easing: 'linear',
            fill: 'none'
        });
        activeFlashAnim.onfinish = () => {
            activeFlashAnim = null;
        };
    }

    // --- 5. Character Effect Armatures (`chara[].effect` & `[chara:id:effect_*]`) ---

    function clearCharaEffects(actorKey) {
        const set = charaLoopVfx.get(actorKey);
        if (!set) return;
        for (const entry of [...set]) {
            destroyArmatureEntry(entry);
        }
        charaLoopVfx.delete(actorKey);
    }

    async function spawnCharaArmature(armName, { actorKey, isBack, isLoop, getWorldPos, signal, prewarmSec = 0, waitForFrameEvent = null }) {
        const myGen = generation;
        const url = `${resourceBase}/image_native/effect/story/${armName}.ExportJson`;
        let armAssets;
        try {
            armAssets = await getOrLoadArmature(url, null, signal);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.warn(`[story-effects] Failed to load chara effect "${armName}":`, err?.message || err);
            }
            return;
        }
        if (myGen !== generation || signal?.aborted) return;

        const isEmotion = armName.startsWith('emotion_');
        const pos = getWorldPos?.() || { x: WORLD_W / 2 };
        // Native StoryCharaSpriteBase::emotionEffect adds +30 Cocos Y-up (-30 PIXI Y-down) at 1.0 scale;
        // witchSencingEffect (ef_adv_01) adds (-100, +150) Cocos -> (-100, -150) PIXI plus a LayoutOrder=3 dimmer.
        const xOffset = CHARA_EFFECT_X_OFFSET[armName] || 0;
        const yOffset = isEmotion ? -30 : (CHARA_EFFECT_Y_OFFSET[armName] || 0);
        if (armName === 'ef_adv_01') {
            playWitchSensingDimmer();
        }
        // Native StoryCharaSpriteBase mounts front chara VFX at LayoutOrder=6 (`charaFront`),
        // below `messageBack` items (zIndex 20) & armatures (zIndex 25).
        const entry = mountArmature(armAssets, {
            isBack,
            zIndex: isBack ? (isLoop ? 25 : 30) : 12,
            x: pos.x + xOffset,
            y: WORLD_H / 2 + yOffset
        });
        if (!entry) return;

        if (isLoop) {
            entry.onTick = () => {
                const cur = getWorldPos?.();
                if (cur && entry.arm && !entry.arm.destroyed) {
                    entry.arm.x = cur.x;
                }
            };
            let set = charaLoopVfx.get(actorKey);
            if (!set) {
                set = new Set();
                charaLoopVfx.set(actorKey, set);
            }
            set.add(entry);
            playAnimationList(entry, armAssets, ['action']);
            if (prewarmSec > 0 && entry.arm && !entry.arm.destroyed) {
                const steps = Math.round(prewarmSec * 30);
                for (let s = 0; s < steps; s++) {
                    try { entry.arm.update(1 / 30); } catch { break; }
                }
            }
        } else if (waitForFrameEvent) {
            const targetEvt = String(waitForFrameEvent).trim();
            await new Promise((resolve) => {
                let resolved = false;
                const finishWait = () => {
                    if (resolved) return;
                    resolved = true;
                    clearTimeout(safetyTimer);
                    if (signal) signal.removeEventListener('abort', onAbort);
                    resolve();
                };
                const onAbort = () => {
                    destroyArmatureEntry(entry);
                    finishWait();
                };
                if (signal) signal.addEventListener('abort', onAbort, { once: true });
                entry.arm.onFrameEvent = (evt) => {
                    if (String(evt || '').trim() === targetEvt) {
                        finishWait();
                    }
                };
                const safetyTimer = setTimeout(finishWait, 900);
                playAnimationList(entry, armAssets, ['action'], {
                    onSequenceComplete: () => {
                        destroyArmatureEntry(entry);
                        finishWait();
                    }
                });
            });
        } else {
            playAnimationList(entry, armAssets, ['action'], {
                onSequenceComplete: () => destroyArmatureEntry(entry)
            });
        }
    }

    function playCharaEffect(actorKey, rawEffectName, getWorldPos, { signal = null, prewarmSec = 0, waitForFrameEvent = null } = {}) {
        const norm = normalizeCharaEffectName(rawEffectName);
        if (norm === 'stop') {
            clearCharaEffects(actorKey);
            return Promise.resolve();
        }
        // Native StoryCharaUnit::setEffect (0x00cce204): 7006_ribbon attaches 7006_ribbon_front /
        // 7006_ribbon_back via setFrontEffect / setBackEffect (persists until stopEffect / chara exit).
        if (norm === '7006_ribbon') {
            return Promise.all([
                spawnCharaArmature('7006_ribbon_back', { actorKey, isBack: true, isLoop: true, getWorldPos, signal }),
                spawnCharaArmature('7006_ribbon_front', { actorKey, isBack: false, isLoop: true, getWorldPos, signal })
            ]);
        }
        // Native StoryCharaSpriteBase::kimochiauraEffect: spawns both 7004_kimochiaura01 (front, LayoutOrder=6)
        // and 7005_kimochiaura02 (back, LayoutOrder=3) for generic "kimochiaura".
        if (norm === 'kimochiaura') {
            clearCharaEffects(actorKey);
            return Promise.all([
                spawnCharaArmature('7005_kimochiaura02', { actorKey, isBack: true, isLoop: true, getWorldPos, signal, prewarmSec }),
                spawnCharaArmature('7004_kimochiaura01', { actorKey, isBack: false, isLoop: true, getWorldPos, signal, prewarmSec })
            ]);
        }
        if (CHARA_FRONT_ONESHOT_EFFECTS.has(norm)) {
            return spawnCharaArmature(norm, { actorKey, isBack: false, isLoop: false, getWorldPos, signal, waitForFrameEvent });
        }
        if (CHARA_BACK_ONESHOT_EFFECTS.has(norm)) {
            return spawnCharaArmature(norm, { actorKey, isBack: true, isLoop: false, getWorldPos, signal });
        }
        if (CHARA_BACK_LOOP_EFFECTS.has(norm)) {
            clearCharaEffects(actorKey);
            return spawnCharaArmature(norm, { actorKey, isBack: true, isLoop: true, getWorldPos, signal, prewarmSec });
        }
        if (CHARA_FRONT_LOOP_EFFECTS.has(norm)) {
            clearCharaEffects(actorKey);
            return spawnCharaArmature(norm, { actorKey, isBack: false, isLoop: true, getWorldPos, signal, prewarmSec });
        }
        console.warn(`[story-effects] Unrecognized chara effect "${rawEffectName}"`);
        return Promise.resolve();
    }

    // --- 6. Special Transitions: Witch Space (`ef_adv_03`) & Film Cut (`film_cut`) ---

    async function playWitchSpaceTransition(onSwapBg, { signal = null } = {}) {
        const myGen = generation;
        const url = `${resourceBase}/image_native/effect/story/ef_adv_03.ExportJson`;
        let armAssets = null;
        try {
            armAssets = await getOrLoadArmature(url, null, signal);
        } catch (err) {
            if (err?.name === 'AbortError') return;
            console.warn('[story-effects] ef_adv_03 unavailable, swapping BG directly:', err?.message || err);
            await onSwapBg?.();
            return;
        }
        if (myGen !== generation || signal?.aborted) return;

        // Native StoryBgUnit::changeBg mounts ef_adv_03 at LayoutOrder = 2 (`bgFront`, behind characters).
        const entry = mountArmature(armAssets, { isBack: true, zIndex: 10 });
        if (!entry) {
            await onSwapBg?.();
            return;
        }

        let swapped = false;
        const doSwap = async () => {
            if (swapped) return;
            swapped = true;
            await onSwapBg?.();
        };

        await new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(swapTimer);
                clearTimeout(safetyTimer);
                if (signal) signal.removeEventListener('abort', onAbort);
                destroyArmatureEntry(entry);
                resolve();
            };
            const onAbort = () => finish();
            if (signal) signal.addEventListener('abort', onAbort, { once: true });

            // Native StoryBgUnit::changeBg swaps BG on ef_adv_03's `bgChange` frame event (frame 80 / 60fps ≈ 1333ms).
            entry.arm.onFrameEvent = (evt) => {
                if (String(evt || '').trim() === 'bgChange' && !done && !signal?.aborted) {
                    void doSwap();
                }
            };
            const swapTimer = setTimeout(() => {
                if (!done && !signal?.aborted) void doSwap();
            }, 1450);
            const safetyTimer = setTimeout(async () => {
                await doSwap();
                finish();
            }, 2600);

            playAnimationList(entry, armAssets, ['action'], {
                onSequenceComplete: async () => {
                    await doSwap();
                    finish();
                }
            });
        });
    }

    async function playFilmCutTransition({ signal = null } = {}) {
        const myGen = generation;
        const url = `${resourceBase}/image_native/effect/story/film_cut.ExportJson`;
        let armAssets = null;
        try {
            armAssets = await getOrLoadArmature(url, null, signal);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.warn('[story-effects] film_cut unavailable:', err?.message || err);
            }
            return;
        }
        if (myGen !== generation || signal?.aborted) return;

        const entry = mountArmature(armAssets, { isBack: false, zIndex: 58 });
        if (!entry) return;

        await new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(safetyTimer);
                if (signal) signal.removeEventListener('abort', onAbort);
                destroyArmatureEntry(entry);
                resolve();
            };
            const onAbort = () => finish();
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
            const safetyTimer = setTimeout(finish, 2600);
            playAnimationList(entry, armAssets, ['action'], { onSequenceComplete: finish });
        });
    }

    // --- 6b. Camera Pan (`general/camera_pan.ExportJson`) ---

    async function playCameraPanTransition({ oldSpec, newSpec, onCompleteSwap, signal = null } = {}) {
        const myGen = generation;
        const url = `${resourceBase}/image_native/effect/story/general/camera_pan.ExportJson`;
        let armAssets = null;
        try {
            armAssets = await getOrLoadArmature(url, null, signal);
        } catch (err) {
            if (err?.name === 'AbortError') return true;
            return false;
        }
        if (myGen !== generation || signal?.aborted) return true;

        const entry = mountArmature(armAssets, { isBack: true, zIndex: 2 });
        if (!entry) return false;

        const viewH = window.VIEWPORT?.viewH || 576;
        const makeBgDisplay = (spec) => {
            if (spec?.kind === 'image' && spec.img) {
                const tex = new PIXI.Texture(new PIXI.BaseTexture(spec.img));
                entry.extraTextures.push(tex);
                const sp = new PIXI.Sprite(tex);
                sp.anchor.set(0.5);
                const nw = tex.width || spec.img.naturalWidth || WORLD_W;
                const nh = tex.height || spec.img.naturalHeight || 768;
                sp.scale.set(Math.max(WORLD_W / nw, viewH / nh));
                return sp;
            }
            const g = new PIXI.Graphics();
            g.beginFill(spec?.color ?? 0x000000);
            g.drawRect(-WORLD_W / 2 - 2, -viewH / 2 - 2, WORLD_W + 4, viewH + 4);
            g.endFill();
            return g;
        };

        const bindBgToBone = (boneName, spec) => {
            const bone = entry.arm?.bones?.[boneName];
            if (!bone) return;
            const disp = makeBgDisplay(spec);
            disp.visible = false;
            // Replace display index 0 (baked testbg_01.png / testbg_02.png placeholder)
            if (bone.displays?.[0] && bone.displays[0].parent === bone) {
                bone.removeChild(bone.displays[0]);
            }
            bone.addChild(disp);
            bone.displays[0] = disp;
        };
        bindBgToBone('right_bg', oldSpec);
        bindBgToBone('left_bg', newSpec);

        await new Promise((resolve) => {
            let done = false;
            const finish = async () => {
                if (done) return;
                done = true;
                clearTimeout(safetyTimer);
                if (signal) signal.removeEventListener('abort', onAbort);
                try { await onCompleteSwap?.(); } catch {}
                destroyArmatureEntry(entry);
                resolve();
            };
            const onAbort = () => {
                void finish();
            };
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
            const safetyTimer = setTimeout(() => {
                void finish();
            }, 2200);

            entry.arm.onFrameEvent = (evt) => {
                if (String(evt || '').trim() === 'end_frame') {
                    void finish();
                }
            };
            entry.arm.play('action', false);
            applyMovementScale(entry.arm);
            entry.arm.update(0);
            entry.arm.onMovementEvent = (evt) => {
                if (evt === 'complete') void finish();
            };
        });
        return true;
    }

    // --- 7. Chapter Title Cards (`chapterIn` / `chapterOut`) ---

    async function playChapterIn(storyId, { signal = null } = {}) {
        const myGen = generation;
        if (activeChapter) {
            destroyArmatureEntry(activeChapter.entry);
            activeChapter = null;
        }

        const sectionId = String(storyId || '').split('-')[0].trim();
        const groupDigit = sectionId[0] || '1';
        const ejUrl = `${resourceBase}/image_native/effect/story/ef_adv_chapter.ExportJson`;
        const chUrl = `${resourceBase}/image_native/scene/story/scenario_${groupDigit}/story_chapter_${sectionId}.png`;
        const titleUrl = `${resourceBase}/image_native/scene/story/scenario_${groupDigit}/story_title_${sectionId}.png`;

        let armAssets = null;
        try {
            armAssets = await getOrLoadArmature(ejUrl, null, signal);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.warn('[story-effects] Failed to load ef_adv_chapter:', err?.message || err);
            }
            return null;
        }
        if (myGen !== generation || signal?.aborted) return null;

        const preloadedChapter = partAssets?.uiImages?.get('chapter') || null;
        const preloadedTitle = partAssets?.uiImages?.get('chapterTitle') || null;
        const [chRes, titleRes] = await Promise.allSettled([
            preloadedChapter ? Promise.resolve(preloadedChapter) : loadStoryImage(chUrl, signal),
            preloadedTitle ? Promise.resolve(preloadedTitle) : loadStoryImage(titleUrl, signal)
        ]);
        if (myGen !== generation || signal?.aborted) return null;

        const entry = mountArmature(armAssets, { isBack: false, zIndex: 100 });
        if (!entry) return null;

        const replaceBoneTexture = (boneName, img) => {
            const bone = entry.arm?.bones?.[boneName];
            const disp = bone?.displays?.[0];
            if (!disp || !img) return;
            const tex = new PIXI.Texture(new PIXI.BaseTexture(img));
            entry.extraTextures.push(tex);
            disp.texture = tex;
        };
        if (chRes.status === 'fulfilled') replaceBoneTexture('ef_adv_chapter_tx', chRes.value);
        if (titleRes.status === 'fulfilled') replaceBoneTexture('ef_adv_title_tx', titleRes.value);

        const state = { entry, phase: 'in', resolveStay: null };
        activeChapter = state;

        const stayReadyPromise = new Promise((resolve) => {
            state.resolveStay = resolve;
            const onAbort = () => {
                if (activeChapter === state) state.resolveStay?.();
            };
            if (signal) signal.addEventListener('abort', onAbort, { once: true });

            entry.arm.play('in', false);
            applyMovementScale(entry.arm);
            entry.arm.update(0);
            entry.arm.onMovementEvent = (evt) => {
                if (entry.destroyed || myGen !== generation) {
                    resolve();
                    return;
                }
                if (evt === 'complete' && state.phase === 'in') {
                    state.phase = 'stay';
                    entry.arm.play('stay', true);
                    applyMovementScale(entry.arm);
                    entry.arm.update(0);
                    resolve();
                }
            };
        });

        const skipToStay = () => {
            if (activeChapter !== state || entry.destroyed || state.phase !== 'in') return;
            state.phase = 'stay';
            entry.arm.play('stay', true);
            applyMovementScale(entry.arm);
            entry.arm.update(0);
            state.resolveStay?.();
        };

        return { stayReadyPromise, skipToStay, isInPhase: () => state.phase === 'in' };
    }

    async function playChapterOut({ signal = null } = {}) {
        const state = activeChapter;
        activeChapter = null;
        if (!state || state.entry?.destroyed) return;
        const entry = state.entry;
        state.phase = 'out';
        state.resolveStay?.();

        await new Promise((resolve) => {
            let done = false;
            const finish = () => {
                if (done) return;
                done = true;
                clearTimeout(safetyTimer);
                if (signal) signal.removeEventListener('abort', onAbort);
                destroyArmatureEntry(entry);
                resolve();
            };
            const onAbort = () => finish();
            if (signal) signal.addEventListener('abort', onAbort, { once: true });
            const safetyTimer = setTimeout(finish, 2000);

            entry.arm.play('out', false);
            applyMovementScale(entry.arm);
            entry.arm.update(0);
            entry.arm.onMovementEvent = (evt) => {
                if (evt === 'complete') finish();
            };
        });
    }

    // --- 8. Reset / Cleanup ---

    function clearAll() {
        generation++;
        stopShake();
        stopFlash();
        clearDomTurnEffect(true);
        destroyThinkingSprite();
        clearTurnEffectFilter();

        if (turnEffectEntry) {
            if (turnEffectEntry.fadeRafId) {
                cancelAnimationFrame(turnEffectEntry.fadeRafId);
                turnEffectEntry.fadeRafId = 0;
            }
            destroyArmatureEntry(turnEffectEntry);
            turnEffectEntry = null;
        }
        for (const entry of [...dyingTurnEffectEntries]) {
            if (entry.fadeRafId) {
                cancelAnimationFrame(entry.fadeRafId);
                entry.fadeRafId = 0;
            }
            destroyArmatureEntry(entry);
        }
        dyingTurnEffectEntries.clear();
        for (const rec of [...activeDimmers]) {
            rec.destroy?.();
        }
        activeDimmers.clear();
        if (activeChapter) {
            destroyArmatureEntry(activeChapter.entry);
            activeChapter = null;
        }
        for (const entry of persistentArmatures.values()) {
            destroyArmatureEntry(entry);
        }
        persistentArmatures.clear();

        for (const set of charaLoopVfx.values()) {
            for (const entry of set) destroyArmatureEntry(entry);
        }
        charaLoopVfx.clear();

        for (const entry of [...activeEntries]) {
            destroyArmatureEntry(entry);
        }
        activeEntries.clear();
        stopTicker();

        const keepBase = collectCocosBaseTextures(null);
        for (const armAssets of resolvedAssets.values()) {
            disposeCocosAssets(armAssets.textures, armAssets.particles, keepBase);
        }
        resolvedAssets.clear();
        armatureAssetCache.clear();
    }

    return {
        setPartAssets,
        applyArmatureList,
        deleteArmatureList,
        setTurnEffect,
        playBgEffect,
        playFlashEffect,
        playCharaEffect,
        clearCharaEffects,
        playWitchSpaceTransition,
        playCameraPanTransition,
        playFilmCutTransition,
        playChapterIn,
        playChapterOut,
        onViewportChange: () => {
            syncThinkingSpriteSize();
            for (const entry of persistentArmatures.values()) {
                syncArmatureDisplayVersion(entry);
            }
        },
        clearAll
    };
}
