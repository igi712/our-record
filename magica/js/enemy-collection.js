// magica/js/enemy-collection.js — Archive -> Witches (#/EnemyCollection) controller

import { repoUrl } from './paths.js';
import { resolveMaReAssetsBase } from './viewer/model-assets.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from './story/story-loader.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const CATALOG_URL = repoUrl('assets/enemyCatalog.json');
const ENEMY_BG = { id: 'web_0010.jpg', dir: 'web', file: 'web_0010.jpg' };
const ENEMY_BGM = 'bgm03_story14_hca.hca';
const COLLECTION_X_OFFSET = -262;
const ENEMY_TYPE_CLASS = { 1: 'witch', 2: 'satellite', 3: 'rumor' };

let catalogCache = null;
let imageNativeBaseCache = null;
let activeController = null;
let iconObserver = null;
let enemyRequestToken = 0;
let detailCloseTimer = null;
let savedScrollTop = 0;

async function loadEnemyCatalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

async function resolveImageNativeBase() {
    if (imageNativeBaseCache) return imageNativeBaseCache;
    const live2dBase = await resolveMaReAssetsBase();
    imageNativeBaseCache = String(live2dBase || '')
        .replace(/\/+$/, '')
        .replace(/\/live2d_v4$/i, '');
    return imageNativeBaseCache;
}

function formatEnemyIdText(enemyId) {
    return ('00' + String(enemyId)).slice(-3);
}

function appendTextWithBreaks(el, text) {
    el.textContent = '';
    const parts = String(text || '').split('＠');
    parts.forEach((part, idx) => {
        if (idx > 0) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(part));
    });
}

function setupDragScroll(scrollEl, signal) {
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
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / scale;
        if (!moved && Math.abs(dy) > 6) {
            moved = true;
            markDragScroll();
        }
        if (moved) {
            scrollEl.scrollTop = startTop - dy;
        }
    }, { signal });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll();
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

function renderEnemyDetail(enemy, imgBase) {
    const root = document.getElementById('EnemyCollection');
    if (!root) return;
    const backBtn = root.querySelector('#enemyBackBtn');
    const listWrap = root.querySelector('#enemyListWrap');
    const header = root.querySelector('h1');
    const detailWrap = root.querySelector('#enemyDetailWrap');
    if (!detailWrap) return;

    if (detailCloseTimer) {
        clearTimeout(detailCloseTimer);
        detailCloseTimer = null;
    }

    if (backBtn) backBtn.setAttribute('data-noLink', 'true');
    if (listWrap) listWrap.className = 'hide';
    if (header) header.className = 'hide';

    detailWrap.innerHTML = '';
    const frag = document.createDocumentFragment();

    const idP = document.createElement('p');
    idP.className = 'idText';
    idP.textContent = `#${formatEnemyIdText(enemy.enemyId)}`;
    frag.appendChild(idP);

    const imgWrap = document.createElement('div');
    imgWrap.className = 'enemyImg';
    const imgL = document.createElement('img');
    imgL.src = `${imgBase}/enemy_w/enemy_${enemy.enemyNo}_l.png`;
    imgL.alt = enemy.name || '';
    imgWrap.appendChild(imgL);
    frag.appendChild(imgWrap);

    const nameWrap = document.createElement('div');
    nameWrap.className = 'nameWrap';

    const nameImgWrap = document.createElement('div');
    nameImgWrap.className = 'enemyNameImg';
    const imgC = document.createElement('img');
    const fallbackC = `${imgBase}/enemy_w/enemy_${enemy.enemyNo}_c.png`;
    if (enemy.enNameImg) {
        imgC.onerror = () => {
            imgC.onerror = null;
            imgC.src = fallbackC;
        };
        imgC.src = `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/enemy_w/enemy_${enemy.enemyNo}_c.png`;
    } else {
        imgC.src = fallbackC;
    }
    imgC.alt = '';
    nameImgWrap.appendChild(imgC);
    nameWrap.appendChild(nameImgWrap);

    if (enemy.type !== 3) {
        const nameP = document.createElement('p');
        nameP.className = 'doppelName';
        nameP.textContent = enemy.name || '';
        nameWrap.appendChild(nameP);

        const titleP = document.createElement('p');
        titleP.className = 'doppelTitle';
        titleP.textContent = enemy.title || '';
        nameWrap.appendChild(titleP);
    }
    frag.appendChild(nameWrap);

    const detailP = document.createElement('p');
    detailP.className = 'enemyDetail';
    appendTextWithBreaks(detailP, enemy.description);
    frag.appendChild(detailP);

    const designerP = document.createElement('p');
    designerP.className = 'enemyDesigner';
    designerP.textContent = enemy.designer || '';
    frag.appendChild(designerP);

    detailWrap.appendChild(frag);
    detailWrap.className = 'show';
}

function closeEnemyDetail() {
    const root = document.getElementById('EnemyCollection');
    if (!root) return false;
    const backBtn = root.querySelector('#enemyBackBtn');
    if (backBtn?.getAttribute('data-noLink') !== 'true') return false;

    backBtn.setAttribute('data-noLink', '');
    const listWrap = root.querySelector('#enemyListWrap');
    const header = root.querySelector('h1');
    const detailWrap = root.querySelector('#enemyDetailWrap');
    if (listWrap) listWrap.className = 'show';
    if (header) header.className = 'show';
    if (detailWrap) {
        detailWrap.className = 'hide';
        if (detailCloseTimer) clearTimeout(detailCloseTimer);
        detailCloseTimer = setTimeout(() => {
            detailCloseTimer = null;
            if (detailWrap.className === 'hide') {
                detailWrap.className = 'noDisp';
                detailWrap.innerHTML = '';
            }
        }, 220);
    }
    return true;
}

