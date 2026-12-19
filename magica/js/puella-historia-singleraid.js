// magica/js/puella-historia-singleraid.js — Pillar of Tomorrow (#/PuellaHistoriaSingleRaid).
// Renders evt_raid_map_ph00.png (2048x2048), evt_raid_anime_map_ph vortex/magic-circle overlay,
// and evt_raid_anime_ph animated BOSS / LAST nodes with slide-in BattleInfo drawer.

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { magicaUrl } from './paths.js';
import { getImageNativeBase, removeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe, stopBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { loadStoryArmatureAssets } from './story/story-loader.js';
import { playStory, stopStoryPlayer, isStoryPlaying } from './story/story-player.js';
import { openStoryNoticePopup, closeStoryPopup } from './popups.js';
import {
    getClearedBattleIds,
    markBattleCleared,
    resolveRewardIconSrc
} from './main-quest.js';
import { loadPuellaHistoriaCatalog } from './puella-historia-top.js';

const WORLD_W = 1024;
const DEFAULT_VIEW_H = 576;
const MAP_SIZE = 2048;
const MIN_SCALE_PCT = 60;
const MAX_SCALE_PCT = 100;
const SCALE_STEP_PCT = 5;
const TAP_RADIUS = 72;
const DRAG_THRESHOLD = 8;
const STORAGE_OPENING_KEY = 'watchPuellaHistoriaLastOpening';

let assetsPromise = null;
let savedScalePct = 80;
let activeSession = null;
let routeToken = 0;

function getViewH() {
    return window.VIEWPORT?.viewH || DEFAULT_VIEW_H;
}

function getStageScale() {
    return window.cameraContainer?.scale?.x || 1;
}

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function createTrimmedSprite(assets, frameName, anchorX = 0.5, anchorY = 0.5) {
    const tex = assets?.textures?.[frameName];
    if (!tex) return null;
    const sprite = new PIXI.Sprite(tex);
    const meta = assets?.frameMeta?.[frameName];
    const w = tex.orig?.width || tex.width || 1;
    const h = tex.orig?.height || tex.height || 1;
    if (meta) {
        const origW = meta.originalWidth ?? w;
        const origH = meta.originalHeight ?? h;
        const offX = meta.offsetX ?? 0;
        const offY = meta.offsetY ?? 0;
        const trimX = (origW - w) / 2 + offX;
        const trimY = (origH - h) / 2 - offY;
        sprite.anchor.set(
            (anchorX * origW - trimX) / w,
            (anchorY * origH - trimY) / h
        );
    } else {
        sprite.anchor.set(anchorX, anchorY);
    }
    return sprite;
}

async function loadImageTexture(url) {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} for ${url}`);
    const blob = await resp.blob();
    const blobUrl = URL.createObjectURL(blob);
    const tex = PIXI.Texture.from(blobUrl);
    if (!tex.baseTexture.valid) {
        await new Promise((resolve, reject) => {
            tex.baseTexture.once('loaded', resolve);
            tex.baseTexture.once('error', () => reject(new Error(`Failed to decode ${url}`)));
        });
    }
    return tex;
}

function loadRaidAssets() {
    if (!assetsPromise) {
        assetsPromise = (async () => {
            const base = await getImageNativeBase();
            const dir = `${base}/scene/event`;
            const [mapTexture, mapFxAssets, uiAssets] = await Promise.all([
                loadImageTexture(`${dir}/evt_raid_map_ph00.png`),
                loadStoryArmatureAssets(`${dir}/evt_raid_anime_map_ph.ExportJson.gz`, null).catch(() => null),
                loadStoryArmatureAssets(`${dir}/evt_raid_anime_ph.ExportJson.gz`, null).catch(() => null),
            ]);
            return { mapTexture, mapFxAssets, uiAssets };
        })().catch((err) => {
            assetsPromise = null;
            throw err;
        });
    }
    return assetsPromise;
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

function battleIdForPoint(pt) {
    return 1041000 + Number(pt.battleNo);
}

function buildNodeDisplay(uiAssets, pt, isCleared, armatures, pulseSprites) {
    const group = new PIXI.Container();
    group.sortableChildren = true;
    group.position.set(pt.x, pt.y);
    group.zIndex = pt.iconType === 'LAST' ? 24 : 20;

    if (uiAssets) {
        const applyMovScale = (arm, movName) => {
            const mov = uiAssets.json?.animation_data?.[0]?.mov_data?.find((m) => m && m.name === movName);
            const sc = Number(mov?.sc);
            if (Number.isFinite(sc) && sc > 0) arm.animationScale = sc;
        };

        try {
            const arm = new CocosStudioArmature(uiAssets.json, uiAssets.textures, uiAssets.particles);
            const movName = pt.iconType === 'LAST' ? 'last_icon' : 'boss_icon';
            arm.play(movName, true);
            applyMovScale(arm, movName);
            arm.update(0);
            group.addChild(arm);
            armatures.push(arm);
        } catch (err) {
            console.warn('[puella-historia-singleraid] Node armature failed:', pt.pointId, err);
        }

        if (pt.iconType !== 'LAST') {
            const numFrame = `evt_raid_num_${pt.dayId}.png`;
            const numSp = createTrimmedSprite(uiAssets, numFrame, 0.5, 0.5);
            if (numSp) {
                numSp.position.set(0, -2);
                group.addChild(numSp);
            }
        }

        if (isCleared) {
            const baseStarY = pt.iconType === 'LAST' ? 76 : 44;
            const starOffsets = [
                { x: -24, y: baseStarY - 4 },
                { x: 0, y: baseStarY + 2 },
                { x: 24, y: baseStarY - 4 },
            ];
            for (const off of starOffsets) {
                const star = createTrimmedSprite(uiAssets, 'evt_raid_icon_clear.png', 0.5, 0.5);
                if (star) {
                    star.position.set(off.x, off.y);
                    group.addChild(star);
                }
            }
            if (pt.iconType === 'LAST') {
                try {
                    const clearArm = new CocosStudioArmature(uiAssets.json, uiAssets.textures, uiAssets.particles);
                    clearArm.play('clear', true);
                    applyMovScale(clearArm, 'clear');
                    clearArm.position.set(0, 14);
                    clearArm.zIndex = 26;
                    clearArm.update(0);
                    group.addChild(clearArm);
                    armatures.push(clearArm);
                } catch (err) {
                    console.warn('[puella-historia-singleraid] Clear text armature failed:', err);
                }
            }
        } else {
            const badgeY = pt.iconType === 'LAST' ? 76 : 44;
            const badge = createTrimmedSprite(uiAssets, 'evt_raid_icon_new.png', 0.5, 0.5);
            if (badge) {
                badge.position.set(0, badgeY);
                group.addChild(badge);
            }
            const glow = createTrimmedSprite(uiAssets, 'evt_raid_icon_new.png', 0.5, 0.5);
            if (glow) {
                glow.position.set(0, badgeY);
                glow.blendMode = PIXI.BLEND_MODES.ADD;
                glow.alpha = 0;
                group.addChild(glow);
                pulseSprites.push(glow);
            }
        }
    }

    return group;
}

function populateBattleInfoDrawer(drawer, pt, missionStrings, isCleared) {
    if (!drawer || !pt) return;
    const titleEl = drawer.querySelector('.title');
    if (titleEl) titleEl.textContent = `BATTLE ${pt.battleNo}`;
    const subEl = drawer.querySelector('.storySubTitle');
    if (subEl) subEl.textContent = pt.title || '';
    const diffEl = drawer.querySelector('.diffVal');
    if (diffEl) diffEl.textContent = String(pt.diff ?? '-');
    const apEl = drawer.querySelector('.apVal');
    if (apEl) apEl.textContent = String(pt.ap ?? 10);

    const tTitle = drawer.querySelector('.treasure .title');
    if (tTitle) tTitle.classList.toggle('clear', isCleared);
    const tImg = drawer.querySelector('.treasure img');
    if (tImg) {
        tImg.className = isCleared && pt.rc ? 'itemImg' : 'treasureImg';
        tImg.src = resolveRewardIconSrc(pt.rc, 'bronze_close', isCleared);
        tImg.onerror = () => {
            tImg.onerror = null;
            tImg.className = 'treasureImg';
            tImg.src = magicaUrl('resource/image_web/common/treasure/bronze_close.png');
        };
    }

    const missionList = drawer.querySelector('.missionDetailSec');
    if (missionList) {
        missionList.innerHTML = '';
        const ids = Array.isArray(pt.missions) ? pt.missions : [];
        for (let i = 0; i < 3; i++) {
            const li = document.createElement('li');
            if (isCleared) li.className = 'cleared';
            li.textContent = missionStrings[ids[i]] || '-';
            missionList.appendChild(li);
        }
    }
}

export async function enterPuellaHistoriaSingleRaid({ fromRoute = null, releaseOutgoing, onRevealChrome } = {}) {
    leavePuellaHistoriaSingleRaid();
    const token = ++routeToken;

    const rootEl = document.getElementById('PuellaHistoriaSingleRaid');
    if (!rootEl) return;

    setBgWebcamVideo(null);
    setBgPortrait(false);

    const minConnectMs = fromRoute ? 160 : 0;
    const connectStart = performance.now();

    const [{ catalog }, bundle] = await Promise.all([
        loadPuellaHistoriaCatalog(),
        loadRaidAssets().catch((err) => {
            console.error('[puella-historia-singleraid] Asset load failed:', err);
            return null;
        }),
    ]);
    if (token !== routeToken) return;

    const lastBattle = catalog.lastBattle;
    const bgmFile = lastBattle?.bgm || 'bgm22_battle07_hca.hca';

    // Play opening story 519810-0 once on first entry (matching lastBattle/SingleRaid.js)
    let watchedOpening = false;
    try { watchedOpening = localStorage.getItem(STORAGE_OPENING_KEY) === 'true'; } catch {}
    if (!watchedOpening && lastBattle?.openingStoryId) {
        try { localStorage.setItem(STORAGE_OPENING_KEY, 'true'); } catch {}
        document.body.classList.remove('connecting');
        releaseOutgoing?.();
        clearStageModels();
        try {
            await stopBgm({ fadeMs: 200 });
            await playStory([lastBattle.openingStoryId], { allowSave: false });
        } catch (err) {
            console.warn('[puella-historia-singleraid] Opening story skipped/failed:', err);
        }
        if (token !== routeToken) return;
    }

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    releaseOutgoing?.();
    clearStageModels();
    await removeBg();
    if (token !== routeToken) return;

    startBgm(bgmFile, { autoplay: true, crossfadeMs: 900 }).catch(() => {});

    const pixiRoot = new PIXI.Container();
    pixiRoot.name = 'puellaHistoriaSingleRaidRoot';
    pixiRoot.visible = false;
    mountPixiRoot(pixiRoot);

    const backdrop = new PIXI.Graphics();
    backdrop.beginFill(0x000000);
    backdrop.drawRect(0, 0, WORLD_W, getViewH());
    backdrop.endFill();
    pixiRoot.addChild(backdrop);

    const mapContainer = new PIXI.Container();
    mapContainer.sortableChildren = true;
    pixiRoot.addChild(mapContainer);

    const armatures = [];
    const pulseSprites = [];
    const nodeGroups = new Map();

    if (bundle?.mapTexture) {
        const bgSprite = new PIXI.Sprite(bundle.mapTexture);
        bgSprite.position.set(0, 0);
        bgSprite.zIndex = 1;
        mapContainer.addChild(bgSprite);
    }

    // Huge animated black-hole/witch/magic circle vortex overlay centered on 2048x2048 map
    if (bundle?.mapFxAssets) {
        try {
            const mapFx = new CocosStudioArmature(
                bundle.mapFxAssets.json,
                bundle.mapFxAssets.textures,
                bundle.mapFxAssets.particles
            );
            mapFx.position.set(MAP_SIZE * 0.5, MAP_SIZE * 0.5);
            mapFx.zIndex = 5;
            mapFx.play('action', true);
            const mov = bundle.mapFxAssets.json?.animation_data?.[0]?.mov_data?.find((m) => m && m.name === 'action');
            if (Number.isFinite(Number(mov?.sc)) && Number(mov.sc) > 0) {
                mapFx.animationScale = Number(mov.sc);
            }
            mapFx.update(0);
            mapContainer.addChild(mapFx);
            armatures.push(mapFx);
        } catch (err) {
            console.warn('[puella-historia-singleraid] Map FX overlay failed:', err);
        }
    }

    const points = Array.isArray(lastBattle?.points) ? lastBattle.points : [];

    // Sequential connecting lines between points
    const lineTex = bundle?.uiAssets?.textures?.['evt_raid_line.png'];
    if (lineTex && points.length > 1) {
        const lineW = lineTex.orig?.width || lineTex.width || 256;
        for (let i = 0; i < points.length - 1; i++) {
            const a = points[i];
            const b = points[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 1) continue;
            const line = new PIXI.Sprite(lineTex);
            line.anchor.set(0.5, 0.5);
            line.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5);
            line.scale.x = dist / lineW;
            line.rotation = Math.atan2(dy, dx);
            line.zIndex = 10;
            mapContainer.addChild(line);
        }
    }

    const rebuildNodes = () => {
        for (const [, g] of nodeGroups) {
            try { g.parent?.removeChild(g); } catch {}
            try { g.destroy({ children: true, texture: false, baseTexture: false }); } catch {}
        }
        nodeGroups.clear();
        // Keep only the mapFx armature (index 0 if present)
        const mapFxCount = bundle?.mapFxAssets ? 1 : 0;
        armatures.length = Math.min(armatures.length, mapFxCount);
        pulseSprites.length = 0;

        const cleared = getClearedBattleIds();
        for (const pt of points) {
            const g = buildNodeDisplay(bundle?.uiAssets, pt, cleared.has(battleIdForPoint(pt)), armatures, pulseSprites);
            mapContainer.addChild(g);
            nodeGroups.set(pt.pointId, g);
        }
    };
    rebuildNodes();

    // Pan/zoom state (clamped cleanly inside 2048x2048 tile)
    let scalePct = savedScalePct;
    let camX = 0;
    let camY = 0;

    const getScale = () => scalePct / 100;
    const clampCamera = () => {
        const s = getScale();
        const vh = getViewH();
        const scaledW = MAP_SIZE * s;
        const scaledH = MAP_SIZE * s;
        const minX = Math.min(0, WORLD_W - scaledW);
        const maxX = scaledW < WORLD_W ? (WORLD_W - scaledW) * 0.5 : 0;
        const minY = Math.min(0, vh - scaledH);
        const maxY = scaledH < vh ? (vh - scaledH) * 0.5 : 0;
        camX = Math.max(minX, Math.min(maxX, camX));
        camY = Math.max(minY, Math.min(maxY, camY));
        mapContainer.scale.set(s);
        mapContainer.position.set(camX, camY);
    };

    const centerOnPoint = (pt) => {
        const s = getScale();
        const vh = getViewH();
        camX = WORLD_W * 0.5 - pt.x * s;
        camY = vh * 0.5 - pt.y * s;
        clampCamera();
    };

    const plusBtn = rootEl.querySelector('#scaleChangePlus');
    const minusBtn = rootEl.querySelector('#scaleChangeMinus');
    const syncScaleButtons = () => {
        plusBtn?.classList.toggle('off', scalePct >= MAX_SCALE_PCT);
        minusBtn?.classList.toggle('off', scalePct <= MIN_SCALE_PCT);
    };

    const setScalePct = (next) => {
        const clamped = Math.max(MIN_SCALE_PCT, Math.min(MAX_SCALE_PCT, next));
        if (clamped === scalePct) return;
        const vh = getViewH();
        const prevS = getScale();
        const centerMapX = (WORLD_W * 0.5 - camX) / prevS;
        const centerMapY = (vh * 0.5 - camY) / prevS;
        scalePct = clamped;
        savedScalePct = scalePct;
        const nextS = getScale();
        camX = WORLD_W * 0.5 - centerMapX * nextS;
        camY = vh * 0.5 - centerMapY * nextS;
        clampCamera();
        syncScaleButtons();
    };

    // Focus initially between the vortex and active node cluster
    const initialFocus = points[points.length - 1] || { x: 1024, y: 1120 };
    centerOnPoint({ x: 1024, y: (initialFocus.y + 1320) * 0.5 });
    syncScaleButtons();

    let pulseTime = 0;
    const tickerFn = (delta) => {
        const dt = (window.app?.ticker?.elapsedMS || (delta * 16.67)) / 1000;
        pulseTime += dt;
        const pulse = 0.5 + 0.5 * Math.sin(pulseTime * 4.5);
        for (const sp of pulseSprites) {
            sp.alpha = pulse * 0.55;
        }
        for (const arm of armatures) {
            try { arm.update(dt); } catch {}
        }
    };
    window.app?.ticker?.add(tickerFn);

    const onViewportChange = () => {
        backdrop.clear();
        backdrop.beginFill(0x000000);
        backdrop.drawRect(0, 0, WORLD_W, getViewH());
        backdrop.endFill();
        clampCamera();
    };
    window.addEventListener('mrv2:viewportChange', onViewportChange);

    const controller = new AbortController();
    const { signal } = controller;
    activeSession = {
        pixiRoot,
        tickerFn,
        onViewportChange,
        controller,
    };

    // BattleInfo drawer state
    const drawer = rootEl.querySelector('#battleInfoSec');
    let selectedPoint = null;
    const closeDrawer = () => {
        if (!drawer || !selectedPoint) return;
        selectedPoint = null;
        drawer.classList.remove('show');
        drawer.classList.add('hide');
        startSe(1003);
    };
    drawer?.addEventListener('animationend', () => {
        if (drawer.classList.contains('hide')) {
            drawer.classList.remove('hide');
        }
    }, { signal });

    const openDrawerForPoint = (pt) => {
        if (!drawer || !pt) return;
        selectedPoint = pt;
        const cleared = getClearedBattleIds().has(battleIdForPoint(pt));
        populateBattleInfoDrawer(drawer, pt, catalog.missions || [], cleared);
        drawer.classList.remove('hide');
        void drawer.offsetWidth;
        drawer.classList.add('show');
        startSe(1002);
    };

    // Map drag & node tap
    const mapWrap = rootEl.querySelector('#mapWrap');
    let dragging = false;
    let moved = false;
    let startClientX = 0;
    let startClientY = 0;
    let startCamX = 0;
    let startCamY = 0;

    mapWrap?.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        startClientX = e.clientX;
        startClientY = e.clientY;
        startCamX = camX;
        startCamY = camY;
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const stScale = getStageScale();
        const dx = (e.clientX - startClientX) / stScale;
        const dy = (e.clientY - startClientY) / stScale;
        if (!moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) moved = true;
        if (moved) {
            camX = startCamX + dx;
            camY = startCamY + dy;
            clampCamera();
        }
    }, { signal });

    window.addEventListener('pointerup', (e) => {
        if (!dragging) return;
        dragging = false;
        if (moved) return;

        // Convert pointer to map local coords
        const rect = mapWrap?.getBoundingClientRect();
        if (!rect) return;
        const stScale = getStageScale();
        const stageX = (e.clientX - rect.left) / stScale;
        const stageY = (e.clientY - rect.top) / stScale;
        const s = getScale();
        const mapX = (stageX - camX) / s;
        const mapY = (stageY - camY) / s;

        let hit = null;
        let bestDist = TAP_RADIUS;
        for (const pt of points) {
            const d = Math.hypot(mapX - pt.x, mapY - pt.y);
            const r = pt.iconType === 'LAST' ? TAP_RADIUS * 1.45 : TAP_RADIUS;
            if (d <= r && d < bestDist + 40) {
                bestDist = d;
                hit = pt;
            }
        }

        if (hit) {
            if (selectedPoint?.pointId === hit.pointId) {
                closeDrawer();
            } else {
                openDrawerForPoint(hit);
            }
        } else if (selectedPoint) {
            closeDrawer();
        }
    }, { signal });

    mapWrap?.addEventListener('wheel', (e) => {
        e.preventDefault();
        setScalePct(scalePct + (e.deltaY < 0 ? SCALE_STEP_PCT : -SCALE_STEP_PCT));
    }, { passive: false, signal });

    plusBtn?.addEventListener('click', () => setScalePct(scalePct + SCALE_STEP_PCT), { signal });
    minusBtn?.addEventListener('click', () => setScalePct(scalePct - SCALE_STEP_PCT), { signal });

    // Touch feedback
    let pressed = null;
    const clearTouch = () => {
        if (pressed) {
            pressed.classList.remove('touch');
            pressed = null;
        }
    };
    rootEl.addEventListener('pointerdown', (e) => {
        const te = e.target.closest('.TE');
        if (!te || te.classList.contains('off')) return;
        clearTouch();
        pressed = te;
        te.classList.add('touch');
    }, { signal });
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
    signal.addEventListener('abort', clearTouch);

    // Drawer action button -> play Pillar of Tomorrow story for this node
    drawer?.querySelector('.battleBtn')?.addEventListener('click', async () => {
        if (!selectedPoint || isStoryPlaying()) return;
        const pt = selectedPoint;
        const stories = Array.isArray(pt.stories) ? pt.stories.filter(Boolean) : [];
        if (stories.length === 0) {
            openStoryNoticePopup({
                title: `BATTLE ${pt.battleNo}`,
                message: 'No story scene is attached to this node.'
            });
            return;
        }
        try {
            await playStory(stories, {
                title: `Pillar of Tomorrow (${pt.title})`,
                allowSave: false,
            });
            if (token !== routeToken) return;
            markBattleCleared(battleIdForPoint(pt));
            rebuildNodes();
            populateBattleInfoDrawer(drawer, pt, catalog.missions || [], true);
            startBgm(bgmFile, { autoplay: true }).catch(() => {});
        } catch (err) {
            console.warn('[puella-historia-singleraid] Story playback failed:', stories, err);
            if (token === routeToken) {
                startBgm(bgmFile, { autoplay: true }).catch(() => {});
                openStoryNoticePopup({
                    title: 'Story Unavailable',
                    message: 'Could not load this story scenario.'
                });
            }
        }
    }, { signal });

    pixiRoot.visible = true;
    if (typeof onRevealChrome === 'function') {
        await onRevealChrome();
    }
}

export function leavePuellaHistoriaSingleRaid() {
    routeToken++;
    closeStoryPopup();
    if (isStoryPlaying()) stopStoryPlayer();
    if (activeSession) {
        activeSession.controller.abort();
        window.removeEventListener('mrv2:viewportChange', activeSession.onViewportChange);
        if (window.app?.ticker) window.app.ticker.remove(activeSession.tickerFn);
        try { activeSession.pixiRoot.parent?.removeChild(activeSession.pixiRoot); } catch {}
        try { activeSession.pixiRoot.destroy({ children: true, texture: false, baseTexture: false }); } catch {}
        activeSession = null;
    }
    const drawer = document.querySelector('#PuellaHistoriaSingleRaid #battleInfoSec');
    drawer?.classList.remove('show', 'hide');
}
