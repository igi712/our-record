// js/popups.js — Shared Magia Record popup controller (EtcPopup, MyProfilePopup, BgChangedPopup, FavChangedPopup, CharaFilterPopup)
//
// Lazily creates #popupArea + #popupCurtain on <body> (position: fixed,
// z-index 1000000; CSS in mypage.css & profile.css). Mounted outside the
// transformed #ui-layer so fixed positioning stays viewport-relative, and
// scales the inner popup box to window.cameraContainer.scale.x.

import { HOME_STATUS_DEMO } from './home-menu.js';
import { resolveMaReAssetsBase } from './viewer/model.js';
import { magicaUrl } from './paths.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const ETC_TEMPLATE = magicaUrl('template/etc/EtcPopup.html');
const PROFILE_TEMPLATE = magicaUrl('template/user/MyProfilePopup.html');
const CARD_SORT_TEMPLATE = magicaUrl('template/card/CardSort.html');
const CLOSE_ANIM_MS = 200;
const STORAGE_PLAYER_NAME_KEY = 'mrPlayerName';
const MAX_PLAYER_NAME_LEN = 12;

const PROFILE_DEMO = {
    userName: 'Mokyu',
    comment: '...',
    riche: '10000000',
    stage: '125',
    totalForces: '21862101',
    totalForcesRank: '2',
    followCount: '50',
    followerCount: '50',
    playerId: 'OURRECORD',
    freeRankLayer: 'Layer 36',
    mirrorsPts: '99999',
    mirrorsWins: '999'
};

export function getPlayerName() {
    try {
        const saved = localStorage.getItem(STORAGE_PLAYER_NAME_KEY);
        if (saved && saved.trim()) return saved.trim().slice(0, MAX_PLAYER_NAME_LEN);
    } catch {}
    return PROFILE_DEMO.userName;
}

export function setPlayerName(name) {
    const trimmed = String(name ?? '').trim().slice(0, MAX_PLAYER_NAME_LEN);
    if (!trimmed) return getPlayerName();
    try {
        localStorage.setItem(STORAGE_PLAYER_NAME_KEY, trimmed);
    } catch {}
    return trimmed;
}

export function getPlayerId() {
    return PROFILE_DEMO.playerId;
}

const TOUCH_SELECTOR = [
    '#popupArea .etcPopWrap .se_decide',
    '#popupArea #myProfile .profBtn',
    '#popupArea #myProfile .bgChangeBtn',
    '#popupArea #myProfile .leaderChangeBtn',
    '#popupArea #myProfile .totalForcesHelpBtn',
    '#popupArea #myProfile .arenaHelpBtn',
    '#popupArea #bgChangePop .decideBtn',
    '#popupArea #favChangePop .popupCloseBtn',
    '#popupArea #configNoticePop .popupCloseBtn',
    '#popupArea #configConfirmPop .popupCloseBtn',
    '#popupArea #configConfirmPop .decideBtn',
    '#popupArea #nameChangePopWrap .popupCloseBtn',
    '#popupArea #nameChangePopWrap .decideBtn',
    '#popupArea .uiHidePop .popupCloseBtn',
    '#popupArea .uiHidePop .decideBtn',
    '#popupArea #cameraSavedPop .popupCloseBtn',
    '#popupArea #cameraHelpPop .popupCloseBtn',
    '#popupArea #sortFilterPop .filterAtt',
    '#popupArea #sortFilterPop .filterRank',
    '#popupArea #sortFilterPop .filterEnhance',
    '#popupArea #sortFilterPop .filterInitial',
    '#popupArea #sortFilterPop #filterNameClear',
    '#popupArea #sortFilterPop #cardSortBtnsArea .sort',
    '#popupArea .storyOutlinePop .popupCloseBtn',
    '#popupArea #stillListPopup .popupCloseBtn',
    '#popupArea #stillListPopup .arrow',
    '#popupArea #stillListPopup .imageWrap[data-index]',
    '#popupArea #storyNoticePop .popupCloseBtn',
    '#popupArea .puellaHistoriaOverviewPopup .decideBtn',
    '#popupArea .puellaHistoriaOverviewPopup .popupCloseBtn',
    '#popupArea .storyGuidePop .popupCloseBtn',
    '#popupArea .storyGuidePop .storyGuideTabBtn',
    '#popupArea .storyGuidePop .storyGuideOpenBtn'
].join(', ');

let popupArea = null;
let activePopup = null; // { kind: 'etc' | 'profile' | 'bgChanged' | 'favChanged' | 'sortFilter', el, canClose, onChangeBackground, onChangeFavorite, onConfirm, onApply }
let pending = false;
let bound = false;
let etcTemplateCache = null;
let profileTemplateCache = null;
let cardSortTemplateCache = null;
let cardArtRequestToken = 0;

function syncPopupAreaBounds() {
    if (!popupArea) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (!camera || !vp) return;
    const scale = camera.scale?.x ?? 1;
    popupArea.style.left = `${camera.x}px`;
    popupArea.style.top = `${camera.y}px`;
    popupArea.style.width = `${vp.viewW * scale}px`;
    popupArea.style.height = `${vp.viewH * scale}px`;
}

function ensurePopupArea() {
    if (popupArea) {
        syncPopupAreaBounds();
        return popupArea;
    }
    popupArea = document.getElementById('popupArea');
    if (!popupArea) {
        popupArea = document.createElement('div');
        popupArea.id = 'popupArea';
        document.body.appendChild(popupArea);
    }
    if (!popupArea.querySelector('#popupCurtain')) {
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        popupArea.prepend(curtain);
    }
    syncPopupAreaBounds();
    return popupArea;
}

function applyPopupScale(innerEl) {
    if (!innerEl) return;
    const s = window.cameraContainer?.scale?.x ?? 1;
    const isPortrait = Boolean(innerEl.closest('.portrait'));
    if (s !== 1 || isPortrait) {
        innerEl.style.transformOrigin = 'center center';
        innerEl.style.transform = isPortrait
            ? (s !== 1 ? `scale(${s}) rotate(270deg)` : 'rotate(270deg)')
            : `scale(${s})`;
    } else {
        innerEl.style.transformOrigin = '';
        innerEl.style.transform = '';
    }
}

async function fetchTemplate(url, kind) {
    if (kind === 'etc' && etcTemplateCache) return etcTemplateCache;
    if (kind === 'profile' && profileTemplateCache) return profileTemplateCache;
    if (kind === 'sortFilter' && cardSortTemplateCache) return cardSortTemplateCache;
    const resp = await fetch(url, { cache: 'no-cache' });
    if (!resp.ok) throw new Error(`Failed to fetch ${url}: ${resp.status}`);
    const html = await resp.text();
    if (kind === 'etc') etcTemplateCache = html;
    if (kind === 'profile') profileTemplateCache = html;
    if (kind === 'sortFilter') cardSortTemplateCache = html;
    return html;
}

let stillDetailController = null;

