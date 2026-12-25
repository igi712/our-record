// magica/js/doppel-collection.js — Archive -> Doppel (#/DoppelCollection) controller

import { repoUrl } from './paths.js';
import { resolveMaReAssetsBase } from './viewer/model-assets.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const CATALOG_URL = repoUrl('assets/doppelCatalog.json');
const DOPPEL_BG = { id: 'web_0010.jpg', dir: 'web', file: 'web_0010.jpg' };
const DOPPEL_BGM = 'bgm02_anime07_hca.hca';
const COLLECTION_X_OFFSET = -262;

let catalogCache = null;
let imageNativeBaseCache = null;
let activeController = null;
let iconObserver = null;
let doppelRequestToken = 0;
let detailCloseTimer = null;
let savedScrollTop = 0;

async function loadDoppelCatalog() {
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

function renderDoppelDetail(doppel, imgBase) {
    const root = document.getElementById('DoppelCollection');
    if (!root) return;
    const backBtn = root.querySelector('#doppelBackBtn');
    const listWrap = root.querySelector('#doppelListWrap');
    const header = root.querySelector('h1');
    const detailWrap = root.querySelector('#doppelDetailWrap');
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

    const imgWrap = document.createElement('div');
    imgWrap.className = 'doppelImg';
    const imgL = document.createElement('img');
    imgL.src = `${imgBase}/doppel_w/doppel_${doppel.id}_l.png`;
    imgL.alt = doppel.name || '';
    imgWrap.appendChild(imgL);
    frag.appendChild(imgWrap);

    const nameWrap = document.createElement('div');
    nameWrap.className = 'nameWrap';

    const nameImgWrap = document.createElement('div');
    nameImgWrap.className = 'doppelNameImg';
    const imgC = document.createElement('img');
    imgC.src = `${imgBase}/doppel_w/doppel_${doppel.id}_c.png`;
    imgC.alt = '';
    nameImgWrap.appendChild(imgC);
    nameWrap.appendChild(nameImgWrap);

    const nameP = document.createElement('p');
    nameP.className = 'doppelName';
    nameP.textContent = doppel.name || '';
    nameWrap.appendChild(nameP);

    const titleP = document.createElement('p');
    titleP.className = 'doppelTitle';
    titleP.textContent = doppel.title || '';
    nameWrap.appendChild(titleP);
    frag.appendChild(nameWrap);

    const detailP = document.createElement('p');
    detailP.className = 'doppelDetail';
    appendTextWithBreaks(detailP, doppel.description);
    frag.appendChild(detailP);

    const designerP = document.createElement('p');
    designerP.className = 'doppelDesigner';
    designerP.textContent = doppel.designer || '';
    frag.appendChild(designerP);

    detailWrap.appendChild(frag);
    detailWrap.className = 'show';
}

function closeDoppelDetail() {
    const root = document.getElementById('DoppelCollection');
    if (!root) return false;
    const backBtn = root.querySelector('#doppelBackBtn');
    if (backBtn?.getAttribute('data-noLink') !== 'true') return false;

    backBtn.setAttribute('data-noLink', '');
    const listWrap = root.querySelector('#doppelListWrap');
    const header = root.querySelector('h1');
    const detailWrap = root.querySelector('#doppelDetailWrap');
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

function renderDoppelList(catalog, imgBase) {
    const root = document.getElementById('DoppelCollection');
    if (!root) return;

    const listEl = root.querySelector('#doppelList');
    const listInner = root.querySelector('.doppelListInner');
    const hasNumEl = root.querySelector('.doppelCount .hasNum');
    const totalNumEl = root.querySelector('.doppelCount .totalNum');
    if (!listEl || !listInner) return;

    if (hasNumEl) hasNumEl.textContent = String(catalog.length);
    if (totalNumEl) totalNumEl.textContent = String(catalog.length);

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
        const d = catalog[i];
        const card = document.createElement('div');
        card.className = 'doppel se_decide';
        card.dataset.index = String(i);

        const mask = document.createElement('div');
        mask.className = 'mask';

        const img = document.createElement('img');
        img.alt = d.name || '';
        img.decoding = 'async';
        const src = `${imgBase}/doppel_w/doppel_${d.id}_s.png`;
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

    const root = document.getElementById('DoppelCollection');
    if (!root) return;

    const listEl = root.querySelector('#doppelList');
    setupDragScroll(listEl, signal);
    listEl?.addEventListener('scroll', () => {
        savedScrollTop = listEl.scrollTop;
    }, { passive: true, signal });

    root.addEventListener('click', (e) => {
        const backBtn = e.target.closest('#DoppelCollection #doppelBackBtn');
        if (backBtn) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            if (!closeDoppelDetail()) {
                if (typeof onBackToHub === 'function') onBackToHub();
                else window.location.hash = '#/CollectionTop';
            }
            return;
        }

        const tile = e.target.closest('#DoppelCollection .doppelListInner .doppel');
        if (tile) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const idx = Number(tile.dataset.index);
            const doppel = catalog[idx];
            if (doppel) renderDoppelDetail(doppel, imgBase);
        }
    }, { signal });
}

export async function enterDoppelCollection({
    onBeforeReveal,
    onBackToHub,
    hadLive2d = false,
    fromCollectionTop = false
} = {}) {
    const token = ++doppelRequestToken;

    const preloadTask = Promise.all([
        loadDoppelCatalog(),
        resolveImageNativeBase(),
        preloadBg(DOPPEL_BG).catch((e) => console.warn('[doppel-collection] BG preload error:', e)),
        startBgm(DOPPEL_BGM, { autoplay: true }).catch((e) => console.warn('[doppel-collection] BGM error:', e))
    ]);

    if (fromCollectionTop) {
        await new Promise((r) => setTimeout(r, 60));
        if (token !== doppelRequestToken) return;
        document.body.classList.add('connecting');
    }

    const connectStart = performance.now();
    const [catalog, imgBase] = await preloadTask;
    if (token !== doppelRequestToken) return;

    if (fromCollectionTop || hadLive2d) {
        const elapsed = performance.now() - connectStart;
        if (elapsed < 180) {
            await new Promise((r) => setTimeout(r, 180 - elapsed));
        }
        if (token !== doppelRequestToken) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    clearStageModels();

    await changeBg(DOPPEL_BG, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((e) =>
        console.warn('[doppel-collection] BG change error:', e)
    );
    if (token !== doppelRequestToken) return;

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const root = document.getElementById('DoppelCollection');
    if (root) {
        // Always enter on list view cleanly.
        const backBtn = root.querySelector('#doppelBackBtn');
        const listWrap = root.querySelector('#doppelListWrap');
        const header = root.querySelector('h1');
        const detailWrap = root.querySelector('#doppelDetailWrap');
        if (backBtn) backBtn.setAttribute('data-noLink', '');
        if (listWrap) listWrap.className = '';
        if (header) header.className = '';
        if (detailWrap) {
            detailWrap.className = 'noDisp';
            detailWrap.innerHTML = '';
        }
    }

    renderDoppelList(catalog, imgBase);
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

export function leaveDoppelCollection() {
    doppelRequestToken++;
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
    const listEl = document.querySelector('#DoppelCollection #doppelList');
    if (listEl) savedScrollTop = listEl.scrollTop;
    document.getElementById('DoppelCollection')?.classList.remove('fadein');
}
