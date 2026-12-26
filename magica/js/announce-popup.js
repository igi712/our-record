// magica/js/announce-popup.js — Home Screen Announcements popup & banner catalog

import { magicaUrl } from './paths.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const READ_STORAGE_KEY = 'mrReadAnnounces';

export const ANNOUNCE_ENTRIES = Object.freeze([
    {
        id: 'news_last_story',
        category: 'NEW',
        date: '07/31',
        fullDate: '2024/07/31',
        subject: '"The Heart is One Year, Ten Thousand Years" Last Story Added!',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0750_m.png'),
        bannerText: 'Released!',
        bannerLink: '#/MainQuest',
        actionLabel: 'Main Story',
        actionHref: '#/MainQuest',
        body: [
            'Thank you for playing Magia Record.',
            'The final story chapter, <b>"The Heart is One Year, Ten Thousand Years"</b> (心は一年一万年), has been added to the Story Archive alongside <b>Arc 1</b>, <b>Arc 2</b>, <b>Puella Historia</b>, and <b>scene0</b>.',
            '<b>■ How to View</b><br>Select <b>Quests → Main Story</b> from the Home screen, or visit <b>Other → Archive → Story</b> to replay any chapter at any time.',
            '<b>■ Notes</b><br>• English translations are loaded automatically when available.<br>• Story voices and background music can be adjusted from <b>Settings</b>.',
        ],
    },
    {
        id: 'news_mvd_rerun',
        category: 'NEW',
        date: '07/01',
        fullDate: '2024/07/01',
        subject: '[Rerun] Event "Kamihama MVD: Iroha Tamaki\'s Case Files"',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0737_m.png'),
        bannerText: 'Period: 7/1 ~ 7/12 14:59 JST',
        bannerLink: '#/EventQuest',
        actionLabel: 'Go to Events',
        actionHref: '#/EventQuest',
        body: [
            'Thank you for playing Magia Record.',
            'The rerun event <b>"Kamihama Multi Verse Detective — Iroha Tamaki\'s Case Files"</b> is now available in the Event Story Archive!',
            '<b>■ Event Details</b><br>Follow Detective Iroha Tamaki as she investigates bizarre mysteries across alternate Kamihama timelines.',
            '<b>■ Notes</b><br>• Event stories can also be replayed from <b>Archive → Story → Event Story</b>.<br>• Event schedule and contents are subject to change without notice.',
        ],
    },
    {
        id: 'news_gw_campaign',
        category: 'NEW',
        date: '04/26',
        fullDate: '2024/04/26',
        subject: 'Golden Week Campaign Now Underway!',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0742_m.png'),
        bannerText: 'Period: 4/26 ~ 5/10 23:59 JST',
        actionLabel: 'Open Present Box',
        actionHref: '#/PresentList',
        body: [
            'Thank you for playing Magia Record.',
            'To celebrate Golden Week, a special <b>Golden Week Campaign</b> is now underway!',
            '<b>■ Campaign Details</b><br>1. <b>Commemorative Login Bonus:</b> Claim Magia Stones, Fate Weave Tickets, and AP Recovery Potions from your <b>Present Box</b>.<br>2. <b>Free Fate Weave Simulation:</b> Try the Premium, Selectable Pickup, and Normal Fate Weaves.<br>3. <b>Home Customization:</b> Dress up Mikazuki Villa Magical Girls with special Home outfits and backgrounds.',
            '<b>■ Notes</b><br>• Gifts sent to your Present Box have no expiration date in Archive mode.',
        ],
    },
    {
        id: 'news_outfit_correlation',
        category: 'NEW',
        date: '06/14',
        fullDate: '2024/06/14',
        subject: '"Outfit Correlation for the Future — Stories Told Through Art"',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0747_m.png'),
        bannerText: 'Special Feature Now Available',
        actionLabel: 'Go to Magical Girls',
        actionHref: '#/CharaListTop',
        body: [
            'Thank you for playing Magia Record.',
            'The special showcase <b>"Outfit Correlation for the Future — Stories Told Through Art"</b> (未来への装関関係 絵から物語る) featuring Alina Gray and Karin Misono is now live.',
            '<b>■ Details</b><br>Explore Magical Girl Live2D outfits, Home screen costumes, voice lines, and Camera Mode poses from your <b>Magical Girls</b> screen or the <b>Archive</b>.',
        ],
    },
    {
        id: 'news_madoka_bday',
        category: 'NEW',
        date: '10/03',
        fullDate: '2024/10/03',
        subject: 'Happy Birthday, Madoka Kaname! (10/3)',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0705_m.png'),
        bannerText: '10/3 Madoka Kaname Birthday',
        actionLabel: 'Open Archive',
        actionHref: '#/CollectionTop',
        body: [
            'Thank you for playing Magia Record.',
            'Today, October 3rd, is <b>Madoka Kaname\'s Birthday</b>!',
            '<b>■ Birthday Celebration Details</b><br>• Set Madoka Kaname as your Favorite Magical Girl on the Home screen to hear her special voice lines.<br>• View Madoka Kaname\'s card artwork, Doppel, and transformation movie in <b>Archive → Magical Girls</b>.',
        ],
    },
    {
        id: 'news_madoka_gacha',
        category: 'NEW',
        date: '06/25',
        fullDate: '2024/06/25',
        subject: 'Release Commemoration: Madoka Kaname Pickup Fate Weave',
        bannerSrc: magicaUrl('resource/image_web/banner/announce/banner_0001_m.png'),
        bannerText: 'Featured ★4 Magical Girl Rate Up!',
        bannerLink: '#/GachaTop',
        actionLabel: 'Go to Fate Weave',
        actionHref: '#/GachaTop',
        body: [
            'Thank you for playing Magia Record.',
            'The <b>Madoka Kaname Pickup Fate Weave</b> and <b>Selectable Pickup Fate Weave</b> are currently live.',
            '<b>■ Featured Magical Girl</b><br>• ★4 Madoka Kaname (Light / Heal)<br>• Plus Selectable Pickup & Premium Fate Weave banners.',
            '<b>■ Notes</b><br>• Tap or long-press any Magical Girl or Memoria in Fate Weave Results, History, or Details to view full stats and skills.<br>• Rates are listed under the <b>Details</b> button on the Fate Weave screen.',
        ],
    },
    {
        id: 'mnt_complete',
        category: 'MNT',
        date: '07/31',
        fullDate: '2024/07/31',
        subject: '[Completed] Scheduled Maintenance Notice',
        body: [
            'Thank you for playing Magia Record.',
            'Scheduled maintenance has been completed. Thank you for your patience and cooperation.',
            '<b>■ Compensation</b><br>Commemorative Magia Stones and Fate Weave Tickets have been delivered to your <b>Present Box</b>.',
            '<b>■ Archive Mode Notice</b><br>All settings, Favorite Magical Girl, Home Background, Fate Weave history, and Present Box data are stored locally in your browser.',
        ],
    },
    {
        id: 'upd_ver36',
        category: 'UPD',
        date: '07/31',
        fullDate: '2024/07/31',
        subject: 'App Update Details — Present Box, Announcements & Fate Weave',
        body: [
            'Thank you for playing Magia Record.',
            'The following updates and improvements have been applied:',
            '<b>■ Updates</b><br>• Added <b>Present Box</b> and <b>Present History</b> with category filters and reward claiming.<br>• Added <b>Announcements</b> viewer with pickup banners and News / Maintenance / Updates tabs.<br>• Added tap and long-press detail inspection for Magical Girls, Memoria, and Items in <b>Fate Weave Results</b>, <b>History</b>, and <b>Details</b>.<br>• Enabled top status bar shortcuts (Magia Stones +, AP +, Help ?) and Profile comment editing.',
        ],
    },
]);

