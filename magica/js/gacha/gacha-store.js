// magica/js/gacha/gacha-store.js — Fate Weave catalog, local simulator state, and draw engine

import { repoUrl } from '../paths.js';
import { resolveActiveShopkeeper } from '../shop-top.js';
import { addUserMemoria } from '../memoria/memoria-store.js';

// Translated gacha intro lines keyed by vo_game_0003_XX messageId (1..72).
// Entries without a bespoke live2dDetail fall back to DEFAULT_SLOT_DETAILS[voiceSlot].
const VERIFIED_GACHA_MESSAGES = Object.freeze({
    // Default Mitama (101700): 01..06
    1:  { live2dDetail: '20001000', message: 'Let me take a peek into your Soul Gem.' },
    2:  { live2dDetail: '10001000', message: "Maybe I'll put a little extra effort into this one~" },
    3:  { live2dDetail: '30001000', message: "Now relax... I'm going to trace your fate deeply..." },
    4:  { live2dDetail: '00101100', message: 'Deep, wide, endless... show me everything about you.' },
    5:  { live2dDetail: '30001000', message: 'How curious... it seems a change has occurred in your fate.' },
    6:  { live2dDetail: '00101100', message: 'An anomaly in your fate... Let me look even deeper.' },
    // New Year Mitama (111700): 07..12 (07..08 live2dDetail verified in gachaAnimationMeta.json)
    7:  { live2dDetail: '10001110', message: "I'll do my best as the Coordinator this year too~" },
    8:  { live2dDetail: '30005100', message: 'Did you have a good dream? I can see so many images.' },
    9:  { message: 'What kind of meetings await you in the new year...?' },
    10: { message: 'There may be someone that you can only meet here.' },
    11: { message: 'This reaction is different than last year... Has something changed since then...?' },
    12: { message: "It seems that you've changed after this special holiday." },
    // Valentine's Mitama (101701): 13..18
    13: { message: '...*Chuckle* You seem a little nervous today.' },
    14: { message: "Don't worry, I won't look into the person that you like." },
    15: { message: "When it comes to love and adjustments, it's important to relax." },
    16: { message: 'The intensity of your love could do the Coordinator in.' },
    17: { message: 'A new knot of fate is forming... What color will this thread be?' },
    18: { message: 'The red thread of fate... It may be wise to believe in it.' },
    // Hikaru Kirari (102200): 19..24
    19: { message: 'Any kind of encounter is important!' },
    20: { message: 'These memories are filling Hikaru with energy!' },
    21: { message: "Your fate might be tied to Hikaru's after all!" },
    22: { message: 'Yuna-san! Yuna-san! Yuna-san! YUNA-SAN!' },
    23: { message: "Huh, isn't this reaction a bit different than usual...?" },
    24: { message: "Huhh?! I'm sensing some sorta powerful magic!" },
    // Ao Kasane (102300): 25..30
    25: { live2dDetail: '10001000', message: 'You always have to look before you leap.' },
    26: { live2dDetail: '20001000', message: "If making friends were that easy, I wouldn't have any trouble~" },
    27: { live2dDetail: '10001000', message: "I think it's okay to believe in fate a little bit." },
    28: { live2dDetail: '20001000', message: 'Choices like this are exciting in any game~' },
    29: { live2dDetail: '30001000', message: 'Somehow, I feel like I sensed a bit of a bond.' },
    30: { live2dDetail: '30001000', message: 'My heart is pounding... is this what it feels like to be bound by fate?' },
    // Juri Oba (102400): 31..36
    31: { message: "Heehee, a good wave's coming!" },
    32: { message: 'At times like these, you gotta get rowdy! Rowdier!' },
    33: { message: "Juri the Great'll be able to blend in someday, don't worry." },
    34: { message: 'As a first impression, you gotta mount your opponent!' },
    35: { message: "Watch out, this reaction's different from the usual." },
    36: { message: "Woah woah, even Juri the Great's shakin' in her boots..." },
    // Yuna Kureha (102100): 37..42
    37: { message: 'I hope you run into good people.' },
    38: { message: 'All I can do is watch... I wonder what will happen...' },
    39: { message: "Don't be greedy; make one connection at a time." },
    40: { message: 'Go, fate is something you have to seize yourself.' },
    41: { message: 'I feel as if something is about to change.' },
    42: { message: 'The bonds between people truly are incredible.' },
    // Halloween Mitama (101700): 43..48
    43: { message: 'Huhu, some fun feelings are being sent to me.' },
    44: { message: "I'm sorry, I may have looked a little too deeply." },
    45: { message: 'Will the Coordinator be mischievous too, I wonder.' },
    46: { message: "It looks like you've gone to an event and made more connections." },
    47: { message: "A witch's influence...? I can see something strange..." },
    48: { message: 'The possibilities of your karmic potential are spreading... is this influence from Halloween...?' },
    // Christmas Mitama (101751): 49..54
    49: { message: 'I can hear fun sounds coming from your Soul Gem.' },
    50: { message: "Relax. Even though it's a holy day, nothing will be different from the usual." },
    51: { message: 'So special days can also affect your fate, huh...' },
    52: { message: 'I can see something... Is it because of Christmas?' },
    53: { message: "I wonder what sort of connections you'll make on this Holy Night..." },
    54: { message: "It's supposed to be cold, and yet it feels warm... What's happening here...?" },
    // Tanabata Mitama (101700): 55..60
    55: { message: "Something's making a rustling sound... Are these bamboo leaves, perhaps?" },
    56: { message: "Oh my, you've made a lot of memories during Tanabata." },
    57: { message: "The stars aren't the only things shining on the night of Tanabata." },
    58: { message: 'How strange... Your magic is sparkling just like the Milky Way.' },
    59: { message: "Since this precious day happens only once a year, perhaps it'd be a good time for relationships to deepen." },
    60: { message: 'Is this what they call... a Tanabata miracle...?' },
    // Summer Mitama (101750): 61..66
    61: { message: 'The Coordinator will do her best to not give in to the heat.' },
    62: { message: "Alright, we'll dive as deep as the Deep Sea." },
    63: { message: "The sound of waves crashing... *Chuckle* So you've been to the beach." },
    64: { message: 'Perhaps one of your summer memories now lies deeper...' },
    65: { message: 'It seems that an encounter during your trip has changed your fate a bit.' },
    66: { message: 'I see it... The summer memories that spin together to form your fate...' },
    // Otsukimi Mitama (101700): 67..72
    67: { message: '...*Chuckle* Your heart is full of images of the moon.' },
    68: { message: 'Perhaps the power of dango will help me do my best.' },
    69: { message: 'Your magic is as gentle as the moonlight.' },
    70: { message: 'I can sense that there are people you want to go moon viewing with.' },
    71: { message: "This must be what's called... the miracle of the 15th night's full moon!" },
    72: { message: "What a strong fate you have... Perhaps it's because you saw this same moon at the same time as before..." },
});

