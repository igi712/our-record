// magica/js/gacha/gacha-top.js — Fate Weave (#/GachaTop) screen controller
// Mirrors official NA EN GachaTopView2.js + GachaBtnView.js + GachaProbability / Selectable popups.

import { magicaUrl } from '../paths.js';
import { CocosStudioArmature, loadCocosStudioAssets } from '../../../lib/cocos-to-pixi.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm, startSe } from '../engine/audio.js';
import { showMiniChara, hideMiniChara } from '../engine/mini-chara.js';
import { clearStageModels, stopVoice } from '../engine/l2d-stage.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import {
    loadGachaCatalog,
    loadGachaState,
    refillSimulatorCurrency,
    getSelectedPickupCardId,
    resolveKindPayment,
    getAllSelectableCards,
    getScheduleRateTables,
    performGachaDraw,
} from './gacha-store.js';
import { bindInspectInteraction, closeInspectPopups } from './gacha-inspect.js';

const GACHA_TOP_BG = Object.freeze({ id: 'web:web_0002', dir: 'web', file: 'web_0002.jpg' });
const NORMAL_MEMORIA_MARKER_URL = magicaUrl('resource/image_native/effect/web_ef_unit_marker/web_ef_unit_marker.ExportJson');
const SWIPE_THRESHOLD_PX = 250;

const BADGE_FILE_MAP = Object.freeze({
    '1day': 'badge_1day_available',
    '1time': 'badge_1time_available',
    free: 'badge_free',
});

let active = false;
let requestToken = 0;
let catalog = null;
let nativeBase = '';
let currentScheduleIdx = 0;
let dispCharaDataList = [];
let dispCharaIndex = 0;
let miniCharaTimer = null;
let normalMemoriaTimer = null;
let normalMemoriaToken = 0;
let normalMemoriaAssetsPromise = null;
let normalMemoriaLayer = null;
let normalMemoriaCircleArm = null;
let normalMemoriaCardArm = null;
let normalMemoriaTick = null;
let normalMemoriaCardTex = null;
let boundOnce = false;
let dragStartX = null;
let activePopupEl = null;

function getRoot() {
    return document.getElementById('GachaTop');
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function cardLargeUrl(cardId) {
    return `${nativeBase}/card/image/card_${cardId}_l.png`;
}

function cardFaceUrl(cardId) {
    return magicaUrl(`resource/image_native/card/image/card_${cardId}_f.png`);
}

function memoriaSquareUrl(pieceId) {
    return `${nativeBase}/memoria/memoria_${pieceId}_s.png`;
}

function gachaBannerUrl(name) {
    return magicaUrl(`resource/image_web/gacha/${name}.png`);
}

function getCurrentSchedule() {
    if (!catalog || !catalog.schedules.length) return null;
    return catalog.schedules[currentScheduleIdx] || catalog.schedules[0];
}

function clearMiniTimer() {
    if (miniCharaTimer) {
        clearTimeout(miniCharaTimer);
        miniCharaTimer = null;
    }
}

function getNormalMemoriaPos() {
    const viewH = window.VIEWPORT?.viewH || 576;
    // GachaTopView2.js: x = 640, y_cocos = bodyHeight/2 + 80 => y_pixi = viewH/2 - 80
    // DisplayNormalGachaTop::play: circle at (x, y_cocos - 150) => y_pixi = cardY + 150, scale = 0.25
    return { x: 640, cardY: viewH / 2 - 80, circleY: viewH / 2 + 70 };
}

function loadNormalMemoriaAssets() {
    if (!normalMemoriaAssetsPromise) {
        normalMemoriaAssetsPromise = loadCocosStudioAssets(NORMAL_MEMORIA_MARKER_URL).catch((err) => {
            normalMemoriaAssetsPromise = null;
            throw err;
        });
    }
    return normalMemoriaAssetsPromise;
}

function loadCardTexture(url) {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(PIXI.Texture.from(img));
        img.onerror = () => resolve(null);
        img.src = url;
    });
}

function stopNormalGachaMemoria() {
    normalMemoriaToken++;
    if (normalMemoriaTimer) {
        clearTimeout(normalMemoriaTimer);
        normalMemoriaTimer = null;
    }
    if (normalMemoriaTick && window.app?.ticker) {
        window.app.ticker.remove(normalMemoriaTick);
    }
    normalMemoriaTick = null;
    if (normalMemoriaCircleArm) {
        try { normalMemoriaCircleArm.destroy({ children: true }); } catch {}
        normalMemoriaCircleArm = null;
    }
    if (normalMemoriaCardArm) {
        try { normalMemoriaCardArm.destroy({ children: true }); } catch {}
        normalMemoriaCardArm = null;
    }
    if (normalMemoriaCardTex) {
        try { normalMemoriaCardTex.destroy(true); } catch {}
        normalMemoriaCardTex = null;
    }
    if (normalMemoriaLayer) {
        if (normalMemoriaLayer.parent) normalMemoriaLayer.parent.removeChild(normalMemoriaLayer);
        try { normalMemoriaLayer.destroy({ children: true }); } catch {}
        normalMemoriaLayer = null;
    }
}