function syncStillDetailBounds(detail) {
    if (!detail) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        detail.style.left = `${Math.floor(camera.x)}px`;
        detail.style.top = `${Math.floor(camera.y)}px`;
        detail.style.width = `${Math.ceil(vp.viewW * scale)}px`;
        detail.style.height = `${Math.ceil(vp.viewH * scale)}px`;
    } else {
        detail.style.left = '0px';
        detail.style.top = '0px';
        detail.style.width = '100vw';
        detail.style.height = '100vh';
    }
}

function closeStillDetail() {
    if (stillDetailController) {
        stillDetailController.abort();
        stillDetailController = null;
    }
    const detail = document.getElementById('stillDetail');
    if (detail) detail.remove();
}

function closeActivePopup({ immediate = false } = {}) {
    closeStillDetail();
    if (!activePopup) return;
    const closing = activePopup;
    activePopup = null;
    cardArtRequestToken++;

    const curtain = popupArea ? popupArea.querySelector('#popupCurtain') : null;
    if (curtain) curtain.classList.remove('show');

    const el = closing.el;
    if (el) {
        if (immediate) {
            el.remove();
        } else {
            el.classList.remove('open');
            el.classList.add('close');
            setTimeout(() => el.remove(), CLOSE_ANIM_MS);
        }
    }
    if (typeof closing.onClose === 'function') {
        try { closing.onClose(); } catch (err) { console.error('[popups] onClose failed:', err); }
    }
}

export async function openEtcPopup() {
    if (activePopup?.kind === 'etc' || pending) return;
    if (activePopup) closeActivePopup({ immediate: true });
    pending = true;
    try {
        const html = await fetchTemplate(ETC_TEMPLATE, 'etc');
        const area = ensurePopupArea();

        const el = document.createElement('div');
        el.className = 'popupContent open etcPop';
        el.innerHTML = html;
        area.appendChild(el);

        applyPopupScale(el.querySelector('.etcPopInner'));

        const curtain = area.querySelector('#popupCurtain');
        if (curtain) curtain.classList.add('show');
        activePopup = { kind: 'etc', el, canClose: true };
        bindEvents();
    } catch (err) {
        console.error('[popups] EtcPopup open failed:', err);
    } finally {
        pending = false;
    }
}

export function closeEtcPopup() {
    if (activePopup?.kind === 'etc') closeActivePopup();
}

export function closeStoryPopup() {
    if (
        activePopup?.kind === 'storyOutline' ||
        activePopup?.kind === 'storyGallery' ||
        activePopup?.kind === 'storyNotice' ||
        activePopup?.kind === 'puellaHistoriaOverview'
    ) {
        closeActivePopup({ immediate: true });
    } else {
        closeStillDetail();
    }
}

export function openStoryNoticePopup({
    title = 'Story Confirmation',
    message = '',
    buttonLabel = 'OK',
    className = '',
    buttonClass = 'b_white',
    allowHtml = false,
    onClose = null
} = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'storyNoticePop';
    el.className = `popupContent open typeC${className ? ` ${className}` : ''}`;

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const titleEl = document.createElement('div');
    titleEl.className = 'popupTitle';
    titleEl.textContent = title;

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    if (allowHtml) textArea.innerHTML = message;
    else textArea.textContent = message;

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const btn = document.createElement('span');
    btn.className = `popupCloseBtn btn ${buttonClass} TE se_decide`;
    const screen = document.createElement('span');
    screen.className = 'b_screen';
    btn.appendChild(screen);
    btn.appendChild(document.createTextNode(buttonLabel));
    td.appendChild(btn);
    tr.appendChild(td);
    btnTable.appendChild(tr);

    inner.appendChild(closeX);
    inner.appendChild(titleEl);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'storyNotice',
        el,
        canClose: true,
        onClose: typeof onClose === 'function' ? onClose : null
    };
    bindEvents();
}

async function loadOutlineCardArt(imgEl, cardId) {
    if (!imgEl || !cardId) return;
    const token = ++cardArtRequestToken;
    imgEl.classList.remove('loaded');

    const base = await resolveMaReAssetsBase().catch(() => '');
    if (!base || token !== cardArtRequestToken || !imgEl.isConnected) return;

    const root = String(base).replace(/\/$/, '').replace(/\/live2d_v4\/?$/, '');
    const url = `${root}/card/image/card_${cardId}_l.png`;
    imgEl.onerror = () => {
        imgEl.removeAttribute('src');
        imgEl.classList.remove('loaded');
    };
    imgEl.onload = () => {
        if (token === cardArtRequestToken && imgEl.isConnected) {
            imgEl.classList.add('loaded');
        }
    };
    imgEl.src = url;
}

export function openStoryOutlinePopup({ title = '', outline = '', defaultCardId = 10011, variant = '' } = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const isPh = variant === 'puellaHistoria';
    const el = document.createElement('div');
    el.className = isPh
        ? 'popupContent open typeA storyOutlinePop puellaHistoriaOutlinePopup'
        : 'popupContent open typeA storyOutlinePop';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const outlineRoot = document.createElement('div');
    outlineRoot.id = 'outline';

    if (isPh) {
        const bgWrap = document.createElement('div');
        bgWrap.className = 'bgWrap';
        inner.appendChild(bgWrap);
    }

    const closeX = document.createElement('span');
    closeX.className = 'closeDefault se_cancel popupCloseBtn TE';
    outlineRoot.appendChild(closeX);

    const outlineWrap = document.createElement('div');
    outlineWrap.className = 'outlineWrap commonFrame3';

    const titleEl = document.createElement('p');
    titleEl.className = 'popupTitle common_title';
    titleEl.textContent = title;
    outlineWrap.appendChild(titleEl);

    const outlineEl = document.createElement('p');
    outlineEl.className = 'outline';
    const lines = String(outline || '').replace(/＠/g, '\n').split('\n');
    lines.forEach((line, idx) => {
        if (idx > 0) outlineEl.appendChild(document.createElement('br'));
        outlineEl.appendChild(document.createTextNode(line));
    });
    outlineWrap.appendChild(outlineEl);
    outlineRoot.appendChild(outlineWrap);

    let imgEl = null;
    if (defaultCardId) {
        const charaImg = document.createElement('div');
        charaImg.className = 'charaImg';
        imgEl = document.createElement('img');
        imgEl.alt = '';
        charaImg.appendChild(imgEl);
        outlineRoot.appendChild(charaImg);
    }

    inner.appendChild(outlineRoot);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'storyOutline',
        el,
        canClose: true
    };
    bindEvents();

    if (imgEl && defaultCardId) {
        loadOutlineCardArt(imgEl, defaultCardId);
    }
}

const STORY_GUIDE_DEFAULT_OPEN_TIERS = new Set(['required', 'recommended', 'optional', 'skippable', 'unnecessary', 'mgs']);
const STORY_GUIDE_TIER_GLYPHS = {
    required: '!',
    recommended: '★',
    optional: '✦',
    skippable: '·',
    unnecessary: '–',
    mgs: 'M'
};

