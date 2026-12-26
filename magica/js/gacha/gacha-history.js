// magica/js/gacha/gacha-history.js — Fate Weave History (#/GachaHistory) screen controller
// Mirrors official NA EN GachaHistory.js + GachaHistoryPageView.js + GachaHistoryPartsView.js.

import { magicaUrl } from '../paths.js';
import { changeBg, preloadBg, getImageNativeBase } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import { loadGachaCatalog, loadGachaState } from './gacha-store.js';
import { bindInspectInteraction, closeInspectPopups } from './gacha-inspect.js';

const HISTORY_BG = 'bg/web/web_common.ExportJson';

let active = false;
let nativeBase = '';
let catalog = null;
let activePopupEl = null;
let resizeBound = false;

function getRoot() {
    return document.getElementById('GachaHistory');
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatHistoryDate(iso) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function syncPopupAreaBounds(area) {
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (!area || !camera || !vp) return;
    const scale = camera.scale?.x ?? 1;
    area.style.left = `${camera.x}px`;
    area.style.top = `${camera.y}px`;
    area.style.width = `${vp.viewW * scale}px`;
    area.style.height = `${vp.viewH * scale}px`;
}

function closeResultPopup() {
    closeInspectPopups();
    if (activePopupEl) {
        activePopupEl.remove();
        activePopupEl = null;
    }
    document.getElementById('gachaHistoryCurtain')?.remove();
}

function openResultPopup(entry, title) {
    closeResultPopup();
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        document.body.appendChild(area);
    }
    syncPopupAreaBounds(area);

    const curtain = document.createElement('div');
    curtain.id = 'gachaHistoryCurtain';
    curtain.className = 'popupCurtain';
    curtain.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:9990;pointer-events:auto;';
    curtain.addEventListener('click', closeResultPopup);
    area.appendChild(curtain);

    const list = entry.results || [];
    const singleCls = list.length === 1 ? ' single' : '';
    const cardsHtml = list.map((txt, idx) => {
        let frameHtml = '';
        let itemFlag = '';
        let imgSrc = '';
        if (txt.type === 'CARD') {
            const attrLower = String(txt.attributeId || 'void').toLowerCase();
            const rankLower = String(txt.rarity || 'RANK_2').toLowerCase();
            const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_${attrLower}_${rankLower}.png`);
            frameHtml = `<div class="cardFrame ${escapeHtml(txt.rarity || '')} ${escapeHtml(txt.attributeId || '')}" style="background-image:url('${frameUrl}')"></div>`;
            imgSrc = `${nativeBase}/card/image/card_${txt.cardId}_c.png`;
        } else if (txt.type === 'PIECE') {
            imgSrc = `${nativeBase}/memoria/memoria_${txt.pieceId}_c.png`;
        } else {
            const rankN = Number(String(txt.rarity || 'RANK_2').split('_')[1]) || 2;
            const frameUrl = `${nativeBase}/item/frame/item_gem_frame0${rankN}.png`;
            frameHtml = `<div class="itemFrame" style="background-image:url('${frameUrl}')"></div>`;
            itemFlag = 'item';
            imgSrc = magicaUrl(`resource/image_web/item/main/${String(txt.itemId || '').toLowerCase()}.png`);
        }
        return `
            <div class="partsWrap se_decide" data-result-idx="${idx}" style="cursor:pointer;" title="${escapeHtml(txt.displayName || '')}">
                ${frameHtml}
                <div class="typeWrap ${escapeHtml(txt.type || 'ITEM')}"></div>
                <img class="resultImage ${itemFlag}" src="${imgSrc}" alt="${escapeHtml(txt.displayName || '')}">
            </div>
        `;
    }).join('');

    const pop = document.createElement('div');
    pop.className = 'popupContent typeB gachaHistoryResultPop show';
    pop.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:10000;pointer-events:none;';
    pop.innerHTML = `
        <div class="popupInner" style="pointer-events:auto;">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p id="popupInfoDetailTitle" class="popupTitle common_title">${escapeHtml(title)}</p>
            <div class="popupTextArea gachaResultWrap${singleCls}">
                ${cardsHtml}
            </div>
            <p class="popCaution">※Destiny Gems and Tickets will not be displayed in results.</p>
        </div>
    `;

    const scale = window.cameraContainer?.scale?.x ?? 1;
    const inner = pop.querySelector('.popupInner');
    if (inner) inner.style.transform = `scale(${scale})`;

    pop.querySelector('.popupCloseBtn')?.addEventListener('click', closeResultPopup);
    const resultWrap = pop.querySelector('.gachaResultWrap');
    bindInspectInteraction(resultWrap, '.partsWrap[data-result-idx]', (el) => {
        const idx = Number(el.dataset.resultIdx);
        return list[idx] || null;
    }, { nativeBase });
    area.appendChild(pop);
    activePopupEl = pop;
}

function renderHistoryList() {
    const root = getRoot();
    if (!root) return;

    const state = loadGachaState();
    const list = state.history || [];
    const cntEl = root.querySelector('#gachaCnt');
    if (cntEl) cntEl.textContent = String(list.length);

    const inner = root.querySelector('#gachaInner');
    if (!inner) return;

    if (list.length === 0) {
        inner.innerHTML = '<p class="gachaNoItem">There is no Fate Weave history.</p>';
        return;
    }

    const schedById = new Map();
    for (const s of catalog?.schedules || []) {
        schedById.set(Number(s.id), s);
    }

    inner.innerHTML = '';
    const frag = document.createDocumentFragment();

    for (const entry of list) {
        const sched = schedById.get(Number(entry.scheduleId)) || null;
        const displayTitle = entry.scheduleName || sched?.name || 'Fate Weave';
        let bannerImg = '';
        if (sched?.imageBanner) {
            const smallSrc = magicaUrl(`resource/image_web/gacha/${sched.imageBanner}_s.png`);
            const fallbackSrc = magicaUrl(`resource/image_web/gacha/${sched.imageBanner}.png`);
            bannerImg = `<img class="gachaBanner" src="${smallSrc}" onerror="if(!this.dataset.fb){this.dataset.fb='1';this.src='${fallbackSrc}';}" alt="">`;
        }

        const row = document.createElement('div');
        row.className = 'gacha commonFrame4';
        row.innerHTML = `
            <div class="wrap">
                <p class="gachaDate c_gold">${escapeHtml(formatHistoryDate(entry.timestamp))}</p>
                <p class="gachaName c_purple">${escapeHtml(displayTitle)}</p>
                ${bannerImg}
                <div class="gachaResultBtn btn TE se_decide b_white"><span class="b_screen"></span>View</div>
            </div>
        `;
        row.querySelector('.gachaResultBtn')?.addEventListener('click', () => {
            openResultPopup(entry, displayTitle);
        });
        frag.appendChild(row);
    }

    inner.appendChild(frag);
}

export async function enterGachaHistory() {
    active = true;
    if (!resizeBound) {
        resizeBound = true;
        window.addEventListener('mrv2:viewportChange', () => {
            const area = document.getElementById('popupArea');
            if (area && activePopupEl) {
                syncPopupAreaBounds(area);
                const scale = window.cameraContainer?.scale?.x ?? 1;
                const inner = activePopupEl.querySelector('.popupInner');
                if (inner) inner.style.transform = `scale(${scale})`;
            }
        });
    }

    const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
    setCommittedHomeBg(savedBg);

    await Promise.all([
        preloadBg(HISTORY_BG).catch(() => {}),
        startBgm(savedBg.bgmFile, { autoplay: true }).catch(() =>
            startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true }).catch(() => {})
        ),
        loadGachaCatalog().then((c) => { catalog = c; }),
        getImageNativeBase().then((b) => { nativeBase = b; }),
    ]);
    if (!active) return;

    await changeBg(HISTORY_BG, { visible: true, autoplay: true, crossfadeMs: 200 }).catch(() => {});
    if (!active) return;

    renderHistoryList();
}

export function leaveGachaHistory() {
    active = false;
    closeResultPopup();
}