function startNormalGachaMemoria(schedule) {
    stopNormalGachaMemoria();
    if (!active || !schedule || schedule.gachaType !== 'NORMAL') return;

    const pool = [
        ...(catalog?.pools?.normalMemoria?.RANK_3 || []),
        ...(catalog?.pools?.normalMemoria?.RANK_2 || []),
    ];
    const pieceIds = pool.slice(0, 10).map((m) => m.pieceId).filter(Boolean);
    if (!pieceIds.length) return;

    const token = ++normalMemoriaToken;
    normalMemoriaTimer = setTimeout(async () => {
        normalMemoriaTimer = null;
        if (!active || token !== normalMemoriaToken || !window.cameraContainer) return;

        let assets;
        try {
            assets = await loadNormalMemoriaAssets();
        } catch {
            return;
        }
        if (!active || token !== normalMemoriaToken || !window.cameraContainer) return;

        let pieceIdx = 0;
        const firstTex = await loadCardTexture(`${nativeBase}/memoria/memoria_${pieceIds[0]}_c.png`);
        if (!active || token !== normalMemoriaToken || !window.cameraContainer) {
            if (firstTex) try { firstTex.destroy(true); } catch {}
            return;
        }

        const layer = new PIXI.Container();
        const maskIdx = window.cameraMask ? window.cameraContainer.children.indexOf(window.cameraMask) : -1;
        if (maskIdx >= 0) window.cameraContainer.addChildAt(layer, maskIdx);
        else window.cameraContainer.addChild(layer);
        normalMemoriaLayer = layer;

        const pos = getNormalMemoriaPos();

        const circleArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        circleArm.position.set(pos.x, pos.circleY);
        circleArm.scale.set(1, 0.25);
        circleArm.alpha = 0;
        circleArm.play('player_marker_02', true);
        layer.addChild(circleArm);
        normalMemoriaCircleArm = circleArm;

        const cardArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        cardArm.position.set(pos.x, pos.cardY);
        cardArm.alpha = 0;
        if (firstTex) {
            normalMemoriaCardTex = firstTex;
            cardArm.setBoneDisplayTexture('front', firstTex, 0);
        }
        cardArm.onMovementEvent = async (type, movName) => {
            if (!active || token !== normalMemoriaToken || type !== 'loopComplete' || movName !== 'card_rotation') return;
            pieceIdx = (pieceIdx + 1) % pieceIds.length;
            const nextTex = await loadCardTexture(`${nativeBase}/memoria/memoria_${pieceIds[pieceIdx]}_c.png`);
            if (!active || token !== normalMemoriaToken || !normalMemoriaCardArm || normalMemoriaCardArm.destroyed) {
                if (nextTex) try { nextTex.destroy(true); } catch {}
                return;
            }
            if (nextTex) {
                const prevTex = normalMemoriaCardTex;
                normalMemoriaCardTex = nextTex;
                normalMemoriaCardArm.setBoneDisplayTexture('front', nextTex, 0);
                if (prevTex) try { prevTex.destroy(true); } catch {}
            }
        };
        cardArm.play('card_rotation', true);
        layer.addChild(cardArm);
        normalMemoriaCardArm = cardArm;

        normalMemoriaTick = (delta) => {
            if (!active || token !== normalMemoriaToken) return;
            const dt = delta / 60;
            if (circleArm && !circleArm.destroyed) {
                circleArm.update(dt);
                if (circleArm.alpha < 1) circleArm.alpha = Math.min(1, circleArm.alpha + dt / 0.25);
            }
            if (cardArm && !cardArm.destroyed) {
                cardArm.update(dt);
                if (cardArm.alpha < 1) cardArm.alpha = Math.min(1, cardArm.alpha + dt / 0.25);
            }
        };
        window.app?.ticker?.add(normalMemoriaTick);
    }, 500);
}

// ===== #popupArea helper (matches popups.js / item-list-top.js) =====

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

function ensurePopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        document.body.appendChild(area);
    }
    syncPopupAreaBounds(area);
    return area;
}

function closeGachaPopup() {
    closeInspectPopups();
    if (activePopupEl) {
        activePopupEl.remove();
        activePopupEl = null;
    }
    const curtain = document.getElementById('gachaPopupCurtain');
    if (curtain) curtain.remove();
}

function openGachaPopup({ popupType = 'typeA', exClass = '', title = '', bodyHtml = '', buttons = [] }) {
    closeGachaPopup();
    const area = ensurePopupArea();

    const curtain = document.createElement('div');
    curtain.id = 'gachaPopupCurtain';
    curtain.className = 'popupCurtain';
    curtain.style.cssText = 'position:absolute;inset:0;background:rgba(0,0,0,0.55);z-index:1000001;pointer-events:auto;';
    curtain.addEventListener('click', closeGachaPopup);
    area.appendChild(curtain);

    const scale = window.cameraContainer?.scale?.x ?? 1;
    const el = document.createElement('div');
    el.className = `popupContent ${popupType} ${exClass} open`.trim();
    el.style.zIndex = '1000002';

    const btnRow = buttons.length
        ? `<table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0"><tr>${buttons
            .map((b, i) => `<td><span class="btn TE ${b.cls || 'b_white'} ${b.se || 'se_decide'}" data-pop-btn="${i}">${escapeHtml(b.label)}</span></td>`)
            .join('')}</tr></table>`
        : '';

    el.innerHTML = `
        <div class="popupInner" style="transform: scale(${scale});">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p class="popupTitle common_title">${escapeHtml(title)}</p>
            <div class="popupTextArea">${bodyHtml}</div>
            ${btnRow}
        </div>
    `;

    el.querySelector('.popupCloseBtn')?.addEventListener('click', closeGachaPopup);
    buttons.forEach((b, i) => {
        el.querySelector(`[data-pop-btn="${i}"]`)?.addEventListener('click', () => {
            if (typeof b.onClick === 'function') b.onClick();
            else closeGachaPopup();
        });
    });

    area.appendChild(el);
    activePopupEl = el;
    return el;
}

// ===== SD Mini-Chara & Display Card Cycling (matches GachaTopView2.js) =====

function renderCharaDataPlate(card) {
    const root = getRoot();
    const el = root?.querySelector('#charaData');
    if (!el) return;
    if (!card) {
        el.classList.add('hide');
        el.innerHTML = '';
        return;
    }
    el.classList.remove('hide');
    el.innerHTML = `
        <div id="attribute"><span class="type_f ${escapeHtml(card.attributeId || 'VOID')}"></span></div>
        <div id="rare" class="${escapeHtml(card.rank || 'RANK_4')}">
            <span class="gachaRarity1"></span>
            <span class="gachaRarity2"></span>
            <span class="gachaRarity3"></span>
            <span class="gachaRarity4"></span>
            <span class="gachaRarity5"></span>
        </div>
        <div id="charaName" class="c_purple">${escapeHtml(card.name || '')}</div>
        <div id="charaTitle" class="c_purple">${escapeHtml(card.title || '')}</div>
    `;
}

