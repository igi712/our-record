// magica/js/shop-top.js — Mitama's Shop (#/ShopTop) controller

import { state } from './viewer/model.js';
import { repoUrl, magicaUrl } from './paths.js';
import { changeBg, preloadBg, getImageNativeBase, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe } from './engine/audio.js';
import {
    SHOP_TOP_X_OFFSET,
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    loadOutfitModels,
    loadScenarioForOutfit,
    getScenarioPlayer,
    getActiveScenario,
    destroyStageModels,
    clearStageModels,
    getActiveModelEntries,
    setModelFadeAlpha,
    fadeModelTo,
    cancelModelFades,
    stopVoice,
    resumeVoiceAudio
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';

const CATALOG_URL = repoUrl('assets/shopCatalog.json');
const SHOP_BG = Object.freeze({ id: 'web:web_0016', dir: 'web', file: 'web_0016.ExportJson' });
const SHOP_BGM = 'bgm03_story11_hca.hca';
const STORAGE_SHOP_STATE_KEY = 'mrShopState';
const STORAGE_SHOPKEEPER_KEY = 'mrShopkeeperMode';
const POPUP_CLOSE_MS = 200;

const SHOPKEEPER_PRESETS = Object.freeze({
    default:          { key: 'default',          charaId: 1017, live2dId: '99', gachaLive2dId: 101700, voicePrefix: 'vo_game_0002_', gachaVoiceBase: 1  },
    mitama_newyear:   { key: 'mitama_newyear',   charaId: 1117, live2dId: '00', gachaLive2dId: 111700, voicePrefix: 'vo_game_0102_', gachaVoiceBase: 7  },
    mitama_valentine: { key: 'mitama_valentine', charaId: 1017, live2dId: '01', gachaLive2dId: 101701, voicePrefix: 'vo_game_0202_', gachaVoiceBase: 13 },
    pb_hikaru:        { key: 'pb_hikaru',        charaId: 1022, live2dId: '00', gachaLive2dId: 102200, voicePrefix: 'vo_game_0302_', gachaVoiceBase: 19 },
    pb_ao:            { key: 'pb_ao',            charaId: 1023, live2dId: '00', gachaLive2dId: 102300, voicePrefix: 'vo_game_0402_', gachaVoiceBase: 25 },
    pb_juri:          { key: 'pb_juri',          charaId: 1024, live2dId: '00', gachaLive2dId: 102400, voicePrefix: 'vo_game_0502_', gachaVoiceBase: 31 },
    pb_yuna:          { key: 'pb_yuna',          charaId: 1021, live2dId: '00', gachaLive2dId: 102100, voicePrefix: 'vo_game_0602_', gachaVoiceBase: 37 },
    mitama_halloween: { key: 'mitama_halloween', charaId: 1017, live2dId: '00', gachaLive2dId: 101700, voicePrefix: 'vo_game_0702_', gachaVoiceBase: 43 },
    mitama_christmas: { key: 'mitama_christmas', charaId: 1017, live2dId: '51', gachaLive2dId: 101751, voicePrefix: 'vo_game_0802_', gachaVoiceBase: 49 },
    mitama_tanabata:  { key: 'mitama_tanabata',  charaId: 1017, live2dId: '00', gachaLive2dId: 101700, voicePrefix: 'vo_game_0902_', gachaVoiceBase: 55 },
    mitama_summer:    { key: 'mitama_summer',    charaId: 1017, live2dId: '50', gachaLive2dId: 101750, voicePrefix: 'vo_game_1002_', gachaVoiceBase: 61 },
    mitama_otsukimi:  { key: 'mitama_otsukimi',  charaId: 1017, live2dId: '00', gachaLive2dId: 101700, voicePrefix: 'vo_game_1102_', gachaVoiceBase: 67 }
});

const PROMISED_BLOOD_KEYS = Object.freeze(['pb_yuna', 'pb_juri', 'pb_ao', 'pb_hikaru']);
const ALL_SHOPKEEPER_KEYS = Object.freeze(Object.keys(SHOPKEEPER_PRESETS));

export const SHOPKEEPER_OPTIONS = Object.freeze([
    { id: 'auto',                  label: 'Auto (Seasonal)' },
    { id: 'default',               label: 'Mitama (Default)' },
    { id: 'promised_blood_random', label: 'Promised Blood (Random)' },
    { id: 'all_random',            label: 'All Shopkeepers (Random)' },
    { id: 'mitama_newyear',        label: 'Mitama (New Year)' },
    { id: 'mitama_valentine',      label: "Mitama (Valentine's)" },
    { id: 'mitama_tanabata',       label: 'Mitama (Tanabata)' },
    { id: 'mitama_summer',         label: 'Mitama (Swimsuit)' },
    { id: 'mitama_otsukimi',       label: 'Mitama (Moon Viewing)' },
    { id: 'mitama_halloween',      label: 'Mitama (Halloween)' },
    { id: 'mitama_christmas',      label: 'Mitama (Christmas)' },
    { id: 'pb_yuna',               label: 'Yuna Kureha' },
    { id: 'pb_juri',               label: 'Juri Oba' },
    { id: 'pb_ao',                 label: 'Ao Kasane' },
    { id: 'pb_hikaru',             label: 'Hikaru Kirari' }
]);

const VALID_SHOPKEEPER_MODES = new Set(SHOPKEEPER_OPTIONS.map((o) => o.id));

export function getShopkeeperMode() {
    try {
        const saved = localStorage.getItem(STORAGE_SHOPKEEPER_KEY);
        if (saved && VALID_SHOPKEEPER_MODES.has(saved)) return saved;
    } catch {}
    return 'auto';
}

export function setShopkeeperMode(mode) {
    const next = VALID_SHOPKEEPER_MODES.has(mode) ? mode : 'auto';
    try {
        localStorage.setItem(STORAGE_SHOPKEEPER_KEY, next);
    } catch {}
    return next;
}

export function getShopkeeperModeLabel(mode = getShopkeeperMode()) {
    return SHOPKEEPER_OPTIONS.find((o) => o.id === mode)?.label || 'Auto (Seasonal)';
}

function resolveSeasonalShopkeeperKey(now = new Date()) {
    const month = now.getMonth() + 1;
    const day = now.getDate();
    if ((month === 1 && day <= 12) || (month === 12 && day >= 28)) return 'mitama_newyear';
    if (month === 2 && day >= 8 && day <= 15) return 'mitama_valentine';
    if (month === 7 && day >= 1 && day <= 7) return 'mitama_tanabata';
    if (month === 8) return 'mitama_summer';
    if (month === 9 && day >= 13 && day <= 23) return 'mitama_otsukimi';
    if (month === 10 && day >= 24 && day <= 31) return 'mitama_halloween';
    if (month === 12 && day >= 15 && day <= 26) return 'mitama_christmas';
    return 'default';
}

export function resolveActiveShopkeeper() {
    const mode = getShopkeeperMode();
    if (mode === 'auto') {
        return SHOPKEEPER_PRESETS[resolveSeasonalShopkeeperKey()];
    }
    if (mode === 'promised_blood_random') {
        const key = PROMISED_BLOOD_KEYS[Math.floor(Math.random() * PROMISED_BLOOD_KEYS.length)];
        return SHOPKEEPER_PRESETS[key];
    }
    if (mode === 'all_random') {
        const key = ALL_SHOPKEEPER_KEYS[Math.floor(Math.random() * ALL_SHOPKEEPER_KEYS.length)];
        return SHOPKEEPER_PRESETS[key];
    }
    return SHOPKEEPER_PRESETS[mode] || SHOPKEEPER_PRESETS.default;
}

export function getShopProgressSummary() {
    try {
        const raw = localStorage.getItem(STORAGE_SHOP_STATE_KEY);
        if (!raw) return { hasData: false, label: 'Default' };
        const parsed = JSON.parse(raw);
        const boughtCount = Object.values(parsed?.purchased || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
        const exchangedCount = Object.values(parsed?.exchangedGems || {}).reduce((acc, n) => acc + (Number(n) || 0), 0);
        const parts = [];
        if (boughtCount > 0) parts.push(boughtCount === 1 ? '1 purchase' : `${boughtCount} purchases`);
        if (exchangedCount > 0) parts.push(exchangedCount === 1 ? '1 gem exchange' : `${exchangedCount} gem exchanges`);
        if (parts.length > 0) {
            return {
                hasData: true,
                label: `${parts.join(', ')} saved`
            };
        }
        return { hasData: true, label: 'State saved' };
    } catch {
        return { hasData: false, label: 'Default' };
    }
}

export function resetShopState() {
    shopState = null;
    try {
        localStorage.removeItem(STORAGE_SHOP_STATE_KEY);
    } catch {}
}

const DEFAULT_STASH = Object.freeze({
    MONEY: 5000,
    PAID_MONEY: 2500,
    ARENA_COIN: 2000,
    YELL: 50000,
    DAILY_COIN: 200,
    PRISM: 3000,
    DESTINY_BOTTLE: 100,
    DESTINY_CRYSTAL: 30,
    GACHA_FREEBIE_MEDAL_LIGHTGREEN_2052: 1000,
    EVENT_ARENARANKING_EXCHANGE_1: 500,
    LIMIT_BREAK_ALL_PIECE: 30,
    RICHE: 10000000
});

let catalogCache = null;
let imageNativeBaseCache = null;
let shopState = null;

let activeShopId = null;
let shopActive = false;
let shopRequestToken = 0;

let activeController = null;
let popupController = null;
let activeShopPopupEl = null;
let iconObserver = null;
const renderedShopIds = new Set();

function loadShopState() {
    if (shopState) return shopState;
    const base = {
        balances: { ...DEFAULT_STASH },
        purchased: {}, // shopItemId -> count
        owned: {}, // itemKey -> count
        exchangedGems: {} // charaId -> count exchanged in ItemListTop
    };
    try {
        const raw = localStorage.getItem(STORAGE_SHOP_STATE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                if (parsed.balances && typeof parsed.balances === 'object') {
                    Object.assign(base.balances, parsed.balances);
                }
                if (parsed.purchased && typeof parsed.purchased === 'object') {
                    base.purchased = { ...parsed.purchased };
                }
                if (parsed.owned && typeof parsed.owned === 'object') {
                    base.owned = { ...parsed.owned };
                }
                if (parsed.exchangedGems && typeof parsed.exchangedGems === 'object') {
                    base.exchangedGems = { ...parsed.exchangedGems };
                }
            }
        }
    } catch {}
    shopState = base;
    return shopState;
}

function saveShopState() {
    if (!shopState) return;
    try {
        localStorage.setItem(STORAGE_SHOP_STATE_KEY, JSON.stringify(shopState));
    } catch {}
}

function getCurrencyKey(itemId, isPaid) {
    if (itemId === 'MONEY' && isPaid) return 'PAID_MONEY';
    return String(itemId || 'MONEY');
}

function isShopPaid(shop) {
    return shop?.shopType === 'MONEY'
        || shop?.shopType === 'MONTHLY'
        || shop?.shopType === 'SELECTABLE_UNOWNED_CHARA';
}

function isItemPaid(item) {
    return item?.consumeType === 'PURCHASED_MONEY';
}

function getBalance(itemId, isPaid) {
    const st = loadShopState();
    const key = getCurrencyKey(itemId, isPaid);
    if (typeof st.balances[key] === 'number') return st.balances[key];
    return DEFAULT_STASH[key] ?? 1000;
}

function setBalance(itemId, isPaid, value) {
    const st = loadShopState();
    const key = getCurrencyKey(itemId, isPaid);
    st.balances[key] = Math.max(0, Math.floor(Number(value) || 0));
    saveShopState();
}

export function getShopBalance(itemId, isPaid = false) {
    return getBalance(itemId, isPaid);
}

export function adjustShopBalance(itemId, delta, isPaid = false) {
    const cur = getBalance(itemId, isPaid);
    const next = Math.max(0, Math.floor(cur + (Number(delta) || 0)));
    setBalance(itemId, isPaid, next);
    return next;
}

export function getShopOwnedCountByKey(key) {
    const st = loadShopState();
    return Number(st.owned[String(key)] || 0);
}

export function adjustShopOwnedCountByKey(key, delta) {
    const st = loadShopState();
    const k = String(key);
    const next = Math.max(0, Math.floor(Number(st.owned[k] || 0) + (Number(delta) || 0)));
    st.owned[k] = next;
    saveShopState();
    return next;
}

export function getExchangedGemCount(charaId) {
    const st = loadShopState();
    return Number(st.exchangedGems[String(charaId)] || 0);
}

export function exchangeDestinyGem({ charaId, count, prismGain = 0, crystalGain = 0 }) {
    const st = loadShopState();
    const key = String(charaId);
    const qty = Math.max(1, Math.floor(Number(count) || 1));
    st.exchangedGems[key] = Math.max(0, Number(st.exchangedGems[key] || 0) + qty);

    const nextPrism = Math.max(0, getBalance('PRISM', false) + Math.max(0, Math.floor(Number(prismGain) || 0)));
    st.balances.PRISM = nextPrism;

    const nextCrystal = Math.max(0, getBalance('DESTINY_CRYSTAL', false) + Math.max(0, Math.floor(Number(crystalGain) || 0)));
    st.balances.DESTINY_CRYSTAL = nextCrystal;

    saveShopState();
    return {
        afterPrism: nextPrism,
        afterCrystal: nextCrystal,
        exchanged: st.exchangedGems[key]
    };
}

function getPurchasedCount(shopItemId) {
    const st = loadShopState();
    return Number(st.purchased[String(shopItemId)] || 0);
}

function addPurchasedCount(shopItemId, delta) {
    const st = loadShopState();
    const k = String(shopItemId);
    st.purchased[k] = Math.max(0, Number(st.purchased[k] || 0) + Number(delta || 0));
    saveShopState();
    return st.purchased[k];
}

function getOwnedKey(item) {
    switch (item.shopItemType) {
        case 'CARD': return `CARD:${item.card?.charaNo || item.genericId}`;
        case 'ITEM': return `ITEM:${item.genericId}`;
        case 'GIFT': return `GIFT:${item.giftId || item.genericId}`;
        case 'GEM': return `GEM:${item.genericId}`;
        case 'LIVE2D': return `LIVE2D:${item.live2d?.charaId}_${item.live2d?.live2dId}`;
        case 'FORMATION_SHEET': return `FORMATION:${item.formation?.id || item.genericId}`;
        case 'SET': {
            const first = String(item.rewardCode || '').split(',')[0] || '';
            const parts = first.split('_');
            if (parts[0] === 'GIFT' && parts.length >= 3) {
                return `GIFT:${Number(parts[1])}`;
            }
            if (parts[0] === 'ITEM' && parts.length >= 3) {
                return `ITEM:${parts.slice(1, -1).join('_')}`;
            }
            return `SET:${item.genericId}`;
        }
        default: return `${item.shopItemType}:${item.genericId}`;
    }
}

function getOwnedCount(item) {
    const st = loadShopState();
    return Number(st.owned[getOwnedKey(item)] || 0);
}

function addOwnedCount(item, buyQty) {
    const st = loadShopState();
    const key = getOwnedKey(item);
    let unitMult = 1;
    if (item.shopItemType === 'SET' && item.rewardCode && !item.rewardCode.includes(',')) {
        const parts = item.rewardCode.split('_');
        const maybeQty = Number(parts[parts.length - 1]);
        if (Number.isFinite(maybeQty) && maybeQty > 0) unitMult = maybeQty;
    }
    const next = Math.max(0, Number(st.owned[key] || 0) + buyQty * unitMult);
    if (item.shopItemType === 'LIVE2D' || item.shopItemType === 'FORMATION_SHEET' || (item.shopItemType === 'ITEM' && item.itemType === 'BACKGROUND')) {
        st.owned[key] = 1;
    } else {
        st.owned[key] = next;
    }
    saveShopState();
    return st.owned[key];
}

function shouldHideOwnedCounter(item) {
    if (item.shopItemType === 'PIECE' || item.shopItemType === 'MAXPIECE') return true;
    if (item.shopItemType === 'SET') {
        const rc = String(item.rewardCode || '');
        if (!rc || rc.includes(',') || rc.includes('RICHE') || rc.startsWith('CARD_') || rc.includes('PRESENTED_MONEY')) {
            return true;
        }
    }
    return false;
}

function isOneTimeCollectible(item) {
    return item.shopItemType === 'LIVE2D'
        || item.shopItemType === 'FORMATION_SHEET'
        || (item.shopItemType === 'ITEM' && item.itemType === 'BACKGROUND');
}

function isItemAlreadyOwned(item) {
    if (!isOneTimeCollectible(item)) return false;
    return getOwnedCount(item) > 0;
}

function getRemainingStock(item) {
    if (!item.limitedNumber) return Infinity;
    const bought = getPurchasedCount(item.id);
    return Math.max(0, Number(item.limitedNumber) - bought);
}

async function loadShopCatalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

async function resolveImageNativeBase() {
    if (imageNativeBaseCache) return imageNativeBaseCache;
    imageNativeBaseCache = await getImageNativeBase();
    return imageNativeBaseCache;
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function formatExpiry(endAt) {
    if (!endAt) return '-';
    // Matches original ShopTop.html `model.endAt.substr(5, 11)` -> "MM/DD HH:MM"
    return String(endAt).slice(5, 16) || '-';
}

// Matches original ShopTopView.js time-of-day voice selection
function pickShopEntryVoiceCode() {
    const pool = ['01', '02', '03', '04'];
    const now = new Date();
    const hour = now.getHours();
    const minute = now.getMinutes();

    if (hour >= 6 && hour <= 9 && !(hour === 9 && minute > 0)) {
        pool.push('08');
    } else if (hour >= 11 && hour <= 13 && !(hour === 13 && minute > 0)) {
        pool.push('09');
    } else if (hour >= 17 && hour <= 19 && !(hour === 19 && minute > 0)) {
        pool.push('10');
    } else if (hour >= 22 || (hour === 0 && minute === 0)) {
        pool.push('11');
    } else {
        pool.push('12');
    }
    return pool[Math.floor(Math.random() * pool.length)];
}

async function playShopVoice(keeper, code) {
    if (!shopActive || !keeper) return;
    const { activeScenarioUrl } = getActiveScenario();
    if (!activeScenarioUrl) return;
    const voiceKey = `${keeper.voicePrefix}${code}`;
    try {
        resumeVoiceAudio();
        const seqPlayer = getScenarioPlayer();
        seqPlayer.controller = state.currentController;
        await seqPlayer.loadAndPlayVoice(activeScenarioUrl, voiceKey, keeper.charaId);
    } catch (e) {
        console.warn(`[shop-top] Failed to play shop voice ${voiceKey}:`, e);
    }
}

function buildItemIconHtml(item, { lazy = false } = {}) {
    const type = item.shopItemType;
    const imgBase = imageNativeBaseCache || '';

    const nativeImgTag = (relNative, cls = 'itemImage') => {
        const fullUrl = imgBase ? `${imgBase}/${relNative}` : '';
        if (lazy) {
            return `<img class="${cls} lazyNativeIcon" data-native-rel="${escapeHtml(relNative)}" alt="">`;
        }
        return `<img class="${cls}" src="${escapeHtml(fullUrl)}" alt="">`;
    };

    if (type === 'CARD' && item.card) {
        const att = `att_${String(item.card.attributeId || 'LIGHT').toLowerCase()}`;
        const star = `star_${String(item.card.rank || 'RANK_4').toLowerCase()}`;
        const frame = `frame_${String(item.card.rank || 'RANK_4').toLowerCase()}`;
        const bg = `bg_${String(item.card.attributeId || 'LIGHT').toLowerCase()}`;
        const cardSrc = magicaUrl(`resource/image_native/card/image/card_${item.card.cardId}_f.png`);
        const frameBase = magicaUrl('resource/image_native/card/frame');
        return `
            <div class="userCharaIcon ${escapeHtml(item.card.rank)} ${escapeHtml(item.card.attributeId)}">
                <span class="att" style="background-image:url('${frameBase}/${att}.png')"></span>
                <span class="star" style="background-image:url('${frameBase}/${star}.png')"></span>
                <span class="rank" style="background-image:url('${frameBase}/${frame}.png')"></span>
                <img src="${cardSrc}" alt="" loading="lazy">
                <span class="bg" style="background-image:url('${frameBase}/${bg}.png')"></span>
            </div>`;
    }

    if ((type === 'PIECE' || type === 'MAXPIECE') && item.piece) {
        const rel = `memoria/memoria_${item.piece.pieceId}_s.png`;
        return `<div class="pieceIcon ${escapeHtml(item.piece.rank || '')}">${nativeImgTag(rel, 'itemImage')}</div>`;
    }

    if (type === 'GIFT') {
        const giftId = item.giftId || item.genericId;
        const rel = `gift/item_gift_${giftId}.png`;
        return `<div class="giftIcon">${nativeImgTag(rel, 'itemImage')}</div>`;
    }

    if (type === 'GEM') {
        const rel = `chara/chara_${item.genericId}_h.png`;
        return `<div class="itemIcon">${nativeImgTag(rel, 'itemImage')}</div>`;
    }

    if (type === 'LIVE2D' && item.live2d) {
        const rel = `mini/image/mini_${item.live2d.charaId}00_d.png`;
        const outfitIcon = magicaUrl('resource/image_web/item/main/live2d.png');
        return `
            <div class="itemIcon">
                <div class="charaIcon live2d">
                    <div class="maskWrap">${nativeImgTag(rel, '')}</div>
                </div>
                <img src="${outfitIcon}" alt="" class="itemImage">
            </div>`;
    }

    if (type === 'FORMATION_SHEET' && item.formation) {
        const onSet = new Set(item.formation.places || []);
        let colsHtml = '';
        for (let i = 1; i <= 9; i++) {
            colsHtml += `<div class="formation${i} cols${onSet.has(i) ? ' on' : ''}"></div>`;
        }
        return `
            <div class="shopFormation">
                <div class="formationBase">
                    <div class="formationInner">${colsHtml}</div>
                </div>
            </div>`;
    }

    // ITEM or SET (committed under magica/resource/image_web/)
    const webSrc = item.itemWebIcon
        ? magicaUrl(`resource/image_web/${item.itemWebIcon}`)
        : magicaUrl('resource/image_web/item/main/item_bg.png');
    return `<div class="itemIcon"><img src="${webSrc}" alt="" class="itemImage" loading="lazy"></div>`;
}

function buildRowIconInner(item) {
    // Row wraps icon inside .itemIcon (except CARD which adds userCharaIcon directly)
    const type = item.shopItemType;
    if (type === 'CARD' && item.card) {
        const att = `att_${String(item.card.attributeId || 'LIGHT').toLowerCase()}`;
        const star = `star_${String(item.card.rank || 'RANK_4').toLowerCase()}`;
        const frame = `frame_${String(item.card.rank || 'RANK_4').toLowerCase()}`;
        const bg = `bg_${String(item.card.attributeId || 'LIGHT').toLowerCase()}`;
        const cardSrc = magicaUrl(`resource/image_native/card/image/card_${item.card.cardId}_f.png`);
        const frameBase = magicaUrl('resource/image_native/card/frame');
        return `
            <div class="itemIcon userCharaIcon ${escapeHtml(item.card.rank)} ${escapeHtml(item.card.attributeId)}">
                <span class="att" style="background-image:url('${frameBase}/${att}.png')"></span>
                <span class="star" style="background-image:url('${frameBase}/${star}.png')"></span>
                <span class="rank" style="background-image:url('${frameBase}/${frame}.png')"></span>
                <img src="${cardSrc}" alt="" loading="lazy">
                <span class="bg" style="background-image:url('${frameBase}/${bg}.png')"></span>
            </div>`;
    }

    if ((type === 'PIECE' || type === 'MAXPIECE') && item.piece) {
        return `<div class="itemIcon"><img class="itemImage lazyNativeIcon" data-native-rel="memoria/memoria_${item.piece.pieceId}_s.png" alt=""></div>`;
    }
    if (type === 'GIFT') {
        const giftId = item.giftId || item.genericId;
        return `<div class="itemIcon"><img class="itemImage lazyNativeIcon" data-native-rel="gift/item_gift_${giftId}.png" alt=""></div>`;
    }
    if (type === 'GEM') {
        return `<div class="itemIcon"><img class="itemImage lazyNativeIcon" data-native-rel="chara/chara_${item.genericId}_h.png" alt=""></div>`;
    }
    if (type === 'LIVE2D' && item.live2d) {
        const outfitIcon = magicaUrl('resource/image_web/item/main/live2d.png');
        return `
            <div class="itemIcon">
                <div class="charaIcon">
                    <div class="maskWrap">
                        <img class="lazyNativeIcon" data-native-rel="mini/image/mini_${item.live2d.charaId}00_d.png" alt="">
                    </div>
                </div>
                <img src="${outfitIcon}" alt="" class="itemImage">
            </div>`;
    }
    if (type === 'FORMATION_SHEET' && item.formation) {
        const onSet = new Set(item.formation.places || []);
        let colsHtml = '';
        for (let i = 1; i <= 9; i++) {
            colsHtml += `<div class="formation${i} cols${onSet.has(i) ? ' on' : ''}"></div>`;
        }
        return `
            <div class="itemIcon">
                <div class="shopFormation">
                    <div class="formationBase">
                        <div class="formationInner">${colsHtml}</div>
                    </div>
                </div>
            </div>`;
    }
    const webSrc = item.itemWebIcon
        ? magicaUrl(`resource/image_web/${item.itemWebIcon}`)
        : magicaUrl('resource/image_web/item/main/item_bg.png');
    return `<div class="itemIcon"><img src="${webSrc}" alt="" class="itemImage" loading="lazy"></div>`;
}

function createItemRowElement(item) {
    const row = document.createElement('div');
    row.className = 'shopItemWrap commonFrame4';
    row.dataset.itemId = String(item.id);
    row.dataset.shopId = String(item.shopId);

    const paid = isItemPaid(item);
    const costSrc = magicaUrl(`resource/image_web/${item.costIcon}`);
    const purchasedIconSrc = magicaUrl('resource/image_web/common/icon/icon_purchased.png');
    const hideOwned = shouldHideOwnedCounter(item);
    const remaining = getRemainingStock(item);
    const alreadyOwned = isItemAlreadyOwned(item);
    const soldOut = (item.limitedNumber != null && remaining <= 0) || alreadyOwned;

    if (soldOut) row.classList.add('off');
    if (alreadyOwned) row.classList.add('thisHad');

    const stockText = item.limitedNumber != null
        ? `${remaining}/${item.limitedNumber}`
        : '-';

    const detailHtml = item.detailImage
        ? `<div class="itemDetailPopup se_decide" data-detail-img="${escapeHtml(item.detailImage)}"></div><div class="itemBg"></div>`
        : '';

    row.innerHTML = `
        <div class="recommend${item.recommend ? ' on' : ''}"></div>
        ${detailHtml}
        ${buildRowIconInner(item)}
        <div class="itemName">${escapeHtml(item.name)}</div>
        <div class="description">${escapeHtml(item.description)}</div>
        <div class="itemCost">
            ${paid ? `<img src="${purchasedIconSrc}" class="purchasedIcon" alt="">` : ''}
            <img src="${costSrc}" class="costIcon" alt="">
            <span class="pointFrame">${item.needNumber}</span>
        </div>
        ${hideOwned ? '' : `
        <dl class="common_dl had_dl">
            <dt>You Have</dt>
            <dd class="itemHasNumber">${getOwnedCount(item)}</dd>
        </dl>`}
        <dl class="common_dl limit_dl">
            <dt>Expires</dt>
            <dd class="itemLimit">${escapeHtml(formatExpiry(item.endAt))}</dd>
        </dl>
        <dl class="common_dl amount_dl">
            <dt>Stock</dt>
            <dd class="itemAmountNumber">${escapeHtml(stockText)}</dd>
        </dl>
    `;
    return row;
}

function refreshVisibleRowState(item) {
    const row = document.querySelector(`#ShopTop .shopItemWrap[data-item-id="${item.id}"]`);
    if (!row) return;
    const hasEl = row.querySelector('.itemHasNumber');
    if (hasEl) hasEl.textContent = String(getOwnedCount(item));

    const remaining = getRemainingStock(item);
    const amountEl = row.querySelector('.itemAmountNumber');
    if (amountEl) {
        amountEl.textContent = item.limitedNumber != null
            ? `${remaining}/${item.limitedNumber}`
            : '-';
    }

    const alreadyOwned = isItemAlreadyOwned(item);
    const soldOut = (item.limitedNumber != null && remaining <= 0) || alreadyOwned;
    row.classList.toggle('off', soldOut);
    row.classList.toggle('thisHad', alreadyOwned);
}

function observeNativeIcons(container) {
    if (!container || !iconObserver) return;
    container.querySelectorAll('img.lazyNativeIcon[data-native-rel]').forEach((img) => {
        if (!img.dataset.observed) {
            img.dataset.observed = '1';
            iconObserver.observe(img);
        }
    });
}

function setupIconObserver(scrollRoot) {
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    iconObserver = new IntersectionObserver(
        (entries) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const img = entry.target;
                iconObserver?.unobserve(img);
                const rel = img.dataset.nativeRel;
                if (!rel) continue;
                resolveImageNativeBase()
                    .then((base) => {
                        if (!shopActive || !img.isConnected) return;
                        img.src = `${base}/${rel}`;
                        img.removeAttribute('data-native-rel');
                    })
                    .catch(() => {});
            }
        },
        { root: scrollRoot, rootMargin: '220px 0px' }
    );
}

