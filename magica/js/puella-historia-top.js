// magica/js/puella-historia-top.js — Puella Historia Hub (#/PuellaHistoriaTop).
// Mounts web_PuellaHistoria_19094_01 BG, PuellaHistoria_soulvessel, and 6 era mirrors
// using exact MirrorPartsView / EventPuellaHistoriaSceneLayer coordinates.

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { repoUrl, magicaUrl } from './paths.js';
import {
    changeBg,
    preloadBg,
    prefetchBg,
    getImageNativeBase,
    setBgPortrait,
    setBgWebcamVideo
} from './engine/bg.js';
import { prepareBgm, startBgm, startSe, stopBgm, stopSfx, preloadSe } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { isDragScrollActive } from './engine/common-events.js';
import { loadStoryArmatureAssets } from './story/story-loader.js';
import { playStory, stopStoryPlayer, isStoryPlaying } from './story/story-player.js';
import {
    openPuellaHistoriaOverviewPopup,
    openStoryNoticePopup,
    closeStoryPopup
} from './popups.js';
import { getClearedBattleIds } from './main-quest.js';

export const PH_CATALOG_URL = repoUrl('assets/puellaHistoriaCatalog.json');
export const PH_TOP_BG = Object.freeze({
    id: 'web:web_PuellaHistoria_19094_01.ExportJson',
    dir: 'web',
    file: 'web_PuellaHistoria_19094_01.ExportJson',
});
export const PH_COMMON_BG = Object.freeze({
    id: 'web:web_PuellaHistoria_19093_01.ExportJson',
    dir: 'web',
    file: 'web_PuellaHistoria_19093_01.ExportJson',
});
export const PH_TOP_BGM = 'bgm21_system02_hca.hca';
const PH_RIPPLE_SE = 'surround/9004_historia_hca.hca';
const STORAGE_PROLOGUE_KEY = 'watchPuellaHistoriaPrologue';
const PILLAR_LOCK_TITLE = 'Pillar of Tomorrow';
const PILLAR_LOCK_MESSAGE = 'You must clear all of the <br>「Present Day Kamihama」episodes to unlock this.';
const WORLD_W = 1024;
const DEFAULT_VIEW_H = 576;

let catalogCache = null;
let catalogIndex = null;
let soulVesselAssetsPromise = null;
const mirrorAssetsPromises = new Map();

let activeController = null;
let sceneRoot = null;
let soulVesselArmature = null;
let mirrorArmatures = [];
let sceneTicker = null;
let viewportSyncHandler = null;
let routeToken = 0;

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getViewH() {
    return window.VIEWPORT?.viewH || DEFAULT_VIEW_H;
}

function computeLayout(viewH) {
    // Interpolate linearly between exact MirrorPartsView coords:
    //   16:9 (viewH=576): soul (150, 375, s=0.76), mirrors x=320+124*c, y=317, s=0.76
    //   4:3  (viewH=768): soul (140, 430, s=1.00), mirrors x=320+124*c, y=426-(c%2?110:0), s=0.80
    // (Cocos +Y up -> PIXI +Y down via viewH - y)
    const t = Math.max(0, Math.min(1, (viewH - 576) / (768 - 576)));
    const lerp = (a, b) => a + (b - a) * t;
    const soulX = lerp(150, 140);
    const soulCocosY = lerp(375, 430);
    const soulScale = lerp(0.76, 1.0);
    const mirrorScale = lerp(0.76, 0.8);
    const mirrorStartX = 320;
    const mirrorStepX = 124;
    const mirrors = [];
    for (let i = 0; i < 6; i++) {
        const y43 = i % 2 ? 426 - 110 : 426;
        const cocosY = lerp(317, y43);
        mirrors.push({
            index: i,
            num: i + 1,
            x: mirrorStartX + mirrorStepX * i,
            y: viewH - cocosY,
            scale: mirrorScale,
        });
    }
    return {
        soul: { x: soulX, y: viewH - soulCocosY, scale: soulScale },
        mirrors,
    };
}

