// js/home-menu.js — GlobalMenu controller for the homescreen (#/MyPage)
//
// Recreates the original Magia Record MyPage behaviors in plain JS:
//   - the side menu is CLOSED by default; on MyPage it is auto-opened only once
//     the home screen (background + BGM + model) has finished loading
//     (revealHomeMenu is invoked from mypage.js enterMyPage)
//   - on MyPage the #sideMenuBg backdrop and .homeBtn are hidden (noneDisp),
//     matching GlobalMenuView.pagePerHandler
//   - the #menu capsule toggles the menu open/closed with the original
//     `.anim` / `.close` state classes, and drives the MyPage left column via
//     the mypage.js menuShow()/menuHide() callbacks (window.mypageMenuShow /
//     window.mypageMenuHide), replicating GlobalMenuView.menuToggle's coupling
//   - press overlays (.overlayOn, .touch)
//   - data-href routing: Unit -> #/CharaCollection, homeBtn -> #/MyPage,
//     everything else no-op
//   - static demo values for the player status bar (no live game data)

import { resetMyPage, mypageMenuShow, mypageMenuHide, onMyPageMenuChoreography } from './mypage.js';
import { magicaUrl } from './paths.js';
import { loadGachaState } from './gacha/gacha-store.js';
import { loadMissionCatalog, getMissionCatalogSync, getClaimableMissionCount } from './mission/mission-store.js';

// Static demo values for the top-left player status bar.
export const HOME_STATUS_DEMO = {
    rank: '1',
    expRemain: 'In: 100',
    expPercent: 40,
    money: '12345',
    acp: 74,
    maxAcp: 156
};

const MENU_OVERLAY = '#globalMenu .btnOverlay, #sideMenu .btnOverlay';
const MENU_LINK = '#globalMenu [data-href], #sideMenu [data-href]';
const MENU_TOGGLE = '#sideMenu #menu';

let bound = false;
let pressedEl = null;
let pendingNavTimer = null;

function fillStatusDemo() {
    const exp = document.getElementById('exp');
    if (!exp) return;

    const rankEl = exp.querySelector('.userRank');
    if (rankEl) {
        rankEl.innerHTML = '';
        for (const ch of String(HOME_STATUS_DEMO.rank)) {
            const img = document.createElement('img');
            img.src = magicaUrl(`resource/image_web/common/number/${ch}.png`);
            img.alt = ch;
            rankEl.appendChild(img);
        }
    }

    const pointWrap = exp.querySelector('.pointWrap');
    if (pointWrap) pointWrap.textContent = HOME_STATUS_DEMO.expRemain;

    const gaugeInner = exp.querySelector('.gaugeInner');
    if (gaugeInner) gaugeInner.style.width = `${HOME_STATUS_DEMO.expPercent}%`;

    const moneyEl = document.querySelector('#money .pointWrap');
    if (moneyEl) {
        const gachaSt = loadGachaState();
        const totalMoney = (Number(gachaSt.money) || 0) + (Number(gachaSt.purchasedMoney) || 0);
        moneyEl.textContent = String(totalMoney);
    }

    const acpEl = document.querySelector('#ap .ACP');
    const maxAcpEl = document.querySelector('#ap .MAX_ACP');
    if (acpEl) acpEl.textContent = HOME_STATUS_DEMO.acp;
    if (maxAcpEl) maxAcpEl.textContent = HOME_STATUS_DEMO.maxAcp;

    refreshMissionBadge();
}

function applyMissionBadgeCount(count) {
    const badge = document.getElementById('missionBadge');
    if (!badge) return;
    const n = Number(count) || 0;
    if (n > 0) {
        badge.textContent = n > 99 ? '99+' : String(n);
        badge.classList.add('on');
    } else {
        badge.textContent = '';
        badge.classList.remove('on');
    }
}

function refreshMissionBadge() {
    const cached = getMissionCatalogSync();
    if (cached) {
        applyMissionBadgeCount(getClaimableMissionCount(cached));
        return;
    }
    loadMissionCatalog()
        .then((cat) => applyMissionBadgeCount(getClaimableMissionCount(cat)))
        .catch(() => {});
}

function setMenuOpen(open, { chrome = true } = {}) {
    const sideMenu = document.getElementById('sideMenu');
    const sideMenuBg = document.getElementById('sideMenuBg');
    if (!sideMenu) return;

    const hash = window.location.hash;
    // The router defaults an empty, "#", or "#/" hash to MyPage. Keep the
    // menu choreography in sync so a bare mobile entry still reveals the
    // MyPage controls when the side menu closes.
    const isMyPage = !hash || hash === '#' || hash === '#/' || hash.startsWith('#/MyPage');

    if (open) {
        sideMenu.classList.remove('close');
        sideMenu.classList.add('anim');
        if (sideMenuBg) {
            sideMenuBg.classList.remove('close');
            sideMenuBg.classList.add('anim');
        }
        if (chrome && isMyPage) {
            mypageMenuShow();
        }
    } else {
        sideMenu.classList.remove('anim');
        sideMenu.classList.add('close');
        if (sideMenuBg) {
            sideMenuBg.classList.remove('anim');
            sideMenuBg.classList.add('close');
        }
        if (chrome && isMyPage) {
            mypageMenuHide();
        }
    }
    // chrome:false (initial reveal) animates only the right-side menu; the
    // column/status/Live2D choreography is skipped so they stay static until
    // their own reveal points (MyPage visibility, revealHomeScreen).
    if (chrome && isMyPage) {
        onMyPageMenuChoreography(open);
    }
}

