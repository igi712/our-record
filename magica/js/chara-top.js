// js/chara-top.js — Magical Girls (#/CharaListTop / #CharaTop) controller

import { openFavoriteChangedPopup, openCharaFilterPopup } from './popups.js';
import { repoUrl, magicaUrl } from './paths.js';
import { resolveSavedHomeBackground, DEFAULT_HOME_BGM_FILE } from './home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from './background-set.js';
import { changeBg, preloadBg, getImageNativeBase, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe } from './engine/audio.js';
import { showMiniChara, hideMiniChara } from './engine/mini-chara.js';
import { stopUsmMovie } from './engine/usm-player.js';
import { markDragScroll } from './engine/common-events.js';
import {
    HOME_X_OFFSET,
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels,
    ensureMetadataLoaded,
    getHomeOutfits,
    stopVoice
} from './engine/l2d-stage.js';
import { state } from './viewer/model.js';
import {
    getCharaDetailEntry,
    resolveImageNativeBase,
    getSavedCharaVisual,
    saveCharaVisual,
    applyDetailCardImage,
    renderCharaStatusSection,
    updateIllustratorRow,
    renderCharaSkillsSection,
    renderCharaSettingsSection,
    bindCardImageActions,
    setupDetailDragScroll
} from './chara-detail-view.js';

const CHARA_CARDS_URL = repoUrl('assets/charaCards.json');
const CH_TOP_COMMON_BG = { dir: 'web', file: 'web_common.ExportJson', id: 'web_common' };
const STORAGE_FAV_KEY = 'favoriteCharaId';
const STORAGE_POSE_KEY = 'miniCharaStandPose';
const STORAGE_SORT_KEY = 'SortFilterMemoryList';
const SORT_MEMORY_BUCKET = 'CharaTop_chara';
const DEFAULT_FAVORITE_ID = 1001;
const DEFAULT_SORT_PRM = ['rank', 'desc', null, null, null, null, null];

const SORT_ITEMS = [
    { key: 'get', label: 'Date', className: 'sortGet' },
    { key: 'level', label: 'Level', className: 'sortLv' },
    { key: 'rank', label: 'Rarity', className: 'sortRank' },
    { key: 'atk', label: 'ATK', className: 'sortAtk' },
    { key: 'def', label: 'DEF', className: 'sortDef' },
    { key: 'hp', label: 'HP', className: 'sortHp' },
    { key: 'eplv', label: 'Episode Lvl.', className: 'sortEplv' },
    { key: 'rev', label: 'Magic Lvl.', className: 'sortRev' },
    { key: 'mlv', label: 'Magia Lvl.', className: 'sortMlv' },
    { key: 'enhance', label: 'Spirit', className: 'sortEnhance' },
    { key: 'composeAttribute', label: 'Attribute', className: 'sortComposeAttribute' }
];

const SORT_BY_KEY = new Map(SORT_ITEMS.map((item, index) => [item.key, { ...item, index }]));
const ATTR_ORDER = { FIRE: 0, WATER: 1, TIMBER: 2, LIGHT: 3, DARK: 4, VOID: 5 };

let cardsCache = null;
let selectedCharaId = null;
let currentSortPrm = [...DEFAULT_SORT_PRM];
let activeController = null;
let detailOverlayController = null;
let detailOverlayEl = null;
let iconObserver = null;
let scrollFadeTimer = null;
let didDragScroll = false;
let charaTopRequestToken = 0;
let charaSelectToken = 0;
const iconElementsByCharaId = new Map();

export function getFavoriteCharaId() {
    try {
        const raw = localStorage.getItem(STORAGE_FAV_KEY);
        if (raw && /^\d{4}$/.test(raw)) return Number(raw);
    } catch {}
    return DEFAULT_FAVORITE_ID;
}

export function setFavoriteCharaId(charaId) {
    const num = Number(charaId);
    if (!Number.isInteger(num) || num <= 0) return;
    try {
        localStorage.setItem(STORAGE_FAV_KEY, String(num));
    } catch {}
}

export function getMiniCharaStandPose() {
    try {
        const raw = localStorage.getItem(STORAGE_POSE_KEY);
        if (raw === 'stance' || raw === 'wait') return raw;
    } catch {}
    return 'wait';
}

function setMiniCharaStandPose(pose) {
    const normalized = pose === 'stance' ? 'stance' : 'wait';
    try {
        localStorage.setItem(STORAGE_POSE_KEY, normalized);
    } catch {}
    return normalized;
}

function loadSortMemory() {
    try {
        const raw = localStorage.getItem(STORAGE_SORT_KEY);
        if (!raw) return [...DEFAULT_SORT_PRM];
        const parsed = JSON.parse(raw);
        const list = parsed?.[SORT_MEMORY_BUCKET];
        if (Array.isArray(list) && list.length >= 6 && SORT_BY_KEY.has(list[0])) {
            return [
                list[0],
                list[1] === 'asc' ? 'asc' : 'desc',
                list[2] || null,
                list[3] || null,
                list[4] || null,
                list[5] || null,
                list[6] || null
            ];
        }
    } catch {}
    return [...DEFAULT_SORT_PRM];
}

