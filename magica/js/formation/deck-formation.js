// magica/js/formation/deck-formation.js — Team Editor (#/DeckFormation[/quest|/support|/arena]) controller.

import { magicaUrl } from '../paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startSe } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openCharaDetailPopup } from '../chara-detail-view.js';
import { openMemoriaDetailById } from '../memoria-collection.js';
import { recordMissionProgress } from '../mission/mission-store.js';
import {
    loadMemoriaCatalogData,
    resolveMemoriaRef,
    getPieceSkill,
} from '../memoria/memoria-store.js';
import {
    openCharaFilterPopup,
} from '../popups.js';
import {
    loadFormationData,
    loadFormationState,
    saveFormationState,
    setPendingFormationSession,
    getPendingFormationSession,
    clearPendingFormationSession,
    cloneDeck,
    decksEqual,
    computeSlotStats,
    getSlotMaxMemoria,
    buildAutoDeck,
    SUPPORT_ATTRIBUTES,
    DECK_TYPE_SUPPORT,
    DECK_TYPE_ARENA,
    QUEST_DECK_TYPES,
} from './formation-store.js';
import {
    DECK_POS_TO_NATIVE,
    playFormationPreview,
    stopFormationPreview,
} from './formation-preview.js';

const FORMATION_BG = { id: 'home:web_0013', dir: 'web', file: 'web_0013.ExportJson' };

const SORT_MODES = [
    { key: 'rank', label: 'Rarity' },
    { key: 'level', label: 'Level' },
    { key: 'attack', label: 'ATK' },
    { key: 'defense', label: 'DEF' },
    { key: 'hp', label: 'HP' },
    { key: 'att', label: 'Element' },
];

const ATT_ORDER = { FIRE: 1, WATER: 2, TIMBER: 3, LIGHT: 4, DARK: 5, VOID: 6 };

const DISPLAY_MODES = ['charaStatusMode', 'diskMode', 'skillMode'];

const MEMORIA_BASE_MAX_LV = { RANK_1: 10, RANK_2: 15, RANK_3: 20, RANK_4: 30, RANK_5: 50 };

let activeController = null;
let deckActive = false;
let requestToken = 0;

let formationData = null;
let imgBase = '';
let deckCatType = 'quest'; // 'quest' | 'support' | 'arena'
let formationState = null;
let savedDeck = null;
let workingDeck = null;

let displayModeIdx = 0;
let memoriaEquipMode = false;
let selectedPos = null;
let subMode = null; // null | 'formation' | 'deckChange' | 'deckCopy' | 'preview'
let formationDetailOpen = false;

let sortIdx = 0;
let sortAsc = false;
let filterPrm = ['', '', '', '', ''];

let longPressTimer = null;
let longPressFired = false;

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function getActiveSheet(deck = workingDeck) {
    const id = Number(deck?.formationSheetId || 111);
    return formationData?.sheetMap.get(id) || formationData?.sheets[0] || { id: 111, name: 'Brave Echelon', posArr: [1, 3, 5, 7, 9], places: {} };
}

function getActivePosArr(deck = workingDeck) {
    if (deckCatType === 'support') return [1, 2, 3, 4, 5, 6];
    return getActiveSheet(deck).posArr || [1, 3, 5, 7, 9];
}

function isDirty() {
    return !decksEqual(savedDeck, workingDeck);
}

function getMemoriaMaxLv(rank) {
    const base = MEMORIA_BASE_MAX_LV[rank] ?? 30;
    return Math.min(50, base + 20); // MLB (+4)
}

function setChromeHidden(hidden) {
    const backBtn = document.getElementById('globalBackBtn');
    const menuBtn = document.querySelector('#sideMenu #menu');
    if (backBtn) backBtn.style.display = hidden ? 'none' : '';
    if (menuBtn) menuBtn.style.display = hidden ? 'none' : '';
}

function skillIconUrl(groupId) {
    return imgBase ? `${imgBase}/art/icon_skill_${groupId}.png` : '';
}

function renderPlaceEffectIcons(place) {
    if (!place) return '';
    let html = '';
    const att = String(place.viewAttributeId || 'ALL').toLowerCase();
    html += `<img class="attIcon" src="${magicaUrl(`resource/image_web/common/chara/att_${att}.png`)}" alt="">`;
    if (Array.isArray(place.legacyIcons) && place.legacyIcons.length > 0) {
        for (const icon of place.legacyIcons) {
            html += `<img src="${magicaUrl(`resource/image_web/icon/formation/${icon}.png`)}" alt="">`;
        }
    } else if (place.groupId) {
        html += `<img src="${skillIconUrl(place.groupId)}" alt="">`;
    }
    return html;
}

function renderMiniMapHtml(posArr, highlightPos = null) {
    let html = '';
    for (const p of posArr) {
        if (p > 9) continue;
        const onCls = highlightPos != null && Number(p) === Number(highlightPos) ? ' on' : '';
        html += `<span class="pos_${p}${onCls}"></span>`;
    }
    return html;
}

