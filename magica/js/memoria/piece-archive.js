// magica/js/memoria/piece-archive.js — JP 4-Vault Move & Bulk Select (#/PieceArchive/normal, #/PieceArchive/archive1..4).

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
    loadMemoriaCatalogData,
    getEnrichedMemoriaList,
    getVaultStorages,
    getVaultName,
    setVaultName,
    getStorageCount,
    setMemoriaProtect,
    moveUserMemoriaToStorage,
    unequipMemoriaFromAllDecks,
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
    ensureMemoriaPopupArea,
    scaleMemoriaPopupInner,
    openMemoriaFilterPopup,
    openMemoriaBulkSelectPopup,
    openMemoriaConfirmPopup,
    openEquippedCautionPopup,
    openVaultRenamePopup,
} from './memoria-filter.js';

const SORT_BUCKET = 'UserMemoriaList_archive';

let archiveAbort = null;
let archiveActive = false;
let requestToken = 0;
let currentMode = 'normal'; // 'normal' | 'archive1'..'archive4'
let imgBase = '';
let pref = null;
let selectedIds = new Set();
let longPressTimer = null;
let longPressFired = false;

function normalizeArchiveMode(raw) {
    const low = String(raw || 'normal').trim().toLowerCase();
    const m = low.match(/^archive([1-4])$/);
    return m ? `archive${m[1]}` : 'normal';
}

function getStorageNum(mode) {
    const m = String(mode).match(/^archive([1-4])$/);
    return m ? Number(m[1]) : 0;
}

export function getPieceArchiveBackHash() {
    const num = getStorageNum(currentMode);
    return num > 0 ? `#/MemoriaList/archiveList${num}` : '#/MemoriaList';
}

function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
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

function renderArchive() {
    const root = document.getElementById('PieceArchive');
    if (!root || !pref) return;

    const storageNum = getStorageNum(currentMode);
    const isVaultView = storageNum > 0;
    root.classList.toggle('toHand', isVaultView);

    const listIcon = root.querySelector('#memoriaListInfo .listIcon');
    const archiveNameEl = root.querySelector('#memoriaListInfo #archiveName');
    const hasNumLi = root.querySelector('#memoriaListInfo .hasMemoriaNum');
    const nameChangeBtn = root.querySelector('#nameChangeBtn');
    if (listIcon) listIcon.classList.toggle('archive', isVaultView);
    if (archiveNameEl) archiveNameEl.textContent = isVaultView ? getVaultName(storageNum) : 'Stock';
    if (hasNumLi) hasNumLi.classList.toggle('archive', isVaultView);
    if (nameChangeBtn) nameChangeBtn.classList.toggle('active', isVaultView);

    const items = getEnrichedMemoriaList({ storage: storageNum });
    const validIdSet = new Set(items.map((m) => m.id));
    for (const id of Array.from(selectedIds)) {
        if (!validIdSet.has(id)) selectedIds.delete(id);
    }

    const countEl = root.querySelector('#info_memoriaCount');
    const capEl = root.querySelector('#info_memoriaCapacity');
    const selEl = root.querySelector('#selectCount');
    if (countEl) countEl.textContent = String(items.length);
    if (capEl) capEl.textContent = String(isVaultView ? VAULT_CAPACITY : STOCK_CAPACITY);
    if (selEl) selEl.textContent = String(selectedIds.size);

    const okBtn = root.querySelector('#archiveBtn');
    if (okBtn) okBtn.classList.toggle('off', selectedIds.size === 0);

    const filterBtn = root.querySelector('#sortPopupMemoria');
    if (filterBtn) {
        const on = isMemoriaFilterActive(pref);
        filterBtn.classList.toggle('on', on);
        filterBtn.classList.toggle('off', !on);
    }
    const sortBtn = root.querySelector('#sortBtn');
    if (sortBtn) sortBtn.innerHTML = `<span class="b_screen"></span>${getSortLabel(pref.sortKey)}`;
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
        wrap.classList.remove('smaller', 'smallest', 'reachLimit');
        if (sizeCls) wrap.classList.add(sizeCls);
    }
    if (sizeBtn) {
        sizeBtn.classList.remove('smaller', 'smallest');
        if (sizeCls) sizeBtn.classList.add(sizeCls);
    }

    const filtered = items.filter((m) => selectedIds.has(m.id) || matchesMemoriaFilter(m, pref));
    const sorted = sortMemoriaList(filtered, pref);

    const inner = root.querySelector('#memoriaWrapInner');
    if (!inner) return;
    inner.className = `scrollInner ${pref.sortKey}`;

    if (sorted.length === 0) {
        inner.innerHTML = `<div class="emptyNotice">${isVaultView ? 'No Memoria stored in this Vault.' : 'No applicable Memoria found.'}</div>`;
        return;
    }

    const frag = document.createDocumentFragment();
    for (const item of sorted) {
        const p = document.createElement('p');
        const classes = ['userMemoriaIcon'];
        if (item.level >= item.maxLevel) classes.push('lvMax');
        if (item.lbCount >= 4) classes.push('lbMax');
        if (item.protect) classes.push('protected');
        if (item.equipFlag) classes.push('equiped');
        if (selectedIds.has(item.id)) classes.push('selected');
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
}