function updateHeaderForShop(shop) {
    if (!shop) return;
    const titleEl = document.querySelector('#ShopTop #listTitle');
    if (titleEl) {
        titleEl.textContent = String(shop.name || '').replace(/＠/g, ' ');
    }
    const hasItems = document.querySelector('#ShopTop #hasItems');
    if (!hasItems) return;

    const paid = isShopPaid(shop);
    const costIconEl = hasItems.querySelector('.costIcon');
    if (costIconEl) {
        costIconEl.src = magicaUrl(`resource/image_web/${shop.costIcon}`);
    }
    const purchasedIconEl = hasItems.querySelector('.purchasedIcon');
    if (purchasedIconEl) {
        purchasedIconEl.classList.toggle('on', paid);
    }
    const pointEl = hasItems.querySelector('.pointFrame');
    if (pointEl) {
        pointEl.textContent = String(getBalance(shop.itemId, paid));
    }
}

function ensureShopListRendered(shop) {
    const listsEl = document.querySelector('#ShopTop #lists');
    if (!listsEl || !shop) return null;

    let wrap = listsEl.querySelector(`.listWrap[data-shop-id="${shop.shopId}"]`);
    if (!wrap) {
        wrap = document.createElement('div');
        wrap.className = `listWrap noDisp type${shop.shopId}`;
        wrap.dataset.shopId = String(shop.shopId);
        listsEl.appendChild(wrap);
    }

    if (!renderedShopIds.has(shop.shopId)) {
        renderedShopIds.add(shop.shopId);
        if (!Array.isArray(shop.items) || shop.items.length === 0) {
            const p = document.createElement('p');
            p.className = 'noItem';
            p.textContent = 'There are currently no items available for purchase.';
            wrap.appendChild(p);
        } else {
            const frag = document.createDocumentFragment();
            for (const item of shop.items) {
                frag.appendChild(createItemRowElement(item));
            }
            wrap.appendChild(frag);
        }
        observeNativeIcons(wrap);
    } else {
        for (const item of shop.items || []) {
            refreshVisibleRowState(item);
        }
    }
    return wrap;
}