export function openStoryGuidePopup({
    chapterLabel = '',
    isFinale = false,
    beforeItems = [],
    afterItems = [],
    tiers = [],
    onNavigate = null
} = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.className = 'popupContent open typeB storyGuidePop';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'closeDefault se_cancel popupCloseBtn TE';
    inner.appendChild(closeX);

    const titleEl = document.createElement('p');
    titleEl.className = 'popupTitle';
    titleEl.textContent = chapterLabel ? `Story Guide: ${chapterLabel}` : 'Story Guide';
    inner.appendChild(titleEl);

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';

    const toolbar = document.createElement('div');
    toolbar.className = 'storyGuideToolbar';

    const tabsWrap = document.createElement('ul');
    tabsWrap.className = 'storyGuideTabs common_tab t_pink';

    const beforeBtn = document.createElement('li');
    beforeBtn.className = 'storyGuideTabBtn TE se_tabs';
    beforeBtn.textContent = 'Before This Chapter';

    const afterBtn = document.createElement('li');
    afterBtn.className = 'storyGuideTabBtn TE se_tabs';
    afterBtn.textContent = isFinale ? 'After Finale' : 'After This Chapter';

    tabsWrap.appendChild(beforeBtn);
    tabsWrap.appendChild(afterBtn);
    toolbar.appendChild(tabsWrap);

    textArea.appendChild(toolbar);

    const scrollEl = document.createElement('div');
    scrollEl.className = 'storyGuideScroll';
    textArea.appendChild(scrollEl);

    inner.appendChild(textArea);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    // Drag-to-scroll on .storyGuideScroll
    let dragging = false;
    let dragged = false;
    let dragStartY = 0;
    let dragStartTop = 0;
    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        dragged = false;
        dragStartY = e.clientY;
        dragStartTop = scrollEl.scrollTop;
    });
    const onDragMove = (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - dragStartY) / scale;
        if (Math.abs(dy) > 6) dragged = true;
        if (dragged) scrollEl.scrollTop = dragStartTop - dy;
    };
    const onDragEnd = () => { dragging = false; };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragEnd);

    const tierMetaList = tiers.length > 0 ? tiers : [
        { id: 'required', label: 'Required' },
        { id: 'recommended', label: 'Recommended' },
        { id: 'optional', label: 'Optional' },
        { id: 'skippable', label: 'Skippable' },
        { id: 'unnecessary', label: 'Unnecessary' },
        { id: 'mgs', label: 'Other Magical Girl Stories' }
    ];

    let activeSide = (beforeItems.length === 0 && afterItems.length > 0) ? 'after' : 'before';

    const render = () => {
        const items = activeSide === 'before' ? beforeItems : afterItems;

        beforeBtn.classList.toggle('current', activeSide === 'before');
        afterBtn.classList.toggle('current', activeSide === 'after');

        scrollEl.innerHTML = '';
        scrollEl.scrollTop = 0;

        if (items.length === 0) {
            const empty = document.createElement('p');
            empty.className = 'storyGuideEmpty';
            empty.textContent = 'No related side stories listed for this window.';
            scrollEl.appendChild(empty);
            return;
        }

        for (const tierMeta of tierMetaList) {
            const groupItems = items.filter((it) => it.tier === tierMeta.id);
            if (groupItems.length === 0) continue;

            const isOpenByDefault = STORY_GUIDE_DEFAULT_OPEN_TIERS.has(tierMeta.id);

            const groupEl = document.createElement('div');
            groupEl.className = 'storyGuideTierGroup';

            const hdr = document.createElement('div');
            hdr.className = 'storyGuideTierBar commonFrame4 se_tabs';

            const badge = document.createElement('span');
            badge.className = `storyGuideTierBadge tier-${tierMeta.id}`;
            badge.textContent = STORY_GUIDE_TIER_GLYPHS[tierMeta.id] || '•';
            hdr.appendChild(badge);

            const hdrTitle = document.createElement('span');
            hdrTitle.textContent = tierMeta.label;
            hdr.appendChild(hdrTitle);

            const arrow = document.createElement('span');
            arrow.className = `panArrow${isOpenByDefault ? ' on' : ''}`;
            hdr.appendChild(arrow);

            const bodyWrap = document.createElement('div');
            bodyWrap.className = `storyGuideTierBody${isOpenByDefault ? ' on' : ''}`;

            hdr.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (dragged) return;
                const open = !bodyWrap.classList.contains('on');
                bodyWrap.classList.toggle('on', open);
                arrow.classList.toggle('on', open);
            });

            groupEl.appendChild(hdr);

            for (const item of groupItems) {
                const row = document.createElement('div');
                row.className = 'storyGuideRow commonFrame3';

                const body = document.createElement('div');
                body.className = 'storyGuideRowBody';

                const itemTitle = document.createElement('p');
                itemTitle.className = 'storyGuideItemTitle';
                itemTitle.textContent = item.title;
                body.appendChild(itemTitle);

                if (item.note) {
                    const noteEl = document.createElement('p');
                    noteEl.className = 'storyGuideItemNote';
                    noteEl.textContent = item.note;
                    body.appendChild(noteEl);
                }

                const navigateTarget = (target) => {
                    if (!target) return;
                    closeActivePopup({ immediate: true });
                    if (typeof onNavigate === 'function') {
                        onNavigate(target);
                    } else if (target.route) {
                        window.location.hash = target.route;
                    } else if (target.tab && target.key) {
                        window.location.hash = `#/StoryCollection?tab=${encodeURIComponent(target.tab)}&open=${encodeURIComponent(target.key)}`;
                    }
                };

                if (Array.isArray(item.prereqs) && item.prereqs.length > 0) {
                    const prEl = document.createElement('p');
                    prEl.className = 'storyGuideItemPrereq';
                    prEl.appendChild(document.createTextNode('Requires: '));
                    item.prereqs.forEach((pr, idx) => {
                        if (idx > 0) prEl.appendChild(document.createTextNode(', '));
                        if (pr.target && (pr.target.route || (pr.target.tab && pr.target.key))) {
                            const link = document.createElement('a');
                            link.className = 'storyGuidePrereqLink se_decide';
                            link.href = 'javascript:void(0)';
                            link.textContent = pr.label;
                            link.addEventListener('click', (e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                if (dragged) return;
                                navigateTarget(pr.target);
                            });
                            prEl.appendChild(link);
                        } else {
                            prEl.appendChild(document.createTextNode(pr.label));
                        }
                    });
                    body.appendChild(prEl);
                } else if (item.prereq) {
                    const prEl = document.createElement('p');
                    prEl.className = 'storyGuideItemPrereq';
                    prEl.textContent = `Requires: ${item.prereq}`;
                    body.appendChild(prEl);
                }

                row.appendChild(body);

                if (item.target && (item.target.route || (item.target.tab && item.target.key))) {
                    const openBtn = document.createElement('span');
                    openBtn.className = 'storyGuideOpenBtn sb_gold_01 TE se_decide';
                    openBtn.textContent = 'Open';
                    openBtn.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        if (dragged) return;
                        navigateTarget(item.target);
                    });
                    row.appendChild(openBtn);
                } else {
                    const na = document.createElement('span');
                    na.className = 'storyGuideNoLink';
                    na.textContent = 'Not in Archive';
                    row.appendChild(na);
                }

                bodyWrap.appendChild(row);
            }

            groupEl.appendChild(bodyWrap);
            scrollEl.appendChild(groupEl);
        }
    };

    beforeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeSide !== 'before') {
            activeSide = 'before';
            render();
        }
    });
    afterBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (activeSide !== 'after') {
            activeSide = 'after';
            render();
        }
    });

    render();

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'storyGuide',
        el,
        canClose: true,
        onClose: () => {
            window.removeEventListener('pointermove', onDragMove);
            window.removeEventListener('pointerup', onDragEnd);
            window.removeEventListener('pointercancel', onDragEnd);
        }
    };
    bindEvents();
}

