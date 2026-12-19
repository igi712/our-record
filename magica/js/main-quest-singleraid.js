// magica/js/main-quest-singleraid.js — Main Story SingleRaid map screen (#/MainQuestSingleRaid/<chapterId>).
// Implements native EventSingleRaidSceneLayer / SingleRaidView / SingleRaidBase in PIXI + DOM overlay.

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { getImageNativeBase, removeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { MiniCharArmature, loadMiniCharaAssets } from './engine/mini-chara.js';
import { EN_DOWNLOAD_RESOURCE_BASE, loadStoryArmatureAssets } from './story/story-loader.js';
import {
    QUEST_BGM,
    loadMainQuestCatalog,
    getMainQuestMode,
    getClearedBattleIds,
    getBattlesForMode,
    getActiveSpecialChapterId,
    setActiveSpecialChapterId,
    getLastMapPointId,
    setLastMapPointId,
    chapterTitleImageUrl
} from './main-quest.js';

const WORLD_W = 1024;
const DEFAULT_VIEW_H = 576;
const TILE_SIZE = 2048;
const TILE_STRIDE = 2047.5; // Exact 0.5px tile overlap from SingleRaidView::layout
const MIN_SCALE_PCT = 50;
const MAX_SCALE_PCT = 100;
const SCALE_STEP_PCT = 5;
const TAP_RADIUS = 60;
const DRAG_THRESHOLD = 8;

const assetCache = new Map(); // chapterId -> { mapTiles, mapFxAssets, uiAssets }
let savedScalePct = 100;
let activeSession = null;
let routeToken = 0;

function getViewH() {
    return window.VIEWPORT?.viewH || DEFAULT_VIEW_H;
}

function getStageScale() {
    return window.cameraContainer?.scale?.x || 1;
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

async function loadImageTextureWithFallback(primaryUrl, fallbackUrl) {
    const urls = fallbackUrl && fallbackUrl !== primaryUrl ? [primaryUrl, fallbackUrl] : [primaryUrl];
    for (const url of urls) {
        try {
            const resp = await fetch(url);
            if (!resp.ok) continue;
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
        } catch {}
    }
    throw new Error(`Failed to load map tile: ${primaryUrl}`);
}

async function loadSingleRaidAssets(chapterId, mapWidth, mapHeight) {
    const key = Number(chapterId);
    if (assetCache.has(key)) return assetCache.get(key);

    const imageNativeBase = await getImageNativeBase();
    const enEventDir = `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/scene/event`;
    const jpEventDir = `${imageNativeBase}/scene/event`;

    const tilePromises = [];
    for (let row = 0; row < mapHeight; row++) {
        for (let col = 0; col < mapWidth; col++) {
            const name = `evt_raid_map${key}${row}${col}.png`;
            tilePromises.push(
                loadImageTextureWithFallback(`${enEventDir}/${name}`, `${jpEventDir}/${name}`)
                    .then((texture) => ({ row, col, texture }))
            );
        }
    }

    const uiName = `evt_raid_anime${key}.ExportJson.gz`;
    const mapFxName = `evt_raid_anime_map${key}.ExportJson.gz`;

    const [mapTiles, uiAssets, mapFxAssets] = await Promise.all([
        Promise.all(tilePromises),
        loadStoryArmatureAssets(`${enEventDir}/${uiName}`, null, {
            fallbackExportJsonUrl: `${jpEventDir}/${uiName}`
        }),
        loadStoryArmatureAssets(`${jpEventDir}/${mapFxName}`, null).catch(() => null),
    ]);

    const bundle = { mapTiles, uiAssets, mapFxAssets };
    assetCache.set(key, bundle);
    return bundle;
}

function computeSingleRaidStatus(section, mode, clearedSet) {
    const battles = getBattlesForMode(section, mode);
    if (battles.length === 0) return 'NEW';
    let clearedCount = 0;
    for (const b of battles) {
        if (clearedSet.has(Number(b.id))) clearedCount++;
    }
    if (clearedCount === battles.length) return 'COMPLETE';
    if (clearedCount > 0) return 'CLEAR';
    return 'NEW';
}

function buildSingleRaidNodeDisplay(uiAssets, node, pulseSprites) {
    const group = new PIXI.Container();
    group.position.set(node.x, node.y);
    group.zIndex = 20;

    const baseOrb = createTrimmedSprite(uiAssets, 'evt_raid_point_normal.png', 0.5, 0.5);
    if (baseOrb) group.addChild(baseOrb);

    // Episode number inside the orb (exact SingleRaidBase::setNumber JP ELF offsets:
    // single digit (-13, +1), two-digit tens (-20, +1), ones (-1, +1) in PIXI Y-down;
    // EN evt_raid_point_normal.png bakes "Ep." at bottom-left and digits carry spriteOffset).
    const num = Number(node.storyId) || 1;
    if (num >= 10) {
        const tens = createTrimmedSprite(uiAssets, `be_title_0${Math.floor(num / 10)}.png`, 0.5, 0.5);
        if (tens) {
            tens.position.set(-20, 1);
            group.addChild(tens);
        }
        const ones = createTrimmedSprite(uiAssets, `be_title_0${num % 10}.png`, 0.5, 0.5);
        if (ones) {
            ones.position.set(-1, 1);
            group.addChild(ones);
        }
    } else {
        const ones = createTrimmedSprite(uiAssets, `be_title_0${num}.png`, 0.5, 0.5);
        if (ones) {
            ones.position.set(-13, 1);
            group.addChild(ones);
        }
    }

    // JP fallback suffix ("話"); in EN sheet this frame is trimmed to a tiny blank
    const waMeta = uiAssets?.frameMeta?.['be_title_wa.png'];
    const waTex = uiAssets?.textures?.['be_title_wa.png'];
    if (waTex && (waTex.width > 10 || waTex.height > 10)) {
        const wa = createTrimmedSprite(uiAssets, 'be_title_wa.png', 0.5, 0.5);
        if (wa) {
            wa.position.set(22, 4);
            group.addChild(wa);
        }
    } else if (waMeta && false) {
        // Intentional no-op; EN embeds "Ep." directly in evt_raid_point_normal.png
    }

    // Status badge below the orb
    if (node.status === 'NEW') {
        const badge = createTrimmedSprite(uiAssets, 'evt_raid_icon_new.png', 0.5, 0.5);
        if (badge) {
            badge.position.set(0, 38);
            group.addChild(badge);
        }
        const glow = createTrimmedSprite(uiAssets, 'evt_raid_icon_new.png', 0.5, 0.5);
        if (glow) {
            glow.position.set(0, 38);
            glow.blendMode = PIXI.BLEND_MODES.ADD;
            glow.alpha = 0;
            group.addChild(glow);
            pulseSprites.push(glow);
        }
    } else {
        const frame = node.status === 'COMPLETE'
            ? 'evt_raid_icon_complete.png'
            : 'evt_raid_icon_clear.png';
        const badge = createTrimmedSprite(uiAssets, frame, 0.5, 0.5);
        if (badge) {
            badge.position.set(0, 38);
            group.addChild(badge);
        }
    }

    return group;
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

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function enterMainQuestSingleRaid({ routeHash = '', fromRoute = null, releaseOutgoing, onRevealChrome, onBeforeReveal } = {}) {
    leaveMainQuestSingleRaid();
    const token = ++routeToken;

    const rootEl = document.getElementById('MainQuestSingleRaid');
    if (!rootEl) return;

    const match = /^#\/MainQuestSingleRaid\/(\d+)/.exec(String(routeHash || window.location.hash || ''));
    let chapterId = match ? Number(match[1]) : getActiveSpecialChapterId();
    if (!chapterId) chapterId = 17;
    setActiveSpecialChapterId(chapterId);

    setBgPortrait(false);
    setBgWebcamVideo(null);
    startBgm(QUEST_BGM);

    const minConnectMs = fromRoute ? 160 : 0;
    const connectStart = performance.now();

    const { index } = await loadMainQuestCatalog();
    if (token !== routeToken) return;

    const chapter = index.chapterById.get(chapterId) || index.chapterById.get(17);
    if (!chapter) {
        window.location.hash = '#/MainQuest';
        return;
    }
    chapterId = Number(chapter.chapterId);
    setActiveSpecialChapterId(chapterId);

    const mode = getMainQuestMode();
    const bgEl = rootEl.querySelector('#bg');
    const titleEl = rootEl.querySelector('#title');
    const allClearEl = rootEl.querySelector('.allClear');
    const mapWrap = rootEl.querySelector('#mapWrap');
    const plusBtn = rootEl.querySelector('#scaleChangePlus');
    const minusBtn = rootEl.querySelector('#scaleChangeMinus');
    const resetBtn = rootEl.querySelector('#resetPosition');

    if (bgEl) bgEl.classList.toggle('challengeMode', mode === 'HARD');
    if (titleEl) {
        titleEl.style.background = `url("${chapterTitleImageUrl(chapterId)}") left top no-repeat`;
    }
    if (allClearEl) allClearEl.classList.remove('show');

    const mapWidthTiles = Number(chapter.mapWidth) || 2;
    const mapHeightTiles = Number(chapter.mapHeight) || 1;
    const mapPixelW = mapWidthTiles * TILE_SIZE;
    const mapPixelH = mapHeightTiles * TILE_SIZE;

    const clearedSet = getClearedBattleIds();
    const rawSections = (chapter.sectionList || []).filter((sec) => {
        if (sec.pointX == null || sec.pointY == null) return false;
        if (mode === 'HARD') return getBattlesForMode(sec, 'HARD').length > 0;
        return true;
    });

    // Descending by sectionId (index 0 is latest section, which gets mini characters)
    const descSections = [...rawSections].sort((a, b) => b.sectionId - a.sectionId);
    // Ascending by sectionNo for linear path connections (storyId 1 -> 2 -> ... -> 18)
    const ascSections = [...rawSections].sort((a, b) => (a.sectionNo - b.sectionNo) || (a.sectionId - b.sectionId));

    let bundle;
    try {
        bundle = await loadSingleRaidAssets(chapterId, mapWidthTiles, mapHeightTiles);
    } catch (err) {
        console.error(`[main-quest-singleraid] Failed to load assets for ch.${chapterId}:`, err);
        releaseOutgoing?.();
        clearStageModels();
        if (token === routeToken) {
            if (typeof onRevealChrome === 'function') await onRevealChrome();
            else onBeforeReveal?.();
        }
        return;
    }
    if (token !== routeToken) return;

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    releaseOutgoing?.();
    clearStageModels();
    if (fromRoute === 'QuestBattleSelect') {
        await removeBg();
        if (token !== routeToken) return;
    }

    const pixiRoot = new PIXI.Container();
    pixiRoot.name = 'mainQuestSingleRaidRoot';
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

    // 1. Stitched static map tiles (zIndex = 1)
    for (const tile of bundle.mapTiles) {
        const sp = new PIXI.Sprite(tile.texture);
        sp.position.set(tile.col * TILE_STRIDE, tile.row * TILE_STRIDE);
        sp.zIndex = 1;
        mapContainer.addChild(sp);
    }

    // 2. Ambient map particle armature centered on the map (zIndex = 5)
    let mapFxArmature = null;
    if (bundle.mapFxAssets) {
        try {
            mapFxArmature = new CocosStudioArmature(
                bundle.mapFxAssets.json,
                bundle.mapFxAssets.textures,
                bundle.mapFxAssets.particles
            );
            mapFxArmature.position.set(mapPixelW * 0.5, mapPixelH * 0.5);
            mapFxArmature.zIndex = 5;
            mapFxArmature.play('action', true);
            mapContainer.addChild(mapFxArmature);
        } catch (err) {
            console.warn('[main-quest-singleraid] Failed to spawn ambient map FX:', err);
        }
    }

    // 3. Build node objects
    const latestSectionId = descSections[0]?.sectionId ?? null;
    const nodeById = new Map();
    const ascNodes = [];
    for (const sec of ascSections) {
        const node = {
            sectionId: Number(sec.sectionId),
            storyId: Number(sec.sectionNo) || 1,
            x: Number(sec.pointX),
            y: Number(sec.pointY),
            connectList: Array.isArray(sec.connectPointIds) ? sec.connectPointIds : [],
            status: computeSingleRaidStatus(sec, mode, clearedSet),
            miniCharaNos: Number(sec.sectionId) === Number(latestSectionId) && Array.isArray(sec.miniCharaNos)
                ? sec.miniCharaNos
                : [],
        };
        nodeById.set(node.sectionId, node);
        ascNodes.push(node);
    }

    // 4. Straight path bars ONLY for explicit connectPointIds (SingleRaidView::layout draws
    // lines strictly when baseA->getConnectId() matches baseB->getPointId(); Arc 1 Ch. 7 has none).
    const lineTex = bundle.uiAssets?.textures?.['evt_raid_line.png'];
    if (lineTex) {
        const lineTexW = lineTex.orig?.width || lineTex.width || 256;
        for (const fromNode of ascNodes) {
            for (const targetId of fromNode.connectList) {
                const toNode = nodeById.get(Number(targetId));
                if (!toNode) continue;
                const ddx = toNode.x - fromNode.x;
                const ddy = toNode.y - fromNode.y;
                const dist = Math.hypot(ddx, ddy);
                if (dist < 1) continue;
                const line = new PIXI.Sprite(lineTex);
                line.anchor.set(0.5, 0.5);
                line.position.set((fromNode.x + toNode.x) * 0.5, (fromNode.y + toNode.y) * 0.5);
                line.scale.x = dist / lineTexW;
                line.rotation = Math.atan2(ddy, ddx);
                line.zIndex = 10;
                mapContainer.addChild(line);
            }
        }
    }

    // 5. Point orbs & status badges (zIndex = 20)
    const pulseSprites = [];
    for (const node of ascNodes) {
        const display = buildSingleRaidNodeDisplay(bundle.uiAssets, node, pulseSprites);
        mapContainer.addChild(display);
    }

    // 6. Animated mini characters on the latest point (scale 0.4, exact SingleRaidBase::MiniBiasTable
    // for normal orb iconType=0 converted from Cocos Y-up to PIXI Y-down, and signed facing:
    // positive miniCharaNo faces left [+0.4], negative flips right [-0.4]).
    const miniArmatures = [];
    const latestNode = latestSectionId != null ? nodeById.get(Number(latestSectionId)) : null;
    if (latestNode && latestNode.miniCharaNos.length > 0) {
        const ids = latestNode.miniCharaNos.slice(0, 3);
        const offsets = ids.length === 1
            ? [[0, -30]]
            : ids.length === 2
                ? [[-24, -30], [24, -30]]
                : [[0, -50], [-30, -30], [30, -30]];
        ids.forEach(async (rawNo, idx) => {
            const signedNo = Number(rawNo);
            const miniNo = Math.abs(signedNo);
            if (!miniNo) return;
            try {
                const miniAssets = await loadMiniCharaAssets(miniNo);
                if (token !== routeToken || mapContainer.destroyed) return;
                const arm = new MiniCharArmature(
                    miniAssets.json,
                    miniAssets.textures,
                    miniAssets.particles,
                    miniAssets.frameMeta
                );
                const [ox, oy] = offsets[idx] || [0, -30];
                arm.position.set(latestNode.x + ox, latestNode.y + oy);
                const flipSign = signedNo < 0 ? -1 : 1;
                arm.scale.set(0.4 * flipSign, 0.4);
                arm.zIndex = 25;
                try { arm.play('wait', true); } catch {}
                mapContainer.addChild(arm);
                miniArmatures.push(arm);
            } catch (err) {
                console.warn(`[main-quest-singleraid] Failed to load mini chara ${miniNo}:`, err);
            }
        });
    }

    // Pan & Zoom state (exact 50..100% range matching MainQuestSingleRaid.js & SingleRaidView::setScaleView)
    let scalePct = Math.max(MIN_SCALE_PCT, Math.min(MAX_SCALE_PCT, savedScalePct));
    let scrollX = 0;
    let scrollY = 0;

    const updateScaleButtons = () => {
        if (plusBtn) plusBtn.classList.toggle('off', scalePct >= MAX_SCALE_PCT);
        if (minusBtn) minusBtn.classList.toggle('off', scalePct <= MIN_SCALE_PCT);
    };

    const clampScroll = () => {
        const curH = getViewH();
        const s = scalePct / 100;
        const scaledW = mapPixelW * s;
        const scaledH = mapPixelH * s;
        const minX = Math.min(0, WORLD_W - scaledW);
        const minY = Math.min(0, curH - scaledH);
        scrollX = Math.max(minX, Math.min(0, scrollX));
        scrollY = Math.max(minY, Math.min(0, scrollY));
        mapContainer.scale.set(s);
        mapContainer.position.set(scrollX, scrollY);
    };

    const applyScalePct = (nextPct) => {
        const clamped = Math.max(MIN_SCALE_PCT, Math.min(MAX_SCALE_PCT, Math.round(nextPct)));
        if (clamped === scalePct) {
            updateScaleButtons();
            return;
        }
        const oldS = scalePct / 100;
        const newS = clamped / 100;
        const ratio = newS / oldS;
        const curH = getViewH();
        // Anchor zoom around viewport center (matches SingleRaidView::setScaleView)
        scrollX = WORLD_W * 0.5 - (WORLD_W * 0.5 - scrollX) * ratio;
        scrollY = curH * 0.5 - (curH * 0.5 - scrollY) * ratio;
        scalePct = clamped;
        savedScalePct = clamped;
        clampScroll();
        updateScaleButtons();
    };

    const centerOnPoint = (pointId) => {
        const target = nodeById.get(Number(pointId)) || latestNode || ascNodes[ascNodes.length - 1];
        if (!target) {
            clampScroll();
            return;
        }
        const curH = getViewH();
        const s = scalePct / 100;
        scrollX = WORLD_W * 0.5 - target.x * s;
        scrollY = curH * 0.5 - target.y * s;
        clampScroll();
    };

    const savedPointId = getLastMapPointId();
    const initialCenterId = (savedPointId && nodeById.has(savedPointId))
        ? savedPointId
        : latestSectionId;
    updateScaleButtons();
    centerOnPoint(initialCenterId);

    // Viewport resize listener
    const onViewportChange = () => {
        const curH = getViewH();
        backdrop.clear();
        backdrop.beginFill(0x000000);
        backdrop.drawRect(0, 0, WORLD_W, curH);
        backdrop.endFill();
        clampScroll();
    };
    window.addEventListener('mrv2:viewportChange', onViewportChange);

    // Shared animation ticker
    let pulsePhase = 0;
    const tick = (delta) => {
        const dt = delta / 60;
        if (mapFxArmature && !mapFxArmature.destroyed) {
            try { mapFxArmature.update(dt); } catch {}
        }
        for (const arm of miniArmatures) {
            if (arm && !arm.destroyed && arm.playing) {
                try { arm.update(dt); } catch {}
            }
        }
        if (pulseSprites.length > 0) {
            pulsePhase += dt * Math.PI * 2;
            const glowAlpha = (0.5 - 0.5 * Math.cos(pulsePhase)) * 0.65;
            for (const sp of pulseSprites) {
                if (sp && !sp.destroyed) sp.alpha = glowAlpha;
            }
        }
    };
    window.app?.ticker?.add(tick);

    // UI button & pointer/pinch/wheel interaction
    const cleanups = [];
    if (plusBtn) {
        const onPlus = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (scalePct >= MAX_SCALE_PCT) return;
            applyScalePct(scalePct + SCALE_STEP_PCT);
        };
        plusBtn.addEventListener('click', onPlus);
        cleanups.push(() => plusBtn.removeEventListener('click', onPlus));
    }

    if (minusBtn) {
        const onMinus = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (scalePct <= MIN_SCALE_PCT) return;
            applyScalePct(scalePct - SCALE_STEP_PCT);
        };
        minusBtn.addEventListener('click', onMinus);
        cleanups.push(() => minusBtn.removeEventListener('click', onMinus));
    }

    if (resetBtn) {
        const onReset = (e) => {
            e.preventDefault();
            e.stopPropagation();
            scalePct = MAX_SCALE_PCT;
            savedScalePct = MAX_SCALE_PCT;
            updateScaleButtons();
            centerOnPoint(initialCenterId);
        };
        resetBtn.addEventListener('click', onReset);
        cleanups.push(() => resetBtn.removeEventListener('click', onReset));
    }

    const activePointers = new Map(); // pointerId -> { x, y }
    let dragPointerId = null;
    let startClientX = 0;
    let startClientY = 0;
    let startScrollX = 0;
    let startScrollY = 0;
    let movedDist = 0;
    let pinchStartDist = 0;
    let pinchStartScale = 100;
    let navigating = false;

    const hitTestNode = (clientX, clientY) => {
        const rect = mapWrap.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const sx = ((clientX - rect.left) / rect.width) * WORLD_W;
        const sy = ((clientY - rect.top) / rect.height) * getViewH();
        const s = scalePct / 100;
        let best = null;
        let bestDistSq = TAP_RADIUS * TAP_RADIUS;
        for (const node of ascNodes) {
            const nx = node.x * s + scrollX;
            const ny = node.y * s + scrollY;
            const ddx = sx - nx;
            const ddy = sy - ny;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = node;
            }
        }
        return best;
    };

    if (mapWrap) {
        const onPointerDown = (e) => {
            if (e.button !== 0 || navigating) return;
            activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            try { mapWrap.setPointerCapture(e.pointerId); } catch {}

            if (activePointers.size === 1) {
                dragPointerId = e.pointerId;
                startClientX = e.clientX;
                startClientY = e.clientY;
                startScrollX = scrollX;
                startScrollY = scrollY;
                movedDist = 0;
                mapWrap.classList.add('isDragging');
            } else if (activePointers.size === 2) {
                dragPointerId = null;
                movedDist = DRAG_THRESHOLD + 1;
                const pts = Array.from(activePointers.values());
                pinchStartDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) || 1;
                pinchStartScale = scalePct;
            }
        };

        const onPointerMove = (e) => {
            if (!activePointers.has(e.pointerId)) {
                const hovered = hitTestNode(e.clientX, e.clientY);
                mapWrap.style.cursor = hovered ? 'pointer' : '';
                return;
            }
            activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

            if (activePointers.size === 2) {
                const pts = Array.from(activePointers.values());
                const curDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
                if (pinchStartDist > 0) {
                    applyScalePct(pinchStartScale * (curDist / pinchStartDist));
                }
                return;
            }

            if (e.pointerId !== dragPointerId) return;
            const stageScale = getStageScale();
            const ddx = (e.clientX - startClientX) / stageScale;
            const ddy = (e.clientY - startClientY) / stageScale;
            movedDist = Math.max(movedDist, Math.hypot(ddx, ddy));
            scrollX = startScrollX + ddx;
            scrollY = startScrollY + ddy;
            clampScroll();
        };

        const finishPointer = (e, isCancel) => {
            if (!activePointers.has(e.pointerId)) return;
            activePointers.delete(e.pointerId);
            try { mapWrap.releasePointerCapture(e.pointerId); } catch {}

            const wasSingleDrag = e.pointerId === dragPointerId && activePointers.size === 0;
            if (activePointers.size === 0) {
                dragPointerId = null;
                mapWrap.classList.remove('isDragging');
            }

            if (wasSingleDrag && !isCancel && movedDist < DRAG_THRESHOLD && !navigating) {
                const hit = hitTestNode(e.clientX, e.clientY);
                if (hit) {
                    navigating = true;
                    startSe('1002');
                    setLastMapPointId(hit.sectionId);
                    window.location.hash = `#/QuestBattleSelect/${hit.sectionId}`;
                }
            }
        };

        const onPointerUp = (e) => finishPointer(e, false);
        const onPointerCancel = (e) => finishPointer(e, true);

        const onWheel = (e) => {
            e.preventDefault();
            if (e.deltaY === 0) return;
            const deltaStep = e.deltaY < 0 ? SCALE_STEP_PCT : -SCALE_STEP_PCT;
            applyScalePct(scalePct + deltaStep);
        };

        mapWrap.addEventListener('pointerdown', onPointerDown);
        mapWrap.addEventListener('pointermove', onPointerMove);
        mapWrap.addEventListener('pointerup', onPointerUp);
        mapWrap.addEventListener('pointercancel', onPointerCancel);
        mapWrap.addEventListener('wheel', onWheel, { passive: false });
        cleanups.push(() => {
            mapWrap.removeEventListener('pointerdown', onPointerDown);
            mapWrap.removeEventListener('pointermove', onPointerMove);
            mapWrap.removeEventListener('pointerup', onPointerUp);
            mapWrap.removeEventListener('pointercancel', onPointerCancel);
            mapWrap.removeEventListener('wheel', onWheel);
            mapWrap.classList.remove('isDragging');
            mapWrap.style.cursor = '';
        });
    }

    activeSession = {
        destroy() {
            window.removeEventListener('mrv2:viewportChange', onViewportChange);
            if (window.app?.ticker) window.app.ticker.remove(tick);
            for (const fn of cleanups) fn();
            try {
                if (pixiRoot.parent) pixiRoot.parent.removeChild(pixiRoot);
                pixiRoot.destroy({ children: true, texture: false, baseTexture: false });
            } catch {}
            if (window.worldContainer) window.worldContainer.visible = true;
        }
    };

    // Fade in chapter title + enable Back button first, then abruptly reveal the PIXI map
    if (typeof onRevealChrome === 'function') {
        await onRevealChrome();
    } else if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    } else {
        rootEl.style.display = 'block';
    }
    if (token !== routeToken || pixiRoot.destroyed) return;

    await removeBg();
    if (token !== routeToken || pixiRoot.destroyed) return;
    if (window.worldContainer) window.worldContainer.visible = false;
    pixiRoot.visible = true;
}

export function leaveMainQuestSingleRaid() {
    routeToken++;
    if (activeSession) {
        activeSession.destroy();
        activeSession = null;
    }
    const rootEl = document.getElementById('MainQuestSingleRaid');
    if (rootEl) rootEl.style.display = 'none';
}
