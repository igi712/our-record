// magica/js/item-list-top.js — Items (#/ItemListTop) controller

import { repoUrl, magicaUrl } from './paths.js';
import { resolveMaReAssetsBase } from './viewer/model-assets.js';
import { getCommittedHomeBg, setCommittedHomeBg } from './background-set.js';
import { resolveSavedHomeBackground, DEFAULT_HOME_BGM_FILE } from './home-bg.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import {
    getShopBalance,
    getShopOwnedCountByKey,
    getExchangedGemCount,
    exchangeDestinyGem
} from './shop-top.js';

const CATALOG_URL = repoUrl('assets/itemCatalog.json');
const ITEM_COMMON_BG = Object.freeze({ dir: 'web', file: 'web_common.ExportJson', id: 'web_common' });
const STICKER_DETAIL_BG = Object.freeze({ dir: 'web', file: 'web_0010.jpg', id: 'web_0010.jpg' });

const EN_STICKER_BASE = 'https://raw.githubusercontent.com/Puella-Care/en-image_web/main/magica/resource/image_web/page/collection/sticker';
const NA_STICKER_BASE = 'https://raw.githubusercontent.com/kavezo/MagiRecoStatic/master/magica/resource/image_web/page/collection/sticker';
const JP_PH_STICKER_REMOTE_BASE = 'https://raw.githubusercontent.com/LiviaMedeiros/puella-historia/master/magica/resource/image_web/page/collection/sticker';
const JP_PH_STICKER_LOCAL_BASE = repoUrl('assets/puella-historia/magica/resource/image_web/page/collection/sticker').replace(/\/+$/, '');

const DEFAULT_MATERIAL_STOCK = 100;
const DEFAULT_GEM_STOCK = 2;
const POPUP_CLOSE_MS = 200;

let catalogCache = null;
let imageNativeBaseCache = null;
let localPhAvailablePromise = null;
const resolvedStickerUrlCache = new Map();

let itemListActive = false;
let itemRequestToken = 0;
let currentTab = 'item';
let renderedCatalog = false;

let activeController = null;
let iconObserver = null;
let observedImages = new WeakSet();
let popupController = null;
let activePopupEl = null;
let activeStickerOpen = false;
let closingStickerEl = null;
let stickerCloseTimer = null;
let stickerRevealTimer = null;

