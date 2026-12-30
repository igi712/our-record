// magica/js/memoria/memoria-set-list.js — 20 Memoria Sets (#/MemoriaSetList) linked to owned Memoria instances.

import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { isDragScrollActive, markDragScroll } from '../engine/common-events.js';
import { openMemoriaDetail } from '../memoria-collection.js';
import {
    loadFormationData,
    loadMemoriaSets,
    saveMemoriaSets,
    setPendingFormationSession,
} from '../formation/formation-store.js';
import { MEMORIA_BG, getSettingBgm } from './memoria-top.js';
import {
    loadMemoriaCatalogData,
    resolveMemoriaRef,
    setMemoriaProtect,
} from './memoria-store.js';
import { ensureMemoriaPopupArea, scaleMemoriaPopupInner } from './memoria-filter.js';

let setListAbort = null;
let setListActive = false;
let requestToken = 0;
let imgBase = '';
let formationData = null;
let sets = [];

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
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

function renderSets() {
    const inner = document.querySelector('#MemoriaSetList #scrollInner');
    if (!inner || !formationData) return;

    let html = '';
    for (let idx = 0; idx < sets.length; idx++) {
        const s = sets[idx];
        const numDisp = String(s.setNum).padStart(2, '0');
        let hp = 0;
        let atk = 0;
        let def = 0;
        let count = 0;

        html += `<div class="setWrap commonFrame3" data-setidx="${idx}">`;
        html += `<div class="nameWrap">`;
        html += `<div class="setNum ts_gold">#${numDisp}</div>`;
        html += `<div class="name ts_gold">${escapeHtml(s.name)}</div>`;
        html += `<div class="nameChangeBtn TE se_decide" data-rename-idx="${idx}"></div>`;
        html += `</div>`;

        html += `<div class="memoriaWrap">`;
        for (let i = 0; i < 4; i++) {
            const ref = s.pieces?.[i];
            const inst = ref ? resolveMemoriaRef(ref, formationData.memoriaMap) : null;
            if (inst?.piece) {
                count++;
                hp += Number(inst.hp) || 0;
                atk += Number(inst.attack) || 0;
                def += Number(inst.defense) || 0;
                const iconUrl = imgBase ? `${imgBase}/memoria/memoria_${inst.pieceId}_s.png` : '';
                html += `<div class="memoria equip" data-piece-ref="${escapeHtml(String(ref))}" data-framenum="${i}">`;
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

        html += `<div class="memoriaSetBtn btn TE se_decide b_pink" data-edit-idx="${idx}">Edit Set</div>`;
        html += `</div>`;
    }
    inner.innerHTML = html;
}

function openSetRenamePopup(idx) {
    const target = sets[idx];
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
        saveMemoriaSets(sets);
        renderSets();
        close();
    });
    input?.focus();
}

function bindEvents() {
    if (setListAbort) setListAbort.abort();
    setListAbort = new AbortController();
    const { signal } = setListAbort;

    const root = document.getElementById('MemoriaSetList');
    if (!root) return;

    attachVerticalDragScroll(root.querySelector('#scrollOuter'), signal);

    root.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;

        const renameBtn = e.target.closest('.nameChangeBtn[data-rename-idx]');
        if (renameBtn) {
            e.preventDefault();
            openSetRenamePopup(Number(renameBtn.dataset.renameIdx));
            return;
        }

        const editBtn = e.target.closest('.memoriaSetBtn[data-edit-idx]');
        if (editBtn) {
            e.preventDefault();
            const idx = Number(editBtn.dataset.editIdx);
            const targetSet = sets[idx];
            if (!targetSet) return;
            setPendingFormationSession({
                pieceSetMode: true,
                setIndex: idx,
                setNum: targetSet.setNum,
                setName: targetSet.name,
                pieces: [0, 1, 2, 3].map((i) => targetSet.pieces?.[i] || null),
                slotIdx: 0,
                returnHash: '#/MemoriaSetList',
            });
            window.location.hash = '#/MemoriaEquip';
            return;
        }

        const memSlot = e.target.closest('.memoria.equip[data-piece-ref]');
        if (memSlot) {
            e.preventDefault();
            const rawRef = memSlot.dataset.pieceRef;
            const ref = /^\d+$/.test(rawRef) ? Number(rawRef) : rawRef;
            const inst = resolveMemoriaRef(ref, formationData?.memoriaMap);
            if (inst?.piece) {
                openMemoriaDetail(inst.piece, imgBase, {
                    userPiece: inst.isOwned ? inst : null,
                    showActionButtons: inst.isOwned,
                    onToggleProtect: inst.isOwned ? (nextProtect) => {
                        setMemoriaProtect(inst.id, nextProtect);
                    } : null,
                });
            }
        }
    }, { signal });
}

export async function enterMemoriaSetList({ onReadyChrome, onBeforeReveal } = {}) {
    setListActive = true;
    const token = ++requestToken;

    const [data, , resolvedBase] = await Promise.all([
        loadFormationData().catch(() => null),
        loadMemoriaCatalogData().catch(() => null),
        getImageNativeBase().catch(() => ''),
        preloadBg(MEMORIA_BG).catch(() => {}),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !setListActive) return;

    formationData = data;
    imgBase = resolvedBase || '';
    sets = loadMemoriaSets();

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(MEMORIA_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !setListActive) return;

    renderSets();
    bindEvents();
    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveMemoriaSetList() {
    setListActive = false;
    requestToken++;
    if (setListAbort) {
        setListAbort.abort();
        setListAbort = null;
    }
    const root = document.getElementById('MemoriaSetList');
    if (root) root.style.display = 'none';
}
