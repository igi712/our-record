// magica/js/engine/pad-nav.js — Keyboard / gamepad focus navigation for SPA menus, popups and story choices.
//
// Candidates are whatever a mouse could click: buttons, links, `.se_*` elements and anything whose computed
// cursor is `pointer` (the ported original CSS marks its tappable elements that way). A candidate counts only if
// it is visible and not covered by something else (`elementFromPoint`), so popups, the popup curtain and the
// story overlay scope navigation automatically. The focus ring (`.padnav-focus`) shows only while navigating
// with keys/pad and disappears on the next pointer press, so mouse/touch visuals are unchanged.
//
// Arrow keys / D-pad / left stick move, Enter / Space / A confirm, Escape / B go back.
// During story playback this module stays idle unless a choice list or the pause menu is open; the story
// player owns every other story input (see `onKeyDown` / `pollGamepad` in story-player.js), including
// Escape/B and the log.

const CLICKABLE = 'button:not(:disabled), a[href], [role="button"], .se_decide, .se_cancel, .se_tabs, .se_kettei02';
const FOCUS_CLASS = 'padnav-focus';
const REPEAT_DELAY_MS = 400;
const REPEAT_INTERVAL_MS = 130;
const STICK_THRESHOLD = 0.5;
const DIRS = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1]
};

let current = null;
let lastRect = null;
let installed = false;

// Targets that aren't DOM elements (e.g. the MainQuestBranch node map is drawn in PIXI and hit-tested by
// coordinates). A screen registers `getTargets()` returning stable objects
// `{ getRect(): client-px rect, activate(), reveal?() }`; `root` is the DOM element the targets live under, used to
// skip them while hidden or covered (popups). Their focus ring is a floating div instead of `.padnav-focus`.
const virtualProviders = new Set();
let ringEl = null;

export function registerPadNavTargets(root, getTargets) {
    const provider = { root, getTargets };
    virtualProviders.add(provider);
    return () => {
        virtualProviders.delete(provider);
        if (current && current.owner === provider) clearFocus();
    };
}

const isVirtual = (x) => Boolean(x) && !(x instanceof Element);
const isLive = (x) => (isVirtual(x) ? virtualProviders.has(x.owner) : Boolean(x?.isConnected));
const rectOf = (x) => (isVirtual(x) ? x.getRect() : x.getBoundingClientRect());
const hasFocusVisual = () => Boolean(current) && isLive(current)
    && (isVirtual(current) ? Boolean(ringEl && ringEl.style.display === 'block') : current.classList.contains(FOCUS_CLASS));

