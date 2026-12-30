// magica/js/memoria/memoria-compose.js — Enhance & Ascend (#/MemoriaCompose/compose, #/MemoriaCompose/limitbreak) with JP Item Tab & Skills.

import { magicaUrl } from '../paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm, startSe } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openMemoriaDetail } from '../memoria-collection.js';
import { recordMissionProgress } from '../mission/mission-store.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from '../story/story-loader.js';
import { MEMORIA_BG, getSettingBgm } from './memoria-top.js';
import {
    STOCK_CAPACITY,
    EX_ARR,
    COMPOSE_ITEMS,
    loadMemoriaCatalogData,
    getEnrichedMemoriaList,
    getEnrichedMemoriaById,
    getPendingComposeTarget,
    setPendingComposeTarget,
    getRiche,
    getComposeCost,
    getComposeExp,
    getComposeItemCount,
    getComposeItemPieceModel,
    getComposeItemExp,
    getPieceSkill,
    getGaugePercent,
    getNextExp,
    getMaxLevel,
    simulateCompose,
    executeMemoriaCompose,
    setMemoriaProtect,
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
    openMemoriaFilterPopup,
    openMemoriaConfirmPopup,
    openEquippedCautionPopup,
} from './memoria-filter.js';
import {
    preloadMemoriaComposeAnimation,
    playMemoriaComposeAnimation,
    stopMemoriaComposeAnimation,
} from './memoria-compose-animation.js';

const SORT_BUCKET = 'UserMemoriaList_composelist';

let composeAbort = null;
let composeActive = false;
let requestToken = 0;
let composeMode = 'compose'; // 'compose' | 'limitbreak'
let activeTab = 'memoria';   // 'memoria' | 'item'
let imgBase = '';
let pref = null;
let targetId = null;
let selectedMaterialIds = []; // committed Memoria materials on #mainWrap
let draftMaterialIds = [];    // working Memoria materials inside #cardListWrap
let selectedItemCounts = {};  // { MEMORIA_CIRCUIT: n, ... }
let materialSelectOpen = false;
let longPressTimer = null;
let longPressFired = false;
let busyAnimating = false;

function getModeItemIds() {
    return composeMode === 'limitbreak'
        ? ['OVER_LIMITTER', 'OVER_LIMITTER_CORE']
        : ['MEMORIA_CIRCUIT', 'MEMORIA_CIRCUIT_CORE'];
}

