// magica/js/gacha/gacha-store.js — Fate Weave catalog, local simulator state, and draw engine

import { repoUrl } from '../paths.js';

const CATALOG_URL = repoUrl('assets/gachaCatalog.json');
const STORAGE_KEY = 'mrGachaState';
const MAX_HISTORY = 50;

const ATTR_TO_INT = Object.freeze({
    FIRE: 1,
    WATER: 2,
    TIMBER: 3,
    LIGHT: 4,
    DARK: 5,
    VOID: 6,
});

const RANK_TO_NUM = Object.freeze({
    RANK_1: 1,
    RANK_2: 2,
    RANK_3: 3,
    RANK_4: 4,
    RANK_5: 5,
    RANK_6: 6,
});

let catalogPromise = null;
let catalogCache = null;
let lastDrawSession = null;

function todayStamp() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function defaultState() {
    return {
        money: 5000,
        purchasedMoney: 500,
        yell: 50000,
        gachaTicket: 20,
        gacha10Ticket: 5,
        pityByGroup: {},
        dailyUsed: {},
        selectedPickupBySchedule: { 2052: 20014 },
        ownedCharaIds: [1001],
        ownedPieceIds: [],
        history: [],
    };
}

export function loadGachaState() {
    const base = defaultState();
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return base;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return base;
        return {
            ...base,
            ...parsed,
            pityByGroup: { ...base.pityByGroup, ...(parsed.pityByGroup || {}) },
            dailyUsed: { ...(parsed.dailyUsed || {}) },
            selectedPickupBySchedule: { ...base.selectedPickupBySchedule, ...(parsed.selectedPickupBySchedule || {}) },
            ownedCharaIds: Array.isArray(parsed.ownedCharaIds) ? parsed.ownedCharaIds : base.ownedCharaIds,
            ownedPieceIds: Array.isArray(parsed.ownedPieceIds) ? parsed.ownedPieceIds : base.ownedPieceIds,
            history: Array.isArray(parsed.history) ? parsed.history : base.history,
        };
    } catch {
        return base;
    }
}

export function saveGachaState(st) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(st));
    } catch {}
    try {
        window.dispatchEvent(new CustomEvent('mrv2:gachaStateChange', { detail: st }));
    } catch {}
}

export function resetGachaState() {
    const fresh = defaultState();
    saveGachaState(fresh);
    return fresh;
}

export function refillSimulatorCurrency() {
    const st = loadGachaState();
    st.money = Math.max(st.money, 0) + 2500;
    st.purchasedMoney = Math.max(st.purchasedMoney, 0) + 500;
    st.yell = Math.max(st.yell, 0) + 20000;
    st.gachaTicket = Math.max(st.gachaTicket, 0) + 10;
    st.gacha10Ticket = Math.max(st.gacha10Ticket, 0) + 3;
    saveGachaState(st);
    return st;
}

export function getSelectedPickupCardId(scheduleId) {
    const st = loadGachaState();
    return Number(st.selectedPickupBySchedule[scheduleId] || 20014);
}

export function setSelectedPickupCardId(scheduleId, cardId) {
    const st = loadGachaState();
    st.selectedPickupBySchedule[scheduleId] = Number(cardId);
    saveGachaState(st);
    return st;
}

export function isDailyUsed(st, scheduleId, beanKind) {
    const key = `${scheduleId}_${beanKind}_${todayStamp()}`;
    return Boolean(st.dailyUsed[key]);
}

function markDailyUsed(st, scheduleId, beanKind) {
    const key = `${scheduleId}_${beanKind}_${todayStamp()}`;
    st.dailyUsed[key] = true;
}

