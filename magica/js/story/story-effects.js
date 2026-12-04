// magica/js/story/story-effects.js — Story ADV Armatures, Turn/BG/Flash Effects, Chara VFX & Chapter Cards (Step 5).

import { CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { magicaUrl } from '../paths.js';
import { collectCocosBaseTextures, disposeCocosAssets } from '../engine/bg.js';
import { loadStoryArmatureAssets, normalizeResourceRelPath } from './story-loader.js';

const WORLD_W = 1024;
const WORLD_H = 768;

const THINK_FRAME_URL = magicaUrl('resource/image_native/story/bg_adv_think.png');
const BLACK_FRAME_URL = magicaUrl('resource/image_native/story/blackFrame.png');
const SEPIA_FRAME_URL = magicaUrl('resource/image_native/story/sepiaFrame.png');

const TURN_ARMATURE_EFFECTS = new Set(['ef_adv_02', 'ef_adv_06', 'ef_adv_10']);

const CHARA_FRONT_ONESHOT_EFFECTS = new Set([
    'ef_adv_01',
    'ef_adv_05',
    'ef_adv_09',
    'emotion_angry_0',
    'emotion_angry_1',
    'emotion_joy_0',
    'emotion_sad_0',
    'emotion_surprise_0',
    '7000_attack01',
    '7001_attack02',
    '7002_damage01',
    '7003_damage02'
]);

const CHARA_FRONT_LOOP_EFFECTS = new Set(['ef_adv_07', 'ef_adv_08']);

const CHARA_BACK_LOOP_EFFECTS = new Set([
    'kimochiaura',
    '7004_kimochiaura01',
    '7005_kimochiaura02',
    'shizuku_darkaura'
]);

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

function getMovShouldLoop(armAssets, movName) {
    const movs = armAssets?.json?.animation_data?.[0]?.mov_data;
    if (!Array.isArray(movs) || movs.length === 0) return true;
    const m = typeof movName === 'number'
        ? movs[movName]
        : movs.find((entry) => entry && entry.name === movName);
    if (!m) return true;
    return m.lp !== false;
}

function resolveZOrderValue(rawZ, defaultVal = 10) {
    const key = String(rawZ || '').trim().toLowerCase().replace('messagebacl', 'messageback');
    if (key === 'bgfront') return { isBack: true, zIndex: 10 };
    if (key === 'charaback') return { isBack: true, zIndex: 20 };
    if (key === 'charafront') return { isBack: false, zIndex: 10 };
    if (key === 'messageback') return { isBack: false, zIndex: 25 };
    if (key === 'messagefront') return { isBack: false, zIndex: 40 };
    if (key === 'top') return { isBack: false, zIndex: 60 };
    return { isBack: false, zIndex: defaultVal };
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
    if (lower === 'flashred' || lower === 'flashred1') return 'flashred1';
    if (lower === 'flashred2' || lower === 'flashared2') return 'flashred2';
    if (lower === 'explosion') return 'explosion';
    return lower;
}

function normalizeCharaEffectName(raw) {
    const lower = String(raw || '').trim().toLowerCase().replace(/^effect_/, '');
    if (!lower || lower === 'stop') return 'stop';
    if (lower === 'kimochiaura') return '7004_kimochiaura01';
    return lower;
}

/**
 * Manage Story Viewer Cocos armatures, turn/BG/flash effects, chara VFX, and chapter cards.
 */
export function createStoryEffectsManager({
    storyPixiRoot,
    pixiBackContainer,
    pixiFrontContainer,
    turnEffectEl,
    flashEffectEl,
    resourceBase
}) {
    if (pixiBackContainer) pixiBackContainer.sortableChildren = true;
    if (pixiFrontContainer) pixiFrontContainer.sortableChildren = true;

    const armatureAssetCache = new Map(); // url -> Promise<{ json, textures, particles }>
    const resolvedAssets = new Map(); // url -> { json, textures, particles }
    const activeEntries = new Set(); // { arm, onUpdate?, destroyed }
    const persistentArmatures = new Map(); // armatureId -> entry
    const charaLoopVfx = new Map(); // actorKey -> Set<entry>

    let turnEffectEntry = null;
    let thinkingSprite = null;
    let thinkingFadeRaf = 0;
    let turnEffectFilter = null;
    let activeChapter = null; // { entry, customTextures: [], phase, onCompleteStay? }
    let tickerFn = null;
    let shakeRafId = 0;
    let activeFlashAnim = null;
    let generation = 0;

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

    async function getOrLoadArmature(url, preloaded = null, signal = null) {
        if (preloaded) return preloaded;
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        if (!armatureAssetCache.has(url)) {
            const p = loadStoryArmatureAssets(url, signal)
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
            try { arm.stop(); } catch {}
            try { if (arm.parent) arm.parent.removeChild(arm); } catch {}
            try { arm.destroy({ children: true }); } catch {}
        }
    }

    function mountArmature(armAssets, { isBack = false, zIndex = 10, x = WORLD_W / 2, y = WORLD_H / 2 } = {}) {
        const container = isBack ? pixiBackContainer : pixiFrontContainer;
        if (!container || container.destroyed) return null;
        const arm = new CocosStudioArmature(armAssets.json, armAssets.textures, armAssets.particles);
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
        if (list.length === 0) return;
        const myGen = generation;

        for (const spec of list) {
            if (!spec || typeof spec !== 'object' || !spec.filePath) continue;
            const idKey = spec.armatureId != null ? String(spec.armatureId) : String(spec.filePath);
            if (persistentArmatures.has(idKey)) {
                destroyArmatureEntry(persistentArmatures.get(idKey));
                persistentArmatures.delete(idKey);
            }

            const preloaded = preloadedAssets?.armatures?.get(spec.filePath) || null;
            const url = `${resourceBase}/${normalizeResourceRelPath(spec.filePath)}`;
            let armAssets;
            try {
                armAssets = await getOrLoadArmature(url, preloaded, signal);
            } catch (err) {
                if (err?.name === 'AbortError') return;
                console.warn(`[story-effects] Failed to load armature "${spec.filePath}":`, err?.message || err);
                continue;
            }
            if (myGen !== generation || signal?.aborted) return;

            const placement = resolveZOrderValue(spec.zOrder, 10);
            const entry = mountArmature(armAssets, {
                isBack: placement.isBack,
                zIndex: placement.zIndex
            });
            if (!entry) continue;

            persistentArmatures.set(idKey, entry);
            playAnimationList(entry, armAssets, spec.animation ?? ['action']);
        }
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
        const durMs = 240;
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
        }
        if (!thinkingSprite || thinkingSprite.destroyed) return;
        const viewH = window.VIEWPORT?.viewH || 576;
        thinkingSprite.position.set(WORLD_W / 2, WORLD_H / 2);
        thinkingSprite.width = WORLD_W;
        thinkingSprite.height = viewH;
    }

    async function showThinkingEffect({ instant = false, signal = null } = {}) {
        if (!pixiBackContainer || pixiBackContainer.destroyed) return;
        const myGen = generation;
        let img;
        try {
            img = await loadImageSoft(THINK_FRAME_URL, signal);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.warn('[story-effects] Failed to load bg_adv_think.png:', err?.message || err);
            }
            return;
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
            filter = new PIXI.filters.BlurFilter(2);
        }
        if (!filter) return;
        turnEffectFilter = filter;
        if (window.app?.screen) {
            storyPixiRoot.filterArea = window.app.screen;
        }
        const prev = Array.isArray(storyPixiRoot.filters) ? storyPixiRoot.filters : [];
        storyPixiRoot.filters = [...prev, filter];
    }

    function clearDomTurnEffect(instant = false) {
        if (!turnEffectEl) return;
        if (instant) {
            turnEffectEl.style.transitionDuration = '0ms';
            void turnEffectEl.offsetWidth;
        } else {
            turnEffectEl.style.transitionDuration = '280ms';
        }
        turnEffectEl.className = 'storyTurnEffectLayer';
        turnEffectEl.style.backgroundImage = '';
    }

    async function setTurnEffect(rawName, { instant = false, signal = null } = {}) {
        const norm = normalizeTurnEffectName(rawName);
        if (norm === 'shakesmall') {
            playBgEffect('shakeSmall');
            return;
        }

        if (turnEffectEntry) {
            destroyArmatureEntry(turnEffectEntry);
            turnEffectEntry = null;
        }

        if (norm === 'stop') {
            clearDomTurnEffect(instant);
            clearThinkingEffect(instant);
            clearTurnEffectFilter();
            return;
        }

        if (norm === 'thinking') {
            clearDomTurnEffect(true);
            clearTurnEffectFilter();
            await showThinkingEffect({ instant, signal });
            return;
        }

        clearThinkingEffect(true);
        clearTurnEffectFilter();

        if (TURN_ARMATURE_EFFECTS.has(norm)) {
            clearDomTurnEffect(true);
            const myGen = generation;
            const url = `${resourceBase}/image_native/effect/story/${norm}.ExportJson`;
            try {
                const armAssets = await getOrLoadArmature(url, null, signal);
                if (myGen !== generation || signal?.aborted) return;
                const entry = mountArmature(armAssets, { isBack: false, zIndex: 35 });
                if (entry) {
                    turnEffectEntry = entry;
                    playAnimationList(entry, armAssets, ['action']);
                }
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn(`[story-effects] Failed to load turnEffect "${norm}":`, err?.message || err);
                }
            }
            return;
        }

        if (!turnEffectEl) return;
        turnEffectEl.style.transitionDuration = instant ? '0ms' : '280ms';
        turnEffectEl.className = 'storyTurnEffectLayer';
        turnEffectEl.style.backgroundImage = '';

        if (norm === 'blackframe') {
            turnEffectEl.style.backgroundImage = `url("${BLACK_FRAME_URL}")`;
            turnEffectEl.classList.add('active', 'effect-frame');
        } else if (norm === 'sepiaframe') {
            applyTurnEffectFilter('sepia');
            turnEffectEl.style.backgroundImage = `url("${SEPIA_FRAME_URL}")`;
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

    function stopShake() {
        if (shakeRafId) {
            cancelAnimationFrame(shakeRafId);
            shakeRafId = 0;
        }
        if (storyPixiRoot && !storyPixiRoot.destroyed) {
            storyPixiRoot.position.set(0, 0);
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
        if (norm !== 'shakesmall' && norm !== 'shakelarge') return;
        if (!storyPixiRoot || storyPixiRoot.destroyed) return;

        stopShake();
        const isLarge = norm === 'shakelarge';
        const durMs = isLarge ? 520 : 360;
        const ampX = isLarge ? 18 : 7;
        const ampY = isLarge ? 12 : 5;
        const freqHz = isLarge ? 32 : 28;
        const myGen = generation;

        let start = 0;
        const step = (now) => {
            if (myGen !== generation || !storyPixiRoot || storyPixiRoot.destroyed) {
                shakeRafId = 0;
                return;
            }
            if (!start) start = now;
            const elapsed = now - start;
            const t = Math.min(1, elapsed / durMs);
            if (t >= 1) {
                storyPixiRoot.position.set(0, 0);
                shakeRafId = 0;
                return;
            }
            const decay = 1 - t;
            const phase = (elapsed / 1000) * freqHz * Math.PI * 2;
            const dx = Math.sin(phase) * ampX * decay;
            const dy = Math.cos(phase * 1.37) * ampY * decay;
            storyPixiRoot.position.set(dx, dy);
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
        if (norm === 'explosion') {
            playBgEffect('shakeLarge');
        }
        if (!flashEffectEl) return;
        stopFlash();

        const makeKeyframes = () => {
            if (norm === 'flashwhite1') {
                return {
                    dur: 240,
                    frames: [
                        { backgroundColor: 'rgba(255, 255, 255, 0.88)', offset: 0 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'flashwhite2') {
                return {
                    dur: 420,
                    frames: [
                        { backgroundColor: 'rgba(255, 255, 255, 0.88)', offset: 0 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 0.42 },
                        { backgroundColor: 'rgba(255, 255, 255, 0.88)', offset: 0.52 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'flashwhiteslow1') {
                return {
                    dur: 1350,
                    frames: [
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 0 },
                        { backgroundColor: 'rgba(255, 255, 255, 0.96)', offset: 0.12 },
                        { backgroundColor: 'rgba(255, 255, 255, 0.96)', offset: 0.22 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'flashwhiteslow2') {
                return {
                    dur: 1800,
                    frames: [
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 0 },
                        { backgroundColor: 'rgba(255, 255, 255, 0.94)', offset: 0.1 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 0.44 },
                        { backgroundColor: 'rgba(255, 255, 255, 0.96)', offset: 0.56 },
                        { backgroundColor: 'rgba(255, 255, 255, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'flashred1') {
                return {
                    dur: 260,
                    frames: [
                        { backgroundColor: 'rgba(220, 24, 24, 0.72)', offset: 0 },
                        { backgroundColor: 'rgba(220, 24, 24, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'flashred2') {
                return {
                    dur: 460,
                    frames: [
                        { backgroundColor: 'rgba(220, 24, 24, 0.72)', offset: 0 },
                        { backgroundColor: 'rgba(220, 24, 24, 0)', offset: 0.42 },
                        { backgroundColor: 'rgba(220, 24, 24, 0.72)', offset: 0.52 },
                        { backgroundColor: 'rgba(220, 24, 24, 0)', offset: 1 }
                    ]
                };
            }
            if (norm === 'explosion') {
                return {
                    dur: 650,
                    frames: [
                        { backgroundColor: 'rgba(255, 248, 220, 0.96)', offset: 0 },
                        { backgroundColor: 'rgba(255, 232, 180, 0.65)', offset: 0.25 },
                        { backgroundColor: 'rgba(255, 248, 220, 0)', offset: 1 }
                    ]
                };
            }
            return null;
        };

        const spec = makeKeyframes();
        if (!spec || typeof flashEffectEl.animate !== 'function') return;
        activeFlashAnim = flashEffectEl.animate(spec.frames, {
            duration: spec.dur,
            easing: 'ease-out',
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

    async function spawnCharaArmature(armName, { actorKey, isBack, isLoop, getWorldPos, signal }) {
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

        const pos = getWorldPos?.() || { x: WORLD_W / 2 };
        const entry = mountArmature(armAssets, {
            isBack,
            zIndex: isBack ? 5 : 30,
            x: pos.x,
            y: WORLD_H / 2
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
        } else {
            playAnimationList(entry, armAssets, ['action'], {
                onSequenceComplete: () => destroyArmatureEntry(entry)
            });
        }
    }

    function playCharaEffect(actorKey, rawEffectName, getWorldPos, { signal = null } = {}) {
        const norm = normalizeCharaEffectName(rawEffectName);
        if (norm === 'stop') {
            clearCharaEffects(actorKey);
            return;
        }
        if (norm === '7006_ribbon') {
            spawnCharaArmature('7006_ribbon_back', { actorKey, isBack: true, isLoop: false, getWorldPos, signal });
            spawnCharaArmature('7006_ribbon_front', { actorKey, isBack: false, isLoop: false, getWorldPos, signal });
            return;
        }
        if (CHARA_FRONT_ONESHOT_EFFECTS.has(norm)) {
            spawnCharaArmature(norm, { actorKey, isBack: false, isLoop: false, getWorldPos, signal });
            return;
        }
        if (CHARA_FRONT_LOOP_EFFECTS.has(norm) || CHARA_BACK_LOOP_EFFECTS.has(norm)) {
            clearCharaEffects(actorKey);
            const isBack = CHARA_BACK_LOOP_EFFECTS.has(norm);
            spawnCharaArmature(norm, { actorKey, isBack, isLoop: true, getWorldPos, signal });
            return;
        }
        console.warn(`[story-effects] Unrecognized chara effect "${rawEffectName}"`);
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

        const entry = mountArmature(armAssets, { isBack: false, zIndex: 55 });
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

            const swapTimer = setTimeout(() => {
                if (!done && !signal?.aborted) void doSwap();
            }, 560);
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

        const [chRes, titleRes] = await Promise.allSettled([
            loadImageSoft(chUrl, signal),
            loadImageSoft(titleUrl, signal)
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
            destroyArmatureEntry(turnEffectEntry);
            turnEffectEntry = null;
        }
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
        applyArmatureList,
        deleteArmatureList,
        setTurnEffect,
        playBgEffect,
        playFlashEffect,
        playCharaEffect,
        clearCharaEffects,
        playWitchSpaceTransition,
        playFilmCutTransition,
        playChapterIn,
        playChapterOut,
        onViewportChange: syncThinkingSpriteSize,
        clearAll
    };
}