function renderEnemyList(catalog, imgBase) {
    const root = document.getElementById('EnemyCollection');
    if (!root) return;

    const listEl = root.querySelector('#enemyList');
    const listInner = root.querySelector('.enemyListInner');
    if (!listEl || !listInner) return;

    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }

    if ('IntersectionObserver' in window) {
        iconObserver = new IntersectionObserver((entries, observer) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const img = entry.target;
                const src = img.dataset.lazySrc;
                if (src) {
                    img.src = src;
                    delete img.dataset.lazySrc;
                }
                observer.unobserve(img);
            }
        }, {
            root: listEl,
            rootMargin: '260px 0px 260px 0px',
            threshold: 0
        });
    }

    if (listInner.children.length > 0) {
        if (iconObserver) {
            listInner.querySelectorAll('img[data-lazy-src]').forEach((img) => iconObserver.observe(img));
        }
        listEl.scrollTop = savedScrollTop;
        return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < catalog.length; i++) {
        const e = catalog[i];
        const typeCls = ENEMY_TYPE_CLASS[e.type] || 'witch';
        const card = document.createElement('div');
        card.className = `se_decide enemy ${typeCls}`;
        card.dataset.index = String(i);

        const idP = document.createElement('p');
        idP.className = 'idText c_gold';
        idP.textContent = `#${formatEnemyIdText(e.enemyId)}`;
        card.appendChild(idP);

        const mask = document.createElement('div');
        mask.className = 'mask';

        const img = document.createElement('img');
        img.alt = e.name || '';
        img.decoding = 'async';
        const src = `${imgBase}/enemy_w/enemy_${e.enemyNo}_s.png`;
        if (iconObserver) {
            img.dataset.lazySrc = src;
            iconObserver.observe(img);
        } else {
            img.src = src;
        }

        mask.appendChild(img);
        card.appendChild(mask);
        frag.appendChild(card);
    }

    listInner.innerHTML = '';
    listInner.appendChild(frag);
    listEl.scrollTop = savedScrollTop;
}

function bindEvents(catalog, imgBase, onBackToHub) {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('EnemyCollection');
    if (!root) return;

    const listEl = root.querySelector('#enemyList');
    setupDragScroll(listEl, signal);
    listEl?.addEventListener('scroll', () => {
        savedScrollTop = listEl.scrollTop;
    }, { passive: true, signal });

    root.addEventListener('click', (e) => {
        const backBtn = e.target.closest('#EnemyCollection #enemyBackBtn');
        if (backBtn) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            if (!closeEnemyDetail()) {
                if (typeof onBackToHub === 'function') onBackToHub();
                else window.location.hash = '#/CollectionTop';
            }
            return;
        }

        const tile = e.target.closest('#EnemyCollection .enemyListInner .enemy');
        if (tile) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const idx = Number(tile.dataset.index);
            const enemy = catalog[idx];
            if (enemy) renderEnemyDetail(enemy, imgBase);
        }
    }, { signal });
}

export async function enterEnemyCollection({
    onBeforeReveal,
    onBackToHub,
    hadLive2d = false,
    fromCollectionTop = false
} = {}) {
    const token = ++enemyRequestToken;

    const preloadTask = Promise.all([
        loadEnemyCatalog(),
        resolveImageNativeBase(),
        preloadBg(ENEMY_BG).catch((e) => console.warn('[enemy-collection] BG preload error:', e)),
        startBgm(ENEMY_BGM, { autoplay: true }).catch((e) => console.warn('[enemy-collection] BGM error:', e))
    ]);

    if (fromCollectionTop) {
        await new Promise((r) => setTimeout(r, 60));
        if (token !== enemyRequestToken) return;
        document.body.classList.add('connecting');
    }

    const connectStart = performance.now();
    const [catalog, imgBase] = await preloadTask;
    if (token !== enemyRequestToken) return;

    if (fromCollectionTop || hadLive2d) {
        const elapsed = performance.now() - connectStart;
        if (elapsed < 180) {
            await new Promise((r) => setTimeout(r, 180 - elapsed));
        }
        if (token !== enemyRequestToken) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    clearStageModels();

    await changeBg(ENEMY_BG, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((e) =>
        console.warn('[enemy-collection] BG change error:', e)
    );
    if (token !== enemyRequestToken) return;

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const root = document.getElementById('EnemyCollection');
    if (root) {
        const backBtn = root.querySelector('#enemyBackBtn');
        const listWrap = root.querySelector('#enemyListWrap');
        const header = root.querySelector('h1');
        const detailWrap = root.querySelector('#enemyDetailWrap');
        if (backBtn) backBtn.setAttribute('data-noLink', '');
        if (listWrap) listWrap.className = '';
        if (header) header.className = '';
        if (detailWrap) {
            detailWrap.className = 'noDisp';
            detailWrap.innerHTML = '';
        }
    }

    renderEnemyList(catalog, imgBase);
    bindEvents(catalog, imgBase, onBackToHub);

    document.body.classList.remove('connecting');
    root?.classList.remove('fadein');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    if (root) {
        void root.offsetWidth;
        root.classList.add('fadein');
    }
}

export function leaveEnemyCollection() {
    enemyRequestToken++;
    if (detailCloseTimer) {
        clearTimeout(detailCloseTimer);
        detailCloseTimer = null;
    }
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    const listEl = document.querySelector('#EnemyCollection #enemyList');
    if (listEl) savedScrollTop = listEl.scrollTop;
    document.getElementById('EnemyCollection')?.classList.remove('fadein');
}