function renderDeckView() {
    const root = document.getElementById('DeckFormation');
    const wrap = document.getElementById('deckViewWrap');
    if (!root || !wrap || !workingDeck || !formationData) return;

    const isSupport = deckCatType === 'support';
    const isArena = deckCatType === 'arena';
    const isQuest = !isSupport && !isArena;
    const sheet = getActiveSheet();
    const posArr = getActivePosArr();
    const dirty = isDirty();

    // Sync root wrapper class
    root.classList.remove('questWrap', 'supportWrap', 'arenaWrap');
    root.classList.add(`${deckCatType}Wrap`);

    // Sync deckViewWrap mode classes
    wrap.className = 'deckViewWrap';
    wrap.classList.add(DISPLAY_MODES[displayModeIdx]);
    if (memoriaEquipMode) wrap.classList.add('memoriaEquipMode');
    if (dirty) wrap.classList.add('deckChangeBg');

    // Sync footer buttons
    const copyBtn = document.getElementById('deckCopyModeBtn');
    if (copyBtn) copyBtn.style.display = isQuest ? '' : 'none';

    const mainBtn = document.getElementById('mainBtn');
    if (mainBtn) mainBtn.classList.toggle('off', !dirty);

    const pieceEquipBtn = document.getElementById('pieceEquipBtn');
    if (pieceEquipBtn) pieceEquipBtn.classList.toggle('on', memoriaEquipMode);

    let html = '';
    html += `<div id="autoFormationPopBtn" class="autoFormationPopBtn TE se_decide"></div>`;
    if (!isSupport) {
        html += `<div id="previewBtn" class="footerBtn se_decide TE c_gold"></div>`;
    }

    if (isQuest) {
        html += `<div class="deckName deck${workingDeck.deckType} se_tabs"><p>${escapeHtml(workingDeck.name)}</p></div>`;
        html += `<div class="deckChangeArrow se_tabs TE arrowR"></div>`;
        html += `<div class="deckChangeArrow se_tabs TE arrowL"></div>`;
        html += `<div class="deckChangeModeBtn TE sb_gold_02 se_decide">Switch Team</div>`;
    }

    if (isArena) {
        let teamStatus = 0;
        for (const pos of posArr) {
            const entry = workingDeck.slots[String(pos)];
            if (!entry) continue;
            const card = formationData.cardMap.get(entry.charaId);
            if (!card) continue;
            const st = computeSlotStats(card, entry.pieces, formationData.memoriaMap, (ref) => resolveMemoriaRef(ref, formationData.memoriaMap));
            teamStatus += st.addHp + st.addAttack + st.addDefense;
        }
        html += `<div class="teamStatus">${teamStatus}</div>`;
    }

    // 3x3 Formation Sheet overlay (shown in .formation and .preview modes)
    html += `<div class="formationSheet">`;
    for (const pos of posArr) {
        if (pos > 9) continue;
        const place = !isSupport ? sheet.places?.[String(pos)] : null;
        html += `<div class="formationMass pos_${pos}"><div class="formationEffect">${renderPlaceEffectIcons(place)}</div></div>`;
    }
    html += `</div>`;

    // Per-slot header (effects + mini-map; support uses CSS :before element icons)
    html += `<div class="formationHead">`;
    for (const pos of posArr) {
        const place = !isSupport ? sheet.places?.[String(pos)] : null;
        html += `<div class="head">`;
        if (!isSupport) {
            html += `<div class="formationEffect flexBox">${renderPlaceEffectIcons(place)}</div>`;
            html += `<div class="formationMiniMap">${renderMiniMapHtml(posArr, pos)}</div>`;
        }
        html += `</div>`;
    }
    html += `</div>`;

    // Deck Parts (5 slots for quest/arena, 6 slots for support)
    html += `<div class="deckPartsWrap${isSupport && selectedPos != null ? ' tapBlock' : ''}">`;
    for (const pos of posArr) {
        const entry = workingDeck.slots[String(pos)] || null;
        const card = entry ? formationData.cardMap.get(entry.charaId) : null;
        const isSelected = selectedPos != null && Number(selectedPos) === Number(pos);
        const isLeader = !isSupport && Number(workingDeck.leaderPos) === Number(pos);

        let partCls = card ? 'on' : 'off';
        if (isSupport) partCls += ' support';
        if (isSelected) partCls += ' select';

        html += `<div class="deckParts ${partCls}" data-posindex="${pos}" data-charaid="${card ? card.charaId : ''}">`;
        html += `<div class="select"></div>`;
        html += `<div class="tapArea"></div>`;

        if (card) {
            const pieces = entry.pieces || [null, null, null, null];
            const stats = computeSlotStats(card, pieces, formationData.memoriaMap, (ref) => resolveMemoriaRef(ref, formationData.memoriaMap));
            const maxMem = getSlotMaxMemoria(card);

            // Revision pips (3 max)
            html += `<div class="flexBox revisionIcon">`;
            for (let r = 0; r < 3; r++) {
                html += `<div class="${r < (card.revision || 0) ? 'on' : ''}"></div>`;
            }
            html += `</div>`;

            // Leader (Episode Bonus) button
            if (!isSupport) {
                html += `<div class="epSetBtn${isLeader ? ' on' : ''}" data-pos="${pos}"></div>`;
            }

            // Card portrait + status/disk/skill overlays
            const cardVUrl = imgBase ? `${imgBase}/card/image/card_${card.displayCardId}_v.png` : '';
            html += `<div class="maskWrap">`;
            html += `<img class="charaImg" src="${cardVUrl}" alt="">`;
            html += `<div class="status">`;
            html += `<div id="attribute"><span class="type_f ${card.attributeId}"></span></div>`;
            html += `<p id="level" class="ts_gold">Lv ${card.level}</p>`;
            html += `<div id="rare" class="${card.rank}">`;
            for (let s = 0; s < (card.maxRare || 5); s++) html += `<span></span>`;
            html += `</div>`;

            // Status mode: HP / ATK / DEF
            html += `<dl class="charaStatus">`;
            html += `<dt>HP</dt><dd class="${stats.memoriaHp ? 'c_red' : ''}">${stats.addHp}</dd>`;
            html += `<dt>ATK</dt><dd class="${stats.memoriaAttack ? 'c_red' : ''}">${stats.addAttack}</dd>`;
            html += `<dt>DEF</dt><dd class="${stats.memoriaDefense ? 'c_red' : ''}">${stats.addDefense}</dd>`;
            html += `</dl>`;

            // Disk mode: 5 discs
            html += `<div class="disk"><ul class="commandList flexBox">`;
            for (const cmd of (card.commands || []).slice(0, 5)) {
                html += `<li class="${cmd}"></li>`;
            }
            html += `</ul></div>`;

            // Skill mode: Magia/Doppel + Connect
            html += `<div class="skill"><div class="flexBox">`;
            const hasDoppel = Boolean(card.doppelCardMagia);
            const magiaGroup = card.cardMagia?.groupId || 1014;
            const connectGroup = card.cardSkill?.groupId || 1085;
            html += `<div class="magia${hasDoppel ? ' doppel' : ''}"><img src="${skillIconUrl(magiaGroup)}" alt=""></div>`;
            html += `<div class="connect"><img src="${skillIconUrl(connectGroup)}" alt=""></div>`;
            html += `</div></div>`;

            html += `</div></div>`; // .status, .maskWrap

            // Compact Memoria skill icons (visible in non-memoriaEquipMode)
            html += `<div class="memoriaSkillWrap">`;
            for (let mIdx = 0; mIdx < 4; mIdx++) {
                const ref = pieces[mIdx];
                const inst = ref ? resolveMemoriaRef(ref, formationData.memoriaMap) : null;
                if (inst?.piece) {
                    const sk = getPieceSkill(inst.piece, inst.lbCount);
                    const gId = sk?.groupId || 1085;
                    html += `<span class="equiped"><img src="${skillIconUrl(gId)}" alt=""></span>`;
                } else if (mIdx < maxMem) {
                    html += `<span class="canEquip"></span>`;
                } else {
                    html += `<span class="cannotEquip"></span>`;
                }
            }
            html += `</div>`;

            // Full Memoria Equip slots (visible in .memoriaEquipMode)
            html += `<div class="memoriaWrap">`;
            html += `<div class="memoriaSetEquipBtn sb_gold_02 se_decide TE" data-pos="${pos}">Memoria Set</div>`;
            for (let mIdx = 0; mIdx < 4; mIdx++) {
                const ref = pieces[mIdx];
                const inst = ref ? resolveMemoriaRef(ref, formationData.memoriaMap) : null;
                if (inst?.piece) {
                    const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
                    const sk = getPieceSkill(inst.piece, inst.lbCount);
                    const gId = sk?.groupId || 1085;
                    html += `<span class="equiped" data-pos="${pos}" data-slot="${mIdx}" data-pieceid="${inst.pieceId}">`;
                    html += `<img class="pieceIcon" src="${iconUrl}" alt="">`;
                    html += `<div class="pieceBg"></div>`;
                    html += `<span class="artIcon"><img src="${skillIconUrl(gId)}" alt=""></span>`;
                    if (inst.lbCount >= 4) html += `<span class="lbMaxIcon"></span>`;
                    html += `<p class="pieceLv">Lv${inst.level}/${inst.maxLevel}</p>`;
                    html += `</span>`;
                } else if (mIdx < maxMem) {
                    html += `<span class="canEquip" data-pos="${pos}" data-slot="${mIdx}"><span class="artIcon"></span><div class="pieceBg"></div></span>`;
                } else {
                    html += `<span class="cannotEquip"><span class="artIcon"></span><div class="pieceBg"></div></span>`;
                }
            }
            html += `</div>`;
        }

        html += `<div class="bg"></div>`;
        html += `</div>`; // .deckParts
    }
    html += `</div>`; // .deckPartsWrap

    wrap.innerHTML = html;
}

