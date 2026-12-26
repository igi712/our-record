// magica/js/present-list.js — Present Box (#/PresentList & #/PresentHistory) controller & store

import { magicaUrl } from './paths.js';
import { changeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import { clearStageModels, stopVoice } from './engine/l2d-stage.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from './home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from './background-set.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { loadGachaState, saveGachaState } from './gacha/gacha-store.js';

const STORAGE_KEY = 'mrPresentBoxState';
const PRESENT_BG = Object.freeze({ id: 'web_common', dir: 'web', file: 'web_common.ExportJson' });
const MAX_HISTORY = 100;

const CATEGORY_LABELS = Object.freeze({
    ALL: 'ALL',
    LOGIN_BONUS: 'Login Bonus',
    GACHA: 'Fate Weave',
    QUEST: 'Quest',
    OTHER: 'Other',
});

let activeTab = 'list'; // 'list' | 'history'
let activeHistoryFilter = 'ALL';
let boundOnce = false;
let activePopupEl = null;
let popupCloseTimer = null;

function todayDateStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}/${m}/${day}`;
}

function defaultPresentState() {
    const today = todayDateStr();
    return {
        presents: [
            {
                id: 'welcome_stones_1',
                presentType: 'MONEY',
                itemId: 'money',
                displayName: 'Magia Stone',
                quantity: 250,
                presentComment: 'Welcome to Our Record! Enjoy a 10x Fate Weave on us.',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'LOGIN_BONUS',
            },
            {
                id: 'welcome_10ticket_1',
                presentType: 'GACHA10_TICKET',
                itemId: 'gacha10_ticket',
                displayName: '10x Fate Weave Ticket',
                quantity: 1,
                presentComment: 'Commemorative Login Bonus — Day 1',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'LOGIN_BONUS',
            },
            {
                id: 'welcome_ticket_1',
                presentType: 'GACHA_TICKET',
                itemId: 'gacha_ticket',
                displayName: 'Fate Weave Ticket',
                quantity: 5,
                presentComment: 'Special Archive Appreciation Gift',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'OTHER',
            },
            {
                id: 'welcome_yell_1',
                presentType: 'YELL',
                itemId: 'yell',
                displayName: 'Support Points',
                quantity: 10000,
                presentComment: 'Support Points for Normal Fate Weave',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'OTHER',
            },
            {
                id: 'welcome_ap_1',
                presentType: 'ITEM',
                itemId: 'cure_ap',
                displayName: 'Max AP Recovery Potion',
                quantity: 5,
                presentComment: 'Quest Support Campaign Gift',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'QUEST',
            },
            {
                id: 'welcome_ap50_1',
                presentType: 'ITEM',
                itemId: 'cure_ap_50',
                displayName: 'AP Recovery Potion (50)',
                quantity: 5,
                presentComment: 'Quest Support Campaign Gift',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'QUEST',
            },
            {
                id: 'welcome_riche_1',
                presentType: 'RICHE',
                itemId: 'riche',
                displayName: 'Curse Chips',
                quantity: 500000,
                presentComment: 'Coordinator Adjustment Bonus',
                presentDate: today,
                receiveLimit: 'No Expiration',
                category: 'OTHER',
            },
        ],
        history: [],
    };
}

export function loadPresentState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) {
            const seed = defaultPresentState();
            savePresentState(seed);
            return seed;
        }
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return defaultPresentState();
        return {
            presents: Array.isArray(parsed.presents) ? parsed.presents : [],
            history: Array.isArray(parsed.history) ? parsed.history : [],
        };
    } catch {
        return defaultPresentState();
    }
}

export function savePresentState(state) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
    window.dispatchEvent(new CustomEvent('mrv2:presentStateChange', { detail: state }));
}

export function getUnclaimedPresentCount() {
    return loadPresentState().presents.length;
}

export function addPresent(gift) {
    if (!gift) return;
    const state = loadPresentState();
    state.presents.unshift({
        id: gift.id || `gift_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        presentType: gift.presentType || 'ITEM',
        itemId: gift.itemId || 'money',
        displayName: gift.displayName || 'Gift',
        quantity: Number(gift.quantity) || 1,
        presentComment: gift.presentComment || '',
        presentDate: gift.presentDate || todayDateStr(),
        receiveLimit: gift.receiveLimit || 'No Expiration',
        category: gift.category || 'OTHER',
    });
    savePresentState(state);
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function iconUrlForPresent(p) {
    const id = String(p.itemId || '').toLowerCase();
    if (p.presentType === 'MONEY' || id === 'money') {
        return magicaUrl('resource/image_web/item/main/money.png');
    }
    if (p.presentType === 'RICHE' || id === 'riche') {
        return magicaUrl('resource/image_web/item/main/riche.png');
    }
    if (p.presentType === 'YELL' || id === 'yell') {
        return magicaUrl('resource/image_web/common/icon/icon_yell_f.png');
    }
    if (p.presentType === 'GACHA_TICKET' || id === 'gacha_ticket') {
        return magicaUrl('resource/image_web/item/main/gacha_ticket.png');
    }
    if (p.presentType === 'GACHA10_TICKET' || id === 'gacha10_ticket') {
        return magicaUrl('resource/image_web/item/main/gacha10_ticket.png');
    }
    return magicaUrl(`resource/image_web/item/main/${id || 'money'}.png`);
}

