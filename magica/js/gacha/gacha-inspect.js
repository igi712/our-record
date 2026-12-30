// magica/js/gacha/gacha-inspect.js — Shared long-press & tap detail inspection for Gacha cards, Memoria, and Items

import { repoUrl, magicaUrl } from '../paths.js';
import { startSe } from '../engine/audio.js';
import { isDragScrollActive } from '../engine/common-events.js';
import { openCharaDetailPopup, closeCharaDetailPopup } from '../chara-detail-view.js';
import { openMemoriaDetailById, closeMemoriaDetail } from '../memoria-collection.js';

const LONG_PRESS_MS = 400;
const MOVE_CANCEL_PX = 8;

let itemCatalogCache = null;
let itemCatalogPromise = null;
let activeItemPopEl = null;

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function loadItemCatalog() {
    if (itemCatalogCache) return itemCatalogCache;
    if (!itemCatalogPromise) {
        itemCatalogPromise = fetch(repoUrl('assets/itemCatalog.json'))
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
                itemCatalogCache = data || {};
                return itemCatalogCache;
            })
            .catch(() => {
                itemCatalogPromise = null;
                return {};
            });
    }
    return itemCatalogPromise;
}

function findItemInCatalog(catalog, itemId) {
    if (!catalog || !itemId) return null;
    const key = String(itemId).toUpperCase();
    for (const list of Object.values(catalog)) {
        if (!Array.isArray(list)) continue;
        const hit = list.find((entry) => String(entry?.itemCode || entry?.itemId || '').toUpperCase() === key);
        if (hit) return hit;
    }
    return null;
}

export function closeItemInspectPopup() {
    if (activeItemPopEl) {
        activeItemPopEl.remove();
        activeItemPopEl = null;
    }
    const area = document.getElementById('popupArea');
    if (area && area.dataset.ownedByItemInspect === '1') {
        delete area.dataset.ownedByItemInspect;
        const curtain = area.querySelector('#popupCurtain');
        if (curtain) curtain.classList.remove('show');
    }
}

async function openItemInspectPopup(item) {
    closeItemInspectPopup();
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        document.body.appendChild(area);
    }
    let curtain = area.querySelector('#popupCurtain');
    if (!curtain) {
        curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.prepend(curtain);
    }

    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const s = camera.scale?.x ?? 1;
        area.style.left = `${camera.x}px`;
        area.style.top = `${camera.y}px`;
        area.style.width = `${vp.viewW * s}px`;
        area.style.height = `${vp.viewH * s}px`;
    }

    const hadCurtain = curtain.classList.contains('show');
    if (!hadCurtain) {
        curtain.classList.add('show');
        area.dataset.ownedByItemInspect = '1';
    }

    const catalog = await loadItemCatalog();
    const meta = findItemInCatalog(catalog, item.itemId);
    const name = meta?.name || item.displayName || item.itemId || 'Item';
    const desc = (meta?.description || 'An enhancement item obtained from Fate Weave.').replace(/＠/g, '<br>');
    const imgUrl = magicaUrl(`resource/image_web/item/main/${String(item.itemId || '').toLowerCase()}.png`);

    const pop = document.createElement('div');
    pop.className = 'popupContent typeC show';
    pop.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:10050;pointer-events:auto;background:rgba(0,0,0,0.45);';
    pop.innerHTML = `
        <div class="popupInner" style="pointer-events:auto;">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <p class="popupTitle common_title">${escapeHtml(name)}</p>
            <div class="popupTextArea" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:100%;padding:16px 28px;box-sizing:border-box;">
                <img src="${imgUrl}" alt="" style="width:84px;height:84px;object-fit:contain;">
                <div style="font-size:17px;line-height:1.5;text-align:center;color:#5b5b5b;">${desc}</div>
            </div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                <tr>
                    <td><span class="cancelBtn se_cancel popupCloseBtn btn b_white TE"><span class="b_screen"></span>Close</span></td>
                </tr>
            </table>
        </div>
    `;

    const scale = window.cameraContainer?.scale?.x ?? 1;
    const inner = pop.querySelector('.popupInner');
    if (inner) inner.style.transform = `scale(${scale})`;

    pop.addEventListener('click', (e) => {
        if (e.target === pop || e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeItemInspectPopup();
        }
    });

    area.appendChild(pop);
    activeItemPopEl = pop;
    startSe(1002);
}

export function closeInspectPopups() {
    closeCharaDetailPopup();
    closeMemoriaDetail();
    closeItemInspectPopup();
}

export async function inspectGachaItem(item, { nativeBase = '' } = {}) {
    if (!item) return;
    if (item.type === 'CARD') {
        const charaId = item.charaId || (item.cardId ? Math.floor(Number(item.cardId) / 10) : null);
        if (charaId) {
            await openCharaDetailPopup(charaId, { cardId: item.cardId || null, nativeRoot: nativeBase });
        }
        return;
    }
    if (item.type === 'PIECE') {
        if (item.pieceId) {
            await openMemoriaDetailById(item.pieceId, { imgBase: nativeBase });
        }
        return;
    }
    await openItemInspectPopup(item);
}

/**
 * Bind both long-press (400ms, authentic Magia Record UX) and click/tap on matching items.
 */
export function bindInspectInteraction(container, selector, getItem, { nativeBase = '', signal } = {}) {
    if (!container) return;
    let pressTimer = null;
    let pressTarget = null;
    let startX = 0;
    let startY = 0;
    let longPressFired = false;

    const clearTimer = () => {
        if (pressTimer) {
            clearTimeout(pressTimer);
            pressTimer = null;
        }
        pressTarget = null;
    };

    container.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        const target = e.target.closest(selector);
        if (!target || !container.contains(target)) return;
        clearTimer();
        longPressFired = false;
        pressTarget = target;
        startX = e.clientX;
        startY = e.clientY;
        pressTimer = setTimeout(() => {
            pressTimer = null;
            if (!pressTarget) return;
            longPressFired = true;
            const item = getItem(pressTarget);
            pressTarget = null;
            if (item) inspectGachaItem(item, { nativeBase });
        }, LONG_PRESS_MS);
    }, { signal });

    container.addEventListener('pointermove', (e) => {
        if (!pressTimer) return;
        if (Math.abs(e.clientX - startX) > MOVE_CANCEL_PX || Math.abs(e.clientY - startY) > MOVE_CANCEL_PX) {
            clearTimer();
        }
    }, { signal });

    container.addEventListener('pointerup', clearTimer, { signal });
    container.addEventListener('pointercancel', clearTimer, { signal });
    container.addEventListener('pointerleave', clearTimer, { signal });

    container.addEventListener('click', (e) => {
        if (longPressFired) {
            longPressFired = false;
            return;
        }
        if (isDragScrollActive()) return;
        const target = e.target.closest(selector);
        if (!target || !container.contains(target)) return;
        const item = getItem(target);
        if (item) {
            e.preventDefault();
            e.stopPropagation();
            inspectGachaItem(item, { nativeBase });
        }
    }, { signal });
}