function getFilteredSortedCards() {
    if (!formationData) return [];
    let list = [...formationData.cards];

    // Apply CharaFilterPopup filters if set
    const [attFilter, typeFilter, rankFilter, , enhFilter] = filterPrm;
    if (attFilter) {
        const set = new Set(attFilter.split(',').filter(Boolean));
        if (set.size > 0) list = list.filter((c) => set.has(c.attributeId));
    }
    if (typeFilter) {
        const set = new Set(typeFilter.split(',').filter(Boolean));
        if (set.size > 0) list = list.filter((c) => set.has(c.filterInitialType || c.initialType));
    }
    if (rankFilter) {
        const set = new Set(rankFilter.split(',').filter(Boolean));
        if (set.size > 0) list = list.filter((c) => set.has(c.rank));
    }
    if (enhFilter === 'enable') list = list.filter((c) => c.enhanced);
    else if (enhFilter === 'disable') list = list.filter((c) => !c.enhanced);

    const sortKey = SORT_MODES[sortIdx]?.key || 'rank';
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
        let diff = 0;
        switch (sortKey) {
            case 'rank': diff = (a.maxRare || 0) - (b.maxRare || 0); break;
            case 'level': diff = (a.level || 0) - (b.level || 0); break;
            case 'attack': diff = (a.attack || 0) - (b.attack || 0); break;
            case 'defense': diff = (a.defense || 0) - (b.defense || 0); break;
            case 'hp': diff = (a.hp || 0) - (b.hp || 0); break;
            case 'att': diff = (ATT_ORDER[a.attributeId] || 9) - (ATT_ORDER[b.attributeId] || 9); break;
        }
        if (diff !== 0) return diff * dir;
        return a.charaId - b.charaId;
    });
    return list;
}