function selectShopTab(shopId) {
    const catalog = catalogCache;
    if (!catalog?.shops?.length) return;
    const shop = catalog.shops.find((s) => Number(s.shopId) === Number(shopId)) || catalog.shops[0];
    if (!shop) return;

    activeShopId = shop.shopId;

    const root = document.getElementById('ShopTop');
    if (!root) return;

    root.querySelectorAll('#btnWrap .shopBtn').forEach((btn) => {
        btn.classList.toggle('current', Number(btn.dataset.shopId) === Number(shop.shopId));
    });

    const listsEl = root.querySelector('#lists');
    if (listsEl) {
        listsEl.querySelectorAll('.listWrap').forEach((el) => el.classList.add('noDisp'));
        const activeWrap = ensureShopListRendered(shop);
        if (activeWrap) activeWrap.classList.remove('noDisp');
        listsEl.scrollTop = 0;
    }

    updateHeaderForShop(shop);
}

// ===== Shop Popups (inside #popupArea, viewport-clipped & scaled) =====
function ensurePopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        document.body.appendChild(area);
    }
    if (!area.querySelector('#popupCurtain')) {
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.prepend(curtain);
    }
    const camera = window.cameraContainer;
    const vp = window.VIEWPORT;
    if (camera && vp) {
        const scale = camera.scale?.x ?? 1;
        area.style.left = `${camera.x}px`;
        area.style.top = `${camera.y}px`;
        area.style.width = `${vp.viewW * scale}px`;
        area.style.height = `${vp.viewH * scale}px`;
    }
    return area;
}