export const HOME_BANNERS = Object.freeze(
    ANNOUNCE_ENTRIES.filter((entry) => Boolean(entry.bannerSrc)).map((entry) => ({
        id: entry.id,
        src: entry.bannerSrc,
        bannerText: entry.bannerText || '',
        bannerLink: entry.bannerLink || '',
        announcementId: entry.bannerLink ? '' : entry.id,
    }))
);

const CATEGORY_LABELS = Object.freeze({
    NEW: 'News',
    MNT: 'Maintenance',
    UPD: 'Updates',
});

let activeEl = null;
let activeController = null;
let activeCategory = 'NEW';
let activeDetailId = null;
let closeAnimTimer = null;

function loadReadSet() {
    try {
        const raw = localStorage.getItem(READ_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr : []);
    } catch {
        return new Set();
    }
}

function markRead(id) {
    const set = loadReadSet();
    if (set.has(id)) return;
    set.add(id);
    try {
        localStorage.setItem(READ_STORAGE_KEY, JSON.stringify([...set]));
    } catch {}
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function syncBounds(area, popEl) {
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (!camera || !vp) return;
    const s = camera.scale?.x ?? 1;
    area.style.left = `${camera.x}px`;
    area.style.top = `${camera.y}px`;
    area.style.width = `${vp.viewW * s}px`;
    area.style.height = `${vp.viewH * s}px`;
    const stage = popEl?.querySelector('.announceStage');
    if (stage) {
        stage.style.width = `${vp.viewW}px`;
        stage.style.height = `${vp.viewH}px`;
        stage.style.transform = s !== 1 ? `scale(${s})` : '';
    }
}

function attachDragScroll(scrollEl, signal) {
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
    }, { signal });
    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const s = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / s;
        if (!moved && Math.abs(dy) > 6) {
            moved = true;
            markDragScroll();
        }
        if (moved) scrollEl.scrollTop = startTop - dy;
    }, { signal });
    const end = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll();
    };
    window.addEventListener('pointerup', end, { signal });
    window.addEventListener('pointercancel', end, { signal });
}

