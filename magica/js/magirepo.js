// magica/js/magirepo.js — Archive -> Story -> MagiRepo (#/MagiRepo & #/MagiRepoDetail) controller
// Comic image fallback priority:
//   1. Puella-Care/en-image_web (community EN)
//   2. kavezo/MagiRecoStatic (official NA EN, for NA-released episodes)
//   3. local assets/puella-historia (when running locally) -> LiviaMedeiros/puella-historia (JP)

import { repoUrl, magicaUrl } from './paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const CATALOG_URL = repoUrl('assets/magiRepoCatalog.json');
const MAGIREPO_BG = 'bg/web/web_common.ExportJson';
const MAGIREPO_BGM = 'bgm01_anime07_hca.hca';
const COLLECTION_X_OFFSET = -262;

const EN_IMAGE_WEB_BASE = 'https://raw.githubusercontent.com/Puella-Care/en-image_web/main/magica/resource/image_web/page/collection/magirepo/img';
const NA_STATIC_BASE = 'https://raw.githubusercontent.com/kavezo/MagiRecoStatic/master/magica/resource/image_web/page/collection/magirepo/img';
const JP_PH_REMOTE_BASE = 'https://raw.githubusercontent.com/LiviaMedeiros/puella-historia/master/magica/resource/image_web/page/collection/magirepo/img';
const JP_PH_LOCAL_BASE = repoUrl('assets/puella-historia/magica/resource/image_web/page/collection/magirepo/img').replace(/\/+$/, '');

let catalogCache = null;
let catalogPromise = null;
let localPhAvailablePromise = null;
let listController = null;
let detailController = null;
let magiRepoToken = 0;
let currentPart = 'part1';
let savedScrollTopByPart = { part1: 0, part2: 0 };
let detailZoomed = false;
const resolvedImageUrlCache = new Map();

async function loadMagiRepoCatalog() {
    if (catalogCache) return catalogCache;
    if (!catalogPromise) {
        catalogPromise = fetch(CATALOG_URL)
            .then((resp) => {
                if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
                return resp.json();
            })
            .then((data) => {
                catalogCache = (data && typeof data === 'object') ? data : {};
                return catalogCache;
            });
    }
    return catalogPromise;
}

function checkLocalPhAvailable() {
    if (localPhAvailablePromise) return localPhAvailablePromise;
    localPhAvailablePromise = (async () => {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 1500);
            const resp = await fetch(`${JP_PH_LOCAL_BASE}/part1/magirepo_01_001.png`, {
                method: 'HEAD',
                cache: 'no-store',
                signal: controller.signal
            });
            clearTimeout(timer);
            return Boolean(resp && resp.ok);
        } catch {
            return false;
        }
    })();
    return localPhAvailablePromise;
}

async function getCandidateComicUrls(episode) {
    const rel = String(episode?.imagePath || '');
    if (!rel) return [];
    const cached = resolvedImageUrlCache.get(rel);
    if (cached) return [cached];

    const candidates = [`${EN_IMAGE_WEB_BASE}${rel}`];
    if (episode.na) {
        candidates.push(`${NA_STATIC_BASE}${rel}`);
    }
    const hasLocalPh = await checkLocalPhAvailable();
    if (hasLocalPh) {
        candidates.push(`${JP_PH_LOCAL_BASE}${rel}`);
    }
    candidates.push(`${JP_PH_REMOTE_BASE}${rel}`);
    return candidates;
}

function loadImageWithFallback(imgEl, episode, { onLoaded, onFailed, isStale }) {
    const rel = String(episode?.imagePath || '');
    getCandidateComicUrls(episode).then((urls) => {
        if (isStale()) return;
        if (urls.length === 0) {
            onFailed?.();
            return;
        }
        let idx = 0;
        const tryNext = () => {
            if (isStale()) return;
            if (idx >= urls.length) {
                imgEl.onload = null;
                imgEl.onerror = null;
                onFailed?.();
                return;
            }
            const url = urls[idx++];
            imgEl.onload = () => {
                if (isStale()) return;
                imgEl.onload = null;
                imgEl.onerror = null;
                if (rel) resolvedImageUrlCache.set(rel, url);
                onLoaded?.(url);
            };
            imgEl.onerror = () => {
                if (isStale()) return;
                tryNext();
            };
            imgEl.src = url;
        };
        tryNext();
    });
}

function prefetchEpisode(episode) {
    if (!episode?.imagePath || resolvedImageUrlCache.has(episode.imagePath)) return;
    const probe = new Image();
    loadImageWithFallback(probe, episode, {
        isStale: () => false
    });
}