function applyPopupScale(innerEl) {
    if (!innerEl) return;
    const s = window.cameraContainer?.scale?.x ?? 1;
    if (s !== 1) {
        innerEl.style.transformOrigin = 'center center';
        innerEl.style.transform = `scale(${s})`;
    } else {
        innerEl.style.transformOrigin = '';
        innerEl.style.transform = '';
    }
}

function closeShopPopup({ immediate = false } = {}) {
    if (popupController) {
        popupController.abort();
        popupController = null;
    }
    const el = activeShopPopupEl;
    activeShopPopupEl = null;

    const area = document.getElementById('popupArea');
    const curtain = area?.querySelector('#popupCurtain');
    if (curtain) curtain.classList.remove('show');

    if (el) {
        if (immediate) {
            el.remove();
        } else {
            el.classList.remove('open');
            el.classList.add('close');
            setTimeout(() => el.remove(), POPUP_CLOSE_MS);
        }
    }
}

function mountShopPopup(extraClass, innerHtml, onMount) {
    closeShopPopup({ immediate: true });
    const area = ensurePopupArea();
    const curtain = area.querySelector('#popupCurtain');

    const el = document.createElement('div');
    el.className = `popupContent open ${extraClass}`;
    el.innerHTML = innerHtml;
    area.appendChild(el);
    activeShopPopupEl = el;

    const inner = el.querySelector('.popupInner');
    applyPopupScale(inner);
    if (curtain) curtain.classList.add('show');

    popupController = new AbortController();
    const { signal } = popupController;

    window.addEventListener('mrv2:viewportChange', () => {
        ensurePopupArea();
        applyPopupScale(el.querySelector('.popupInner'));
    }, { signal });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeShopPopup();
        }
    }, { signal });

    const onBackdropOrClose = (e) => {
        if (e.target === curtain || e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            e.stopPropagation();
            closeShopPopup();
        }
    };
    area.addEventListener('click', onBackdropOrClose, { signal });

    if (typeof onMount === 'function') {
        onMount(el, signal);
    }
}