function openDestinationPickerPopup() {
    const count = selectedIds.size;
    if (count === 0) return;

    const { area, curtain } = ensureMemoriaPopupArea();
    const storages = getVaultStorages();
    const curStorage = getStorageNum(currentMode);
    const stockCount = getStorageCount(0);

    const stockIsNow = curStorage === 0;
    const stockOver = !stockIsNow && (stockCount + count > STOCK_CAPACITY);
    const stockProj = stockIsNow ? Math.max(0, stockCount - count) : stockCount + count;

    const vaultCell = (idx) => {
        const st = storages[idx];
        const num = getStorageCount(st.setNum);
        const isNow = curStorage === st.setNum;
        const isOver = !isNow && (num + count > VAULT_CAPACITY);
        const proj = isNow ? Math.max(0, num - count) : num + count;
        const cls = `${isNow ? 'now' : ''}${isOver ? ' off' : ''}`.trim();
        return `<td><span class="TE toArchiveBtn decideBtn se_decide ${cls}" data-moveto="${st.setNum}">
          <span class="name">${escapeHtml(st.name)}</span>
          <span class="pieceAddNum"><span class="addNum">${proj}</span>/${VAULT_CAPACITY}</span>
        </span></td>`;
    };

    const el = document.createElement('div');
    el.className = 'popupContent open typeC archiveMoveSelectPop';
    el.innerHTML = `
      <div class="popupInner">
        <span class="closeDefault popupCloseBtn se_cancel TE"></span>
        <p class="popupTitle common_title">Select Destination</p>
        <span class="choiceNum">Selected: <span class="c_pink">${count}</span></span>

        <div class="normalTitle">Stock</div>
        <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
          <tr>
            <td colspan="2"><span class="TE toListBtn decideBtn se_decide ${stockIsNow ? 'now' : ''}${stockOver ? ' off' : ''}" data-moveto="0">
              <span class="name">Stock</span>
              <span class="pieceAddNum"><span class="addNum">${stockProj}</span>/${STOCK_CAPACITY}</span>
            </span></td>
          </tr>
        </table>

        <div class="archiveTitle">Vault</div>
        <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
          <tr>${vaultCell(0)}${vaultCell(1)}</tr>
          <tr>${vaultCell(2)}${vaultCell(3)}</tr>
        </table>
      </div>
    `;
    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            close();
            return;
        }
        const btn = e.target.closest('.decideBtn[data-moveto]:not(.now):not(.off)');
        if (!btn) return;
        e.preventDefault();
        const destNum = Number(btn.dataset.moveto);
        const destLabel = destNum === 0 ? 'Stock' : getVaultName(destNum);
        close();

        openMemoriaConfirmPopup({
            title: 'Move Memoria',
            extraClass: 'memoriaConfirmPop pieceArchivePop',
            html: `Move ${count} selected Memoria to <span class="c_red">${escapeHtml(destLabel)}</span>?`,
            decideText: 'OK',
            cancelText: 'Cancel',
            onDecide: () => {
                const moved = moveUserMemoriaToStorage(Array.from(selectedIds), destNum);
                selectedIds.clear();
                renderArchive();
                openMemoriaConfirmPopup({
                    title: 'Move Complete',
                    extraClass: 'memoriaConfirmPop pieceArchivePop',
                    html: `Moved ${moved} Memoria to <span class="c_red">${escapeHtml(destLabel)}</span>.`,
                    decideText: null,
                    cancelText: 'OK',
                });
            },
        });
    });
}

function openItemDetail(item) {
    if (!item?.piece) return;
    openMemoriaDetail(item.piece, imgBase, {
        userPiece: item,
        showActionButtons: false,
        onToggleProtect: (nextProtect) => {
            setMemoriaProtect(item.id, nextProtect);
            renderArchive();
        },
    });
}

