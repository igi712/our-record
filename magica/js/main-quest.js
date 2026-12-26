// magica/js/main-quest.js — Main Story (#/MainQuest) screen controller & shared Main Quest catalog/state.

import { repoUrl, magicaUrl } from './paths.js';
import { changeBg, preloadBg, prefetchBg, removeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { openStoryNoticePopup, closeStoryPopup } from './popups.js';

export const QUEST_BGM = 'bgm04_movie12_hca.hca';

const CATALOG_URL = repoUrl('assets/mainQuestCatalog.json');
const STORAGE_PART_KEY = 'MainQuestSelectPart';
const STORAGE_CLEARED_KEY = 'mrMainQuestClearedBattles';
const STORAGE_SEEN_OUTLINES_KEY = 'mrMainQuestSeenOutlines';
const STORAGE_UI_STATE_KEY = 'mrMainQuestUiState';
const ROW_HEIGHT = 114;
const MAP_BG_PREFETCH_RADIUS = 2;

let catalogCache = null;
let catalogIndex = null;
let mainQuestMode = 'NORMAL'; // 'NORMAL' | 'HARD'
let activePartNo = 1;
let activeController = null;
let routeToken = 0;
let currentChapterTitleId = null;
let currentMapBgKey = null;
let activeSpecialChapterId = null;
let lastMapPointId = null;

export function getActiveSpecialChapterId() {
    return activeSpecialChapterId;
}

export function setActiveSpecialChapterId(chapterId) {
    const id = Number(chapterId);
    activeSpecialChapterId = Number.isFinite(id) && id > 0 ? id : null;
}

export function getLastMapPointId() {
    return lastMapPointId;
}

export function setLastMapPointId(pointId) {
    const id = Number(pointId);
    lastMapPointId = Number.isFinite(id) && id > 0 ? id : null;
}

export function getQuestBackRouteForSection(sectionId) {
    const id = Number(sectionId);
    if (id >= 103400 && id <= 104099) {
        return '#/PuellaHistoriaTop';
    }
    if (id >= 200000 && id < 300000) {
        return '#/SubQuest';
    }
    if ((id >= 300000 && id < 400000) || (id >= 700000 && id < 800000)) {
        return '#/CharaQuest';
    }
    const entry = catalogIndex?.sectionById?.get(id);
    const ch = entry?.chapter;
    if (ch?.chapterType === 'BRANCH') {
        return `#/MainQuestBranch/${ch.chapterId}`;
    }
    if (ch?.chapterType === 'SINGLERAID') {
        return `#/MainQuestSingleRaid/${ch.chapterId}`;
    }
    return '#/MainQuest';
}

function readSavedPartNo() {
    try {
        const raw = localStorage.getItem(STORAGE_PART_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && (parsed.selectPart === 1 || parsed.selectPart === 2)) {
                return parsed.selectPart;
            }
        }
    } catch {}
    return 1;
}

function savePartNo(partNo) {
    try {
        localStorage.setItem(STORAGE_PART_KEY, JSON.stringify({ selectPart: partNo }));
    } catch {}
}

export function getMainQuestMode() {
    return mainQuestMode;
}

export function setMainQuestMode(mode) {
    mainQuestMode = mode === 'HARD' ? 'HARD' : 'NORMAL';
}

export function getClearedBattleIds() {
    try {
        const raw = localStorage.getItem(STORAGE_CLEARED_KEY);
        if (!raw) return new Set();
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? new Set(arr.map(Number)) : new Set();
    } catch {
        return new Set();
    }
}

export function markBattleCleared(battleId) {
    const id = Number(battleId);
    if (!Number.isFinite(id)) return;
    const set = getClearedBattleIds();
    if (set.has(id)) return;
    set.add(id);
    try {
        localStorage.setItem(STORAGE_CLEARED_KEY, JSON.stringify(Array.from(set)));
    } catch {}
}

export function hasSeenSectionOutline(sectionId) {
    try {
        const raw = localStorage.getItem(STORAGE_SEEN_OUTLINES_KEY);
        if (!raw) return false;
        const arr = JSON.parse(raw);
        return Array.isArray(arr) && arr.includes(Number(sectionId));
    } catch {
        return false;
    }
}

