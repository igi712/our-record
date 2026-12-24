// magica/js/event-quest.js — Labyrinth Quests (#/EventQuest) controller.

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { repoUrl, magicaUrl } from './paths.js';
import {
    changeBg,
    preloadBg,
    getImageNativeBase,
    setBgPortrait,
    setBgWebcamVideo
} from './engine/bg.js';
import { loadCocosBackgroundAssets } from './home-bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { openStoryNoticePopup, closeStoryPopup } from './popups.js';
import {
    QUEST_BGM,
    getClearedBattleIds,
    resolveRewardIconSrc
} from './main-quest.js';

const WORLD_W = 1024;
const EVENT_CATALOG_URL = repoUrl('assets/eventQuestCatalog.json');
const EVENT_BG = Object.freeze({ id: 'web:web_0019.jpg', dir: 'web', file: 'web_0019.jpg' });
const WEEK_ARMATURE_URL = magicaUrl('resource/image_web/page/quest/week/web_0019/web_0019.ExportJson');
const STORAGE_UI_STATE_KEY = 'mrEventQuestUiState';
// Exact web::DisplayWeeklyQuestTop::play() offsets (Cocos +Y up -> PIXI +Y down):
//   circleArm: pos=(W/2 - 50, H/2 - 120), scaleY=0.3
//   itemArm:   pos=(W/2 - 50, H/2)
const ARM_OFFSET_X = -50;
const CIRCLE_OFFSET_Y = 120;
const CIRCLE_SCALE_Y = 0.3;

let catalogCache = null;
let weekAssetsPromise = null;
const dropTextureCache = new Map();