function hasJapanese(str) {
    return /[\u3040-\u30ff\u3400-\u9fff]/.test(String(str ?? ''));
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

async function loadItemCatalog() {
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

function checkLocalPhAvailable() {
    if (localPhAvailablePromise) return localPhAvailablePromise;
    localPhAvailablePromise = (async () => {
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 1500);
            const resp = await fetch(`${JP_PH_STICKER_LOCAL_BASE}/event_dailytower_1056_sticker_200100_s.png`, {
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

function loadStickerImage(imgEl, sticker, suffix, isStale) {
    const file = `${sticker.imagePath}${suffix}.png`;
    const cached = resolvedStickerUrlCache.get(file);

    const markLoaded = (url) => {
        if (isStale()) return;
        imgEl.onload = null;
        imgEl.onerror = null;
        if (url) resolvedStickerUrlCache.set(file, url);
        imgEl.classList.add('loaded');
    };

    const tryUrlList = (urls, onExhausted) => {
        let idx = 0;
        const tryNext = () => {
            if (isStale()) return;
            if (idx >= urls.length) {
                imgEl.onload = null;
                imgEl.onerror = null;
                onExhausted?.();
                return;
            }
            const url = urls[idx++];
            imgEl.onload = () => markLoaded(url);
            imgEl.onerror = () => {
                if (isStale()) return;
                tryNext();
            };
            imgEl.src = url;
            if (imgEl.complete && imgEl.naturalWidth > 0) {
                markLoaded(url);
            }
        };
        tryNext();
    };

    if (cached) {
        tryUrlList([cached], () => {
            resolvedStickerUrlCache.delete(file);
            loadStickerImage(imgEl, sticker, suffix, isStale);
        });
        return;
    }

    const fastUrls = [];
    if (sticker.en !== false) fastUrls.push(`${EN_STICKER_BASE}/${file}`);
    if (sticker.na) fastUrls.push(`${NA_STICKER_BASE}/${file}`);

    const tryFallbacks = () => {
        checkLocalPhAvailable().then((hasLocalPh) => {
            if (isStale()) return;
            const fbUrls = [];
            if (hasLocalPh) fbUrls.push(`${JP_PH_STICKER_LOCAL_BASE}/${file}`);
            fbUrls.push(`${JP_PH_STICKER_REMOTE_BASE}/${file}`);
            tryUrlList(fbUrls, () => {
                if (suffix === '_l') {
                    loadStickerImage(imgEl, sticker, '_s', isStale);
                }
            });
        }).catch(() => {});
    };

    if (fastUrls.length > 0) {
        tryUrlList(fastUrls, tryFallbacks);
    } else {
        tryFallbacks();
    }
}

// ===== Stock & Destiny Gem calculations =====
function getComposeStock(itemCode) {
    return DEFAULT_MATERIAL_STOCK + getShopOwnedCountByKey(`ITEM:${itemCode}`);
}

function getGiftStock(giftId) {
    return DEFAULT_MATERIAL_STOCK + getShopOwnedCountByKey(`GIFT:${giftId}`);
}

function getGemStock(charaId) {
    const bought = getShopOwnedCountByKey(`GEM:${charaId}`);
    const exchanged = getExchangedGemCount(charaId);
    return Math.max(0, DEFAULT_GEM_STOCK + bought - exchanged);
}

function isCrystalEligible(gem) {
    return gem.defaultRank === 'RANK_4'
        && Number(gem.revision) > 2
        && Number(gem.charaId) !== 2003;
}

function needsCautionBeforeExchange(gem) {
    return gem.defaultRank === 'RANK_4'
        && Number(gem.revision) <= 2
        && Number(gem.charaId) !== 2003;
}

function getGemSaleFactor(defaultRank) {
    switch (defaultRank) {
        case 'RANK_1':
        case 'RANK_2':
            return 1;
        case 'RANK_3':
            return 3;
        case 'RANK_4':
            return 10;
        case 'RANK_5':
            return 20;
        case 'RANK_6':
            return 30;
        default:
            return 1;
    }
}

// ===== DOM Rendering =====
function createComposeCard(item) {
    const el = document.createElement('div');
    el.className = 'wrap commonFrame4 item';
    el.dataset.itemCode = item.itemCode;
    el.innerHTML = `
        <div class="itemImg">
            <img src="${magicaUrl(`resource/image_web/item/main/${item.imagePath}.png`)}" alt="${escapeHtml(item.name)}">
        </div>
        <span class="itemName">${escapeHtml(item.name)}</span>
        <dl class="common_dl itemQuantity">
            <dt>Stock</dt>
            <dd class="itemQuantityNum">${getComposeStock(item.itemCode)}</dd>
        </dl>
    `;
    return el;
}

function createGiftCard(gift) {
    const el = document.createElement('div');
    el.className = 'wrap commonFrame4 gift';
    el.dataset.giftId = String(gift.giftId);
    el.innerHTML = `
        <div class="itemImg">
            <img class="lazyNativeIcon" data-native-rel="gift/${escapeHtml(gift.imagePath)}.png" alt="">
        </div>
        <span class="itemName">${escapeHtml(gift.name)}</span>
        <dl class="common_dl itemQuantity">
            <dt>Stock</dt>
            <dd class="itemQuantityNum">${getGiftStock(gift.giftId)}</dd>
        </dl>
    `;
    return el;
}

function createGemCard(gem, stock) {
    const crystal = isCrystalEligible(gem);
    const rev = Number(gem.revision) || 0;
    const el = document.createElement('div');
    el.className = `wrap commonFrame4 gem${crystal ? ' crystal' : ''}`;
    el.dataset.charaId = String(gem.charaId);

    const revDots = [1, 2, 3]
        .map((n) => `<li${rev >= n ? ' class="on"' : ''}></li>`)
        .join('');

    el.innerHTML = `
        <div class="itemImg se_decide">
            <img class="lazyNativeIcon" data-native-rel="chara/chara_${gem.charaId}_h.png" alt="">
        </div>
        <span class="itemName">${escapeHtml(gem.name)}</span>
        ${gem.title ? `<span class="title">${escapeHtml(gem.title)}</span>` : ''}
        <div class="revisionWrap">
            <span class="revTitle c_gold">Unlock Magic</span>
            <ul class="revIcon">${revDots}</ul>
        </div>
        <dl class="common_dl itemQuantity">
            <dt>Stock</dt>
            <dd class="itemQuantityNum">${stock}</dd>
        </dl>
    `;
    return el;
}

function createStickerCard(sticker, index) {
    const el = document.createElement('div');
    el.className = 'wrap sticker';
    el.dataset.stickerIndex = String(index);
    el.innerHTML = `
        <div class="itemImg se_decide">
            <img class="lazyStickerIcon" data-sticker-index="${index}" alt="">
        </div>
    `;
    return el;
}

function setupIconObserver(scrollRoot, catalog) {
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    observedImages = new WeakSet();
    const token = itemRequestToken;
    iconObserver = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const img = entry.target;
                iconObserver?.unobserve(img);

                const nativeRel = img.dataset.nativeRel;
                if (nativeRel) {
                    resolveImageNativeBase()
                        .then((base) => {
                            if (!itemListActive || token !== itemRequestToken || !img.isConnected) return;
                            img.onload = () => {
                                img.onload = null;
                                img.classList.add('loaded');
                            };
                            img.src = `${base}/${nativeRel}`;
                            img.removeAttribute('data-native-rel');
                            if (img.complete && img.naturalWidth > 0) {
                                img.classList.add('loaded');
                            }
                        })
                        .catch(() => {});
                    continue;
                }

                const stIdx = img.dataset.stickerIndex;
                if (stIdx != null) {
                    const sticker = catalog.stickers?.[Number(stIdx)];
                    if (!sticker) continue;
                    img.removeAttribute('data-sticker-index');
                    loadStickerImage(
                        img,
                        sticker,
                        '_s',
                        () => !itemListActive || token !== itemRequestToken || !img.isConnected
                    );
                }
            }
        },
        { root: scrollRoot, rootMargin: '260px 0px' }
    );
}

function observeLazyIcons(container) {
    if (!container || !iconObserver) return;
    container.querySelectorAll('img.lazyNativeIcon[data-native-rel], img.lazyStickerIcon[data-sticker-index]').forEach((img) => {
        if (!observedImages.has(img)) {
            observedImages.add(img);
            iconObserver.observe(img);
        }
    });
}

function renderMaterialList(catalog) {
    const itemWrap = document.querySelector('#userItemList #item');
    if (!itemWrap) return;

    if (renderedCatalog && itemWrap.children.length > 0 && !itemWrap.querySelector('.noItems')) {
        // Refresh stock numbers without tearing down loaded icons
        itemWrap.querySelectorAll('.wrap.item[data-item-code]').forEach((card) => {
            const numEl = card.querySelector('.itemQuantityNum');
            if (numEl) numEl.textContent = String(getComposeStock(card.dataset.itemCode));
        });
        itemWrap.querySelectorAll('.wrap.gift[data-gift-id]').forEach((card) => {
            const numEl = card.querySelector('.itemQuantityNum');
            if (numEl) numEl.textContent = String(getGiftStock(card.dataset.giftId));
        });
        return;
    }

    itemWrap.innerHTML = '';
    const frag = document.createDocumentFragment();
    let count = 0;

    for (const it of catalog.composeItems || []) {
        frag.appendChild(createComposeCard(it));
        count++;
    }
    for (const g of catalog.gifts || []) {
        frag.appendChild(createGiftCard(g));
        count++;
    }

    if (count === 0) {
        itemWrap.innerHTML = '<p class="noItems">You have no Materials.</p>';
    } else {
        itemWrap.appendChild(frag);
        observeLazyIcons(itemWrap);
    }
}

function renderGemList(catalog) {
    const gemWrap = document.querySelector('#userItemList #gem');
    if (!gemWrap) return;
    gemWrap.innerHTML = '';

    const frag = document.createDocumentFragment();
    let count = 0;
    for (const gem of catalog.gems || []) {
        const stock = getGemStock(gem.charaId);
        if (stock <= 0) continue;
        frag.appendChild(createGemCard(gem, stock));
        count++;
    }

    if (count === 0) {
        gemWrap.innerHTML = '<p class="noItems">You have no Destiny Gems.</p>';
    } else {
        gemWrap.appendChild(frag);
        observeLazyIcons(gemWrap);
    }
}

function renderStickerList(catalog) {
    const stickerWrap = document.querySelector('#userItemList #sticker');
    const stickerTab = document.querySelector('#userItemList #tabBtn .sticker');
    const countEl = document.querySelector('#userItemList #stickerCountNum');
    if (!stickerWrap) return;

    const stickers = catalog.stickers || [];
    if (countEl) countEl.textContent = String(stickers.length);
    if (stickerTab) stickerTab.classList.toggle('none', stickers.length === 0);

    if (renderedCatalog && stickerWrap.children.length > 0) return;

    stickerWrap.innerHTML = '';
    if (stickers.length === 0) {
        stickerWrap.innerHTML = '<p class="noItems">You have no Magical Girl Stickers.</p>';
        return;
    }

    const frag = document.createDocumentFragment();
    stickers.forEach((st, idx) => {
        frag.appendChild(createStickerCard(st, idx));
    });
    stickerWrap.appendChild(frag);
    observeLazyIcons(stickerWrap);
}

function setActiveTab(tabKey) {
    const root = document.getElementById('userItemList');
    if (!root) return;

    const stickersCount = catalogCache?.stickers?.length || 0;
    const validTab = (tabKey === 'gem' || (tabKey === 'sticker' && stickersCount > 0)) ? tabKey : 'item';
    currentTab = validTab;

    root.classList.remove('item', 'gem', 'sticker');
    root.classList.add(validTab);

    root.querySelectorAll('#tabBtn .btn').forEach((btn) => {
        const isCurrent = btn.dataset.wrap === validTab;
        btn.classList.toggle('current', isCurrent);
        if (isCurrent) {
            const titleEl = root.querySelector('#listTitle');
            if (titleEl) titleEl.textContent = btn.dataset.title || btn.textContent.trim();
        }
    });

    const scrollWrap = root.querySelector('#scrollMainWrap');
    if (scrollWrap) {
        scrollWrap.scrollTop = 0;
        const activePanel = root.querySelector(`#${validTab}`);
        observeLazyIcons(activePanel);
    }
}

function updateGemCardAfterExchange(gem) {
    const gemWrap = document.querySelector('#userItemList #gem');
    if (!gemWrap) return;
    const card = gemWrap.querySelector(`.wrap.gem[data-chara-id="${gem.charaId}"]`);
    const nextStock = getGemStock(gem.charaId);
    if (nextStock <= 0) {
        card?.remove();
        if (!gemWrap.querySelector('.wrap.gem')) {
            gemWrap.innerHTML = '<p class="noItems">You have no Destiny Gems.</p>';
        }
    } else if (card) {
        const numEl = card.querySelector('.itemQuantityNum');
        if (numEl) numEl.textContent = String(nextStock);
    }
}

// ===== Popups & Sticker Detail Overlay (inside #popupArea) =====
function ensurePopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.appendChild(curtain);
        document.body.appendChild(area);
    }
    syncPopupAreaBounds();
    return area;
}

function syncPopupAreaBounds() {
    const area = document.getElementById('popupArea');
    if (!area) return;
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        area.style.left = `${camera.x}px`;
        area.style.top = `${camera.y}px`;
        area.style.width = `${vp.viewW * scale}px`;
        area.style.height = `${vp.viewH * scale}px`;
    }
}