export async function loadPuellaHistoriaCatalog() {
    if (catalogCache && catalogIndex) return { catalog: catalogCache, index: catalogIndex };
    const resp = await fetch(PH_CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${PH_CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();

    const sectionById = new Map();
    const eraByNum = new Map();
    if (catalogCache.commonStory) {
        sectionById.set(Number(catalogCache.commonStory.sectionId), {
            kind: 'common',
            section: catalogCache.commonStory,
        });
    }
    for (const era of (catalogCache.eras || [])) {
        eraByNum.set(Number(era.num), era);
        sectionById.set(Number(era.sectionId), {
            kind: 'era',
            section: era,
        });
    }
    catalogIndex = { sectionById, eraByNum };
    return { catalog: catalogCache, index: catalogIndex };
}

export function isPuellaHistoriaSectionId(sectionId) {
    const id = Number(sectionId);
    return id >= 103400 && id <= 104099;
}

export function isPuellaHistoriaPillarUnlocked(catalog, cleared = getClearedBattleIds()) {
    const battles = Array.isArray(catalog?.commonStory?.battles) ? catalog.commonStory.battles : [];
    return battles.length > 0 && battles.every((b) => cleared.has(Number(b.id)));
}

function getSoulVesselAssets(base) {
    if (!soulVesselAssetsPromise) {
        const url = `${base}/scene/puellaHistoria/anime/PuellaHistoria_soulvessel.ExportJson.gz`;
        soulVesselAssetsPromise = loadStoryArmatureAssets(url, null).catch((err) => {
            soulVesselAssetsPromise = null;
            throw err;
        });
    }
    return soulVesselAssetsPromise;
}

async function fetchImageTexture(url) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    try {
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error(`Failed to decode image ${url}`));
            el.src = blobUrl;
        });
        const baseTex = PIXI.BaseTexture.from(img, { mipmap: PIXI.MIPMAP_MODES.OFF });
        return new PIXI.Texture(baseTex);
    } catch (err) {
        try { URL.revokeObjectURL(blobUrl); } catch {}
        throw err;
    }
}

function getMirrorAssets(base, num) {
    if (!mirrorAssetsPromises.has(num)) {
        const padded = String(num).padStart(2, '0');
        const armUrl = `${base}/scene/puellaHistoria/anime/PuellaHistoria_mirror_${padded}.ExportJson.gz`;
        const clearUrl = `${base}/scene/puellaHistoria/image/PuellaHistoria_mirror_clear_event_${padded}.png`;
        const logoUrl = `${base}/scene/puellaHistoria/logo/PuellaHistoria_mirror_logo_event_${padded}.png`;
        const p = Promise.all([
            loadStoryArmatureAssets(armUrl, null),
            fetchImageTexture(clearUrl).catch((err) => {
                console.warn(`[puella-historia-top] Mirror ${num} clear image failed:`, err);
                return null;
            }),
            fetchImageTexture(logoUrl).catch((err) => {
                console.warn(`[puella-historia-top] Mirror ${num} logo image failed:`, err);
                return null;
            }),
        ]).then(([armAssets, clearTex, logoTex]) => ({
            ...armAssets,
            clearTex,
            logoTex,
        })).catch((err) => {
            mirrorAssetsPromises.delete(num);
            throw err;
        });
        mirrorAssetsPromises.set(num, p);
    }
    return mirrorAssetsPromises.get(num);
}

function mountPixiRoot(root) {
    if (!window.cameraContainer) return;
    const maskIdx = window.cameraMask
        ? window.cameraContainer.children.indexOf(window.cameraMask)
        : -1;
    if (maskIdx >= 0) {
        window.cameraContainer.addChildAt(root, maskIdx);
    } else {
        window.cameraContainer.addChild(root);
    }
}

function destroyScene() {
    if (viewportSyncHandler) {
        window.removeEventListener('mrv2:viewportChange', viewportSyncHandler);
        viewportSyncHandler = null;
    }
    if (sceneTicker && window.app?.ticker) {
        window.app.ticker.remove(sceneTicker);
    }
    sceneTicker = null;
    soulVesselArmature = null;
    mirrorArmatures = [];
    if (sceneRoot) {
        try { sceneRoot.parent?.removeChild(sceneRoot); } catch {}
        try { sceneRoot.destroy({ children: true, texture: false, baseTexture: false }); } catch {}
        sceneRoot = null;
    }
}

function syncHitLayer(hitLayer, layout) {
    if (!hitLayer) return;
    for (const m of layout.mirrors) {
        const btn = hitLayer.querySelector(`.mirrorHit[data-num="${m.num}"]`);
        if (!btn) continue;
        btn.style.left = `${m.x}px`;
        btn.style.top = `${m.y}px`;
        btn.style.width = `${Math.round(112 * m.scale)}px`;
        btn.style.height = `${Math.round(376 * m.scale)}px`;
    }
}