function updateRing() {
    if (!current || !isVirtual(current) || !isLive(current)) {
        if (ringEl) ringEl.style.display = 'none';
        return;
    }
    if (!ringEl) {
        ringEl = document.createElement('div');
        ringEl.className = 'padnav-ring';
        document.body.appendChild(ringEl);
    }
    const r = current.getRect();
    ringEl.style.cssText = `display:block;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
}

function isTextInput(el) {
    return Boolean(el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable));
}

function storyMode() {
    const overlay = document.getElementById('storyPlayerOverlay');
    if (!overlay) return { active: false, menuOpen: false };
    const menuOpen = Boolean(overlay.querySelector('.storySelectOverlay.visible, .storyPauseOverlay.visible'));
    return { active: true, menuOpen };
}

function isClippedByAncestors(el, rect) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
        const pr = p.getBoundingClientRect();
        if (rect.right <= pr.left || rect.left >= pr.right || rect.bottom <= pr.top || rect.top >= pr.bottom) return true;
    }
    return false;
}

function isTopmost(el, rect) {
    const xs = [0.5, 0.25, 0.75];
    for (const fx of xs) {
        for (const fy of xs) {
            const x = rect.left + rect.width * fx;
            const y = rect.top + rect.height * fy;
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
            const hit = document.elementFromPoint(x, y);
            if (hit && (el.contains(hit) || hit.contains(el))) return true;
        }
    }
    return false;
}

// `lenient` (used with `root`) skips the on-screen / clipped / covered checks so that items scrolled out of a
// list's view can still be navigated to (they are then scrolled into view by `setCurrent`).
function collectCandidates({ root: onlyRoot = null, lenient = false } = {}) {
    const cursorCache = new Map();
    const cursorOf = (node) => {
        if (!cursorCache.has(node)) cursorCache.set(node, getComputedStyle(node).cursor);
        return cursorCache.get(node);
    };
    const roots = onlyRoot
        ? [onlyRoot]
        : [document.getElementById('ui-layer'), document.getElementById('popupArea'), document.getElementById('storyPlayerOverlay')].filter(Boolean);
    const out = [];
    const seen = new Set();
    for (const root of roots) {
        for (const el of root.querySelectorAll('*')) {
            if (seen.has(el) || el.id === 'popupCurtain' || el.closest('#popupCurtain')) continue;
            seen.add(el);
            const rect = el.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            if (!lenient && (rect.right <= 0 || rect.bottom <= 0 || rect.left >= innerWidth || rect.top >= innerHeight)) continue;
            let ok = el.matches(CLICKABLE);
            if (!ok && el.parentElement && cursorOf(el) === 'pointer') ok = cursorOf(el.parentElement) !== 'pointer';
            if (!ok || el.classList.contains('disabled')) continue;
            const cs = getComputedStyle(el);
            if (cs.visibility !== 'visible' || cs.pointerEvents === 'none' || Number(cs.opacity) < 0.05) continue;
            if (!lenient && (isClippedByAncestors(el, rect) || !isTopmost(el, rect))) continue;
            out.push({ el, rect });
        }
    }
    if (!onlyRoot) {
        for (const provider of virtualProviders) {
            const root = provider.root;
            if (!root || !root.getClientRects().length) continue;
            const rr = root.getBoundingClientRect();
            const hit = document.elementFromPoint(rr.left + rr.width / 2, rr.top + rr.height / 2);
            if (!hit || !root.contains(hit)) continue;
            for (const t of provider.getTargets()) {
                t.owner = provider;
                out.push({ el: t, rect: t.getRect() });
            }
        }
    }
    return out;
}

function center(rect) {
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

// Vertical-only, and only for user-scrollable ancestors. `scrollIntoView()` also scrolls `overflow: hidden`
// ancestors on both axes, which shifted fixed-layout screens (e.g. the MainQuest chapter list slid left).
function scrollIntoViewVertical(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if ((oy !== 'auto' && oy !== 'scroll') || p.scrollHeight <= p.clientHeight) continue;
        const pr = p.getBoundingClientRect();
        const er = el.getBoundingClientRect();
        if (er.top < pr.top) p.scrollTop -= (pr.top - er.top) / (pr.height / p.clientHeight);
        else if (er.bottom > pr.bottom) p.scrollTop += (er.bottom - pr.bottom) / (pr.height / p.clientHeight);
    }
}

function setCurrent(entry) {
    if (current && current !== entry.el && !isVirtual(current)) current.classList.remove(FOCUS_CLASS);
    current = entry.el;
    if (isVirtual(current)) {
        current.reveal?.();
        updateRing();
    } else {
        current.classList.add(FOCUS_CLASS);
        scrollIntoViewVertical(current);
        updateRing();
    }
    lastRect = rectOf(current);
}

function clearFocus() {
    if (current && !isVirtual(current)) current.classList.remove(FOCUS_CLASS);
    current = null;
    lastRect = null;
    updateRing();
}

function pickNearest(cands, from) {
    let best = null;
    let bestD = Infinity;
    for (const c of cands) {
        const p = center(c.rect);
        const d = (p.x - from.x) ** 2 + (p.y - from.y) ** 2;
        if (d < bestD) { bestD = d; best = c; }
    }
    return best;
}

function scrollerOf(el) {
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const oy = getComputedStyle(p).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
    }
    return null;
}

function move(dx, dy) {
    let cands = collectCandidates();
    if (!cands.length) return false;
    let cur = cands.find((c) => c.el === current);
    if (!cur && current && isLive(current)) {
        // The focused item can be partly scrolled/covered (so not a candidate right now) but is still our anchor.
        const rect = rectOf(current);
        if (rect.width > 1 && rect.height > 1) cur = { el: current, rect };
    }
    if (!cur) {
        // First press (or the focused element vanished): start at the closest to where it was, else reading order.
        const onScreen = cands.filter((c) => c.rect.top >= 0 && c.rect.left >= 0 && c.rect.bottom <= innerHeight && c.rect.right <= innerWidth);
        const start = lastRect && current
            ? pickNearest(cands, center(lastRect))
            : (onScreen.length ? onScreen : cands).slice().sort((a, b) => (a.rect.top - b.rect.top) || (a.rect.left - b.rect.left))[0];
        setCurrent(start);
        return true;
    }
    // Vertical move inside a scrolling list: items already scrolled out of view are valid targets too
    // (e.g. the next MainQuest chapter), and focusing one scrolls the list to it.
    const scroller = dy && !isVirtual(cur.el) ? scrollerOf(cur.el) : null;
    if (scroller) {
        const known = new Set(cands.map((c) => c.el));
        cands = cands.concat(collectCandidates({ root: scroller, lenient: true }).filter((c) => !known.has(c.el)));
    }
    const a = cur.rect;
    const pickBest = (pool) => {
        let best = null;
        let bestScore = Infinity;
        for (const c of pool) {
            if (c.el === cur.el) continue;
            const b = c.rect;
            const ca = center(a);
            const cb = center(b);
            if ((cb.x - ca.x) * dx + (cb.y - ca.y) * dy <= 1) continue;
            // Edge-to-edge distances (not center-to-center) so wide rows and narrow buttons compare sensibly.
            const gapX = Math.max(0, Math.max(a.left - b.right, b.left - a.right));
            const gapY = Math.max(0, Math.max(a.top - b.bottom, b.top - a.bottom));
            const along = dx ? gapX : gapY;
            const across = dx ? gapY : gapX;
            const score = along + across * 3;
            if (score < bestScore) { bestScore = score; best = c; }
        }
        return best;
    };
    // Stay inside the scrolling list while it still has items in that direction; only then leave it.
    const best = (scroller && pickBest(cands.filter((c) => !isVirtual(c.el) && scroller.contains(c.el)))) || pickBest(cands);
    if (best) setCurrent(best);
    return true;
}

function confirm() {
    if (!current || !isLive(current)) return false;
    if (isVirtual(current)) {
        current.activate();
        return true;
    }
    // Click what a pointer would actually hit: the focus candidate can be a `cursor: pointer` wrapper whose
    // handler lives on a child (e.g. #toPuellaHistoriaTopButton inside its Wrap) or relies on `e.target`.
    const r = current.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    (hit && current.contains(hit) ? hit : current).click();
    return true;
}

function back() {
    if (storyMode().active || document.getElementById('stillDetail')) return false;
    const zoomedCard = document.querySelector('#memoriaDetailWrap .popupCardImage.zoom');
    if (zoomedCard) {
        zoomedCard.click();
        return true;
    }
    const popup = document.getElementById('popupArea');
    if (popup && collectCandidates().some((c) => !isVirtual(c.el) && popup.contains(c.el))) {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return true;
    }
    for (const id of ['memoriaPopClose', 'doppelBackBtn', 'enemyBackBtn', 'globalBackBtn']) {
        const btn = document.getElementById(id);
        if (btn && btn.getClientRects().length && getComputedStyle(btn).visibility === 'visible') {
            btn.click();
            return true;
        }
    }
    return false;
}

function navActive() {
    const story = storyMode();
    return !story.active || story.menuOpen;
}

function onKeyDown(e) {
    if (e.ctrlKey || e.altKey || e.metaKey || isTextInput(e.target) || !navActive()) return;
    let handled = false;
    if (DIRS[e.key]) {
        handled = move(...DIRS[e.key]);
    } else if ((e.key === 'Enter' || e.key === ' ') && hasFocusVisual()) {
        if (!e.repeat) confirm();
        handled = true;
    } else if (e.key === 'Escape' && !e.repeat) {
        handled = back();
    }
    if (handled) {
        e.preventDefault();
        e.stopImmediatePropagation();
    }
}

const padState = { prev: [], held: 0, nextAt: 0 };

function pollGamepad(now) {
    requestAnimationFrame(pollGamepad);
    updateRing();
    const pads = Array.from(navigator.getGamepads?.() || []).filter((p) => p && p.connected);
    const pad = pads.find((p) => p.mapping === 'standard') || pads[0];
    if (!pad || !navActive() || isTextInput(document.activeElement)) {
        padState.prev = [];
        padState.held = 0;
        return;
    }
    const down = (i) => Boolean(pad.buttons[i]?.pressed);
    const pressed = (i) => down(i) && !padState.prev[i];
    const ax = pad.axes[0] || 0;
    const ay = pad.axes[1] || 0;
    let dx = (down(15) ? 1 : 0) - (down(14) ? 1 : 0);
    let dy = (down(13) ? 1 : 0) - (down(12) ? 1 : 0);
    if (!dx && !dy) {
        if (Math.abs(ax) > STICK_THRESHOLD && Math.abs(ax) >= Math.abs(ay)) dx = Math.sign(ax);
        else if (Math.abs(ay) > STICK_THRESHOLD) dy = Math.sign(ay);
    }
    const dirKey = dx || dy ? `${dx},${dy}` : 0;
    if (dirKey !== padState.held) {
        padState.held = dirKey;
        if (dirKey) {
            move(dx, dy);
            padState.nextAt = now + REPEAT_DELAY_MS;
        }
    } else if (dirKey && now >= padState.nextAt) {
        move(dx, dy);
        padState.nextAt = now + REPEAT_INTERVAL_MS;
    }
    if (pressed(0) && hasFocusVisual()) confirm();
    // In story menus B is handled by the story player (closes the pause menu).
    if (pressed(1)) back();
    padState.prev = pad.buttons.map((b) => b.pressed);
}

// Hide the mouse pointer after a few idle seconds (keyboard/gamepad play); any mouse activity shows it again.
const CURSOR_IDLE_MS = 3000;
function initCursorAutoHide() {
    const root = document.documentElement;
    let timer = 0;
    const wake = () => {
        root.classList.remove('mr-cursor-hidden');
        clearTimeout(timer);
        timer = setTimeout(() => root.classList.add('mr-cursor-hidden'), CURSOR_IDLE_MS);
    };
    window.addEventListener('mousemove', wake, true);
    window.addEventListener('pointerdown', wake, true);
    window.addEventListener('wheel', wake, true);
    wake();
}

export function initPadNav() {
    if (installed) return;
    installed = true;
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', clearFocus, true);
    initCursorAutoHide();
    requestAnimationFrame(pollGamepad);
}
