// magica/js/formation/memoria-equip.js — Controllers for #/MemoriaEquip and #/MemoriaSetEquip.

import { magicaUrl } from '../paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openMemoriaDetailById } from '../memoria-collection.js';
import {
    loadFormationData,
    loadFormationState,
    loadMemoriaSets,
    saveMemoriaSets,
    getPendingFormationSession,
    setPendingFormationSession,
    cloneDeck,
    getSlotMaxMemoria,
    isMemoriaAllowedForChara,
} from './formation-store.js';

const FORMATION_BG = { id: 'home:web_0013', dir: 'web', file: 'web_0013.ExportJson' };
const MEMORIA_BASE_MAX_LV = { RANK_1: 15, RANK_2: 20, RANK_3: 25, RANK_4: 30 };

const SORT_MODES = [
    { key: 'rank', label: 'By Rarity', cls: 'rank' },
    { key: 'level', label: 'By Level', cls: 'level' },
    { key: 'hp', label: 'By HP', cls: 'hp' },
    { key: 'atk', label: 'By ATK', cls: 'atk' },
    { key: 'def', label: 'By DEF', cls: 'def' },
    { key: 'lb', label: 'By Ascended', cls: 'lb' },
];
const FILTER_MODES = ['ALL', 'ABILITY', 'SKILL'];
const SIZE_MODES = ['', 'smaller', 'smallest'];

let imgBase = '';
let formationData = null;

// --- Shared helpers ---

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getMemoriaMaxLv(rank) {
    const base = MEMORIA_BASE_MAX_LV[rank] ?? 30;
    return Math.min(50, base + 20);
}

function getMemoriaRankNum(rank) {
    return Number(String(rank || '').replace('RANK_', '')) || 1;
}