function saveSortMemory(sortPrm) {
    try {
        const raw = localStorage.getItem(STORAGE_SORT_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        const next = parsed && typeof parsed === 'object' ? parsed : {};
        next[SORT_MEMORY_BUCKET] = sortPrm;
        localStorage.setItem(STORAGE_SORT_KEY, JSON.stringify(next));
    } catch {}
}

async function loadCharaCards() {
    if (cardsCache) return cardsCache;
    const resp = await fetch(CHARA_CARDS_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CHARA_CARDS_URL}: ${resp.status}`);
    const list = await resp.json();
    cardsCache = list.map((card) => {
        const rankNum = Number(String(card.rank || 'RANK_4').split('_')[1]) || 4;
        const maxRare = Number(card.maxRare) || rankNum;
        const createdParts = String(card.createdAt || '2024/01/01 00:00:00').split(' ');
        const dateParts = (createdParts[0] || '2024/01/01').split('/');
        const timeParts = (createdParts[1] || '00:00:00').split(':');
        const createdTime = new Date(
            Number(dateParts[0]) || 2024,
            (Number(dateParts[1]) || 1) - 1,
            Number(dateParts[2]) || 1,
            Number(timeParts[0]) || 0,
            Number(timeParts[1]) || 0,
            Number(timeParts[2]) || 0
        ).getTime();
        const savedVisual = getSavedCharaVisual(card.charaId);
        const effectiveDisplayCardId = savedVisual?.displayCardId || card.displayCardId;
        return {
            ...card,
            displayCardId: effectiveDisplayCardId,
            rankNum,
            maxRare,
            totalHp: (Number(card.hp) || 0) + (Number(card.addendHp) || 0),
            totalAtk: (Number(card.attack) || 0) + (Number(card.addendAttack) || 0),
            totalDef: (Number(card.defense) || 0) + (Number(card.addendDefense) || 0),
            createdShort: `${dateParts[1] || '01'}/${dateParts[2] || '01'}/${(dateParts[0] || '2024').slice(2)}`,
            createdTime
        };
    });
    return cardsCache;
}

function getCardSortValue(card, sortKey) {
    switch (sortKey) {
        case 'get': return card.createdTime;
        case 'level': return card.level;
        case 'rank': return card.rankNum;
        case 'atk': return card.totalAtk;
        case 'def': return card.totalDef;
        case 'hp': return card.totalHp;
        case 'eplv': return card.episodeLevel;
        case 'rev': return card.revision;
        case 'mlv': return card.magiaLevel;
        case 'enhance': return card.enhanceCnt;
        case 'composeAttribute': return card.atbEnhanceCnt;
        default: return card.rankNum;
    }
}

function matchesFilter(card, sortPrm) {
    const attFilter = sortPrm[2];
    if (attFilter) {
        const set = new Set(String(attFilter).split(',').filter(Boolean));
        if (set.size && !set.has(card.attributeId)) return false;
    }
    const rankFilter = sortPrm[3];
    if (rankFilter) {
        const set = new Set(String(rankFilter).split(',').filter(Boolean));
        if (set.size && !set.has(card.rank)) return false;
    }
    const enhanceFilter = sortPrm[4];
    if (enhanceFilter === 'enable' && !card.enhanced) return false;
    if (enhanceFilter === 'disable' && card.enhanced) return false;
    const initialFilter = sortPrm[5];
    if (initialFilter) {
        const set = new Set(String(initialFilter).split(',').filter(Boolean));
        const initType = card.filterInitialType || card.initialType;
        if (set.size && !set.has(initType)) return false;
    }
    const searchQuery = sortPrm[6];
    if (searchQuery) {
        const q = String(searchQuery).toLowerCase().trim();
        if (q) {
            const name = String(card.name || '').toLowerCase();
            const title = String(card.title || '').toLowerCase();
            const idStr = String(card.charaId || '');
            if (!name.includes(q) && !title.includes(q) && !idStr.includes(q)) return false;
        }
    }
    return true;
}

function compareCards(a, b, sortKey, ascDesc) {
    const valA = getCardSortValue(a, sortKey);
    const valB = getCardSortValue(b, sortKey);
    if (valA !== valB) return ascDesc === 'asc' ? valA - valB : valB - valA;
    if (sortKey === 'get') {
        return a.charaId - b.charaId;
    }
    const attDiff = (ATTR_ORDER[a.attributeId] ?? 99) - (ATTR_ORDER[b.attributeId] ?? 99);
    if (attDiff !== 0) return attDiff;
    if (a.rankNum !== b.rankNum) return b.rankNum - a.rankNum;
    return b.charaId - a.charaId;
}

function loadCardIconAssets(li) {
    if (li.dataset.loaded === 'true') return;
    li.dataset.loaded = 'true';
    li.querySelectorAll('[data-bg-rel]').forEach((span) => {
        span.style.backgroundImage = `url("${magicaUrl(`resource/image_native/${span.dataset.bgRel}`)}")`;
    });
    const img = li.querySelector('img[data-img-rel]');
    if (img) img.src = magicaUrl(`resource/image_native/${img.dataset.imgRel}`);
}

function createCharaIconElement(card) {
    const attLower = String(card.attributeId || 'LIGHT').toLowerCase();
    const rankLower = String(card.rank || 'RANK_4').toLowerCase();

    const li = document.createElement('li');
    li.className = 'userCharaIcon se_decide';
    li.dataset.charaId = String(card.charaId);
    li.innerHTML = `
        <span class="att" data-bg-rel="card/frame/att_${attLower}.png"></span>
        <span class="star" data-bg-rel="card/frame/star_${rankLower}.png"></span>
        <span class="rank" data-bg-rel="card/frame/frame_${rankLower}.png"></span>
        <img data-img-rel="card/image/card_${card.displayCardId}_f.png" alt="">
        <span class="lv"><span>${card.level}</span></span>
        <span class="atk">${card.totalAtk}</span>
        <span class="def">${card.totalDef}</span>
        <span class="hp">${card.totalHp}</span>
        <span class="eplv">${card.episodeLevel}</span>
        <span class="get">${card.createdShort}</span>
        <span class="bg" data-bg-rel="card/frame/bg_${attLower}.png"></span>
        <span class="rev">${card.revision}</span>
        <span class="mlv">${card.magiaLevel}</span>
        <span class="enhance">${card.enhanceCnt}</span>
        <span class="composeAttribute">${card.atbEnhanceCnt}</span>`;
    return li;
}

function updateSortAndFilterControls() {
    const sortBtn = document.getElementById('sortBtn');
    const orderBtn = document.querySelector('#CharaTop .orderBtn');
    const filterBtn = document.getElementById('sortPopup');
    const listEl = document.getElementById('charaListElms');

    const [sortKey, ascDesc] = currentSortPrm;
    const sortMeta = SORT_BY_KEY.get(sortKey) || SORT_BY_KEY.get('rank');

    if (sortBtn) {
        sortBtn.dataset.id = sortMeta.key;
        sortBtn.textContent = sortMeta.label;
    }
    if (orderBtn) {
        orderBtn.dataset.id = ascDesc;
        orderBtn.classList.toggle('asc', ascDesc === 'asc');
        orderBtn.classList.toggle('desc', ascDesc !== 'asc');
    }
    if (filterBtn) {
        const hasFilter = Boolean(currentSortPrm[2] || currentSortPrm[3] || currentSortPrm[4] || currentSortPrm[5] || currentSortPrm[6]);
        filterBtn.classList.toggle('filterOn', hasFilter);
    }
    if (listEl) {
        for (const item of SORT_ITEMS) listEl.classList.remove(item.className);
        listEl.classList.add(sortMeta.className);
    }
}

function updateScrollIndicator() {
    const scrollWrap = document.getElementById('charaListScrollWrap');
    const inner = document.querySelector('#CharaTop .scrollIndicatorInnerX');
    if (!scrollWrap || !inner) return;

    const clientW = scrollWrap.clientWidth;
    const scrollW = scrollWrap.scrollWidth;
    if (scrollW <= clientW) {
        inner.style.width = '0px';
        inner.classList.remove('onScroll');
        return;
    }
    const thumbW = Math.max(40, Math.round((clientW / scrollW) * clientW));
    const maxScroll = scrollW - clientW;
    const maxOffset = clientW - thumbW;
    const offset = maxScroll > 0 ? Math.round((scrollWrap.scrollLeft / maxScroll) * maxOffset) : 0;
    inner.style.width = `${thumbW}px`;
    inner.style.transform = `translate3d(${offset}px, 0, 0)`;
    inner.classList.add('onScroll');
    if (scrollFadeTimer) clearTimeout(scrollFadeTimer);
    scrollFadeTimer = setTimeout(() => inner.classList.remove('onScroll'), 650);
}

function applySortAndFilter(cards, { hydrateIcons = true } = {}) {
    const listEl = document.getElementById('charaListElms');
    const cautionEl = document.querySelector('#CharaTop .charaListCaution');
    if (!listEl) return;

    const [sortKey, ascDesc] = currentSortPrm;
    const sorted = [...cards].sort((a, b) => compareCards(a, b, sortKey, ascDesc));

    let visibleCount = 0;
    const frag = document.createDocumentFragment();
    for (const card of sorted) {
        const li = iconElementsByCharaId.get(card.charaId);
        if (!li) continue;
        const visible = matchesFilter(card, currentSortPrm);
        li.classList.toggle('hide', !visible);
        if (visible) visibleCount++;
        frag.appendChild(li);
    }
    listEl.appendChild(frag);

    if (cautionEl) cautionEl.classList.toggle('hide', visibleCount > 0);
    updateSortAndFilterControls();

    if (hydrateIcons) {
        let hydrated = 0;
        for (const card of sorted) {
            const li = iconElementsByCharaId.get(card.charaId);
            if (li && !li.classList.contains('hide')) {
                loadCardIconAssets(li);
                if (++hydrated >= 20) break;
            }
        }
    }
    updateScrollIndicator();
}

function hydrateVisibleIcons(listEl, scrollWrap, signal) {
    if (!listEl || !scrollWrap || signal?.aborted) return;

    let hydrated = 0;
    for (const li of listEl.querySelectorAll('li.userCharaIcon:not(.hide)')) {
        loadCardIconAssets(li);
        if (++hydrated >= 20) break;
    }

    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    iconObserver = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            loadCardIconAssets(entry.target);
            iconObserver?.unobserve(entry.target);
        }
    }, { root: scrollWrap, rootMargin: '240px' });

    for (const li of iconElementsByCharaId.values()) {
        if (li.dataset.loaded !== 'true') {
            iconObserver.observe(li);
        }
    }
}

function renderCharaDataCard(card) {
    const dataEl = document.getElementById('charaData');
    if (!dataEl || !card) return;

    const attEl = document.getElementById('charaDataAtt');
    if (attEl) attEl.className = `type_f ${card.attributeId || 'LIGHT'}`;

    const rareEl = dataEl.querySelector('#rare');
    if (rareEl) {
        rareEl.className = card.rank || 'RANK_5';
        rareEl.innerHTML = '<span></span>'.repeat(card.maxRare || card.rankNum || 5);
    }

    const nameEl = document.getElementById('charaDataName');
    if (nameEl) nameEl.textContent = card.name || '';

    const titleEl = document.getElementById('charaDataTitle');
    if (titleEl) {
        if (card.title) {
            titleEl.textContent = card.title;
            titleEl.style.display = '';
        } else {
            titleEl.textContent = '';
            titleEl.style.display = 'none';
        }
    }

    const lvEl = document.getElementById('currentLv');
    if (lvEl) lvEl.textContent = String(card.level);
    const maxLvEl = document.getElementById('currentMaxLv');
    if (maxLvEl) maxLvEl.textContent = String(card.maxLevel);
    const lvMaxEl = document.getElementById('charaDataLvMax');
    if (lvMaxEl) lvMaxEl.classList.toggle('on', card.level >= card.maxLevel);

    const setStat = (id, bonusId, base, bonus) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(Number(base) || 0);
        const bEl = document.getElementById(bonusId);
        if (bEl) {
            if (bonus > 0) {
                bEl.textContent = `(+${bonus})`;
                bEl.style.display = '';
            } else {
                bEl.textContent = '';
                bEl.style.display = 'none';
            }
        }
    };
    setStat('charaDataHp', 'charaDataHpBonus', card.hp, card.addendHp);
    setStat('charaDataAtk', 'charaDataAtkBonus', card.attack, card.addendAttack);
    setStat('charaDataDef', 'charaDataDefBonus', card.defense, card.addendDefense);

    const revNum = document.getElementById('charaDataRevision');
    if (revNum) revNum.textContent = String(card.revision);
    document.querySelectorAll('#charaDataRevisionIcons li').forEach((li, idx) =>
        li.classList.toggle('on', idx < card.revision)
    );

    const magiaNum = document.getElementById('charaDataMagiaLv');
    if (magiaNum) magiaNum.textContent = String(card.magiaLevel);
    document.querySelectorAll('#charaDataMagiaIcons li').forEach((li, idx) => {
        li.classList.toggle('on', idx < card.magiaLevel);
        li.classList.toggle('none', idx >= card.episodeLevel);
    });

    const epNum = document.getElementById('episodeLv');
    if (epNum) epNum.textContent = String(card.episodeLevel);
    const epMaxEl = document.getElementById('charaDataEpLvMax');
    if (epMaxEl) epMaxEl.classList.toggle('on', card.episodeLevel >= 5);

    const compAttEl = document.querySelector('#CharaTop #btnArea .composeAttribute');
    if (compAttEl) {
        compAttEl.className = `TE composeAttribute ${String(card.attributeId || 'LIGHT').toLowerCase()}`;
    }

    const enhanceEl = document.querySelector('#CharaTop #btnArea .enhance');
    if (enhanceEl) {
        enhanceEl.classList.toggle('off', !card.enhanced);
    }

    const leaderBtn = document.getElementById('leaderChangeBtn');
    if (leaderBtn) {
        leaderBtn.classList.toggle('off', card.charaId === getFavoriteCharaId());
    }
}

function clearLargeCardImage() {
    const imgWrap = document.getElementById('charaImgL');
    const imgEl = document.getElementById('charaLargeImg');
    if (!imgWrap || !imgEl) return;

    imgWrap.classList.remove('anim');
    imgEl.onload = null;
    imgEl.onerror = null;
    imgEl.removeAttribute('src');
    void imgWrap.offsetWidth;
}

const prefetchedLargeCardUrls = new Set();

function prefetchLargeCardImage(card, nativeRoot) {
    if (!card?.displayCardId || !nativeRoot) return;
    const src = `${nativeRoot}/card/image/card_${card.displayCardId}_l.png`;
    if (prefetchedLargeCardUrls.has(src)) return;
    prefetchedLargeCardUrls.add(src);
    const img = new Image();
    img.onload = img.onerror = () => {
        img.onload = null;
        img.onerror = null;
    };
    img.src = src;
}

async function loadLargeCardImage(card, nativeRoot, selToken) {
    const imgWrap = document.getElementById('charaImgL');
    const imgEl = document.getElementById('charaLargeImg');
    if (!imgWrap || !imgEl || !card) return;

    clearLargeCardImage();
    const src = `${nativeRoot}/card/image/card_${card.displayCardId}_l.png`;
    const loadedOk = await new Promise((resolve) => {
        let settled = false;
        const done = (ok) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            imgEl.onload = null;
            imgEl.onerror = null;
            resolve(ok);
        };
        const timer = setTimeout(() => done(false), 4000);
        imgEl.onload = () => done(true);
        imgEl.onerror = () => done(false);
        imgEl.src = src;
        if (imgEl.complete && imgEl.naturalWidth > 0) done(true);
    });

    if (!loadedOk || selToken !== charaSelectToken || !activeController || activeController.signal.aborted) {
        return;
    }

    imgWrap.classList.add('anim');
    await new Promise((resolve) => {
        let settled = false;
        const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            imgWrap.removeEventListener('animationstart', onAnimStart);
            imgWrap.removeEventListener('webkitAnimationStart', onAnimStart);
            resolve();
        };
        const onAnimStart = (e) => {
            if (!e.animationName || e.animationName === 'chara_L_frame_in') {
                finish();
            }
        };
        const timer = setTimeout(finish, 600);
        imgWrap.addEventListener('animationstart', onAnimStart);
        imgWrap.addEventListener('webkitAnimationStart', onAnimStart);
    });
}

async function selectChara(charaId, cardsById, nativeRoot) {
    const card = cardsById.get(Number(charaId));
    if (!card) return;
    const selToken = ++charaSelectToken;
    selectedCharaId = card.charaId;

    iconElementsByCharaId.forEach((li, id) => {
        li.classList.toggle('select', id === card.charaId);
        if (id === card.charaId) loadCardIconAssets(li);
    });

    renderCharaDataCard(card);
    hideMiniChara();
    await loadLargeCardImage(card, nativeRoot, selToken);
    if (selToken !== charaSelectToken || !activeController || activeController.signal.aborted) return;
    showMiniChara(card.miniCharaNo, { standPose: getMiniCharaStandPose() });
}

function scrollSelectedIntoView(charaId) {
    const scrollWrap = document.getElementById('charaListScrollWrap');
    const li = iconElementsByCharaId.get(Number(charaId));
    if (!scrollWrap || !li || li.classList.contains('hide')) return;
    const left = li.offsetLeft;
    const right = left + li.offsetWidth;
    const viewLeft = scrollWrap.scrollLeft;
    const viewRight = viewLeft + scrollWrap.clientWidth;
    if (left < viewLeft || right > viewRight) {
        scrollWrap.scrollLeft = Math.max(0, left - Math.floor(scrollWrap.clientWidth / 2) + Math.floor(li.offsetWidth / 2));
    }
}

function setupDragScroll(scrollWrap, signal) {
    let dragging = false;
    let startX = 0;
    let startScrollLeft = 0;

    scrollWrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        didDragScroll = false;
        startX = e.clientX;
        startScrollLeft = scrollWrap.scrollLeft;
        scrollWrap.classList.add('dragging');
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dx = (e.clientX - startX) / scale;
        if (Math.abs(dx) > 4) didDragScroll = true;
        scrollWrap.scrollLeft = startScrollLeft - dx;
    }, { signal });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        scrollWrap.classList.remove('dragging');
        if (didDragScroll) {
            markDragScroll();
            setTimeout(() => { didDragScroll = false; }, 0);
        }
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });

    scrollWrap.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            scrollWrap.scrollLeft += e.deltaY;
        }
    }, { passive: false, signal });

    scrollWrap.addEventListener('scroll', updateScrollIndicator, { passive: true, signal });
}

function setupTouchFeedback(rootEl, signal) {
    const TOUCH_SEL = [
        '#detailBtn',
        '#leaderChangeBtn:not(.off)',
        '#poseChangeBtn',
        '#sortBtn',
        '#sortPopup',
        '.orderBtn',
        '#btnArea.top ul li:not(.off)'
    ].join(', ');

    rootEl.addEventListener('pointerdown', (e) => {
        const target = e.target.closest(TOUCH_SEL);
        if (target) target.classList.add('touch');
    }, { signal });

    const clearTouch = () => {
        rootEl.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
}

function pickFallbackCharaId(listEl, cards) {
    const targetLi = listEl.querySelector('li.userCharaIcon:not(.hide)')
        || listEl.querySelector('li.userCharaIcon');
    return targetLi ? Number(targetLi.dataset.charaId) : (cards[0]?.charaId ?? null);
}

function setupCharaTopView({ cards, nativeRoot, initialCharaId }) {
    resetCharaTop();
    activeController = new AbortController();
    const { signal } = activeController;

    const rootEl = document.getElementById('CharaTop');
    const listEl = document.getElementById('charaListElms');
    const scrollWrap = document.getElementById('charaListScrollWrap');
    if (!rootEl || !listEl || !scrollWrap) return null;

    const cardsById = new Map(cards.map((c) => [c.charaId, c]));
    currentSortPrm = loadSortMemory();

    iconElementsByCharaId.clear();
    listEl.innerHTML = '';

    const frag = document.createDocumentFragment();
    for (const card of cards) {
        const li = createCharaIconElement(card);
        iconElementsByCharaId.set(card.charaId, li);
        frag.appendChild(li);
    }
    listEl.appendChild(frag);

    applySortAndFilter(cards, { hydrateIcons: false });

    const requested = Number(initialCharaId);
    const startId = cardsById.has(requested) ? requested : pickFallbackCharaId(listEl, cards);
    const initialCard = startId != null ? cardsById.get(startId) || null : null;
    if (initialCard) {
        selectedCharaId = initialCard.charaId;
        iconElementsByCharaId.forEach((li, id) => {
            li.classList.toggle('select', id === initialCard.charaId);
        });
        renderCharaDataCard(initialCard);
    }

    let longPressTimer = null;
    let longPressTriggered = false;
    let longPressStartX = 0;
    let longPressStartY = 0;
    const cancelLongPress = () => {
        if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    };

    listEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const li = e.target.closest('li.userCharaIcon');
        if (!li) return;
        const id = Number(li.dataset.charaId);
        const card = cardsById.get(id);
        if (!card) return;
        cancelLongPress();
        longPressTriggered = false;
        longPressStartX = e.clientX;
        longPressStartY = e.clientY;
        longPressTimer = setTimeout(() => {
            longPressTimer = null;
            if (didDragScroll || signal.aborted) return;
            longPressTriggered = true;
            startSe(1002);
            openCharaDetailOverlay(card, nativeRoot);
        }, 800);
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!longPressTimer) return;
        if (Math.abs(e.clientX - longPressStartX) > 6 || Math.abs(e.clientY - longPressStartY) > 6) {
            cancelLongPress();
        }
    }, { signal });
    window.addEventListener('pointerup', cancelLongPress, { signal });
    window.addEventListener('pointercancel', cancelLongPress, { signal });
    signal.addEventListener('abort', cancelLongPress);

    listEl.addEventListener('click', (e) => {
        if (longPressTriggered) {
            longPressTriggered = false;
            return;
        }
        if (didDragScroll) return;
        const li = e.target.closest('li.userCharaIcon');
        if (!li) return;
        const id = Number(li.dataset.charaId);
        if (id && id !== selectedCharaId) {
            selectChara(id, cardsById, nativeRoot);
        }
    }, { signal });

    let hoverPrefetchTimer = null;
    let hoveredCharaId = null;
    const clearHoverPrefetch = () => {
        if (hoverPrefetchTimer) {
            clearTimeout(hoverPrefetchTimer);
            hoverPrefetchTimer = null;
        }
        hoveredCharaId = null;
    };
    listEl.addEventListener('pointerover', (e) => {
        if (didDragScroll) return;
        const li = e.target.closest('li.userCharaIcon');
        if (!li) return;
        const id = Number(li.dataset.charaId);
        if (!id || id === selectedCharaId || id === hoveredCharaId) return;
        clearHoverPrefetch();
        hoveredCharaId = id;
        hoverPrefetchTimer = setTimeout(() => {
            hoverPrefetchTimer = null;
            if (didDragScroll || id === selectedCharaId) return;
            const card = cardsById.get(id);
            if (card) prefetchLargeCardImage(card, nativeRoot);
        }, 150);
    }, { signal });
    listEl.addEventListener('pointerleave', clearHoverPrefetch, { signal });
    signal.addEventListener('abort', clearHoverPrefetch);

    document.getElementById('detailBtn')?.addEventListener('click', () => {
        const card = cardsById.get(selectedCharaId);
        if (!card) return;
        openCharaDetailOverlay(card, nativeRoot);
    }, { signal });

    document.getElementById('leaderChangeBtn')?.addEventListener('click', () => {
        const card = cardsById.get(selectedCharaId);
        if (!card || card.charaId === getFavoriteCharaId()) return;
        setFavoriteCharaId(card.charaId);
        state.currentCharacterId = Number(card.charaId);
        state.currentLive2dId = getSavedCharaVisual(card.charaId)?.live2dId || '00';
        document.getElementById('leaderChangeBtn')?.classList.add('off');
        openFavoriteChangedPopup(card.name);
    }, { signal });

    document.getElementById('poseChangeBtn')?.addEventListener('click', () => {
        const card = cardsById.get(selectedCharaId);
        if (!card) return;
        const nextPose = setMiniCharaStandPose(getMiniCharaStandPose() === 'wait' ? 'stance' : 'wait');
        showMiniChara(card.miniCharaNo, { standPose: nextPose });
    }, { signal });

    document.getElementById('miniCharaTapArea')?.addEventListener('click', () => {
        const card = cardsById.get(selectedCharaId);
        if (!card) return;
        const standPose = getMiniCharaStandPose();
        showMiniChara(card.miniCharaNo, {
            animation: ['reaction', standPose],
            standPose
        });
    }, { signal });

    document.getElementById('sortBtn')?.addEventListener('click', () => {
        const curMeta = SORT_BY_KEY.get(currentSortPrm[0]) || SORT_BY_KEY.get('rank');
        const nextMeta = SORT_ITEMS[(curMeta.index + 1) % SORT_ITEMS.length];
        currentSortPrm[0] = nextMeta.key;
        saveSortMemory(currentSortPrm);
        applySortAndFilter(cards);
    }, { signal });

    rootEl.querySelector('.orderBtn')?.addEventListener('click', () => {
        currentSortPrm[1] = currentSortPrm[1] === 'asc' ? 'desc' : 'asc';
        saveSortMemory(currentSortPrm);
        applySortAndFilter(cards);
    }, { signal });

    document.getElementById('sortPopup')?.addEventListener('click', () => {
        openCharaFilterPopup(currentSortPrm, (filters) => {
            if (signal.aborted || !Array.isArray(filters)) return;
            currentSortPrm[2] = filters[0] || null;
            currentSortPrm[3] = filters[1] || null;
            currentSortPrm[4] = filters[2] || null;
            currentSortPrm[5] = filters[3] || null;
            currentSortPrm[6] = filters[4] || null;
            saveSortMemory(currentSortPrm);
            applySortAndFilter(cards);
            const selectedLi = iconElementsByCharaId.get(selectedCharaId);
            if (!selectedLi || selectedLi.classList.contains('hide')) {
                const nextId = pickFallbackCharaId(listEl, cards);
                if (nextId != null && nextId !== selectedCharaId) {
                    selectChara(nextId, cardsById, nativeRoot);
                }
                scrollWrap.scrollLeft = 0;
                updateScrollIndicator();
            }
        });
    }, { signal });

    setupDragScroll(scrollWrap, signal);
    setupTouchFeedback(rootEl, signal);

    return {
        initialCard,
        requestedMatched: cardsById.has(requested),
        listEl,
        scrollWrap,
        signal
    };
}

function closeCharaDetailOverlay({ restoreCharaTop = true, card = null, nativeRoot = '', cardVisualChanged = false } = {}) {
    if (detailOverlayController) {
        detailOverlayController.abort();
        detailOverlayController = null;
    }
    stopUsmMovie({ fadeMs: 0 }).catch(() => {});
    stopVoice();
    if (detailOverlayEl) {
        detailOverlayEl.remove();
        detailOverlayEl = null;
    }
    if (!restoreCharaTop) return;

    const charaTopEl = document.getElementById('CharaTop');
    const globalMenuEl = document.getElementById('globalMenu');
    const sideMenuEl = document.getElementById('sideMenu');
    const globalBackBtn = document.getElementById('globalBackBtn');
    if (charaTopEl) charaTopEl.style.display = 'block';
    if (globalMenuEl) globalMenuEl.style.display = 'block';
    if (sideMenuEl) sideMenuEl.style.visibility = 'visible';
    if (globalBackBtn) globalBackBtn.style.display = 'block';

    if (card && activeController && !activeController.signal.aborted) {
        if (cardVisualChanged) {
            const li = iconElementsByCharaId.get(card.charaId);
            if (li) {
                const img = li.querySelector('img');
                if (img) {
                    const rel = `card/image/card_${card.displayCardId}_f.png`;
                    img.dataset.imgRel = rel;
                    img.src = magicaUrl(`resource/image_native/${rel}`);
                }
            }
            const selToken = ++charaSelectToken;
            loadLargeCardImage(card, nativeRoot, selToken).then(() => {
                if (selToken === charaSelectToken && activeController && !activeController.signal.aborted) {
                    showMiniChara(card.miniCharaNo, { standPose: getMiniCharaStandPose() });
                }
            });
        } else {
            showMiniChara(card.miniCharaNo, { standPose: getMiniCharaStandPose() });
        }
    }
}

async function openCharaDetailOverlay(card, nativeRoot) {
    if (!card || detailOverlayEl) return;
    const uiLayer = document.getElementById('ui-layer');
    if (!uiLayer) return;

    const openReqToken = charaTopRequestToken;
    const [detailEntry, imgBase] = await Promise.all([
        getCharaDetailEntry(card.charaId).catch(() => null),
        resolveImageNativeBase().catch(() => nativeRoot || ''),
        ensureMetadataLoaded().catch(() => {})
    ]);
    if (!detailEntry || openReqToken !== charaTopRequestToken || !activeController || activeController.signal.aborted) {
        return;
    }

    hideMiniChara();
    const charaTopEl = document.getElementById('CharaTop');
    const globalMenuEl = document.getElementById('globalMenu');
    const sideMenuEl = document.getElementById('sideMenu');
    const globalBackBtn = document.getElementById('globalBackBtn');
    if (charaTopEl) charaTopEl.style.display = 'none';
    if (globalMenuEl) globalMenuEl.style.display = 'none';
    if (sideMenuEl) sideMenuEl.style.visibility = 'hidden';
    if (globalBackBtn) globalBackBtn.style.display = 'none';

    const overlay = document.createElement('div');
    overlay.id = 'charaDetailOverlay';
    overlay.className = 'cardDetailView charaDetailMode';
    overlay.innerHTML = `
        <span class="collectionBack se_cancel"></span>
        <div class="detailCardName">
            <span class="attIcon"></span>
            <p class="charaName ts_pink"></p>
            <p class="charaKana"></p>
        </div>
        <div class="detailCardImage">
            <div class="cardFrame"></div>
            <img class="cardImg se_tabs" alt="">
            <div class="cardNameSpecial" style="display: none;"></div>
            <div class="zoomImg se_tabs">
                <img alt="">
                <div class="cardNameSpecialZoom" style="display: none;"></div>
                <div class="zoomProfile show">
                    <p class="ts_black"></p>
                    <div class="textToggleBtn sb_gold_02 se_tabs TE"><span class="b_screen"></span>Hide Profile</div>
                </div>
            </div>
            <span class="moviePlayBtn se_tabs TE"></span>
            <span class="voicePlayBtn se_tabs TE"></span>
        </div>
        <ul class="detailTab common_tab t_gold">
            <li data-type="status" class="current se_tabs TE"><span>About</span></li>
            <li data-type="skill" class="se_tabs TE"><span>Skills</span></li>
            <li data-type="setting" class="se_tabs TE"><span>Settings</span></li>
        </ul>
        <div class="cardDetailWrap status">
            <div class="hiddenWrap">
                <div class="scrollInner">
                    <div class="charaStatus"></div>
                    <div class="charaSkill"></div>
                    <div class="charaSetting"></div>
                </div>
            </div>
        </div>
    `;
    uiLayer.appendChild(overlay);
    detailOverlayEl = overlay;

    detailOverlayController = new AbortController();
    const { signal } = detailOverlayController;

    const attEl = overlay.querySelector('.attIcon');
    if (attEl) attEl.className = `attIcon ${String(detailEntry.attributeId || card.attributeId || 'light').toLowerCase()}`;

    const nameEl = overlay.querySelector('.charaName');
    if (nameEl) {
        nameEl.textContent = '';
        nameEl.appendChild(document.createTextNode(`${detailEntry.name || card.name} `));
        const title = detailEntry.title || card.title;
        if (title) {
            const titleSpan = document.createElement('span');
            titleSpan.className = 'title ts_pink';
            titleSpan.textContent = title;
            nameEl.appendChild(titleSpan);
        }
    }

    const cards = Array.isArray(detailEntry.cards) && detailEntry.cards.length > 0 ? detailEntry.cards : [];
    const topCard = cards[cards.length - 1];
    const savedVisual = getSavedCharaVisual(card.charaId);
    let selectedCard = cards.find((c) => Number(c.cardId) === Number(savedVisual?.displayCardId || card.displayCardId)) || topCard;
    let cardVisualChanged = false;

    const cardImageWrap = overlay.querySelector('.detailCardImage');
    const detailWrap = overlay.querySelector('.cardDetailWrap');
    const hiddenWrap = overlay.querySelector('.hiddenWrap');
    const statusContainer = overlay.querySelector('.charaStatus');
    const skillContainer = overlay.querySelector('.charaSkill');
    const settingContainer = overlay.querySelector('.charaSetting');

    if (topCard) {
        applyDetailCardImage(cardImageWrap, { detail: detailEntry, card: selectedCard, frameCard: topCard, imgBase, showZoomProfile: true });
        bindCardImageActions(cardImageWrap, {
            detail: detailEntry,
            signal,
            isStillActive: () => Boolean(detailOverlayEl && detailOverlayEl.isConnected)
        });

        renderCharaStatusSection(statusContainer, {
            detail: detailEntry,
            topCard,
            displayCard: selectedCard,
            imgBase,
            mode: 'charaTop',
            charaCardOverride: card
        });

        renderCharaSkillsSection(skillContainer, {
            detail: detailEntry,
            topCard,
            imgBase,
            includeEnhance: true,
            magiaLevel: card.magiaLevel ?? 5,
            episodeLevel: card.episodeLevel ?? 5
        });

        const homeOutfits = getHomeOutfits(card.charaId);
        const initialLive2dId = savedVisual?.live2dId
            || (Number(card.charaId) === Number(state.currentCharacterId) ? String(state.currentLive2dId || '00') : '00');

        renderCharaSettingsSection(settingContainer, {
            detail: detailEntry,
            topCard,
            selectedCardId: selectedCard.cardId,
            commandVisualType: savedVisual?.commandVisualType || 'CHARA',
            commandVisualId: savedVisual?.commandVisualId || topCard.miniCharaNo,
            imgBase,
            homeOutfits,
            storyOutfits: [],
            selectedLive2dId: initialLive2dId,
            onSelectCard: (nextCard) => {
                selectedCard = nextCard;
                card.displayCardId = nextCard.cardId;
                cardVisualChanged = true;
                saveCharaVisual(card.charaId, { displayCardId: nextCard.cardId });
                applyDetailCardImage(cardImageWrap, { detail: detailEntry, card: nextCard, frameCard: topCard, imgBase, showZoomProfile: true });
                updateIllustratorRow(overlay, nextCard);
            },
            onSelectCommandVisual: (type, id) => {
                saveCharaVisual(card.charaId, { commandVisualType: type, commandVisualId: id });
            },
            onSelectOutfit: (outfit) => {
                const lid = String(outfit.live2dId).padStart(2, '0');
                saveCharaVisual(card.charaId, { live2dId: lid });
                if (Number(card.charaId) === Number(getFavoriteCharaId())) {
                    state.currentLive2dId = lid;
                }
            }
        });
    }

    // Tab switching
    const detailTab = overlay.querySelector('.detailTab');
    detailTab?.addEventListener('click', (e) => {
        const tab = e.target.closest('li[data-type]');
        if (!tab || tab.classList.contains('off') || tab.classList.contains('current')) return;
        e.preventDefault();
        const type = tab.getAttribute('data-type');
        detailTab.querySelectorAll('li').forEach((t) => t.classList.toggle('current', t === tab));
        if (detailWrap) detailWrap.className = `cardDetailWrap ${type}`;
        if (hiddenWrap) hiddenWrap.scrollTop = 0;
    }, { signal });

    // Back button closes overlay
    overlay.querySelector('.collectionBack')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeCharaDetailOverlay({ restoreCharaTop: true, card, nativeRoot, cardVisualChanged });
    }, { signal });

    // Escape closes zoom first, then overlay
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (cardImageWrap?.classList.contains('zoom')) {
            e.preventDefault();
            cardImageWrap.classList.remove('zoom');
        } else {
            e.preventDefault();
            closeCharaDetailOverlay({ restoreCharaTop: true, card, nativeRoot, cardVisualChanged });
        }
    }, { signal });

    // Touch highlight feedback
    overlay.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.moviePlayBtn, .voicePlayBtn');
        if (el) el.classList.add('touch');
    }, { signal });
    const clearTouch = () => {
        overlay.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    setupDetailDragScroll(hiddenWrap, signal);
}

export function resetCharaTop() {
    closeCharaDetailOverlay({ restoreCharaTop: false });
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    if (scrollFadeTimer) {
        clearTimeout(scrollFadeTimer);
        scrollFadeTimer = null;
    }
    didDragScroll = false;
    selectedCharaId = null;
    iconElementsByCharaId.clear();
    clearLargeCardImage();
    const listEl = document.getElementById('charaListElms');
    if (listEl) listEl.innerHTML = '';
}

export async function enterCharaTop({ initialCharaId, onBeforeReveal, hadLive2d = false } = {}) {
    const token = ++charaTopRequestToken;

    // Step 1: preload CharaTop assets & target background while outgoing Live2D stays & keeps speaking.
    const step1Start = performance.now();
    let bgTarget = CH_TOP_COMMON_BG;
    const bgPreloadTask = preloadBg(CH_TOP_COMMON_BG).catch((err) => {
        console.warn('[chara-top] web_common BG preload failed, falling back:', err);
        bgTarget = 'bg/web/web_0015.ExportJson';
        return preloadBg(bgTarget).catch(() => {});
    });
    const bgmTask = (async () => {
        const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
        if (token !== charaTopRequestToken) return;
        setCommittedHomeBg(savedBg);
        await startBgm(savedBg.bgmFile, { autoplay: true }).catch((err) => {
            console.warn('[chara-top] BGM load failed, falling back to default:', err);
            return startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true }).catch(() => {});
        });
    })();

    const [cards, nativeRoot] = await Promise.all([
        loadCharaCards(),
        getImageNativeBase(),
        bgPreloadTask,
        bgmTask
    ]);
    if (token !== charaTopRequestToken) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) {
            await new Promise((r) => setTimeout(r, 200 - elapsed));
        }
        if (token !== charaTopRequestToken) return;
    }

    // Step 2: outgoing Live2D disappears immediately as background crossfades.
    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    clearStageModels();
    await changeBg(bgTarget, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((err) => {
        console.warn('[chara-top] web_common BG failed, falling back:', err);
        return changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true });
    });
    if (token !== charaTopRequestToken) return;

    // Step 3: Connecting disappears and CharaTop UI appears.
    setStageContext({ mode: 'detail' });
    setStageXOffset(HOME_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const setupResult = setupCharaTopView({ cards, nativeRoot, initialCharaId });
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    if (!setupResult) return;

    const { initialCard, requestedMatched, listEl, scrollWrap, signal } = setupResult;
    if (initialCard && requestedMatched) {
        scrollSelectedIntoView(initialCard.charaId);
    } else {
        scrollWrap.scrollLeft = 0;
    }
    updateScrollIndicator();

    // Step 4: load magical girls icons and the current selected splash art.
    await new Promise((r) => requestAnimationFrame(r));
    if (token !== charaTopRequestToken || signal.aborted) return;

    hydrateVisibleIcons(listEl, scrollWrap, signal);
    if (!initialCard) return;

    const selectedLi = iconElementsByCharaId.get(initialCard.charaId);
    if (selectedLi) loadCardIconAssets(selectedLi);

    const selToken = ++charaSelectToken;
    await loadLargeCardImage(initialCard, nativeRoot, selToken);
    if (token !== charaTopRequestToken || selToken !== charaSelectToken || signal.aborted) return;

    // Step 5: load selected magical girl mini anime model.
    showMiniChara(initialCard.miniCharaNo, { standPose: getMiniCharaStandPose() });
}

export function leaveCharaTop() {
    charaTopRequestToken++;
    charaSelectToken++;
    resetCharaTop();
    hideMiniChara();
}