export function openPuellaHistoriaOverviewPopup({ title = '', text = '', img = '', decideText = 'Enter Era', onDecide = null } = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.className = 'popupContent open typeA puellaHistoriaOverviewPop';

    const inner = document.createElement('div');
    inner.className = 'popupInner puellaHistoriaOverviewPopup';

    const bgWrap = document.createElement('div');
    bgWrap.className = 'bgWrap';
    inner.appendChild(bgWrap);

    const closeX = document.createElement('span');
    closeX.className = 'closeDefault se_cancel popupCloseBtn TE';
    inner.appendChild(closeX);

    const titleEl = document.createElement('p');
    titleEl.id = 'popupInfoDetailTitle';
    titleEl.className = 'popupTitle common_title';
    titleEl.textContent = title;
    inner.appendChild(titleEl);

    if (img) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'mainImage';
        const imgEl = document.createElement('img');
        imgEl.alt = '';
        imgEl.src = img;
        imgWrap.appendChild(imgEl);
        inner.appendChild(imgWrap);
    }

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    const lines = String(text || '').replace(/＠/g, '\n').split('\n');
    lines.forEach((line, idx) => {
        if (idx > 0) textArea.appendChild(document.createElement('br'));
        textArea.appendChild(document.createTextNode(line));
    });
    inner.appendChild(textArea);

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    const decideBtn = document.createElement('span');
    decideBtn.className = 'decideBtn btn b_puellaHistoria TE se_decide';
    decideBtn.textContent = decideText;
    td.appendChild(decideBtn);
    tr.appendChild(td);
    btnTable.appendChild(tr);
    inner.appendChild(btnTable);

    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'puellaHistoriaOverview',
        el,
        canClose: true,
        onDecide: typeof onDecide === 'function' ? onDecide : null
    };
    bindEvents();
}

const prefetchedStillUrls = new Set();

function prefetchStillImageUrl(url) {
    if (!url || prefetchedStillUrls.has(url)) return;
    prefetchedStillUrls.add(url);
    const img = new Image();
    img.onload = img.onerror = () => {
        img.onload = null;
        img.onerror = null;
    };
    img.src = url;
}

async function prefetchFullStill(imgRelPath) {
    if (!imgRelPath) return;
    const base = await resolveMaReAssetsBase().catch(() => '');
    if (!base) return;
    const resourceRoot = String(base).replace(/\/$/, '').replace(/\/image_native\/live2d_v4\/?$/, '');
    prefetchStillImageUrl(`${resourceRoot}/scenario/img/${imgRelPath}`);
}

function prefetchGalleryThumbnails(gallery) {
    const list = Array.isArray(gallery?.stillList) ? gallery.stillList : [];
    for (const imgPath of list) {
        if (!imgPath) continue;
        prefetchStillImageUrl(magicaUrl(`resource/image_web/thumbnail/${imgPath.replace(/\.jpg$/i, '.png')}`));
    }
}

async function openStillDetail(imgRelPath) {
    if (!imgRelPath) return;
    closeStillDetail();

    const detail = document.createElement('div');
    detail.id = 'stillDetail';
    detail.className = 'se_cancel';

    const img = document.createElement('img');
    img.alt = '';
    detail.appendChild(img);
    detail.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeStillDetail();
    });
    stillDetailController = new AbortController();
    const { signal } = stillDetailController;
    const onBounds = () => syncStillDetailBounds(detail);
    syncStillDetailBounds(detail);
    window.addEventListener('mrv2:viewportChange', onBounds, { signal });
    window.addEventListener('resize', onBounds, { signal });
    document.body.appendChild(detail);

    const base = await resolveMaReAssetsBase().catch(() => '');
    if (!base || !detail.isConnected) return;
    const resourceRoot = String(base).replace(/\/$/, '').replace(/\/image_native\/live2d_v4\/?$/, '');
    img.src = `${resourceRoot}/scenario/img/${imgRelPath}`;
}

