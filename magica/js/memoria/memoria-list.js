// magica/js/memoria/memoria-list.js — Controller for #/MemoriaList, #/MemoriaList/compose, #/MemoriaList/limitbreak, #/MemoriaList/sell, #/MemoriaList/archiveList1..4, #/MemoriaList/archiveSell1..4.

import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm, startSe } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openMemoriaDetail } from '../memoria-collection.js';
import { MEMORIA_BG, getSettingBgm } from './memoria-top.js';
import {
    STOCK_CAPACITY,
    VAULT_CAPACITY,
    COMPOSE_ITEM_IDS,
    loadMemoriaCatalogData,
    getEnrichedMemoriaList,
    getComposeItemCount,
    getVaultName,
    setVaultName,
    getRiche,
    getSellPrice,
    setMemoriaProtect,
    sellUserMemoria,
    unequipMemoriaFromAllDecks,
    setPendingComposeTarget,
} from './memoria-store.js';
import {
    MEMORIA_SORT_MODES,
    MEMORIA_SIZE_MODES,
    loadMemoriaSortPref,
    saveMemoriaSortPref,
    isMemoriaFilterActive,
    matchesMemoriaFilter,
    sortMemoriaList,
    formatMemoriaDispParam,
    getSortLabel,
    openMemoriaFilterPopup,
    openMemoriaConfirmPopup,
    openEquippedCautionPopup,
    openVaultRenamePopup,
} from './memoria-filter.js';

const SORT_BUCKET = 'UserMemoriaList_card';

let listAbort = null;
let listActive = false;
let requestToken = 0;
let currentMode = 'list'; // 'list' | 'compose' | 'limitbreak' | 'sell' | 'archiveList1..4' | 'archiveSell1..4'
let imgBase = '';
let pref = null;
let selectedIds = new Set();
let longPressTimer = null;
let longPressFired = false;

function normalizeListMode(raw) {
    const s = String(raw || 'list').trim();
    const low = s.toLowerCase();
    if (low === 'compose') return 'compose';
    if (low === 'limitbreak') return 'limitbreak';
    if (low === 'sell') return 'sell';
    const archList = low.match(/^archivelist([1-4])$/);
    if (archList) return `archiveList${archList[1]}`;
    const archSell = low.match(/^archivesell([1-4])$/);
    if (archSell) return `archiveSell${archSell[1]}`;
    return 'list';
}

function getStorageNumForMode(mode) {
    const m = String(mode).match(/^archive(?:List|Sell)([1-4])$/);
    return m ? Number(m[1]) : 0;
}

function isSellMode(mode) {
    return mode === 'sell' || /^archiveSell[1-4]$/.test(mode);
}

function isArchiveListMode(mode) {
    return /^archiveList[1-4]$/.test(mode);
}

function getBannerText(mode) {
    if (mode === 'compose') return 'Select Memoria to Enhance';
    if (mode === 'limitbreak') return 'Select Memoria to Ascend';
    if (isSellMode(mode)) return 'Select Memoria to Sell';
    return 'Select a Memoria to view details.';
}

function attachVerticalDragScroll(el, signal) {
    if (!el) return;
    let dragging = false;
    let startY = 0;
    let startScroll = 0;
    el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        startY = e.clientY;
        startScroll = el.scrollTop;
    }, { signal });
    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / scale;
        if (Math.abs(dy) > 5) markDragScroll();
        el.scrollTop = startScroll - dy;
    }, { signal });
    const stop = () => { dragging = false; };
    window.addEventListener('pointerup', stop, { signal });
    window.addEventListener('pointercancel', stop, { signal });
}

function updateComposeItemCounts(root) {
    const frame = root?.querySelector('#composeItemFrame');
    if (!frame) return;
    for (const itemId of COMPOSE_ITEM_IDS) {
        const el = frame.querySelector(`.num[data-item-id="${itemId}"]`);
        if (el) el.textContent = String(getComposeItemCount(itemId));
    }
}