export async function loadGachaCatalog() {
    if (catalogCache) return catalogCache;
    if (!catalogPromise) {
        catalogPromise = fetch(CATALOG_URL)
            .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status} loading gachaCatalog.json`);
                return r.json();
            })
            .then((data) => {
                catalogCache = data;
                return data;
            })
            .catch((err) => {
                catalogPromise = null;
                throw err;
            });
    }
    return catalogPromise;
}

export function getLastDrawSession() {
    return lastDrawSession;
}

export function setLastDrawSession(session) {
    lastDrawSession = session;
}

export function resolveKindPayment(st, schedule, kind) {
    if (kind.freeDaily && !isDailyUsed(st, schedule.id, kind.beanKind)) {
        return {
            canAfford: true,
            isFree: true,
            usedTicket: false,
            costKind: 'FREE',
            costQty: 0,
            costLabel: 'Free (1/Day)',
            haveQty: 1,
        };
    }
    if (kind.isDaily && isDailyUsed(st, schedule.id, kind.beanKind)) {
        return {
            canAfford: false,
            dailyExhausted: true,
            isFree: false,
            usedTicket: false,
            costKind: kind.needPointKind,
            costQty: kind.needQuantity,
            costLabel: 'Paid Magia Stones',
            haveQty: st.purchasedMoney,
        };
    }
    if (kind.substituteItemId === 'GACHA_TICKET' && st.gachaTicket >= 1) {
        return {
            canAfford: true,
            isFree: false,
            usedTicket: true,
            costKind: 'GACHA_TICKET',
            costQty: 1,
            costLabel: 'Fate Weave Ticket',
            haveQty: st.gachaTicket,
        };
    }
    if (kind.substituteItemId === 'GACHA10_TICKET' && st.gacha10Ticket >= 1) {
        return {
            canAfford: true,
            isFree: false,
            usedTicket: true,
            costKind: 'GACHA10_TICKET',
            costQty: 1,
            costLabel: '10x Fate Weave Ticket',
            haveQty: st.gacha10Ticket,
        };
    }
    if (kind.needPointKind === 'PURCHASED_MONEY') {
        return {
            canAfford: st.purchasedMoney >= kind.needQuantity,
            isFree: false,
            usedTicket: false,
            costKind: 'PURCHASED_MONEY',
            costQty: kind.needQuantity,
            costLabel: 'Paid Magia Stones',
            haveQty: st.purchasedMoney,
        };
    }
    if (kind.needPointKind === 'YELL') {
        return {
            canAfford: st.yell >= kind.needQuantity,
            isFree: false,
            usedTicket: false,
            costKind: 'YELL',
            costQty: kind.needQuantity,
            costLabel: 'Support Points',
            haveQty: st.yell,
        };
    }
    // MONEY (uses free stones first, then paid stones if needed)
    const totalStones = st.money + st.purchasedMoney;
    return {
        canAfford: totalStones >= kind.needQuantity,
        isFree: false,
        usedTicket: false,
        costKind: 'MONEY',
        costQty: kind.needQuantity,
        costLabel: 'Magia Stones',
        haveQty: totalStones,
    };
}

function rollTable(table) {
    const entries = Object.entries(table);
    let total = 0;
    for (const [, w] of entries) total += w;
    let r = Math.random() * total;
    for (const [k, w] of entries) {
        r -= w;
        if (r <= 0) return k;
    }
    return entries[entries.length - 1][0];
}

function pickRandom(arr) {
    if (!arr || !arr.length) return null;
    return arr[Math.floor(Math.random() * arr.length)];
}

function findCardById(catalog, cardId) {
    const id = Number(cardId);
    for (const rank of ['RANK_4', 'RANK_3', 'RANK_2']) {
        const hit = (catalog.pools.rareCards[rank] || []).find((c) => c.cardId === id);
        if (hit) return hit;
    }
    return (catalog.pools.limitedCards || []).find((c) => c.cardId === id) || null;
}

export function getAllSelectableCards(catalog) {
    return [
        ...(catalog.pools.rareCards.RANK_4 || []),
        ...(catalog.pools.limitedCards || []),
    ].sort((a, b) => a.charaId - b.charaId);
}

export const RARE_RATES_STANDARD = Object.freeze({
    normal: Object.freeze({ CARD_4: 1, CARD_3: 4, CARD_2: 25.5, PIECE_4: 4, PIECE_3: 12, PIECE_2: 53.5 }),
    guaranteeChara: Object.freeze({ CARD_4: 1, CARD_3: 14, CARD_2: 85 }),
    guaranteeStar3: Object.freeze({ CARD_4: 2, CARD_3: 20, PIECE_4: 18, PIECE_3: 60 }),
    guaranteeStar4: Object.freeze({ CARD_4: 100 }),
    pickupShareOfStar4: 0.6,
});

export const RARE_RATES_DOUBLE_STAR4 = Object.freeze({
    normal: Object.freeze({ CARD_4: 2, CARD_3: 4, CARD_2: 24.5, PIECE_4: 4, PIECE_3: 12, PIECE_2: 53.5 }),
    guaranteeChara: Object.freeze({ CARD_4: 2, CARD_3: 14, CARD_2: 84 }),
    guaranteeStar3: Object.freeze({ CARD_4: 4, CARD_3: 18, PIECE_4: 18, PIECE_3: 60 }),
    guaranteeStar4: Object.freeze({ CARD_4: 100 }),
    pickupShareOfStar4: 0.6,
});

export function getScheduleRateTables(schedule) {
    if (schedule?.gachaType === 'SELECTABLE_PICKUP') return RARE_RATES_DOUBLE_STAR4;
    return RARE_RATES_STANDARD;
}

/**
 * Simulates a Fate Weave draw and returns a native-compatible gachaAnimation payload
 * plus updated localStorage state.
 */
export function performGachaDraw(catalog, schedule, kind) {
    const st = loadGachaState();
    const pay = resolveKindPayment(st, schedule, kind);
    if (!pay.canAfford) {
        return { ok: false, reason: pay.dailyExhausted ? 'DAILY_EXHAUSTED' : 'INSUFFICIENT', payment: pay };
    }

    // Deduct cost
    if (pay.isFree) {
        markDailyUsed(st, schedule.id, kind.beanKind);
    } else if (pay.costKind === 'GACHA_TICKET') {
        st.gachaTicket -= 1;
    } else if (pay.costKind === 'GACHA10_TICKET') {
        st.gacha10Ticket -= 1;
    } else if (pay.costKind === 'PURCHASED_MONEY') {
        st.purchasedMoney -= pay.costQty;
        if (kind.isDaily) markDailyUsed(st, schedule.id, kind.beanKind);
    } else if (pay.costKind === 'YELL') {
        st.yell -= pay.costQty;
    } else if (pay.costKind === 'MONEY') {
        if (st.money >= pay.costQty) {
            st.money -= pay.costQty;
        } else {
            const rem = pay.costQty - st.money;
            st.money = 0;
            st.purchasedMoney = Math.max(0, st.purchasedMoney - rem);
        }
    }

    const drawCount = Number(kind.drawCount || 1);
    const isNormal = schedule.gachaType === 'NORMAL';
    const isSelectable = schedule.gachaType === 'SELECTABLE_PICKUP';
    const pickupCard = isSelectable
        ? findCardById(catalog, st.selectedPickupBySchedule[schedule.id] || schedule.defaultPickupCardId)
        : null;
    const ownedCharaSet = new Set(st.ownedCharaIds);
    const ownedPieceSet = new Set(st.ownedPieceIds);

    const groupId = schedule.gachaGroupId;
    let pityCount = groupId != null ? Number(st.pityByGroup[groupId] || 0) : 0;

    // Build slot table sequence
    const rareRates = getScheduleRateTables(schedule);
    const slotTables = [];
    if (isNormal) {
        for (let i = 0; i < drawCount; i++) slotTables.push(catalog.rates.normalBanner);
    } else if (drawCount === 10) {
        for (let i = 0; i < 8; i++) slotTables.push(rareRates.normal);
        slotTables.push(rareRates.guaranteeStar3);
        slotTables.push(rareRates.guaranteeChara);
        // Shuffle slot order (authentic server behavior)
        for (let i = slotTables.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [slotTables[i], slotTables[j]] = [slotTables[j], slotTables[i]];
        }
    } else {
        slotTables.push(rareRates.normal);
    }

    const results = [];
    let bestStar4Card = null;
    let bestStar3Card = null;
    let bestStar4Piece = null;

    for (let i = 0; i < slotTables.length; i++) {
        let outcome;
        if (groupId != null) {
            pityCount += 1;
            if (pityCount >= 100) {
                outcome = 'CARD_4';
            } else {
                outcome = rollTable(slotTables[i]);
            }
        } else {
            outcome = rollTable(slotTables[i]);
        }

        if (outcome.startsWith('CARD_')) {
            const rank = `RANK_${outcome.split('_')[1]}`;
            let card = null;
            if (rank === 'RANK_4') {
                pityCount = 0;
                if (pickupCard && Math.random() < (catalog.rates.pickupShareOfStar4 || 0.6)) {
                    card = pickupCard;
                } else {
                    card = pickRandom(catalog.pools.rareCards.RANK_4);
                }
            } else {
                card = pickRandom(catalog.pools.rareCards[rank]);
            }
            if (!card) card = pickRandom(catalog.pools.rareCards.RANK_2);

            const isNew = !ownedCharaSet.has(card.charaId);
            if (isNew) ownedCharaSet.add(card.charaId);
            const rankNum = RANK_TO_NUM[card.rank] || 2;
            const direction = rankNum >= 4 ? 4 : 3; // 4=CardRare(ef00), 3=CardNormal(ef01)
            const entry = {
                type: 'CARD',
                rarity: card.rank,
                rankNum,
                cardId: card.cardId,
                charaId: card.charaId,
                attributeId: card.attributeId,
                attributeNum: ATTR_TO_INT[card.attributeId] || 6,
                displayName: card.name,
                title: card.title || '',
                isNew,
                direction,
                extraItemId: isNew ? null : 'LIMIT_BREAK_CHARA',
                extraItemNum: isNew ? 0 : 1,
                isLimited: Boolean(card.isLimited),
            };
            results.push(entry);
            if (rankNum >= 4 && !bestStar4Card) bestStar4Card = entry;
            else if (rankNum === 3 && !bestStar3Card) bestStar3Card = entry;
        } else if (outcome.startsWith('PIECE_')) {
            const rank = `RANK_${outcome.split('_')[1]}`;
            const pool = isNormal
                ? (catalog.pools.normalMemoria[rank] && catalog.pools.normalMemoria[rank].length
                    ? catalog.pools.normalMemoria[rank]
                    : catalog.pools.rareMemoria[rank] || catalog.pools.rareMemoria.RANK_2)
                : (catalog.pools.rareMemoria[rank] || catalog.pools.rareMemoria.RANK_2);
            const mem = pickRandom(pool);
            const isNew = !ownedPieceSet.has(mem.pieceId);
            if (isNew) ownedPieceSet.add(mem.pieceId);
            const rankNum = RANK_TO_NUM[mem.rank] || 2;
            const direction = rankNum >= 3 ? 2 : 1; // 2=MemoriaRare(ef02), 1=MemoriaNormal(ef03)
            const entry = {
                type: 'PIECE',
                rarity: mem.rank,
                rankNum,
                pieceId: mem.pieceId,
                displayName: mem.name,
                pieceType: mem.pieceType || 'ABILITY',
                isNew,
                direction,
            };
            results.push(entry);
            if (rankNum >= 4 && !bestStar4Piece) bestStar4Piece = entry;
        } else if (outcome.startsWith('GEM_')) {
            const rank = `RANK_${outcome.split('_')[1]}`;
            const gems = (catalog.pools.normalGems || []).filter((g) => g.rank === rank);
            const gem = pickRandom(gems.length ? gems : catalog.pools.normalGems);
            const rankNum = RANK_TO_NUM[gem.rank] || 2;
            const direction = rankNum >= 3 ? 6 : 5; // 6=GemRare(ef04), 5=GemNormal(ef05)
            results.push({
                type: 'ITEM',
                rarity: gem.rank,
                rankNum,
                itemId: gem.itemId,
                displayName: gem.name,
                isNew: false,
                direction,
            });
        }
    }

    if (groupId != null) {
        st.pityByGroup[groupId] = pityCount;
    }
    st.ownedCharaIds = Array.from(ownedCharaSet);
    st.ownedPieceIds = Array.from(ownedPieceSet);

    // Choose intro animation direction1..3 + Mitama dialogue (faithful to gachaAnimationMeta)
    let tier = 'normal';
    let direction1 = 1;
    let direction2 = 1;
    let direction2AttributeId = 'VOID';
    let direction3 = 1;

    if (bestStar4Card) {
        tier = 'rare4';
        direction1 = Math.random() < 0.7 ? 2 : 1;
        direction2 = 2;
        direction2AttributeId = bestStar4Card.attributeId;
        direction3 = 3; // Mikazuki Villa 5: ★4 Magical Girl guaranteed
    } else if (bestStar3Card) {
        tier = 'high';
        direction1 = Math.random() < 0.6 ? 2 : 1;
        direction2 = 2;
        direction2AttributeId = bestStar3Card.attributeId;
        direction3 = 2; // Iroha sky: ★3+ Magical Girl guaranteed
    } else if (bestStar4Piece) {
        tier = 'high';
        direction1 = 2; // Glowing flowers: ★3+ card/memoria guaranteed
        direction2 = 1;
        direction3 = 1;
    } else {
        direction1 = 1;
        direction2 = 1;
        direction3 = 1;
    }

    const metaPool = (catalog.animationMeta || []).filter((m) => m.tier === tier);
    const chosenMeta = pickRandom(metaPool.length ? metaPool : catalog.animationMeta) || {
        messageId: 1,
        live2dId: 101700,
        live2dDetail: '20001000',
        message: 'Let me take a peek into your Soul Gem.',
    };

    const gachaAnimation = {
        live2dId: chosenMeta.live2dId || 101700,
        live2dDetail: chosenMeta.live2dDetail || '20001000',
        messageId: chosenMeta.messageId || 1,
        message: chosenMeta.message || '',
        direction1,
        direction2,
        direction2AttributeId,
        direction3,
        gachaResultList: results,
    };

    // Append to history
    const record = {
        id: Date.now(),
        timestamp: new Date().toISOString(),
        scheduleId: schedule.id,
        scheduleName: schedule.name,
        beanKind: kind.beanKind,
        drawCount,
        results: results.map((r) => ({
            type: r.type,
            rarity: r.rarity,
            cardId: r.cardId || null,
            charaId: r.charaId || null,
            pieceId: r.pieceId || null,
            itemId: r.itemId || null,
            attributeId: r.attributeId || null,
            displayName: r.displayName,
            isNew: r.isNew,
        })),
    };
    st.history.unshift(record);
    if (st.history.length > MAX_HISTORY) st.history.length = MAX_HISTORY;
    saveGachaState(st);

    const session = {
        schedule,
        kind,
        gachaAnimation,
        pityCount,
        ownedCharaCount: st.ownedCharaIds.length,
        ownedPieceCount: st.ownedPieceIds.length,
    };
    lastDrawSession = session;
    return { ok: true, session, state: st };
}