function renderCharaDrawer() {
    const ul = document.getElementById('deckCharaListElms');
    const caution = document.querySelector('#DeckFormationCharaList .charaListCaution');
    const sortBtn = document.getElementById('deckCharaSortBtn');
    const filterBtn = document.getElementById('deckCharaFilterBtn');
    const orderBtn = document.querySelector('#DeckFormationCharaList .orderBtn');
    if (!ul || !formationData || !workingDeck) return;

    const sortMeta = SORT_MODES[sortIdx] || SORT_MODES[0];
    if (sortBtn) sortBtn.textContent = sortMeta.label;
    if (orderBtn) {
        orderBtn.classList.toggle('asc', sortAsc);
        orderBtn.classList.toggle('desc', !sortAsc);
    }
    if (filterBtn) {
        const hasFilter = filterPrm.some((v) => Boolean(v));
        filterBtn.classList.toggle('filterOn', hasFilter);
    }
    ul.className = `list sort${sortMeta.key.charAt(0).toUpperCase()}${sortMeta.key.slice(1)}`;

    const fieldedIds = new Set();
    for (const entry of Object.values(workingDeck.slots)) {
        if (entry?.charaId) fieldedIds.add(Number(entry.charaId));
    }
    const selectedCharaId = selectedPos != null ? workingDeck.slots[String(selectedPos)]?.charaId : null;
    const reqSupportAtt = (deckCatType === 'support' && selectedPos != null)
        ? SUPPORT_ATTRIBUTES[Number(selectedPos) - 1]
        : null;

    const cards = getFilteredSortedCards();
    let visibleCount = 0;
    let html = '';

    for (const card of cards) {
        const isCurrent = fieldedIds.has(card.charaId);
        const isRemove = selectedCharaId != null && Number(selectedCharaId) === Number(card.charaId);
        const hiddenByAttr = reqSupportAtt && reqSupportAtt !== 'ALL' && card.attributeId !== reqSupportAtt;
        if (!hiddenByAttr) visibleCount++;

        let cls = 'userCharaIcon se_decide';
        if (isRemove) cls += ' formationRemove select';
        else if (isCurrent) cls += ' formationCurrent';
        if (hiddenByAttr) cls += ' hiddenByAttr';

        const attLower = String(card.attributeId || 'LIGHT').toLowerCase();
        const rankLower = String(card.rank || 'RANK_4').toLowerCase();
        const faceUrl = magicaUrl(`resource/image_native/card/image/card_${card.displayCardId}_f.png`);
        const attUrl = magicaUrl(`resource/image_native/card/frame/att_${attLower}.png`);
        const starUrl = magicaUrl(`resource/image_native/card/frame/star_${rankLower}.png`);
        const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_${rankLower}.png`);
        const bgUrl = magicaUrl(`resource/image_native/card/frame/bg_${attLower}.png`);

        html += `<li class="${cls}" data-charaid="${card.charaId}">`;
        html += `<span class="att" style="background-image:url('${attUrl}')"></span>`;
        html += `<span class="star" style="background-image:url('${starUrl}')"></span>`;
        html += `<span class="rank" style="background-image:url('${frameUrl}')"></span>`;
        html += `<img src="${faceUrl}" loading="lazy" alt="">`;
        html += `<span class="lv"><span>${card.level}</span></span>`;
        html += `<span class="atk">${(card.attack || 0) + (card.addendAttack || 0)}</span>`;
        html += `<span class="def">${(card.defense || 0) + (card.addendDefense || 0)}</span>`;
        html += `<span class="hp">${(card.hp || 0) + (card.addendHp || 0)}</span>`;
        html += `<span class="bg" style="background-image:url('${bgUrl}')"></span>`;
        html += `</li>`;
    }

    ul.innerHTML = html;
    if (caution) caution.classList.toggle('hide', visibleCount > 0);
}

function openCharaDrawer(pos) {
    selectedPos = Number(pos);
    renderDeckView();
    renderCharaDrawer();
    const drawer = document.getElementById('DeckFormationCharaList');
    if (drawer) drawer.classList.add('open');
}

function closeCharaDrawer() {
    selectedPos = null;
    const drawer = document.getElementById('DeckFormationCharaList');
    if (drawer) drawer.classList.remove('open');
    renderDeckView();
}

function assignOrSwapChara(charaId) {
    if (selectedPos == null || !workingDeck) return;
    const targetKey = String(selectedPos);
    const currentEntry = workingDeck.slots[targetKey] || null;

    // Tapping the same unit already in this slot removes her
    if (currentEntry && Number(currentEntry.charaId) === Number(charaId)) {
        delete workingDeck.slots[targetKey];
        ensureValidLeader();
        closeCharaDrawer();
        return;
    }

    // Check if charaId is already placed in another slot -> move her (and her Memoria)
    let existingPosKey = null;
    for (const [k, entry] of Object.entries(workingDeck.slots)) {
        if (entry && Number(entry.charaId) === Number(charaId)) {
            existingPosKey = k;
            break;
        }
    }

    if (existingPosKey) {
        const moved = workingDeck.slots[existingPosKey];
        if (currentEntry) {
            workingDeck.slots[existingPosKey] = currentEntry;
        } else {
            delete workingDeck.slots[existingPosKey];
        }
        workingDeck.slots[targetKey] = moved;
        if (Number(workingDeck.leaderPos) === Number(existingPosKey)) {
            workingDeck.leaderPos = Number(targetKey);
        }
    } else {
        workingDeck.slots[targetKey] = {
            charaId: Number(charaId),
            pieces: [null, null, null, null],
        };
    }

    ensureValidLeader();
    closeCharaDrawer();
}

function swapDeckSlots(posA, posB) {
    if (posA === posB || !workingDeck) return;
    const keyA = String(posA);
    const keyB = String(posB);
    const entryA = workingDeck.slots[keyA] || null;
    const entryB = workingDeck.slots[keyB] || null;

    if (entryB) workingDeck.slots[keyA] = entryB;
    else delete workingDeck.slots[keyA];

    if (entryA) workingDeck.slots[keyB] = entryA;
    else delete workingDeck.slots[keyB];

    if (Number(workingDeck.leaderPos) === Number(posA)) workingDeck.leaderPos = Number(posB);
    else if (Number(workingDeck.leaderPos) === Number(posB)) workingDeck.leaderPos = Number(posA);

    ensureValidLeader();
    closeCharaDrawer();
}

function ensureValidLeader() {
    if (!workingDeck || deckCatType === 'support') return;
    const posArr = getActivePosArr();
    if (workingDeck.slots[String(workingDeck.leaderPos)]?.charaId) return;
    const firstOccupied = posArr.find((p) => workingDeck.slots[String(p)]?.charaId);
    workingDeck.leaderPos = firstOccupied ?? posArr[0];
}

// === Formation Sheet Picker & Detail Panel ===

function renderFormationSheetList() {
    const inner = document.getElementById('formationSheetListInner');
    if (!inner || !formationData || !workingDeck) return;

    let html = '';
    for (const sheet of formationData.sheets) {
        const isSelected = Number(sheet.id) === Number(workingDeck.formationSheetId);
        html += `<div class="list se_decide commonFrame4 flexBox${isSelected ? ' select' : ''}" data-sheetid="${sheet.id}">`;
        html += `<div class="formationMiniMap">${renderMiniMapHtml(sheet.posArr)}</div>`;
        html += `${escapeHtml(sheet.name)}`;
        html += `</div>`;
    }
    inner.innerHTML = html;
    if (formationDetailOpen) renderFormationDetailPanel();
}

function renderFormationDetailPanel() {
    const panel = document.getElementById('formationDetail');
    if (!panel || !workingDeck) return;

    const sheet = getActiveSheet();
    let rowsHtml = '';
    let lineFlg = false;
    for (let pos = 1; pos < 10; pos++) {
        const place = sheet.places?.[String(pos)] || null;
        if (!place || !place.groupId) continue;
        if (lineFlg) {
            rowsHtml += `<div class="cutLine common_line lc_beige"></div>`;
        }
        rowsHtml += `<div class="positionWrap">`;
        rowsHtml += `<div class="detailMiniMap position${pos}"><div class="formationMiniMap">${renderMiniMapHtml(sheet.posArr)}</div></div>`;
        rowsHtml += `<div class="skillImg"><img src="${skillIconUrl(place.groupId)}" alt=""></div>`;
        rowsHtml += `<div class="detailText">${escapeHtml(place.shortDescription || '')}</div>`;
        rowsHtml += `</div>`;
        lineFlg = true;
    }

    panel.innerHTML =
        `<div>` +
        `<h2>${escapeHtml(sheet.name || '')}</h2>` +
        `<div id="formationDetailScrollWrap">` +
        `<div class="fromationDetailScrollInner">${rowsHtml}</div>` +
        `</div>` +
        `</div>`;
}

function toggleFormationDetail() {
    const panel = document.getElementById('formationDetail');
    const listOuter = document.getElementById('formationSheetListOuter');
    const btn = document.getElementById('formationDetailBtn');
    if (!panel || !listOuter) return;

    if (panel.classList.contains('disp')) {
        formationDetailOpen = false;
        panel.classList.remove('disp');
        panel.innerHTML = '';
        listOuter.classList.remove('hide');
        if (btn) btn.textContent = 'Formation Details';
    } else {
        formationDetailOpen = true;
        renderFormationDetailPanel();
        panel.classList.add('disp');
        listOuter.classList.add('hide');
        if (btn) btn.textContent = 'Formation List';
    }
}

function applyFormationSheet(newSheetId) {
    if (!workingDeck || !formationData) return;
    const oldSheet = getActiveSheet();
    const newSheet = formationData.sheetMap.get(Number(newSheetId));
    if (!newSheet || oldSheet.id === newSheet.id) return;

    const oldPos = oldSheet.posArr || [];
    const newPos = newSheet.posArr || [];
    const newSlots = {};
    let newLeaderPos = newPos[0];

    for (let i = 0; i < Math.min(oldPos.length, newPos.length); i++) {
        const op = oldPos[i];
        const np = newPos[i];
        const entry = workingDeck.slots[String(op)];
        if (entry) newSlots[String(np)] = entry;
        if (Number(workingDeck.leaderPos) === Number(op)) newLeaderPos = np;
    }

    workingDeck.formationSheetId = newSheet.id;
    workingDeck.slots = newSlots;
    workingDeck.leaderPos = newLeaderPos;
    ensureValidLeader();
    renderDeckView();
    renderFormationSheetList();
}

function enterFormationSelectMode() {
    closeCharaDrawer();
    subMode = 'formation';
    formationDetailOpen = false;
    const root = document.getElementById('DeckFormation');
    root?.classList.add('formation');
    const panel = document.getElementById('formationDetail');
    if (panel) {
        panel.classList.remove('disp');
        panel.innerHTML = '';
    }
    document.getElementById('formationSheetListOuter')?.classList.remove('hide');
    const btn = document.getElementById('formationDetailBtn');
    if (btn) btn.textContent = 'Formation Details';
    document.querySelector('#deckFooter .btns.default')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.fs')?.classList.remove('noneDisp');
    setChromeHidden(true);
    renderFormationSheetList();
}

function exitFormationSelectMode() {
    subMode = null;
    formationDetailOpen = false;
    const root = document.getElementById('DeckFormation');
    root?.classList.remove('formation');
    const panel = document.getElementById('formationDetail');
    if (panel) {
        panel.classList.remove('disp');
        panel.innerHTML = '';
    }
    document.getElementById('formationSheetListOuter')?.classList.remove('hide');
    const btn = document.getElementById('formationDetailBtn');
    if (btn) btn.textContent = 'Formation Details';
    document.querySelector('#deckFooter .btns.fs')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.default')?.classList.remove('noneDisp');
    setChromeHidden(false);
}

// === Team Switcher & Copy/Import Mode ===

function renderDeckSelectGrid(copyMode = false) {
    const listEl = document.getElementById('deckSelectList');
    if (!listEl || !formationState || !formationData) return;

    let html = '';
    for (const dt of QUEST_DECK_TYPES) {
        const deck = formationState.decks[String(dt)];
        if (!deck) continue;
        const sheet = formationData.sheetMap.get(Number(deck.formationSheetId)) || formationData.sheets[0];
        const posArr = sheet?.posArr || [1, 3, 5, 7, 9];
        const leaderEntry = deck.slots[String(deck.leaderPos)] || Object.values(deck.slots).find((s) => s?.charaId) || null;
        const leaderCard = leaderEntry ? formationData.cardMap.get(leaderEntry.charaId) : null;
        const isCurrent = copyMode && Number(dt) === Number(workingDeck.deckType);

        if (leaderCard) {
            const faceUrl = magicaUrl(`resource/image_native/card/image/card_${leaderCard.displayCardId}_f.png`);
            html += `<div class="deckSelectDetail se_tabs deck${dt}${isCurrent ? ' currentDeck' : ''}" data-decktype="${dt}">`;
            html += `<div class="detailOverwrap"></div>`;
            html += `<div class="formationMiniMap">${renderMiniMapHtml(posArr)}</div>`;
            html += `<div class="charaIcon">`;
            html += `<div class="frame"></div>`;
            html += `<img class="charaImg" src="${faceUrl}" alt="">`;
            html += `<div class="bg"></div>`;
            html += `</div>`;
            html += `<p class="deckNameWrap ts_gold">${escapeHtml(deck.name)}</p>`;
            html += `</div>`;
        } else {
            html += `<div class="deckSelectDetail se_tabs off deck${dt}${isCurrent ? ' currentDeck' : ''}" data-decktype="${dt}">`;
            html += `<div class="detailOverwrap"></div>`;
            html += `<div class="charaIcon"></div>`;
            html += `</div>`;
        }
    }
    listEl.innerHTML = html;
}

function enterDeckSelectMode(copyMode = false) {
    closeCharaDrawer();
    subMode = copyMode ? 'deckCopy' : 'deckChange';
    const root = document.getElementById('DeckFormation');
    root?.classList.remove('deckChange', 'deckCopy');
    root?.classList.add(copyMode ? 'deckCopy' : 'deckChange');
    document.getElementById('deckSelectWrap')?.classList.remove('noneDisp');
    document.querySelector('#deckFooter .btns.default')?.classList.add('noneDisp');
    setChromeHidden(true);
    renderDeckSelectGrid(copyMode);
}

function exitDeckSelectMode() {
    subMode = null;
    const root = document.getElementById('DeckFormation');
    root?.classList.remove('deckChange', 'deckCopy');
    document.getElementById('deckSelectWrap')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.default')?.classList.remove('noneDisp');
    setChromeHidden(false);
}

function switchQuestDeck(deckType) {
    const dt = Number(deckType);
    const nextDeck = formationState.decks[String(dt)];
    if (!nextDeck) return;
    formationState.activeQuestDeckType = dt;
    saveFormationState(formationState);
    savedDeck = cloneDeck(nextDeck);
    workingDeck = cloneDeck(nextDeck);
    selectedPos = null;
    renderDeckView();
}

// === Native Formation Preview ===

function enterPreviewMode() {
    closeCharaDrawer();
    subMode = 'preview';
    const root = document.getElementById('DeckFormation');
    root?.classList.add('preview');
    document.querySelector('#deckFooter .btns.default')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.preview')?.classList.remove('noneDisp');
    setChromeHidden(true);

    const entries = [];
    for (const pos of getActivePosArr()) {
        if (pos > 9) continue;
        const entry = workingDeck.slots[String(pos)];
        if (!entry) continue;
        const card = formationData.cardMap.get(entry.charaId);
        if (!card) continue;
        const nativePos = DECK_POS_TO_NATIVE[pos];
        if (nativePos == null) continue;
        entries.push({
            miniCharId: card.miniCharaNo,
            positionId: nativePos,
            isLeader: Number(workingDeck.leaderPos) === Number(pos),
            isSupport: false,
            isUnknown: false,
        });
    }

    setTimeout(() => {
        if (subMode === 'preview' && deckActive) {
            playFormationPreview(entries);
        }
    }, 100);
}

function exitPreviewMode() {
    if (subMode !== 'preview') return;
    subMode = null;
    const root = document.getElementById('DeckFormation');
    root?.classList.remove('preview');
    document.querySelector('#deckFooter .btns.preview')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.default')?.classList.remove('noneDisp');
    setChromeHidden(false);
    setTimeout(() => {
        stopFormationPreview();
    }, 20);
}

// === Official Popups (Rename, Auto Team, Dissolve, Copy, Form Error, Change Team) ===

function ensurePopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.appendChild(curtain);
        document.body.appendChild(area);
    }
    return area;
}

function openFormationPopup({ popupType = 'typeC', extraClass = '', innerHtml, canClose = true } = {}) {
    const popupArea = ensurePopupArea();
    if (!popupArea) return null;

    let curtain = document.getElementById('popupCurtain');
    if (!curtain) {
        curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        popupArea.appendChild(curtain);
    }
    curtain.classList.add('show');

    const el = document.createElement('div');
    el.className = `popupContent open ${popupType} formationPop ${extraClass}`.trim();
    el.innerHTML = innerHtml;
    popupArea.appendChild(el);

    const scale = window.cameraContainer?.scale?.x || 1;
    const inner = el.querySelector('.popupInner');
    if (inner) {
        inner.style.transformOrigin = 'center center';
        inner.style.transform = `scale(${scale})`;
    }

    const close = () => {
        el.remove();
        if (!popupArea.querySelector('.popupContent.open')) {
            curtain.classList.remove('show');
        }
    };
    if (canClose) {
        el.querySelectorAll('.popupCloseBtn').forEach((btn) => {
            btn.addEventListener('click', close);
        });
    }
    return { el, close };
}

function openNoticeTypeCPopup(title, contentHtml, closeBtnText = 'OK') {
    return openFormationPopup({
        popupType: 'typeC',
        extraClass: 'deckConfirmPop',
        innerHtml: `
            <div class="popupInner">
                <span class="closeDefault se_cancel popupCloseBtn TE"></span>
                <p id="popupInfoDetailTitle" class="popupTitle">${escapeHtml(title)}</p>
                <div class="popupTextArea"><div>${contentHtml}</div></div>
                <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                    <tr>
                        <td><span class="se_cancel popupCloseBtn btn TE b_white"><span class="b_screen"></span>${escapeHtml(closeBtnText)}</span></td>
                    </tr>
                </table>
            </div>
        `,
    });
}

function openRenamePopup() {
    const currentName = String(workingDeck.name || '');
    const pop = openFormationPopup({
        popupType: 'typeC',
        extraClass: 'deckNameChangePop',
        innerHtml: `
            <div class="popupInner">
                <span class="closeDefault se_cancel popupCloseBtn TE"></span>
                <p id="popupInfoDetailTitle" class="popupTitle">Rename Team</p>
                <div class="popupTextArea">
                    <div class="profileChange">
                        <input id="commentInput" type="text" value="${escapeHtml(currentName)}" maxlength="10" /><br>
                        <span class="commentNotis c_red">Emojis cannot be used.</span>
                        <div class="textCount c_gold"><span id="textCount" class="c_gold">${currentName.length}</span>/10</div>
                        <div class="btn b_pink se_decide TE" id="commentDecide"><span class="b_screen"></span>OK</div>
                    </div>
                </div>
            </div>
        `,
    });
    if (!pop) return;

    const input = pop.el.querySelector('#commentInput');
    const countEl = pop.el.querySelector('#textCount');
    input?.addEventListener('input', () => {
        if (countEl) countEl.textContent = String(input.value.length);
    });
    pop.el.querySelector('#commentDecide')?.addEventListener('click', () => {
        const val = (input?.value || '').trim().slice(0, 10);
        if (val) {
            workingDeck.name = val;
            renderDeckView();
        }
        pop.close();
    });
    input?.focus();
}

function openAutoFormationPopup() {
    const isSupport = deckCatType === 'support';
    const innerHtml = !isSupport ? `
        <div class="popupInner">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p id="popupInfoDetailTitle" class="popupTitle">Auto Team</p>
            <div class="popupTextArea">
                <div class="autoText">Choose what type of Team you'd like to auto-create.</div>
                <div class="filterBar">
                    <p>Element</p>
                    <span id="autoFilterAtt" class="filterAtt se_tabs ALL on" data-type-filter="ALL"><span class="checkBox"></span>All</span>
                </div>
                <div id="autoFormationAttWrap" class="flexBox">
                    <div class="attribute" data-type-filter="FIRE">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f FIRE"></span>
                    </div>
                    <div class="attribute" data-type-filter="WATER">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f WATER"></span>
                    </div>
                    <div class="attribute" data-type-filter="TIMBER">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f TIMBER"></span>
                    </div>
                    <div class="attribute" data-type-filter="LIGHT">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f LIGHT"></span>
                    </div>
                    <div class="attribute" data-type-filter="DARK">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f DARK"></span>
                    </div>
                    <div class="attribute" data-type-filter="VOID">
                        <span class="checkBox"></span>
                        <span class="icon se_tabs TE type_f VOID"></span>
                    </div>
                </div>
                <div class="typeBar">
                    <p>Type of Team</p>
                </div>
                <div id="autoFormationStatusWrap" class="filterWrap flexBox">
                    <div class="se_tabs status TE on" data-status-sort="attack">
                        <span class="checkBox"></span>Offensive
                    </div>
                    <div class="se_tabs status TE" data-status-sort="defense">
                        <span class="checkBox"></span>Defensive
                    </div>
                    <div class="se_tabs status TE" data-status-sort="hp">
                        <span class="checkBox"></span>Balanced
                    </div>
                </div>
            </div>
            <table class="popupBtnArea" width="400" border="0" cellspacing="0" cellpadding="0">
                <tr>
                    <td><span class="btn b_white popupCloseBtn TE se_cancel"><span class="b_screen"></span>Cancel</span></td>
                    <td><span id="autoFormationBtn" class="btn b_pink TE se_decide"><span class="b_screen"></span>OK</span></td>
                </tr>
            </table>
        </div>
    ` : `
        <div class="popupInner">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p id="popupInfoDetailTitle" class="popupTitle">Auto Team</p>
            <div class="popupTextArea">
                <div class="autoText">Select what kind of Team you'd like.</div>
                <div class="typeBar">
                    <p>Type of Team</p>
                </div>
                <div id="autoFormationStatusWrap" class="filterWrap flexBox">
                    <div class="se_tabs status TE on" data-status-sort="attack">
                        <span class="checkBox"></span>Offensive
                    </div>
                    <div class="se_tabs status TE" data-status-sort="defense">
                        <span class="checkBox"></span>Defensive
                    </div>
                    <div class="se_tabs status TE" data-status-sort="hp">
                        <span class="checkBox"></span>Balanced
                    </div>
                </div>
            </div>
            <table class="popupBtnArea" width="400" border="0" cellspacing="0" cellpadding="0">
                <tr>
                    <td><span class="btn b_white popupCloseBtn TE se_cancel"><span class="b_screen"></span>Cancel</span></td>
                    <td><span id="autoFormationBtn" class="btn b_pink TE se_decide"><span class="b_screen"></span>OK</span></td>
                </tr>
            </table>
        </div>
    `;

    const pop = openFormationPopup({
        popupType: 'typeA',
        extraClass: 'autoFormationPop',
        innerHtml,
    });
    if (!pop) return;

    const allBtn = pop.el.querySelector('#autoFilterAtt');
    const attEls = pop.el.querySelectorAll('#autoFormationAttWrap .attribute');

    allBtn?.addEventListener('click', () => {
        if (!allBtn.classList.contains('on')) {
            allBtn.classList.add('on');
            attEls.forEach((a) => a.classList.remove('on'));
        }
    });

    attEls.forEach((attEl) => {
        attEl.addEventListener('click', () => {
            if (attEl.classList.contains('on')) {
                attEl.classList.remove('on');
            } else {
                allBtn?.classList.remove('on');
                attEl.classList.add('on');
            }
        });
    });

    pop.el.querySelectorAll('#autoFormationStatusWrap .status').forEach((btn) => {
        btn.addEventListener('click', () => {
            pop.el.querySelector('#autoFormationStatusWrap .status.on')?.classList.remove('on');
            btn.classList.add('on');
        });
    });

    pop.el.querySelector('#autoFormationBtn')?.addEventListener('click', () => {
        let attributes = ['ALL'];
        if (!isSupport) {
            if (allBtn?.classList.contains('on')) {
                attributes = ['ALL'];
            } else {
                attributes = Array.from(pop.el.querySelectorAll('#autoFormationAttWrap .attribute.on'))
                    .map((a) => a.dataset.typeFilter)
                    .filter(Boolean);
                if (attributes.length === 0) {
                    openNoticeTypeCPopup('Auto', 'You must select at least one Element.', 'OK');
                    return;
                }
                const attSet = new Set(attributes);
                const hasMatch = formationData.cards.some((c) => attSet.has(c.attributeId));
                if (!hasMatch) {
                    openNoticeTypeCPopup('Auto', 'You do not have a Magical Girl of the selected Element.', 'OK');
                    return;
                }
            }
        }
        const selectedType = pop.el.querySelector('#autoFormationStatusWrap .status.on')?.dataset.statusSort || 'attack';
        const result = buildAutoDeck(deckCatType, getActiveSheet(), {
            attributes,
            type: selectedType,
        }, formationData);
        workingDeck.slots = result.slots;
        if (!isSupport) workingDeck.leaderPos = result.leaderPos;
        ensureValidLeader();
        renderDeckView();
        pop.close();
    });
}

function openDissolvePopup() {
    memoriaEquipMode = false;
    renderDeckView();
    const pop = openFormationPopup({
        popupType: 'typeC',
        extraClass: 'deckConfirmPop teamRemovePop',
        innerHtml: `
            <div class="popupInner">
                <span class="closeDefault se_cancel popupCloseBtn TE"></span>
                <p id="popupInfoDetailTitle" class="popupTitle">Dissolve Team</p>
                <div class="popupTextArea">
                    <div>Are you sure you want to dissolve ${escapeHtml(workingDeck.name)}?<br>※All equipped Memoria will be unequipped.</div>
                </div>
                <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                    <tr>
                        <td><span class="cancelBtn se_cancel popupCloseBtn btn TE b_white"><span class="b_screen"></span>Cancel</span></td>
                        <td><span class="decideBtn se_decide btn b_pink TE"><span class="b_screen"></span>OK</span></td>
                    </tr>
                </table>
            </div>
        `,
    });
    if (!pop) return;
    pop.el.querySelector('.decideBtn')?.addEventListener('click', () => {
        workingDeck.slots = {};
        ensureValidLeader();
        closeCharaDrawer();
        renderDeckView();
        pop.close();
    });
}

function navigateToMemoriaScreen(route, pos, slotIdx = 0) {
    const returnHash = deckCatType === 'quest' ? '#/DeckFormation' : `#/DeckFormation/${deckCatType}`;
    setPendingFormationSession({
        deckCatType,
        returnHash,
        workingDeck,
        savedDeck,
        pos: Number(pos),
        slotIdx: Number(slotIdx),
        restoreMemoriaMode: true,
    });
    window.location.hash = route;
}

function saveCurrentDeck() {
    if (!formationState || !workingDeck) return false;
    const filledCount = Object.values(workingDeck.slots || {}).filter((s) => s?.charaId).length;
    if ((deckCatType === 'support' || deckCatType === 'arena') && filledCount === 0) {
        openNoticeTypeCPopup('Form Error', 'Enter 1 or more characters.', 'OK');
        return false;
    }
    formationState.decks[String(workingDeck.deckType)] = cloneDeck(workingDeck);
    if (deckCatType === 'quest') {
        formationState.activeQuestDeckType = workingDeck.deckType;
    }
    saveFormationState(formationState);
    try {
        if (deckCatType === 'support') recordMissionProgress('SAVE_SUPPORT_DECK', 1);
        const hasEquip = Object.values(workingDeck.slots || {}).some((s) => Array.isArray(s?.memoria) && s.memoria.some(Boolean));
        if (hasEquip) recordMissionProgress('EQUIPMENT_PIECE', 1);
    } catch {}
    savedDeck = cloneDeck(workingDeck);
    renderDeckView();
    return true;
}

// === Event Binding ===

function bindDeckFormationEvents() {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('DeckFormation');
    if (!root) return;

    // Horizontal drag scroll for #deckCharaListScrollWrap
    const charaScroll = document.getElementById('deckCharaListScrollWrap');
    if (charaScroll) {
        let dragging = false;
        let startX = 0;
        let startScroll = 0;
        charaScroll.addEventListener('pointerdown', (e) => {
            if (e.button !== 0) return;
            dragging = true;
            startX = e.clientX;
            startScroll = charaScroll.scrollLeft;
        }, { signal });
        window.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const scale = window.cameraContainer?.scale?.x || 1;
            const dx = (e.clientX - startX) / scale;
            if (Math.abs(dx) > 6) markDragScroll();
            charaScroll.scrollLeft = startScroll - dx;
        }, { signal });
        const stopDrag = () => { dragging = false; };
        window.addEventListener('pointerup', stopDrag, { signal });
        window.addEventListener('pointercancel', stopDrag, { signal });
    }

    // Long-press for CharaDetailPopup or MemoriaDetailPopup
    const cancelLongPress = () => {
        if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = null;
        }
    };

    root.addEventListener('pointerdown', (e) => {
        longPressFired = false;
        cancelLongPress();

        const memEl = e.target.closest('#deckViewWrap .memoriaWrap .equiped[data-pieceid]');
        if (memEl) {
            const pid = Number(memEl.dataset.pieceid);
            longPressTimer = setTimeout(() => {
                longPressFired = true;
                openMemoriaDetailById(pid);
            }, 450);
            return;
        }

        const partEl = e.target.closest('#deckViewWrap .deckParts.on');
        if (partEl && !e.target.closest('.epSetBtn') && !e.target.closest('.memoriaWrap')) {
            const cid = Number(partEl.dataset.charaid);
            if (cid) {
                longPressTimer = setTimeout(() => {
                    longPressFired = true;
                    openCharaDetailPopup(cid);
                }, 450);
            }
        }
    }, { signal });

    window.addEventListener('pointerup', cancelLongPress, { signal });
    window.addEventListener('pointercancel', cancelLongPress, { signal });
    window.addEventListener('pointermove', (e) => {
        if (longPressTimer && (Math.abs(e.movementX) > 6 || Math.abs(e.movementY) > 6)) {
            cancelLongPress();
        }
    }, { signal });

    // Delegated clicks inside #DeckFormation
    root.addEventListener('click', (e) => {
        if (longPressFired) {
            longPressFired = false;
            return;
        }

        // Leader toggle button
        const epBtn = e.target.closest('.epSetBtn[data-pos]');
        if (epBtn) {
            e.stopPropagation();
            const pos = Number(epBtn.dataset.pos);
            if (workingDeck.slots[String(pos)]?.charaId) {
                if (workingDeck.leaderPos !== pos) startSe(1008);
                workingDeck.leaderPos = pos;
                renderDeckView();
            }
            return;
        }

        // Memoria Set button click -> official #/MemoriaSetEquip screen
        const memSetBtn = e.target.closest('#deckViewWrap .memoriaWrap .memoriaSetEquipBtn[data-pos]');
        if (memSetBtn && memoriaEquipMode) {
            e.stopPropagation();
            navigateToMemoriaScreen('#/MemoriaSetEquip', Number(memSetBtn.dataset.pos), 0);
            return;
        }

        // Memoria equip slot click -> official #/MemoriaEquip screen
        const memSlot = e.target.closest('#deckViewWrap .memoriaWrap span[data-slot]');
        if (memSlot && memoriaEquipMode) {
            e.stopPropagation();
            startSe(1002);
            const pos = Number(memSlot.dataset.pos);
            const slotIdx = Number(memSlot.dataset.slot);
            navigateToMemoriaScreen('#/MemoriaEquip', pos, slotIdx);
            return;
        }

        // Deck slot click (open unit drawer or swap slots)
        const partEl = e.target.closest('#deckViewWrap .deckParts[data-posindex]');
        if (partEl && !memoriaEquipMode && !subMode) {
            startSe(1002);
            const pos = Number(partEl.dataset.posindex);
            if (selectedPos != null) {
                if (Number(selectedPos) === pos) {
                    closeCharaDrawer();
                } else if (deckCatType === 'support') {
                    openCharaDrawer(pos);
                } else {
                    swapDeckSlots(selectedPos, pos);
                }
            } else {
                openCharaDrawer(pos);
            }
            return;
        }

        // Chara drawer item click
        const charaLi = e.target.closest('#deckCharaListElms li.userCharaIcon[data-charaid]');
        if (charaLi) {
            if (isDragScrollActive()) return;
            assignOrSwapChara(Number(charaLi.dataset.charaid));
            return;
        }

        // Chara drawer sort / order / filter
        if (e.target.closest('#DeckFormationCharaList .orderBtn')) {
            sortAsc = !sortAsc;
            renderCharaDrawer();
            return;
        }
        if (e.target.closest('#deckCharaSortBtn')) {
            sortIdx = (sortIdx + 1) % SORT_MODES.length;
            renderCharaDrawer();
            return;
        }
        if (e.target.closest('#deckCharaFilterBtn')) {
            openCharaFilterPopup(filterPrm, (nextPrm) => {
                filterPrm = Array.isArray(nextPrm) ? nextPrm : ['', '', '', '', ''];
                renderCharaDrawer();
            });
            return;
        }

        // Deck header controls (Quest mode)
        if (e.target.closest('#deckViewWrap .deckName') && !subMode && selectedPos == null) {
            openRenamePopup();
            return;
        }
        if (e.target.closest('#deckViewWrap .deckChangeArrow.arrowL') && !isDirty()) {
            const idx = QUEST_DECK_TYPES.indexOf(workingDeck.deckType);
            const prevIdx = (idx - 1 + QUEST_DECK_TYPES.length) % QUEST_DECK_TYPES.length;
            switchQuestDeck(QUEST_DECK_TYPES[prevIdx]);
            return;
        }
        if (e.target.closest('#deckViewWrap .deckChangeArrow.arrowR') && !isDirty()) {
            const idx = QUEST_DECK_TYPES.indexOf(workingDeck.deckType);
            const nextIdx = (idx + 1) % QUEST_DECK_TYPES.length;
            switchQuestDeck(QUEST_DECK_TYPES[nextIdx]);
            return;
        }
        if (e.target.closest('#deckViewWrap .deckChangeModeBtn') && !isDirty()) {
            enterDeckSelectMode(false);
            return;
        }

        // Auto-form & Preview buttons
        if (e.target.closest('#autoFormationPopBtn')) {
            openAutoFormationPopup();
            return;
        }
        if (e.target.closest('#previewBtn')) {
            enterPreviewMode();
            return;
        }
        if (e.target.closest('#previewCloseBtn')) {
            exitPreviewMode();
            return;
        }

        // Footer default buttons
        if (e.target.closest('#pieceEquipBtn')) {
            closeCharaDrawer();
            memoriaEquipMode = !memoriaEquipMode;
            renderDeckView();
            return;
        }
        if (e.target.closest('#formationSheetChangeBtn') && deckCatType !== 'support') {
            enterFormationSelectMode();
            return;
        }
        if (e.target.closest('#dispModeChangeBtn')) {
            if (memoriaEquipMode) {
                memoriaEquipMode = false;
            } else {
                displayModeIdx = (displayModeIdx + 1) % DISPLAY_MODES.length;
            }
            renderDeckView();
            return;
        }
        if (e.target.closest('#deckCopyModeBtn') && deckCatType === 'quest') {
            enterDeckSelectMode(true);
            return;
        }
        if (e.target.closest('#deckRemovePopBtn')) {
            openDissolvePopup();
            return;
        }
        if (e.target.closest('#mainBtn:not(.off)')) {
            saveCurrentDeck();
            return;
        }

        // Formation Sheet Selector buttons
        const sheetEl = e.target.closest('#formationSheetListInner .list[data-sheetid]');
        if (sheetEl) {
            applyFormationSheet(Number(sheetEl.dataset.sheetid));
            return;
        }
        if (e.target.closest('#formationDetailBtn')) {
            toggleFormationDetail();
            return;
        }
        if (e.target.closest('#formationSheetDecideBtn')) {
            exitFormationSelectMode();
            return;
        }

        // Deck Switcher / Import grid
        if (e.target.closest('#deckCancelBtn')) {
            exitDeckSelectMode();
            return;
        }
        const deckCell = e.target.closest('#deckSelectList .deckSelectDetail[data-decktype]');
        if (deckCell) {
            const dt = Number(deckCell.dataset.decktype);
            if (subMode === 'deckCopy') {
                if (dt === Number(workingDeck.deckType) || deckCell.classList.contains('off')) return;
                const src = formationState.decks[String(dt)];
                if (src) {
                    const keepName = workingDeck.name;
                    const keepType = workingDeck.deckType;
                    workingDeck = cloneDeck(src);
                    workingDeck.deckType = keepType;
                    workingDeck.name = keepName;
                    ensureValidLeader();
                    exitDeckSelectMode();
                    renderDeckView();
                    openNoticeTypeCPopup(
                        'Copy',
                        `<span class="c_pink">${escapeHtml(src.name)}</span> has been copied to <span class="c_pink">${escapeHtml(keepName)}</span>.<br><br><span class="c_red">Tap the OK Button on the next page<br>to save changes.</span>`,
                        'OK'
                    );
                }
            } else if (subMode === 'deckChange') {
                exitDeckSelectMode();
                switchQuestDeck(dt);
            }
            return;
        }

        // Clicking empty background closes chara drawer if open
        if (selectedPos != null && !e.target.closest('#DeckFormationCharaList')) {
            closeCharaDrawer();
        }
    }, { signal });
}