function applyPresentRewards(claimedList) {
    if (!claimedList || claimedList.length === 0) return;
    const gachaSt = loadGachaState();
    let changed = false;
    for (const p of claimedList) {
        const qty = Number(p.quantity) || 0;
        if (qty <= 0) continue;
        if (p.presentType === 'MONEY') {
            gachaSt.money = (Number(gachaSt.money) || 0) + qty;
            changed = true;
        } else if (p.presentType === 'GACHA_TICKET') {
            gachaSt.gachaTicket = (Number(gachaSt.gachaTicket) || 0) + qty;
            changed = true;
        } else if (p.presentType === 'GACHA10_TICKET') {
            gachaSt.gacha10Ticket = (Number(gachaSt.gacha10Ticket) || 0) + qty;
            changed = true;
        } else if (p.presentType === 'YELL') {
            gachaSt.yell = (Number(gachaSt.yell) || 0) + qty;
            changed = true;
        }
    }
    if (changed) saveGachaState(gachaSt);
}

function closeReceivePopup({ immediate = false } = {}) {
    if (popupCloseTimer) {
        clearTimeout(popupCloseTimer);
        popupCloseTimer = null;
    }
    const el = activePopupEl;
    activePopupEl = null;
    const area = document.getElementById('popupArea');
    const curtain = area?.querySelector('#popupCurtain');
    if (curtain) curtain.classList.remove('show');
    if (!el) return;
    if (immediate) {
        el.remove();
        return;
    }
    el.classList.remove('open');
    el.classList.add('close');
    popupCloseTimer = setTimeout(() => {
        popupCloseTimer = null;
        el.remove();
    }, 200);
}

