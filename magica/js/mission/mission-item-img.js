// magica/js/mission/mission-item-img.js — Shared Mission reward icon renderer, popups, and drag-scroll helpers.

import { magicaUrl } from '../paths.js';
import { markDragScroll } from '../engine/common-events.js';

export const MISSION_BG = Object.freeze({
    id: 'web:web_0018',
    dir: 'web',
    file: 'web_0018.ExportJson',
});

const CLOSE_ANIM_MS = 200;

let activeMissionPopup = null;
let popupAreaBound = false;

export function resolveItemImagePath(reward, displayIconId = '') {
    if (displayIconId) {
        let p = String(displayIconId).toLowerCase();
        if (!p.includes('/')) p = `main/${p}`;
        return {
            src: magicaUrl(`resource/image_web/item/${p}.png`),
            hideQty: true,
            typeClass: 'item',
        };
    }
    const type = String(reward?.presentType || 'ITEM').toUpperCase();
    switch (type) {
        case 'ITEM': {
            let code = String(reward.itemId || '').toUpperCase();
            const parts = code.split('_');
            let dir = 'main/';
            if (code.includes('LIMIT_BREAK_ALL_PIECE')) {
                code = 'LIMIT_BREAK_ALL_PIECE';
            } else if (code.includes('LIMIT_BREAK_ALL')) {
                code = 'LIMIT_BREAK_ALL_A';
            } else if (code.includes('GACHA_FREEBIE_')) {
                if (Number.isNaN(Number(parts[2]))) {
                    dir = 'gacha/';
                    parts.pop();
                    code = parts.join('_');
                } else {
                    dir = 'gacha_old/';
                }
            } else if (code.includes('SELECTABLE_MEMORIA_TICKET_')) {
                if (Number.isNaN(Number(parts[3]))) {
                    parts.pop();
                    code = parts.join('_');
                }
            } else {
                dir = code.includes('EVENT_') ? 'event/' : 'main/';
                if (code.includes('GROUPBATTLE') && code.includes('_COIN')) code = 'EVENT_GROUPBATTLE_COIN';
                else if (code.includes('EVENT_TRAINING_') && parts.length < 4) code = 'EVENT_TRAINING_POTION';
                else if (code.includes('EVENT_DUNGEON_') && code.includes('_CURE_CP')) code = 'EVENT_DUNGEON_CURE_CP';
                else if (!code.includes('ARENARANKING_EXCHANGE') && code.includes('ARENARANKING')) code = 'EVENT_ARENARANKING_1013_EXCHANGE_1';
            }
            return {
                src: magicaUrl(`resource/image_web/item/${dir}${code.toLowerCase()}.png`),
                hideQty: false,
                typeClass: 'item',
            };
        }
        case 'RICHE':
            return {
                src: magicaUrl('resource/image_web/item/main/riche.png'),
                hideQty: false,
                typeClass: 'riche',
            };
        case 'TITLE':
            return {
                src: magicaUrl('resource/image_web/item/main/title.png'),
                hideQty: true,
                typeClass: 'title',
            };
        case 'SET':
            return {
                src: magicaUrl(`resource/image_web/item/set/${String(reward.genericId || '').toLowerCase()}.png`),
                hideQty: false,
                typeClass: 'set',
            };
        default:
            return {
                src: magicaUrl('resource/image_web/item/main/item_bg.png'),
                hideQty: false,
                typeClass: type.toLowerCase(),
            };
    }
}

export function buildCardIconElement(card) {
    const cid = Number(card?.cardId || 10011);
    const attr = String(card?.attributeId || 'LIGHT').toLowerCase();
    const rank = String(card?.rank || 'RANK_4').toLowerCase();

    const wrap = document.createElement('div');
    wrap.className = `userCharaIcon ${String(card?.rank || 'RANK_4')} ${String(card?.attributeId || 'LIGHT')}`;

    const mkSpan = (cls, file) => {
        const s = document.createElement('span');
        s.className = cls;
        s.style.backgroundImage = `url('${magicaUrl(`resource/image_native/card/frame/${file}`)}')`;
        return s;
    };

    wrap.appendChild(mkSpan('bg', `bg_${attr}.png`));
    const img = document.createElement('img');
    img.src = magicaUrl(`resource/image_native/card/image/card_${cid}_f.png`);
    img.alt = card?.name || '';
    wrap.appendChild(img);
    wrap.appendChild(mkSpan('rank', `frame_${rank}.png`));
    wrap.appendChild(mkSpan('att', `att_${attr}.png`));
    wrap.appendChild(mkSpan('star', `star_${rank}.png`));
    return wrap;
}