function applyPopupScale(innerEl) {
    if (!innerEl) return;
    const scale = window.cameraContainer?.scale?.x || 1;
    innerEl.style.transformOrigin = 'center center';
    innerEl.style.transform = `scale(${scale})`;
}

function syncStickerInnerSize(innerEl) {
    if (!innerEl) return;
    const vp = window.VIEWPORT;
    if (vp) {
        innerEl.style.width = `${vp.viewW}px`;
        innerEl.style.height = `${vp.viewH}px`;
    }
    applyPopupScale(innerEl);
}

function setStickerUnderlyingVisibility(hidden) {
    const globalMenu = document.getElementById('globalMenu');
    const sideMenu = document.getElementById('sideMenu');
    const globalBackBtn = document.getElementById('globalBackBtn');
    const listRoot = document.getElementById('userItemList');
    const val = hidden ? 'hidden' : '';
    if (globalMenu) globalMenu.style.visibility = val;
    if (sideMenu) sideMenu.style.visibility = val;
    if (globalBackBtn) globalBackBtn.style.visibility = val;
    if (listRoot) listRoot.style.visibility = val;
}

function closeActivePopup({ immediate = false, keepCurtain = false, restoreBg = true } = {}) {
    if (stickerCloseTimer) {
        clearTimeout(stickerCloseTimer);
        stickerCloseTimer = null;
    }
    if (stickerRevealTimer) {
        clearTimeout(stickerRevealTimer);
        stickerRevealTimer = null;
    }
    if (closingStickerEl) {
        closingStickerEl.remove();
        closingStickerEl = null;
        setStickerUnderlyingVisibility(false);
    }
    if (popupController) {
        popupController.abort();
        popupController = null;
    }
    const wasSticker = activeStickerOpen;
    activeStickerOpen = false;

    const el = activePopupEl;
    activePopupEl = null;

    if (!keepCurtain) {
        const curtain = document.getElementById('popupCurtain');
        if (curtain) curtain.classList.remove('show');
    }

    if (wasSticker) {
        if (immediate) {
            el?.remove();
            setStickerUnderlyingVisibility(false);
            if (restoreBg && itemListActive) {
                changeBg(ITEM_COMMON_BG, { visible: true, autoplay: true, crossfadeMs: 200 }).catch(() => {});
            }
            return;
        }
        // Fade sticker detail out into the cream background first, then restore BG + fade items menu back in
        closingStickerEl = el;
        if (el) {
            el.classList.remove('open');
            el.classList.add('close');
        }
        const token = itemRequestToken;
        stickerCloseTimer = setTimeout(() => {
            stickerCloseTimer = null;
            if (closingStickerEl === el) closingStickerEl = null;
            el?.remove();
            if (!itemListActive || token !== itemRequestToken) {
                setStickerUnderlyingVisibility(false);
                return;
            }
            const listRoot = document.getElementById('userItemList');
            if (restoreBg) {
                changeBg(ITEM_COMMON_BG, { visible: true, autoplay: true, crossfadeMs: 220 }).catch(() => {});
            }
            setStickerUnderlyingVisibility(false);
            if (listRoot) {
                listRoot.classList.remove('sticker-reveal');
                void listRoot.offsetWidth;
                listRoot.classList.add('sticker-reveal');
                stickerRevealTimer = setTimeout(() => {
                    stickerRevealTimer = null;
                    listRoot.classList.remove('sticker-reveal');
                }, 220);
            }
        }, POPUP_CLOSE_MS);
        return;
    }

    if (!el) return;
    if (immediate) {
        el.remove();
        return;
    }
    el.classList.remove('open');
    el.classList.add('close');
    setTimeout(() => el.remove(), POPUP_CLOSE_MS);
}