// === Lifecycle ===

export function handleDeckFormationBack() {
    if (subMode === 'preview') {
        exitPreviewMode();
        return true;
    }
    if (subMode === 'formation') {
        exitFormationSelectMode();
        return true;
    }
    if (subMode === 'deckChange' || subMode === 'deckCopy') {
        exitDeckSelectMode();
        return true;
    }
    if (selectedPos != null) {
        closeCharaDrawer();
        return true;
    }
    if (isDirty()) {
        const pop = openFormationPopup({
            popupType: 'typeC',
            extraClass: 'deckConfirmPop',
            canClose: false,
            innerHtml: `
                <div class="popupInner">
                    <p id="popupInfoDetailTitle" class="popupTitle">Change Team</p>
                    <div class="popupTextArea">
                        <div>The Team has been updated.</div>
                    </div>
                    <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                        <tr>
                            <td><span class="cancelBtn se_cancel popupCloseBtn btn TE b_white"><span class="b_screen"></span>Cancel</span></td>
                            <td><span class="decideBtn se_decide btn b_pink TE"><span class="b_screen"></span>Save</span></td>
                        </tr>
                    </table>
                </div>
            `,
        });
        if (pop) {
            pop.el.querySelector('.popupCloseBtn')?.addEventListener('click', () => {
                workingDeck = cloneDeck(savedDeck);
                pop.close();
                window.location.hash = '#/FormationTop';
            });
            pop.el.querySelector('.decideBtn')?.addEventListener('click', () => {
                const ok = saveCurrentDeck();
                pop.close();
                if (ok) window.location.hash = '#/FormationTop';
            });
        }
        return true;
    }
    return false;
}