const DEFAULT_SLOT_DETAILS = Object.freeze([
    '20001000',
    '10001000',
    '30001000',
    '00101100',
    '30001000',
    '00101100',
]);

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
            try { addUserMemoria(mem.pieceId); } catch {}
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

    // Select shopkeeper Live2D + 6-slot gacha intro voice (vo_game_0003_01..72)
    // Slot 0/1 = Normal 1x/10x, Slot 2/3 = Rare 1x/10x, Slot 4/5 = Pickup/Selectable or ★4 MG 1x/10x
    const keeper = resolveActiveShopkeeper();
    const isTen = drawCount >= 10;
    let voiceSlot;
    if (isNormal) {
        voiceSlot = isTen ? 1 : 0;
    } else if (isSelectable || schedule.gachaType.includes('PICKUP') || bestStar4Card) {
        voiceSlot = isTen ? 5 : 4;
    } else {
        voiceSlot = isTen ? 3 : 2;
    }

    const messageId = (keeper?.gachaVoiceBase || 1) + voiceSlot;
    const verified = VERIFIED_GACHA_MESSAGES[messageId];
    const catalogFallback = (catalog.animationMeta || []).find((m) => m.messageId === messageId);

    const gachaAnimation = {
        live2dId: keeper?.gachaLive2dId || 101700,
        live2dDetail: verified?.live2dDetail || catalogFallback?.live2dDetail || DEFAULT_SLOT_DETAILS[voiceSlot] || '10001000',
        messageId,
        message: verified?.message ?? catalogFallback?.message ?? '',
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