function bindPopupTouchFeedback(el, signal) {
    el.addEventListener('pointerdown', (e) => {
        const btn = e.target.closest('.TE, .closeDefault, #collectionClose');
        if (btn && !btn.classList.contains('grayScale')) btn.classList.add('touch');
    }, { signal });
    const clearTouch = () => {
        el.querySelectorAll('.touch').forEach((n) => n.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
}

function openCautionPopup(gem) {
    closeActivePopup({ immediate: true });
    const area = ensurePopupArea();
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.add('show');

    const el = document.createElement('div');
    el.className = 'popupContent typeA saleCautionPop open';
    el.innerHTML = `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Exchange Destiny Gems</p>
            <div class="popupTextArea">
                The Magical Girl you have selected hasn't had her Magic fully Enhanced.<br>
                Because of this your Destiny Gem will NOT be converted into a Destiny Crystal. (You will only get Magia Chips)
                <div class="c_red caution">
                    ※Fully Unlock your Magical Girl's Magic to receive a Destiny Crystal along with the Magia Chips you get from exchanging a Destiny Gem.<br>
                    This is only applicable to natural ★4 Magical Girls that were drawn from a Fate Weave.<br>
                    ※Destiny Crystals can be exchanged for ★4 Magical Girls.
                </div>
            </div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                <tr>
                    <td><span class="cancelBtn se_cancel popupCloseBtn btn b_white TE"><span class="b_screen"></span>Cancel</span></td>
                    <td><span class="decideBtn se_decide btn b_pink TE"><span class="b_screen"></span>OK</span></td>
                </tr>
            </table>
        </div>
    `;
    area.appendChild(el);
    activePopupEl = el;
    const inner = el.querySelector('.popupInner');
    applyPopupScale(inner);

    popupController = new AbortController();
    const { signal } = popupController;
    bindPopupTouchFeedback(el, signal);

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            return;
        }
        if (e.target.closest('.decideBtn')) {
            e.preventDefault();
            e.stopPropagation();
            openGemExchangePopup(gem);
        }
    }, { signal });
}

