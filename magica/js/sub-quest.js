// magica/js/sub-quest.js — Another Story (#/SubQuest) screen controller
// with native PIXI scenes: Arc 1 rotating Holy Quintet Soul Gems (AnotherQuestPart1View)
// and Arc 2 Puella Magi Diarium notebook (AnotherQuestPart2View).

import { CocosStudioArmature } from '../../lib/cocos-to-pixi.js';
import { repoUrl, magicaUrl } from './paths.js';
import {
    changeBg,
    preloadBg,
    removeBg,
    getImageNativeBase,
    setBgPortrait,
    setBgWebcamVideo
} from './engine/bg.js';
import { loadCocosBackgroundAssets } from './home-bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from './story/story-loader.js';
import { openStoryNoticePopup, closeStoryPopup } from './popups.js';
import {
    QUEST_BGM,
    getClearedBattleIds,
    resolveRewardIconSrc
} from './main-quest.js';

const SUB_CATALOG_URL = repoUrl('assets/subQuestCatalog.json');
const STORAGE_PART_KEY = 'SubQuestSelectPart';
const STORAGE_UI_STATE_KEY = 'mrSubQuestUiState';
const WORLD_W = 1024;
const DEFAULT_VIEW_H = 576;
const ROW_HEIGHT = 114;

const PART1_BG = Object.freeze({ id: 'web:web_0021.jpg', dir: 'web', file: 'web_0021.jpg' });
const PART2_BG = Object.freeze({ id: 'story:bg_adv_21075.jpg', dir: 'story', file: 'bg_adv_21075.jpg' });

// Cyclic 5-slot Holy Quintet Soul Gem ring table (exact match to SubQuestView.js)
// Slot 0=front, 1=left-mid, 2=back-left, 3=back-right, 4=right-mid.
const SOUL_GEM_RINGS = Object.freeze({
    2001: [2001, 2002, 2004, 2005, 2006],
    2002: [2002, 2004, 2005, 2006, 2001],
    2004: [2004, 2005, 2006, 2001, 2002],
    2005: [2005, 2006, 2001, 2002, 2004],
    2006: [2006, 2001, 2002, 2004, 2005],
});

const SLOT_SETUP_Z = Object.freeze([9, 7, 3, 1, 5]); // gem_off_00..04 z-order in web_0021.ExportJson

let subCatalogCache = null;
let subCatalogIndex = null;
let activePartNo = 1;
let activeController = null;
let routeToken = 0;

// Cached native scene bundles & Part 2 textures
let part1AssetsPromise = null;
let part2AssetsPromise = null;
const part2LogoTexCache = new Map(); // logoId -> Promise<PIXI.Texture | null>
const part2TextTexCache = new Map(); // textId -> Promise<PIXI.Texture | null>

// Active PIXI scene state
let sceneRoot = null;
let sceneArmature = null;
let sceneTicker = null;
let viewportSyncHandler = null;
let part1State = null; // { assets, ring, targetId, rotating }
let part2State = null; // { logoId, textId, flipSeq }

function getViewH() {
    return window.VIEWPORT?.viewH || DEFAULT_VIEW_H;
}

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function readSavedPartNo() {
    try {
        const raw = localStorage.getItem(STORAGE_PART_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            const p = Number(parsed?.selectPart);
            if (p === 1 || p === 2) return p;
        }
    } catch {}
    return 1;
}

function savePartNo(partNo) {
    try {
        localStorage.setItem(STORAGE_PART_KEY, JSON.stringify({ selectPart: partNo }));
    } catch {}
}

