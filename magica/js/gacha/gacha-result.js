// magica/js/gacha/gacha-result.js — Fate Weave Results (#/GachaResult) screen controller
// Mirrors official NA EN GachaResult.html / GachaResult.js.

import { magicaUrl } from '../paths.js';
import { changeBg, getImageNativeBase } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import {
    loadGachaCatalog,
    loadGachaState,
    getLastDrawSession,
    resolveKindPayment,
    performGachaDraw,
} from './gacha-store.js';
import { bindInspectInteraction, closeInspectPopups } from './gacha-inspect.js';

const RESULT_BG = Object.freeze({ id: 'web:web_0017', dir: 'web', file: 'web_0017.ExportJson' });

let boundOnce = false;
let activeSession = null;
let nativeBase = '';

function getRoot() {
    return document.getElementById('GachaResult');
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function buildResultCardHtml(item, idx) {
    const isNewCls = item.isNew ? ' on' : '';
    const isDupChara = item.type === 'CARD' && !item.isNew && item.charaId;
    const itemWrapHtml = isDupChara
        ? `<div class="itemWrap on"><img src="${nativeBase}/chara/chara_${item.charaId}_h.png" alt=""></div>`
        : '<div class="itemWrap"></div>';

    let frameHtml = '';
    let imgSrc = '';
    let itemCls = '';

    if (item.type === 'CARD') {
        const attrLower = String(item.attributeId || 'void').toLowerCase();
        const rankLower = String(item.rarity || 'RANK_2').toLowerCase();
        const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_${attrLower}_${rankLower}.png`);
        frameHtml = `<div class="cardFrame ${escapeHtml(item.rarity || '')} ${escapeHtml(item.attributeId || '')}" style="background-image:url('${frameUrl}')"></div>`;
        imgSrc = `${nativeBase}/card/image/card_${item.cardId}_c.png`;
    } else if (item.type === 'PIECE') {
        imgSrc = `${nativeBase}/memoria/memoria_${item.pieceId}_c.png`;
    } else {
        const rankN = Math.max(1, Math.min(5, Number(item.rankNum) || 2));
        const frameUrl = `${nativeBase}/item/frame/item_gem_frame0${rankN}.png`;
        frameHtml = `<div class="itemFrame" style="background-image:url('${frameUrl}')"></div>`;
        imgSrc = magicaUrl(`resource/image_web/item/main/${String(item.itemId || '').toLowerCase()}.png`);
        itemCls = ' item';
    }

    return `
        <div class="cardChild se_decide" data-result-idx="${idx}" style="cursor:pointer;" title="${escapeHtml(item.displayName || '')}">
            <div class="newMark${isNewCls}"></div>
            ${itemWrapHtml}
            ${frameHtml}
            <div class="typeWrap ${escapeHtml(item.type || 'ITEM')}"></div>
            <img class="resultImage${itemCls}" src="${imgSrc}" alt="${escapeHtml(item.displayName || '')}">
        </div>
    `;
}

function renderResult(session) {
    const root = getRoot();
    if (!root || !session) return;

    const list = session.gachaAnimation?.gachaResultList || [];
    const cardWrap = root.querySelector('#cardWrap');
    if (cardWrap) {
        cardWrap.className = list.length === 1 ? 'cardOne' : '';
        cardWrap.innerHTML = list.map(buildResultCardHtml).join('');
    }

    const state = loadGachaState();
    const charaNums = root.querySelector('#hasMagicGirlNum .nums');
    const memNums = root.querySelector('#hasMemoriaNum .nums');
    if (charaNums) charaNums.textContent = String((state.ownedCharaIds || []).length);
    if (memNums) memNums.textContent = `${(state.ownedPieceIds || []).length}/400`;

    const pityWrap = root.querySelector('#gachaGroupCountWrap');
    const pitySpan = root.querySelector('#gachaGroupCountWrap p span');
    const isNormal = session.schedule?.gachaType === 'NORMAL';
    if (pityWrap && pitySpan) {
        if (!isNormal && session.pityCount != null) {
            pityWrap.style.display = '';
            pitySpan.textContent = `${session.pityCount}/100`;
        } else {
            pityWrap.style.display = 'none';
        }
    }

    const onceMoreBtn = root.querySelector('#onceMore');
    if (onceMoreBtn) {
        const payment = resolveKindPayment(state, session.schedule, session.kind);
        onceMoreBtn.style.display = (!payment.dailyExhausted && payment.canAfford) ? '' : 'none';
    }
}

function bindEventsOnce() {
    if (boundOnce) return;
    const root = getRoot();
    if (!root) return;
    boundOnce = true;

    const cardWrap = root.querySelector('#cardWrap');
    if (cardWrap) {
        bindInspectInteraction(cardWrap, '.cardChild[data-result-idx]', (el) => {
            const idx = Number(el.dataset.resultIdx);
            return activeSession?.gachaAnimation?.gachaResultList?.[idx] || null;
        }, { nativeBase });
    }

    root.querySelector('#backLinkBtn')?.addEventListener('click', () => {
        const schedId = activeSession?.schedule?.id;
        window.location.hash = schedId ? `#/GachaTop/${schedId}` : '#/GachaTop';
    });

    root.querySelector('#onceMore')?.addEventListener('click', async () => {
        if (!activeSession) return;
        const catalog = await loadGachaCatalog();
        const state = loadGachaState();
        const payment = resolveKindPayment(state, activeSession.schedule, activeSession.kind);
        if (payment.dailyExhausted || !payment.canAfford) return;
        try {
            const res = performGachaDraw(catalog, activeSession.schedule, activeSession.kind);
            if (res && res.ok) window.location.hash = '#/GachaAnimation';
        } catch (err) {
            console.error('[gacha-result] Draw again failed:', err);
        }
    });
}

export async function enterGachaResult() {
    bindEventsOnce();
    activeSession = getLastDrawSession();
    if (!activeSession) {
        window.location.hash = '#/GachaTop';
        return;
    }

    await Promise.all([
        changeBg(RESULT_BG),
        getImageNativeBase().then((b) => { nativeBase = b; }),
    ]);

    const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
    setCommittedHomeBg(savedBg);
    startBgm(savedBg.bgmFile, { autoplay: true, crossfadeMs: 300 }).catch(() =>
        startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true, crossfadeMs: 300 }).catch(() => {})
    );
    renderResult(activeSession);
}

export function leaveGachaResult() {
    closeInspectPopups();
}