function toggleMenu() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return;
    setMenuOpen(!sideMenu.classList.contains('anim'));
}

function setMenuClosed() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return;
    sideMenu.classList.remove('anim', 'close');
    const sideMenuBg = document.getElementById('sideMenuBg');
    if (sideMenuBg) sideMenuBg.classList.remove('anim', 'close', 'noneDisp');
    const homeBtn = sideMenu.querySelector('.homeBtn');
    if (homeBtn) homeBtn.classList.remove('noneDisp');
    const status = document.querySelector('#globalMenu .user #status');
    if (status) status.classList.remove('myPageShow', 'myPageHide');
}

function hideMenuUI() {
    const globalMenu = document.getElementById('globalMenu');
    const sideMenu = document.getElementById('sideMenu');
    if (globalMenu) globalMenu.style.visibility = 'hidden';
    if (sideMenu) sideMenu.style.visibility = 'hidden';
}

function showMenuUI() {
    const globalMenu = document.getElementById('globalMenu');
    const sideMenu = document.getElementById('sideMenu');
    if (globalMenu) globalMenu.style.visibility = 'visible';
    if (sideMenu) sideMenu.style.visibility = 'visible';
}

function clearPress() {
    if (pressedEl) {
        pressedEl.classList.remove('overlayOn');
        pressedEl.classList.remove('touch');
        pressedEl = null;
    }
}

function onPointerDown(e) {
    const el = e.target.closest(MENU_OVERLAY);
    if (!el) return;
    clearPress();
    pressedEl = el;
    el.classList.add('overlayOn');
    el.classList.add('touch');
}

function onPointerUp() {
    clearPress();
}

function onClick(e) {
    const menuBtn = e.target.closest(MENU_TOGGLE);
    if (menuBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleMenu();
        return;
    }

    const moneyPlus = e.target.closest('#globalMenu #money .plusBtn');
    if (moneyPlus) {
        e.preventDefault();
        e.stopPropagation();
        import('./popups.js').then((m) => m.openPurchasePopup?.()).catch(() => {});
        return;
    }

    const apPlus = e.target.closest('#globalMenu #ap .plusBtn');
    if (apPlus) {
        e.preventDefault();
        e.stopPropagation();
        import('./popups.js').then((m) => {
            m.openApRecoveryPopup?.({
                currentAp: HOME_STATUS_DEMO.acp,
                maxAp: HOME_STATUS_DEMO.maxAcp,
                onRecover: (nextAp) => {
                    HOME_STATUS_DEMO.acp = nextAp;
                    const acpEl = document.querySelector('#ap .ACP');
                    if (acpEl) acpEl.textContent = String(nextAp);
                },
            });
        }).catch(() => {});
        return;
    }

    const helpBtn = e.target.closest('#globalMenu .helpBtn:not(.off)');
    if (helpBtn) {
        e.preventDefault();
        e.stopPropagation();
        import('./popups.js').then((m) => m.openScreenHelpPopup?.(window.location.hash)).catch(() => {});
        return;
    }

    const link = e.target.closest(MENU_LINK);
    if (!link) return;
    e.preventDefault();
    e.stopPropagation();

    const href = link.dataset.href;
    if (href === '#/CharaListTop' || href === '#/MyPage' || href === '#/MainQuest' || href === '#/Scene0Top' || href === '#/ShopTop' || href === '#/GachaTop' || href === '#/FormationTop' || href === '#/MemoriaTop' || href === '#/MissionTop') {
        if (pendingNavTimer) return;
        const curHash = window.location.hash || '#/MyPage';
        if (curHash === href) return;
        // Original commonEvent.js clears #sideMenu synchronously on tap so the right-side
        // menu disappears first, then hashchange hides #MyPage (left UI + banner) with Connecting...
        const fromMyPage = !curHash || curHash === '#' || curHash === '#/' || curHash.startsWith('#/MyPage');
        collapseSideMenuForTransition();
        if (fromMyPage && href === '#/MainQuest') {
            pendingNavTimer = setTimeout(() => {
                pendingNavTimer = null;
                window.location.hash = href;
            }, 60);
        } else {
            window.location.hash = href;
        }
    }
    // All other routes (#/PatrolTop) are no-ops.
}