function openGemExchangePopup(gem) {
    const stock = getGemStock(gem.charaId);
    if (stock <= 0) return;

    closeActivePopup({ immediate: true, keepCurtain: true });
    const area = ensurePopupArea();
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.add('show');

    const isCrystal = isCrystalEligible(gem);
    const saleFactor = getGemSaleFactor(gem.defaultRank);
    const hasPrism = getShopBalance('PRISM', false);
    const hasCrystal = getShopBalance('DESTINY_CRYSTAL', false);
    const prismMaster = catalogCache?.prism || { name: 'Magia Chip', description: 'Can be exchanged for Destiny Gems and Magical Girls.' };
    const crystalMaster = catalogCache?.crystal || { name: 'Destiny Crystal', description: 'Collect 5 to exchange for a ★4 Magical Girl.' };

    let selectNum = 1;

    const el = document.createElement('div');
    el.className = 'popupContent typeE itemSalePop open';
    el.innerHTML = `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Exchange Destiny Gems</p>
            <div class="popupTextArea">
                <div class="itemSalePopup">
                    <span class="messageWrapExchangeDestinyGems${isCrystal ? ' isCrystal' : ''}">Select how many Destiny Gems you would<br>like to be converted into Magia Chips.</span>
                    <div id="saleSelectWrap" class="commonFrame3">
                        <div class="gemImage">
                            <img class="popupGemImg" alt="${escapeHtml(gem.name)}">
                        </div>
                        <div id="itemNumSelectWrap">
                            <div class="se_decide TE minusBtn grayScale"><span class="b_screen"></span></div>
                            <div class="selectNumberWrap">
                                <span class="selectNum">1</span>/<span class="maxNum">${stock}</span>
                            </div>
                            <div class="se_decide TE plusBtn${stock <= 1 ? ' grayScale' : ''}"><span class="b_screen"></span></div>
                        </div>
                        <div class="btn sb_gold_02 se_decide TE maxBtn${stock <= 1 ? ' grayScale' : ''}"><span class="b_screen"></span>MAX</div>
                    </div>
                    <div class="arrowMark"></div>
                    ${!isCrystal ? `
                        <div class="itemPopMiniWrap commonFrame4">
                            <div class="itemImg">
                                <img src="${magicaUrl('resource/image_web/item/main/prism.png')}" alt="">
                            </div>
                            <div class="popNameMiniWrap">${escapeHtml(prismMaster.name)}</div>
                            <div class="afterPoint"><span class="pointFrame"><span class="receiveLabel">Receive</span><span id="totalNum">${saleFactor}</span></span></div>
                            <div class="hasCount c_gold">(Stock&nbsp;${hasPrism})</div>
                        </div>
                    ` : `
                        <div class="itemPopMiniWrap commonFrame4 isCrystal">
                            <div class="itemImg">
                                <img src="${magicaUrl('resource/image_web/item/main/prism.png')}" alt="">
                            </div>
                            <div class="popNameMiniWrap">${escapeHtml(prismMaster.name)}</div>
                            <div class="afterPoint"><span class="pointFrame"><span class="receiveLabel">Receive</span><span id="totalNum">${saleFactor}</span></span></div>
                            <div class="hasCount c_gold">(Stock&nbsp;${hasPrism})</div>

                            <div class="partition"></div>
                            <div class="itemImg crystal">
                                <img src="${magicaUrl('resource/image_web/item/main/destiny_crystal.png')}" alt="">
                            </div>
                            <div class="popNameMiniWrap crystal">${escapeHtml(crystalMaster.name)}</div>
                            <div class="afterPoint crystal"><span class="pointFrame"><span class="receiveLabel">Receive</span><span id="crystalTotalNum">1</span></span></div>
                            <div class="hasCount c_gold crystal">(Stock&nbsp;${hasCrystal})</div>
                        </div>
                    `}
                    <div class="btn se_cancel b_white popupCloseBtn saleCancel TE"><span class="b_screen"></span>Cancel</div>
                    <div class="btn se_decide b_pink TE" id="saleDecide"><span class="b_screen"></span>Exchange</div>
                </div>
            </div>
        </div>
    `;

    area.appendChild(el);
    activePopupEl = el;
    const inner = el.querySelector('.popupInner');
    applyPopupScale(inner);

    const gemImgEl = el.querySelector('.popupGemImg');
    resolveImageNativeBase().then((base) => {
        if (gemImgEl && gemImgEl.isConnected) {
            gemImgEl.src = `${base}/chara/chara_${gem.charaId}_h.png`;
        }
    }).catch(() => {});

    popupController = new AbortController();
    const { signal } = popupController;
    bindPopupTouchFeedback(el, signal);

    const minusBtn = el.querySelector('.minusBtn');
    const plusBtn = el.querySelector('.plusBtn');
    const maxBtn = el.querySelector('.maxBtn');
    const selectNumEl = el.querySelector('.selectNum');
    const totalNumEl = el.querySelector('#totalNum');
    const crystalTotalEl = el.querySelector('#crystalTotalNum');

    const syncControls = () => {
        if (selectNumEl) selectNumEl.textContent = String(selectNum);
        if (totalNumEl) totalNumEl.textContent = String(selectNum * saleFactor);
        if (crystalTotalEl) crystalTotalEl.textContent = String(selectNum);
        minusBtn?.classList.toggle('grayScale', selectNum <= 1);
        plusBtn?.classList.toggle('grayScale', selectNum >= stock);
        maxBtn?.classList.toggle('grayScale', selectNum >= stock);
    };

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            return;
        }
        if (e.target.closest('.minusBtn')) {
            e.preventDefault();
            e.stopPropagation();
            if (selectNum > 1) {
                selectNum--;
                syncControls();
            }
            return;
        }
        if (e.target.closest('.plusBtn')) {
            e.preventDefault();
            e.stopPropagation();
            if (selectNum < stock) {
                selectNum++;
                syncControls();
            }
            return;
        }
        if (e.target.closest('.maxBtn')) {
            e.preventDefault();
            e.stopPropagation();
            if (selectNum < stock) {
                selectNum = stock;
                syncControls();
            }
            return;
        }
        if (e.target.closest('#saleDecide')) {
            e.preventDefault();
            e.stopPropagation();
            const prismGain = selectNum * saleFactor;
            const crystalGain = isCrystal ? selectNum : 0;
            const res = exchangeDestinyGem({
                charaId: gem.charaId,
                count: selectNum,
                prismGain,
                crystalGain
            });
            updateGemCardAfterExchange(gem);
            openSaleCompletePopup({
                gem,
                selectNum,
                isCrystal,
                afterPrism: res.afterPrism,
                afterCrystal: res.afterCrystal,
                prismMaster,
                crystalMaster
            });
        }
    }, { signal });
}

