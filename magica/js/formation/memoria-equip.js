// magica/js/formation/memoria-equip.js — Controllers for #/MemoriaEquip and #/MemoriaSetEquip (owned instances, JP Filter/Sort, Set confirmations).

import { magicaUrl } from '../paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openMemoriaDetail } from '../memoria-collection.js';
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
import {
    STOCK_CAPACITY,
    loadMemoriaCatalogData,
    getEnrichedMemoriaList,
    resolveMemoriaRef,
    getPieceSkill,
    setMemoriaProtect,
} from '../memoria/memoria-store.js';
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
    openMemoriaConfirmPopup,
} from '../memoria/memoria-filter.js';

const FORMATION_BG = { id: 'home:web_0013', dir: 'web', file: 'web_0013.ExportJson' };
const EQUIP_SORT_BUCKET = 'UserMemoriaList_equip';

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
    if (session && session.pieceSetMode) return session;
    if (session && session.workingDeck && session.pos != null) return session;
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

function refKey(ref) {
    return ref == null ? '' : String(ref);
}

function refsEqual(a, b) {
    if (a == null && b == null) return true;
    if (a == null || b == null) return false;
    return String(a) === String(b);
}

function openInstDetail(inst, onRefresh) {
    if (!inst?.piece) return;
    openMemoriaDetail(inst.piece, imgBase, {
        userPiece: inst.isOwned ? inst : null,
        showActionButtons: Boolean(inst.isOwned),
        onToggleProtect: inst.isOwned ? (nextProtect) => {
            setMemoriaProtect(inst.id, nextProtect);
            onRefresh?.();
        } : null,
    });
}

// ============================================================
// #/MemoriaEquip
// ============================================================

let eqAbort = null;
let eqSlotIdx = 0;
let eqSelectedRef = null;
let eqWorkingPieces = [null, null, null, null];
let eqInitialPieces = [null, null, null, null];
let eqRemovedFromOther = new Map(); // refKey -> { pos, slotIdx }
let eqPref = null;
let eqLongPressTimer = null;
let eqLongPressFired = false;

function eqGetContext() {
    const session = ensureSessionFallback();
    if (session.pieceSetMode) {
        return {
            session,
            entry: { pieces: session.pieces || [null, null, null, null] },
            card: {
                charaId: null,
                attributeId: 'ALL',
                name: session.setName || `Memoria Set ${session.setNum || 1}`,
                setNum: session.setNum || 1,
                isPieceSet: true,
            },
        };
    }
    const entry = session.workingDeck.slots[String(session.pos)];
    const card = entry ? formationData.cardMap.get(entry.charaId) : null;
    return { session, entry, card };
}

function eqGetMaxMem(card) {
    return card?.isPieceSet ? 4 : getSlotMaxMemoria(card);
}

function eqIsDirty() {
    for (let i = 0; i < 4; i++) {
        if (!refsEqual(eqWorkingPieces[i], eqInitialPieces[i])) return true;
    }
    return false;
}

function eqResolveInst(ref) {
    return ref ? resolveMemoriaRef(ref, formationData?.memoriaMap) : null;
}

function eqBuildDeckOwnerMap() {
    const { session } = eqGetContext();
    const map = new Map(); // refKey -> { pos, charaId, slotIdx, isSelf }
    if (!session.pieceSetMode) {
        for (const [pKey, sl] of Object.entries(session.workingDeck.slots || {})) {
            if (!sl?.pieces) continue;
            const pNum = Number(pKey);
            if (pNum === Number(session.pos)) continue;
            sl.pieces.forEach((ref, sIdx) => {
                if (!ref) return;
                const inst = eqResolveInst(ref);
                const key = inst ? inst.id : refKey(ref);
                if (eqRemovedFromOther.has(key)) return;
                map.set(key, { pos: pNum, charaId: sl.charaId, slotIdx: sIdx, isSelf: false });
            });
        }
    }
    eqWorkingPieces.forEach((ref, sIdx) => {
        if (!ref) return;
        const inst = eqResolveInst(ref);
        const key = inst ? inst.id : refKey(ref);
        const entry = session.pieceSetMode ? null : session.workingDeck.slots[String(session.pos)];
        map.set(key, { pos: Number(session.pos || 0), charaId: entry?.charaId || null, slotIdx: sIdx, isSelf: true });
    });
    return map;
}