export function buildMissionRewardIcon(reward, { displayIconId = '', nativeBase = '', hideQuantity = false } = {}) {
    const wrap = document.createElement('div');
    wrap.className = 'commonItemImgWrap';
    if (!reward) return wrap;

    const type = displayIconId ? 'ITEM' : String(reward.presentType || 'ITEM').toUpperCase();
    wrap.classList.add(type.toLowerCase());

    if (type === 'CARD' && !displayIconId) {
        wrap.appendChild(buildCardIconElement(reward.card || { cardId: reward.cardId }));
        return wrap;
    }

    if ((type === 'LIVE2D' || type === 'DOPPEL') && !displayIconId) {
        const charaIcon = document.createElement('div');
        charaIcon.className = 'charaIcon';
        const maskWrap = document.createElement('div');
        maskWrap.className = 'maskWrap';
        const img = document.createElement('img');
        const miniKey = type === 'DOPPEL'
            ? `mini_${reward.doppelId || 100101}_d`
            : `mini_${reward.charaId || 1001}00_d`;
        if (nativeBase) img.src = `${nativeBase}/mini/image/${miniKey}.png`;
        img.alt = reward.displayName || '';
        maskWrap.appendChild(img);
        charaIcon.appendChild(maskWrap);
        wrap.appendChild(charaIcon);
        return wrap;
    }

    const img = document.createElement('img');
    img.className = 'commonItemImg';
    img.alt = reward.displayName || '';

    let suppressQty = Boolean(hideQuantity);

    if (type === 'GIFT' && !displayIconId) {
        const gid = Number(reward.genericId);
        if (nativeBase && gid) img.src = `${nativeBase}/gift/item_gift_${gid}.png`;
    } else if ((type === 'PIECE' || type === 'MAXPIECE') && !displayIconId) {
        const pid = Number(reward.pieceId || reward.genericId);
        if (nativeBase && pid) img.src = `${nativeBase}/memoria/memoria_${pid}_s.png`;
        if (!(Number(reward.quantity) > 1)) suppressQty = true;
    } else {
        const resolved = resolveItemImagePath(reward, displayIconId);
        img.src = resolved.src;
        if (resolved.hideQty) suppressQty = true;
    }

    wrap.appendChild(img);

    if (!suppressQty) {
        const qty = document.createElement('p');
        qty.className = 'quantity';
        qty.textContent = `×${Number(reward.quantity) || 1}`;
        wrap.appendChild(qty);
    }

    return wrap;
}

export function setupVerticalDragScroll(scrollEl, signal) {
    if (!scrollEl) return;
    let dragging = false;
    let dragged = false;
    let startY = 0;
    let startTop = 0;

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        dragged = false;
        startY = e.clientY;
        startTop = scrollEl.scrollTop;
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / scale;
        if (Math.abs(dy) > 5) dragged = true;
        if (dragged) scrollEl.scrollTop = startTop - dy;
    }, { signal });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (dragged) {
            markDragScroll();
            dragged = false;
        }
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

// ---------------------------------------------------------------------------
// Scoped #popupArea helpers for Mission confirmation & Set Contents popups
// ---------------------------------------------------------------------------

function ensurePopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        document.body.appendChild(area);
    }
    if (!area.querySelector('#popupCurtain')) {
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.prepend(curtain);
    }
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        area.style.left = `${camera.x}px`;
        area.style.top = `${camera.y}px`;
        area.style.width = `${vp.viewW * scale}px`;
        area.style.height = `${vp.viewH * scale}px`;
    }
    if (!popupAreaBound) {
        popupAreaBound = true;
        window.addEventListener('mrv2:viewportChange', () => {
            if (!activeMissionPopup) return;
            ensurePopupArea();
            const inner = activeMissionPopup.el?.querySelector('.popupInner');
            if (inner) applyScale(inner);
        });
    }
    return area;
}