function openSaleCompletePopup({ gem, selectNum, isCrystal, afterPrism, afterCrystal, prismMaster, crystalMaster }) {
    closeActivePopup({ immediate: true, keepCurtain: true });
    const area = ensurePopupArea();
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.add('show');

    const displayName = gem.title ? `${gem.name} (${gem.title})` : gem.name;

    const el = document.createElement('div');
    el.className = `popupContent typeE saleComplete${isCrystal ? ' crystal' : ''} open`;
    el.innerHTML = `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Exchange Destiny Gems</p>
            <div class="popupTextArea">
                ${selectNum} ${escapeHtml(displayName)}<br>Destiny Gem(s) have been successfully exchanged.<br>
                <div class="prismWrap commonFrame4">
                    <div class="itemImg">
                        <img src="${magicaUrl('resource/image_web/item/main/prism.png')}" alt="">
                    </div>
                    <div class="popNameMiniWrap">${escapeHtml(prismMaster.name)}</div>
                    <div class="popDescription">${escapeHtml(prismMaster.description)}</div>
                    <div class="hasCount"><span class="hasLeft">Stock</span><span class="hasQuantity">${afterPrism}</span></div>
                </div>
                ${isCrystal ? `
                    <div class="crystalWrap commonFrame4">
                        <div class="itemImg">
                            <img src="${magicaUrl('resource/image_web/item/main/destiny_crystal.png')}" alt="">
                        </div>
                        <div class="popNameMiniWrap">${escapeHtml(crystalMaster.name)}</div>
                        <div class="popDescription">${escapeHtml(crystalMaster.description)}</div>
                        <div class="hasCount"><span class="hasLeft">Stock</span><span class="hasQuantity">${afterCrystal}</span></div>
                    </div>
                ` : ''}
                <span class="afterText">※Item(s) can be found in your inventory.</span>
            </div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
                <tr>
                    <td><span class="popupCloseBtn se_decide btn b_white TE"><span class="b_screen"></span>OK</span></td>
                </tr>
            </table>
        </div>
    `;
    area.appendChild(el);
    activePopupEl = el;
    const inner = el.querySelector('.popupInner');
    applyPopupScale(inner);

    popupController = new AbortController();
    const { signal } = popupController;
    bindPopupTouchFeedback(el, signal);

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
        }
    }, { signal });
}