function setVesselSignFrame(armature, assets, count) {
    if (!armature || !assets) return;
    const clamped = Math.max(0, Math.min(8, Number(count) || 0));
    const padded = String(clamped).padStart(2, '0');
    const frameName = `PuellaHistoria_soulvessel_divination_signs_${padded}.png`;
    const tex = assets.textures?.[frameName];
    if (tex && typeof armature.setBoneDisplayTexture === 'function') {
        armature.setBoneDisplayTexture('soulvessel_divination_signs', tex, 0);
    }
}

function playRippleTransition(onComplete) {
    const existing = document.getElementById('phRippleOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'phRippleOverlay';
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        overlay.style.left = `${camera.x}px`;
        overlay.style.top = `${camera.y}px`;
        overlay.style.width = `${vp.viewW * scale}px`;
        overlay.style.height = `${vp.viewH * scale}px`;
    } else {
        overlay.style.inset = '0';
    }

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    const ul = document.createElement('ul');
    for (let i = 0; i <= 7; i++) {
        const li = document.createElement('li');
        li.className = `ripple${i}`;
        ul.appendChild(li);
    }
    wrap.appendChild(ul);
    overlay.appendChild(wrap);
    document.body.appendChild(overlay);

    setTimeout(() => {
        startSe(PH_RIPPLE_SE, { trackAsSfx: true });
    }, 10);

    let finished = false;
    const finish = () => {
        if (finished) return;
        finished = true;
        stopSfx();
        if (typeof onComplete === 'function') onComplete();
        setTimeout(() => overlay.remove(), 100);
    };

    const r7 = ul.querySelector('.ripple7');
    r7?.addEventListener('animationend', finish, { once: true });
    // Safety fallback if animationend doesn't fire (e.g. backgrounded tab)
    setTimeout(finish, 3200);
}

function updateBadges(root, catalog) {
    const cleared = getClearedBattleIds();
    const commonBadge = root.querySelector('#toPuellaHistoriaCommonStoryButtonWrap .badgeCount');
    if (commonBadge) {
        const remaining = (catalog.commonStory?.battles || []).filter((b) => !cleared.has(Number(b.id))).length;
        commonBadge.textContent = remaining > 0 ? String(remaining) : '';
        commonBadge.classList.toggle('display', remaining > 0);
    }
    const pillarUnlocked = isPuellaHistoriaPillarUnlocked(catalog, cleared);
    const lastBtn = root.querySelector('#toPuellaHistoriaLastBattleButton');
    lastBtn?.classList.toggle('gray', !pillarUnlocked);
    const lastBadge = root.querySelector('#toPuellaHistoriaLastBattleButtonWrap .badgeCount');
    if (lastBadge) {
        const remaining = pillarUnlocked
            ? (catalog.lastBattle?.points || []).filter((p) => !cleared.has(Number(1041000 + p.battleNo))).length
            : 0;
        lastBadge.textContent = remaining > 0 ? String(remaining) : '';
        lastBadge.classList.toggle('display', remaining > 0);
    }
}