function applyScale(innerEl) {
    const s = window.cameraContainer?.scale?.x ?? 1;
    if (s !== 1) {
        innerEl.style.transformOrigin = 'center center';
        innerEl.style.transform = `scale(${s})`;
    } else {
        innerEl.style.transformOrigin = '';
        innerEl.style.transform = '';
    }
}

export function closeMissionPopup({ immediate = false } = {}) {
    if (!activeMissionPopup) return;
    const closing = activeMissionPopup;
    activeMissionPopup = null;
    if (closing.controller) {
        try { closing.controller.abort(); } catch {}
    }
    const area = document.getElementById('popupArea');
    const curtain = area?.querySelector('#popupCurtain');
    if (curtain) curtain.classList.remove('show');
    if (closing.el) {
        if (immediate) {
            closing.el.remove();
        } else {
            closing.el.classList.remove('open');
            closing.el.classList.add('close');
            setTimeout(() => closing.el?.remove(), CLOSE_ANIM_MS);
        }
    }
    if (typeof closing.onClose === 'function') {
        try { closing.onClose(); } catch (err) { console.error('[mission] popup onClose failed:', err); }
    }
}

export function openMissionNoticePopup({
    title = '',
    html = '',
    buttonLabel = 'OK',
    onClose = null,
} = {}) {
    if (activeMissionPopup) closeMissionPopup({ immediate: true });
    const area = ensurePopupArea();
    const controller = new AbortController();
    const { signal } = controller;

    const el = document.createElement('div');
    el.className = 'popupContent open typeC missionPop';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    if (title) {
        const titleEl = document.createElement('div');
        titleEl.className = 'popupTitle';
        titleEl.textContent = title;
        inner.appendChild(titleEl);
    }

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.innerHTML = `<div>${html}</div>`;

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const okBtn = document.createElement('span');
    okBtn.className = 'popupCloseBtn btn b_white TE se_decide';
    okBtn.innerHTML = `<span class="b_screen"></span>${buttonLabel}`;
    td.appendChild(okBtn);
    tr.appendChild(td);
    btnTable.appendChild(tr);

    inner.appendChild(closeX);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);
    applyScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');

    const handleClose = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        closeMissionPopup();
    };
    closeX.addEventListener('click', handleClose, { signal });
    okBtn.addEventListener('click', handleClose, { signal });
    el.addEventListener('click', (e) => {
        if (!e.target.closest('.popupInner')) handleClose(e);
    }, { signal });

    activeMissionPopup = { el, controller, onClose };
}

export function openMissionSetDetailPopup({ title = 'Set Contents', rewardList = [], nativeBase = '' } = {}) {
    if (activeMissionPopup) closeMissionPopup({ immediate: true });
    const area = ensurePopupArea();
    const controller = new AbortController();
    const { signal } = controller;

    const el = document.createElement('div');
    el.className = 'popupContent open typeA missionDetailPop';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const titleEl = document.createElement('div');
    titleEl.className = 'popupTitle';
    titleEl.textContent = title;

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';

    const scrollWrap = document.createElement('div');
    scrollWrap.id = 'popupDetailScrollWrap';
    if (rewardList.length > 5) scrollWrap.classList.add('alignLeft');

    const scrollInner = document.createElement('div');
    scrollInner.className = 'scrollInner';
    for (const r of rewardList) {
        const iconEl = buildMissionRewardIcon(r, { nativeBase });
        if (r.displayName) iconEl.title = `${r.displayName} ×${r.quantity || 1}`;
        scrollInner.appendChild(iconEl);
    }
    scrollWrap.appendChild(scrollInner);
    textArea.appendChild(scrollWrap);
    setupVerticalDragScroll(scrollWrap, signal);

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const okBtn = document.createElement('span');
    okBtn.className = 'popupCloseBtn btn b_white TE se_decide';
    okBtn.innerHTML = '<span class="b_screen"></span>OK';
    td.appendChild(okBtn);
    tr.appendChild(td);
    btnTable.appendChild(tr);

    inner.appendChild(closeX);
    inner.appendChild(titleEl);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);
    applyScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');

    const handleClose = (e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        closeMissionPopup();
    };
    closeX.addEventListener('click', handleClose, { signal });
    okBtn.addEventListener('click', handleClose, { signal });
    el.addEventListener('click', (e) => {
        if (!e.target.closest('.popupInner')) handleClose(e);
    }, { signal });

    activeMissionPopup = { el, controller, onClose: null };
}