export function openStoryGalleryPopup({ galleries = [], initialChapterId } = {}) {
    if (!Array.isArray(galleries) || galleries.length === 0) {
        openStoryNoticePopup({
            title: 'Gallery',
            message: 'There are no images available to display.'
        });
        return;
    }

    const foundIdx = galleries.findIndex((g) => Number(g.chapterId) === Number(initialChapterId));
    let currentIndex = foundIdx >= 0 ? foundIdx : 0;

    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'stillListPopup';
    el.className = 'popupContent open typeB';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'closeDefault popupCloseBtn se_cancel TE';

    const titleEl = document.createElement('p');
    titleEl.id = 'popupInfoDetailTitle';
    titleEl.className = 'popupTitle common_title';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';

    const listWrap = document.createElement('div');
    listWrap.id = 'stillListWrap';
    listWrap.className = 'imageList';
    const scrollInner = document.createElement('div');
    scrollInner.className = 'scrollInner';
    listWrap.appendChild(scrollInner);
    textArea.appendChild(listWrap);

    inner.appendChild(closeX);
    inner.appendChild(titleEl);
    inner.appendChild(textArea);

    if (galleries.length > 1) {
        const leftArrow = document.createElement('div');
        leftArrow.className = 'arrowLeft arrow se_tabs TE';
        const rightArrow = document.createElement('div');
        rightArrow.className = 'arrowRight arrow se_tabs TE';
        inner.appendChild(leftArrow);
        inner.appendChild(rightArrow);
    }

    // Enable scale-aware drag-to-scroll on thumbnail list without leaking global listeners.
    const galleryController = new AbortController();
    const { signal: gallerySignal } = galleryController;
    let dragActive = false;
    let dragMoved = false;
    let dragStartY = 0;
    let dragStartScroll = 0;
    listWrap.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragActive = true;
        dragMoved = false;
        dragStartY = e.clientY;
        dragStartScroll = listWrap.scrollTop;
    }, { signal: gallerySignal });
    window.addEventListener('pointermove', (e) => {
        if (!dragActive || !listWrap.isConnected) {
            dragActive = false;
            return;
        }
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - dragStartY) / scale;
        if (!dragMoved && Math.abs(dy) > 6) {
            dragMoved = true;
            markDragScroll(140);
        }
        if (dragMoved) {
            listWrap.scrollTop = dragStartScroll - dy;
        }
    }, { signal: gallerySignal });
    const endDrag = () => {
        if (!dragActive) return;
        dragActive = false;
        if (dragMoved) markDragScroll(140);
    };
    window.addEventListener('pointerup', endDrag, { signal: gallerySignal });
    window.addEventListener('pointercancel', endDrag, { signal: gallerySignal });

    let hoverStillTimer = null;
    let hoveredStillPath = null;
    const clearHoverStill = () => {
        if (hoverStillTimer) {
            clearTimeout(hoverStillTimer);
            hoverStillTimer = null;
        }
        hoveredStillPath = null;
    };
    listWrap.addEventListener('pointerover', (e) => {
        if (dragActive) return;
        const tile = e.target.closest('.imageWrap[data-index]');
        if (!tile) return;
        const idx = Number(tile.dataset.index);
        const imgPath = galleries[currentIndex]?.stillList?.[idx];
        if (!imgPath || imgPath === hoveredStillPath) return;
        clearHoverStill();
        hoveredStillPath = imgPath;
        hoverStillTimer = setTimeout(() => {
            hoverStillTimer = null;
            if (!dragActive && listWrap.isConnected) {
                prefetchFullStill(imgPath).catch(() => {});
            }
        }, 150);
    });
    listWrap.addEventListener('pointerleave', clearHoverStill);

    const renderGalleryPage = () => {
        clearHoverStill();
        const gallery = galleries[currentIndex];
        if (!gallery) return;
        titleEl.textContent = gallery.title || 'Gallery';
        scrollInner.innerHTML = '';
        listWrap.scrollTop = 0;

        const list = Array.isArray(gallery.stillList) ? gallery.stillList : [];
        let cnt = 0;
        for (let i = 0; i < list.length; i++) {
            const imgPath = list[i];
            const cell = document.createElement('div');
            cell.className = 'imageWrap';
            if (imgPath) {
                cell.dataset.index = String(i);
                const thumbImg = document.createElement('img');
                thumbImg.className = 'thumbnail';
                thumbImg.loading = 'lazy';
                thumbImg.alt = '';
                thumbImg.src = magicaUrl(`resource/image_web/thumbnail/${imgPath.replace(/\.jpg$/i, '.png')}`);
                cell.appendChild(thumbImg);
            }
            scrollInner.appendChild(cell);
            cnt++;
        }

        const noImageCnt = cnt < 24 ? 24 - cnt : (cnt % 6 === 0 ? 0 : 6 - (cnt % 6));
        for (let i = 0; i < noImageCnt; i++) {
            const emptyCell = document.createElement('div');
            emptyCell.className = 'noImage';
            scrollInner.appendChild(emptyCell);
        }

        // Prefetch adjacent galleries' thumbnails so paging with left/right arrows has no pop-in.
        if (galleries.length > 1) {
            prefetchGalleryThumbnails(galleries[(currentIndex + 1) % galleries.length]);
            if (galleries.length > 2) {
                prefetchGalleryThumbnails(galleries[(currentIndex - 1 + galleries.length) % galleries.length]);
            }
        }
    };

    renderGalleryPage();

    el.appendChild(inner);
    area.appendChild(el);
    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'storyGallery',
        el,
        canClose: true,
        getIndex: () => currentIndex,
        setIndex: (next) => {
            currentIndex = (next + galleries.length) % galleries.length;
            renderGalleryPage();
        },
        getCurrentGallery: () => galleries[currentIndex],
        onClose: () => {
            clearHoverStill();
            galleryController.abort();
        }
    };
    bindEvents();
}

async function loadProfileCardArt(imgEl, charaId) {
    if (!imgEl) return;
    const token = ++cardArtRequestToken;
    imgEl.style.display = 'none';

    const base = await resolveMaReAssetsBase().catch(() => '');
    if (!base || token !== cardArtRequestToken || !imgEl.isConnected) return;

    const root = String(base).replace(/\/$/, '').replace(/\/live2d_v4\/?$/, '');
    let url = null;
    for (const suffix of ['5', '4', '1']) {
        const candidate = `${root}/card/image/card_${charaId}${suffix}_l.png`;
        try {
            const resp = await fetch(candidate, { method: 'HEAD' });
            if (resp.ok) {
                url = candidate;
                break;
            }
        } catch {}
    }

    if (token !== cardArtRequestToken || !imgEl.isConnected || !url) return;
    imgEl.onerror = () => {
        imgEl.removeAttribute('src');
        imgEl.style.display = 'none';
    };
    imgEl.onload = () => {
        if (token === cardArtRequestToken && imgEl.isConnected) {
            imgEl.style.display = '';
        }
    };
    imgEl.src = url;
}

function populateProfileDemo(rootEl) {
    const stoneText = document.querySelector('#money .pointWrap')?.textContent?.trim() || String(HOME_STATUS_DEMO.money);
    const setText = (sel, val) => {
        const el = rootEl.querySelector(sel);
        if (el) el.textContent = String(val);
    };
    setText('#myProfStone .pointWrap', stoneText);
    setText('#myProfHasRiche .pointWrap', PROFILE_DEMO.riche);
    setText('.profUserName', getPlayerName());
    setText('.userLevel', HOME_STATUS_DEMO.rank);
    setText('.reachingAccomplish', PROFILE_DEMO.stage);
    setText('#totalForces', PROFILE_DEMO.totalForces);
    setText('#totalForcesRanking', PROFILE_DEMO.totalForcesRank);
    setText('.userFollow', PROFILE_DEMO.followCount);
    setText('.userFollower', PROFILE_DEMO.followerCount);
    setText('.myprofUserId .colValue', getPlayerId());
    setText('.markWrap.freeRank', PROFILE_DEMO.freeRankLayer);
    const arenaNums = rootEl.querySelectorAll('.arenaParams .freeNum');
    if (arenaNums[0]) arenaNums[0].textContent = PROFILE_DEMO.mirrorsPts;
    if (arenaNums[1]) arenaNums[1].textContent = PROFILE_DEMO.mirrorsWins;
    setText('#followImageWrap .messageInner', PROFILE_DEMO.comment);
}