function resetItemCounts() {
    selectedItemCounts = {
        MEMORIA_CIRCUIT: 0,
        MEMORIA_CIRCUIT_CORE: 0,
        OVER_LIMITTER: 0,
        OVER_LIMITTER_CORE: 0,
    };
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

function getTargetItem() {
    if (!targetId) return null;
    return getEnrichedMemoriaById(targetId);
}

function getMaterialItemsFromIds(ids) {
    const all = getEnrichedMemoriaList({ storage: 0 });
    const byId = new Map(all.map((m) => [m.id, m]));
    return ids.map((id) => byId.get(id)).filter(Boolean);
}

function getExpandedSelectedItemModels() {
    const models = [];
    for (const itemId of getModeItemIds()) {
        const qty = Math.max(0, Math.min(getComposeItemCount(itemId), Number(selectedItemCounts[itemId]) || 0));
        selectedItemCounts[itemId] = qty;
        if (qty <= 0) continue;
        const model = getComposeItemPieceModel(itemId);
        if (!model) continue;
        for (let i = 0; i < qty; i++) models.push(model);
    }
    return models;
}

function getMaxUsableItemCount(itemId, target) {
    const spec = COMPOSE_ITEMS[itemId];
    if (!spec || !target) return 0;
    const owned = getComposeItemCount(itemId);
    if (owned <= 0) return 0;
    const curSelect = selectedItemCounts[itemId] || 0;

    if (composeMode === 'limitbreak') {
        if (target.lbCount >= 4 || target.piece?.rank !== spec.rank) return 0;
        const otherSelected = getModeItemIds()
            .filter((id) => id !== itemId)
            .reduce((acc, id) => acc + (selectedItemCounts[id] || 0), 0);
        const cap = Math.max(0, 4 - target.lbCount - otherSelected);
        return Math.min(owned, cap);
    }

    if (target.level >= target.maxLevel) return 0;
    const curModels = getExpandedSelectedItemModels();
    const curExp = getComposeExp(curModels);
    const itemExp = getComposeItemExp(itemId);
    const targetTotalNeeded = (EX_ARR[target.maxLevel - 1] || 0) - ((EX_ARR[target.level - 1] || 0) + (target.experience || 0) + curExp);
    const extraAllowed = targetTotalNeeded > 0 && itemExp > 0 ? Math.ceil(targetTotalNeeded / itemExp) : 0;
    return Math.min(owned, curSelect + extraAllowed);
}

function buildStatusHtml(data, { piece = null, isAfter = false, beforeData = null } = {}) {
    const isMaxLv = data.level >= data.maxLevel;
    const pct = getGaugePercent(data.experience, data.level, data.maxLevel);
    const barW = Math.min(174, Math.floor((pct / 100) * 174));
    const nextTxt = isMaxLv ? 'MAX' : String(getNextExp(data.experience, data.level, data.maxLevel));

    const lvUp = isAfter && beforeData && data.level > beforeData.level;
    const maxLvUp = isAfter && beforeData && data.maxLevel > beforeData.maxLevel;
    const hpUp = isAfter && beforeData && data.hp > beforeData.hp;
    const atkUp = isAfter && beforeData && data.attack > beforeData.attack;
    const defUp = isAfter && beforeData && data.defense > beforeData.defense;
    const skillUp = isAfter && beforeData && beforeData.lbCount < 4 && data.lbCount >= 4;

    const sk = getPieceSkill(piece, data.lbCount);
    const skillIconHtml = sk?.groupId != null && imgBase
        ? `<img class="skillImage" src="${imgBase}/art/icon_skill_${sk.groupId}.png" alt="">`
        : '';
    const skillName = sk?.name || '';

    return `
      <p class="lvWrap"><span class="lv${lvUp ? ' c_red' : ''}">${data.level}</span>/<span class="maxLv${maxLvUp ? ' c_red' : ''}">${data.maxLevel}</span></p>
      <p class="expWrap"><span class="exp" style="width:${barW}px"></span></p>
      <ul class="lbCount_3 thisLb${Math.min(4, data.lbCount || 0)}">
        <li class="statuslb1"></li>
        <li class="statuslb2"></li>
        <li class="statuslb3"></li>
        <li class="statuslb4"></li>
      </ul>
      <p class="nextLvWrap"><span class="c_gold">NEXT</span>&nbsp;<span class="nextExp">${nextTxt}</span></p>
      <p class="HP"><span class="statusTitle">HP</span><span class="statusHP${hpUp ? ' c_red' : ''}">${data.hp}</span></p>
      <p class="ATK"><span class="statusTitle">ATK</span><span class="statusATK${atkUp ? ' c_red' : ''}">${data.attack}</span></p>
      <p class="DEF"><span class="statusTitle">DEF</span><span class="statusDEF${defUp ? ' c_red' : ''}">${data.defense}</span></p>
      ${skillIconHtml}
      <p class="skill${skillUp ? ' c_red' : ''}">${skillName}</p>
      ${isAfter ? `<div class="statusLvupIcon${lvUp ? ' show' : ''}"></div>` : ''}
    `;
}

function renderItemControls(root, target) {
    const container = root.querySelector('#useItem2');
    if (!container) return;

    const itemIds = getModeItemIds();
    const frag = document.createDocumentFragment();
    for (const itemId of itemIds) {
        const owned = getComposeItemCount(itemId);
        const curNum = Math.min(owned, selectedItemCounts[itemId] || 0);
        selectedItemCounts[itemId] = curNum;
        const maxUsable = getMaxUsableItemCount(itemId, target);

        const minusOff = curNum <= 0;
        const plusOff = curNum >= maxUsable;
        const maxOff = curNum >= maxUsable;

        const row = document.createElement('div');
        row.className = 'item';
        row.dataset.itemId = itemId;
        const iconUrl = magicaUrl(`resource/image_web/page/memoria/item/${itemId.toLowerCase()}.png`);
        row.innerHTML = `
          <img class="itemImg" src="${iconUrl}" alt="${COMPOSE_ITEMS[itemId]?.name || ''}">
          <div class="minusBtn TE se_decide${minusOff ? ' off' : ''}" data-type="minus"><span class="b_screen"></span></div>
          <div class="plusBtn TE se_decide${plusOff ? ' off' : ''}" data-type="plus"><span class="b_screen"></span></div>
          <div class="amountNums">
            <span class="selectNum">${curNum}</span>/<span class="maxNum">${owned}</span>
          </div>
          <div class="sb_gold_02 se_decide TE maxBtn${maxOff ? ' off' : ''}" data-type="max"><span class="b_screen"></span>MAX</div>
        `;
        frag.appendChild(row);
    }
    container.innerHTML = '';
    container.appendChild(frag);
}

function renderMainView() {
    const root = document.getElementById('MemoriaComposeTop');
    if (!root) return;

    const isLb = composeMode === 'limitbreak';
    root.classList.toggle('composeMode', !isLb);
    root.classList.toggle('limitbreakMode', isLb);

    const titleEl = root.querySelector('#statusWrap .statusTitle');
    if (titleEl) titleEl.textContent = isLb ? 'Ascend Memoria' : 'Enhance Memoria';

    // Sync active tab UI
    root.querySelectorAll('#itemTab li').forEach((li) => {
        li.classList.toggle('current', li.dataset.type === activeTab);
    });
    root.querySelectorAll('#mainWrap .useItemWrap').forEach((wrap) => {
        wrap.classList.toggle('current', wrap.dataset.type === activeTab);
    });
    const itemWrapText = root.querySelector('#mainWrap .useItemWrap[data-type="item"] .useItemText');
    if (itemWrapText) {
        itemWrapText.textContent = isLb
            ? 'Use items to ascend this Memoria.'
            : 'Use items to enhance this Memoria.';
    }

    const target = getTargetItem();
    if (!target) return;

    // Render base card art
    const targetCardEl = root.querySelector('#targetCard');
    if (targetCardEl) {
        const primaryUrl = target.piece?.enCardImg
            ? `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/memoria/memoria_${target.pieceId}_c.png`
            : `${imgBase}/memoria/memoria_${target.pieceId}_c.png`;
        const fallbackUrl = `${imgBase}/memoria/memoria_${target.pieceId}_c.png`;
        targetCardEl.innerHTML = `<img class="targetMemoria" src="${primaryUrl}" alt="">`;
        const imgEl = targetCardEl.querySelector('img');
        if (imgEl && primaryUrl !== fallbackUrl) {
            imgEl.onerror = () => {
                imgEl.onerror = null;
                imgEl.src = fallbackUrl;
            };
        }
    }

    // Re-validate committed materials
    const memMaterials = getMaterialItemsFromIds(selectedMaterialIds);
    selectedMaterialIds = memMaterials.map((m) => m.id);
    const activeMaterials = activeTab === 'item' ? getExpandedSelectedItemModels() : memMaterials;

    // Before / After status
    const beforeEl = root.querySelector('#beforeStatus');
    const afterEl = root.querySelector('#afterStatus');
    if (beforeEl) beforeEl.innerHTML = buildStatusHtml(target, { piece: target.piece });
    if (afterEl) {
        if (activeMaterials.length > 0) {
            const sim = simulateCompose(target, activeMaterials, 1);
            afterEl.innerHTML = buildStatusHtml(sim, { piece: target.piece, isAfter: true, beforeData: target });
        } else {
            afterEl.innerHTML = '';
        }
    }

    // Render 10-slot (or 4-slot) Memoria material tray
    const slots = root.querySelectorAll('#useItem li');
    slots.forEach((li, idx) => {
        const mat = memMaterials[idx];
        if (!mat) {
            li.innerHTML = '';
            return;
        }
        const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${mat.pieceId}_s.png` : '';
        li.innerHTML = `
          <img class="materialIcon" src="${iconUrl}" alt="">
          <p class="iconLbWrap iconLbCount${mat.lbCount}">
            <span class="lb1"></span><span class="lb2"></span><span class="lb3"></span><span class="lb4"></span>
          </p>
        `;
    });

    // Render item controls
    renderItemControls(root, target);

    // Update CC Needed / CC
    const cost = getComposeCost(target, activeMaterials.length);
    const costEl = root.querySelector('#info_costRicheTop');
    const hasEl = root.querySelector('#info_hasRicheTop');
    if (costEl) costEl.textContent = String(cost);
    if (hasEl) hasEl.textContent = String(getRiche());
}

function renderMaterialSelectView() {
    const root = document.getElementById('MemoriaComposeTop');
    if (!root || !pref) return;

    const target = getTargetItem();
    if (!target) return;

    const isLb = composeMode === 'limitbreak';
    const allStock = getEnrichedMemoriaList({ storage: 0 });
    const draftSet = new Set(draftMaterialIds);
    const draftMaterials = allStock.filter((m) => draftSet.has(m.id));
    draftMaterialIds = draftMaterials.map((m) => m.id);

    const countEl = root.querySelector('#info_memoriaCount');
    const capEl = root.querySelector('#info_memoriaCapacity');
    const selEl = root.querySelector('#info_selectCount');
    if (countEl) countEl.textContent = String(allStock.length);
    if (capEl) capEl.textContent = String(STOCK_CAPACITY);
    if (selEl) selEl.textContent = String(draftMaterials.length);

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

    const frame = root.querySelector('#cardWrapFrame');
    const sizeBtn = root.querySelector('#sizeChange');
    const sizeCls = MEMORIA_SIZE_MODES[pref.sizeIdx] || '';
    if (frame) {
        frame.classList.remove('smaller', 'smallest');
        if (sizeCls) frame.classList.add(sizeCls);
    }
    if (sizeBtn) {
        sizeBtn.classList.remove('smaller', 'smallest');
        if (sizeCls) sizeBtn.classList.add(sizeCls);
    }

    const sim = simulateCompose(target, draftMaterials, 1);
    const gainedExp = getComposeExp(draftMaterials);
    const cost = getComposeCost(target, draftMaterials.length);

    const needRicheEl = root.querySelector('#info_needRiche');
    const hasRicheEl = root.querySelector('#info_hasRiche');
    if (needRicheEl) needRicheEl.textContent = String(cost);
    if (hasRicheEl) hasRicheEl.textContent = String(getRiche());

    let reachMax = false;
    if (isLb) {
        const afterLb = Math.min(4, target.lbCount + draftMaterials.length);
        const afterMaxLv = getMaxLevel(target.piece?.rank, afterLb);
        const afterLvEl = root.querySelector('#limitAfterLv');
        const afterMaxLvEl = root.querySelector('#limitAfterMaxLv');
        const miniLb = root.querySelector('#miniLbWrap');
        const lbLvUpIcon = root.querySelector('#getLimitBreak .lvUpIcon');

        if (afterLvEl) {
            afterLvEl.textContent = String(sim.level);
            afterLvEl.className = sim.level > target.level ? 'c_red' : 'c_purple';
        }
        if (afterMaxLvEl) {
            afterMaxLvEl.textContent = String(afterMaxLv);
            afterMaxLvEl.className = afterLb > target.lbCount ? 'c_red' : 'c_purple';
        }
        if (miniLb) miniLb.className = `thisLb${afterLb}`;
        if (lbLvUpIcon) lbLvUpIcon.classList.toggle('show', sim.level > target.level);
        reachMax = afterLb >= 4;
    } else {
        const getExpEl = root.querySelector('#info_getExp');
        const needExpEl = root.querySelector('#info_needExp');
        const lvUpIcon = root.querySelector('#needExp .lvUpIcon');
        const nextReq = target.level >= target.maxLevel ? 0 : getNextExp(target.experience, target.level, target.maxLevel);
        if (getExpEl) getExpEl.textContent = String(gainedExp);
        if (needExpEl) needExpEl.textContent = target.level >= target.maxLevel ? 'MAX' : String(nextReq);
        if (lvUpIcon) lvUpIcon.classList.toggle('show', sim.level > target.level);
        reachMax = sim.level >= target.maxLevel || draftMaterials.length >= 10;
    }

    const candidates = allStock.filter((item) => {
        if (item.id === target.id) return true;
        if (draftSet.has(item.id)) return true;
        const kind = item.piece?.pieceKind;
        if (isLb) {
            if (kind === 'LIMIT_BREAK') return item.piece?.rank === target.piece?.rank;
            return Number(item.pieceId) === Number(target.pieceId);
        }
        if (Number(item.pieceId) === Number(target.pieceId)) return false;
        if (kind === 'LIMIT_BREAK') return false;
        return matchesMemoriaFilter(item, pref);
    });
    const sorted = sortMemoriaList(candidates, pref);

    const cardWrap = root.querySelector('#cardWrap');
    if (!cardWrap) return;
    cardWrap.className = `scrollInner ${pref.sortKey}${reachMax ? ' reachMaxLevel' : ''}`;

    if (sorted.length === 0) {
        cardWrap.innerHTML = '<div class="emptyNotice">No material Memoria available.</div>';
        return;
    }

    const frag = document.createDocumentFragment();
    for (const item of sorted) {
        const p = document.createElement('p');
        const classes = ['userMemoriaIcon'];
        if (item.id === target.id) classes.push('select');
        if (draftSet.has(item.id)) classes.push('materialSelect');
        if (item.protect) classes.push('protected');
        if (item.equipFlag) classes.push('equiped');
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
    cardWrap.innerHTML = '';
    cardWrap.appendChild(frag);
}

function setComposeGlowActive(active) {
    const root = document.getElementById('MemoriaComposeTop');
    if (!root) return;
    root.querySelector('#memoriaComposePopupCurtain')?.classList.toggle('on', active);
    root.querySelector('#memoriaComposeGlowArea')?.classList.toggle('on', active);
}

function openMaterialSelect() {
    const root = document.getElementById('MemoriaComposeTop');
    if (!root) return;
    materialSelectOpen = true;
    draftMaterialIds = [...selectedMaterialIds];
    const mainWrap = root.querySelector('#mainWrap');
    const cardListWrap = root.querySelector('#cardListWrap');
    if (mainWrap) mainWrap.style.display = 'none';
    if (cardListWrap) cardListWrap.style.display = 'block';
    renderMaterialSelectView();
}

function closeMaterialSelect({ commit = false } = {}) {
    const root = document.getElementById('MemoriaComposeTop');
    if (!root) return;
    if (commit) {
        selectedMaterialIds = [...draftMaterialIds];
    }
    materialSelectOpen = false;
    const mainWrap = root.querySelector('#mainWrap');
    const cardListWrap = root.querySelector('#cardListWrap');
    if (cardListWrap) cardListWrap.style.display = 'none';
    if (mainWrap) mainWrap.style.display = 'block';
    renderMainView();
}

export function handleMemoriaComposeBack() {
    if (materialSelectOpen) {
        closeMaterialSelect({ commit: false });
        return true;
    }
    return false;
}

export function getMemoriaComposeBackHash() {
    return composeMode === 'limitbreak' ? '#/MemoriaList/limitbreak' : '#/MemoriaList/compose';
}

function runComposeFlow() {
    if (busyAnimating) return;
    const target = getTargetItem();
    const isLb = composeMode === 'limitbreak';
    const title = isLb ? 'Ascend Memoria' : 'Enhance Memoria';
    if (!target) {
        openMemoriaConfirmPopup({ title, html: 'No Target is Selected', decideText: null, cancelText: 'Close' });
        return;
    }

    const usingItems = activeTab === 'item';
    let materialCount = 0;
    let bodyHtml = '';

    if (usingItems) {
        const chosenItems = getModeItemIds()
            .map((id) => ({ itemId: id, num: Math.max(0, Number(selectedItemCounts[id]) || 0) }))
            .filter((x) => x.num > 0);
        materialCount = chosenItems.reduce((acc, x) => acc + x.num, 0);
        if (materialCount === 0) {
            openMemoriaConfirmPopup({ title, html: 'No Items Selected', decideText: null, cancelText: 'Close' });
            return;
        }
        const itemBoxes = chosenItems.map((x) => {
            const iconUrl = magicaUrl(`resource/image_web/page/memoria/item/${x.itemId.toLowerCase()}.png`);
            return `<div class="useItem"><p class="selectNum">${x.num}</p><img src="${iconUrl}" alt=""></div>`;
        }).join('');
        bodyHtml = `<p>Are you sure you want to ${isLb ? 'Ascend' : 'Enhance'} Memoria?</p>
                    <div id="memoriaPopItemArray">${itemBoxes}</div>`;
    } else {
        const materials = getMaterialItemsFromIds(selectedMaterialIds);
        materialCount = materials.length;
        if (materialCount === 0) {
            openMemoriaConfirmPopup({ title, html: 'No Materials Selected', decideText: null, cancelText: 'Close' });
            return;
        }
        const maxThumb = isLb ? 4 : 10;
        const rarityAlert = !isLb && materials.some((m) => ['RANK_3', 'RANK_4', 'RANK_5'].includes(m.piece?.rank));
        const thumbsHtml = Array.from({ length: maxThumb }, (_, idx) => {
            const m = materials[idx];
            if (!m) return '<li></li>';
            const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${m.pieceId}_s.png` : '';
            return `<li><img src="${iconUrl}" alt=""></li>`;
        }).join('');
        bodyHtml = `<p>Are you sure you want to ${isLb ? 'Ascend' : 'Enhance'} Memoria?</p>
                    ${rarityAlert ? '<p class="c_red">Includes a ★ 3 or Higher Memoria.</p>' : ''}
                    <ul id="memoriaPopCardArray">${thumbsHtml}</ul>`;
    }

    const cost = getComposeCost(target, materialCount);
    if (cost > getRiche()) {
        openMemoriaConfirmPopup({ title, html: 'Insufficient Curse Chips.', decideText: null, cancelText: 'Close' });
        return;
    }

    setComposeGlowActive(true);
    openMemoriaConfirmPopup({
        title,
        html: bodyHtml,
        decideText: isLb ? 'Ascend' : 'Enhance',
        decideSe: 'se_kettei02',
        cancelText: 'Cancel',
        onClose: () => setComposeGlowActive(false),
        onDecide: async () => {
            busyAnimating = true;
            let res;
            if (usingItems) {
                const counts = {};
                for (const id of getModeItemIds()) {
                    const q = Math.max(0, Number(selectedItemCounts[id]) || 0);
                    if (q > 0) counts[id] = q;
                }
                res = executeMemoriaCompose(target.id, counts, composeMode, { isItem: true });
            } else {
                res = executeMemoriaCompose(target.id, [...selectedMaterialIds], composeMode, { isItem: false });
            }
            if (!res.ok) {
                busyAnimating = false;
                return;
            }
            if (!isLb) {
                try { recordMissionProgress('COMPOSE_PIECE', 1); } catch {}
            }
            selectedMaterialIds = [];
            draftMaterialIds = [];
            resetItemCounts();

            await playMemoriaComposeAnimation(res, imgBase).catch((err) => {
                console.warn('[memoria-compose] Animation failed:', err);
            });
            busyAnimating = false;
            if (!composeActive) return;

            const updated = getTargetItem();
            if (!updated) {
                window.location.hash = getMemoriaComposeBackHash();
                return;
            }
            if ((composeMode === 'compose' && updated.level >= updated.maxLevel)
                || (composeMode === 'limitbreak' && updated.lbCount >= 4)) {
                window.location.hash = getMemoriaComposeBackHash();
                return;
            }
            renderMainView();
        },
    });
}