function openSetDetailPopup(item) {
    if (!item?.detailImage) return;
    const detailUrl = magicaUrl(`resource/image_web/${item.detailImage}`);
    mountShopPopup(
        'popupDetail',
        `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Set Contents</p>
            <div class="popupTextArea">
                <img class="detailImg" src="${detailUrl}" alt="${escapeHtml(item.name)}">
            </div>
            <div class="detailBtnWrap">
                <span class="btn b_pink popupCloseBtn se_cancel TE"><span class="b_screen"></span>Close</span>
            </div>
        </div>
        `
    );
}

function openCompletePopup(item, boughtQty, updatedOwned) {
    const hideOwned = shouldHideOwnedCounter(item);
    const isCardNotice = item.shopItemType === 'CARD'
        || (item.shopItemType === 'SET' && String(item.rewardCode || '').startsWith('CARD_'));
    const displayName = boughtQty > 1 ? `${item.name} ×${boughtQty}` : item.name;
    const noticeText = isCardNotice
        ? '※Please withdraw from your Present Box.'
        : '※Purchased Item(s) can be found in your Inventory.';

    mountShopPopup(
        'completePop',
        `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Purchased</p>
            <div class="popupTextArea">
                <div>Purchased ${escapeHtml(displayName)}.</div>
                <div class="completeIconWrap">${buildItemIconHtml(item, { lazy: false })}</div>
                ${!hideOwned ? `<span class="pointFrame completeQuantity"><span class="qtyLabel">Stock</span>${updatedOwned}</span>` : ''}
                <div><span class="completePurchase">${noticeText}</span></div>
            </div>
            <div class="completeBtnWrap">
                <span class="btn b_white popupCloseBtn se_decide TE"><span class="b_screen"></span>OK</span>
            </div>
        </div>
        `
    );
}