let activeController = null;
let sceneRoot = null;
let circleArmature = null;
let itemArmature = null;
let sceneTicker = null;
let viewportSyncHandler = null;
let routeToken = 0;

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function getViewH() {
    return window.VIEWPORT?.viewH || 576;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function loadUiState() {
    try {
        const raw = sessionStorage.getItem(STORAGE_UI_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch {
        return null;
    }
}

function saveUiState(root) {
    if (!root) return;
    const prev = loadUiState() || {};
    const wrap = root.querySelector('#questLinkListWrap');
    const openParams = [];
    root.querySelectorAll('.questLinkList.open[data-param]').forEach((el) => {
        openParams.push(el.dataset.param);
    });
    const scrollTop = (wrap && wrap.clientHeight > 0)
        ? wrap.scrollTop
        : (Number(prev.scrollTop) || 0);
    try {
        sessionStorage.setItem(STORAGE_UI_STATE_KEY, JSON.stringify({
            openParams,
            scrollTop,
            missionView: wrap?.classList.contains('second') ? 'second' : 'first',
        }));
    } catch {}
}

export async function loadEventQuestCatalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(EVENT_CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${EVENT_CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

function loadWeekArmatureAssets() {
    if (!weekAssetsPromise) {
        weekAssetsPromise = loadCocosBackgroundAssets(WEEK_ARMATURE_URL).catch((err) => {
            weekAssetsPromise = null;
            throw err;
        });
    }
    return weekAssetsPromise;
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
    } finally {
        try { URL.revokeObjectURL(blobUrl); } catch {}
    }
}

function loadDropTexture(relPath) {
    if (dropTextureCache.has(relPath)) return dropTextureCache.get(relPath);
    const promise = getImageNativeBase()
        .then((base) => fetchImageTexture(`${base}/${relPath}`))
        .catch(() => {
            dropTextureCache.delete(relPath);
            return null;
        });
    dropTextureCache.set(relPath, promise);
    return promise;
}

function sampleUniqueDrops(catalog, count = 6) {
    const unique = new Set();
    for (const sec of catalog?.sections || []) {
        for (const b of sec.battles || []) {
            for (const rel of b.drops || []) {
                if (rel) unique.add(rel);
            }
        }
    }
    const pool = Array.from(unique);
    for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, count);
}

function mountSceneRoot(container) {
    if (!window.cameraContainer) return;
    const maskIdx = window.cameraMask
        ? window.cameraContainer.children.indexOf(window.cameraMask)
        : -1;
    if (maskIdx >= 0) {
        window.cameraContainer.addChildAt(container, maskIdx);
    } else {
        window.cameraContainer.addChild(container);
    }
}

function teardownEventScene() {
    if (viewportSyncHandler) {
        window.removeEventListener('mrv2:viewportChange', viewportSyncHandler);
        viewportSyncHandler = null;
    }
    if (sceneTicker && window.app?.ticker) {
        window.app.ticker.remove(sceneTicker);
        sceneTicker = null;
    }
    if (circleArmature) {
        try {
            circleArmature.stop();
            circleArmature.destroy({ children: true });
        } catch {}
        circleArmature = null;
    }
    if (itemArmature) {
        try {
            itemArmature.stop();
            itemArmature.destroy({ children: true });
        } catch {}
        itemArmature = null;
    }
    if (sceneRoot) {
        try {
            if (sceneRoot.parent) sceneRoot.parent.removeChild(sceneRoot);
            sceneRoot.destroy({ children: true });
        } catch {}
        sceneRoot = null;
    }
}

function syncScenePositions() {
    const viewH = getViewH();
    if (circleArmature && !circleArmature.destroyed) {
        circleArmature.position.set(WORLD_W / 2 + ARM_OFFSET_X, viewH / 2 + CIRCLE_OFFSET_Y);
    }
    if (itemArmature && !itemArmature.destroyed) {
        itemArmature.position.set(WORLD_W / 2 + ARM_OFFSET_X, viewH / 2);
    }
}

function mountEventScene(assets, dropTextures) {
    teardownEventScene();
    if (!assets || !window.cameraContainer) return;

    const root = new PIXI.Container();
    root.name = 'eventQuestPixiRoot';

    // Back layer: perspective-tilted spinning magic circle (movement "circle").
    // ScaleY is applied directly on circleArmature, matching DisplayWeeklyQuestTop::play().
    const cArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
    cArm.scale.set(1, CIRCLE_SCALE_Y);
    if (cArm.bones?.transform) cArm.bones.transform.visible = false;
    cArm.play('circle', true);
    cArm.update(0);
    root.addChild(cArm);

    // Front layer: rainbow light cone, glitter/grain particles, and 6 floating drop items.
    const iArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
    if (iArm.bones?.unit_maker_white) iArm.bones.unit_maker_white.visible = false;
    iArm.play('item', true);
    for (let i = 0; i < 6; i++) {
        const boneName = `item_0${i}`;
        const tex = dropTextures?.[i] || null;
        if (tex) {
            iArm.setBoneDisplayTexture(boneName, tex, 0);
        } else if (iArm.bones?.[boneName]) {
            iArm.bones[boneName].visible = false;
        }
    }
    iArm.update(0);
    root.addChild(iArm);

    sceneRoot = root;
    circleArmature = cArm;
    itemArmature = iArm;
    syncScenePositions();
    mountSceneRoot(root);

    sceneTicker = (delta) => {
        const dt = delta / 60;
        if (circleArmature && !circleArmature.destroyed) circleArmature.update(dt);
        if (itemArmature && !itemArmature.destroyed) itemArmature.update(dt);
    };
    window.app?.ticker?.add(sceneTicker);

    viewportSyncHandler = syncScenePositions;
    window.addEventListener('mrv2:viewportChange', viewportSyncHandler);
}

function renderBattleList(containerEl, section, missionStrings, clearedSet) {
    containerEl.innerHTML = '';
    const frag = document.createDocumentFragment();
    const battles = Array.isArray(section.battles) ? section.battles : [];

    for (const b of battles) {
        const isCleared = clearedSet.has(Number(b.id));
        const stateCls = isCleared ? 'comp' : 'new';
        const starCls = isCleared ? 'cleared' : '';
        const mDescs = (b.missions || []).map((idx) => missionStrings[idx] || '');

        const row = document.createElement('div');
        row.className = 'quest se_decide';
        row.dataset.battleId = String(b.id);
        row.dataset.sectionId = String(section.sectionId);
        row.dataset.title = b.title || '';

        const rewardSrc = isCleared
            ? resolveRewardIconSrc(b.rc)
            : magicaUrl(`resource/image_web/common/treasure/${b.chest || 'gold_close'}.png`);

        row.innerHTML = `
            <p class="pointFrame type_b apFrame">AP Cost:<span>${b.ap ?? 0}</span></p>
            <p class="pointFrame type_b difficultyFrame">Difficulty:<span>${b.diff ?? 0}</span></p>
            <span class="questState ${stateCls}"></span>
            <div class="firstView">
                <span class="questTitle">${escapeHtml(b.title)}</span>
                <ul class="mission">
                    <li class="${starCls}"></li>
                    <li class="${starCls}"></li>
                    <li class="${starCls}"></li>
                </ul>
            </div>
            <ul class="secondView">
                ${mDescs.map((desc) => `<li class="${starCls}">${escapeHtml(desc)}</li>`).join('')}
            </ul>
            <span class="treasure">
                <div class="title${isCleared ? ' clear' : ''}"></div>
                <img class="${isCleared ? 'itemImg' : 'treasureImg'}" src="${rewardSrc}" alt="">
            </span>
        `;
        frag.appendChild(row);
    }

    containerEl.appendChild(frag);
}

function bindTouchFeedback(root, signal) {
    let activeEl = null;
    const clearTouch = () => {
        if (activeEl) {
            activeEl.classList.remove('touch');
            activeEl = null;
        }
    };
    root.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.TE');
        if (!el) return;
        clearTouch();
        activeEl = el;
        el.classList.add('touch');
    }, { signal });
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
}

function bindDragScroll(scrollEl, signal) {
    let dragging = false;
    let moved = false;
    let startY = 0;
    let startScrollTop = 0;

    const getScale = () => {
        const s = window.cameraContainer?.scale?.x;
        return Number.isFinite(s) && s > 0 ? s : 1;
    };

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        dragging = true;
        moved = false;
        startY = e.clientY;
        startScrollTop = scrollEl.scrollTop;
        scrollEl.classList.add('dragging');
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const deltaY = e.clientY - startY;
        if (!moved && Math.abs(deltaY) < 6) return;
        moved = true;
        scrollEl.scrollTop = startScrollTop - (deltaY / getScale());
    }, { signal });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        scrollEl.classList.remove('dragging');
        if (moved) markDragScroll();
        moved = false;
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