export async function enterDeckFormation({ category = 'quest', onReadyChrome, onBeforeReveal } = {}) {
    deckActive = true;
    const token = ++requestToken;

    deckCatType = (category === 'support' || category === 'arena') ? category : 'quest';
    displayModeIdx = 0;
    memoriaEquipMode = false;
    selectedPos = null;
    subMode = null;
    formationDetailOpen = false;

    const [data, , nativeBase] = await Promise.all([
        loadFormationData(),
        loadMemoriaCatalogData().catch(() => null),
        getImageNativeBase().catch(() => ''),
        preloadBg(FORMATION_BG).catch(() => {}),
    ]);
    if (token !== requestToken || !deckActive) return;

    formationData = data;
    imgBase = nativeBase;
    formationState = loadFormationState();

    const pending = getPendingFormationSession();
    if (pending && pending.deckCatType === deckCatType && pending.workingDeck && pending.savedDeck) {
        savedDeck = pending.savedDeck;
        workingDeck = pending.workingDeck;
        memoriaEquipMode = Boolean(pending.restoreMemoriaMode);
        clearPendingFormationSession();
    } else {
        clearPendingFormationSession();
        const targetDeckType = deckCatType === 'support'
            ? DECK_TYPE_SUPPORT
            : (deckCatType === 'arena' ? DECK_TYPE_ARENA : formationState.activeQuestDeckType);
        const initialDeck = formationState.decks[String(targetDeckType)] || formationState.decks['11'];
        savedDeck = cloneDeck(initialDeck);
        workingDeck = cloneDeck(initialDeck);
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    // Ensure clean DOM state
    const root = document.getElementById('DeckFormation');
    root?.classList.remove('formation', 'deckChange', 'deckCopy', 'preview');
    const detailPanel = document.getElementById('formationDetail');
    if (detailPanel) {
        detailPanel.classList.remove('disp');
        detailPanel.innerHTML = '';
    }
    document.getElementById('formationSheetListOuter')?.classList.remove('hide');
    document.getElementById('deckSelectWrap')?.classList.add('noneDisp');
    document.getElementById('DeckFormationCharaList')?.classList.remove('open');
    document.querySelector('#deckFooter .btns.default')?.classList.remove('noneDisp');
    document.querySelector('#deckFooter .btns.fs')?.classList.add('noneDisp');
    document.querySelector('#deckFooter .btns.preview')?.classList.add('noneDisp');

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();
    document.getElementById('globalMenu')?.classList.add('deckFormationActive');

    await changeBg(FORMATION_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !deckActive) return;

    renderDeckView();
    bindDeckFormationEvents();
    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveDeckFormation() {
    deckActive = false;
    requestToken++;
    stopFormationPreview();
    setChromeHidden(false);
    document.getElementById('globalMenu')?.classList.remove('deckFormationActive');
    document.querySelector('#globalMenu #status')?.classList.remove('noneDisp');
    if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    }
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}