function updateSellSummary(allItems) {
    const root = document.getElementById('UserMemoriaList');
    if (!root) return;
    const selCountEl = root.querySelector('#info_selectCount');
    const sellCountEl = root.querySelector('#info_sellCount');
    const totalGoldEl = root.querySelector('#info_totalGold');
    const confirmBtn = root.querySelector('#sellConfirm');

    const byId = new Map(allItems.map((m) => [m.id, m]));
    let totalCc = 0;
    let validCount = 0;
    for (const id of Array.from(selectedIds)) {
        const item = byId.get(id);
        if (!item || item.protect || item.equipFlag) {
            selectedIds.delete(id);
            continue;
        }
        validCount++;
        totalCc += getSellPrice(item.piece?.rank, item.lbCount);
    }

    if (selCountEl) selCountEl.textContent = String(validCount);
    if (sellCountEl) sellCountEl.textContent = String(totalCc);
    if (totalGoldEl) totalGoldEl.textContent = String(getRiche());
    if (confirmBtn) confirmBtn.classList.toggle('off', validCount === 0);
}

function syncHeaderControls() {
    const root = document.getElementById('UserMemoriaList');
    if (!root || !pref) return;

    const storageNum = getStorageNumForMode(currentMode);
    const isArchive = storageNum > 0;

    const listIcon = root.querySelector('#memoriaListInfo .listIcon');
    const archiveNameEl = root.querySelector('#memoriaListInfo #archiveName');
    const hasNumLi = root.querySelector('#memoriaListInfo .hasMemoriaNum');
    const nameChangeBtn = root.querySelector('#nameChangeBtn');
    if (listIcon) listIcon.classList.toggle('archive', isArchive);
    if (archiveNameEl) archiveNameEl.textContent = isArchive ? getVaultName(storageNum) : 'Stock';
    if (hasNumLi) hasNumLi.classList.toggle('archive', isArchive);
    if (nameChangeBtn) nameChangeBtn.classList.toggle('active', isArchive);

    const glowWrap = root.querySelector('#memoriaSaleGlowWrap');
    if (glowWrap) {
        glowWrap.classList.toggle('sale', isSellMode(currentMode));
    }

    const filterBtn = root.querySelector('#sortPopupMemoria');
    if (filterBtn) {
        const active = isMemoriaFilterActive(pref);
        filterBtn.classList.toggle('on', active);
        filterBtn.classList.toggle('off', !active);
    }

    const sortBtn = root.querySelector('#sortBtn');
    if (sortBtn) {
        sortBtn.innerHTML = `<span class="b_screen"></span>${getSortLabel(pref.sortKey)}`;
    }

    const ascBtn = root.querySelector('#ascMemoria');
    const descBtn = root.querySelector('#descMemoria');
    if (ascBtn && descBtn) {
        ascBtn.classList.toggle('none', !pref.asc);
        descBtn.classList.toggle('none', pref.asc);
    }

    const wrap = root.querySelector('#memoriaWrap');
    const sizeBtn = root.querySelector('#sizeChange');
    const sizeCls = MEMORIA_SIZE_MODES[pref.sizeIdx] || '';
    if (wrap) {
        wrap.classList.remove('smaller', 'smallest');
        if (sizeCls) wrap.classList.add(sizeCls);
    }
    if (sizeBtn) {
        sizeBtn.classList.remove('smaller', 'smallest');
        if (sizeCls) sizeBtn.classList.add(sizeCls);
    }
}