function loadUiState() {
    try {
        const raw = sessionStorage.getItem(STORAGE_UI_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function saveUiState(root) {
    if (!root) return;
    const prev = loadUiState() || {};
    const openChaptersByPart = { ...(prev.openChaptersByPart || {}) };
    const scrollTopByPart = { ...(prev.scrollTopByPart || {}) };

    for (const part of [1, 2]) {
        const wrap = root.querySelector(part === 1 ? '#questListWrap' : '#questListWrapSeason2');
        if (!wrap) continue;
        const openIds = [];
        wrap.querySelectorAll('.chapter.open[data-chapter-id]').forEach((el) => {
            openIds.push(Number(el.dataset.chapterId));
        });
        openChaptersByPart[part] = openIds;
        // Hidden wrappers (inactive Arc or deferred teardown after hideAllViews)
        // report scrollTop === 0; keep the last visible scrollTop instead.
        if (wrap.clientHeight > 0) {
            scrollTopByPart[part] = wrap.scrollTop;
        }
    }

    try {
        sessionStorage.setItem(STORAGE_UI_STATE_KEY, JSON.stringify({
            partNo: activePartNo,
            openChaptersByPart,
            scrollTopByPart,
        }));
    } catch {}
}

export async function loadSubQuestCatalog() {
    if (subCatalogCache && subCatalogIndex) {
        return { catalog: subCatalogCache, index: subCatalogIndex };
    }
    const resp = await fetch(SUB_CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${SUB_CATALOG_URL}: ${resp.status}`);
    const data = await resp.json();
    const sectionById = new Map();
    const chapterById = new Map();
    for (const partList of [data.part1 || [], data.part2 || []]) {
        for (const ch of partList) {
            chapterById.set(Number(ch.chapterId), ch);
            for (const sec of ch.sectionList || []) {
                sectionById.set(Number(sec.sectionId), { section: sec, chapter: ch });
            }
        }
    }
    subCatalogCache = data;
    subCatalogIndex = { sectionById, chapterById };
    return { catalog: subCatalogCache, index: subCatalogIndex };
}

function loadPart1Assets() {
    if (!part1AssetsPromise) {
        part1AssetsPromise = getImageNativeBase()
            .then((base) => loadCocosBackgroundAssets(`${base}/scene/anotherQuest/1nd/web_0021.ExportJson.gz`))
            .catch((err) => {
                part1AssetsPromise = null;
                throw err;
            });
    }
    return part1AssetsPromise;
}

function loadPart2Assets() {
    if (!part2AssetsPromise) {
        part2AssetsPromise = getImageNativeBase()
            .then((base) => loadCocosBackgroundAssets(`${base}/scene/anotherQuest/2nd/anime/another_quest_2nd_bg.ExportJson.gz`))
            .catch((err) => {
                part2AssetsPromise = null;
                throw err;
            });
    }
    return part2AssetsPromise;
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

function loadPart2LogoTexture(logoId) {
    const id = Math.max(1, Math.min(7, Number(logoId) || 7));
    if (part2LogoTexCache.has(id)) return part2LogoTexCache.get(id);
    const pad = String(id).padStart(2, '0');
    const promise = getImageNativeBase()
        .then((base) => fetchImageTexture(`${base}/scene/anotherQuest/2nd/logo/another_quest_2nd_logo_${pad}.png`))
        .catch((err) => {
            console.warn('[sub-quest] Failed to load Part 2 logo:', id, err);
            part2LogoTexCache.delete(id);
            return null;
        });
    part2LogoTexCache.set(id, promise);
    return promise;
}

function loadPart2TextTexture(textId) {
    const id = Math.max(1, Math.min(11, Number(textId) || 1));
    if (part2TextTexCache.has(id)) return part2TextTexCache.get(id);
    const pad = String(id).padStart(2, '0');
    const rel = `image_native/scene/anotherQuest/2nd/sub_chap_text/another_quest_2nd_sub_chap_text_${pad}.png`;
    const enUrl = `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`;
    const promise = fetchImageTexture(enUrl)
        .catch(() => getImageNativeBase().then((base) =>
            fetchImageTexture(`${base}/scene/anotherQuest/2nd/sub_chap_text/another_quest_2nd_sub_chap_text_${pad}.png`)
        ))
        .catch((err) => {
            console.warn('[sub-quest] Failed to load Part 2 chapter text:', id, err);
            part2TextTexCache.delete(id);
            return null;
        });
    part2TextTexCache.set(id, promise);
    return promise;
}

function prefetchPart2MediaInBackground() {
    for (let i = 1; i <= 7; i++) loadPart2LogoTexture(i);
    for (let i = 1; i <= 11; i++) loadPart2TextTexture(i);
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

function teardownSubQuestScene() {
    if (viewportSyncHandler) {
        window.removeEventListener('mrv2:viewportChange', viewportSyncHandler);
        viewportSyncHandler = null;
    }
    if (sceneTicker && window.app?.ticker) {
        window.app.ticker.remove(sceneTicker);
        sceneTicker = null;
    }
    if (sceneArmature) {
        try {
            sceneArmature.onMovementEvent = null;
            sceneArmature.stop();
        } catch {}
        sceneArmature = null;
    }
    if (sceneRoot) {
        try {
            if (sceneRoot.parent) sceneRoot.parent.removeChild(sceneRoot);
            sceneRoot.destroy({ children: true });
        } catch {}
        sceneRoot = null;
    }
    part1State = null;
    part2State = null;
}

function applyPart1RingTextures(arm, assets, ring) {
    for (let slot = 0; slot < 5; slot++) {
        const charaId = ring[slot];
        const offTex = assets.textures[`web_0021_${charaId}_01.png`];
        const onTex = assets.textures[`web_0021_${charaId}_02.png`];
        if (offTex) arm.setBoneDisplayTexture(`gem_off_0${slot}`, offTex, 0);
        if (onTex) arm.setBoneDisplayTexture(`gem_on_0${slot}`, onTex, 0);
    }
}

// CocosStudio flattens bone z-order globally; in web_0021.ExportJson the empty
// parent bones trans_00..04 carry z=12..16 (inverted relative to gem_off_00..04
// z=9,7,3,1,5). Sort trans_00..04 by rotated foreground Y + gem setupZ so the
// front Soul Gem always draws in front during both idle stay and 72° rotations.
function sortPart1SoulGemSlots(arm) {
    const transformBone = arm?.bones?.transform;
    if (!transformBone) return;
    const b = Math.sin(transformBone.skew.y) * transformBone.scale.x;
    const d = Math.cos(-transformBone.skew.x) * transformBone.scale.y;
    for (let slot = 0; slot < 5; slot++) {
        const slotBone = arm.bones[`trans_0${slot}`];
        if (!slotBone) continue;
        const rotY = b * slotBone.x + d * slotBone.y;
        slotBone.zOrder = rotY * 100 + SLOT_SETUP_Z[slot];
    }
    transformBone.children.sort((a, bNode) => (a.zOrder || 0) - (bNode.zOrder || 0));
}

function hidePart1DummySprites(arm) {
    const dummyBoneNames = ['transform', 'trans_00', 'trans_01', 'trans_02', 'trans_03', 'trans_04'];
    for (const name of dummyBoneNames) {
        const bone = arm.bones[name];
        if (!bone?.displays) continue;
        for (const disp of bone.displays) {
            if (disp && disp instanceof PIXI.Sprite) {
                disp.alpha = 0;
            }
        }
    }
}

function computeIsRightRotation(ring, targetId) {
    const idx = ring.indexOf(targetId);
    // Exact match to SubQuestView.js: index 1 (left-mid) or 2 (back-left) rotates left;
    // index 3 (back-right) or 4 (right-mid) rotates right.
    return !(idx === 1 || idx === 2);
}

function mountPart1Scene(assets, initialBgId) {
    teardownSubQuestScene();
    const startId = SOUL_GEM_RINGS[initialBgId] ? Number(initialBgId) : 2001;
    const ring = [...SOUL_GEM_RINGS[startId]];

    const root = new PIXI.Container();
    root.name = 'subQuestPart1Root';
    const arm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
    arm.position.set(WORLD_W / 2, getViewH() / 2);
    hidePart1DummySprites(arm);
    applyPart1RingTextures(arm, assets, ring);

    part1State = {
        assets,
        ring,
        targetId: startId,
        rotating: false,
    };

    arm.onMovementEvent = (eventType, movName) => {
        if (!part1State || sceneArmature !== arm || eventType !== 'complete') return;
        if (movName !== 'rotation_r' && movName !== 'rotation_l') return;

        if (movName === 'rotation_r') {
            part1State.ring.unshift(part1State.ring.pop());
        } else {
            part1State.ring.push(part1State.ring.shift());
        }
        applyPart1RingTextures(arm, part1State.assets, part1State.ring);

        if (part1State.ring[0] !== part1State.targetId) {
            const nextRight = computeIsRightRotation(part1State.ring, part1State.targetId);
            arm.play(nextRight ? 'rotation_r' : 'rotation_l', false);
            arm.update(0);
            sortPart1SoulGemSlots(arm);
        } else {
            part1State.rotating = false;
            arm.play('stay', true);
            arm.update(0);
            sortPart1SoulGemSlots(arm);
        }
    };

    arm.play('stay', true);
    arm.update(0);
    sortPart1SoulGemSlots(arm);

    root.addChild(arm);
    mountSceneRoot(root);
    sceneRoot = root;
    sceneArmature = arm;

    sceneTicker = (delta) => {
        if (!arm.destroyed && sceneArmature === arm) {
            arm.update(delta / 60);
            sortPart1SoulGemSlots(arm);
        }
    };
    window.app?.ticker?.add(sceneTicker);

    viewportSyncHandler = () => {
        if (sceneArmature && !sceneArmature.destroyed) {
            sceneArmature.position.set(WORLD_W / 2, getViewH() / 2);
        }
    };
    window.addEventListener('mrv2:viewportChange', viewportSyncHandler);
}

function rotatePart1To(nextId) {
    const targetId = Number(nextId);
    if (!part1State || !sceneArmature || !SOUL_GEM_RINGS[targetId]) return;
    if (part1State.targetId === targetId) return;

    part1State.targetId = targetId;
    if (part1State.rotating) return;
    if (part1State.ring[0] === targetId) return;

    const isRight = computeIsRightRotation(part1State.ring, targetId);
    part1State.rotating = true;
    sceneArmature.play(isRight ? 'rotation_r' : 'rotation_l', false);
    sceneArmature.update(0);
    sortPart1SoulGemSlots(sceneArmature);
}

function mountPart2Scene(assets, { logoId, textId, logoTex, textTex }) {
    teardownSubQuestScene();

    const root = new PIXI.Container();
    root.name = 'subQuestPart2Root';
    const arm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
    arm.position.set(WORLD_W / 2, getViewH() / 2);

    if (logoTex) arm.setBoneDisplayTexture('logo_team', logoTex, 0);
    if (textTex) arm.setBoneDisplayTexture('sub_chap_text', textTex, 0);

    part2State = {
        logoId: Number(logoId) || 7,
        textId: Number(textId) || 1,
        flipSeq: 0,
    };

    arm.onMovementEvent = (eventType, movName) => {
        if (!part2State || sceneArmature !== arm || eventType !== 'complete') return;
        if (movName === 'cover_page') {
            arm.play('open_page', false);
            arm.update(0);
        } else if (movName === 'open_page') {
            arm.play('stay_page', true);
            arm.update(0);
        }
    };

    // Match native AnotherQuestPart2View::onCachePreloadDone: cover_page -> open_page -> stay_page.
    arm.play('cover_page', false);
    arm.update(0);

    root.addChild(arm);
    mountSceneRoot(root);
    sceneRoot = root;
    sceneArmature = arm;

    sceneTicker = (delta) => {
        if (!arm.destroyed && sceneArmature === arm) {
            arm.update(delta / 60);
        }
    };
    window.app?.ticker?.add(sceneTicker);

    viewportSyncHandler = () => {
        if (sceneArmature && !sceneArmature.destroyed) {
            sceneArmature.position.set(WORLD_W / 2, getViewH() / 2);
        }
    };
    window.addEventListener('mrv2:viewportChange', viewportSyncHandler);
}

async function flipPart2To(nextLogoId, nextTextId, token) {
    const logoId = Number(nextLogoId) || 7;
    const textId = Number(nextTextId) || 1;
    if (!part2State || !sceneArmature) return;
    if (part2State.logoId === logoId && part2State.textId === textId) return;

    part2State.logoId = logoId;
    part2State.textId = textId;
    const seq = ++part2State.flipSeq;
    const targetArm = sceneArmature;

    const [logoTex, textTex] = await Promise.all([
        loadPart2LogoTexture(logoId),
        loadPart2TextTexture(textId),
    ]);
    if (token !== routeToken || !part2State || sceneArmature !== targetArm || seq !== part2State.flipSeq) {
        return;
    }

    if (logoTex) targetArm.setBoneDisplayTexture('logo_team', logoTex, 0);
    if (textTex) targetArm.setBoneDisplayTexture('sub_chap_text', textTex, 0);

    // Match native AnotherQuestPart2View::notify: swap bones, play open_page -> stay_page.
    targetArm.play('open_page', false);
    targetArm.update(0);
}

function computeSectionState(section, clearedSet) {
    const battles = Array.isArray(section?.battles) ? section.battles : [];
    if (battles.length === 0) return 'new';
    let clearedCount = 0;
    for (const b of battles) {
        if (clearedSet.has(Number(b.id))) clearedCount++;
    }
    if (clearedCount === 0) return 'new';
    if (clearedCount >= battles.length) return 'comp';
    return 'clear';
}

function renderSubChapterList(listEl, chapters, openChapterIds, clearedSet) {
    listEl.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (const ch of chapters) {
        const isOpen = openChapterIds.has(Number(ch.chapterId));
        const chLi = document.createElement('li');
        chLi.id = `sub_chapter_${ch.chapterId}`;
        chLi.className = `chapter scrollElm se_decide${isOpen ? ' open' : ''}`;
        chLi.dataset.chapterId = String(ch.chapterId);

        const descSections = [...(ch.sectionList || [])].sort(
            (a, b) => (b.sectionNo - a.sectionNo) || (b.sectionId - a.sectionId)
        );
        const topSec = descSections[0] || null;
        if (topSec?.areaMapId) chLi.dataset.areaMapId = String(topSec.areaMapId);
        if (topSec?.logoId) chLi.dataset.logoId = String(topSec.logoId);
        if (topSec?.textId) chLi.dataset.textId = String(topSec.textId);

        const titleWrap = document.createElement('div');
        titleWrap.className = 'chapterTitleWrap';

        const chNoSpan = document.createElement('span');
        chNoSpan.className = 'chapterNo';
        chNoSpan.innerHTML = `Ch <span>${ch.chapterNoForView}</span>`;
        titleWrap.appendChild(chNoSpan);

        const chTitleSpan = document.createElement('span');
        chTitleSpan.className = 'chapterTitle';
        chTitleSpan.textContent = ch.title;
        titleWrap.appendChild(chTitleSpan);

        const toggleBtn = document.createElement('span');
        toggleBtn.className = 'toggleBtn';
        titleWrap.appendChild(toggleBtn);

        chLi.appendChild(titleWrap);

        const secUl = document.createElement('ul');
        secUl.className = 'sectionList';

        for (const sec of descSections) {
            const battles = Array.isArray(sec.battles) ? sec.battles : [];
            const secState = computeSectionState(sec, clearedSet);
            const secCleared = secState === 'comp';

            const secLi = document.createElement('li');
            secLi.className = `section se_decide${isOpen ? ' scrollElm' : ''}`;
            secLi.dataset.chapterId = String(ch.chapterId);
            secLi.dataset.sectionId = String(sec.sectionId);
            if (sec.areaMapId) secLi.dataset.areaMapId = String(sec.areaMapId);
            if (sec.logoId) secLi.dataset.logoId = String(sec.logoId);
            if (sec.textId) secLi.dataset.textId = String(sec.textId);

            const stateEl = document.createElement('span');
            stateEl.className = `sectionState ${secState}`;
            secLi.appendChild(stateEl);

            const treasureEl = document.createElement('span');
            treasureEl.className = 'treasure';
            const treasureTitle = document.createElement('div');
            treasureTitle.className = 'title';
            treasureEl.appendChild(treasureTitle);
            const rewardImg = document.createElement('img');
            rewardImg.src = resolveRewardIconSrc(sec.clearRewardCode, sec.chestColor, secCleared);
            rewardImg.alt = '';
            rewardImg.onerror = () => {
                rewardImg.onerror = null;
                rewardImg.src = magicaUrl(`resource/image_web/common/treasure/${(sec.chestColor || 'gold_close').toLowerCase()}.png`);
            };
            treasureEl.appendChild(rewardImg);
            secLi.appendChild(treasureEl);

            const secNoEl = document.createElement('span');
            secNoEl.className = 'sectionNo';
            secNoEl.textContent = `Ch.${ch.chapterNoForView}: Ep.${sec.sectionNo}`;
            secLi.appendChild(secNoEl);

            const secTitleEl = document.createElement('span');
            secTitleEl.className = 'sectionTitle';
            secTitleEl.textContent = sec.title;
            secLi.appendChild(secTitleEl);

            const tipEl = document.createElement('span');
            tipEl.className = 'questTip';
            for (const b of battles) {
                const dot = document.createElement('span');
                dot.className = clearedSet.has(Number(b.id)) ? 'comp' : 'new';
                tipEl.appendChild(dot);
            }
            secLi.appendChild(tipEl);

            secUl.appendChild(secLi);
        }

        chLi.appendChild(secUl);
        frag.appendChild(chLi);
    }

    listEl.appendChild(frag);
}

function getActiveScrollWrap(root) {
    return root.querySelector(activePartNo === 1 ? '#questListWrap' : '#questListWrapSeason2');
}

function getVisibleScrollRows(wrap) {
    if (!wrap) return [];
    return Array.from(wrap.querySelectorAll('.scrollElm'));
}

function getFocusedRowInfo(root, scrollTopOverride = null) {
    const wrap = getActiveScrollWrap(root);
    if (!wrap) return null;
    const rows = getVisibleScrollRows(wrap);
    if (rows.length === 0) return null;
    const top = scrollTopOverride !== null ? scrollTopOverride : wrap.scrollTop;
    const idx = Math.max(0, Math.min(rows.length - 1, Math.round(top / ROW_HEIGHT)));
    const row = rows[idx];
    return {
        idx,
        row,
        areaMapId: Number(row?.dataset.areaMapId) || 2001,
        logoId: Number(row?.dataset.logoId) || 7,
        textId: Number(row?.dataset.textId) || 1,
    };
}

function syncFocusFromScroll(root, token) {
    const info = getFocusedRowInfo(root);
    if (!info) return;
    if (activePartNo === 1) {
        rotatePart1To(info.areaMapId);
    } else {
        flipPart2To(info.logoId, info.textId, token);
    }
}

function bindDragAndSnapScroll(wrap, root, token, signal) {
    let dragging = false;
    let moved = false;
    let startY = 0;
    let startScrollTop = 0;
    let rafId = null;
    let snapTimer = null;

    const scheduleSnap = () => {
        if (snapTimer) clearTimeout(snapTimer);
        snapTimer = setTimeout(() => {
            snapTimer = null;
            if (dragging || token !== routeToken) return;
            const rows = getVisibleScrollRows(wrap);
            if (rows.length === 0) return;
            const idx = Math.max(0, Math.min(rows.length - 1, Math.round(wrap.scrollTop / ROW_HEIGHT)));
            const targetTop = idx * ROW_HEIGHT;
            if (Math.abs(wrap.scrollTop - targetTop) > 1) {
                wrap.scrollTo({ top: targetTop, behavior: 'smooth' });
            }
            syncFocusFromScroll(root, token);
        }, 140);
    };

    wrap.addEventListener('scroll', () => {
        if (token !== routeToken) return;
        if (rafId === null) {
            rafId = requestAnimationFrame(() => {
                rafId = null;
                if (token !== routeToken) return;
                syncFocusFromScroll(root, token);
            });
        }
        if (!dragging) scheduleSnap();
    }, { passive: true, signal });

    wrap.addEventListener('dragstart', (e) => e.preventDefault(), { signal });

    wrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.pointerType === 'touch') return;
        dragging = true;
        moved = false;
        startY = e.clientY;
        startScrollTop = wrap.scrollTop;
        if (snapTimer) {
            clearTimeout(snapTimer);
            snapTimer = null;
        }
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / scale;
        if (!moved && Math.abs(dy) > 6) {
            moved = true;
            markDragScroll();
        }
        if (moved) {
            wrap.scrollTop = startScrollTop - dy;
        }
    }, { signal });

    const finishDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) {
            markDragScroll();
            scheduleSnap();
        }
    };
    window.addEventListener('pointerup', finishDrag, { signal });
    window.addEventListener('pointercancel', finishDrag, { signal });

    signal.addEventListener('abort', () => {
        if (rafId !== null) cancelAnimationFrame(rafId);
        if (snapTimer) clearTimeout(snapTimer);
    });
}

function bindTouchFeedback(root, signal) {
    let pressed = null;
    const clear = () => {
        if (pressed) {
            pressed.classList.remove('touch');
            pressed = null;
        }
    };
    root.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.TE');
        if (!el || el.classList.contains('off')) return;
        clear();
        pressed = el;
        el.classList.add('touch');
    }, { signal });
    window.addEventListener('pointerup', clear, { signal });
    window.addEventListener('pointercancel', clear, { signal });
    signal.addEventListener('abort', clear);
}

async function preloadSceneForPart(partNo, info) {
    const bgTarget = partNo === 1 ? PART1_BG : PART2_BG;
    if (partNo === 1) {
        const [, assets] = await Promise.all([
            preloadBg(bgTarget).catch((err) => console.warn('[sub-quest] BG preload failed:', err)),
            loadPart1Assets().catch((err) => {
                console.warn('[sub-quest] Part 1 Soul Gem armature load failed:', err);
                return null;
            }),
        ]);
        return { bgTarget, assets };
    }
    const [, assets, logoTex, textTex] = await Promise.all([
        preloadBg(bgTarget).catch((err) => console.warn('[sub-quest] BG preload failed:', err)),
        loadPart2Assets().catch((err) => {
            console.warn('[sub-quest] Part 2 Diarium armature load failed:', err);
            return null;
        }),
        loadPart2LogoTexture(info?.logoId || 7),
        loadPart2TextTexture(info?.textId || 1),
    ]);
    return { bgTarget, assets, logoTex, textTex };
}

function mountSceneForPart(partNo, preloaded, info) {
    if (!preloaded?.assets) return;
    if (partNo === 1) {
        mountPart1Scene(preloaded.assets, info?.areaMapId || 2001);
    } else {
        mountPart2Scene(preloaded.assets, {
            logoId: info?.logoId || 7,
            textId: info?.textId || 1,
            logoTex: preloaded.logoTex,
            textTex: preloaded.textTex,
        });
        prefetchPart2MediaInBackground();
    }
}

export async function enterSubQuest({ fromRoute = null, releaseOutgoing, onReadyChrome, onReveal, onBeforeReveal } = {}) {
    const token = ++routeToken;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    teardownSubQuestScene();

    setBgWebcamVideo(null);
    setBgPortrait(false);

    const root = document.getElementById('SubQuest');
    if (!root) return;

    const fromMyPage = fromRoute === 'MyPage';
    const fromBlackBeat = fromRoute === 'QuestBattleSelect';
    const minConnectMs = fromMyPage ? 180 : (fromRoute ? 140 : 0);
    const connectStart = performance.now();

    const bgmPrepPromise = prepareBgm(QUEST_BGM).catch((err) => {
        console.warn('[sub-quest] Quest BGM pre-decode failed:', err);
    });

    const { catalog } = await loadSubQuestCatalog();
    if (token !== routeToken) return;

    // Deep-link support: #/SubQuest?part=<1|2>&chapter=<chapterId>
    const hashQueryIdx = window.location.hash.indexOf('?');
    const hashParams = hashQueryIdx >= 0 ? new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1)) : null;
    const reqPart = Number(hashParams?.get('part'));
    const reqChapterId = Number(hashParams?.get('chapter'));

    activePartNo = (reqPart === 1 || reqPart === 2) ? reqPart : readSavedPartNo();
    if (activePartNo === 2 && !(catalog.part2 && catalog.part2.length > 0)) {
        activePartNo = 1;
    }
    if (reqPart === 1 || reqPart === 2) {
        savePartNo(activePartNo);
    }
    const savedUi = loadUiState();
    const clearedSet = getClearedBattleIds();

    const part1Wrap = root.querySelector('#questListWrap');
    const part2Wrap = root.querySelector('#questListWrapSeason2');
    const part1List = root.querySelector('#questList');
    const part2List = root.querySelector('#questListSeason2');
    const partToggleWrap = root.querySelector('#partToggleWrap');

    const applyPartClasses = () => {
        root.classList.toggle('season1', activePartNo === 1);
        root.classList.toggle('season2', activePartNo === 2);
        part1Wrap?.classList.toggle('hide', activePartNo !== 1);
        part2Wrap?.classList.toggle('hide', activePartNo !== 2);
        partToggleWrap?.classList.toggle('none', !(catalog.part2 && catalog.part2.length > 0));
    };

    const openP1 = new Set(savedUi?.openChaptersByPart?.[1] || []);
    const openP2 = new Set(savedUi?.openChaptersByPart?.[2] || []);
    if (reqChapterId) {
        if (activePartNo === 2) openP2.add(reqChapterId);
        else openP1.add(reqChapterId);
    }

    renderSubChapterList(part1List, catalog.part1 || [], openP1, clearedSet);
    renderSubChapterList(part2List, catalog.part2 || [], openP2, clearedSet);
    applyPartClasses();

    let savedScroll = savedUi?.scrollTopByPart?.[activePartNo] ?? 0;
    if (reqChapterId) {
        const activeList = activePartNo === 2 ? part2List : part1List;
        const elms = activeList ? Array.from(activeList.querySelectorAll('.scrollElm')) : [];
        const targetIdx = elms.findIndex((el) => {
            const ch = el.closest('.chapter[data-chapter-id]');
            return ch && Number(ch.dataset.chapterId) === reqChapterId;
        });
        if (targetIdx >= 0) savedScroll = targetIdx * ROW_HEIGHT;
    }
    const initialInfo = getFocusedRowInfo(root, savedScroll);
    const initialIdx = initialInfo?.idx ?? 0;

    const [preloaded] = await Promise.all([
        preloadSceneForPart(activePartNo, initialInfo),
        bgmPrepPromise,
    ]);
    if (token !== routeToken) return;

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    if (fromMyPage) {
        releaseOutgoing?.();
        clearStageModels();
        startBgm(QUEST_BGM, { crossfadeMs: 1500 }).catch(() => {});
        await waitMs(120);
        if (token !== routeToken) return;

        changeBg(preloaded.bgTarget, { crossfadeMs: 300 }).catch((err) => {
            console.warn('[sub-quest] Failed to crossfade initial BG:', err);
        });
        onReadyChrome?.();
        await waitMs(300);
        if (token !== routeToken) return;
    } else if (fromBlackBeat) {
        releaseOutgoing?.();
        clearStageModels();
        await removeBg();
        if (token !== routeToken) return;
        await waitMs(140);
        if (token !== routeToken) return;

        startBgm(QUEST_BGM);
        onReadyChrome?.();
        changeBg(preloaded.bgTarget, { crossfadeMs: 300, fadeFromBlack: true }).catch((err) => {
            console.warn('[sub-quest] Failed to fade in initial BG from black:', err);
        });
        await waitMs(300);
        if (token !== routeToken) return;
    } else {
        releaseOutgoing?.();
        clearStageModels();
        changeBg(preloaded.bgTarget, { crossfadeMs: 260 }).catch((err) => {
            console.warn('[sub-quest] Failed to switch BG:', err);
        });
        startBgm(QUEST_BGM);
        onReadyChrome?.();
        if (fromRoute) {
            await waitMs(260);
            if (token !== routeToken) return;
        }
    }

    // Mount Soul Gems (Arc 1) or Puella Magi Diarium (Arc 2 cover_page -> open_page -> stay_page)
    // right as the screen reveals so the book opening animation is visible.
    mountSceneForPart(activePartNo, preloaded, initialInfo);

    const revealPromise = typeof onReveal === 'function'
        ? onReveal()
        : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);

    const activeWrap = getActiveScrollWrap(root);
    if (activeWrap) {
        activeWrap.scrollTop = initialIdx * ROW_HEIGHT;
        requestAnimationFrame(() => {
            if (token !== routeToken) return;
            activeWrap.scrollTop = initialIdx * ROW_HEIGHT;
        });
    }

    await revealPromise;
    if (token !== routeToken) return;

    const controller = new AbortController();
    activeController = controller;
    const { signal } = controller;

    bindTouchFeedback(root, signal);
    if (part1Wrap) bindDragAndSnapScroll(part1Wrap, root, token, signal);
    if (part2Wrap) bindDragAndSnapScroll(part2Wrap, root, token, signal);

    // Chapter expand/collapse & Episode navigation
    const handleListClick = (e) => {
        if (isDragScrollActive()) return;

        const secLi = e.target.closest('.section[data-section-id]');
        if (secLi) {
            const sectionId = Number(secLi.dataset.sectionId);
            if (!sectionId) return;
            saveUiState(root);
            window.location.hash = `#/QuestBattleSelect/${sectionId}`;
            return;
        }

        const titleWrap = e.target.closest('.chapterTitleWrap');
        if (titleWrap) {
            const chLi = titleWrap.closest('.chapter[data-chapter-id]');
            if (!chLi) return;
            const nowOpen = chLi.classList.toggle('open');
            chLi.querySelectorAll('.section').forEach((s) => s.classList.toggle('scrollElm', nowOpen));
            saveUiState(root);
            syncFocusFromScroll(root, token);
        }
    };
    part1List?.addEventListener('click', handleListClick, { signal });
    part2List?.addEventListener('click', handleListClick, { signal });

    // Arc 1 <-> Arc 2 toggle
    let switchingPart = false;
    root.querySelector('#partToggle')?.addEventListener('click', async () => {
        if (isDragScrollActive() || switchingPart) return;
        switchingPart = true;
        try {
            saveUiState(root);
            activePartNo = activePartNo === 1 ? 2 : 1;
            savePartNo(activePartNo);

            teardownSubQuestScene();
            applyPartClasses();

            const nextWrap = getActiveScrollWrap(root);
            const nextSaved = loadUiState()?.scrollTopByPart?.[activePartNo] ?? 0;
            const nextInfo = getFocusedRowInfo(root, nextSaved);
            if (nextWrap) {
                nextWrap.scrollTop = (nextInfo?.idx ?? 0) * ROW_HEIGHT;
            }

            const nextPreloaded = await preloadSceneForPart(activePartNo, nextInfo);
            if (token !== routeToken) return;

            changeBg(nextPreloaded.bgTarget, { crossfadeMs: 220 }).catch((err) => {
                console.warn('[sub-quest] Failed to switch Arc BG:', err);
            });
            mountSceneForPart(activePartNo, nextPreloaded, nextInfo);
        } finally {
            switchingPart = false;
        }
    }, { signal });

    // Bottom Quest Tab Bar
    root.querySelector('#questLinkBtnWrap')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-href]');
        if (!li || li.classList.contains('current')) return;
        const href = li.dataset.href;
        if (href === '#/MainQuest' || href === '#/CharaQuest' || href === '#/EventQuest') {
            saveUiState(root);
            window.location.hash = href;
        }
    }, { signal });
}

export function leaveSubQuest() {
    routeToken++;
    closeStoryPopup({ immediate: true });
    const root = document.getElementById('SubQuest');
    if (root) saveUiState(root);
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    teardownSubQuestScene();
}