function openPurchasePopup(item, shop) {
    const paid = isItemPaid(item);
    const stash = getBalance(item.needItemId, paid);
    const unitCost = Math.max(1, Number(item.needNumber) || 1);
    const affordableMax = Math.floor(stash / unitCost);
    const stockRemain = getRemainingStock(item);
    const maxBuy = Math.min(99, affordableMax, stockRemain);

    const costSrc = magicaUrl(`resource/image_web/${item.costIcon}`);
    const purchasedIconSrc = magicaUrl('resource/image_web/common/icon/icon_purchased.png');
    const hideOwned = shouldHideOwnedCounter(item);
    const stockText = item.limitedNumber != null
        ? `${stockRemain}/${item.limitedNumber}`
        : '-';

    let selectedQty = 1;

    mountShopPopup(
        'popupShop',
        `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">${escapeHtml(item.name)}</p>
            <div class="popupTextArea">
                <div id="shopPopMain">
                    <div class="itemPopMiniWrap commonFrame4">
                        <div class="popNameMiniWrap">${escapeHtml(item.name)}</div>
                        ${buildItemIconHtml(item, { lazy: false })}
                        <div class="useCost">
                            ${paid ? `<img src="${purchasedIconSrc}" class="purchasedIcon" alt="">` : ''}
                            <img src="${costSrc}" class="costIcon" alt="">
                            <span class="pointFrame">${unitCost}</span>
                        </div>
                        <div class="popDescription">${escapeHtml(item.description)}</div>
                        ${hideOwned ? '' : `<div class="hasCount"><span class="hasLeft">You Have</span><span class="hasAmount">${getOwnedCount(item)}</span></div>`}
                    </div>

                    <div class="tradeInfo">
                        <dl class="common_dl limit_dl">
                            <dt>Expires</dt>
                            <dd class="itemLimit">${escapeHtml(formatExpiry(item.endAt))}</dd>
                        </dl>
                        <dl class="common_dl amount_dl">
                            <dt>Stock</dt>
                            <dd class="itemAmountNumber">${escapeHtml(stockText)}</dd>
                        </dl>
                    </div>

                    <div class="amountSelectWrap">
                        <span class="titles c_gold">Exchange:</span>
                        <div id="amountMinus" class="TE se_decide off"></div>
                        <div id="amountPlus" class="TE se_decide${maxBuy < 2 ? ' off' : ''}"></div>
                        <div class="amountNums">
                            <span id="amountSelects">1</span>/<span id="amountMax">${maxBuy}</span>
                        </div>
                        <div class="btn sb_gold_02 se_decide TE maxBtn${maxBuy < 2 ? ' off' : ''}">MAX</div>
                    </div>

                    <div class="costWrap">
                        <div class="useCost">
                            ${paid ? `<img src="${purchasedIconSrc}" class="purchasedIcon" alt="">` : ''}
                            <img src="${costSrc}" class="costIcon" alt="">
                            <span class="pointFrame" id="totalCost">${unitCost}</span>
                        </div>
                        <div class="costHasNum${stash < unitCost ? ' lessNum' : ''}">
                            ${paid ? `<img src="${purchasedIconSrc}" class="purchasedIcon" alt="">` : ''}
                            <img src="${costSrc}" class="costIcon" alt="">
                            <span class="pointFrame">${stash}</span>
                        </div>
                    </div>

                    <div class="shopBtnWrap">
                        <span class="btn b_white popupCloseBtn se_cancel TE">Cancel</span>
                        <span class="btn shopPopBtn se_decide TE b_pink${maxBuy < 1 ? ' off' : ''}" id="purchaseDecide">Buy</span>
                    </div>
                </div>
            </div>
        </div>
        `,
        (el, signal) => {
            const minusBtn = el.querySelector('#amountMinus');
            const plusBtn = el.querySelector('#amountPlus');
            const maxBtn = el.querySelector('.maxBtn');
            const qtyEl = el.querySelector('#amountSelects');
            const totalCostEl = el.querySelector('#totalCost');
            const buyBtn = el.querySelector('#purchaseDecide');

            const syncQtyUi = () => {
                if (qtyEl) qtyEl.textContent = String(selectedQty);
                if (totalCostEl) totalCostEl.textContent = String(selectedQty * unitCost);
                minusBtn?.classList.toggle('off', selectedQty <= 1);
                plusBtn?.classList.toggle('off', selectedQty >= maxBuy);
                maxBtn?.classList.toggle('off', maxBuy < 2);
                buyBtn?.classList.toggle('off', maxBuy < 1);
            };

            minusBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (selectedQty <= 1) return;
                selectedQty--;
                syncQtyUi();
            }, { signal });

            plusBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (selectedQty >= maxBuy) return;
                selectedQty++;
                syncQtyUi();
            }, { signal });

            maxBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (maxBuy < 2 || selectedQty >= maxBuy) return;
                selectedQty = maxBuy;
                syncQtyUi();
            }, { signal });

            buyBtn?.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (maxBuy < 1 || selectedQty < 1 || selectedQty > maxBuy) return;
                const total = selectedQty * unitCost;
                const currentStash = getBalance(item.needItemId, paid);
                if (currentStash < total) return;

                setBalance(item.needItemId, paid, currentStash - total);
                addPurchasedCount(item.id, selectedQty);
                const updatedOwned = addOwnedCount(item, selectedQty);

                refreshVisibleRowState(item);
                updateHeaderForShop(shop);
                openCompletePopup(item, selectedQty, updatedOwned);
            }, { signal });
        }
    );
}