function bindEvents() {
    if (archiveAbort) archiveAbort.abort();
    archiveAbort = new AbortController();
    const { signal } = archiveAbort;

    const root = document.getElementById('PieceArchive');
    if (!root) return;

    attachVerticalDragScroll(root.querySelector('#scrollSet'), signal);

    root.addEventListener('pointerdown', (e) => {
        const card = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
        if (!card || e.button !== 0) return;
        longPressFired = false;
        clearTimeout(longPressTimer);
        const uid = card.dataset.userPieceId;
        longPressTimer = setTimeout(() => {
            if (isDragScrollActive()) return;
            longPressFired = true;
            const item = getEnrichedMemoriaList({ storage: getStorageNum(currentMode) }).find((m) => m.id === uid);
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
            const storageNum = getStorageNum(currentMode);
            if (storageNum <= 0) return;
            openVaultRenamePopup({
                setNum: storageNum,
                currentName: getVaultName(storageNum),
                onSave: (newName) => {
                    setVaultName(storageNum, newName);
                    renderArchive();
                },
            });
            return;
        }

        if (e.target.closest('#selectResetBtn')) {
            e.preventDefault();
            selectedIds.clear();
            renderArchive();
            return;
        }

        if (e.target.closest('#bulkSelectBtn')) {
            e.preventDefault();
            openMemoriaBulkSelectPopup((criteria) => {
                const storageNum = getStorageNum(currentMode);
                const visible = getEnrichedMemoriaList({ storage: storageNum })
                    .filter((m) => matchesMemoriaFilter(m, pref));
                for (const item of visible) {
                    if (item.equipFlag && storageNum === 0) continue;
                    if (matchesMemoriaFilter(item, criteria)) {
                        selectedIds.add(item.id);
                    }
                }
                renderArchive();
            });
            return;
        }

        if (e.target.closest('#sortBtn')) {
            e.preventDefault();
            const curIdx = MEMORIA_SORT_MODES.findIndex((m) => m.key === pref.sortKey);
            pref.sortKey = MEMORIA_SORT_MODES[(curIdx + 1) % MEMORIA_SORT_MODES.length].key;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderArchive();
            return;
        }

        if (e.target.closest('#ascPanelMemoria li')) {
            e.preventDefault();
            pref.asc = !pref.asc;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderArchive();
            return;
        }

        if (e.target.closest('#sortPopupMemoria')) {
            e.preventDefault();
            openMemoriaFilterPopup(pref, (nextFilters) => {
                Object.assign(pref, nextFilters);
                saveMemoriaSortPref(SORT_BUCKET, pref);
                renderArchive();
            });
            return;
        }

        if (e.target.closest('#sizeChange')) {
            e.preventDefault();
            pref.sizeIdx = (pref.sizeIdx + 1) % MEMORIA_SIZE_MODES.length;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderArchive();
            return;
        }

        if (e.target.closest('#archiveBtn:not(.off)')) {
            e.preventDefault();
            openDestinationPickerPopup();
            return;
        }

        const card = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
        if (card) {
            e.preventDefault();
            if (longPressFired) {
                longPressFired = false;
                return;
            }
            const uid = card.dataset.userPieceId;
            const storageNum = getStorageNum(currentMode);
            const item = getEnrichedMemoriaList({ storage: storageNum }).find((m) => m.id === uid);
            if (!item) return;

            if (selectedIds.has(item.id)) {
                startSe(1002);
                selectedIds.delete(item.id);
                renderArchive();
                return;
            }

            startSe(1002);
            if (item.equipFlag && storageNum === 0) {
                openEquippedCautionPopup({
                    reasonLine: 'Equipped Memoria cannot be sent to the Vault.',
                    equipDeck: item.equipDeck,
                    onUnequip: () => {
                        unequipMemoriaFromAllDecks(item.id, item.pieceId);
                        renderArchive();
                    },
                });
                return;
            }

            selectedIds.add(item.id);
            renderArchive();
        }
    }, { signal });
}

export async function enterPieceArchive({ mode = 'normal', onReadyChrome, onBeforeReveal } = {}) {
    archiveActive = true;
    const token = ++requestToken;
    currentMode = normalizeArchiveMode(mode);
    selectedIds.clear();

    const stepStart = performance.now();
    const [, resolvedImgBase] = await Promise.all([
        loadMemoriaCatalogData().catch(() => null),
        getImageNativeBase().catch(() => ''),
        preloadBg(MEMORIA_BG).catch(() => {}),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !archiveActive) return;
    imgBase = resolvedImgBase || '';

    const elapsed = performance.now() - stepStart;
    if (elapsed < 120) await new Promise((r) => setTimeout(r, 120 - elapsed));
    if (token !== requestToken || !archiveActive) return;

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    pref = loadMemoriaSortPref(SORT_BUCKET);
    renderArchive();
    bindEvents();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(MEMORIA_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !archiveActive) return;

    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leavePieceArchive() {
    archiveActive = false;
    requestToken++;
    clearTimeout(longPressTimer);
    longPressTimer = null;
    if (archiveAbort) {
        archiveAbort.abort();
        archiveAbort = null;
    }
    selectedIds.clear();
}