function startSdChara(schedule) {
    clearMiniTimer();
    if (!active || !schedule || !dispCharaDataList.length) {
        hideMiniChara();
        return;
    }
    const card = dispCharaDataList[dispCharaIndex];
    if (!card || !card.miniCharaNo) {
        hideMiniChara();
        return;
    }
    const isPickupOrSelectable = schedule.gachaType.includes('SELECTABLE') || schedule.gachaType === 'PICKUP';
    // Original GachaTopView2.js: x = 221, y = bodyHeight/2 + 210 (PICKUP/SELECTABLE) or + 170 (RARE/NORMAL)
    const yOffset = isPickupOrSelectable ? 210 : 170;
    hideMiniChara();
    miniCharaTimer = setTimeout(() => {
        if (!active) return;
        showMiniChara(`${card.miniCharaNo}00`, {
            x: 221,
            yOffset,
            scale: 1.0,
            fade: true,
            showUnitMarker: true,
            animation: ['reaction', 'stance'],
            standPose: 'stance',
        }).catch(() => {});
    }, 500);
}

function onDisplayCardAnimEnd(e) {
    const target = e.target;
    if (!target || !target.classList || !target.classList.contains('displayCard')) return;
    if (dispCharaDataList.length <= 1) return;
    const schedule = getCurrentSchedule();
    if (!schedule) return;

    dispCharaIndex = (dispCharaIndex + 1) % dispCharaDataList.length;
    const wrap = getRoot()?.querySelector('#gachaWrap');
    if (!wrap) return;
    wrap.querySelector('.displayCard.onDisp')?.classList.remove('onDisp');
    const nextCardEl = wrap.querySelector(`#card${dispCharaIndex}`);
    if (nextCardEl) nextCardEl.classList.add('onDisp');

    renderCharaDataPlate(dispCharaDataList[dispCharaIndex]);
    startSdChara(schedule);
}

// ===== Draw Buttons (verbatim GachaBtnTemp / GachaBtnView.js) =====

function buildBtnHtml(kind, payment) {
    let badgeHtml = '';
    if (payment.isFree) {
        badgeHtml = `<div class="btnBadge"><img src="${magicaUrl('resource/image_web/page/gacha/baloon/badge_free.png')}" alt=""></div>`;
    } else if (kind.badge && BADGE_FILE_MAP[kind.badge]) {
        badgeHtml = `<div class="btnBadge"><img src="${magicaUrl(`resource/image_web/page/gacha/baloon/${BADGE_FILE_MAP[kind.badge]}.png`)}" alt=""></div>`;
    }

    let pointHtml = '';
    if (!payment.isFree && payment.costQty > 0) {
        const iconUrl = magicaUrl(`resource/image_web/page/gacha/item/icon_${payment.costKind.toLowerCase()}_f.png`);
        if (payment.usedTicket || kind.needPointKind === 'ITEM') {
            pointHtml = `
                <div class="pointFrame">
                    <img class="useItem" src="${iconUrl}" alt="">
                    <div class="needItemNum">×${payment.costQty}</div>
                    <div class="hasNum">（Stock: ${payment.haveQty}）</div>
                </div>
            `;
        } else if (kind.needPointKind === 'PURCHASED_MONEY') {
            pointHtml = `
                <div class="pointFrame">
                    <img class="useItem" src="${iconUrl}" alt="">
                    <div class="needNum">×${payment.costQty}</div>
                    <div class="hasNum">（Stock: ${payment.haveQty}）</div>
                </div>
            `;
        } else {
            pointHtml = `
                <div class="pointFrame">
                    <img class="useItem" src="${iconUrl}" alt="">
                    <div class="needNum">×${payment.costQty}</div>
                </div>
            `;
        }
    }

    const titleHtml = escapeHtml(kind.label || 'Fate Weave').replace(/＠/g, '<br>');
    return `${badgeHtml}<div class="btnText">${titleHtml}</div>${pointHtml}`;
}

function renderButtons(schedule) {
    const btnWrap = getRoot()?.querySelector('#gachaBtnWrap');
    if (!btnWrap) return;
    btnWrap.innerHTML = '';

    const state = loadGachaState();
    for (const kind of schedule.gachaKindList || []) {
        const payment = resolveKindPayment(state, schedule, kind);
        const btn = document.createElement('div');
        let cls = 'gachaBtn TE se_decide';
        if (payment.dailyExhausted) cls += ' off';
        if (payment.isFree && kind.beanKind !== 'NORMAL10') cls += ' freeBtn';
        btn.className = cls;
        btn.innerHTML = buildBtnHtml(kind, payment);
        btn.addEventListener('click', () => onDrawButtonClick(schedule, kind));
        btnWrap.appendChild(btn);
    }
}

// ===== Footer (verbatim GachaFooterTemp) =====

function renderFooter(schedule) {
    const wrap = getRoot()?.querySelector('#gachaWrap');
    if (!wrap) return;
    wrap.querySelector('#gachaFooterWrap')?.remove();

    const state = loadGachaState();
    const isNormal = schedule.gachaType === 'NORMAL';
    const showDetails = !isNormal;
    const showPity = !isNormal && schedule.gachaGroupId != null;
    const pityCount = showPity ? (state.pityByGroup[schedule.gachaGroupId] || 0) : null;

    const useItemType = isNormal ? 'YELL' : 'MONEY';
    const hasItemTxt = isNormal ? 'Support Pt' : 'Owned';
    const hasItemNum = isNormal ? state.yell : (state.money + state.purchasedMoney);

    const footer = document.createElement('div');
    footer.id = 'gachaFooterWrap';
    footer.innerHTML = `
        <div id="gachaHistoryBtn" class="btn sb_gold_02 TE se_tabs"><span class="c_gold">History</span></div>
        ${showDetails ? '<div id="probabilityBtn" class="btn sb_gold_02 TE se_tabs"><span class="c_gold">Details</span></div>' : ''}
        ${showPity ? `<div id="gachaGroupCountWrap"><p>${pityCount}/100</p></div>` : ''}
        <div id="hasItemNumWrap" class="${useItemType}">
            <p class="title c_white">${hasItemTxt}</p>
            <div class="hasNum">${hasItemNum}</div>
            ${useItemType === 'MONEY' ? '<div id="purchaseMoneyBtn" class="TE se_decide"></div>' : ''}
        </div>
    `;

    footer.querySelector('#gachaHistoryBtn')?.addEventListener('click', () => {
        window.location.hash = '#/GachaHistory';
    });
    footer.querySelector('#probabilityBtn')?.addEventListener('click', () => openDetailsPopup(schedule));
    footer.querySelector('#purchaseMoneyBtn')?.addEventListener('click', openRefillPopup);

    wrap.appendChild(footer);
}