// ===== Drag-scroll helpers (vertical for #lists, horizontal for #btnWrap) =====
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
        }
        if (moved) {
            markDragScroll(150);
            scrollEl.scrollTop = startTop - dy;
        }
    }, { signal });

    const endDrag = () => {
        if (dragging && moved) markDragScroll(150);
        dragging = false;
        moved = false;
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

function setupHorizontalDragScroll(scrollEl, signal) {
    if (!scrollEl) return;
    let dragging = false;
    let startX = 0;
    let startLeft = 0;
    let moved = false;

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        startX = e.clientX;
        startLeft = scrollEl.scrollLeft;
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dx = (e.clientX - startX) / scale;
        if (!moved && Math.abs(dx) > 6) {
            moved = true;
        }
        if (moved) {
            markDragScroll(150);
            scrollEl.scrollLeft = startLeft - dx;
        }
    }, { signal });

    scrollEl.addEventListener('wheel', (e) => {
        if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
            e.preventDefault();
            scrollEl.scrollLeft += e.deltaY;
        }
    }, { passive: false, signal });

    const endDrag = () => {
        if (dragging && moved) markDragScroll(150);
        dragging = false;
        moved = false;
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

function renderShopTabs(catalog) {
    const tabList = document.querySelector('#ShopTop #btnWrap ul.btnScrollInner');
    if (!tabList) return;
    tabList.innerHTML = '';

    const frag = document.createDocumentFragment();
    const purchasedIconSrc = magicaUrl('resource/image_web/common/icon/icon_purchased.png');

    for (const shop of catalog.shops || []) {
        const li = document.createElement('li');
        const isSpecial = shop.shopType === 'SPECIAL'
            || shop.shopType === 'CAMPAIGN'
            || shop.shopType === 'MONEY'
            || shop.shopType === 'SPECIAL_COMPLETE_INVISIBLE';
        const hasRecommend = (shop.items || []).some((it) => it.recommend);
        const paid = isShopPaid(shop);

        li.className = `shopBtn TE se_tabs tabs${shop.shopId}${isSpecial ? ' specialBtn' : ''}${hasRecommend ? ' recommend' : ''}`;
        li.dataset.shopId = String(shop.shopId);

        const labelHtml = escapeHtml(shop.name).replace(/＠/g, '<br>');
        const iconSrc = magicaUrl(`resource/image_web/${shop.costIcon}`);

        li.innerHTML = `
            <span>${labelHtml}<div class="recommendMark"></div></span>
            <img src="${iconSrc}" class="tabItemIcon" alt="">
            ${paid ? `<img src="${purchasedIconSrc}" class="tabPurchasedIcon" alt="">` : ''}
        `;
        frag.appendChild(li);
    }

    tabList.appendChild(frag);
}

function setupShopEvents(catalog) {
    resetShopTop();
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('ShopTop');
    if (!root) return;

    const listsEl = root.querySelector('#lists');
    const btnWrap = root.querySelector('#btnWrap');
    setupIconObserver(listsEl);
    setupVerticalDragScroll(listsEl, signal);
    setupHorizontalDragScroll(btnWrap, signal);

    // Touch feedback on tabs & item cards
    root.addEventListener('pointerdown', (e) => {
        const target = e.target.closest('#ShopTop .shopBtn, #ShopTop .shopItemWrap');
        if (target && !target.classList.contains('off')) {
            target.classList.add('touch');
        }
    }, { signal });

    const clearTouch = () => {
        root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    // Tab switching
    btnWrap?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const btn = e.target.closest('.shopBtn');
        if (!btn) return;
        e.preventDefault();
        const nextId = Number(btn.dataset.shopId);
        if (Number(activeShopId) === nextId) return;
        selectShopTab(nextId);
    }, { signal });

    // Item row click & detail banner icon click
    listsEl?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;

        const detailBtn = e.target.closest('.itemDetailPopup');
        if (detailBtn) {
            e.preventDefault();
            e.stopPropagation();
            const row = detailBtn.closest('.shopItemWrap');
            const shop = catalog.shops.find((s) => Number(s.shopId) === Number(row?.dataset.shopId));
            const item = shop?.items.find((it) => Number(it.id) === Number(row?.dataset.itemId));
            if (item) openSetDetailPopup(item);
            return;
        }

        const row = e.target.closest('.shopItemWrap');
        if (!row || row.classList.contains('off')) return;
        e.preventDefault();

        const shop = catalog.shops.find((s) => Number(s.shopId) === Number(row.dataset.shopId));
        const item = shop?.items.find((it) => Number(it.id) === Number(row.dataset.itemId));
        if (!shop || !item) return;

        startSe(1002);
        openPurchasePopup(item, shop);
    }, { signal });
}