async function mountHubScene(root, catalog, token) {
    destroyScene();
    if (!window.cameraContainer || !window.app?.ticker) return;

    const imageNativeBase = await getImageNativeBase();
    if (token !== routeToken) return;

    const [svAssets, ...mAssets] = await Promise.all([
        getSoulVesselAssets(imageNativeBase).catch((err) => {
            console.warn('[puella-historia-top] Soul Vessel failed to load:', err);
            return null;
        }),
        ...[1, 2, 3, 4, 5, 6].map((num) =>
            getMirrorAssets(imageNativeBase, num).catch((err) => {
                console.warn(`[puella-historia-top] Mirror ${num} failed to load:`, err);
                return null;
            })
        ),
    ]);
    if (token !== routeToken) return;

    const rootContainer = new PIXI.Container();
    rootContainer.name = 'puellaHistoriaPixiRoot';
    rootContainer.sortableChildren = true;
    mountPixiRoot(rootContainer);
    sceneRoot = rootContainer;

    const layout = computeLayout(getViewH());

    if (svAssets) {
        const sv = new CocosStudioArmature(svAssets.json, svAssets.textures, svAssets.particles);
        sv.position.set(layout.soul.x, layout.soul.y);
        sv.scale.set(layout.soul.scale);
        sv.zIndex = 0;
        sv.play('idle', true);
        setVesselSignFrame(sv, svAssets, 8);
        sv.update(0);
        rootContainer.addChild(sv);
        soulVesselArmature = sv;
    }

    mirrorArmatures = [];
    for (let i = 0; i < 6; i++) {
        const assets = mAssets[i];
        const mLayout = layout.mirrors[i];
        if (!assets) {
            mirrorArmatures.push(null);
            continue;
        }
        const mArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        mArm.position.set(mLayout.x, mLayout.y);
        mArm.scale.set(mLayout.scale);
        mArm.zIndex = 0;
        // Atlas entries are placeholders (clear_event is flat solid-color, logo_event is 1x1 transparent);
        // swap in standalone PNGs and reset anchor to (0.5, 0.5) to match Cocos Skin defaults.
        if (assets.clearTex) {
            mArm.setBoneDisplayTexture('clear_event', assets.clearTex, 0);
            const clearDisp = mArm.bones?.clear_event?.displays?.[0];
            if (clearDisp?.anchor) clearDisp.anchor.set(0.5, 0.5);
        }
        if (assets.logoTex) {
            mArm.setBoneDisplayTexture('logo_event', assets.logoTex, 0);
            const logoDisp = mArm.bones?.logo_event?.displays?.[0];
            if (logoDisp?.anchor) logoDisp.anchor.set(0.5, 0.5);
        }
        mArm.play('after_event_clear', false);
        mArm.update(0);
        rootContainer.addChild(mArm);
        mirrorArmatures.push(mArm);
    }

    const hitLayer = root.querySelector('#mirrorHitLayer');
    if (hitLayer) {
        hitLayer.innerHTML = '';
        for (const m of layout.mirrors) {
            const btn = document.createElement('div');
            btn.className = 'mirrorHit se_decide';
            btn.dataset.num = String(m.num);
            hitLayer.appendChild(btn);
        }
        syncHitLayer(hitLayer, layout);
    }

    viewportSyncHandler = () => {
        if (!sceneRoot) return;
        const nextLayout = computeLayout(getViewH());
        if (soulVesselArmature) {
            soulVesselArmature.position.set(nextLayout.soul.x, nextLayout.soul.y);
            soulVesselArmature.scale.set(nextLayout.soul.scale);
        }
        mirrorArmatures.forEach((mArm, idx) => {
            if (!mArm) return;
            const ml = nextLayout.mirrors[idx];
            mArm.position.set(ml.x, ml.y);
            mArm.scale.set(ml.scale);
        });
        syncHitLayer(root.querySelector('#mirrorHitLayer'), nextLayout);
    };
    window.addEventListener('mrv2:viewportChange', viewportSyncHandler);

    sceneTicker = (delta) => {
        const dt = delta / 60;
        soulVesselArmature?.update?.(dt);
        for (const mArm of mirrorArmatures) {
            mArm?.update?.(dt);
        }
    };
    window.app.ticker.add(sceneTicker);
}