// ===== Main Schedule Render (verbatim GachaTemp) =====

function renderCurrentSchedule({ startSd = true } = {}) {
    const root = getRoot();
    const wrap = root?.querySelector('#gachaWrap');
    const schedule = getCurrentSchedule();
    if (!root || !wrap || !schedule) return;

    clearMiniTimer();
    dispCharaDataList = [];
    dispCharaIndex = 0;

    const isSelectable = schedule.gachaType.includes('SELECTABLE');
    const selectableCardId = isSelectable ? getSelectedPickupCardId(schedule.id) : null;

    wrap.className = schedule.gachaType + (isSelectable && !selectableCardId ? ' notSelectedChara' : '');

    let html = '';

    if (isSelectable) {
        if (!selectableCardId) {
            html += `
                <div id="gachaLargeTitleWrap">
                    <img src="${gachaBannerUrl(`${schedule.imageBanner}_l`)}" alt="">
                </div>
                <div id="selectablePopWrap">
                    <div id="selectablePopBtn" class="sb_gold_01 TE se_decide">Details</div>
                </div>
                <div id="charaSelectBtn" class="TE se_decide"></div>
            `;
        } else {
            html += `
                <div id="selectableLinkBtn" class="TE se_decide"></div>
                <img id="card0" class="singleCard displayCard" src="${cardLargeUrl(selectableCardId)}" alt="">
                <div id="displayCardBg"></div>
            `;
            const all = getAllSelectableCards(catalog);
            const picked = all.find((c) => c.cardId === selectableCardId);
            if (picked) dispCharaDataList = [picked];
        }
    }

    if (schedule.gachaType.includes('RARE') && Array.isArray(schedule.displayCardList) && schedule.displayCardList.length > 0) {
        schedule.displayCardList.forEach((card, i) => {
            html += `<img id="card${i}" class="displayCard" src="${cardLargeUrl(card.cardId)}" alt="">`;
        });
        dispCharaDataList = schedule.displayCardList.slice();
    }

    html += `
        <div id="gachaTitleWrap">
            <p id="gachaDate"></p>
            <img src="${gachaBannerUrl(schedule.imageBanner)}" alt="">
        </div>
        <div id="gachaPickUpWrap">
            ${schedule.imageCard ? `<img src="${gachaBannerUrl(schedule.imageCard)}" alt="">` : ''}
        </div>
        <div id="gachaBtnWrap"></div>
        <div id="charaData" class="hide"></div>
    `;

    wrap.innerHTML = html;

    // Bind selectable buttons -> navigate to authentic SelectableGachaCharaSelect screen
    const goSelectable = () => {
        window.location.hash = `#/SelectableGachaCharaSelect/${schedule.id}`;
    };
    wrap.querySelector('#charaSelectBtn')?.addEventListener('click', goSelectable);
    wrap.querySelector('#selectableLinkBtn')?.addEventListener('click', goSelectable);
    wrap.querySelector('#selectablePopBtn')?.addEventListener('click', () => openDetailsPopup(schedule));

    // Start card display + charaData (or Normal Gacha spinning Memoria card)
    if (dispCharaDataList.length > 0) {
        stopNormalGachaMemoria();
        renderCharaDataPlate(dispCharaDataList[0]);
        const card0 = wrap.querySelector('#card0');
        if (card0) {
            if (dispCharaDataList.length === 1) card0.classList.add('singleCard');
            card0.classList.add('onDisp');
        }
        if (startSd) startSdChara(schedule);
    } else {
        hideMiniChara();
        if (schedule.gachaType === 'NORMAL') {
            if (startSd) startNormalGachaMemoria(schedule);
        } else {
            stopNormalGachaMemoria();
        }
    }

    renderButtons(schedule);
    renderFooter(schedule);

    const leftArrow = root.querySelector('#leftArrow');
    const rightArrow = root.querySelector('#rightArrow');
    const multi = (catalog?.schedules?.length || 0) > 1;
    if (leftArrow) leftArrow.style.display = multi ? 'block' : 'none';
    if (rightArrow) rightArrow.style.display = multi ? 'block' : 'none';
}

function stepSchedule(delta) {
    if (!catalog || catalog.schedules.length <= 1) return;
    currentScheduleIdx = (currentScheduleIdx + delta + catalog.schedules.length) % catalog.schedules.length;
    renderCurrentSchedule({ startSd: true });
}

// ===== Popups (all authentic #popupArea .popupContent) =====