export async function enterEventQuest({
    fromRoute = null,
    releaseOutgoing = null,
    onReadyChrome = null,
    onReveal = null,
    onBeforeReveal = null,
} = {}) {
    const token = ++routeToken;
    const root = document.getElementById('EventQuest');
    if (!root) return;

    const fromMyPage = fromRoute === 'MyPage';
    const minConnectMs = fromMyPage ? 180 : 140;
    const connectStart = performance.now();

    const listWrap = root.querySelector('#questLinkListWrap');
    const savedState = loadUiState();
    const openParams = new Set(Array.isArray(savedState?.openParams) ? savedState.openParams : []);
    const savedScroll = Number(savedState?.scrollTop) || 0;
    if (listWrap) {
        listWrap.classList.remove('first', 'second');
        listWrap.classList.add(savedState?.missionView === 'second' ? 'second' : 'first');
    }

    const catalogPromise = loadEventQuestCatalog();
    const bgPreloadPromise = preloadBg(EVENT_BG).catch((err) => {
        console.warn('[event-quest] web_0019.jpg BG preload failed:', err);
    });
    const bgmPromise = prepareBgm(QUEST_BGM).catch(() => null);
    const weekAssetsReq = loadWeekArmatureAssets().catch((err) => {
        console.warn('[event-quest] Failed to load web_0019 armature:', err);
        return null;
    });

    const catalog = await catalogPromise;
    if (token !== routeToken) return;

    const sampleDrops = sampleUniqueDrops(catalog, 6);
    const dropTexturesReq = Promise.all(sampleDrops.map((rel) => loadDropTexture(rel)));

    const clearedSet = getClearedBattleIds();
    const missionStrings = catalog.missions || [];

    for (const sec of catalog.sections || []) {
        const ul = root.querySelector(`#enhanceWrap${sec.parameter}`);
        if (!ul) continue;
        const titleEl = ul.querySelector('.questTitle .title');
        if (titleEl) {
            titleEl.textContent = `Enhancement & Awakening: ${sec.subLabel}`;
        }
        ul.classList.toggle('open', openParams.has(sec.parameter));
        const bodyEl = ul.querySelector(`.enhanceQuest${sec.parameter}`);
        if (bodyEl) {
            renderBattleList(bodyEl, sec, missionStrings, clearedSet);
        }
    }

    const elapsed = performance.now() - connectStart;
    if (elapsed < minConnectMs) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    // Release outgoing route models/scene while Connecting... is still visible.
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);
    releaseOutgoing?.();

    const [, , weekAssets, dropTextures] = await Promise.all([
        bgPreloadPromise,
        bgmPromise,
        weekAssetsReq,
        dropTexturesReq,
    ]);
    if (token !== routeToken) return;

    startBgm(QUEST_BGM, { crossfadeMs: 1500 });

    const bgFadeMs = fromMyPage ? 300 : 260;
    await changeBg(EVENT_BG, { crossfadeMs: bgFadeMs, waitForCrossfade: bgFadeMs > 0 }).catch((err) => {
        console.warn('[event-quest] web_0019.jpg BG failed:', err);
    });
    if (token !== routeToken) return;

    mountEventScene(weekAssets, dropTextures);

    onReadyChrome?.();

    const revealPromise = typeof onReveal === 'function'
        ? onReveal()
        : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);

    if (listWrap) {
        listWrap.scrollTop = savedScroll;
        requestAnimationFrame(() => {
            if (token !== routeToken) return;
            listWrap.scrollTop = savedScroll;
        });
    }

    await revealPromise;
    if (token !== routeToken) return;

    const controller = new AbortController();
    activeController = controller;
    const { signal } = controller;

    bindTouchFeedback(root, signal);
    if (listWrap) bindDragScroll(listWrap, signal);

    // Toggle Mission view
    root.querySelector('.missionBtn')?.addEventListener('click', () => {
        if (isDragScrollActive() || !listWrap) return;
        const toSecond = listWrap.classList.contains('first');
        listWrap.classList.toggle('first', !toSecond);
        listWrap.classList.toggle('second', toSecond);
        saveUiState(root);
    }, { signal });

    // Accordion expand/collapse + battle click
    root.querySelector('#eventQuestListInner')?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const header = e.target.closest('.questTitle.chapter');
        if (header) {
            const ul = header.closest('.questLinkList');
            if (ul) {
                ul.classList.toggle('open');
                saveUiState(root);
            }
            return;
        }
        const questRow = e.target.closest('.quest[data-battle-id]');
        if (questRow) {
            const label = questRow.dataset.title || 'Labyrinth Battle';
            openStoryNoticePopup({
                title: label,
                message: 'Labyrinth Quests have no story cutscenes, and the battle engine is not implemented yet.'
            });
        }
    }, { signal });

    // Bottom Quest Tab Bar
    root.querySelector('#questLinkBtnWrap')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-href]');
        if (!li || li.classList.contains('current')) return;
        const href = li.dataset.href;
        if (href === '#/MainQuest' || href === '#/SubQuest' || href === '#/CharaQuest') {
            saveUiState(root);
            window.location.hash = href;
        }
    }, { signal });
}

export function leaveEventQuest() {
    routeToken++;
    closeStoryPopup({ immediate: true });
    const root = document.getElementById('EventQuest');
    if (root) saveUiState(root);
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    teardownEventScene();
}