function bindEvents() {
    if (composeAbort) composeAbort.abort();
    composeAbort = new AbortController();
    const { signal } = composeAbort;

    const root = document.getElementById('MemoriaComposeTop');
    if (!root) return;

    attachVerticalDragScroll(root.querySelector('#scrollMain'), signal);

    root.addEventListener('pointerdown', (e) => {
        const card = e.target.closest('#cardWrap .userMemoriaIcon[data-user-piece-id]');
        if (!card || e.button !== 0) return;
        longPressFired = false;
        clearTimeout(longPressTimer);
        const uid = card.dataset.userPieceId;
        longPressTimer = setTimeout(() => {
            if (isDragScrollActive()) return;
            longPressFired = true;
            const item = getEnrichedMemoriaById(uid);
            if (item?.piece) {
                openMemoriaDetail(item.piece, imgBase, {
                    userPiece: item,
                    showActionButtons: false,
                    onToggleProtect: (nextProtect) => {
                        setMemoriaProtect(item.id, nextProtect);
                        if (nextProtect) {
                            draftMaterialIds = draftMaterialIds.filter((id) => id !== item.id);
                        }
                        renderMaterialSelectView();
                    },
                });
            }
        }, 480);
    }, { signal });

    const cancelLp = () => {
        clearTimeout(longPressTimer);
        longPressTimer = null;
    };
    window.addEventListener('pointerup', cancelLp, { signal });
    window.addEventListener('pointercancel', cancelLp, { signal });
    window.addEventListener('pointermove', () => {
        if (isDragScrollActive()) cancelLp();
    }, { signal });

    root.addEventListener('click', (e) => {
        if (isDragScrollActive() || busyAnimating) return;

        // Main screen interactions
        if (!materialSelectOpen) {
            const tabLi = e.target.closest('#itemTab li[data-type]');
            if (tabLi) {
                e.preventDefault();
                const nextTab = tabLi.dataset.type === 'item' ? 'item' : 'memoria';
                if (nextTab !== activeTab) {
                    activeTab = nextTab;
                    selectedMaterialIds = [];
                    draftMaterialIds = [];
                    resetItemCounts();
                    renderMainView();
                }
                return;
            }

            const itemBtn = e.target.closest('#useItem2 .item [data-type]:not(.off)');
            if (itemBtn) {
                e.preventDefault();
                const row = itemBtn.closest('.item[data-item-id]');
                const itemId = row?.dataset.itemId;
                const target = getTargetItem();
                if (!itemId || !target) return;
                const cur = selectedItemCounts[itemId] || 0;
                const maxUsable = getMaxUsableItemCount(itemId, target);
                const action = itemBtn.dataset.type;
                if (action === 'plus') {
                    selectedItemCounts[itemId] = Math.min(maxUsable, cur + 1);
                } else if (action === 'minus') {
                    selectedItemCounts[itemId] = Math.max(0, cur - 1);
                } else if (action === 'max') {
                    selectedItemCounts[itemId] = maxUsable;
                }
                renderMainView();
                return;
            }

            if (e.target.closest('#targetCard')) {
                e.preventDefault();
                window.location.hash = getMemoriaComposeBackHash();
                return;
            }
            if (e.target.closest('#useItem')) {
                e.preventDefault();
                openMaterialSelect();
                return;
            }
            if (e.target.closest('#runBtn')) {
                e.preventDefault();
                runComposeFlow();
                return;
            }
            return;
        }

        // Material select interactions
        if (e.target.closest('#useMaterialResetBtn')) {
            e.preventDefault();
            draftMaterialIds = [];
            renderMaterialSelectView();
            return;
        }

        if (e.target.closest('#selectCommonBtn')) {
            e.preventDefault();
            const target = getTargetItem();
            if (!target) return;
            const sortedStock = sortMemoriaList(getEnrichedMemoriaList({ storage: 0 }), pref);
            for (const rank of ['RANK_1', 'RANK_2']) {
                for (const item of sortedStock) {
                    if (draftMaterialIds.length >= 10) break;
                    const sim = simulateCompose(target, getMaterialItemsFromIds(draftMaterialIds), 1);
                    if (sim.level >= target.maxLevel) break;
                    if (item.id === target.id || item.protect || item.equipFlag) continue;
                    if (Number(item.pieceId) === Number(target.pieceId)) continue;
                    const kind = item.piece?.pieceKind;
                    if (kind === 'REINFORCEMENT' || kind === 'LIMIT_BREAK') continue;
                    if (item.piece?.rank !== rank) continue;
                    if (draftMaterialIds.includes(item.id)) continue;
                    if (!matchesMemoriaFilter(item, pref)) continue;
                    draftMaterialIds.push(item.id);
                }
            }
            renderMaterialSelectView();
            return;
        }

        if (e.target.closest('#sortBtn')) {
            e.preventDefault();
            const curIdx = MEMORIA_SORT_MODES.findIndex((m) => m.key === pref.sortKey);
            pref.sortKey = MEMORIA_SORT_MODES[(curIdx + 1) % MEMORIA_SORT_MODES.length].key;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderMaterialSelectView();
            return;
        }

        if (e.target.closest('#ascPanelMemoria li')) {
            e.preventDefault();
            pref.asc = !pref.asc;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderMaterialSelectView();
            return;
        }

        if (e.target.closest('#sortPopupMemoria')) {
            e.preventDefault();
            openMemoriaFilterPopup(pref, (nextFilters) => {
                Object.assign(pref, nextFilters);
                saveMemoriaSortPref(SORT_BUCKET, pref);
                renderMaterialSelectView();
            });
            return;
        }

        if (e.target.closest('#sizeChange')) {
            e.preventDefault();
            pref.sizeIdx = (pref.sizeIdx + 1) % MEMORIA_SIZE_MODES.length;
            saveMemoriaSortPref(SORT_BUCKET, pref);
            renderMaterialSelectView();
            return;
        }

        if (e.target.closest('#materialDecideBtn')) {
            e.preventDefault();
            const draftMats = getMaterialItemsFromIds(draftMaterialIds);
            const hasAscended = draftMats.some((m) => m.lbCount > 0);
            if (hasAscended) {
                openMemoriaConfirmPopup({
                    title: composeMode === 'limitbreak' ? 'Ascension' : 'Enhance Memoria',
                    html: 'An Ascended Memoria is selected. Are you sure?',
                    decideText: 'OK',
                    cancelText: 'Close',
                    onDecide: () => closeMaterialSelect({ commit: true }),
                });
            } else {
                closeMaterialSelect({ commit: true });
            }
            return;
        }

        const card = e.target.closest('#cardWrap .userMemoriaIcon[data-user-piece-id]');
        if (card) {
            e.preventDefault();
            if (longPressFired) {
                longPressFired = false;
                return;
            }
            const uid = card.dataset.userPieceId;
            const target = getTargetItem();
            if (!target || uid === target.id) return;

            const existingIdx = draftMaterialIds.indexOf(uid);
            if (existingIdx >= 0) {
                startSe(1002);
                draftMaterialIds.splice(existingIdx, 1);
                renderMaterialSelectView();
                return;
            }

            const item = getEnrichedMemoriaById(uid);
            if (!item || item.protect) return;

            if (composeMode === 'limitbreak') {
                if (target.lbCount + draftMaterialIds.length >= 4) return;
            } else {
                if (draftMaterialIds.length >= 10) return;
                const sim = simulateCompose(target, getMaterialItemsFromIds(draftMaterialIds), 1);
                if (sim.level >= target.maxLevel) return;
            }

            startSe(1002);
            if (item.equipFlag) {
                openEquippedCautionPopup({
                    reasonLine: 'Equipped Memoria cannot be used as Materials.',
                    equipDeck: item.equipDeck,
                    onUnequip: () => {
                        unequipMemoriaFromAllDecks(item.id, item.pieceId);
                        renderMaterialSelectView();
                    },
                });
                return;
            }

            draftMaterialIds.push(uid);
            renderMaterialSelectView();
        }
    }, { signal });
}