function setupVerticalDragScroll(scrollEl, signal) {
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

// ============================================================================
// MagiRepo List View (#/MagiRepo)
// ============================================================================

function renderMagiRepoList(root, catalog, partKey) {
    const titleEl = root.querySelector('#listTitle');
    const scrollOuter = root.querySelector('#scrollOuter');
    const scrollInner = root.querySelector('#scrollOuter .scrollInner');
    if (!scrollInner) return;

    const partNum = partKey.replace(/^part/, '') || '1';
    if (titleEl) titleEl.textContent = `Magia Report: Part ${partNum}`;

    root.querySelectorAll('#tabBtn .common_tab li').forEach((li) => {
        li.classList.toggle('current', li.dataset.id === partKey);
    });

    const episodes = Array.isArray(catalog[partKey]) ? catalog[partKey] : [];
    const frag = document.createDocumentFragment();
    for (const ep of episodes) {
        const btn = document.createElement('div');
        btn.className = 'repoBtn TE se_decide';
        btn.dataset.part = String(ep.part);
        btn.dataset.number = String(ep.number);

        const textBox = document.createElement('div');
        textBox.className = 'textBox';
        const head = document.createElement('span');
        head.className = 'btnText head';
        textBox.appendChild(head);

        for (const digit of String(ep.textNumber || ep.number)) {
            const span = document.createElement('span');
            span.className = `btnText num${digit}`;
            textBox.appendChild(span);
        }

        btn.appendChild(textBox);
        frag.appendChild(btn);
    }

    scrollInner.innerHTML = '';
    scrollInner.appendChild(frag);
    if (scrollOuter) {
        scrollOuter.scrollTop = savedScrollTopByPart[partKey] || 0;
    }
}

export async function enterMagiRepo({ onBeforeReveal, hadLive2d = false, fromDetail = false } = {}) {
    const token = ++magiRepoToken;
    const step1Start = performance.now();

    if (!fromDetail) {
        currentPart = 'part1';
        for (const k of Object.keys(savedScrollTopByPart)) {
            delete savedScrollTopByPart[k];
        }
    }

    const [catalog] = await Promise.all([
        loadMagiRepoCatalog().catch((e) => {
            console.warn('[magirepo] catalog load failed:', e);
            return {};
        }),
        preloadBg(MAGIREPO_BG).catch((e) => console.warn('[magirepo] BG preload error:', e)),
        startBgm(MAGIREPO_BGM, { autoplay: true }).catch((e) => console.warn('[magirepo] BGM error:', e)),
        checkLocalPhAvailable()
    ]);
    if (token !== magiRepoToken) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) await new Promise((r) => setTimeout(r, 200 - elapsed));
        if (token !== magiRepoToken) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    clearStageModels();

    await changeBg(MAGIREPO_BG, { visible: true, autoplay: true, crossfadeMs: fromDetail ? 0 : 200, waitForCrossfade: !fromDetail }).catch((e) =>
        console.warn('[magirepo] BG error:', e)
    );
    if (token !== magiRepoToken) return;

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const root = document.getElementById('MagiRepo');
    if (listController) {
        listController.abort();
        listController = null;
    }
    listController = new AbortController();
    const { signal } = listController;

    if (root) {
        root.classList.remove('fadein');
        if (!catalog[currentPart]) currentPart = Object.keys(catalog)[0] || 'part1';
        renderMagiRepoList(root, catalog, currentPart);

        const scrollOuter = root.querySelector('#scrollOuter');
        setupVerticalDragScroll(scrollOuter, signal);

        root.addEventListener('pointerdown', (e) => {
            const te = e.target.closest('.repoBtn, #tabBtn .common_tab li');
            if (te) te.classList.add('touch');
        }, { signal });
        const clearTouch = () => {
            root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
        };
        window.addEventListener('pointerup', clearTouch, { signal });
        window.addEventListener('pointercancel', clearTouch, { signal });

        root.addEventListener('click', (e) => {
            if (isDragScrollActive()) return;

            const tab = e.target.closest('#tabBtn .common_tab li[data-id]');
            if (tab) {
                e.preventDefault();
                const nextPart = tab.dataset.id;
                if (!nextPart || nextPart === currentPart) return;
                if (scrollOuter) savedScrollTopByPart[currentPart] = scrollOuter.scrollTop;
                currentPart = nextPart;
                savedScrollTopByPart[currentPart] = 0;
                renderMagiRepoList(root, catalog, currentPart);
                return;
            }

            const btn = e.target.closest('.repoBtn[data-part][data-number]');
            if (btn) {
                e.preventDefault();
                if (scrollOuter) savedScrollTopByPart[currentPart] = scrollOuter.scrollTop;
                window.location.hash = `#/MagiRepoDetail/${btn.dataset.part}/${btn.dataset.number}`;
            }
        }, { signal });
    }

    document.body.classList.remove('connecting');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    if (root) {
        // Restore scroll AFTER #MagiRepo is visible (browsers clamp scrollTop to 0 while display:none).
        const scrollOuter = root.querySelector('#scrollOuter');
        if (scrollOuter) {
            scrollOuter.scrollTop = fromDetail ? (savedScrollTopByPart[currentPart] || 0) : 0;
        }
        void root.offsetWidth;
        root.classList.add('fadein');
    }
}