function openStickerDetailPopup(sticker) {
    if (!sticker) return;
    closeActivePopup({ immediate: true });
    const area = ensurePopupArea();

    activeStickerOpen = true;
    setStickerUnderlyingVisibility(true);
    changeBg(STICKER_DETAIL_BG, { visible: true, autoplay: true, crossfadeMs: 200 }).catch(() => {});

    const descRaw = sticker.description || '';
    const descHtml = escapeHtml(descRaw).replace(/＠/g, '<br>');
    const whereRaw = sticker.shortDescription || '';
    const live2dLabel = sticker.live2d || 'Nowhere';
    const hasCameraLink = live2dLabel !== 'Nowhere' && live2dLabel !== 'なし';
    const cameraHref = sticker.charaId ? `#/CameraTop?id=${sticker.charaId}&from=sticker` : '#/CameraTop';

    const nameJpClass = hasJapanese(sticker.name) ? ' jp-text' : '';
    const descJpClass = hasJapanese(descRaw) ? ' jp-text' : '';
    const whereJpClass = hasJapanese(whereRaw) ? ' jp-text' : '';
    const live2dJpClass = hasJapanese(live2dLabel) ? ' jp-text' : '';

    const el = document.createElement('div');
    el.className = `stickerPop ${sticker.itemCode}`;
    el.innerHTML = `
        <div class="stickerPopInner">
            <div id="collectionClose" class="popupCloseBtn se_cancel TE"></div>
            <div class="collectionFrame"></div>
            <div class="stickerFrame">
                <img class="stickerLargeImg" alt="">
            </div>
            <div class="textFrame">
                <div class="name${nameJpClass}">${escapeHtml(sticker.name)}</div>
                <div class="description${descJpClass}">${descHtml}</div>
                <div class="where"><span class="whereTitle">Find Her In:</span><br><span class="whereValue${whereJpClass}">${escapeHtml(whereRaw)}</span></div>
                <div class="live2D">Live2D<span class="spaceStar"></span><span class="live2DName${live2dJpClass}">${escapeHtml(live2dLabel)}</span></div>
                <div class="number">#${escapeHtml(sticker.number || '')}</div>
                ${hasCameraLink ? `<div class="cameraLink linkBtn TE se_decide" data-href="${cameraHref}"><span class="b_screen"></span></div>` : ''}
            </div>
        </div>
    `;

    area.appendChild(el);
    activePopupEl = el;
    const inner = el.querySelector('.stickerPopInner');
    syncStickerInnerSize(inner);
    requestAnimationFrame(() => {
        if (activePopupEl === el && el.isConnected) {
            el.classList.add('open');
        }
    });

    const largeImg = el.querySelector('.stickerLargeImg');
    if (largeImg) {
        loadStickerImage(
            largeImg,
            sticker,
            '_l',
            () => !activeStickerOpen || activePopupEl !== el || !largeImg.isConnected
        );
    }

    popupController = new AbortController();
    const { signal } = popupController;
    bindPopupTouchFeedback(el, signal);

    el.addEventListener('click', (e) => {
        if (e.target.closest('#collectionClose')) {
            e.preventDefault();
            e.stopPropagation();
            closeActivePopup();
            return;
        }
        const camBtn = e.target.closest('.cameraLink');
        if (camBtn) {
            e.preventDefault();
            e.stopPropagation();
            const href = camBtn.dataset.href || '#/CameraTop';
            closeActivePopup({ immediate: true, restoreBg: false });
            window.location.hash = href;
        }
    }, { signal });
}