export async function enterMemoriaCompose({ mode = 'compose', onReadyChrome, onBeforeReveal } = {}) {
    composeActive = true;
    const token = ++requestToken;
    composeMode = mode === 'limitbreak' ? 'limitbreak' : 'compose';
    activeTab = 'memoria';
    materialSelectOpen = false;
    selectedMaterialIds = [];
    draftMaterialIds = [];
    resetItemCounts();
    pref = loadMemoriaSortPref(SORT_BUCKET);

    const [, resolvedBase] = await Promise.all([
        loadMemoriaCatalogData().catch(() => null),
        getImageNativeBase().catch(() => ''),
        preloadBg(MEMORIA_BG).catch(() => {}),
        preloadMemoriaComposeAnimation().catch(() => null),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !composeActive) return;
    imgBase = resolvedBase || '';

    targetId = getPendingComposeTarget();
    let target = targetId ? getEnrichedMemoriaById(targetId) : null;
    if (!target || target.archive > 0) {
        const stock = getEnrichedMemoriaList({ storage: 0 });
        target = composeMode === 'limitbreak'
            ? stock.find((m) => m.canLB && m.lbCount < 4)
            : stock.find((m) => m.level < m.maxLevel);
        if (!target) {
            window.location.hash = getMemoriaComposeBackHash();
            return;
        }
        targetId = target.id;
        setPendingComposeTarget(targetId);
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    const root = document.getElementById('MemoriaComposeTop');
    if (root) {
        const mainWrap = root.querySelector('#mainWrap');
        const cardListWrap = root.querySelector('#cardListWrap');
        if (mainWrap) mainWrap.style.display = 'block';
        if (cardListWrap) cardListWrap.style.display = 'none';
    }

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(MEMORIA_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !composeActive) return;

    renderMainView();
    bindEvents();
    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveMemoriaCompose() {
    composeActive = false;
    requestToken++;
    busyAnimating = false;
    setComposeGlowActive(false);
    stopMemoriaComposeAnimation();
    clearTimeout(longPressTimer);
    longPressTimer = null;
    if (composeAbort) {
        composeAbort.abort();
        composeAbort = null;
    }
    const root = document.getElementById('MemoriaComposeTop');
    if (root) root.style.display = 'none';
}