export async function openProfilePopup({ charaId = 1001, onChangeBackground, onChangeFavorite } = {}) {
    if (activePopup?.kind === 'profile' || pending) return;
    if (activePopup) closeActivePopup({ immediate: true });
    pending = true;
    try {
        const html = await fetchTemplate(PROFILE_TEMPLATE, 'profile');
        const area = ensurePopupArea();

        const el = document.createElement('div');
        el.className = 'popupContent open typeB userProfile';
        const inner = document.createElement('div');
        inner.className = 'popupInner';
        inner.innerHTML = html;
        el.appendChild(inner);
        area.appendChild(el);

        populateProfileDemo(inner);
        applyPopupScale(inner);

        const curtain = area.querySelector('#popupCurtain');
        if (curtain) curtain.classList.add('show');
        activePopup = {
            kind: 'profile',
            el,
            canClose: true,
            onChangeBackground: typeof onChangeBackground === 'function' ? onChangeBackground : null,
            onChangeFavorite: typeof onChangeFavorite === 'function' ? onChangeFavorite : null
        };
        bindEvents();

        loadProfileCardArt(inner.querySelector('#followImageWrap .charaImage'), charaId);
    } catch (err) {
        console.error('[popups] ProfilePopup open failed:', err);
    } finally {
        pending = false;
    }
}

export function closeProfilePopup() {
    if (activePopup?.kind === 'profile') closeActivePopup();
}

export function openBgChangedPopup(bgName, onConfirm) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'bgChangePop';
    el.className = 'popupContent open typeA';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = 'Changed';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.appendChild(document.createTextNode('Your Home Background has been'));
    textArea.appendChild(document.createElement('br'));
    textArea.appendChild(document.createTextNode(`changed to ${bgName}.`));

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="decideBtn btn b_pink TE se_decide"><span class="b_screen"></span>Home</span></td>
        </tr>`;

    inner.appendChild(title);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'bgChanged',
        el,
        canClose: false,
        onConfirm: typeof onConfirm === 'function' ? onConfirm : null
    };
    bindEvents();
}

export function openFavoriteChangedPopup(charaName) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'favChangePop';
    el.className = 'popupContent open typeC';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = 'Changed';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.textContent = `${charaName || 'Magical Girl'} has been set as your favorite.`;

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_decide"><span class="b_screen"></span>Close</span></td>
        </tr>`;

    inner.appendChild(closeX);
    inner.appendChild(title);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'favChanged',
        el,
        canClose: true
    };
    bindEvents();
}

export async function copyTextToClipboard(text) {
    const value = String(text ?? '');
    try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(value);
            return true;
        }
    } catch {}
    try {
        const ta = document.createElement('textarea');
        ta.value = value;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
    } catch {
        return false;
    }
}

export function openConfigNoticePopup(titleText, messageText, buttonLabel = 'OK') {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'configNoticePop';
    el.className = 'popupContent open typeC';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = titleText || '';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.textContent = messageText || '';

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_decide"><span class="b_screen"></span></span></td>
        </tr>`;
    btnTable.querySelector('.popupCloseBtn')?.appendChild(document.createTextNode(buttonLabel));

    inner.appendChild(closeX);
    inner.appendChild(title);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'configNotice',
        el,
        canClose: true
    };
    bindEvents();
}

export function openConfigConfirmPopup({
    title = '',
    message = '',
    confirmLabel = 'OK',
    cancelLabel = 'Cancel',
    onConfirm = null
} = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'configConfirmPop';
    el.className = 'popupContent open typeC';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const titleEl = document.createElement('div');
    titleEl.className = 'popupTitle';
    titleEl.textContent = title || '';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.textContent = message || '';

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_cancel"><span class="b_screen"></span></span></td>
            <td><span class="decideBtn btn b_pink TE se_decide"><span class="b_screen"></span></span></td>
        </tr>`;
    btnTable.querySelector('.popupCloseBtn')?.appendChild(document.createTextNode(cancelLabel));
    btnTable.querySelector('.decideBtn')?.appendChild(document.createTextNode(confirmLabel));

    inner.appendChild(closeX);
    inner.appendChild(titleEl);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'configConfirm',
        el,
        canClose: true,
        onConfirm: typeof onConfirm === 'function' ? onConfirm : null
    };
    bindEvents();
}

export function openNameChangePopup({ currentName, maxLength = MAX_PLAYER_NAME_LEN, onSave } = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'nameChangePopWrap';
    el.className = 'popupContent open typeC';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = 'Change Name';

    const initialValue = String(currentName ?? getPlayerName()).slice(0, maxLength);

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.innerHTML = `
        <div class="nameChangeBody">
            <p class="namePrompt">Please enter your new Player Name.</p>
            <div class="nameInputRow">
                <input id="changeName" class="commonFrame3" type="text" maxlength="${maxLength}" autocomplete="off">
                <span class="textCount"><span id="textCount">0</span>/${maxLength}</span>
            </div>
            <div id="nameChangeError" class="c_red"></div>
        </div>`;

    const inputEl = textArea.querySelector('#changeName');
    const countEl = textArea.querySelector('#textCount');
    const errorEl = textArea.querySelector('#nameChangeError');
    if (inputEl) {
        inputEl.value = initialValue;
        if (countEl) countEl.textContent = String(initialValue.length);
        inputEl.addEventListener('input', () => {
            if (countEl) countEl.textContent = String(inputEl.value.length);
            if (errorEl) errorEl.textContent = '';
        });
    }

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_cancel"><span class="b_screen"></span>Cancel</span></td>
            <td><span class="decideBtn btn b_pink TE se_decide"><span class="b_screen"></span>Change</span></td>
        </tr>`;

    inner.appendChild(closeX);
    inner.appendChild(title);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'nameChange',
        el,
        canClose: true,
        onSave: typeof onSave === 'function' ? onSave : null
    };
    bindEvents();

    requestAnimationFrame(() => {
        if (inputEl && inputEl.isConnected) {
            inputEl.focus();
            inputEl.select();
        }
    });
}

export function openUiHidePopup({ portrait = false, onConfirm } = {}) {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.className = 'popupContent open uiHidePop' + (portrait ? ' portrait' : '');

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.innerHTML = 'Hide the on-screen buttons?<br><br>Press and hold the screen<br>to display them again.';

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_cancel"><span class="b_screen"></span>Cancel</span></td>
            <td><span class="decideBtn btn b_pink TE se_decide"><span class="b_screen"></span>Hide</span></td>
        </tr>`;

    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.remove('show');
    activePopup = {
        kind: 'uiHide',
        el,
        canClose: false,
        onConfirm: typeof onConfirm === 'function' ? onConfirm : null
    };
    bindEvents();
}

export function openCameraSavedPopup() {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'cameraSavedPop';
    el.className = 'popupContent open typeC';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = 'Photo Mode';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.textContent = 'Photo saved!';

    const btnTable = document.createElement('table');
    btnTable.className = 'popupBtnArea';
    btnTable.innerHTML = `
        <tr>
            <td><span class="popupCloseBtn btn b_white TE se_decide"><span class="b_screen"></span>OK</span></td>
        </tr>`;

    inner.appendChild(closeX);
    inner.appendChild(title);
    inner.appendChild(textArea);
    inner.appendChild(btnTable);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'cameraSaved',
        el,
        canClose: true
    };
    bindEvents();
}