export function closeAnnouncePopup({ immediate = false } = {}) {
    if (closeAnimTimer) {
        clearTimeout(closeAnimTimer);
        closeAnimTimer = null;
    }
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    const el = activeEl;
    activeEl = null;
    activeDetailId = null;

    const clearCurtainIfEmpty = () => {
        const area = document.getElementById('popupArea');
        const curtain = area?.querySelector('#popupCurtain');
        if (curtain && area && !area.querySelector('.popupContent, .announcementPopup')) {
            curtain.classList.remove('show');
        }
    };

    if (!el) {
        clearCurtainIfEmpty();
        return;
    }
    if (immediate) {
        el.remove();
        clearCurtainIfEmpty();
        return;
    }
    el.classList.remove('open');
    el.classList.add('close');
    closeAnimTimer = setTimeout(() => {
        closeAnimTimer = null;
        el.remove();
        clearCurtainIfEmpty();
    }, 200);
}

function syncTabNewBadges(popEl) {
    const readSet = loadReadSet();
    popEl.querySelectorAll('#announceTab li[data-category]').forEach((li) => {
        const cat = li.dataset.category;
        const hasUnread = ANNOUNCE_ENTRIES.some((e) => e.category === cat && !readSet.has(e.id));
        li.classList.toggle('newIcon', hasUnread);
    });
}

function renderList(popEl) {
    const readSet = loadReadSet();
    syncTabNewBadges(popEl);
    const listUl = popEl.querySelector('.announceTitle');
    if (!listUl) return;

    const items = ANNOUNCE_ENTRIES.filter((entry) => entry.category === activeCategory);
    if (items.length === 0) {
        listUl.innerHTML = '<li class="announceEmpty">No announcements.</li>';
        return;
    }

    listUl.innerHTML = items.map((entry) => {
        const isUnread = !readSet.has(entry.id);
        return `
            <li class="commonFrame4 TE se_decide titleList ${escapeHtml(entry.category)}${isUnread ? ' newIcon' : ''}" data-announce-id="${escapeHtml(entry.id)}">
                <span class="announceDate">
                    <div class="newMark"></div>
                    <span class="dates c_gold">${escapeHtml(entry.date)}</span>
                </span>
                <span class="announceMultiLine">${escapeHtml(entry.subject)}</span>
            </li>
        `;
    }).join('');
}

function showDetail(popEl, id) {
    const entry = ANNOUNCE_ENTRIES.find((a) => a.id === id);
    if (!entry) return;
    activeDetailId = entry.id;
    markRead(entry.id);

    const listWrap = popEl.querySelector('.announceList');
    const detailWrap = popEl.querySelector('.announceText');
    if (listWrap) listWrap.classList.add('none');
    if (detailWrap) detailWrap.classList.remove('none');

    const newsField = popEl.querySelector('.announceScroll3 .newsField');
    const scrollWrap = popEl.querySelector('.announceScroll3 #scrollTextWrap');
    if (!newsField) return;

    const bannerHtml = entry.bannerSrc
        ? `<img class="detailBannerImg" src="${entry.bannerSrc}" alt="">`
        : '';
    const actionBtnHtml = entry.actionHref
        ? `<span class="btn b_pink se_decide TE announceNavBtn" data-href="${escapeHtml(entry.actionHref)}"><span class="b_screen"></span>${escapeHtml(entry.actionLabel || 'Go')}</span>`
        : '';

    newsField.innerHTML = `
        <li class="newsTitle announceTextsTitle commonFrame4" id="announceTitle">
            <span id="categoryBanner">${escapeHtml(CATEGORY_LABELS[entry.category] || 'News')}</span>
            <span class="announceMultiLine">${escapeHtml(entry.subject)}</span>
            <span id="innerDate" class="c_gold">${escapeHtml(entry.fullDate || entry.date)}</span>
        </li>
        <li class="newsTextField">
            ${bannerHtml}
            ${entry.body.map((p) => `<p>${p}</p>`).join('')}
        </li>
        <li class="detailActions">
            <span class="newsClose btn b_white TE se_cancel announceBackBtn"><span class="b_screen"></span>Back</span>
            ${actionBtnHtml}
        </li>
    `;
    if (scrollWrap) scrollWrap.scrollTop = 0;
}