export function resetShopTop() {
    closeShopPopup({ immediate: true });
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
}

export async function enterShopTop({ onReadyChrome, onBeforeReveal, initialShopId = null } = {}) {
    shopActive = true;
    const token = ++shopRequestToken;
    renderedShopIds.clear();

    // 1. UI is hidden + Connecting... is visible. Preload catalog, BG, and BGM.
    const step1Start = performance.now();
    const [catalog] = await Promise.all([
        loadShopCatalog().catch((e) => {
            console.warn('[shop-top] shopCatalog load failed:', e);
            return { shops: [] };
        }),
        resolveImageNativeBase().catch(() => ''),
        preloadBg(SHOP_BG).catch((e) => console.warn('[shop-top] BG preload error:', e)),
        startBgm(SHOP_BGM, { autoplay: true }).catch((e) => console.warn('[shop-top] BGM error:', e))
    ]);
    if (token !== shopRequestToken || !shopActive) return;

    const elapsed = performance.now() - step1Start;
    if (elapsed < 200) {
        await new Promise((r) => setTimeout(r, 200 - elapsed));
    }
    if (token !== shopRequestToken || !shopActive) return;

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    // 2. Previous Live2D disappears -> background crossfades (while Connecting... remains visible).
    clearStageModels();
    await changeBg(SHOP_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch((e) =>
        console.warn('[shop-top] BG load error:', e)
    );
    if (token !== shopRequestToken || !shopActive) return;

    setStageContext({ mode: 'shop', menuClosed: false, portrait: false, detailFullscreen: false });
    setStageXOffset(SHOP_TOP_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    // Prepare hidden Shop DOM and load Mitama's Live2D + scenario while Connecting... is still up.
    const listsEl = document.querySelector('#ShopTop #lists');
    if (listsEl) listsEl.innerHTML = '';

    renderShopTabs(catalog);
    setupShopEvents(catalog);

    const startShopId = initialShopId != null
        ? Number(initialShopId)
        : (activeShopId ?? catalog.shops?.[0]?.shopId ?? null);
    if (startShopId != null) {
        selectShopTab(startShopId);
    }

    const keeper = resolveActiveShopkeeper();
    state.currentCharacterId = keeper.charaId;
    state.currentLive2dId = keeper.live2dId;

    let keeperLoaded = false;
    try {
        const [loadedOk] = await Promise.all([
            loadOutfitModels(keeper.charaId, keeper.live2dId, undefined, null, null, null, {
                startHidden: true,
                showConnecting: false
            }),
            loadScenarioForOutfit(keeper.charaId, keeper.live2dId)
        ]);
        if (token !== shopRequestToken || !shopActive) {
            if (!shopActive) destroyStageModels();
            return;
        }
        keeperLoaded = Boolean(loadedOk);
    } catch (e) {
        console.warn('[shop-top] Shopkeeper Live2D load failed:', e);
    }
    if (token !== shopRequestToken || !shopActive) return;

    // 3. Connecting... disappears and top chrome appears.
    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') {
        onReadyChrome();
    }

    // 4. Shopkeeper model fades in + plays entry greeting once.
    if (keeperLoaded) {
        cancelModelFades();
        getActiveModelEntries().forEach((m) => {
            if (!m || m.destroyed) return;
            setModelFadeAlpha(m, 0);
            m.visible = true;
            fadeModelTo(m, 250, 1);
        });
        playShopVoice(keeper, pickShopEntryVoiceCode());
        await new Promise((r) => setTimeout(r, 250));
        if (token !== shopRequestToken || !shopActive) return;
    }

    // 5. Right-side Shop UI fades in.
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
}

export function leaveShopTop({ keepStage = false } = {}) {
    shopActive = false;
    shopRequestToken++;
    resetShopTop();
    stopVoice();
    if (!keepStage) {
        destroyStageModels();
    }
}