function onDrawButtonClick(schedule, kind) {
    const state = loadGachaState();
    const payment = resolveKindPayment(state, schedule, kind);
    if (payment.dailyExhausted) return;
    const totalMoney = state.money + state.purchasedMoney;
    const displayTitle = escapeHtml((kind.label || 'Fate Weave').replace(/＠/g, ' '));

    if (!payment.canAfford) {
        const shortfall = payment.costQty - payment.haveQty;
        let body = `Insufficient <span class="c_pink">${escapeHtml(payment.costLabel)}</span>.<br>You need <span class="c_pink">${shortfall}</span> more ${escapeHtml(payment.costLabel)}.`;
        if (payment.costKind === 'MONEY' || payment.costKind === 'PURCHASED_MONEY') {
            body += `
                <img class="useItemIcon stone" src="${magicaUrl('resource/image_web/page/gacha/item/icon_money_f.png')}" alt="">
                <div class="itemNumWrap stoneA pointFrame">Total<span class="num">${totalMoney}</span></div>
                <div class="itemNumWrap stoneB">Paid<span class="num">${state.purchasedMoney}</span></div>
                <div class="itemNumWrap stoneC">Free<span class="num">${state.money}</span></div>
            `;
        } else {
            body += `
                <img class="useItemIcon item" src="${magicaUrl(`resource/image_web/page/gacha/item/icon_${payment.costKind.toLowerCase()}_f.png`)}" alt="">
                <div class="itemNumWrap item pointFrame">Stock<span class="num">${payment.haveQty}</span></div>
            `;
        }
        openGachaPopup({
            popupType: 'typeA',
            exClass: 'gachaPop',
            title: schedule.name,
            bodyHtml: body,
            buttons: [
                { label: 'Cancel', cls: 'b_white', se: 'se_cancel', onClick: closeGachaPopup },
                {
                    label: 'Add Free Stones',
                    cls: 'b_pink',
                    se: 'se_decide',
                    onClick: () => {
                        refillSimulatorCurrency();
                        closeGachaPopup();
                        renderButtons(schedule);
                        renderFooter(schedule);
                    },
                },
            ],
        });
        return;
    }

    let body = '';
    if (schedule.gachaType.includes('SELECTABLE')) {
        const pickupId = getSelectedPickupCardId(schedule.id);
        const picked = getAllSelectableCards(catalog).find((c) => c.cardId === pickupId);
        if (picked) {
            const fullName = picked.title ? `${picked.name} (${picked.title})` : picked.name;
            body += `You currently have <span class="c_pink">${escapeHtml(fullName)}</span> selected.<br>`;
        }
    }

    if (payment.isFree || payment.costQty === 0) {
        body += `Draw the free <span class="c_pink">${displayTitle}</span>.<br>Are you sure?`;
    } else {
        body += `It costs <span class="c_pink">${payment.costQty} ${escapeHtml(payment.costLabel)}</span> to perform a <span class="c_pink">${displayTitle}</span>.<br>Are you sure you want to draw?`;
        if (payment.costKind === 'MONEY' || payment.costKind === 'PURCHASED_MONEY') {
            body += `
                <img class="useItemIcon stone" src="${magicaUrl('resource/image_web/page/gacha/item/icon_money_f.png')}" alt="">
                <div class="itemNumWrap stoneA pointFrame">Total<span class="num">${totalMoney}</span></div>
                <div class="itemNumWrap stoneB">Paid<span class="num">${state.purchasedMoney}</span></div>
                <div class="itemNumWrap stoneC">Free<span class="num">${state.money}</span></div>
            `;
        } else {
            body += `
                <img class="useItemIcon item" src="${magicaUrl(`resource/image_web/page/gacha/item/icon_${payment.costKind.toLowerCase()}_f.png`)}" alt="">
                <div class="itemNumWrap item pointFrame">Stock<span class="num">${payment.haveQty}</span></div>
            `;
        }
    }

    openGachaPopup({
        popupType: 'typeA',
        exClass: 'gachaPop',
        title: schedule.name,
        bodyHtml: body,
        buttons: [
            { label: 'Cancel', cls: 'b_white', se: 'se_cancel', onClick: closeGachaPopup },
            {
                label: 'Draw',
                cls: 'b_pink',
                se: 'se_decide',
                onClick: () => {
                    closeGachaPopup();
                    try {
                        const res = performGachaDraw(catalog, schedule, kind);
                        if (res && res.ok) {
                            hideMiniChara();
                            stopNormalGachaMemoria();
                            window.location.hash = '#/GachaAnimation';
                        }
                    } catch (err) {
                        console.error('[gacha-top] Draw failed:', err);
                    }
                },
            },
        ],
    });
}

export function openRefillPopup() {
    const state = loadGachaState();
    const totalMoney = state.money + state.purchasedMoney;
    const body = `
        Add free offline simulator currency?<br>
        <span class="c_pink">+2,500 Magia Stones, +500 Paid, +20,000 SP, +10 Tickets, +3 10x Tickets</span>
        <img class="useItemIcon stone" src="${magicaUrl('resource/image_web/page/gacha/item/icon_money_f.png')}" alt="">
        <div class="itemNumWrap stoneA pointFrame">Total<span class="num">${totalMoney}</span></div>
        <div class="itemNumWrap stoneB">Paid<span class="num">${state.purchasedMoney}</span></div>
        <div class="itemNumWrap stoneC">Free<span class="num">${state.money}</span></div>
    `;
    openGachaPopup({
        popupType: 'typeA',
        exClass: 'gachaPop',
        title: 'Magia Stones',
        bodyHtml: body,
        buttons: [
            { label: 'Cancel', cls: 'b_white', se: 'se_cancel', onClick: closeGachaPopup },
            {
                label: 'Add',
                cls: 'b_pink',
                se: 'se_decide',
                onClick: () => {
                    refillSimulatorCurrency();
                    closeGachaPopup();
                    const s = getCurrentSchedule();
                    if (s) {
                        renderButtons(s);
                        renderFooter(s);
                    }
                },
            },
        ],
    });
}

function buildUserCharaIconHtml(card) {
    const att = `att_${String(card.attributeId || 'void').toLowerCase()}`;
    const rank = String(card.rank || 'RANK_4').toLowerCase();
    const bg = `bg_${String(card.attributeId || 'void').toLowerCase()}`;
    return `
        <div class="userCharaIcon">
            <span class="bg" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${bg}.png`)}')"></span>
            <img src="${cardFaceUrl(card.cardId)}" loading="lazy" alt="">
            <span class="rank" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/frame_${rank}.png`)}')"></span>
            <span class="att" style="background-image:url('${magicaUrl(`resource/image_native/card/frame/${att}.png`)}')"></span>
        </div>
    `;
}