export function openCameraHelpPopup() {
    if (activePopup) closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    const el = document.createElement('div');
    el.id = 'cameraHelpPop';
    el.className = 'popupContent open typeB';

    const inner = document.createElement('div');
    inner.className = 'popupInner';

    const closeX = document.createElement('span');
    closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

    const title = document.createElement('div');
    title.className = 'popupTitle';
    title.textContent = 'Photo Mode';

    const textArea = document.createElement('div');
    textArea.className = 'popupTextArea';
    textArea.innerHTML = `
        <div id="HelpPopup">
            <div class="hiddenWrap" id="helpPopScrollOuter">
                <div class="scrollInner">
                    <div class="helpRows">
                        <div class="colLow se_tabs commonFrame4">Taking Photos of Magical Girls<span class="panArrow"></span></div>
                        <div class="colText">
                            Tap the MENU button on the Home screen to hide the side menus, then tap Options to open Photo Mode.<br><br>
                            ■ Photo Settings<br>
                            ・<strong>Change Position</strong>: Tap to cycle the Magical Girl's display position (5 presets for single units, 8 for dual units).<br>
                            ・<strong>Change Magical Girl</strong>: Choose which Magical Girl to photograph.<br>
                            ・<strong>Outfits</strong>: Switch between the Magical Girl's available outfits.<br>
                            ・<strong>Start Photo Session</strong>: Uses your device camera behind the Magical Girl (or keeps your Home background if unavailable). Tap the shutter button or use the 5-second Timer to save a photo.
                        </div>
                    </div>
                </div>
            </div>
        </div>`;

    inner.appendChild(closeX);
    inner.appendChild(title);
    inner.appendChild(textArea);
    el.appendChild(inner);
    area.appendChild(el);

    applyPopupScale(inner);

    const curtain = area.querySelector('#popupCurtain');
    if (curtain) curtain.classList.add('show');
    activePopup = {
        kind: 'cameraHelp',
        el,
        canClose: true
    };
    bindEvents();
}

const FILTER_GROUPS = [
    { selector: '.filterAtt', dataKey: 'typeFilter', prmIndex: 2, single: false },
    { selector: '.filterRank', dataKey: 'rankfilterId', prmIndex: 3, single: false },
    { selector: '.filterEnhance', dataKey: 'enhancefilterId', prmIndex: 4, single: true },
    { selector: '.filterInitial', dataKey: 'initialfilterId', prmIndex: 5, single: false }
];

function applyFilterStateToPopup(root, sortPrm) {
    for (const group of FILTER_GROUPS) {
        const raw = sortPrm?.[group.prmIndex] || null;
        const selected = raw ? new Set(String(raw).split(',').filter(Boolean)) : null;
        const buttons = root.querySelectorAll(group.selector);
        buttons.forEach((btn) => btn.classList.remove('current'));
        if (!selected || selected.size === 0 || selected.has('ALL')) {
            const allBtn = root.querySelector(`${group.selector}.ALL`);
            if (allBtn) allBtn.classList.add('current');
        } else {
            let matched = false;
            buttons.forEach((btn) => {
                const val = btn.dataset[group.dataKey];
                if (val && val !== 'ALL' && selected.has(val)) {
                    btn.classList.add('current');
                    matched = true;
                }
            });
            if (!matched) {
                const allBtn = root.querySelector(`${group.selector}.ALL`);
                if (allBtn) allBtn.classList.add('current');
            }
        }
    }
    const searchInput = root.querySelector('#charaFilterSearchInput');
    if (searchInput) {
        searchInput.value = sortPrm?.[6] ? String(sortPrm[6]) : '';
    }
}

function readFilterStateFromPopup(root) {
    const groups = FILTER_GROUPS.map((group) => {
        const allBtn = root.querySelector(`${group.selector}.ALL`);
        if (allBtn?.classList.contains('current')) return null;
        const vals = [];
        root.querySelectorAll(`${group.selector}.current`).forEach((btn) => {
            const val = btn.dataset[group.dataKey];
            if (val && val !== 'ALL') vals.push(val);
        });
        return vals.length ? vals.join(',') : null;
    });
    const searchVal = root.querySelector('#charaFilterSearchInput')?.value?.trim() || '';
    return [...groups, searchVal || null];
}

export async function openCharaFilterPopup(currentSortPrm, onApply) {
    if (pending) return;
    if (activePopup) closeActivePopup({ immediate: true });
    pending = true;
    try {
        const area = ensurePopupArea();
        const template = await fetchTemplate(CARD_SORT_TEMPLATE, 'sortFilter');

        const el = document.createElement('div');
        el.id = 'sortFilterPop';
        el.className = 'popupContent open typeB';

        const inner = document.createElement('div');
        inner.className = 'popupInner';

        const closeX = document.createElement('span');
        closeX.className = 'popupCloseBtn closeDefault se_cancel TE';

        const textArea = document.createElement('div');
        textArea.className = 'popupTextArea';
        textArea.innerHTML = template;

        inner.appendChild(closeX);
        inner.appendChild(textArea);
        el.appendChild(inner);
        area.appendChild(el);

        applyFilterStateToPopup(inner, currentSortPrm);
        applyPopupScale(inner);

        const curtain = area.querySelector('#popupCurtain');
        if (curtain) curtain.classList.add('show');
        activePopup = {
            kind: 'sortFilter',
            el,
            canClose: true,
            onApply: typeof onApply === 'function' ? onApply : null
        };
        bindEvents();
    } catch (err) {
        console.error('[popups] CharaFilterPopup open failed:', err);
    } finally {
        pending = false;
    }
}

function onPointerDown(e) {
    const btn = e.target.closest(TOUCH_SELECTOR);
    if (!btn) return;
    btn.classList.add('touch');
}

function onPointerUp() {
    if (!popupArea) return;
    popupArea.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
}

function submitActiveNameChange() {
    if (!activePopup || activePopup.kind !== 'nameChange') return;
    const inputEl = activePopup.el.querySelector('#changeName');
    const errorEl = activePopup.el.querySelector('#nameChangeError');
    const trimmed = String(inputEl?.value ?? '').trim();
    if (!trimmed) {
        if (errorEl) errorEl.textContent = 'Enter your Player Name.';
        inputEl?.focus();
        return;
    }
    const saved = setPlayerName(trimmed);
    const cb = activePopup.onSave;
    closeActivePopup({ immediate: true });
    if (cb) cb(saved);
    openConfigNoticePopup('Change Name', 'Your Player Name has been updated.', 'Close');
}

function onKeyDown(e) {
    if (e.key === 'Escape' && document.getElementById('stillDetail')) {
        e.preventDefault();
        closeStillDetail();
        return;
    }
    if (!activePopup) return;
    if (e.key === 'Enter') {
        if (activePopup.kind === 'nameChange' && e.target?.id === 'changeName') {
            e.preventDefault();
            submitActiveNameChange();
            return;
        }
        if (activePopup.kind === 'sortFilter' && e.target?.id === 'charaFilterSearchInput') {
            e.preventDefault();
            const filters = readFilterStateFromPopup(activePopup.el);
            const cb = activePopup.onApply;
            closeActivePopup();
            if (cb) cb(filters);
            return;
        }
    }
    if (e.key !== 'Escape' || !activePopup.canClose) return;
    e.preventDefault();
    closeActivePopup();
}