function onMissionStateChange(e) {
    if (typeof e?.detail?.count === 'number') {
        applyMissionBadgeCount(e.detail.count);
    } else {
        refreshMissionBadge();
    }
}

function onGachaStateChange(e) {
    const st = e?.detail || loadGachaState();
    const moneyEl = document.querySelector('#money .pointWrap');
    if (moneyEl && st) {
        const totalMoney = (Number(st.money) || 0) + (Number(st.purchasedMoney) || 0);
        moneyEl.textContent = String(totalMoney);
    }
}

function bindEvents() {
    if (bound) return;
    bound = true;
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointerup', onPointerUp, true);
    document.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('click', onClick);
    window.addEventListener('mrv2:gachaStateChange', onGachaStateChange);
    window.addEventListener('mrv2:missionStateChange', onMissionStateChange);
}

export function initHomeMenu() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return;

    document.querySelector('#globalMenu #status')?.classList.remove('noneDisp');
    const menuBtn = document.querySelector(MENU_TOGGLE);
    if (menuBtn) menuBtn.style.display = '';
    const helpBtn = document.querySelector('#globalMenu .helpBtn');
    if (helpBtn) {
        helpBtn.classList.remove('on');
        helpBtn.classList.add('off');
    }
    fillStatusDemo();
    bindEvents();

    // Mount in the closed, hidden state. The default template state ships 0/0
    // in the status bar, so the whole menu stays hidden until the reveal (the
    // side menu's closed state already renders it invisible — same pattern).
    setMenuClosed();
    hideMenuUI();
}

export function initGlobalMenuForPage({ showHelp = true, showMenu = true } = {}) {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return;

    document.querySelector('#globalMenu #status')?.classList.remove('noneDisp');
    const menuBtn = document.querySelector(MENU_TOGGLE);
    if (menuBtn) menuBtn.style.display = showMenu ? '' : 'none';
    const helpBtn = document.querySelector('#globalMenu .helpBtn');
    if (helpBtn) {
        helpBtn.classList.toggle('on', Boolean(showHelp));
        helpBtn.classList.toggle('off', !showHelp);
    }
    fillStatusDemo();
    bindEvents();
    setMenuClosed();
    showMenuUI();
}

export function collapseSideMenuForTransition() {
    if (pendingNavTimer) {
        clearTimeout(pendingNavTimer);
        pendingNavTimer = null;
    }
    clearPress();
    columnRevealId++;
    setMenuClosed();
}

export function configureGlobalMenuForMyPage() {
    const globalMenu = document.getElementById('globalMenu');
    const sideMenu = document.getElementById('sideMenu');
    if (globalMenu) globalMenu.style.display = 'block';
    document.querySelector('#globalMenu #status')?.classList.remove('noneDisp');
    const helpBtn = document.querySelector('#globalMenu .helpBtn');
    if (helpBtn) {
        helpBtn.classList.remove('on');
        helpBtn.classList.add('off');
    }
    fillStatusDemo();
    bindEvents();
    setMenuClosed();
    if (sideMenu) showMenuUI();
}

export function revealHomeMenu() {
    const sideMenu = document.getElementById('sideMenu');
    if (!sideMenu) return;

    showMenuUI();
    setMenuOpen(true, { chrome: false });

    // On MyPage the backdrop and home button are suppressed.
    const sideMenuBg = document.getElementById('sideMenuBg');
    if (sideMenuBg) sideMenuBg.classList.add('noneDisp');
    const homeBtn = sideMenu.querySelector('.homeBtn');
    if (homeBtn) homeBtn.classList.add('noneDisp');

    // The left utility column + carousel were hidden (visibility) during the
    // load; per the in-game sequence they fade IN PLACE ~180ms after the
    // right-side menu starts sliding in, instead of being visible from the
    // start or re-running the menu-toggle slide.
    scheduleColumnReveal();
}

let columnRevealId = 0;

function scheduleColumnReveal() {
    const id = ++columnRevealId;
    setTimeout(() => {
        if (id !== columnRevealId) return;
        const myPage = document.getElementById('MyPage');
        if (!myPage) return;
        myPage.style.visibility = 'visible';
        myPage.classList.add('reveal');
    }, 180);
}

export function resetHomeMenu() {
    clearPress();
    columnRevealId++;
    const helpBtn = document.querySelector('#globalMenu .helpBtn');
    if (helpBtn) {
        helpBtn.classList.remove('on');
        helpBtn.classList.add('off');
    }
    showMenuUI();
    setMenuClosed();
    const myPage = document.getElementById('MyPage');
    if (myPage) myPage.classList.remove('reveal');
    // The banner container may carry .hide from a menu-close; clear it so the
    // next reveal shows the carousel again.
    const banner = document.getElementById('mypageBanner');
    if (banner) banner.classList.remove('hide');
    resetMyPage();
}