function openDetailsPopup(schedule) {
    const isSelectable = schedule.gachaType === 'SELECTABLE_PICKUP';
    const isNormal = schedule.gachaType === 'NORMAL';
    const pickupId = isSelectable ? getSelectedPickupCardId(schedule.id) : null;
    const allSelectable = getAllSelectableCards(catalog);
    const pickupCard = pickupId ? allSelectable.find((c) => c.cardId === pickupId) : null;

    const r4 = catalog.pools?.rareCards?.RANK_4 || [];
    const r3 = catalog.pools?.rareCards?.RANK_3 || [];
    const r2 = catalog.pools?.rareCards?.RANK_2 || [];
    const m4 = isNormal ? [] : (catalog.pools?.rareMemoria?.RANK_4 || []);
    const m3 = isNormal ? (catalog.pools?.normalMemoria?.RANK_3 || []) : (catalog.pools?.rareMemoria?.RANK_3 || []);
    const m2 = isNormal ? (catalog.pools?.normalMemoria?.RANK_2 || []) : (catalog.pools?.rareMemoria?.RANK_2 || []);

    const rates = getScheduleRateTables(schedule);
    const fmtPct = (v) => (v == null ? '-' : `${Number(v.toFixed(3))}%`);
    const fmtSplit = (pct, count) => (pct == null ? '-' : `${(pct / Math.max(1, count)).toFixed(3)}%`);

    const pickupShare = rates.pickupShareOfStar4 || 0.6;
    const otherShare = 1 - pickupShare;

    const pickupRowHtml = pickupCard ? `
        <div class="pickUpWrap commonFrame3 CARD">
            <h2>Featured Magical Girl(s)</h2>
            <table>
                <tr class="probabilityTitles">
                    <td colspan="2" class="blankCol"></td>
                    <th><div>Normal</div></th>
                    <th><div>Guaranteed<br>Magical Girl</div></th>
                    <th><div>Guaranteed<br>★3+</div></th>
                    <th><div>Guaranteed<br>★4</div></th>
                </tr>
                <tr class="CARD${pickupCard.isLimited ? ' limited' : ''}" data-card-id="${pickupCard.cardId}" data-chara-id="${pickupCard.charaId || Math.floor(Number(pickupCard.cardId) / 10)}" style="cursor:pointer;">
                    <th class="firstCol" rowspan="2">${buildUserCharaIconHtml(pickupCard)}</th>
                    <td class="starWrap"><span></span><span></span><span></span><span></span></td>
                    <td rowspan="2" class="proNum">${fmtSplit(rates.normal.CARD_4 * pickupShare, 1)}</td>
                    <td rowspan="2" class="proNum">${fmtSplit(rates.guaranteeChara.CARD_4 * pickupShare, 1)}</td>
                    <td rowspan="2" class="proNum">${fmtSplit(rates.guaranteeStar3.CARD_4 * pickupShare, 1)}</td>
                    <td rowspan="2" class="proNum lastCol">${fmtSplit(rates.guaranteeStar4.CARD_4 * pickupShare, 1)}</td>
                </tr>
                <tr class="CARD${pickupCard.isLimited ? ' limited' : ''}" data-card-id="${pickupCard.cardId}" data-chara-id="${pickupCard.charaId || Math.floor(Number(pickupCard.cardId) / 10)}" style="cursor:pointer;">
                    <td class="c_purple dischargeNameWrap">${escapeHtml(pickupCard.name)}${pickupCard.title ? `<br><span class="c_purple title">${escapeHtml(pickupCard.title)}</span>` : ''}</td>
                </tr>
            </table>
        </div>
    ` : '';

    const buildCharaRows = (list, starCount, cols) => list.map((c) => `
        <tr class="CARD${c.isLimited ? ' limited' : ''}" data-card-id="${c.cardId}" data-chara-id="${c.charaId || Math.floor(Number(c.cardId) / 10)}" style="cursor:pointer;">
            <th class="firstCol" rowspan="2">${buildUserCharaIconHtml(c)}</th>
            <td class="starWrap">${'<span></span>'.repeat(starCount)}</td>
            ${cols.map((val, idx) => `<td rowspan="2" class="proNum${idx === cols.length - 1 ? ' lastCol' : ''}">${val}</td>`).join('')}
        </tr>
        <tr class="CARD${c.isLimited ? ' limited' : ''}" data-card-id="${c.cardId}" data-chara-id="${c.charaId || Math.floor(Number(c.cardId) / 10)}" style="cursor:pointer;">
            <td class="c_purple dischargeNameWrap">${escapeHtml(c.name)}${c.title ? `<br><span class="c_purple title">${escapeHtml(c.title)}</span>` : ''}</td>
        </tr>
    `).join('');

    const buildMemRows = (list, starCount, cols) => list.map((m) => `
        <tr class="PIECE" data-piece-id="${m.pieceId}" style="cursor:pointer;">
            <th class="pieceIcon firstCol" rowspan="2"><img src="${memoriaSquareUrl(m.pieceId)}" loading="lazy" alt=""></th>
            <td class="starWrap">${'<span class="memoriaStar"></span>'.repeat(starCount)}</td>
            ${cols.map((val, idx) => `<td rowspan="2" class="proNum${idx === cols.length - 1 ? ' lastCol' : ''}">${val}</td>`).join('')}
        </tr>
        <tr class="PIECE" data-piece-id="${m.pieceId}" style="cursor:pointer;">
            <td class="c_purple dischargeNameWrap">${escapeHtml(m.name)}</td>
        </tr>
    `).join('');

    const r4Other = pickupCard ? r4.filter((c) => c.cardId !== pickupCard.cardId) : r4;
    const r4Mult = pickupCard ? otherShare : 1;
    const r4Rates = [
        fmtSplit(rates.normal.CARD_4 * r4Mult, r4Other.length),
        fmtSplit(rates.guaranteeChara.CARD_4 * r4Mult, r4Other.length),
        fmtSplit(rates.guaranteeStar3.CARD_4 * r4Mult, r4Other.length),
        fmtSplit(rates.guaranteeStar4.CARD_4 * r4Mult, r4Other.length),
    ];
    const r3Rates = [
        fmtSplit(rates.normal.CARD_3, r3.length),
        fmtSplit(rates.guaranteeChara.CARD_3, r3.length),
        fmtSplit(rates.guaranteeStar3.CARD_3, r3.length),
        '-',
    ];
    const r2Rates = [
        fmtSplit(rates.normal.CARD_2, r2.length),
        fmtSplit(rates.guaranteeChara.CARD_2, r2.length),
        '-',
        '-',
    ];
    const m4Rates = [fmtSplit(rates.normal.PIECE_4, m4.length), '-', fmtSplit(rates.guaranteeStar3.PIECE_4, m4.length), '-'];
    const m3Rates = isNormal
        ? [fmtSplit(10, m3.length)]
        : [fmtSplit(rates.normal.PIECE_3, m3.length), '-', fmtSplit(rates.guaranteeStar3.PIECE_3, m3.length), '-'];
    const m2Rates = isNormal
        ? [fmtSplit(40, m2.length)]
        : [fmtSplit(rates.normal.PIECE_2, m2.length), '-', '-', '-'];

    const detailHeader = (typeCls) => isNormal
        ? `<tr class="probabilityTitles ${typeCls}"><td colspan="2" class="blankCol"></td><th><div>Normal</div></th></tr>`
        : `
            <tr class="probabilityTitles ${typeCls}">
                <td colspan="2" class="blankCol"></td>
                <th><div>Normal</div></th>
                <th><div>Guaranteed<br>Magical Girl</div></th>
                <th><div>Guaranteed<br>★3+</div></th>
                <th><div>Guaranteed<br>★4</div></th>
            </tr>
        `;

    const overviewTableHtml = isNormal
        ? `
            <table>
                <tr class="probabilityTitles">
                    <td colspan="2" class="blankCol"></td>
                    <th>Normal</th>
                </tr>
                <tr><th class="probabilityType" rowspan="2">Memoria</th><td class="starCol memoria"><span></span><span></span><span></span></td><td>10%</td></tr>
                <tr><td class="starCol memoria"><span></span><span></span></td><td>40%</td></tr>
                <tr><th class="probabilityType" rowspan="2">Enhancement Gems</th><td class="starCol card"><span></span><span></span><span></span></td><td>15%</td></tr>
                <tr><td class="starCol card"><span></span><span></span></td><td>35%</td></tr>
            </table>
        `
        : `
            <table>
                <tr class="probabilityTitles">
                    <td colspan="2" class="blankCol"></td>
                    <th>Normal</th>
                    <th>Guaranteed<br>Magical Girl</th>
                    <th>Guaranteed<br>★3+</th>
                    <th>Guaranteed<br>★4</th>
                </tr>
                <tr><th class="probabilityType" rowspan="3">Magical Girls</th><td class="starCol card"><span></span><span></span><span></span><span></span></td><td>${fmtPct(rates.normal.CARD_4)}</td><td>${fmtPct(rates.guaranteeChara.CARD_4)}</td><td>${fmtPct(rates.guaranteeStar3.CARD_4)}</td><td>${fmtPct(rates.guaranteeStar4.CARD_4)}</td></tr>
                <tr><td class="starCol card"><span></span><span></span><span></span></td><td>${fmtPct(rates.normal.CARD_3)}</td><td>${fmtPct(rates.guaranteeChara.CARD_3)}</td><td>${fmtPct(rates.guaranteeStar3.CARD_3)}</td><td>-</td></tr>
                <tr><td class="starCol card"><span></span><span></span></td><td>${fmtPct(rates.normal.CARD_2)}</td><td>${fmtPct(rates.guaranteeChara.CARD_2)}</td><td>-</td><td>-</td></tr>
                <tr><th class="probabilityType" rowspan="3">Memoria</th><td class="starCol memoria"><span></span><span></span><span></span><span></span></td><td>${fmtPct(rates.normal.PIECE_4)}</td><td>-</td><td>${fmtPct(rates.guaranteeStar3.PIECE_4)}</td><td>-</td></tr>
                <tr><td class="starCol memoria"><span></span><span></span><span></span></td><td>${fmtPct(rates.normal.PIECE_3)}</td><td>-</td><td>${fmtPct(rates.guaranteeStar3.PIECE_3)}</td><td>-</td></tr>
                <tr><td class="starCol memoria"><span></span><span></span></td><td>${fmtPct(rates.normal.PIECE_2)}</td><td>-</td><td>-</td><td>-</td></tr>
            </table>
            <p class="tenTimeText">
                ・In a 10x Fate Weave, 1 draw will be a Guaranteed Magical Girl.<br>
                ・In a 10x Fate Weave, 1 draw will be a Guaranteed ★3 or above.<br>
                ・In a 10x Fate Weave, 8 draws will be Normal draws.<br>
                ・If the previous 99 draws did not result in a ★4 Magical Girl, the next draw will be a Guaranteed ★4 Magical Girl.
            </p>
        `;

    const bodyHtml = `
        <div id="GachaProbability" class="probability">
            <div id="btnWrap">
                <ul id="menuPanel" class="common_tab t_pink">
                    <li class="btn se_tabs TE probability current" data-gacha-type="probability"><span>Rate</span></li>
                    ${isNormal ? '' : '<li class="btn se_tabs TE magicGirl" data-gacha-type="magicGirl"><span>Magical Girls</span></li>'}
                    <li class="btn se_tabs TE memoria" data-gacha-type="memoria"><span>Memoria</span></li>
                </ul>
            </div>
            <div id="scrollInner">
                <div class="scrollInnerWrap">
                    <div class="probabilityWrap commonFrame3">
                        <h2>Fate Weave Rates</h2>
                        ${overviewTableHtml}
                    </div>
                    ${pickupRowHtml}
                    <div class="dischargeListWrap commonFrame3">
                        <h2>Details</h2>
                        ${isNormal ? '' : `
                            <table class="CARD">${detailHeader('CARD')}${buildCharaRows(r4Other, 4, r4Rates)}</table>
                            <table class="CARD">${detailHeader('CARD')}${buildCharaRows(r3, 3, r3Rates)}</table>
                            <table class="CARD">${detailHeader('CARD')}${buildCharaRows(r2, 2, r2Rates)}</table>
                        `}
                        ${m4.length ? `<table class="PIECE">${detailHeader('PIECE')}${buildMemRows(m4, 4, m4Rates)}</table>` : ''}
                        <table class="PIECE">${detailHeader('PIECE')}${buildMemRows(m3, 3, m3Rates)}</table>
                        <table class="PIECE">${detailHeader('PIECE')}${buildMemRows(m2, 2, m2Rates)}</table>
                    </div>
                </div>
            </div>
        </div>
    `;

    const pop = openGachaPopup({
        popupType: 'typeA',
        exClass: 'gachaProbabilityPop',
        title: 'Details',
        bodyHtml,
    });

    const probRoot = pop.querySelector('#GachaProbability');
    const scrollEl = pop.querySelector('#scrollInner');
    pop.querySelectorAll('#menuPanel li').forEach((tab) => {
        tab.addEventListener('click', () => {
            const type = tab.dataset.gachaType;
            if (!type || !probRoot) return;
            probRoot.className = type;
            pop.querySelectorAll('#menuPanel li').forEach((t) => t.classList.toggle('current', t === tab));
            if (scrollEl) scrollEl.scrollTop = 0;
        });
    });

    bindInspectInteraction(probRoot, 'tr.CARD[data-card-id], tr.PIECE[data-piece-id]', (row) => {
        if (row.dataset.cardId) {
            return { type: 'CARD', cardId: Number(row.dataset.cardId), charaId: Number(row.dataset.charaId) };
        }
        if (row.dataset.pieceId) {
            return { type: 'PIECE', pieceId: Number(row.dataset.pieceId) };
        }
        return null;
    }, { nativeBase });
}