function openReceivePopup(claimedList, { isAll = false } = {}) {
    closeReceivePopup({ immediate: true });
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
    curtain.classList.add('show');

    const count = claimedList.length;
    const message = isAll ? `You received ${count} Item(s).` : '1 Present received.';

    const pop = document.createElement('div');
    pop.id = 'successPopup';
    pop.className = 'popupContent typeC open';
    pop.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;z-index:10010;pointer-events:auto;';
    pop.innerHTML = `
        <div class="popupInner" style="pointer-events:auto;">
            <span class="closeDefault se_cancel popupCloseBtn TE"></span>
            <div class="popupTextArea" style="display:flex;align-items:center;justify-content:center;width:100%;height:240px;padding:18px 24px;box-sizing:border-box;font-size:20px;line-height:1.5;text-align:center;">
                ${escapeHtml(message)}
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
            closeReceivePopup();
        }
    });

    area.appendChild(pop);
    activePopupEl = pop;
}

function claimPresentById(id) {
    const state = loadPresentState();
    const idx = state.presents.findIndex((p) => p.id === id);
    if (idx === -1) return;
    const [claimed] = state.presents.splice(idx, 1);
    const receivedEntry = { ...claimed, receivedAt: todayDateStr() };
    state.history.unshift(receivedEntry);
    if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
    applyPresentRewards([claimed]);
    savePresentState(state);
    renderPresentList();
    openReceivePopup([claimed], { isAll: false });
}

function claimAllPresents() {
    const state = loadPresentState();
    if (state.presents.length === 0) return;
    const claimedList = state.presents.splice(0, state.presents.length);
    const nowStr = todayDateStr();
    for (let i = claimedList.length - 1; i >= 0; i--) {
        state.history.unshift({ ...claimedList[i], receivedAt: nowStr });
    }
    if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
    applyPresentRewards(claimedList);
    savePresentState(state);
    renderPresentList();
    openReceivePopup(claimedList, { isAll: true });
}

function getRoot() {
    return document.getElementById('PresentScreen');
}

function renderPresentList() {
    const root = getRoot();
    if (!root) return;
    const state = loadPresentState();
    const list = state.presents;

    const cntEl = root.querySelector('#presentCnt');
    if (cntEl) cntEl.textContent = String(list.length);

    const receiveAllBtn = root.querySelector('#PresentList .receiveBtn[data-receive-type="ALL"]');
    if (receiveAllBtn) receiveAllBtn.classList.toggle('off', list.length === 0);

    const inner = root.querySelector('#PresentList #presentInner');
    if (!inner) return;

    if (list.length === 0) {
        inner.innerHTML = '<p class="presentNoItem">No Available Presents</p>';
        return;
    }

    inner.innerHTML = list.map((p) => {
        const qty = Number(p.quantity) || 1;
        return `
        <div class="present commonFrame4" data-present-id="${escapeHtml(p.id)}">
            <div class="wrap">
                <p class="presentDate c_gold">${escapeHtml(p.presentDate)}</p>
                <div class="imgWrap">
                    <div class="imgMiniWrap">
                        <img src="${iconUrlForPresent(p)}" class="miniImg" alt="">
                        ${qty > 1 ? `<p class="quantity">×${qty}</p>` : ''}
                    </div>
                </div>
                <p class="presentName c_purple">${escapeHtml(p.displayName)}</p>
                <div class="presentCommentWrap">
                    <p class="presentComment c_gold">${escapeHtml(p.presentComment)}</p>
                    <p class="receiveLimit">${escapeHtml(p.receiveLimit || 'No Expiration')}</p>
                </div>
                <div class="btn b_white small se_decide TE singleReceiveBtn" data-present-id="${escapeHtml(p.id)}"><span class="b_screen"></span>Receive</div>
            </div>
        </div>
    `;
    }).join('');
}

function renderPresentHistory() {
    const root = getRoot();
    if (!root) return;
    const state = loadPresentState();
    const filtered = activeHistoryFilter === 'ALL'
        ? state.history
        : state.history.filter((h) => (h.category || 'OTHER') === activeHistoryFilter);

    const titleEl = root.querySelector('#PresentHistory #titleFilter');
    if (titleEl) titleEl.textContent = CATEGORY_LABELS[activeHistoryFilter] || 'ALL';

    const cntEl = root.querySelector('#presentCntHistory');
    if (cntEl) cntEl.textContent = String(filtered.length);

    const caution = root.querySelector('#PresentHistory #historyCaution');
    const inner = root.querySelector('#PresentHistory #presentInner');
    if (!inner) return;

    if (filtered.length === 0) {
        inner.innerHTML = '';
        caution?.classList.remove('hide');
        return;
    }

    caution?.classList.add('hide');
    inner.innerHTML = filtered.map((p) => {
        const qty = Number(p.quantity) || 1;
        return `
        <div class="present commonFrame4">
            <div class="wrap">
                <p class="presentDate c_gold">${escapeHtml(p.presentDate)}</p>
                <p class="presentReceivedDate">Received: ${escapeHtml(p.receivedAt || p.presentDate)}</p>
                <div class="imgWrap">
                    <div class="imgMiniWrap">
                        <img src="${iconUrlForPresent(p)}" class="miniImg" alt="">
                        ${qty > 1 ? `<p class="quantity">×${qty}</p>` : ''}
                    </div>
                </div>
                <p class="presentName c_purple">${escapeHtml(p.displayName)}</p>
                <div class="presentCommentWrap">
                    <p class="presentComment c_gold">${escapeHtml(p.presentComment)}</p>
                </div>
            </div>
        </div>
    `;
    }).join('');
}

function setActiveTab(tab) {
    activeTab = tab === 'history' ? 'history' : 'list';
    const root = getRoot();
    if (!root) return;

    root.querySelectorAll('#presentTabBtnWrap li[data-present-tab]').forEach((li) => {
        li.classList.toggle('current', li.dataset.presentTab === activeTab);
    });

    const listEl = root.querySelector('#PresentList');
    const histEl = root.querySelector('#PresentHistory');
    if (listEl) listEl.style.display = activeTab === 'list' ? 'block' : 'none';
    if (histEl) histEl.style.display = activeTab === 'history' ? 'block' : 'none';

    if (activeTab === 'list') renderPresentList();
    else renderPresentHistory();
}

function attachDragScroll(scrollEl) {
    if (!scrollEl) return;
    let dragging = false;
    let startY = 0;
    let startTop = 0;
    let moved = false;
    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        startY = e.clientY;
        startTop = scrollEl.scrollTop;
    });
    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const s = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / s;
        if (!moved && Math.abs(dy) > 6) {
            moved = true;
            markDragScroll();
        }
        if (moved) scrollEl.scrollTop = startTop - dy;
    });
    const end = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll();
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
}

function bindEventsOnce() {
    if (boundOnce) return;
    const root = getRoot();
    if (!root) return;
    boundOnce = true;

    attachDragScroll(root.querySelector('#PresentList #presentScrollWrap'));
    attachDragScroll(root.querySelector('#PresentHistory #presentScrollWrap'));

    root.querySelector('#presentTabBtnWrap')?.addEventListener('click', (e) => {
        const tab = e.target.closest('li[data-present-tab]');
        if (!tab || tab.classList.contains('current')) return;
        e.preventDefault();
        setActiveTab(tab.dataset.presentTab);
    });

    root.querySelector('#PresentList .receiveBtn[data-receive-type="ALL"]')?.addEventListener('click', (e) => {
        if (e.currentTarget.classList.contains('off')) return;
        e.preventDefault();
        claimAllPresents();
    });

    root.querySelector('#PresentList #presentInner')?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const btn = e.target.closest('.singleReceiveBtn[data-present-id]');
        if (!btn) return;
        e.preventDefault();
        claimPresentById(btn.dataset.presentId);
    });

    root.querySelector('#PresentHistory #filterTab')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-id]');
        if (!li || li.classList.contains('current')) return;
        e.preventDefault();
        activeHistoryFilter = li.dataset.id || 'ALL';
        root.querySelectorAll('#PresentHistory #filterTab li').forEach((el) => {
            el.classList.toggle('current', el === li);
        });
        renderPresentHistory();
    });
}

export async function enterPresentList({ tab = 'list' } = {}) {
    bindEventsOnce();
    stopVoice();
    clearStageModels();
    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    await changeBg(PRESENT_BG, { visible: true, autoplay: true, crossfadeMs: 250 }).catch(() =>
        changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 250 }).catch(() => {})
    );
    const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
    setCommittedHomeBg(savedBg);
    startBgm(savedBg.bgmFile, { autoplay: true, crossfadeMs: 300 }).catch(() =>
        startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true, crossfadeMs: 300 }).catch(() => {})
    );
    setActiveTab(tab);
}

export function leavePresentList() {
    closeReceivePopup({ immediate: true });
}