export function leaveMagiRepo() {
    magiRepoToken++;
    const root = document.getElementById('MagiRepo');
    root?.classList.remove('fadein');
    const scrollOuter = root?.querySelector('#scrollOuter');
    if (scrollOuter) savedScrollTopByPart[currentPart] = scrollOuter.scrollTop;
    if (listController) {
        listController.abort();
        listController = null;
    }
}

// ============================================================================
// MagiRepo Comic Reader (#/MagiRepoDetail/<part>/<number>)
// ============================================================================

function setDetailZoom(zoomed, { updateChrome = true } = {}) {
    const root = document.getElementById('MagiRepoDetail');
    const imgWrap = root?.querySelector('#imgWrap');
    if (!imgWrap) return;
    if (zoomed && imgWrap.classList.contains('hide')) return;

    detailZoomed = Boolean(zoomed);
    imgWrap.classList.toggle('zoom', detailZoomed);
    imgWrap.classList.toggle('thumb', !detailZoomed);
    imgWrap.scrollTop = 0;

    if (updateChrome) {
        const globalMenu = document.getElementById('globalMenu');
        const sideMenu = document.getElementById('sideMenu');
        const globalBackBtn = document.getElementById('globalBackBtn');
        if (globalMenu) globalMenu.style.display = detailZoomed ? 'none' : 'block';
        if (sideMenu) sideMenu.style.visibility = detailZoomed ? 'hidden' : 'visible';
        if (globalBackBtn) globalBackBtn.style.display = detailZoomed ? 'none' : 'block';
    }
}

export function handleMagiRepoDetailBack() {
    if (detailZoomed) {
        setDetailZoom(false);
        return true;
    }
    return false;
}