// ===== Events & Lifecycle =====

function bindEventsOnce() {
    if (boundOnce) return;
    const root = getRoot();
    if (!root) return;
    boundOnce = true;

    root.querySelector('#leftArrow')?.addEventListener('click', () => stepSchedule(-1));
    root.querySelector('#rightArrow')?.addEventListener('click', () => stepSchedule(1));

    const wrap = root.querySelector('#gachaWrap');
    if (wrap) {
        wrap.addEventListener('animationend', onDisplayCardAnimEnd);
        wrap.addEventListener('pointerdown', (e) => {
            if (e.target.closest('.gachaBtn, #gachaFooterWrap, #leftArrow, #rightArrow, #selectableLinkBtn, #charaSelectBtn, #selectablePopBtn')) return;
            dragStartX = e.clientX;
        });
        wrap.addEventListener('pointermove', (e) => {
            if (dragStartX === null) return;
            const scale = window.cameraContainer?.scale?.x || 1;
            const dx = (e.clientX - dragStartX) / scale;
            if (Math.abs(dx) >= SWIPE_THRESHOLD_PX) {
                dragStartX = null;
                startSe(1002);
                stepSchedule(dx < 0 ? 1 : -1);
            }
        });
        const endDrag = () => { dragStartX = null; };
        wrap.addEventListener('pointerup', endDrag);
        wrap.addEventListener('pointercancel', endDrag);
    }

    window.addEventListener('mrv2:viewportChange', () => {
        const area = document.getElementById('popupArea');
        if (area && activePopupEl) {
            syncPopupAreaBounds(area);
            const scale = window.cameraContainer?.scale?.x ?? 1;
            const inner = activePopupEl.querySelector('.popupInner');
            if (inner) inner.style.transform = `scale(${scale})`;
        }
        if (normalMemoriaCircleArm && !normalMemoriaCircleArm.destroyed && normalMemoriaCardArm && !normalMemoriaCardArm.destroyed) {
            const pos = getNormalMemoriaPos();
            normalMemoriaCircleArm.position.set(pos.x, pos.circleY);
            normalMemoriaCardArm.position.set(pos.x, pos.cardY);
        }
    });
}