function eqBuildOtherSetMembership() {
    const { session } = eqGetContext();
    const setIds = new Set();
    if (!session.pieceSetMode) return setIds;
    const allSets = loadMemoriaSets();
    for (let i = 0; i < allSets.length; i++) {
        if (i === session.setIndex) continue;
        for (const ref of allSets[i]?.pieces || []) {
            if (!ref) continue;
            const inst = eqResolveInst(ref);
            setIds.add(inst ? inst.id : refKey(ref));
        }
    }
    return setIds;
}

function eqGetIncompatClass(inst, card) {
    if (eqSlotIdx == null || !inst?.piece) return '';
    const mem = inst.piece;
    if (!card?.isPieceSet) {
        if (mem.attributeId && mem.attributeId !== 'ALL' && card?.attributeId && mem.attributeId !== card.attributeId) {
            return 'cantEquipAtt';
        }
        if (!isMemoriaAllowedForChara(mem, card.charaId, card)) return 'cantEquipChara';
    }

    const currentInSelected = eqResolveInst(eqWorkingPieces[eqSlotIdx]);
    if (currentInSelected && currentInSelected.id === inst.id) return '';

    // Check same catalog pieceId already equipped in another slot on the same character/set
    for (let i = 0; i < 4; i++) {
        if (i === eqSlotIdx) continue;
        const other = eqResolveInst(eqWorkingPieces[i]);
        if (other && Number(other.pieceId) === Number(inst.pieceId)) {
            return 'cantEquipId';
        }
    }

    // Max 2 ABILITY and max 2 SKILL per unit/set
    let abCount = 0;
    let skCount = 0;
    for (let i = 0; i < 4; i++) {
        if (i === eqSlotIdx) continue;
        const other = eqResolveInst(eqWorkingPieces[i]);
        if (!other?.piece) continue;
        if (other.piece.pieceType === 'SKILL') skCount++;
        else abCount++;
    }
    if (mem.pieceType === 'SKILL' && skCount >= 2) return 'cantEquipSkill';
    if (mem.pieceType !== 'SKILL' && abCount >= 2) return 'cantEquipAbility';
    return '';
}