export async function enterMagiRepoDetail({ part = 1, number = 1, onBeforeReveal, hadLive2d = false } = {}) {
    const token = ++magiRepoToken;
    detailZoomed = false;
    const step1Start = performance.now();

    const [catalog] = await Promise.all([
        loadMagiRepoCatalog().catch((e) => {
            console.warn('[magirepo] catalog load failed:', e);
            return {};
        }),
        preloadBg(MAGIREPO_BG).catch((e) => console.warn('[magirepo] BG preload error:', e)),
        startBgm(MAGIREPO_BGM, { autoplay: true }).catch((e) => console.warn('[magirepo] BGM error:', e)),
        checkLocalPhAvailable()
    ]);
    if (token !== magiRepoToken) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) await new Promise((r) => setTimeout(r, 200 - elapsed));
        if (token !== magiRepoToken) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    clearStageModels();

    await changeBg(MAGIREPO_BG, { visible: true, autoplay: true, crossfadeMs: 200, waitForCrossfade: true }).catch((e) =>
        console.warn('[magirepo] BG error:', e)
    );
    if (token !== magiRepoToken) return;

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const partKey = catalog[`part${part}`] ? `part${part}` : (Object.keys(catalog)[0] || 'part1');
    currentPart = partKey;
    const episodes = Array.isArray(catalog[partKey]) ? catalog[partKey] : [];
    let currentIdx = episodes.findIndex((ep) => Number(ep.number) === Number(number));
    if (currentIdx < 0) currentIdx = 0;

    const root = document.getElementById('MagiRepoDetail');
    if (detailController) {
        detailController.abort();
        detailController = null;
    }
    detailController = new AbortController();
    const { signal } = detailController;

    let renderSeq = 0;
    const showEpisodeAt = (idx, { replaceHash = false, updateChrome = true } = {}) => {
        if (!root || episodes.length === 0) return;
        const wrappedIdx = ((idx % episodes.length) + episodes.length) % episodes.length;
        currentIdx = wrappedIdx;
        const ep = episodes[currentIdx];
        const seq = ++renderSeq;

        if (replaceHash) {
            const targetHash = `#/MagiRepoDetail/${ep.part}/${ep.number}`;
            if (window.location.hash !== targetHash) {
                try {
                    history.replaceState(null, '', targetHash);
                } catch {}
            }
        }

        // Render number badge (#NNN + part tag)
        const numBox = root.querySelector('#number');
        if (numBox) {
            numBox.innerHTML = '';
            const tagSpan = document.createElement('span');
            tagSpan.className = 'tag';
            const tagImg = document.createElement('img');
            tagImg.src = magicaUrl(`resource/image_web/page/collection/magirepo/common/tag_part${ep.part}.png`);
            tagImg.alt = `Part ${ep.part}`;
            tagSpan.appendChild(tagImg);
            numBox.appendChild(tagSpan);

            const headSpan = document.createElement('span');
            headSpan.className = 'numText head';
            numBox.appendChild(headSpan);

            for (const digit of String(ep.textNumber || ep.number)) {
                const digitSpan = document.createElement('span');
                digitSpan.className = `numText num${digit}`;
                numBox.appendChild(digitSpan);
            }
        }

        const imgWrap = root.querySelector('#imgWrap');
        const mainImg = root.querySelector('#mainImg');
        if (!imgWrap || !mainImg) return;

        setDetailZoom(false, { updateChrome: updateChrome && detailZoomed });
        imgWrap.classList.remove('show');
        imgWrap.classList.add('hide');
        mainImg.removeAttribute('src');

        loadImageWithFallback(mainImg, ep, {
            isStale: () => token !== magiRepoToken || seq !== renderSeq || signal.aborted,
            onLoaded: () => {
                imgWrap.classList.remove('hide');
                imgWrap.classList.add('show');
                // Prefetch immediate neighbors
                if (episodes.length > 1) {
                    prefetchEpisode(episodes[(currentIdx + 1) % episodes.length]);
                    prefetchEpisode(episodes[(currentIdx - 1 + episodes.length) % episodes.length]);
                }
            },
            onFailed: () => {
                imgWrap.classList.remove('hide');
                imgWrap.classList.add('show');
            }
        });
    };

    if (root) {
        root.classList.remove('fadein');
        const imgWrap = root.querySelector('#imgWrap');
        setupVerticalDragScroll(imgWrap, signal);

        root.addEventListener('pointerdown', (e) => {
            const arrow = e.target.closest('.arrowL, .arrowR');
            if (arrow) arrow.classList.add('touch');
        }, { signal });
        const clearTouch = () => {
            root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
        };
        window.addEventListener('pointerup', clearTouch, { signal });
        window.addEventListener('pointercancel', clearTouch, { signal });

        root.addEventListener('click', (e) => {
            if (isDragScrollActive()) return;

            if (e.target.closest('.arrowL')) {
                e.preventDefault();
                showEpisodeAt(currentIdx + 1, { replaceHash: true });
                return;
            }
            if (e.target.closest('.arrowR')) {
                e.preventDefault();
                showEpisodeAt(currentIdx - 1, { replaceHash: true });
                return;
            }
            if (e.target.closest('#mainImg') || (detailZoomed && e.target.closest('#imgWrap'))) {
                e.preventDefault();
                setDetailZoom(!detailZoomed);
            }
        }, { signal });

        window.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && detailZoomed) {
                e.preventDefault();
                setDetailZoom(false);
            } else if (!detailZoomed && e.key === 'ArrowLeft') {
                e.preventDefault();
                showEpisodeAt(currentIdx + 1, { replaceHash: true });
            } else if (!detailZoomed && e.key === 'ArrowRight') {
                e.preventDefault();
                showEpisodeAt(currentIdx - 1, { replaceHash: true });
            }
        }, { signal });

        showEpisodeAt(currentIdx, { replaceHash: false, updateChrome: false });
    }

    document.body.classList.remove('connecting');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }

    // Match original MagiRepoDetail.css: hide #status bar on comic reader screen
    document.querySelector('#globalMenu #status')?.classList.add('noneDisp');
    if (root) {
        void root.offsetWidth;
        root.classList.add('fadein');
    }
}

export function leaveMagiRepoDetail() {
    magiRepoToken++;
    const root = document.getElementById('MagiRepoDetail');
    root?.classList.remove('fadein');
    if (detailZoomed) {
        setDetailZoom(false, { updateChrome: true });
    } else {
        const imgWrap = root?.querySelector('#imgWrap');
        if (imgWrap) {
            imgWrap.classList.remove('zoom');
            imgWrap.classList.add('thumb');
        }
    }
    detailZoomed = false;
    document.querySelector('#globalMenu #status')?.classList.remove('noneDisp');
    if (detailController) {
        detailController.abort();
        detailController = null;
    }
}