function onPopupClick(e) {
    if (!activePopup) return;

    if (activePopup.kind === 'nameChange') {
        if (e.target.closest('#nameChangePopWrap .decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            submitActiveNameChange();
            return;
        }
    }

    if (activePopup.kind === 'configConfirm') {
        if (e.target.closest('#configConfirmPop .decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            const cb = activePopup.onConfirm;
            closeActivePopup({ immediate: true });
            if (cb) cb();
            return;
        }
    }

    if (activePopup.kind === 'uiHide') {
        if (e.target.closest('.uiHidePop .decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            const cb = activePopup.onConfirm;
            closeActivePopup();
            if (cb) cb();
            return;
        }
    }

    if (activePopup.kind === 'cameraHelp') {
        const rowBtn = e.target.closest('#cameraHelpPop .colLow');
        if (rowBtn) {
            e.preventDefault();
            e.stopPropagation();
            const row = rowBtn.closest('.helpRows');
            row?.querySelector('.panArrow')?.classList.toggle('on');
            row?.querySelector('.colText')?.classList.toggle('open');
            return;
        }
    }

    if (activePopup.kind === 'bgChanged') {
        if (e.target.closest('#bgChangePop .decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            const cb = activePopup.onConfirm;
            closeActivePopup();
            if (cb) cb();
        }
        return;
    }

    if (activePopup.kind === 'sortFilter') {
        if (e.target.closest('#sortFilterPop #filterNameClear')) {
            e.preventDefault();
            e.stopPropagation();
            const input = activePopup.el.querySelector('#charaFilterSearchInput');
            if (input) {
                input.value = '';
                input.focus();
            }
            return;
        }
        const applyBtn = e.target.closest('#sortFilterPop #cardSortBtnsArea .sort');
        if (applyBtn) {
            e.preventDefault();
            e.stopPropagation();
            const filters = readFilterStateFromPopup(activePopup.el);
            const cb = activePopup.onApply;
            closeActivePopup();
            if (cb) cb(filters);
            return;
        }
        for (const group of FILTER_GROUPS) {
            const btn = e.target.closest(`#sortFilterPop ${group.selector}`);
            if (!btn) continue;
            e.preventDefault();
            e.stopPropagation();
            const val = btn.dataset[group.dataKey];
            const buttons = activePopup.el.querySelectorAll(group.selector);
            const allBtn = activePopup.el.querySelector(`${group.selector}.ALL`);
            if (val === 'ALL') {
                buttons.forEach((b) => b.classList.remove('current'));
                if (allBtn) allBtn.classList.add('current');
            } else if (group.single) {
                const wasCurrent = btn.classList.contains('current');
                buttons.forEach((b) => b.classList.remove('current'));
                if (wasCurrent) {
                    if (allBtn) allBtn.classList.add('current');
                } else {
                    btn.classList.add('current');
                }
            } else {
                if (allBtn) allBtn.classList.remove('current');
                btn.classList.toggle('current');
                const anyActive = Array.from(buttons).some((b) => b !== allBtn && b.classList.contains('current'));
                if (!anyActive && allBtn) allBtn.classList.add('current');
            }
            return;
        }
    }

    if (activePopup.kind === 'storyGallery') {
        const arrow = e.target.closest('#stillListPopup .arrow');
        if (arrow) {
            e.preventDefault();
            e.stopPropagation();
            const delta = arrow.classList.contains('arrowRight') ? 1 : -1;
            activePopup.setIndex(activePopup.getIndex() + delta);
            return;
        }
        const tile = e.target.closest('#stillListPopup .imageWrap[data-index]');
        if (tile) {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive()) return;
            const idx = Number(tile.dataset.index);
            const gallery = activePopup.getCurrentGallery();
            const imgPath = gallery?.stillList?.[idx];
            if (imgPath) openStillDetail(imgPath);
            return;
        }
    }

    if (activePopup.kind === 'puellaHistoriaOverview') {
        if (e.target.closest('.puellaHistoriaOverviewPopup .decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            if (activePopup.decided) return;
            activePopup.decided = true;
            // Keep the Overview dialog visible underneath the ripple animation while
            // fading to white (matches original MirrorPartsView.js); route teardown closes it.
            const cb = activePopup.onDecide;
            if (cb) cb();
            return;
        }
    }

    if (e.target.closest('.popupCloseBtn')) {
        e.preventDefault();
        e.stopPropagation();
        closeActivePopup();
        return;
    }

    if (activePopup.kind === 'etc') {
        if (e.target.closest('.etcPopWrap .collectionBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            window.location.hash = '#/CollectionTop';
            return;
        }
        if (e.target.closest('.etcPopWrap .itemBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            window.location.hash = '#/ItemListTop';
            return;
        }
        if (e.target.closest('.etcPopWrap .configBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            window.location.hash = '#/ConfigTop';
            return;
        }
        if (e.target.closest('.etcPopWrap .se_decide')) {
            e.preventDefault();
            e.stopPropagation();
        }
        return;
    }

    if (activePopup.kind === 'profile') {
        if (e.target.closest('#myProfile .bgChangeBtn')) {
            e.preventDefault();
            e.stopPropagation();
            const cb = activePopup.onChangeBackground;
            closeActivePopup();
            if (cb) cb();
            return;
        }
        if (e.target.closest('#myProfile .leaderChangeBtn')) {
            e.preventDefault();
            e.stopPropagation();
            const cb = activePopup.onChangeFavorite;
            closeActivePopup();
            if (cb) cb();
            return;
        }
        if (e.target.closest('#myProfile .userIdCopyBtn')) {
            e.preventDefault();
            e.stopPropagation();
            copyTextToClipboard(getPlayerId()).then(() => {
                openConfigNoticePopup('Player ID', 'Copied to your clipboard.', 'OK');
            });
            return;
        }
        if (e.target.closest('#myProfile .se_decide')) {
            e.preventDefault();
            e.stopPropagation();
        }
    }
}

function onBackdropClick(e) {
    if (!activePopup || !activePopup.canClose) return;
    if (e.target.closest('#popupArea .etcPopInner, #popupArea .popupInner')) return;
    if (e.target.closest('#popupArea')) closeActivePopup();
}

function onHashChange() {
    closeActivePopup();
}

function onViewportChange() {
    syncPopupAreaBounds();
    if (!activePopup?.el) return;
    const inner = activePopup.el.querySelector('.etcPopInner, .popupInner');
    applyPopupScale(inner);
}

function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('click', onPopupClick);
    document.addEventListener('click', onBackdropClick);
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('mrv2:viewportChange', onViewportChange);
}