function resolveImgBase() {
    if (imgBase) return Promise.resolve(imgBase);
    return getImageNativeBase().then((base) => {
        imgBase = base || '';
        return imgBase;
    }).catch(() => '');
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

function hideGlobalChromeForMemoria(hide) {
    const status = document.querySelector('#globalMenu #status');
    const helpBtn = document.querySelector('#globalMenu .helpBtn');
    const menuBtn = document.querySelector('#sideMenu #menu');
    if (status) status.classList.toggle('noneDisp', hide);
    if (helpBtn) helpBtn.style.display = hide ? 'none' : '';
    if (menuBtn) menuBtn.style.display = hide ? 'none' : '';
}

function ensureSessionFallback() {
    let session = getPendingFormationSession();
    if (session && session.workingDeck && session.pos != null) return session;
    // Direct URL fallback: use active quest team's leader
    const state = loadFormationState();
    const deck = cloneDeck(state.decks[String(state.activeQuestDeckType)] || state.decks['11']);
    const pos = deck.slots[String(deck.leaderPos)] ? deck.leaderPos : Number(Object.keys(deck.slots)[0] || 5);
    session = {
        deckCatType: 'quest',
        returnHash: '#/DeckFormation',
        workingDeck: deck,
        savedDeck: cloneDeck(deck),
        pos,
        slotIdx: 0,
        restoreMemoriaMode: true,
    };
    setPendingFormationSession(session);
    return session;
}

// ============================================================
// #/MemoriaEquip
// ============================================================

let eqAbort = null;
let eqSlotIdx = 0;
let eqSelectedPieceId = null;
let eqWorkingPieces = [null, null, null, null];
let eqInitialPieces = [null, null, null, null];
let eqRemovedFromOther = new Map(); // pieceId -> { pos, slotIdx }
let eqSortIdx = 0;
let eqSortAsc = false;
let eqFilterIdx = 0;
let eqSizeIdx = 0;
let eqLongPressTimer = null;
let eqLongPressFired = false;

function eqGetContext() {
    const session = ensureSessionFallback();
    const entry = session.workingDeck.slots[String(session.pos)];
    const card = entry ? formationData.cardMap.get(entry.charaId) : null;
    return { session, entry, card };
}

function eqIsDirty() {
    for (let i = 0; i < 4; i++) {
        if ((eqWorkingPieces[i] || null) !== (eqInitialPieces[i] || null)) return true;
    }
    return false;
}

function eqBuildDeckOwnerMap() {
    const { session } = eqGetContext();
    const map = new Map(); // pieceId -> { pos, charaId, slotIdx, isSelf }
    for (const [pKey, sl] of Object.entries(session.workingDeck.slots || {})) {
        if (!sl?.pieces) continue;
        const pNum = Number(pKey);
        if (pNum === Number(session.pos)) continue;
        sl.pieces.forEach((pid, sIdx) => {
            if (!pid) return;
            const numPid = Number(pid);
            if (eqRemovedFromOther.has(numPid)) return;
            map.set(numPid, { pos: pNum, charaId: sl.charaId, slotIdx: sIdx, isSelf: false });
        });
    }
    eqWorkingPieces.forEach((pid, sIdx) => {
        if (!pid) return;
        const entry = session.workingDeck.slots[String(session.pos)];
        map.set(Number(pid), { pos: Number(session.pos), charaId: entry?.charaId, slotIdx: sIdx, isSelf: true });
    });
    return map;
}

function eqGetIncompatClass(mem, card) {
    if (eqSlotIdx == null) return '';
    if (mem.attributeId && mem.attributeId !== 'ALL' && card?.attributeId && mem.attributeId !== card.attributeId) {
        return 'cantEquipAtt';
    }
    if (!isMemoriaAllowedForChara(mem, card.charaId, card)) return 'cantEquipChara';

    const currentInSelected = eqWorkingPieces[eqSlotIdx];
    if (Number(currentInSelected) === Number(mem.pieceId)) return '';

    // Check duplicate on same unit (in another slot)
    for (let i = 0; i < 4; i++) {
        if (i !== eqSlotIdx && Number(eqWorkingPieces[i]) === Number(mem.pieceId)) {
            return 'cantEquipId';
        }
    }

    // Max 2 ABILITY and max 2 SKILL per unit
    let abCount = 0;
    let skCount = 0;
    for (let i = 0; i < 4; i++) {
        if (i === eqSlotIdx) continue;
        const pid = eqWorkingPieces[i];
        if (!pid) continue;
        const m = formationData.memoriaMap.get(Number(pid));
        if (!m) continue;
        if (m.pieceType === 'SKILL') skCount++;
        else abCount++;
    }
    if (mem.pieceType === 'SKILL' && skCount >= 2) return 'cantEquipSkill';
    if (mem.pieceType !== 'SKILL' && abCount >= 2) return 'cantEquipAbility';
    return '';
}

function renderMemoriaEquipDetail() {
    const wrap = document.getElementById('equipDetailWrap');
    const changeBgEl = document.getElementById('changeBg');
    if (!wrap || !formationData) return;
    const { card } = eqGetContext();
    if (!card) return;

    const maxMem = getSlotMaxMemoria(card);
    let addHp = 0;
    let addAtk = 0;
    let addDef = 0;
    for (const pid of eqWorkingPieces) {
        const mem = pid ? formationData.memoriaMap.get(Number(pid)) : null;
        if (mem) {
            addHp += mem.hp || 0;
            addAtk += mem.attack || 0;
            addDef += mem.defense || 0;
        }
    }

    let html = `<div class="nameWrap">`;
    html += `<div class="attribute"><div class="${card.attributeId} type_f"></div></div>`;
    html += `<p class="name ts_pink">${escapeHtml(card.name)}</p>`;
    html += `</div>`;

    html += `<div class="memoriaWrap">`;
    for (let i = 0; i < 4; i++) {
        const pid = eqWorkingPieces[i];
        const mem = pid ? formationData.memoriaMap.get(Number(pid)) : null;
        const selCls = eqSlotIdx === i ? ' selected' : '';
        if (mem) {
            const maxLv = getMemoriaMaxLv(mem.rank);
            const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${mem.pieceId}_s.png` : '';
            html += `<div class="memoria se_decide equip${selCls}" data-framenum="${i}">`;
            html += `<span class="lv">Lvl. ${maxLv}/${maxLv}</span>`;
            html += `<div class="overWrap"></div>`;
            html += `<img class="memoriaImg" src="${iconUrl}" alt="">`;
            html += `</div>`;
        } else if (i < maxMem) {
            html += `<div class="memoria se_decide canSet${selCls}" data-framenum="${i}"><div class="overWrap"></div></div>`;
        } else {
            html += `<div class="memoria" data-framenum="${i}"></div>`;
        }
    }
    html += `</div>`;

    html += `<div class="equipMemoriaStatus">`;
    html += `<div class="dtElm">HP</div><div class="hp ddElm">+${addHp}</div>`;
    html += `<div class="dtElm">ATK</div><div class="atk ddElm">+${addAtk}</div>`;
    html += `<div class="dtElm">DEF</div><div class="def ddElm">+${addDef}</div>`;
    html += `</div>`;

    const hasAny = eqWorkingPieces.some(Boolean);
    html += `<div id="allRemoveBtn" class="allRemoveBtn TE se_cancel mb_white${hasAny ? '' : ' off'}">Remove All</div>`;
    html += `<div id="mainBtn" class="TE se_decide${eqIsDirty() ? '' : ' off'}"></div>`;

    wrap.innerHTML = html;
    if (changeBgEl) changeBgEl.classList.toggle('show', eqIsDirty());
}

function renderMemoriaEquipList() {
    const listWrap = document.getElementById('memoriaListWrap');
    const inner = document.querySelector('#MemoriaEquip #scrollInner');
    const hasNumEl = document.getElementById('memoriaHasNum');
    const capNumEl = document.getElementById('memoriaCapNum');
    const sortBtn = document.getElementById('sortBtn');
    const filterBtn = document.getElementById('sortPopupMemoria');
    const ascEl = document.getElementById('ascMemoria');
    const descEl = document.getElementById('descMemoria');
    const sizeBtn = document.getElementById('sizeChange');
    if (!listWrap || !inner || !formationData) return;

    const { card } = eqGetContext();
    if (!card) return;

    const sortMeta = SORT_MODES[eqSortIdx] || SORT_MODES[0];
    const filterType = FILTER_MODES[eqFilterIdx] || 'ALL';
    const sizeCls = SIZE_MODES[eqSizeIdx] || '';

    listWrap.className = `commonFrame2 ${sortMeta.cls}${sizeCls ? ` ${sizeCls}` : ''}${eqSlotIdx == null ? ' cantTap' : ''}`;
    if (sizeBtn) sizeBtn.className = `TE se_tabs${sizeCls ? ` ${sizeCls}` : ''}`;
    if (sortBtn) sortBtn.innerHTML = `<span class="b_screen"></span>${sortMeta.label}`;
    if (filterBtn) {
        filterBtn.classList.toggle('filterOn', filterType !== 'ALL');
        filterBtn.classList.toggle('filterOff', filterType === 'ALL');
        const label = filterType === 'ALL' ? 'Filter' : filterType === 'ABILITY' ? 'Ability' : 'Skill';
        filterBtn.innerHTML = `<span class="b_screen"></span>${label}<span id="filterTypes"></span>`;
    }
    if (ascEl) ascEl.classList.toggle('none', !eqSortAsc);
    if (descEl) descEl.classList.toggle('none', eqSortAsc);

    const ownerMap = eqBuildDeckOwnerMap();
    const totalCount = formationData.memoriaList.length;
    if (capNumEl) capNumEl.textContent = String(totalCount);

    let items = formationData.memoriaList.filter((m) => {
        if (filterType !== 'ALL' && m.pieceType !== filterType) return false;
        return true;
    });
    if (hasNumEl) hasNumEl.textContent = String(items.length);

    const dir = eqSortAsc ? 1 : -1;
    items.sort((a, b) => {
        const aOwner = ownerMap.get(Number(a.pieceId));
        const bOwner = ownerMap.get(Number(b.pieceId));
        const aPri = aOwner ? (aOwner.isSelf ? 2 : 1) : 0;
        const bPri = bOwner ? (bOwner.isSelf ? 2 : 1) : 0;
        if (aPri !== bPri) return bPri - aPri;

        let diff = 0;
        switch (sortMeta.key) {
            case 'rank':
                diff = getMemoriaRankNum(a.rank) - getMemoriaRankNum(b.rank);
                if (diff === 0) diff = ((a.hp || 0) + (a.attack || 0) + (a.defense || 0)) - ((b.hp || 0) + (b.attack || 0) + (b.defense || 0));
                break;
            case 'level':
                diff = getMemoriaMaxLv(a.rank) - getMemoriaMaxLv(b.rank);
                break;
            case 'hp': diff = (a.hp || 0) - (b.hp || 0); break;
            case 'atk': diff = (a.attack || 0) - (b.attack || 0); break;
            case 'def': diff = (a.defense || 0) - (b.defense || 0); break;
            case 'lb': diff = 0; break;
        }
        if (diff !== 0) return diff * dir;
        return Number(a.pieceId) - Number(b.pieceId);
    });

    const currentInSelected = eqSlotIdx != null ? eqWorkingPieces[eqSlotIdx] : null;
    let html = '';
    for (const m of items) {
        const pid = Number(m.pieceId);
        const owner = ownerMap.get(pid);
        const incompat = eqGetIncompatClass(m, card);
        const isSel = Number(eqSelectedPieceId) === pid;
        const isCurrentSlot = Number(currentInSelected) === pid;
        const maxLv = getMemoriaMaxLv(m.rank);
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${pid}_s.png` : '';

        let cls = 'userMemoriaIcon se_decide';
        if (owner) {
            cls += ' equiped';
            if (owner.isSelf) cls += ' ownEquip';
            if (isCurrentSlot) cls += ' remove';
        }
        if (incompat) cls += ` ${incompat}`;
        if (isSel) cls += ' selected';

        let prmText = '';
        if (sortMeta.key === 'hp') prmText = `HP ${m.hp || 0}`;
        else if (sortMeta.key === 'atk') prmText = `ATK ${m.attack || 0}`;
        else if (sortMeta.key === 'def') prmText = `DEF ${m.defense || 0}`;

        html += `<div class="${cls}" data-pieceid="${pid}">`;
        html += `<div class="cardInner">`;
        html += `<div class="overWrap"></div>`;
        html += `<span class="dispPrm">${prmText}</span>`;
        html += `<span class="lv"><span class="lvNum">Lvl. ${maxLv}</span>/${maxLv}</span>`;
        html += `<span class="limitBreak lbCount4"><span class="lb1"></span><span class="lb2"></span><span class="lb3"></span><span class="lb4"></span></span>`;
        html += `<span class="equip"></span>`;
        html += `<img src="${iconUrl}" loading="lazy" alt="">`;
        html += `</div></div>`;
    }
    inner.innerHTML = html;
}

function renderMemoriaEquipInfo() {
    const infoEl = document.getElementById('equipInfo');
    if (!infoEl || !formationData) return;

    const { card } = eqGetContext();
    const mem = eqSelectedPieceId ? formationData.memoriaMap.get(Number(eqSelectedPieceId)) : null;
    const ownerMap = eqBuildDeckOwnerMap();
    const owner = mem ? ownerMap.get(Number(mem.pieceId)) : null;
    const ownerCard = owner?.charaId ? formationData.cardMap.get(Number(owner.charaId)) : null;
    const currentInSlotPid = eqSlotIdx != null ? eqWorkingPieces[eqSlotIdx] : null;
    const currentInSlot = currentInSlotPid ? formationData.memoriaMap.get(Number(currentInSlotPid)) : null;

    const isRemove = Boolean(mem && eqSlotIdx != null && Number(currentInSlotPid) === Number(mem.pieceId));
    const incompat = mem && card ? eqGetIncompatClass(mem, card) : '';
    const canAction = Boolean(mem && eqSlotIdx != null && (!incompat || isRemove));

    let html = `<div class="name">${mem ? escapeHtml(mem.pieceName) : ''}</div>`;

    if (ownerCard) {
        const faceUrl = magicaUrl(`resource/image_native/card/image/card_${ownerCard.displayCardId}_f.png`);
        html += `<div class="charaIcon"><div class="maskWrap"><img src="${faceUrl}" alt=""></div></div>`;
        html += `<div class="equipIcon"></div>`;
    }

    html += `<div class="memoriaImg">`;
    if (mem) {
        const maxLv = getMemoriaMaxLv(mem.rank);
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${mem.pieceId}_s.png` : '';
        html += `<span class="lv">Lvl. ${maxLv}/${maxLv}</span>`;
        html += `<img src="${iconUrl}" alt="">`;
    }
    html += `</div>`;

    html += `<div class="equipMemoriaStatus">`;
    html += `<div class="dtElm">HP</div><div class="hp ddElm">${mem ? (mem.hp ?? 0) : ''}</div>`;
    html += `<div class="dtElm">ATK</div><div class="atk ddElm">${mem ? (mem.attack ?? 0) : ''}</div>`;
    html += `<div class="dtElm">DEF</div><div class="def ddElm">${mem ? (mem.defense ?? 0) : ''}</div>`;
    html += `</div>`;

    // Stat delta vs currently equipped Memoria in selected slot
    html += `<div class="memoriaAdditional">`;
    if (mem && eqSlotIdx != null && !isRemove) {
        const dHp = (mem.hp || 0) - (currentInSlot?.hp || 0);
        const dAtk = (mem.attack || 0) - (currentInSlot?.attack || 0);
        const dDef = (mem.defense || 0) - (currentInSlot?.defense || 0);
        const fmt = (d) => (d === 0 ? '<div></div>' : `<div class="${d > 0 ? 'plusColor' : 'minusColor'}">(${d > 0 ? '+' : ''}${d})</div>`);
        html += fmt(dHp) + fmt(dAtk) + fmt(dDef);
    }
    html += `</div>`;

    html += `<div class="lb">`;
    for (let i = 0; i < 4; i++) html += `<span class="${mem ? 'on' : ''}"></span>`;
    html += `</div>`;

    if (mem && mem.pieceType === 'SKILL' && mem.skill?.intervalTurn != null) {
        html += `<div class="intervalTurn c_gold">Turn(s) Until Available&nbsp;${mem.skill.intervalTurn}</div>`;
    }

    html += `<div class="skillTitle c_purple">`;
    if (mem?.skill) {
        html += `<p class="c_purple">${escapeHtml(mem.skill.name || '-')}</p>`;
        if (mem.skill.groupId && imgBase) {
            html += `<img src="${imgBase}/art/icon_skill_${mem.skill.groupId}.png" alt="">`;
        }
    } else {
        html += `<p class="c_purple">-</p>`;
    }
    html += `</div>`;

    html += `<div class="skillDescription">${mem?.skill ? escapeHtml(mem.skill.shortDescription || '-') : '-'}</div>`;

    if (isRemove) {
        html += `<p id="memoriaEquipBtn" class="btn se_decide b_white${canAction ? '' : ' off'}">Remove</p>`;
    } else {
        html += `<p id="memoriaEquipBtn" class="btn se_decide b_pink${canAction ? '' : ' off'}">Set</p>`;
    }

    infoEl.innerHTML = html;
}

function renderMemoriaEquipAll() {
    renderMemoriaEquipDetail();
    renderMemoriaEquipList();
    renderMemoriaEquipInfo();
}

export function getMemoriaEquipBackHash() {
    const session = getPendingFormationSession();
    if (session) session.restoreMemoriaMode = true;
    return session?.returnHash || '#/DeckFormation';
}

export async function enterMemoriaEquip({ onReadyChrome, onBeforeReveal } = {}) {
    await Promise.all([
        loadFormationData().then((d) => { formationData = d; }),
        resolveImgBase(),
        preloadBg(FORMATION_BG).catch(() => {}),
    ]);

    const { session, entry, card } = eqGetContext();
    if (!entry || !card) {
        window.location.hash = '#/DeckFormation';
        return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    const maxMem = getSlotMaxMemoria(card);
    eqInitialPieces = [0, 1, 2, 3].map((i) => (entry.pieces?.[i] ? Number(entry.pieces[i]) : null));
    eqWorkingPieces = [...eqInitialPieces];
    eqRemovedFromOther = new Map();
    eqSlotIdx = (session.slotIdx != null && session.slotIdx < maxMem) ? Number(session.slotIdx) : 0;
    eqSelectedPieceId = eqWorkingPieces[eqSlotIdx] || null;

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();
    hideGlobalChromeForMemoria(true);

    await changeBg(FORMATION_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});

    renderMemoriaEquipAll();

    if (eqAbort) eqAbort.abort();
    eqAbort = new AbortController();
    const { signal } = eqAbort;

    const scrollOuter = document.querySelector('#MemoriaEquip #scrollOuter');
    attachVerticalDragScroll(scrollOuter, signal);

    const root = document.getElementById('MemoriaEquip');
    if (!root) return;
    if (typeof onBeforeReveal === 'function') onBeforeReveal();

    const cancelLp = () => {
        if (eqLongPressTimer) {
            clearTimeout(eqLongPressTimer);
            eqLongPressTimer = null;
        }
    };

    root.addEventListener('pointerdown', (e) => {
        eqLongPressFired = false;
        cancelLp();
        const iconEl = e.target.closest('.userMemoriaIcon[data-pieceid]');
        if (iconEl) {
            const pid = Number(iconEl.dataset.pieceid);
            eqLongPressTimer = setTimeout(() => {
                eqLongPressFired = true;
                openMemoriaDetailById(pid);
            }, 450);
        }
    }, { signal });
    window.addEventListener('pointerup', cancelLp, { signal });
    window.addEventListener('pointercancel', cancelLp, { signal });
    window.addEventListener('pointermove', (e) => {
        if (eqLongPressTimer && (Math.abs(e.movementX) > 6 || Math.abs(e.movementY) > 6)) cancelLp();
    }, { signal });

    root.addEventListener('click', (e) => {
        if (eqLongPressFired) {
            eqLongPressFired = false;
            return;
        }

        // Top 4 slots
        const slotEl = e.target.closest('#equipDetailWrap .memoria[data-framenum]');
        if (slotEl && (slotEl.classList.contains('canSet') || slotEl.classList.contains('equip'))) {
            const idx = Number(slotEl.dataset.framenum);
            eqSlotIdx = idx;
            eqSelectedPieceId = eqWorkingPieces[idx] || eqSelectedPieceId;
            renderMemoriaEquipAll();
            return;
        }

        // Remove All
        if (e.target.closest('#allRemoveBtn')) {
            eqWorkingPieces = [null, null, null, null];
            renderMemoriaEquipAll();
            return;
        }

        // OK -> commit back to pending workingDeck and return to DeckFormation
        if (e.target.closest('#equipDetailWrap #mainBtn')) {
            if (!eqIsDirty()) return;
            const cur = eqGetContext();
            // Clear any Memoria moved from other slots on this team
            for (const [pid, loc] of eqRemovedFromOther.entries()) {
                const otherSlot = cur.session.workingDeck.slots[String(loc.pos)];
                if (otherSlot?.pieces && Number(otherSlot.pieces[loc.slotIdx]) === pid) {
                    otherSlot.pieces[loc.slotIdx] = null;
                }
            }
            cur.entry.pieces = [...eqWorkingPieces];
            cur.session.restoreMemoriaMode = true;
            window.location.hash = cur.session.returnHash || '#/DeckFormation';
            return;
        }

        // Size toggle
        if (e.target.closest('#sizeChange')) {
            eqSizeIdx = (eqSizeIdx + 1) % SIZE_MODES.length;
            renderMemoriaEquipList();
            return;
        }

        // Filter toggle
        if (e.target.closest('#sortPopupMemoria')) {
            eqFilterIdx = (eqFilterIdx + 1) % FILTER_MODES.length;
            renderMemoriaEquipList();
            return;
        }

        // Sort toggle
        if (e.target.closest('#sortBtn')) {
            eqSortIdx = (eqSortIdx + 1) % SORT_MODES.length;
            renderMemoriaEquipList();
            return;
        }

        // Asc / Desc toggle
        if (e.target.closest('#ascPanelMemoria li')) {
            eqSortAsc = !eqSortAsc;
            renderMemoriaEquipList();
            return;
        }

        // Grid item select (ignore unequipable / cantTap items, matching MemoriaEquipPartsView.touchHandler)
        const iconEl = e.target.closest('.userMemoriaIcon[data-pieceid]');
        if (iconEl) {
            if (isDragScrollActive()) return;
            if (
                iconEl.classList.contains('cantEquipAbility') ||
                iconEl.classList.contains('cantEquipSkill') ||
                iconEl.classList.contains('cantEquipId') ||
                iconEl.classList.contains('cantEquipAtt') ||
                iconEl.classList.contains('cantEquipChara') ||
                iconEl.classList.contains('cantEquip') ||
                document.querySelector('#memoriaListWrap.cantTap')
            ) {
                return;
            }
            eqSelectedPieceId = Number(iconEl.dataset.pieceid);
            renderMemoriaEquipList();
            renderMemoriaEquipInfo();
            return;
        }

        // Set / Remove button in right panel
        const equipBtn = e.target.closest('#memoriaEquipBtn');
        if (equipBtn && !equipBtn.classList.contains('off') && eqSlotIdx != null && eqSelectedPieceId) {
            const cur = eqGetContext();
            const pid = Number(eqSelectedPieceId);
            if (Number(eqWorkingPieces[eqSlotIdx]) === pid) {
                eqWorkingPieces[eqSlotIdx] = null;
            } else {
                // If equipped on another girl in this deck, mark it moved
                const ownerMap = eqBuildDeckOwnerMap();
                const owner = ownerMap.get(pid);
                if (owner && !owner.isSelf) {
                    eqRemovedFromOther.set(pid, { pos: owner.pos, slotIdx: owner.slotIdx });
                }
                eqWorkingPieces[eqSlotIdx] = pid;
                // Advance to next empty unlocked slot if available
                const nextEmpty = eqWorkingPieces.findIndex((p, idx) => idx < getSlotMaxMemoria(cur.card) && !p);
                if (nextEmpty !== -1) eqSlotIdx = nextEmpty;
            }
            renderMemoriaEquipAll();
        }
    }, { signal });
}

export function leaveMemoriaEquip() {
    if (eqAbort) {
        eqAbort.abort();
        eqAbort = null;
    }
    if (eqLongPressTimer) {
        clearTimeout(eqLongPressTimer);
        eqLongPressTimer = null;
    }
    hideGlobalChromeForMemoria(false);
    const view = document.getElementById('MemoriaEquip');
    if (view) view.style.display = 'none';
}

// ============================================================
// #/MemoriaSetEquip
// ============================================================

let setAbort = null;
let setSaveMode = false;
let setList = [];

function renderMemoriaSetDetail() {
    const wrap = document.querySelector('#MemoriaSetEquip #equipDetailWrap');
    const root = document.getElementById('MemoriaSetEquip');
    if (!wrap || !root || !formationData) return;

    const { entry, card } = eqGetContext();
    if (!entry || !card) return;

    root.classList.toggle('typeSet', setSaveMode);
    const pieces = entry.pieces || [null, null, null, null];
    const maxMem = getSlotMaxMemoria(card);

    let addHp = 0;
    let addAtk = 0;
    let addDef = 0;
    for (const pid of pieces) {
        const mem = pid ? formationData.memoriaMap.get(Number(pid)) : null;
        if (mem) {
            addHp += mem.hp || 0;
            addAtk += mem.attack || 0;
            addDef += mem.defense || 0;
        }
    }

    let html = `<div class="nameWrap">`;
    html += `<div class="attribute"><div class="${card.attributeId} type_f"></div></div>`;
    html += `<p class="name ts_pink">${escapeHtml(card.name)}</p>`;
    html += `</div>`;
    html += `<div class="setCaution">Save Equipped Memoria as Set</div>`;

    html += `<div class="memoriaWrap">`;
    for (let i = 0; i < 4; i++) {
        const pid = pieces[i];
        const mem = pid ? formationData.memoriaMap.get(Number(pid)) : null;
        if (mem) {
            const maxLv = getMemoriaMaxLv(mem.rank);
            const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${mem.pieceId}_s.png` : '';
            html += `<div class="memoria equip" data-framenum="${i}">`;
            html += `<span class="lv">Lvl. ${maxLv}/${maxLv}</span>`;
            html += `<img class="memoriaImg" src="${iconUrl}" alt="">`;
            html += `</div>`;
        } else if (i < maxMem) {
            html += `<div class="memoria canSet" data-framenum="${i}"></div>`;
        } else {
            html += `<div class="memoria" data-framenum="${i}"></div>`;
        }
    }
    html += `</div>`;

    html += `<div class="equipMemoriaStatus">`;
    html += `<div class="dtElm">HP</div><div class="hp ddElm">+${addHp}</div>`;
    html += `<div class="dtElm">ATK</div><div class="atk ddElm">+${addAtk}</div>`;
    html += `<div class="dtElm">DEF</div><div class="def ddElm">+${addDef}</div>`;
    html += `</div>`;

    html += `<div id="mainBtn" class="se_decide TE"></div>`;
    wrap.innerHTML = html;
}

function renderMemoriaSetList() {
    const inner = document.querySelector('#MemoriaSetEquip #scrollInner');
    if (!inner || !formationData) return;

    const { card } = eqGetContext();
    if (!card) return;

    let html = '';
    for (let idx = 0; idx < setList.length; idx++) {
        const s = setList[idx];
        const numDisp = String(s.setNum).padStart(2, '0');
        let hp = 0;
        let atk = 0;
        let def = 0;
        let count = 0;

        html += `<div class="setWrap commonFrame4" data-setidx="${idx}">`;
        html += `<div class="nameWrap">`;
        html += `<div class="setNum ts_gold">#${numDisp}</div>`;
        html += `<div class="name ts_gold">${escapeHtml(s.name)}</div>`;
        html += `<div class="nameChangeBtn TE se_decide" data-rename-idx="${idx}"></div>`;
        html += `</div>`;

        html += `<div class="memoriaWrap">`;
        for (let i = 0; i < 4; i++) {
            const pid = s.pieces[i];
            const mem = pid ? formationData.memoriaMap.get(Number(pid)) : null;
            if (mem) {
                count++;
                hp += mem.hp || 0;
                atk += mem.attack || 0;
                def += mem.defense || 0;
                const maxLv = getMemoriaMaxLv(mem.rank);
                const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${mem.pieceId}_s.png` : '';
                const badChara = !isMemoriaAllowedForChara(mem, card.charaId, card) ? ' cantEquipChara' : '';
                html += `<div class="memoria equip${badChara}" data-framenum="${i}">`;
                html += `<span class="lv">Lvl. ${maxLv}/${maxLv}</span>`;
                html += `<img class="memoriaImg" src="${iconUrl}" alt="">`;
                html += `</div>`;
            } else {
                html += `<div class="memoria" data-framenum="${i}"></div>`;
            }
        }
        html += `</div>`;

        html += `<div class="equipMemoriaStatus">`;
        html += `<div class="dtElm">HP</div><div class="hp ddElm">${count ? `+${hp}` : ''}</div>`;
        html += `<div class="dtElm">ATK</div><div class="atk ddElm">${count ? `+${atk}` : ''}</div>`;
        html += `<div class="dtElm">DEF</div><div class="def ddElm">${count ? `+${def}` : ''}</div>`;
        html += `</div>`;

        if (count > 0) {
            html += `<div class="memoriaSetEquipBtn btn TE se_decide b_pink" data-equip-idx="${idx}">Equip</div>`;
        }
        html += `<div class="memoriaSetBtn btn TE se_decide b_purple" data-save-idx="${idx}">Save Set</div>`;
        html += `</div>`;
    }
    inner.innerHTML = html;
}

function openSetRenamePopup(idx) {
    const target = setList[idx];
    if (!target) return;

    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        const c = document.createElement('div');
        c.id = 'popupCurtain';
        area.appendChild(c);
        document.body.appendChild(area);
    }
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.add('show');

    const el = document.createElement('div');
    el.className = 'popupContent open typeA setNameChangePop';
    el.innerHTML = `
        <div class="popupInner">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p id="popupInfoDetailTitle" class="popupTitle">Memoria Set Name</p>
            <div class="popupTextArea">
                <p class="text">Enter a Memoria Set Name</p>
                <div class="inputWrap">
                    <input id="commentInput" class="commonInput" type="text" value="${escapeHtml(target.name)}" maxlength="15">
                    <div id="defaultNameBtn" class="sb_gold_02 TE se_tabs">Default Name</div>
                    <p class="commentNotis c_red">Emojis cannot be used.</p>
                    <div class="textCount c_gold"><span id="textCount" class="c_gold">${target.name.length}</span>/15</div>
                    <div class="btn b_pink se_decide TE" id="commentDecide"><span class="b_screen"></span>OK</div>
                </div>
            </div>
        </div>
    `;
    area.appendChild(el);
    const scale = window.cameraContainer?.scale?.x || 1;
    const inner = el.querySelector('.popupInner');
    if (inner) {
        inner.style.transformOrigin = 'center center';
        inner.style.transform = `scale(${scale})`;
    }

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };
    const input = el.querySelector('#commentInput');
    const countEl = el.querySelector('#textCount');
    const syncCount = () => {
        if (countEl && input) countEl.textContent = String(input.value.length);
    };
    input?.addEventListener('input', syncCount);
    el.querySelector('#defaultNameBtn')?.addEventListener('click', () => {
        if (input) {
            input.value = `Memoria Set ${target.setNum}`;
            syncCount();
        }
    });
    el.querySelector('.popupCloseBtn')?.addEventListener('click', close);
    el.querySelector('#commentDecide')?.addEventListener('click', () => {
        const val = (input?.value || '').trim().slice(0, 15);
        target.name = val || `Memoria Set ${target.setNum}`;
        saveMemoriaSets(setList);
        renderMemoriaSetList();
        close();
    });
    input?.focus();
}

export function getMemoriaSetEquipBackHash() {
    const session = getPendingFormationSession();
    if (session) session.restoreMemoriaMode = true;
    return session?.returnHash || '#/DeckFormation';
}

export async function enterMemoriaSetEquip({ onReadyChrome, onBeforeReveal } = {}) {
    await Promise.all([
        loadFormationData().then((d) => { formationData = d; }),
        resolveImgBase(),
        preloadBg(FORMATION_BG).catch(() => {}),
    ]);

    const { entry, card } = eqGetContext();
    if (!entry || !card) {
        window.location.hash = '#/DeckFormation';
        return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    setSaveMode = false;
    setList = loadMemoriaSets();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();
    hideGlobalChromeForMemoria(true);

    await changeBg(FORMATION_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});

    renderMemoriaSetDetail();
    renderMemoriaSetList();

    if (setAbort) setAbort.abort();
    setAbort = new AbortController();
    const { signal } = setAbort;

    const scrollOuter = document.querySelector('#MemoriaSetEquip #scrollOuter');
    attachVerticalDragScroll(scrollOuter, signal);

    const root = document.getElementById('MemoriaSetEquip');
    if (!root) return;
    if (typeof onBeforeReveal === 'function') onBeforeReveal();

    root.addEventListener('click', (e) => {
        if (e.target.closest('#equipDetailWrap #mainBtn')) {
            setSaveMode = !setSaveMode;
            renderMemoriaSetDetail();
            return;
        }

        const renameBtn = e.target.closest('.nameChangeBtn[data-rename-idx]');
        if (renameBtn) {
            if (isDragScrollActive()) return;
            openSetRenamePopup(Number(renameBtn.dataset.renameIdx));
            return;
        }

        const saveBtn = e.target.closest('.memoriaSetBtn[data-save-idx]');
        if (saveBtn) {
            if (isDragScrollActive()) return;
            const idx = Number(saveBtn.dataset.saveIdx);
            const cur = eqGetContext();
            if (setList[idx] && cur.entry) {
                setList[idx].pieces = [0, 1, 2, 3].map((i) => cur.entry.pieces?.[i] || null);
                saveMemoriaSets(setList);
                setSaveMode = false;
                renderMemoriaSetDetail();
                renderMemoriaSetList();
            }
            return;
        }

        const equipBtn = e.target.closest('.memoriaSetEquipBtn[data-equip-idx]');
        if (equipBtn) {
            if (isDragScrollActive()) return;
            const idx = Number(equipBtn.dataset.equipIdx);
            const targetSet = setList[idx];
            const cur = eqGetContext();
            if (!targetSet || !cur.entry || !cur.card) return;

            const maxMem = getSlotMaxMemoria(cur.card);
            const nextPieces = [null, null, null, null];
            for (let i = 0; i < maxMem; i++) {
                const pid = targetSet.pieces[i];
                if (!pid) continue;
                const mem = formationData.memoriaMap.get(Number(pid));
                if (!mem || !isMemoriaAllowedForChara(mem, cur.card.charaId, cur.card)) continue;
                for (const [pKey, other] of Object.entries(cur.session.workingDeck.slots)) {
                    if (Number(pKey) === Number(cur.session.pos) || !other?.pieces) continue;
                    other.pieces = other.pieces.map((op) => (Number(op) === Number(pid) ? null : op));
                }
                nextPieces[i] = Number(pid);
            }
            cur.entry.pieces = nextPieces;
            cur.session.restoreMemoriaMode = true;
            window.location.hash = cur.session.returnHash || '#/DeckFormation';
        }
    }, { signal });
}

export function leaveMemoriaSetEquip() {
    if (setAbort) {
        setAbort.abort();
        setAbort = null;
    }
    hideGlobalChromeForMemoria(false);
    const view = document.getElementById('MemoriaSetEquip');
    if (view) view.style.display = 'none';
}