// ===== Drag scroll & view events =====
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

function setupItemListView(catalog, initialTab) {
    resetItemListTop();
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('userItemList');
    if (!root) return;

    const scrollWrap = root.querySelector('#scrollMainWrap');
    setupIconObserver(scrollWrap, catalog);
    setupDragScroll(scrollWrap, signal);

    renderMaterialList(catalog);
    renderGemList(catalog);
    renderStickerList(catalog);
    renderedCatalog = true;

    setActiveTab(initialTab || 'item');

    const gemById = new Map((catalog.gems || []).map((g) => [String(g.charaId), g]));

    root.addEventListener('pointerdown', (e) => {
        const btn = e.target.closest('#tabBtn .btn');
        if (btn) btn.classList.add('touch');
    }, { signal });

    const clearTouch = () => {
        root.querySelectorAll('.touch').forEach((n) => n.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    root.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;

        const tabBtn = e.target.closest('#tabBtn .btn');
        if (tabBtn) {
            e.preventDefault();
            const nextTab = tabBtn.dataset.wrap;
            if (nextTab && nextTab !== currentTab) {
                setActiveTab(nextTab);
            }
            return;
        }

        const gemCard = e.target.closest('#gem .wrap.gem');
        if (gemCard) {
            e.preventDefault();
            const gem = gemById.get(gemCard.dataset.charaId);
            if (!gem || getGemStock(gem.charaId) <= 0) return;
            if (needsCautionBeforeExchange(gem)) {
                openCautionPopup(gem);
            } else {
                openGemExchangePopup(gem);
            }
            return;
        }

        const stickerCard = e.target.closest('#sticker .wrap.sticker');
        if (stickerCard) {
            e.preventDefault();
            const idx = Number(stickerCard.dataset.stickerIndex);
            const sticker = catalog.stickers?.[idx];
            if (sticker) openStickerDetailPopup(sticker);
        }
    }, { signal });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && activePopupEl) {
            e.preventDefault();
            closeActivePopup();
        }
    }, { signal });

    const onViewportSync = () => {
        syncPopupAreaBounds();
        if (!activePopupEl) return;
        const stickerInner = activePopupEl.querySelector('.stickerPopInner');
        if (stickerInner) {
            syncStickerInnerSize(stickerInner);
            return;
        }
        const popupInner = activePopupEl.querySelector('.popupInner');
        if (popupInner) applyPopupScale(popupInner);
    };
    window.addEventListener('resize', onViewportSync, { signal });
    window.addEventListener('mrv2:viewportChange', onViewportSync, { signal });
}

export function resetItemListTop() {
    closeActivePopup({ immediate: true, restoreBg: false });
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}

export async function enterItemListTop({ initialTab = 'item', onBeforeReveal, hadLive2d = false } = {}) {
    itemListActive = true;
    const token = ++itemRequestToken;

    const step1Start = performance.now();
    let bgTarget = ITEM_COMMON_BG;
    const bgPreloadTask = preloadBg(ITEM_COMMON_BG).catch((err) => {
        console.warn('[item-list-top] web_common BG preload failed, falling back:', err);
        bgTarget = 'bg/web/web_0015.ExportJson';
        return preloadBg(bgTarget).catch(() => {});
    });

    const bgmTask = (async () => {
        const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
        if (token !== itemRequestToken || !itemListActive) return;
        setCommittedHomeBg(savedBg);
        await startBgm(savedBg.bgmFile, { autoplay: true }).catch((err) => {
            console.warn('[item-list-top] BGM load failed, falling back to default:', err);
            return startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true }).catch(() => {});
        });
    })();

    const catalogTask = loadItemCatalog().catch((err) => {
        console.warn('[item-list-top] itemCatalog load failed:', err);
        return { composeItems: [], gifts: [], gems: [], stickers: [] };
    });

    const [, , catalog] = await Promise.all([bgPreloadTask, bgmTask, catalogTask]);
    if (token !== itemRequestToken || !itemListActive) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) {
            await new Promise((r) => setTimeout(r, 200 - elapsed));
        }
        if (token !== itemRequestToken || !itemListActive) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    document.body.classList.remove('connecting');
    clearStageModels();
    await changeBg(bgTarget, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((err) => {
        console.warn('[item-list-top] web_common BG failed, falling back:', err);
        return changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true });
    });
    if (token !== itemRequestToken || !itemListActive) return;

    setupItemListView(catalog, initialTab);
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
}

export function leaveItemListTop() {
    itemListActive = false;
    itemRequestToken++;
    resetItemListTop();
}