function renderMemoriaEquipDetail() {
    const root = document.getElementById('MemoriaEquip');
    const wrap = document.getElementById('equipDetailWrap');
    const changeBgEl = document.getElementById('changeBg');
    if (!wrap || !formationData) return;
    const { card } = eqGetContext();
    if (!card) return;

    if (root) root.classList.toggle('typeSet', Boolean(card.isPieceSet));

    const maxMem = eqGetMaxMem(card);
    let addHp = 0;
    let addAtk = 0;
    let addDef = 0;
    for (const ref of eqWorkingPieces) {
        const inst = eqResolveInst(ref);
        if (inst) {
            addHp += inst.hp || 0;
            addAtk += inst.attack || 0;
            addDef += inst.defense || 0;
        }
    }

    let html = `<div class="nameWrap${card.isPieceSet ? ' typeSet' : ''}">`;
    if (card.isPieceSet) {
        const numDisp = String(card.setNum || 1).padStart(2, '0');
        html += `<div class="setNum ts_pink">#${numDisp}</div>`;
    } else {
        html += `<div class="attribute"><div class="${card.attributeId} type_f"></div></div>`;
    }
    html += `<p class="name ts_pink">${escapeHtml(card.name)}</p>`;
    html += `</div>`;

    html += `<div class="memoriaWrap">`;
    for (let i = 0; i < 4; i++) {
        const ref = eqWorkingPieces[i];
        const inst = eqResolveInst(ref);
        const selCls = eqSlotIdx === i ? ' selected' : '';
        if (inst?.piece) {
            const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
            html += `<div class="memoria se_decide equip${selCls}" data-framenum="${i}" data-piece-ref="${escapeHtml(inst.id)}">`;
            html += `<span class="lv">Lvl. ${inst.level}/${inst.maxLevel}</span>`;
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
    if (!listWrap || !inner || !formationData || !eqPref) return;

    const { session, card } = eqGetContext();
    if (!card) return;

    const sizeCls = MEMORIA_SIZE_MODES[eqPref.sizeIdx] || '';
    const filterActive = isMemoriaFilterActive(eqPref);

    listWrap.className = `commonFrame2 ${eqPref.sortKey}${sizeCls ? ` ${sizeCls}` : ''}${eqSlotIdx == null ? ' cantTap' : ''}`;
    if (sizeBtn) sizeBtn.className = `TE se_tabs${sizeCls ? ` ${sizeCls}` : ''}`;
    if (sortBtn) sortBtn.innerHTML = `<span class="b_screen"></span>${getSortLabel(eqPref.sortKey)}`;
    if (filterBtn) {
        filterBtn.classList.toggle('filterOn', filterActive);
        filterBtn.classList.toggle('filterOff', !filterActive);
        filterBtn.innerHTML = `<span class="b_screen"></span>Filter<span id="filterTypes"></span>`;
    }
    if (ascEl) ascEl.classList.toggle('none', !eqPref.asc);
    if (descEl) descEl.classList.toggle('none', eqPref.asc);

    const ownerMap = eqBuildDeckOwnerMap();
    const otherSetIds = eqBuildOtherSetMembership();
    const stockItems = getEnrichedMemoriaList({ storage: 0 });
    if (capNumEl) capNumEl.textContent = String(STOCK_CAPACITY);

    const filtered = stockItems.filter((item) => {
        if (ownerMap.has(item.id)) return true;
        return matchesMemoriaFilter(item, eqPref);
    });
    if (hasNumEl) hasNumEl.textContent = String(stockItems.length);

    // Sort with equipped-on-current-team prioritized at top, then user sort preference
    const baseSorted = sortMemoriaList(filtered, eqPref);
    const items = [...baseSorted].sort((a, b) => {
        const aOwner = ownerMap.get(a.id);
        const bOwner = ownerMap.get(b.id);
        const aPri = aOwner ? (aOwner.isSelf ? 2 : 1) : 0;
        const bPri = bOwner ? (bOwner.isSelf ? 2 : 1) : 0;
        if (aPri !== bPri) return bPri - aPri;
        return 0;
    });

    const currentInSelected = eqSlotIdx != null ? eqResolveInst(eqWorkingPieces[eqSlotIdx]) : null;
    let html = '';
    for (const item of items) {
        const owner = ownerMap.get(item.id);
        const incompat = eqGetIncompatClass(item, card);
        const isSel = refsEqual(eqSelectedRef, item.id);
        const isCurrentSlot = Boolean(currentInSelected && currentInSelected.id === item.id);
        const isAlreadyInOtherSet = session.pieceSetMode && !owner && otherSetIds.has(item.id);
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${item.pieceId}_s.png` : '';

        let cls = 'userMemoriaIcon se_decide';
        if (owner) {
            cls += ' equiped';
            if (owner.isSelf) cls += ' ownEquip';
            if (isCurrentSlot) cls += ' remove';
        } else if (isAlreadyInOtherSet) {
            cls += ' alreadySet';
        }
        if (item.protect) cls += ' protected';
        if (incompat) cls += ` ${incompat}`;
        if (isSel) cls += ' selected';

        const prmText = formatMemoriaDispParam(item, eqPref.sortKey);

        html += `<div class="${cls}" data-user-piece-id="${escapeHtml(item.id)}">`;
        html += `<div class="cardInner">`;
        html += `<div class="overWrap"></div>`;
        html += `<span class="dispPrm">${prmText}</span>`;
        html += `<span class="lv"><span class="lvNum">Lvl. ${item.level}</span>/${item.maxLevel}</span>`;
        html += `<span class="limitBreak lbCount${item.lbCount}"><span class="lb1"></span><span class="lb2"></span><span class="lb3"></span><span class="lb4"></span></span>`;
        html += `<span class="lock"></span>`;
        html += `<span class="equip"></span>`;
        html += `<img src="${iconUrl}" loading="lazy" alt="">`;
        html += `</div></div>`;
    }
    if (!html) {
        html = '<div style="width:100%;padding:48px 16px;text-align:center;color:#a47122;font-size:18px;">No applicable Memoria found.</div>';
    }
    inner.innerHTML = html;
}

function renderMemoriaEquipInfo() {
    const infoEl = document.getElementById('equipInfo');
    if (!infoEl || !formationData) return;

    const { card } = eqGetContext();
    const inst = eqResolveInst(eqSelectedRef);
    const mem = inst?.piece || null;
    const sk = mem ? getPieceSkill(mem, inst.lbCount) : null;

    const ownerMap = eqBuildDeckOwnerMap();
    const owner = inst ? ownerMap.get(inst.id) : null;
    const ownerCard = owner?.charaId ? formationData.cardMap.get(Number(owner.charaId)) : null;
    const currentInSlot = eqSlotIdx != null ? eqResolveInst(eqWorkingPieces[eqSlotIdx]) : null;

    const isRemove = Boolean(inst && eqSlotIdx != null && currentInSlot && currentInSlot.id === inst.id);
    const incompat = inst && card ? eqGetIncompatClass(inst, card) : '';
    const canAction = Boolean(inst && eqSlotIdx != null && (!incompat || isRemove));

    let html = `<div class="name">${mem ? escapeHtml(mem.pieceName) : ''}</div>`;

    if (ownerCard) {
        const faceUrl = magicaUrl(`resource/image_native/card/image/card_${ownerCard.displayCardId}_f.png`);
        html += `<div class="charaIcon"><div class="maskWrap"><img src="${faceUrl}" alt=""></div></div>`;
        html += `<div class="equipIcon"></div>`;
    }

    html += `<div class="memoriaImg">`;
    if (inst && mem) {
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
        html += `<span class="lv">Lvl. ${inst.level}/${inst.maxLevel}</span>`;
        html += `<img src="${iconUrl}" alt="">`;
    }
    html += `</div>`;

    html += `<div class="equipMemoriaStatus">`;
    html += `<div class="dtElm">HP</div><div class="hp ddElm">${inst ? (inst.hp ?? 0) : ''}</div>`;
    html += `<div class="dtElm">ATK</div><div class="atk ddElm">${inst ? (inst.attack ?? 0) : ''}</div>`;
    html += `<div class="dtElm">DEF</div><div class="def ddElm">${inst ? (inst.defense ?? 0) : ''}</div>`;
    html += `</div>`;

    html += `<div class="memoriaAdditional">`;
    if (inst && eqSlotIdx != null && !isRemove) {
        const dHp = (inst.hp || 0) - (currentInSlot?.hp || 0);
        const dAtk = (inst.attack || 0) - (currentInSlot?.attack || 0);
        const dDef = (inst.defense || 0) - (currentInSlot?.defense || 0);
        const fmt = (d) => (d === 0 ? '<div></div>' : `<div class="${d > 0 ? 'plusColor' : 'minusColor'}">(${d > 0 ? '+' : ''}${d})</div>`);
        html += fmt(dHp) + fmt(dAtk) + fmt(dDef);
    }
    html += `</div>`;

    html += `<div class="lb">`;
    for (let i = 0; i < 4; i++) {
        html += `<span class="${inst && i < inst.lbCount ? 'on' : ''}"></span>`;
    }
    html += `</div>`;

    if (mem && mem.pieceType === 'SKILL' && sk?.intervalTurn != null) {
        html += `<div class="intervalTurn c_gold">Turn(s) Until Available&nbsp;${sk.intervalTurn}</div>`;
    }

    html += `<div class="skillTitle c_purple">`;
    if (sk) {
        html += `<p class="c_purple">${escapeHtml(sk.name || '-')}</p>`;
        if (sk.groupId && imgBase) {
            html += `<img src="${imgBase}/art/icon_skill_${sk.groupId}.png" alt="">`;
        }
    } else {
        html += `<p class="c_purple">-</p>`;
    }
    html += `</div>`;

    html += `<div class="skillDescription">${sk ? escapeHtml(sk.shortDescription || '-') : '-'}</div>`;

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

export function handleMemoriaEquipBack() {
    if (!eqIsDirty()) return false;
    openMemoriaConfirmPopup({
        title: 'Discard Changes',
        html: 'Your Memoria changes have not been saved.<br>Leave without saving?',
        decideText: 'Leave',
        cancelText: 'Cancel',
        onDecide: () => {
            eqWorkingPieces = [...eqInitialPieces];
            window.location.hash = getMemoriaEquipBackHash();
        },
    });
    return true;
}

export async function enterMemoriaEquip({ onReadyChrome, onBeforeReveal } = {}) {
    await Promise.all([
        loadFormationData().then((d) => { formationData = d; }),
        loadMemoriaCatalogData().catch(() => null),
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

    eqPref = loadMemoriaSortPref(EQUIP_SORT_BUCKET);
    const maxMem = eqGetMaxMem(card);
    // Normalize each initial slot to owned userPieceId when available
    eqInitialPieces = [0, 1, 2, 3].map((i) => {
        const raw = entry.pieces?.[i] ?? null;
        if (!raw) return null;
        const inst = eqResolveInst(raw);
        return inst ? inst.id : raw;
    });
    eqWorkingPieces = [...eqInitialPieces];
    eqRemovedFromOther = new Map();
    eqSlotIdx = (session.slotIdx != null && session.slotIdx < maxMem) ? Number(session.slotIdx) : 0;
    eqSelectedRef = eqWorkingPieces[eqSlotIdx] || null;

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

    // Long-press on grid icons OR top equipped slots opens Detail popup
    root.addEventListener('pointerdown', (e) => {
        eqLongPressFired = false;
        cancelLp();
        const iconEl = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
        const topSlot = e.target.closest('#equipDetailWrap .memoria.equip[data-piece-ref]');
        const targetRef = iconEl?.dataset.userPieceId || topSlot?.dataset.pieceRef || null;
        if (targetRef) {
            eqLongPressTimer = setTimeout(() => {
                if (isDragScrollActive()) return;
                eqLongPressFired = true;
                const inst = eqResolveInst(targetRef);
                if (inst) openInstDetail(inst, renderMemoriaEquipAll);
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

        const slotEl = e.target.closest('#equipDetailWrap .memoria[data-framenum]');
        if (slotEl && (slotEl.classList.contains('canSet') || slotEl.classList.contains('equip'))) {
            const idx = Number(slotEl.dataset.framenum);
            eqSlotIdx = idx;
            eqSelectedRef = eqWorkingPieces[idx] || eqSelectedRef;
            renderMemoriaEquipAll();
            return;
        }

        if (e.target.closest('#allRemoveBtn')) {
            eqWorkingPieces = [null, null, null, null];
            renderMemoriaEquipAll();
            return;
        }

        if (e.target.closest('#equipDetailWrap #mainBtn')) {
            if (!eqIsDirty()) return;
            const cur = eqGetContext();
            if (cur.session.pieceSetMode) {
                const allSets = loadMemoriaSets();
                if (allSets[cur.session.setIndex]) {
                    allSets[cur.session.setIndex].pieces = [...eqWorkingPieces];
                    saveMemoriaSets(allSets);
                }
                eqInitialPieces = [...eqWorkingPieces];
                window.location.hash = cur.session.returnHash || '#/MemoriaSetList';
                return;
            }
            for (const [movedKey, loc] of eqRemovedFromOther.entries()) {
                const otherSlot = cur.session.workingDeck.slots[String(loc.pos)];
                if (otherSlot?.pieces) {
                    const inst = eqResolveInst(otherSlot.pieces[loc.slotIdx]);
                    if ((inst ? inst.id : refKey(otherSlot.pieces[loc.slotIdx])) === movedKey) {
                        otherSlot.pieces[loc.slotIdx] = null;
                    }
                }
            }
            cur.entry.pieces = [...eqWorkingPieces];
            cur.session.restoreMemoriaMode = true;
            eqInitialPieces = [...eqWorkingPieces];
            window.location.hash = cur.session.returnHash || '#/DeckFormation';
            return;
        }

        if (e.target.closest('#sizeChange')) {
            eqPref.sizeIdx = (eqPref.sizeIdx + 1) % MEMORIA_SIZE_MODES.length;
            saveMemoriaSortPref(EQUIP_SORT_BUCKET, eqPref);
            renderMemoriaEquipList();
            return;
        }

        if (e.target.closest('#sortPopupMemoria')) {
            openMemoriaFilterPopup(eqPref, (nextFilters) => {
                Object.assign(eqPref, nextFilters);
                saveMemoriaSortPref(EQUIP_SORT_BUCKET, eqPref);
                renderMemoriaEquipList();
            });
            return;
        }

        if (e.target.closest('#sortBtn')) {
            const curIdx = MEMORIA_SORT_MODES.findIndex((m) => m.key === eqPref.sortKey);
            eqPref.sortKey = MEMORIA_SORT_MODES[(curIdx + 1) % MEMORIA_SORT_MODES.length].key;
            saveMemoriaSortPref(EQUIP_SORT_BUCKET, eqPref);
            renderMemoriaEquipList();
            return;
        }

        if (e.target.closest('#ascPanelMemoria li')) {
            eqPref.asc = !eqPref.asc;
            saveMemoriaSortPref(EQUIP_SORT_BUCKET, eqPref);
            renderMemoriaEquipList();
            return;
        }

        const iconEl = e.target.closest('.userMemoriaIcon[data-user-piece-id]');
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
            eqSelectedRef = iconEl.dataset.userPieceId;
            renderMemoriaEquipList();
            renderMemoriaEquipInfo();
            return;
        }

        const equipBtn = e.target.closest('#memoriaEquipBtn');
        if (equipBtn && !equipBtn.classList.contains('off') && eqSlotIdx != null && eqSelectedRef) {
            const cur = eqGetContext();
            const selInst = eqResolveInst(eqSelectedRef);
            if (!selInst) return;

            const applyEquip = () => {
                const currentInSlot = eqResolveInst(eqWorkingPieces[eqSlotIdx]);
                if (currentInSlot && currentInSlot.id === selInst.id) {
                    eqWorkingPieces[eqSlotIdx] = null;
                } else {
                    const ownerMap = eqBuildDeckOwnerMap();
                    const owner = ownerMap.get(selInst.id);
                    if (owner && !owner.isSelf) {
                        eqRemovedFromOther.set(selInst.id, { pos: owner.pos, slotIdx: owner.slotIdx });
                    }
                    eqWorkingPieces[eqSlotIdx] = selInst.id;
                    const nextEmpty = eqWorkingPieces.findIndex((p, idx) => idx < eqGetMaxMem(cur.card) && !p);
                    if (nextEmpty !== -1) eqSlotIdx = nextEmpty;
                }
                renderMemoriaEquipAll();
            };

            // In pieceSetMode, warn when adding a Memoria already registered in another Memoria Set
            if (cur.session.pieceSetMode) {
                const otherSetIds = eqBuildOtherSetMembership();
                const currentInSlot = eqResolveInst(eqWorkingPieces[eqSlotIdx]);
                const isRemoving = currentInSlot && currentInSlot.id === selInst.id;
                if (!isRemoving && otherSetIds.has(selInst.id)) {
                    openMemoriaConfirmPopup({
                        title: 'Memoria Set',
                        html: 'This Memoria is already registered in another Memoria Set.<br>Add it to this Set as well?',
                        decideText: 'OK',
                        cancelText: 'Cancel',
                        onDecide: applyEquip,
                    });
                    return;
                }
            }
            applyEquip();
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
let setLongPressTimer = null;
let setLongPressFired = false;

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
    for (const ref of pieces) {
        const inst = eqResolveInst(ref);
        if (inst) {
            addHp += inst.hp || 0;
            addAtk += inst.attack || 0;
            addDef += inst.defense || 0;
        }
    }

    let html = `<div class="nameWrap">`;
    html += `<div class="attribute"><div class="${card.attributeId} type_f"></div></div>`;
    html += `<p class="name ts_pink">${escapeHtml(card.name)}</p>`;
    html += `</div>`;
    html += `<div class="setCaution">Save Equipped Memoria as Set</div>`;

    html += `<div class="memoriaWrap">`;
    for (let i = 0; i < 4; i++) {
        const ref = pieces[i];
        const inst = eqResolveInst(ref);
        if (inst?.piece) {
            const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
            html += `<div class="memoria equip" data-framenum="${i}" data-piece-ref="${escapeHtml(inst.id)}">`;
            html += `<span class="lv">Lvl. ${inst.level}/${inst.maxLevel}</span>`;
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
    const maxMem = getSlotMaxMemoria(card);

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
            const ref = s.pieces[i];
            const inst = eqResolveInst(ref);
            if (inst?.piece) {
                count++;
                hp += inst.hp || 0;
                atk += inst.attack || 0;
                def += inst.defense || 0;
                const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
                let badCls = '';
                if (i >= maxMem) {
                    badCls = ' cantEquip';
                } else if (inst.piece.attributeId && inst.piece.attributeId !== 'ALL' && card.attributeId && inst.piece.attributeId !== card.attributeId) {
                    badCls = ' cantEquipAtt';
                } else if (!isMemoriaAllowedForChara(inst.piece, card.charaId, card)) {
                    badCls = ' cantEquipChara';
                }
                html += `<div class="memoria equip${badCls}" data-framenum="${i}" data-piece-ref="${escapeHtml(inst.id)}">`;
                html += `<span class="lv">Lvl. ${inst.level}/${inst.maxLevel}</span>`;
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

    const { area, curtain } = ensureMemoriaPopupArea();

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
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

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
        loadMemoriaCatalogData().catch(() => null),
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

    const cancelSetLp = () => {
        if (setLongPressTimer) {
            clearTimeout(setLongPressTimer);
            setLongPressTimer = null;
        }
    };
    root.addEventListener('pointerdown', (e) => {
        setLongPressFired = false;
        cancelSetLp();
        const memEl = e.target.closest('.memoria.equip[data-piece-ref]');
        if (memEl) {
            const ref = memEl.dataset.pieceRef;
            setLongPressTimer = setTimeout(() => {
                if (isDragScrollActive()) return;
                setLongPressFired = true;
                const inst = eqResolveInst(ref);
                if (inst) openInstDetail(inst, () => {
                    renderMemoriaSetDetail();
                    renderMemoriaSetList();
                });
            }, 450);
        }
    }, { signal });
    window.addEventListener('pointerup', cancelSetLp, { signal });
    window.addEventListener('pointercancel', cancelSetLp, { signal });
    window.addEventListener('pointermove', (e) => {
        if (setLongPressTimer && (Math.abs(e.movementX) > 6 || Math.abs(e.movementY) > 6)) cancelSetLp();
    }, { signal });

    root.addEventListener('click', (e) => {
        if (setLongPressFired) {
            setLongPressFired = false;
            return;
        }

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
            const destSet = setList[idx];
            if (!destSet || !cur.entry) return;

            const commitSave = () => {
                destSet.pieces = [0, 1, 2, 3].map((i) => cur.entry.pieces?.[i] || null);
                saveMemoriaSets(setList);
                setSaveMode = false;
                renderMemoriaSetDetail();
                renderMemoriaSetList();
            };

            const hasExisting = (destSet.pieces || []).some(Boolean);
            if (hasExisting) {
                openMemoriaConfirmPopup({
                    title: 'Overwrite Memoria Set',
                    html: `Overwrite <span class="c_purple">${escapeHtml(destSet.name)}</span> with the currently equipped Memoria?`,
                    decideText: 'OK',
                    cancelText: 'Cancel',
                    onDecide: commitSave,
                });
            } else {
                commitSave();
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
            const resolvedPlan = [null, null, null, null];
            let stripsTeammate = false;

            for (let i = 0; i < maxMem; i++) {
                const ref = targetSet.pieces[i];
                if (!ref) continue;
                const inst = eqResolveInst(ref);
                if (!inst?.piece || !isMemoriaAllowedForChara(inst.piece, cur.card.charaId, cur.card)) continue;
                resolvedPlan[i] = inst.id;
                for (const [pKey, other] of Object.entries(cur.session.workingDeck.slots)) {
                    if (Number(pKey) === Number(cur.session.pos) || !other?.pieces) continue;
                    if (other.pieces.some((op) => {
                        const oi = eqResolveInst(op);
                        return oi && oi.id === inst.id;
                    })) {
                        stripsTeammate = true;
                    }
                }
            }

            const commitEquip = () => {
                for (let i = 0; i < maxMem; i++) {
                    const id = resolvedPlan[i];
                    if (!id) continue;
                    for (const [pKey, other] of Object.entries(cur.session.workingDeck.slots)) {
                        if (Number(pKey) === Number(cur.session.pos) || !other?.pieces) continue;
                        other.pieces = other.pieces.map((op) => {
                            const oi = eqResolveInst(op);
                            return oi && oi.id === id ? null : op;
                        });
                    }
                }
                cur.entry.pieces = resolvedPlan;
                cur.session.restoreMemoriaMode = true;
                window.location.hash = cur.session.returnHash || '#/DeckFormation';
            };

            if (stripsTeammate) {
                openMemoriaConfirmPopup({
                    title: 'Equip Memoria Set',
                    html: 'Some Memoria in this Set are equipped by other Magical Girls on this team.<br>Unequip them and equip this Set?',
                    decideText: 'Equip',
                    cancelText: 'Cancel',
                    onDecide: commitEquip,
                });
            } else {
                commitEquip();
            }
        }
    }, { signal });
}

export function leaveMemoriaSetEquip() {
    if (setAbort) {
        setAbort.abort();
        setAbort = null;
    }
    if (setLongPressTimer) {
        clearTimeout(setLongPressTimer);
        setLongPressTimer = null;
    }
    hideGlobalChromeForMemoria(false);
    const view = document.getElementById('MemoriaSetEquip');
    if (view) view.style.display = 'none';
}