function renderList() {
    const root = document.getElementById('UserMemoriaList');
    if (!root || !pref) return;

    const storageNum = getStorageNumForMode(currentMode);
    const allItems = getEnrichedMemoriaList({ storage: storageNum });
    const countEl = root.querySelector('#info_memoriaCount');
    const capEl = root.querySelector('#info_memoriaCapacity');
    if (countEl) countEl.textContent = String(allItems.length);
    if (capEl) capEl.textContent = String(storageNum > 0 ? VAULT_CAPACITY : STOCK_CAPACITY);

    // Disable Move button when current storage is empty
    if (currentMode === 'list') {
        root.querySelector('#toNormalArchive')?.classList.toggle('off', allItems.length <= 0);
    } else if (isArchiveListMode(currentMode)) {
        root.querySelector(`#toArchive${storageNum}`)?.classList.toggle('off', allItems.length <= 0);
    }

    updateComposeItemCounts(root);
    syncHeaderControls();

    const selling = isSellMode(currentMode);
    const filtered = allItems.filter((item) => {
        if (selling && selectedIds.has(item.id)) return true;
        return matchesMemoriaFilter(item, pref);
    });
    const sorted = sortMemoriaList(filtered, pref);

    const inner = root.querySelector('#memoriaWrapInner');
    if (!inner) return;
    inner.className = `scrollInner ${pref.sortKey}`;

    if (sorted.length === 0) {
        inner.innerHTML = `<div class="emptyNotice">${storageNum > 0 ? 'No Memoria stored in this Vault.' : 'No applicable Memoria found.'}</div>`;
        if (selling) updateSellSummary(allItems);
        return;
    }

    const frag = document.createDocumentFragment();
    for (const item of sorted) {
        const p = document.createElement('p');
        const classes = ['userMemoriaIcon'];
        if (item.level >= item.maxLevel) classes.push('lvMax');
        if (item.lbCount >= 4) classes.push('lbMax');
        else if (item.canLB) classes.push('canLB');
        if (item.protect) classes.push('protected');
        if (item.equipFlag) classes.push('equiped');
        if (selling && selectedIds.has(item.id)) classes.push('selected');
        p.className = classes.join(' ');
        p.dataset.userPieceId = item.id;

        const disp = formatMemoriaDispParam(item, pref.sortKey);
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${item.pieceId}_s.png` : '';
        p.innerHTML = `
          <div class="cardInner">
            <div class="overWrap"></div>
            <span class="dispPrm">${disp}</span>
            <span class="lv"><span class="lvNum">Lvl.${item.level}</span>/${item.maxLevel}</span>
            <span class="limitBreak lbCount${item.lbCount}"><span class="lb1"></span><span class="lb2"></span><span class="lb3"></span><span class="lb4"></span></span>
            <span class="lock"></span>
            ${item.equipFlag ? '<span class="equip"></span>' : ''}
            <img src="${iconUrl}" alt="" loading="lazy">
          </div>
        `;
        frag.appendChild(p);
    }
    inner.innerHTML = '';
    inner.appendChild(frag);

    if (selling) updateSellSummary(allItems);
}

function openItemDetail(item) {
    if (!item?.piece) return;
    openMemoriaDetail(item.piece, imgBase, {
        userPiece: item,
        showActionButtons: currentMode === 'list',
        onToggleProtect: (nextProtect) => {
            setMemoriaProtect(item.id, nextProtect);
            if (nextProtect) selectedIds.delete(item.id);
            renderList();
        },
    });
}

function handleCardTap(item) {
    if (!item) return;

    if (currentMode === 'list' || isArchiveListMode(currentMode)) {
        openItemDetail(item);
        return;
    }

    if (currentMode === 'compose') {
        if (item.level >= item.maxLevel) return;
        startSe(1002);
        setPendingComposeTarget(item.id);
        window.location.hash = '#/MemoriaCompose/compose';
        return;
    }

    if (currentMode === 'limitbreak') {
        if (item.lbCount >= 4 || !item.canLB) return;
        startSe(1002);
        setPendingComposeTarget(item.id);
        window.location.hash = '#/MemoriaCompose/limitbreak';
        return;
    }

    if (isSellMode(currentMode)) {
        if (item.protect) return;
        startSe(1002);
        if (item.equipFlag) {
            openEquippedCautionPopup({
                reasonLine: 'You cannot sell equipped Memoria.',
                equipDeck: item.equipDeck,
                onUnequip: () => {
                    unequipMemoriaFromAllDecks(item.id, item.pieceId);
                    renderList();
                },
            });
            return;
        }
        if (selectedIds.has(item.id)) selectedIds.delete(item.id);
        else selectedIds.add(item.id);
        renderList();
    }
}

function setSellGlowActive(active) {
    const root = document.getElementById('UserMemoriaList');
    if (!root) return;
    root.querySelector('#memoriaSaleCurtain')?.classList.toggle('on', active);
    root.querySelector('#memoriaSaleGlowWrap')?.classList.toggle('on', active);
}

function bindEvents() {
    if (listAbort) listAbort.abort();
    listAbort = new AbortController();
    const { signal } = listAbort;

    const root = document.getElementById('UserMemoriaList');
    if (!root) return;

    const scrollEl = root.querySelector('#scrollSet');
    attachVerticalDragScroll(scrollEl, signal);

    // Long-press on Memoria icons opens Detail popup (with Lock toggle)
    root.addEventListener('pointerdown', (e) => {
        const card = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
        if (!card || e.button !== 0) return;
        longPressFired = false;
        clearTimeout(longPressTimer);
        const uid = card.dataset.userPieceId;
        longPressTimer = setTimeout(() => {
            if (isDragScrollActive()) return;
            longPressFired = true;
            const storageNum = getStorageNumForMode(currentMode);
            const item = getEnrichedMemoriaList({ storage: storageNum }).find((m) => m.id === uid);
            if (item) openItemDetail(item);
        }, 480);
    }, { signal });

    const cancelLongPress = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    };
    window.addEventListener('pointerup', cancelLongPress, { signal });
    window.addEventListener('pointercancel', cancelLongPress, { signal });
    window.addEventListener('pointermove', () => {
        if (isDragScrollActive()) cancelLongPress();
    }, { signal });

    root.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;

        // Vault rename pill (#nameChangeBtn)
        if (e.target.closest('#nameChangeBtn.active')) {
            e.preventDefault();
            const storageNum = getStorageNumForMode(currentMode);
            if (storageNum <= 0) return;
            openVaultRenamePopup({
                setNum: storageNum,
                currentName: getVaultName(storageNum),
                onSave: (newName) => {
                    setVaultName(storageNum, newName);
                    syncHeaderControls();
                },
            });
            return;
        }

        // Move to Vault / Move link buttons
        const moveBtn = e.target.closest('.archiveLinkBtn[data-href]:not(.off)');
        if (moveBtn) {
            e.preventDefault();
            window.location.hash = moveBtn.dataset.href;
            return;
        }

        // Sort button cycles through MEMORIA_SORT_MODES
        if (e.target.closest('#sortBtn')) {
            e.preventDefault();
            const curIdx = MEMORIA_SORT_MODES.findIndex((m) => m.key === pref.sortKey);
            const nextIdx = (curIdx + 1) % MEMORIA_SORT_MODES.length;
            pref.sortKey = MEMORIA_SORT_MODES[nextIdx].key;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderList();
            return;
        }

        // Asc / Desc toggle
        if (e.target.closest('#ascPanelMemoria li')) {
            e.preventDefault();
            pref.asc = !pref.asc;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderList();
            return;
        }

        // Filter popup
        if (e.target.closest('#sortPopupMemoria')) {
            e.preventDefault();
            openMemoriaFilterPopup(pref, (nextFilters) => {
                Object.assign(pref, nextFilters);
                saveMemoriaSortPref(SORT_BUCKET, pref);
                renderList();
            });
            return;
        }

        // Size toggle (L -> M -> S -> L)
        if (e.target.closest('#sizeChange')) {
            e.preventDefault();
            pref.sizeIdx = (pref.sizeIdx + 1) % MEMORIA_SIZE_MODES.length;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderList();
            return;
        }

        // Sell actions
        if (e.target.closest('#sellResetBtn')) {
            e.preventDefault();
            selectedIds.clear();
            renderList();
            return;
        }

        if (e.target.closest('#selectCommon')) {
            e.preventDefault();
            const storageNum = getStorageNumForMode(currentMode);
            const allItems = getEnrichedMemoriaList({ storage: storageNum });
            for (const item of allItems) {
                if (item.piece?.rank === 'RANK_1' && !item.protect && !item.equipFlag) {
                    selectedIds.add(item.id);
                }
            }
            renderList();
            return;
        }

        if (e.target.closest('#sellConfirm:not(.off)')) {
            e.preventDefault();
            const storageNum = getStorageNumForMode(currentMode);
            const allItems = getEnrichedMemoriaList({ storage: storageNum });
            const chosen = allItems.filter((m) => selectedIds.has(m.id) && !m.protect && !m.equipFlag);
            if (chosen.length === 0) return;
            const totalCc = chosen.reduce((acc, m) => acc + getSellPrice(m.piece?.rank, m.lbCount), 0);
            const hasHighRank = chosen.some((m) => m.piece?.rank === 'RANK_3' || m.piece?.rank === 'RANK_4');
            setSellGlowActive(true);
            openMemoriaConfirmPopup({
                title: 'Sell Memoria',
                html: `Sell ${chosen.length} Memoria for ${totalCc} CC?<br>Are you sure?${hasHighRank ? '<br><span class="c_red">Includes ★3 or higher Memoria.</span>' : ''}`,
                decideText: 'Sell',
                decideSe: 'se_kettei02',
                cancelText: 'Cancel',
                onClose: () => setSellGlowActive(false),
                onDecide: () => {
                    const res = sellUserMemoria(chosen.map((m) => m.id));
                    selectedIds.clear();
                    renderList();
                    openMemoriaConfirmPopup({
                        title: 'Memoria Sold',
                        html: `Sold ${res.soldCount} Memoria and gained <span class="c_purple">${res.ccGained}</span> CC.`,
                        decideText: null,
                        cancelText: 'OK',
                    });
                },
            });
            return;
        }

        // Memoria card click
        const card = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
        if (card) {
            e.preventDefault();
            if (longPressFired) {
                longPressFired = false;
                return;
            }
            const uid = card.dataset.userPieceId;
            const storageNum = getStorageNumForMode(currentMode);
            const item = getEnrichedMemoriaList({ storage: storageNum }).find((m) => m.id === uid);
            handleCardTap(item);
        }
    }, { signal });
}

export async function enterMemoriaList({ mode = 'list', onReadyChrome, onBeforeReveal } = {}) {
    listActive = true;
    const token = ++requestToken;
    currentMode = normalizeListMode(mode);
    selectedIds.clear();

    const stepStart = performance.now();
    const [, resolvedImgBase] = await Promise.all([
        loadMemoriaCatalogData().catch((err) => {
            console.warn('[memoria-list] catalog load failed:', err);
            return null;
        }),
        getImageNativeBase().catch(() => ''),
        preloadBg(MEMORIA_BG).catch(() => {}),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !listActive) return;
    imgBase = resolvedImgBase || '';

    const elapsed = performance.now() - stepStart;
    if (elapsed < 120) await new Promise((r) => setTimeout(r, 120 - elapsed));
    if (token !== requestToken || !listActive) return;

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    const root = document.getElementById('UserMemoriaList');
    if (root) {
        root.className = currentMode === 'list' ? '' : currentMode;
        const h2 = root.querySelector('#memoriaInfoWrap');
        if (h2) h2.textContent = getBannerText(currentMode);
    }

    pref = loadMemoriaSortPref(SORT_BUCKET);
    renderList();
    bindEvents();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(MEMORIA_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !listActive) return;

    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveMemoriaList() {
    listActive = false;
    requestToken++;
    clearTimeout(longPressTimer);
    longPressTimer = null;
    setSellGlowActive(false);
    if (listAbort) {
        listAbort.abort();
        listAbort = null;
    }
    selectedIds.clear();
}