function bindEvents(root, catalog, signal) {
    let pressed = null;
    const clearTouch = () => {
        if (pressed) {
            pressed.classList.remove('touch');
            pressed = null;
        }
    };
    root.addEventListener('pointerdown', (e) => {
        const te = e.target.closest('.TE');
        if (!te || te.classList.contains('off')) return;
        clearTouch();
        pressed = te;
        te.classList.add('touch');
    }, { signal });
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
    signal.addEventListener('abort', clearTouch);

    // Mirror click -> OverviewPopup -> Ripple -> QuestBattleSelect
    const hitLayer = root.querySelector('#mirrorHitLayer');
    hitLayer?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const hit = e.target.closest('.mirrorHit[data-num]');
        if (!hit) return;
        const num = Number(hit.dataset.num);
        const era = (catalog.eras || []).find((er) => Number(er.num) === num);
        if (!era) return;
        const imgUrl = magicaUrl(`resource/image_web/${era.overview?.img || `page/quest/puellaHistoria/top/synopsis_s_0${num}.png`}`);
        openPuellaHistoriaOverviewPopup({
            title: era.overview?.title || era.title,
            text: era.overview?.text || '',
            img: imgUrl,
            decideText: 'Enter Era',
            onDecide: () => {
                playRippleTransition(() => {
                    window.location.hash = `#/QuestBattleSelect/${era.sectionId}`;
                });
            },
        });
    }, { signal });

    // Present Day Kamihama button
    root.querySelector('#toPuellaHistoriaCommonStoryButton')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        window.location.hash = `#/QuestBattleSelect/${catalog.commonStory.sectionId}`;
    }, { signal });

    // Pillar of Tomorrow button (locked until Present Day Kamihama is fully cleared)
    root.querySelector('#toPuellaHistoriaLastBattleButton')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        if (!isPuellaHistoriaPillarUnlocked(catalog)) {
            openStoryNoticePopup({
                title: PILLAR_LOCK_TITLE,
                message: PILLAR_LOCK_MESSAGE,
                buttonLabel: 'Close',
                className: 'puellaHistoriaOpenStoryPop',
                buttonClass: 'b_puellaHistoria',
                allowHtml: true
            });
            return;
        }
        window.location.hash = '#/PuellaHistoriaSingleRaid';
    }, { signal });

    // Bottom Quest Tab Bar
    root.querySelector('#questLinkBtnWrap')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-href]');
        if (!li) return;
        const href = li.dataset.href;
        if (href === '#/MainQuest' || href === '#/SubQuest' || href === '#/CharaQuest' || href === '#/EventQuest') {
            window.location.hash = href;
        }
    }, { signal });
}

export async function enterPuellaHistoriaTop({ fromRoute = null, releaseOutgoing, onReadyChrome, onReveal } = {}) {
    const token = ++routeToken;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }

    setBgWebcamVideo(null);
    setBgPortrait(false);

    const root = document.getElementById('PuellaHistoriaTop');
    if (!root) return;

    const minConnectMs = fromRoute ? 180 : 0;
    const connectStart = performance.now();

    const [{ catalog }] = await Promise.all([
        loadPuellaHistoriaCatalog(),
        preloadBg(PH_TOP_BG).catch((err) => console.warn('[puella-historia-top] BG preload failed:', err)),
        prepareBgm(PH_TOP_BGM).catch(() => {}),
        preloadSe(PH_RIPPLE_SE),
    ]);
    if (token !== routeToken) return;

    if (typeof releaseOutgoing === 'function') {
        releaseOutgoing();
    }
    clearStageModels();

    const elapsed = performance.now() - connectStart;
    if (elapsed < minConnectMs) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    await changeBg(PH_TOP_BG, {
        visible: true,
        autoplay: true,
        crossfadeMs: 280,
        waitForCrossfade: true,
    }).catch((err) => console.warn('[puella-historia-top] BG failed:', err));
    if (token !== routeToken) return;

    startBgm(PH_TOP_BGM, { autoplay: true, crossfadeMs: 1500 }).catch(() => {});

    // First-time prologue auto-play (matching Top.js localStorage flag)
    let watchedPrologue = false;
    try { watchedPrologue = localStorage.getItem(STORAGE_PROLOGUE_KEY) === 'true'; } catch {}
    if (!watchedPrologue && catalog.prologueStoryId) {
        try { localStorage.setItem(STORAGE_PROLOGUE_KEY, 'true'); } catch {}
        document.body.classList.remove('connecting');
        try {
            await stopBgm({ fadeMs: 200 });
            await playStory([catalog.prologueStoryId], { allowSave: false });
        } catch (err) {
            console.warn('[puella-historia-top] Prologue skipped/failed:', err);
        }
        if (token !== routeToken) return;
        startBgm(PH_TOP_BGM, { autoplay: true, crossfadeMs: 1500 }).catch(() => {});
        await changeBg(PH_TOP_BG, { visible: true, autoplay: true, crossfadeMs: 0 }).catch(() => {});
    }

    updateBadges(root, catalog);
    await mountHubScene(root, catalog, token);
    if (token !== routeToken) return;

    activeController = new AbortController();
    bindEvents(root, catalog, activeController.signal);

    if (typeof onReadyChrome === 'function') onReadyChrome();
    if (typeof onReveal === 'function') await onReveal();
    if (token !== routeToken) return;

    prefetchBg([PH_COMMON_BG]).catch(() => {});
}

export function leavePuellaHistoriaTop() {
    routeToken++;
    prefetchBg([]);
    closeStoryPopup();
    if (isStoryPlaying()) stopStoryPlayer();
    destroyScene();
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}