export function markSectionOutlineSeen(sectionId) {
    const id = Number(sectionId);
    if (!Number.isFinite(id)) return;
    try {
        const raw = localStorage.getItem(STORAGE_SEEN_OUTLINES_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        const list = Array.isArray(arr) ? arr : [];
        if (!list.includes(id)) {
            list.push(id);
            localStorage.setItem(STORAGE_SEEN_OUTLINES_KEY, JSON.stringify(list));
        }
    } catch {}
}

export function resolveRewardIconSrc(rewardCode, chestColor, cleared) {
    if (cleared && rewardCode) {
        const lc = String(rewardCode).toLowerCase();
        if (lc.startsWith('item_')) {
            const parts = lc.split('_');
            if (parts.length >= 3) {
                const itemName = parts.slice(1, -1).join('_');
                return magicaUrl(`resource/image_web/item/main/${itemName}.png`);
            }
        }
    }
    const chest = String(chestColor || 'bronze_close').toLowerCase();
    return magicaUrl(`resource/image_web/common/treasure/${chest}.png`);
}

export function getBattlesForMode(section, mode = mainQuestMode) {
    const all = Array.isArray(section?.battles) ? section.battles : [];
    const filtered = all.filter((b) => b.type === mode || b.type === 'NONE');
    if (filtered.length > 0) return filtered;
    if (mode === 'NORMAL' && Array.isArray(section?.fallbackStories) && section.fallbackStories.length > 0) {
        return section.fallbackStories.map((sid, idx) => ({
            id: section.sectionId * 100 + idx + 1,
            idx: idx + 1,
            type: 'NONE',
            stories: [sid],
        }));
    }
    return [];
}

export async function loadMainQuestCatalog() {
    if (catalogCache && catalogIndex) {
        return { catalog: catalogCache, index: catalogIndex };
    }
    const resp = await fetch(CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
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
    catalogCache = data;
    catalogIndex = { sectionById, chapterById };
    return { catalog: catalogCache, index: catalogIndex };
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
        // Hidden wrappers (inactive Arc or display: none during teardown)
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

export function chapterTitleImageUrl(chapterId) {
    const id = Number(chapterId);
    const filename = id < 24 ? `chapter_${id}_a.png` : `chapter_${id}.png`;
    return magicaUrl(`resource/image_web/chapter/${filename}`);
}

function chapterBannerBgUrl(chapterId, isChallenge) {
    const prefix = isChallenge ? 'bg_chapter_challenge_' : 'bg_chapter_';
    return magicaUrl(`resource/image_web/page/quest/main/titleBg/${prefix}${chapterId}.png`);
}

function mapBgTargetFromRow(rowEl) {
    if (!rowEl) return null;
    const mapId = rowEl.dataset.mapId;
    const mapExt = rowEl.dataset.mapExt || 'ExportJson';
    if (!mapId) return null;
    const file = `bg_map_${mapId}.${mapExt}`;
    return {
        id: `quest_top:${file}`,
        dir: 'quest_top',
        file,
    };
}

const prefetchedChapterTitleUrls = new Set();

function prefetchChapterTitleImage(chapterId) {
    const id = Number(chapterId);
    if (!id) return;
    const url = chapterTitleImageUrl(id);
    if (prefetchedChapterTitleUrls.has(url)) return;
    prefetchedChapterTitleUrls.add(url);
    const img = new Image();
    img.onload = img.onerror = () => {
        img.onload = null;
        img.onerror = null;
    };
    img.src = url;
}

function prefetchNearbyFocusAssets(root, rows, idx, token) {
    if (token !== routeToken) return;

    // Prefetch all chapter title PNGs for the active Arc (small HTTP-cached images, no VRAM cost).
    for (const row of rows) {
        const chapterId = Number(row.dataset.chapterId);
        if (chapterId) prefetchChapterTitleImage(chapterId);
    }

    const currentBg = mapBgTargetFromRow(rows[idx]);
    const seenBgIds = new Set(currentBg ? [currentBg.id] : []);

    // Collect up to MAP_BG_PREFETCH_RADIUS unique map BGs in each direction so expanded
    // multi-episode chapters sharing one areaMapId don't block prefetching adjacent chapters.
    const forwardBgs = [];
    for (let i = idx + 1; i < rows.length && forwardBgs.length < MAP_BG_PREFETCH_RADIUS; i++) {
        const bgTarget = mapBgTargetFromRow(rows[i]);
        if (!bgTarget || seenBgIds.has(bgTarget.id)) continue;
        seenBgIds.add(bgTarget.id);
        forwardBgs.push(bgTarget);
    }
    const backwardBgs = [];
    for (let i = idx - 1; i >= 0 && backwardBgs.length < MAP_BG_PREFETCH_RADIUS; i--) {
        const bgTarget = mapBgTargetFromRow(rows[i]);
        if (!bgTarget || seenBgIds.has(bgTarget.id)) continue;
        seenBgIds.add(bgTarget.id);
        backwardBgs.push(bgTarget);
    }

    const bgEntries = [];
    const maxLen = Math.max(forwardBgs.length, backwardBgs.length);
    for (let i = 0; i < maxLen; i++) {
        if (forwardBgs[i]) bgEntries.push(forwardBgs[i]);
        if (backwardBgs[i]) bgEntries.push(backwardBgs[i]);
    }

    // Lowest priority: prefetch the landing row's title + BG for the inactive Arc so Arc switching is instant.
    const inactivePartNo = activePartNo === 1 ? 2 : 1;
    const inactiveWrap = root?.querySelector(inactivePartNo === 1 ? '#questListWrap' : '#questListWrapSeason2');
    const inactiveRows = getVisibleScrollRows(inactiveWrap);
    if (inactiveRows.length > 0) {
        const savedScroll = loadUiState()?.scrollTopByPart?.[inactivePartNo] ?? 0;
        const inactiveIdx = Math.max(0, Math.min(inactiveRows.length - 1, Math.round(savedScroll / ROW_HEIGHT)));
        const inactiveRow = inactiveRows[inactiveIdx];
        const inactiveChapId = Number(inactiveRow?.dataset.chapterId);
        if (inactiveChapId) prefetchChapterTitleImage(inactiveChapId);
        const inactiveBg = mapBgTargetFromRow(inactiveRow);
        if (inactiveBg && !seenBgIds.has(inactiveBg.id)) {
            seenBgIds.add(inactiveBg.id);
            bgEntries.push(inactiveBg);
        }
    }

    if (bgEntries.length > 0) {
        prefetchBg(bgEntries).catch(() => {});
    }
}

function formatChapterBadgeHtml(chapterNoForView) {
    if (String(chapterNoForView).toLowerCase() === 'prologue') {
        return '<span class="prologueText">Prologue</span>';
    }
    return `Ch.<span>${chapterNoForView}</span>`;
}

function formatSectionLabel(chapterNoForView, sectionNo) {
    if (String(chapterNoForView).toLowerCase() === 'prologue') {
        return `Prologue: Ep.${sectionNo}`;
    }
    return `Ch.${chapterNoForView}: Ep.${sectionNo}`;
}

function computeSectionState(section, battles, clearedSet) {
    if (battles.length === 0) return 'new';
    let clearedCount = 0;
    for (const b of battles) {
        if (clearedSet.has(Number(b.id))) clearedCount++;
    }
    if (clearedCount === 0) return 'new';
    if (clearedCount >= battles.length) return 'comp';
    return 'clear';
}

function computeChapterState(chapter, clearedSet) {
    const sections = chapter.sectionList || [];
    if (sections.length === 0) return 'new';
    let allComp = true;
    let anyProgress = false;
    for (const sec of sections) {
        const battles = getBattlesForMode(sec, mainQuestMode);
        if (battles.length === 0) continue;
        const st = computeSectionState(sec, battles, clearedSet);
        if (st !== 'comp') allComp = false;
        if (st !== 'new') anyProgress = true;
    }
    if (allComp && anyProgress) return 'comp';
    if (anyProgress) return 'clear';
    return 'new';
}

function renderChapterList(listEl, chapters, openChapterIds, clearedSet) {
    listEl.innerHTML = '';
    const isChallenge = mainQuestMode === 'HARD';
    listEl.classList.toggle('challenge', isChallenge);

    const frag = document.createDocumentFragment();
    for (const ch of chapters) {
        const chLi = document.createElement('li');
        const isSpecialMap = ch.chapterType === 'SINGLERAID' || ch.chapterType === 'BRANCH';
        const isOpen = !isSpecialMap && openChapterIds.has(Number(ch.chapterId));
        const chState = computeChapterState(ch, clearedSet);

        chLi.id = `chapter_${ch.chapterId}`;
        chLi.className = `chapter scrollElm se_decide ${chState}`;
        if (isSpecialMap) chLi.classList.add('typeSingleRaid');
        if (isOpen) chLi.classList.add('open');
        chLi.dataset.chapterId = String(ch.chapterId);
        chLi.dataset.chapterType = ch.chapterType || 'NORMAL';

        // Descending episodes (newest at top, matching original Magia Record)
        const descSections = [...(ch.sectionList || [])].sort(
            (a, b) => (b.sectionNo - a.sectionNo) || (b.sectionId - a.sectionId)
        );
        const topSec = descSections[0] || null;
        if (topSec?.areaMapId) {
            chLi.dataset.mapId = String(topSec.areaMapId);
            chLi.dataset.mapExt = topSec.mapExt || 'ExportJson';
        }

        const titleWrap = document.createElement('div');
        titleWrap.className = 'chapterTitleWrap';
        if (isSpecialMap) {
            titleWrap.style.background = `url("${chapterBannerBgUrl(ch.chapterId, isChallenge)}") left center no-repeat`;
        }

        const chNoSpan = document.createElement('span');
        chNoSpan.className = 'chapterNo';
        chNoSpan.innerHTML = formatChapterBadgeHtml(ch.chapterNoForView);
        titleWrap.appendChild(chNoSpan);

        const chTitleSpan = document.createElement('span');
        chTitleSpan.className = 'chapterTitle';
        chTitleSpan.textContent = ch.title;
        titleWrap.appendChild(chTitleSpan);

        const toggleBtn = document.createElement('span');
        toggleBtn.className = 'toggleBtn';
        titleWrap.appendChild(toggleBtn);

        chLi.appendChild(titleWrap);

        if (isSpecialMap) {
            frag.appendChild(chLi);
            continue;
        }

        const secUl = document.createElement('ul');
        secUl.className = 'sectionList';

        const isPrologue = String(ch.chapterNoForView).toLowerCase() === 'prologue';
        for (const sec of descSections) {
            const battles = getBattlesForMode(sec, mainQuestMode);
            const noChallenge = isChallenge && battles.length === 0;
            const secState = computeSectionState(sec, battles, clearedSet);
            const secCleared = secState === 'comp';

            const secLi = document.createElement('li');
            secLi.className = `section se_decide${isOpen ? ' scrollElm' : ''}${noChallenge ? ' noChallenge' : ''}${isPrologue ? ' isPrologue' : ''}`;
            secLi.dataset.chapterId = String(ch.chapterId);
            secLi.dataset.sectionId = String(sec.sectionId);
            if (sec.areaMapId) {
                secLi.dataset.mapId = String(sec.areaMapId);
                secLi.dataset.mapExt = sec.mapExt || 'ExportJson';
            }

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
                rewardImg.src = magicaUrl(`resource/image_web/common/treasure/${(sec.chestColor || 'bronze_close').toLowerCase()}.png`);
            };
            treasureEl.appendChild(rewardImg);
            secLi.appendChild(treasureEl);

            const secNoEl = document.createElement('span');
            secNoEl.className = 'sectionNo';
            secNoEl.textContent = formatSectionLabel(ch.chapterNoForView, sec.sectionNo);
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

            const noChalEl = document.createElement('span');
            noChalEl.className = 'noChallengeText';
            noChalEl.textContent = 'No Challenge Quests for this episode.';
            secLi.appendChild(noChalEl);

            secUl.appendChild(secLi);
        }

        chLi.appendChild(secUl);
        frag.appendChild(chLi);
    }

    listEl.appendChild(frag);
}

function fitSingleLineText(el, baseSize, minSize) {
    if (!el || !el.clientWidth) return;
    el.style.fontSize = `${baseSize}px`;
    let size = baseSize;
    while (size > minSize && el.scrollWidth > el.clientWidth) {
        size -= 0.5;
        el.style.fontSize = `${size}px`;
    }
}

function fitMainQuestTitles(scope) {
    if (!scope) return;
    scope.querySelectorAll('.chapterTitle').forEach((el) => fitSingleLineText(el, 21, 13));
    scope.querySelectorAll('.sectionTitle').forEach((el) => fitSingleLineText(el, 19, 13));
}

function getActiveScrollWrap(root) {
    return root.querySelector(activePartNo === 1 ? '#questListWrap' : '#questListWrapSeason2');
}

function getVisibleScrollRows(wrap) {
    if (!wrap) return [];
    return Array.from(wrap.querySelectorAll('.scrollElm'));
}

function updateChapterTitle(root, chapterId) {
    if (!chapterId || currentChapterTitleId === chapterId) return;
    currentChapterTitleId = chapterId;
    const titleWrap = root.querySelector('#chapterTitleWrap');
    if (!titleWrap) return;
    titleWrap.innerHTML = '';
    const img = document.createElement('img');
    img.id = 'chapterTitle';
    img.src = chapterTitleImageUrl(chapterId);
    img.alt = '';
    titleWrap.appendChild(img);
}

function syncFocusFromScroll(root, token, { immediateBg = false } = {}) {
    const wrap = getActiveScrollWrap(root);
    if (!wrap) return;
    const rows = getVisibleScrollRows(wrap);
    if (rows.length === 0) return;

    const idx = Math.max(0, Math.min(rows.length - 1, Math.round(wrap.scrollTop / ROW_HEIGHT)));
    const focused = rows[idx];
    if (!focused) return;

    const chapId = Number(focused.dataset.chapterId);
    if (chapId) updateChapterTitle(root, chapId);

    const bgTarget = mapBgTargetFromRow(focused);
    if (bgTarget && bgTarget.id !== currentMapBgKey) {
        currentMapBgKey = bgTarget.id;
        changeBg(bgTarget, { crossfadeMs: immediateBg ? 0 : 220 }).catch((err) => {
            if (token === routeToken) {
                console.warn('[main-quest] Failed to switch map BG:', bgTarget.file, err);
            }
        });
    }
    prefetchNearbyFocusAssets(root, rows, idx, token);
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

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function enterMainQuest({ fromRoute = null, releaseOutgoing, onReadyChrome, onReveal, onBeforeReveal } = {}) {
    const token = ++routeToken;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }

    setBgWebcamVideo(null);
    setBgPortrait(false);
    activeSpecialChapterId = null;
    lastMapPointId = null;

    const root = document.getElementById('QuestMap');
    if (!root) return;

    const fromMyPage = fromRoute === 'MyPage';
    const fromBlackBeat = fromRoute === 'MainQuestBranch'
        || fromRoute === 'MainQuestSingleRaid'
        || fromRoute === 'QuestBattleSelect';
    const minConnectMs = fromMyPage ? 180 : (fromBlackBeat ? 140 : 0);
    const connectStart = performance.now();

    // Pre-decode QUEST_BGM in parallel with catalog & map BG during Connecting...
    // so the 1500ms CriSoundImpl::criBgmStart crossfade starts immediately without decode lag.
    const bgmPrepPromise = prepareBgm(QUEST_BGM).catch((err) => {
        console.warn('[main-quest] Quest BGM pre-decode failed:', err);
    });

    const { catalog } = await loadMainQuestCatalog();
    if (token !== routeToken) return;

    // Deep-link support: #/MainQuest?part=<1|2>&chapter=<chapterId>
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
    const modeToggleWrap = root.querySelector('#modeToggleWrap');
    const partToggleWrap = root.querySelector('#partToggleWrap');

    const applyPartClasses = () => {
        root.classList.toggle('season1', activePartNo === 1);
        root.classList.toggle('season2', activePartNo === 2);
        part1Wrap?.classList.toggle('hide', activePartNo !== 1);
        part2Wrap?.classList.toggle('hide', activePartNo !== 2);
        modeToggleWrap?.classList.toggle('challenge', mainQuestMode === 'HARD');
        partToggleWrap?.classList.toggle('none', !(catalog.part2 && catalog.part2.length > 0));
    };

    const openP1 = new Set(savedUi?.openChaptersByPart?.[1] || []);
    const openP2 = new Set(savedUi?.openChaptersByPart?.[2] || []);
    if (reqChapterId) {
        if (activePartNo === 2) openP2.add(reqChapterId);
        else openP1.add(reqChapterId);
    }

    renderChapterList(part1List, catalog.part1 || [], openP1, clearedSet);
    renderChapterList(part2List, catalog.part2 || [], openP2, clearedSet);
    applyPartClasses();

    // Determine initial focused chapter & map BG before reveal
    currentChapterTitleId = null;
    currentMapBgKey = null;

    const activeWrap = getActiveScrollWrap(root);
    const savedScroll = savedUi?.scrollTopByPart?.[activePartNo] ?? 0;
    const rows = getVisibleScrollRows(activeWrap);
    let initialIdx = rows.length > 0
        ? Math.max(0, Math.min(rows.length - 1, Math.round(savedScroll / ROW_HEIGHT)))
        : 0;
    if (reqChapterId && rows.length > 0) {
        const targetIdx = rows.findIndex((r) => Number(r.dataset.chapterId) === reqChapterId);
        if (targetIdx >= 0) initialIdx = targetIdx;
    }
    const initialRow = rows[initialIdx];
    const initialBgTarget = mapBgTargetFromRow(initialRow);

    await Promise.all([
        initialBgTarget
            ? preloadBg(initialBgTarget).catch((err) => {
                console.warn('[main-quest] Initial map BG preload failed:', err);
            })
            : Promise.resolve(),
        bgmPrepPromise
    ]);
    if (token !== routeToken) return;

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    if (initialRow?.dataset.chapterId) {
        updateChapterTitle(root, Number(initialRow.dataset.chapterId));
    }

    if (fromMyPage) {
        // MyPage -> MainQuest: Live2D vanishes -> MainQuest.startCommand() immediately starts
        // the 1500ms BGM crossfade -> brief beat -> BG crossfades (300ms) while Connecting...
        // hides and disabled Back + ? appear -> by the time BG fade finishes, Home BGM is fading
        // out while Rebellion OST is already fading in -> UI fades in -> Back enables.
        releaseOutgoing?.();
        clearStageModels();
        startBgm(QUEST_BGM, { crossfadeMs: 1500 }).catch(() => {});
        await waitMs(120);
        if (token !== routeToken) return;

        if (initialBgTarget) {
            currentMapBgKey = initialBgTarget.id;
            changeBg(initialBgTarget, { crossfadeMs: 300 }).catch((err) => {
                console.warn('[main-quest] Failed to crossfade initial map BG:', err);
            });
        }
        onReadyChrome?.();
        await waitMs(300);
        if (token !== routeToken) return;
    } else if (fromBlackBeat) {
        // Branch/SingleRaid/BattleSelect -> Back -> MainQuest:
        // Outgoing map/Live2D pops to black while Connecting... is up -> black beat ->
        // Connecting... hides while ? appears -> BG fades in from black (300ms) -> UI fades in.
        releaseOutgoing?.();
        clearStageModels();
        await removeBg();
        if (token !== routeToken) return;
        await waitMs(140);
        if (token !== routeToken) return;

        startBgm(QUEST_BGM);
        onReadyChrome?.();
        if (initialBgTarget) {
            currentMapBgKey = initialBgTarget.id;
            changeBg(initialBgTarget, { crossfadeMs: 300, fadeFromBlack: true }).catch((err) => {
                console.warn('[main-quest] Failed to fade in initial map BG from black:', err);
            });
        }
        await waitMs(300);
        if (token !== routeToken) return;
    } else {
        releaseOutgoing?.();
        clearStageModels();
        if (initialBgTarget) {
            currentMapBgKey = initialBgTarget.id;
            const fadeMs = (fromRoute === 'SubQuest' || fromRoute === 'CharaQuest' || fromRoute === 'EventQuest') ? 260 : 0;
            changeBg(initialBgTarget, { crossfadeMs: fadeMs }).catch((err) => {
                console.warn('[main-quest] Failed to display initial map BG:', err);
            });
            startBgm(QUEST_BGM);
            onReadyChrome?.();
            if (fadeMs > 0) {
                await waitMs(fadeMs);
                if (token !== routeToken) return;
            }
        } else {
            startBgm(QUEST_BGM);
            onReadyChrome?.();
        }
    }

    const revealPromise = typeof onReveal === 'function'
        ? onReveal()
        : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);

    // Restore scroll right as #QuestMap becomes display: block (frame 0 of fade-in)
    if (activeWrap) {
        fitMainQuestTitles(activeWrap);
        activeWrap.scrollTop = initialIdx * ROW_HEIGHT;
        requestAnimationFrame(() => {
            if (token !== routeToken) return;
            fitMainQuestTitles(activeWrap);
            activeWrap.scrollTop = initialIdx * ROW_HEIGHT;
            syncFocusFromScroll(root, token, { immediateBg: true });
        });
    }
    if (document.fonts?.ready) {
        document.fonts.ready.then(() => {
            if (token !== routeToken) return;
            fitMainQuestTitles(getActiveScrollWrap(root));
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
            if (secLi.classList.contains('noChallenge')) return;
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
            const chType = chLi.dataset.chapterType || 'NORMAL';
            const chId = Number(chLi.dataset.chapterId);
            if (chType === 'BRANCH') {
                saveUiState(root);
                setActiveSpecialChapterId(chId);
                setLastMapPointId(null);
                window.location.hash = `#/MainQuestBranch/${chId}`;
                return;
            }
            if (chType === 'SINGLERAID') {
                saveUiState(root);
                setActiveSpecialChapterId(chId);
                setLastMapPointId(null);
                window.location.hash = `#/MainQuestSingleRaid/${chId}`;
                return;
            }
            const nowOpen = chLi.classList.toggle('open');
            chLi.querySelectorAll('.section').forEach((s) => s.classList.toggle('scrollElm', nowOpen));
            if (nowOpen) fitMainQuestTitles(chLi);
            saveUiState(root);
            syncFocusFromScroll(root, token);
        }
    };
    part1List?.addEventListener('click', handleListClick, { signal });
    part2List?.addEventListener('click', handleListClick, { signal });

    // Arc 1 <-> Arc 2 toggle
    root.querySelector('#partToggle')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        saveUiState(root);
        activePartNo = activePartNo === 1 ? 2 : 1;
        savePartNo(activePartNo);
        applyPartClasses();

        const nextWrap = getActiveScrollWrap(root);
        if (nextWrap) {
            fitMainQuestTitles(nextWrap);
            const nextSaved = loadUiState()?.scrollTopByPart?.[activePartNo] ?? 0;
            nextWrap.scrollTop = nextSaved;
        }
        currentChapterTitleId = null;
        syncFocusFromScroll(root, token);
    }, { signal });

    // Challenge Quests (NORMAL <-> HARD) toggle
    root.querySelector('.modeToggleBtn')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        saveUiState(root);
        mainQuestMode = mainQuestMode === 'HARD' ? 'NORMAL' : 'HARD';
        const curUi = loadUiState();
        const curCleared = getClearedBattleIds();
        renderChapterList(part1List, catalog.part1 || [], new Set(curUi?.openChaptersByPart?.[1] || []), curCleared);
        renderChapterList(part2List, catalog.part2 || [], new Set(curUi?.openChaptersByPart?.[2] || []), curCleared);
        applyPartClasses();
        fitMainQuestTitles(getActiveScrollWrap(root));
        syncFocusFromScroll(root, token);
    }, { signal });

    // Puella Historia hub
    root.querySelector('#toPuellaHistoriaTopButton')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        saveUiState(root);
        window.location.hash = '#/PuellaHistoriaTop';
    }, { signal });

    // Bottom Quest Tab Bar
    root.querySelector('#questLinkBtnWrap')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-href]');
        if (!li || li.classList.contains('current')) return;
        const href = li.dataset.href;
        if (href === '#/SubQuest' || href === '#/CharaQuest' || href === '#/EventQuest') {
            saveUiState(root);
            window.location.hash = href;
        }
    }, { signal });
}

export function leaveMainQuest() {
    routeToken++;
    prefetchBg([]);
    closeStoryPopup({ immediate: true });
    const root = document.getElementById('QuestMap');
    if (root) saveUiState(root);
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    currentChapterTitleId = null;
    currentMapBgKey = null;
}
