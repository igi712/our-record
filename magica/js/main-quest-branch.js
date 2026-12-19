// magica/js/main-quest-branch.js — Main Story Branch map screen (#/MainQuestBranch/<chapterId>).
// Implements native EventBranchSceneLayer / BranchFlowView / BranchFlowBase in PIXI + DOM overlay.

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { getImageNativeBase, removeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { registerPadNavTargets } from './engine/pad-nav.js';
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

// Exact BranchFlowView::layout / drawLine / tapQuest constants from JP libmadomagi_native.so
const GRID_DX = 176;
const GRID_DY = 136;
const GRID_ORIGIN_X = 244;
const GRID_ORIGIN_Y = 151;
const INNER_PAD_W = 708;
const INNER_PAD_H = 303;
const TAP_RADIUS = 60;
const DRAG_THRESHOLD = 8;

const DIR_RIGHT = 0;
const DIR_DOWN = 1;
const DIR_LEFT = 2;
const DIR_UP = 3;

const assetCache = new Map(); // chapterId -> { mapAssets, uiAssets }
const MAX_CACHED_CHAPTERS = 2;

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

function computeSectionStatus(section, mode, clearedSet) {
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

async function loadBranchAssets(chapterId) {
    const key = Number(chapterId);
    if (assetCache.has(key)) {
        const cached = assetCache.get(key);
        assetCache.delete(key);
        assetCache.set(key, cached);
        return cached;
    }

    const imageNativeBase = await getImageNativeBase();
    const enEventDir = `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/scene/event`;
    const jpEventDir = `${imageNativeBase}/scene/event`;

    const mapName = `evt_branch_anime_map${key}.ExportJson.gz`;
    const uiName = `evt_branch_anime${key}.ExportJson.gz`;

    const [mapAssets, uiAssets] = await Promise.all([
        loadStoryArmatureAssets(`${jpEventDir}/${mapName}`, null),
        loadStoryArmatureAssets(`${enEventDir}/${uiName}`, null, {
            fallbackExportJsonUrl: `${jpEventDir}/${uiName}`
        })
    ]);

    const bundle = { mapAssets, uiAssets };
    assetCache.set(key, bundle);
    while (assetCache.size > MAX_CACHED_CHAPTERS) {
        const oldestKey = assetCache.keys().next().value;
        assetCache.delete(oldestKey);
    }
    return bundle;
}

function addStartPoint(container, uiAssets, fromPos, dir) {
    let frameName;
    let x = fromPos.x;
    let y = fromPos.y;
    let ax = 0.5;
    let ay = 0.5;
    if (dir === DIR_RIGHT) {
        frameName = 'be_connector_start_right.png';
        x += 64;
        ax = 0;
    } else if (dir === DIR_LEFT) {
        frameName = 'be_connector_start_left.png';
        x -= 64;
        ax = 1;
    } else if (dir === DIR_UP) {
        frameName = 'be_connector_start_up.png';
        y -= 44;
        ay = 1;
    } else {
        frameName = 'be_connector_start_down.png';
        y += 44;
        ay = 0;
    }
    const sp = createTrimmedSprite(uiAssets, frameName, ax, ay);
    if (!sp) return;
    sp.position.set(x, y);
    sp.zIndex = 4;
    container.addChild(sp);
}

function addEndArrow(container, uiAssets, toPos, sideOfTarget) {
    let frameName;
    let x = toPos.x;
    let y = toPos.y;
    let ax = 0.5;
    let ay = 0.5;
    if (sideOfTarget === DIR_LEFT) {
        frameName = 'be_connector_arrow_right.png';
        x -= 64;
        ax = 1;
    } else if (sideOfTarget === DIR_RIGHT) {
        frameName = 'be_connector_arrow_left.png';
        x += 64;
        ax = 0;
    } else if (sideOfTarget === DIR_UP) {
        frameName = 'be_connector_arrow_down.png';
        y -= 44;
        ay = 1;
    } else {
        frameName = 'be_connector_arrow_up.png';
        y += 44;
        ay = 0;
    }
    const sp = createTrimmedSprite(uiAssets, frameName, ax, ay);
    if (!sp) return;
    sp.position.set(x, y);
    sp.zIndex = 4;
    container.addChild(sp);
}

function addLineSegment(container, uiAssets, startX, startY, dir, len) {
    if (len <= 0) return;
    const isHoriz = dir === DIR_RIGHT || dir === DIR_LEFT;
    let cx = startX;
    let cy = startY;
    if (dir === DIR_RIGHT) cx += len * 0.5;
    else if (dir === DIR_LEFT) cx -= len * 0.5;
    else if (dir === DIR_DOWN) cy += len * 0.5;
    else cy -= len * 0.5;

    const lineName = isHoriz ? 'be_connector_line.png' : 'be_connector_line_v.png';
    const outName = isHoriz ? 'be_connector_outline.png' : 'be_connector_outline_v.png';

    const outSp = createTrimmedSprite(uiAssets, outName, 0.5, 0.5);
    if (outSp) {
        outSp.position.set(cx, cy);
        if (isHoriz) outSp.scale.x = (len + 8) / (outSp.texture.width || 1);
        else outSp.scale.y = (len + 8) / (outSp.texture.height || 1);
        outSp.zIndex = 2;
        container.addChild(outSp);
    }

    const lineSp = createTrimmedSprite(uiAssets, lineName, 0.5, 0.5);
    if (lineSp) {
        lineSp.position.set(cx, cy);
        if (isHoriz) lineSp.scale.x = (len + 4) / (lineSp.texture.width || 1);
        else lineSp.scale.y = (len + 4) / (lineSp.texture.height || 1);
        lineSp.zIndex = 3;
        container.addChild(lineSp);
    }
}

// Exact port of BranchFlowView::drawLine(from, to)
function drawBranchConnection(container, uiAssets, fromNode, toNode) {
    const dx = toNode.gx - fromNode.gx;
    const dy = toNode.gy - fromNode.gy;
    if (dx === 0 && dy === 0) return;

    if (dy === 0) {
        if (dx > 0) {
            addStartPoint(container, uiAssets, fromNode, DIR_RIGHT);
            addLineSegment(container, uiAssets, fromNode.x + 73, fromNode.y, DIR_RIGHT, dx * GRID_DX - 128 - 18);
            addEndArrow(container, uiAssets, toNode, DIR_LEFT);
        } else {
            addStartPoint(container, uiAssets, fromNode, DIR_LEFT);
            addLineSegment(container, uiAssets, fromNode.x - 73, fromNode.y, DIR_LEFT, (-dx) * GRID_DX - 128 - 18);
            addEndArrow(container, uiAssets, toNode, DIR_RIGHT);
        }
        return;
    }

    if (dx === 0) {
        if (dy > 0) {
            addStartPoint(container, uiAssets, fromNode, DIR_DOWN);
            addLineSegment(container, uiAssets, fromNode.x, fromNode.y + 53, DIR_DOWN, dy * GRID_DY - 88 - 18);
            addEndArrow(container, uiAssets, toNode, DIR_UP);
        } else {
            addStartPoint(container, uiAssets, fromNode, DIR_UP);
            addLineSegment(container, uiAssets, fromNode.x, fromNode.y - 53, DIR_UP, (-dy) * GRID_DY - 88 - 18);
            addEndArrow(container, uiAssets, toNode, DIR_DOWN);
        }
        return;
    }

    if (dx > 0) {
        // Z-path: right 15px -> vertical |dy|*136 -> right (dx-1)*176 + 15 -> arrow left
        addStartPoint(container, uiAssets, fromNode, DIR_RIGHT);
        const sx = fromNode.x + 73;
        const sy = fromNode.y;
        addLineSegment(container, uiAssets, sx, sy, DIR_RIGHT, 15);
        const cornerX = sx + 15;
        const vLen = Math.abs(dy) * GRID_DY;
        const vDir = dy > 0 ? DIR_DOWN : DIR_UP;
        addLineSegment(container, uiAssets, cornerX, sy, vDir, vLen);
        const cornerY = dy > 0 ? sy + vLen : sy - vLen;
        addLineSegment(container, uiAssets, cornerX, cornerY, DIR_RIGHT, (dx - 1) * GRID_DX + 15);
        addEndArrow(container, uiAssets, toNode, DIR_LEFT);
    } else {
        // Reverse Z-path: vertical (|dy|-1)*136 + 15 -> left |dx|*176 -> vertical 15 -> arrow
        const vDir = dy > 0 ? DIR_DOWN : DIR_UP;
        addStartPoint(container, uiAssets, fromNode, vDir);
        const sy = fromNode.y + (dy > 0 ? 53 : -53);
        const seg1 = (Math.abs(dy) - 1) * GRID_DY + 15;
        addLineSegment(container, uiAssets, fromNode.x, sy, vDir, seg1);
        const cornerY = dy > 0 ? sy + seg1 : sy - seg1;
        const hLen = (-dx) * GRID_DX;
        addLineSegment(container, uiAssets, fromNode.x, cornerY, DIR_LEFT, hLen);
        const cornerX = fromNode.x - hLen;
        addLineSegment(container, uiAssets, cornerX, cornerY, vDir, 15);
        addEndArrow(container, uiAssets, toNode, dy > 0 ? DIR_UP : DIR_DOWN);
    }
}

function buildBranchNodeDisplay(uiAssets, node, pulseSprites) {
    const group = new PIXI.Container();
    group.position.set(node.x, node.y);
    group.zIndex = 5;

    const charId = node.charId || 9999;
    const prefix = node.isBranch ? 'be_point_branch_' : 'be_point_normal_';
    const oval = createTrimmedSprite(uiAssets, `${prefix}${charId}.png`, 0.5, 0.5)
        || createTrimmedSprite(uiAssets, `${prefix}9999.png`, 0.5, 0.5)
        || createTrimmedSprite(uiAssets, `${prefix}gray.png`, 0.5, 0.5);
    if (oval) group.addChild(oval);

    const mini = createTrimmedSprite(uiAssets, `be_mini_${charId}00_d.png`, 0.5, 0.5)
        || createTrimmedSprite(uiAssets, 'be_mini_999900_d.png', 0.5, 0.5);
    if (mini) {
        mini.scale.set(0.67);
        group.addChild(mini);
    }

    // Episode number / special title (BranchFlowBase::setup)
    const titleId = Number(node.titleId) || 0;
    if (titleId >= 101 && titleId <= 199) {
        const num = titleId - 100;
        if (num >= 10) {
            const tens = createTrimmedSprite(uiAssets, `be_title_0${Math.floor(num / 10)}.png`, 0.5, 0.5);
            if (tens) {
                tens.position.set(3, -30);
                group.addChild(tens);
            }
        }
        const ones = createTrimmedSprite(uiAssets, `be_title_0${num % 10}.png`, 0.5, 0.5);
        if (ones) {
            ones.position.set(25, -30);
            group.addChild(ones);
        }
        const wa = createTrimmedSprite(uiAssets, 'be_title_wa.png', 1, 0);
        if (wa) {
            wa.position.set(64, -44);
            group.addChild(wa);
        }
    } else if (titleId >= 200) {
        const special = createTrimmedSprite(uiAssets, `be_title_${titleId}.png`, 1, 0);
        if (special) {
            special.position.set(64, -44);
            group.addChild(special);
        }
    }

    // Status badge at (0, +38) for Main Story (base + additive glow pulse)
    const statusFrame = node.status === 'COMPLETE'
        ? 'evt_branch_icon_complete.png'
        : node.status === 'CLEAR'
            ? 'evt_branch_icon_clear.png'
            : 'evt_branch_icon_new.png';
    const badge = createTrimmedSprite(uiAssets, statusFrame, 0.5, 0.5);
    if (badge) {
        badge.position.set(0, 38);
        group.addChild(badge);
    }
    const badgeGlow = createTrimmedSprite(uiAssets, statusFrame, 0.5, 0.5);
    if (badgeGlow) {
        badgeGlow.position.set(0, 38);
        badgeGlow.blendMode = PIXI.BLEND_MODES.ADD;
        badgeGlow.alpha = 0;
        group.addChild(badgeGlow);
        pulseSprites.push(badgeGlow);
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

export async function enterMainQuestBranch({ routeHash = '', fromRoute = null, releaseOutgoing, onRevealChrome, onBeforeReveal } = {}) {
    leaveMainQuestBranch();
    const token = ++routeToken;

    const rootEl = document.getElementById('MainQuestBranch');
    if (!rootEl) return;

    // Parse optional chapterId from #/MainQuestBranch/<chapterId>
    const match = /^#\/MainQuestBranch\/(\d+)/.exec(String(routeHash || window.location.hash || ''));
    let chapterId = match ? Number(match[1]) : getActiveSpecialChapterId();
    if (!chapterId) chapterId = 18;
    setActiveSpecialChapterId(chapterId);

    setBgPortrait(false);
    setBgWebcamVideo(null);
    startBgm(QUEST_BGM);

    const minConnectMs = fromRoute ? 160 : 0;
    const connectStart = performance.now();

    const { index } = await loadMainQuestCatalog();
    if (token !== routeToken) return;

    const chapter = index.chapterById.get(chapterId) || index.chapterById.get(18);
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

    if (bgEl) bgEl.classList.toggle('challengeMode', mode === 'HARD');
    if (titleEl) {
        titleEl.style.background = `url("${chapterTitleImageUrl(chapterId)}") left top no-repeat`;
    }
    if (allClearEl) allClearEl.classList.remove('show');

    const clearedSet = getClearedBattleIds();
    const rawSections = (chapter.sectionList || []).filter((sec) => {
        if (sec.pointX == null || sec.pointY == null) return false;
        if (mode === 'HARD') return getBattlesForMode(sec, 'HARD').length > 0;
        return true;
    });

    // Descending by sectionId so index 0 is the latest section (matches QuestUtil.createChapterModel)
    const sections = [...rawSections].sort((a, b) => b.sectionId - a.sectionId);

    let bundle;
    try {
        bundle = await loadBranchAssets(chapterId);
    } catch (err) {
        console.error(`[main-quest-branch] Failed to load branch assets for ch.${chapterId}:`, err);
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

    // Build PIXI scene hidden initially so the chapter title fades in and Back enables
    // before the background abruptly switches to the node map (matching native pushEventBranch).
    const pixiRoot = new PIXI.Container();
    pixiRoot.name = 'mainQuestBranchRoot';
    pixiRoot.visible = false;
    mountPixiRoot(pixiRoot);

    const viewH = getViewH();
    const backdrop = new PIXI.Graphics();
    backdrop.beginFill(0x000000);
    backdrop.drawRect(0, 0, WORLD_W, viewH);
    backdrop.endFill();
    pixiRoot.addChild(backdrop);

    let bgArmature = null;
    try {
        bgArmature = new CocosStudioArmature(
            bundle.mapAssets.json,
            bundle.mapAssets.textures,
            bundle.mapAssets.particles
        );
        bgArmature.position.set(WORLD_W / 2, viewH / 2);
        bgArmature.play('action', true);
        pixiRoot.addChild(bgArmature);
    } catch (err) {
        console.warn('[main-quest-branch] Failed to spawn map BG armature:', err);
    }

    const scrollContainer = new PIXI.Container();
    scrollContainer.sortableChildren = true;
    pixiRoot.addChild(scrollContainer);

    // Compute grid bounds & node objects
    let maxX = 0;
    let maxY = 0;
    for (const sec of sections) {
        if (sec.pointX > maxX) maxX = sec.pointX;
        if (sec.pointY > maxY) maxY = sec.pointY;
    }

    const nodeById = new Map();
    const nodes = [];
    for (const sec of sections) {
        const conns = Array.isArray(sec.connectPointIds) ? sec.connectPointIds : [];
        const node = {
            sectionId: Number(sec.sectionId),
            gx: Number(sec.pointX),
            gy: Number(sec.pointY),
            x: Number(sec.pointX) * GRID_DX + GRID_ORIGIN_X,
            y: Number(sec.pointY) * GRID_DY + GRID_ORIGIN_Y,
            charId: sec.branchCharId || sec.charaId || 9999,
            titleId: sec.iconId || (100 + Number(sec.sectionNo || 1)),
            connectList: conns,
            isBranch: conns.length > 1,
            status: computeSectionStatus(sec, mode, clearedSet),
        };
        nodeById.set(node.sectionId, node);
        nodes.push(node);
    }

    // Draw orthogonal connectors between visible nodes
    for (const fromNode of nodes) {
        for (const targetId of fromNode.connectList) {
            const toNode = nodeById.get(Number(targetId));
            if (toNode) {
                drawBranchConnection(scrollContainer, bundle.uiAssets, fromNode, toNode);
            }
        }
    }

    // Build node sprites
    const pulseSprites = [];
    for (const node of nodes) {
        const display = buildBranchNodeDisplay(bundle.uiAssets, node, pulseSprites);
        scrollContainer.addChild(display);
    }

    // Selection cursor armature (exact BranchFlowView::layout / tapQuest:
    // bone cursor_point sits at base x=-28 and animates x=-15 -> 0 over frames 0..25
    // while armature sits at (node.x - 38, node.y), overlapping left edge of the node).
    let cursorArmature = null;
    try {
        cursorArmature = new CocosStudioArmature(
            bundle.uiAssets.json,
            bundle.uiAssets.textures,
            bundle.uiAssets.particles
        );
        cursorArmature.visible = false;
        cursorArmature.zIndex = 6;
        scrollContainer.addChild(cursorArmature);
    } catch (err) {
        console.warn('[main-quest-branch] Failed to spawn cursor armature:', err);
    }

    let innerW = Math.max(WORLD_W, maxX * GRID_DX + INNER_PAD_W);
    let innerH = Math.max(viewH, maxY * GRID_DY + INNER_PAD_H);
    let scrollX = 0;
    let scrollY = 0;

    const clampScroll = () => {
        const curH = getViewH();
        innerH = Math.max(curH, maxY * GRID_DY + INNER_PAD_H);
        const minX = Math.min(0, WORLD_W - innerW);
        const minY = Math.min(0, curH - innerH);
        scrollX = Math.max(minX, Math.min(0, scrollX));
        scrollY = Math.max(minY, Math.min(0, scrollY));
        scrollContainer.position.set(scrollX, scrollY);
    };

    const centerOnPoint = (pointId) => {
        const target = nodeById.get(Number(pointId)) || nodes[0];
        if (!target) {
            clampScroll();
            return;
        }
        const curH = getViewH();
        scrollX = WORLD_W * 0.5 - target.x;
        scrollY = curH * 0.5 - target.y;
        clampScroll();
    };

    const savedPointId = getLastMapPointId();
    const initialCenterId = (savedPointId && nodeById.has(savedPointId))
        ? savedPointId
        : (nodes[0]?.sectionId || null);
    centerOnPoint(initialCenterId);

    // Viewport resize listener
    const onViewportChange = () => {
        const curH = getViewH();
        backdrop.clear();
        backdrop.beginFill(0x000000);
        backdrop.drawRect(0, 0, WORLD_W, curH);
        backdrop.endFill();
        if (bgArmature && !bgArmature.destroyed) {
            bgArmature.position.set(WORLD_W / 2, curH / 2);
        }
        clampScroll();
    };
    window.addEventListener('mrv2:viewportChange', onViewportChange);

    // Animation ticker (BG armature + cursor armature + status badge pulse)
    let pulsePhase = 0;
    const tick = (delta) => {
        const dt = delta / 60;
        if (bgArmature && !bgArmature.destroyed) {
            try { bgArmature.update(dt); } catch {}
        }
        if (cursorArmature && !cursorArmature.destroyed && cursorArmature.playing) {
            try {
                // Hold at frame 25 (peak rightward x=0) instead of snapping back to -15
                const stopTime = 25 / 60;
                const remaining = Math.max(0, stopTime - cursorArmature.elapsedTime);
                cursorArmature.update(Math.min(dt, remaining));
                if (cursorArmature.elapsedTime >= stopTime - 1e-4) {
                    cursorArmature.playing = false;
                }
            } catch {}
        }
        pulsePhase += dt * Math.PI * 2;
        const glowAlpha = (0.5 - 0.5 * Math.cos(pulsePhase)) * 0.65;
        for (const sp of pulseSprites) {
            if (sp && !sp.destroyed) sp.alpha = glowAlpha;
        }
    };
    window.app?.ticker?.add(tick);

    // Pointer pan & tap hit-test on #mapWrap
    const cleanups = [];
    let pointerId = null;
    let startClientX = 0;
    let startClientY = 0;
    let startScrollX = 0;
    let startScrollY = 0;
    let movedDist = 0;
    let navigating = false;

    const hitTestNode = (clientX, clientY) => {
        const rect = mapWrap.getBoundingClientRect();
        if (!rect.width || !rect.height) return null;
        const sx = ((clientX - rect.left) / rect.width) * WORLD_W;
        const sy = ((clientY - rect.top) / rect.height) * getViewH();
        const mx = sx - scrollX;
        const my = sy - scrollY;
        let best = null;
        let bestDistSq = TAP_RADIUS * TAP_RADIUS;
        for (const node of nodes) {
            const ddx = mx - node.x;
            const ddy = my - node.y;
            const d2 = ddx * ddx + ddy * ddy;
            if (d2 <= bestDistSq) {
                bestDistSq = d2;
                best = node;
            }
        }
        return best;
    };

    const enterNode = (hit) => {
        navigating = true;
        startSe('1002');
        setLastMapPointId(hit.sectionId);
        if (cursorArmature && !cursorArmature.destroyed) {
            cursorArmature.position.set(hit.x - 38, hit.y);
            cursorArmature.visible = true;
            try {
                cursorArmature.play('cursor', false);
                cursorArmature.update(0);
            } catch {}
        }
        window.location.hash = `#/QuestBattleSelect/${hit.sectionId}`;
    };

    if (mapWrap) {
        // Keyboard/gamepad navigation (engine/pad-nav.js): nodes are PIXI-drawn, so expose them as virtual targets.
        const NAV_RADIUS = 55;
        const NAV_MARGIN_X = 140;
        const NAV_MARGIN_TOP = 170;
        const NAV_MARGIN_BOTTOM = 120;
        const navTargets = new Map();
        const navTargetFor = (node) => {
            let t = navTargets.get(node);
            if (!t) {
                t = {
                    getRect() {
                        const r = mapWrap.getBoundingClientRect();
                        const kx = r.width / WORLD_W;
                        const ky = r.height / getViewH();
                        const cx = r.left + (node.x + scrollX) * kx;
                        const cy = r.top + (node.y + scrollY) * ky;
                        return { left: cx - NAV_RADIUS * kx, top: cy - NAV_RADIUS * ky, width: NAV_RADIUS * 2 * kx, height: NAV_RADIUS * 2 * ky, right: cx + NAV_RADIUS * kx, bottom: cy + NAV_RADIUS * ky };
                    },
                    activate() {
                        if (!navigating) enterNode(node);
                    },
                    reveal() {
                        const curH = getViewH();
                        const sx = node.x + scrollX;
                        const sy = node.y + scrollY;
                        if (sx < NAV_MARGIN_X) scrollX += NAV_MARGIN_X - sx;
                        else if (sx > WORLD_W - NAV_MARGIN_X) scrollX -= sx - (WORLD_W - NAV_MARGIN_X);
                        if (sy < NAV_MARGIN_TOP) scrollY += NAV_MARGIN_TOP - sy;
                        else if (sy > curH - NAV_MARGIN_BOTTOM) scrollY -= sy - (curH - NAV_MARGIN_BOTTOM);
                        clampScroll();
                    }
                };
                navTargets.set(node, t);
            }
            return t;
        };
        cleanups.push(registerPadNavTargets(mapWrap, () => (navigating ? [] : nodes.map(navTargetFor))));
    }

    if (mapWrap) {
        const onPointerDown = (e) => {
            if (e.button !== 0 || navigating) return;
            pointerId = e.pointerId;
            startClientX = e.clientX;
            startClientY = e.clientY;
            startScrollX = scrollX;
            startScrollY = scrollY;
            movedDist = 0;
            mapWrap.classList.add('isDragging');
            try { mapWrap.setPointerCapture(pointerId); } catch {}
        };

        const onPointerMove = (e) => {
            if (pointerId === null) {
                // Hover cursor feedback
                const hovered = hitTestNode(e.clientX, e.clientY);
                mapWrap.style.cursor = hovered ? 'pointer' : '';
                return;
            }
            if (e.pointerId !== pointerId) return;
            const scale = getStageScale();
            const ddx = (e.clientX - startClientX) / scale;
            const ddy = (e.clientY - startClientY) / scale;
            movedDist = Math.max(movedDist, Math.hypot(ddx, ddy));
            scrollX = startScrollX + ddx;
            scrollY = startScrollY + ddy;
            clampScroll();
        };

        const finishPointer = (e, isCancel) => {
            if (pointerId === null || e.pointerId !== pointerId) return;
            try { mapWrap.releasePointerCapture(pointerId); } catch {}
            pointerId = null;
            mapWrap.classList.remove('isDragging');

            if (!isCancel && movedDist < DRAG_THRESHOLD && !navigating) {
                const hit = hitTestNode(e.clientX, e.clientY);
                if (hit) enterNode(hit);
            }
        };

        const onPointerUp = (e) => finishPointer(e, false);
        const onPointerCancel = (e) => finishPointer(e, true);

        const onWheel = (e) => {
            e.preventDefault();
            scrollX -= e.deltaX * 0.8;
            scrollY -= e.deltaY * 0.8;
            clampScroll();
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

    // Fade in chapter title + enable Back button first, then abruptly reveal the PIXI node map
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

export function leaveMainQuestBranch() {
    routeToken++;
    if (activeSession) {
        activeSession.destroy();
        activeSession = null;
    }
    const rootEl = document.getElementById('MainQuestBranch');
    if (rootEl) rootEl.style.display = 'none';
}