function showListView(popEl) {
    activeDetailId = null;
    popEl.querySelector('.announceText')?.classList.add('none');
    popEl.querySelector('.announceList')?.classList.remove('none');
    renderList(popEl);
}

export function openAnnouncePopup({ announceId = null, category = 'NEW' } = {}) {
    closeAnnouncePopup({ immediate: true });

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
    curtain.classList.add('show');

    activeCategory = category || 'NEW';
    activeDetailId = null;

    const bannersHtml = HOME_BANNERS.map((b) => `
        <div class="pickUpEvent TE se_decide" ${b.bannerLink ? `data-href="${escapeHtml(b.bannerLink)}"` : `data-announce-id="${escapeHtml(b.announcementId)}"`}>
            ${b.bannerText ? `<div class="bannerText pointFrame">▼&nbsp;${escapeHtml(b.bannerText)}&nbsp;▼</div>` : ''}
            <img src="${b.src}" alt="">
        </div>
    `).join('');

    const pop = document.createElement('div');
    pop.className = 'popupContent announcementPopup open';
    pop.innerHTML = `
        <div class="announceStage">
            <span class="announceClose popupCloseBtn TE se_cancel"></span>
            <div class="popupInner">
                <p id="popupInfoDetailTitle" class="popupTitle">Announcements</p>
                <div class="popupTextArea">
                    <div class="announceList">
                        <div id="announceBannerArea" class="announceScroll1">
                            <div class="scrollBar">${bannersHtml}</div>
                        </div>
                        <ul id="announceTab" class="common_tab t_pink">
                            <li class="TE se_tabs announceBtn NEW${activeCategory === 'NEW' ? ' current' : ''}" data-category="NEW"><span>News</span><div class="newMark"></div></li>
                            <li class="TE se_tabs announceBtn MNT${activeCategory === 'MNT' ? ' current' : ''}" data-category="MNT"><span>Maintenance</span><div class="newMark"></div></li>
                            <li class="TE se_tabs announceBtn UPD${activeCategory === 'UPD' ? ' current' : ''}" data-category="UPD"><span>Updates</span><div class="newMark"></div></li>
                        </ul>
                        <div class="announceScroll2" id="newsScrollWarp">
                            <ul class="announceTitle scrollBar"></ul>
                        </div>
                        <div class="announceRightBg commonFrame2"></div>
                    </div>
                    <div class="announceText none">
                        <div class="announceScroll3">
                            <div id="scrollTextWrap">
                                <ul class="newsField scrollBar"></ul>
                            </div>
                        </div>
                        <div id="announceLeftImage"></div>
                        <div id="announceRightImage"></div>
                    </div>
                </div>
            </div>
        </div>
    `;

    syncBounds(area, pop);
    area.appendChild(pop);
    activeEl = pop;

    activeController = new AbortController();
    const { signal } = activeController;

    attachDragScroll(pop.querySelector('.announceScroll1'), signal);
    attachDragScroll(pop.querySelector('.announceScroll2'), signal);
    attachDragScroll(pop.querySelector('.announceScroll3 #scrollTextWrap'), signal);

    renderList(pop);
    if (announceId) {
        showDetail(pop, announceId);
    }

    pop.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;

        if (e.target.closest('.announceClose')) {
            e.preventDefault();
            e.stopPropagation();
            closeAnnouncePopup();
            return;
        }

        const tab = e.target.closest('#announceTab li[data-category]');
        if (tab) {
            e.preventDefault();
            activeCategory = tab.dataset.category || 'NEW';
            pop.querySelectorAll('#announceTab li').forEach((li) => {
                li.classList.toggle('current', li === tab);
            });
            renderList(pop);
            return;
        }

        const navBtn = e.target.closest('.announceNavBtn[data-href], .pickUpEvent[data-href]');
        if (navBtn) {
            e.preventDefault();
            const href = navBtn.dataset.href;
            closeAnnouncePopup({ immediate: true });
            if (href) window.location.hash = href;
            return;
        }

        const item = e.target.closest('[data-announce-id]');
        if (item) {
            e.preventDefault();
            showDetail(pop, item.dataset.announceId);
            return;
        }

        if (e.target.closest('.announceBackBtn')) {
            e.preventDefault();
            showListView(pop);
            return;
        }
    }, { signal });

    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (activeDetailId) showListView(pop);
        else closeAnnouncePopup();
    }, { signal });

    window.addEventListener('mrv2:viewportChange', () => {
        if (activeEl) syncBounds(area, activeEl);
    }, { signal });
}