export async function enterGachaTop({ initialScheduleId = null, hadLive2d = false, onBeforeReveal } = {}) {
    active = true;
    const token = ++requestToken;
    bindEventsOnce();

    stopVoice();
    const step1Start = performance.now();

    const bgmTask = (async () => {
        const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
        if (token !== requestToken || !active) return;
        setCommittedHomeBg(savedBg);
        await startBgm(savedBg.bgmFile, { autoplay: true }).catch(() =>
            startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true }).catch(() => {})
        );
    })();

    await Promise.all([
        preloadBg(GACHA_TOP_BG).catch(() => {}),
        bgmTask,
        loadGachaCatalog().then((c) => { catalog = c; }),
        getImageNativeBase().then((b) => { nativeBase = b; }),
    ]);

    if (token !== requestToken || !active) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) {
            await new Promise((r) => setTimeout(r, 200 - elapsed));
        }
        if (token !== requestToken || !active) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    clearStageModels();
    await changeBg(GACHA_TOP_BG, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !active) return;

    if (initialScheduleId != null && catalog?.schedules?.length) {
        const idx = catalog.schedules.findIndex((s) => s.id === Number(initialScheduleId));
        if (idx >= 0) currentScheduleIdx = idx;
    }

    // Build DOM first without spawning SD yet; reveal screen cleanly, then fade in SD + unit marker
    renderCurrentSchedule({ startSd: false });
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    const schedule = getCurrentSchedule();
    if (schedule && dispCharaDataList.length > 0) {
        startSdChara(schedule);
    } else if (schedule && schedule.gachaType === 'NORMAL') {
        startNormalGachaMemoria(schedule);
    }
}

export function leaveGachaTop() {
    active = false;
    requestToken++;
    clearMiniTimer();
    stopNormalGachaMemoria();
    dragStartX = null;
    closeGachaPopup();
    hideMiniChara();
}
