#!/usr/bin/env node
// scripts/build-gacha-catalog.js
// Builds assets/gachaCatalog.json from local sibling game data + existing repo catalogs.

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const SPLIT_MASTER = path.resolve(REPO_ROOT, '..', 'puella-historia-server-split', 'master');
const OUT_PATH = path.join(REPO_ROOT, 'assets', 'gachaCatalog.json');

function readJson(p) {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function loadFirst(p) {
    const raw = readJson(p);
    return Array.isArray(raw) ? raw[0] : raw;
}

if (!fs.existsSync(SPLIT_MASTER)) {
    console.error(`Missing sibling data dir: ${SPLIT_MASTER}`);
    process.exit(1);
}

const charaList = readJson(path.join(REPO_ROOT, 'assets', 'charaList.json'));
const charaCards = readJson(path.join(REPO_ROOT, 'assets', 'charaCards.json'));
const memoriaCatalog = readJson(path.join(REPO_ROOT, 'assets', 'memoriaCatalog.json'));
const itemCatalog = readJson(path.join(REPO_ROOT, 'assets', 'itemCatalog.json'));

const charaById = new Map();
for (const c of (Array.isArray(charaList) ? charaList : Object.values(charaList))) {
    const id = Number(c.id || c.charaId);
    if (id) charaById.set(id, c);
}

const cardById = new Map();
for (const [k, v] of Object.entries(charaCards)) {
    if (v && typeof v === 'object') {
        const id = Number(v.cardId || v.displayCardId || k);
        if (id) cardById.set(id, v);
        if (Array.isArray(v.cardList)) {
            for (const sub of v.cardList) {
                if (sub && sub.cardId) cardById.set(Number(sub.cardId), { ...v, ...sub });
            }
        }
    }
}

const memoriaById = new Map();
const memArr = Array.isArray(memoriaCatalog)
    ? memoriaCatalog
    : (memoriaCatalog.pieces || memoriaCatalog.list || Object.values(memoriaCatalog));
for (const m of memArr) {
    const id = Number(m.pieceId || m.id);
    if (id) memoriaById.set(id, m);
}

function enrichCard(raw) {
    const cardId = Number(raw.cardId);
    const charaId = Number(raw.charaId || Math.floor(cardId / 10));
    const ch = charaById.get(charaId) || {};
    const cd = cardById.get(cardId) || cardById.get(charaId) || {};
    const rank = raw.rarity || raw.rank || cd.rank || `RANK_${cardId % 10}`;
    const attributeId = raw.attributeId || ch.attributeId || cd.attributeId || 'VOID';
    const name = ch.name || cd.cardName || raw.displayName || `Magical Girl ${charaId}`;
    const title = ch.title || cd.title || '';
    const isLimited = typeof raw.genericValue === 'string' && raw.genericValue.includes('LIMITED');
    const miniCharaNo = Number(cd.miniCharaNo || ch.miniCharaNo || charaId);
    return { cardId, charaId, name, title, attributeId, rank, miniCharaNo, isLimited };
}

function enrichMemoria(raw) {
    const pieceId = Number(raw.pieceId);
    const mem = memoriaById.get(pieceId) || {};
    return {
        pieceId,
        name: mem.pieceName || mem.name || raw.displayName || `Memoria ${pieceId}`,
        rank: raw.rarity || mem.rank || 'RANK_2',
        pieceType: mem.pieceType || 'ABILITY',
    };
}

// Read probability tables: 065 = standard permanent rare pool, 001 = expanded pool (incl. limited)
const probRare = readJson(path.join(SPLIT_MASTER, 'gachaProbability', '065.json'));
const probAll = readJson(path.join(SPLIT_MASTER, 'gachaProbability', '001.json'));

const rareCardsByRank = { RANK_2: [], RANK_3: [], RANK_4: [] };
const seenRareCard = new Set();
for (const entry of (probRare.cardProbabilityList || [])) {
    const r = entry.gachaResult || entry;
    const item = enrichCard(r);
    if (seenRareCard.has(item.cardId)) continue;
    seenRareCard.add(item.cardId);
    if (rareCardsByRank[item.rank]) {
        rareCardsByRank[item.rank].push(item);
    }
}

const limitedCards = [];
const seenLimited = new Set();
for (const entry of (probAll.cardProbabilityList || [])) {
    const r = entry.gachaResult || entry;
    const item = enrichCard(r);
    if (item.rank === 'RANK_4' && !seenRareCard.has(item.cardId) && !seenLimited.has(item.cardId)) {
        item.isLimited = true;
        seenLimited.add(item.cardId);
        limitedCards.push(item);
    }
}

const rareMemoriaByRank = { RANK_2: [], RANK_3: [], RANK_4: [] };
const seenRareMem = new Set();
for (const entry of (probRare.pieceProbabilityList || [])) {
    const r = entry.gachaResult || entry;
    const item = enrichMemoria(r);
    if (seenRareMem.has(item.pieceId)) continue;
    seenRareMem.add(item.pieceId);
    if (rareMemoriaByRank[item.rank]) {
        rareMemoriaByRank[item.rank].push(item);
    }
}

// Normal Fate Weave memoria pool (RANK_1..RANK_3 from memoriaCatalog + rareMemoria)
const normalMemoriaByRank = { RANK_1: [], RANK_2: [], RANK_3: [], RANK_4: [] };
for (const m of memArr) {
    const id = Number(m.pieceId || m.id);
    if (!id || !m.rank) continue;
    if (normalMemoriaByRank[m.rank] && normalMemoriaByRank[m.rank].length < 40) {
        normalMemoriaByRank[m.rank].push({
            pieceId: id,
            name: m.pieceName || m.name || `Memoria ${id}`,
            rank: m.rank,
            pieceType: m.pieceType || 'ABILITY',
        });
    }
}

// Normal Fate Weave enhancement gems (ITEM type)
const itemArr = Array.isArray(itemCatalog)
    ? itemCatalog
    : (itemCatalog.items || Object.values(itemCatalog));
const itemById = new Map();
for (const it of itemArr) {
    if (it && it.itemCode) itemById.set(it.itemCode, it);
}
const NORMAL_GEM_CODES = [
    ['COMPOSE_ITEM_FIRE_PP', 'RANK_4'], ['COMPOSE_ITEM_WATER_PP', 'RANK_4'], ['COMPOSE_ITEM_TIMBER_PP', 'RANK_4'],
    ['COMPOSE_ITEM_LIGHT_PP', 'RANK_4'], ['COMPOSE_ITEM_DARK_PP', 'RANK_4'], ['COMPOSE_ITEM_ALL_PP', 'RANK_4'],
    ['COMPOSE_ITEM_FIRE_P', 'RANK_3'], ['COMPOSE_ITEM_WATER_P', 'RANK_3'], ['COMPOSE_ITEM_TIMBER_P', 'RANK_3'],
    ['COMPOSE_ITEM_LIGHT_P', 'RANK_3'], ['COMPOSE_ITEM_DARK_P', 'RANK_3'], ['COMPOSE_ITEM_ALL_P', 'RANK_3'],
    ['COMPOSE_ITEM_FIRE', 'RANK_2'], ['COMPOSE_ITEM_WATER', 'RANK_2'], ['COMPOSE_ITEM_TIMBER', 'RANK_2'],
    ['COMPOSE_ITEM_LIGHT', 'RANK_2'], ['COMPOSE_ITEM_DARK', 'RANK_2'], ['COMPOSE_ITEM_ALL', 'RANK_2'],
];
const normalGems = NORMAL_GEM_CODES.map(([itemId, rank]) => {
    const info = itemById.get(itemId) || {};
    return {
        itemId,
        name: info.name || itemId,
        rank,
    };
});

// Load schedules
const sched1573 = loadFirst(path.join(SPLIT_MASTER, 'gachaSchedule', 'gacha_1573.json'));
const sched2052 = loadFirst(path.join(SPLIT_MASTER, 'gachaSchedule', 'gacha_2052.json'));

function mapDisplayCards(list) {
    const out = [];
    const seen = new Set();
    for (const d of (list || [])) {
        const cid = Number(d.cardId || d.defaultCardId || (d.card && d.card.cardId));
        if (!cid || seen.has(cid)) continue;
        seen.add(cid);
        out.push(enrichCard({ cardId: cid, charaId: d.charaId || Math.floor(cid / 10), rarity: d.rank, attributeId: d.attributeId }));
    }
    return out;
}

const allSelectable4Star = [...rareCardsByRank.RANK_4, ...limitedCards]
    .sort((a, b) => a.charaId - b.charaId);

const schedules = [
    {
        id: 2052,
        gachaType: 'SELECTABLE_PICKUP',
        gachaGroupId: 65,
        name: 'Selectable Pickup Fate Weave',
        imageBanner: 'gacha_2052_banner',
        imageCard: 'gacha_2052_card',
        viewParameterMap: {
            IMAGE_BANNER: 'gacha_2052_banner',
            DISPLAY_PERIOD: 'Always Available (Offline Simulator)',
        },
        displayCardList: mapDisplayCards(sched2052.displayCardList).slice(0, 12),
        selectableCardIds: allSelectable4Star.map((c) => c.cardId),
        defaultPickupCardId: 10014, // Iroha / or Madoka 20014
        gachaKindList: [
            {
                beanKind: 'DAILY',
                needPointKind: 'PURCHASED_MONEY',
                needQuantity: 8,
                drawCount: 1,
                substituteItemId: null,
                isDaily: true,
                label: '1x Fate Weave',
                badge: '1day',
            },
            {
                beanKind: 'PICKUP',
                needPointKind: 'MONEY',
                needQuantity: 25,
                drawCount: 1,
                substituteItemId: 'GACHA_TICKET',
                label: '1x Fate Weave',
            },
            {
                beanKind: 'PICKUP10',
                needPointKind: 'MONEY',
                needQuantity: 250,
                drawCount: 10,
                substituteItemId: 'GACHA10_TICKET',
                label: '10x Fate Weave',
            },
        ],
    },
    {
        id: 1573,
        gachaType: 'RARE',
        gachaGroupId: 1,
        name: 'Rare Fate Weave',
        imageBanner: 'gacha_001_banner',
        imageCard: 'gacha_001_card',
        viewParameterMap: {
            IMAGE_BANNER: 'gacha_001_banner',
            DISPLAY_PERIOD: 'Permanent Fate Weave',
        },
        displayCardList: mapDisplayCards(sched1573.displayCardList),
        gachaKindList: [
            {
                beanKind: 'DAILY',
                needPointKind: 'PURCHASED_MONEY',
                needQuantity: 8,
                drawCount: 1,
                substituteItemId: null,
                isDaily: true,
                label: '1x Fate Weave',
                badge: '1day',
            },
            {
                beanKind: 'RARE',
                needPointKind: 'MONEY',
                needQuantity: 25,
                drawCount: 1,
                substituteItemId: 'GACHA_TICKET',
                label: '1x Fate Weave',
            },
            {
                beanKind: 'RARE10',
                needPointKind: 'MONEY',
                needQuantity: 250,
                drawCount: 10,
                substituteItemId: 'GACHA10_TICKET',
                label: '10x Fate Weave',
            },
        ],
    },
    {
        id: 2065,
        gachaType: 'NORMAL',
        gachaGroupId: null,
        name: 'Support Point Fate Weave',
        imageBanner: 'gacha_002_banner',
        imageCard: 'gacha_002_card',
        viewParameterMap: {
            IMAGE_BANNER: 'gacha_002_banner',
            DISPLAY_PERIOD: '1 Free 10x Daily',
        },
        displayCardList: [],
        gachaKindList: [
            {
                beanKind: 'NORMAL',
                needPointKind: 'YELL',
                needQuantity: 200,
                drawCount: 1,
                substituteItemId: null,
                label: '1x Fate Weave',
            },
            {
                beanKind: 'NORMAL10',
                needPointKind: 'YELL',
                needQuantity: 2000,
                drawCount: 10,
                substituteItemId: null,
                freeDaily: true,
                label: '10x Fate Weave',
            },
        ],
    },
];

// Curated Mitama intro animation metadata (matches gachaAnimationMeta.json)
const animationMeta = [
    { messageId: 1, live2dId: 101700, live2dDetail: '20001000', tier: 'normal', message: 'Let me take a peek into your Soul Gem.' },
    { messageId: 2, live2dId: 101700, live2dDetail: '10001000', tier: 'normal', message: "Maybe I'll put a little extra effort into this one~" },
    { messageId: 3, live2dId: 101700, live2dDetail: '30001000', tier: 'high', message: "Now relax... I'm going to trace your fate deeply..." },
    { messageId: 4, live2dId: 101700, live2dDetail: '00101100', tier: 'high', message: 'Deep, wide, endless... show me everything about you.' },
    { messageId: 5, live2dId: 101700, live2dDetail: '30001000', tier: 'rare4', message: 'How curious... it seems a change has occurred in your fate.' },
    { messageId: 6, live2dId: 101700, live2dDetail: '00101100', tier: 'rare4', message: 'An anomaly in your fate... Let me look even deeper.' },
];

const catalog = {
    version: 1,
    schedules,
    rates: {
        normal: { CARD_4: 1.0, CARD_3: 4.0, CARD_2: 25.5, PIECE_4: 4.0, PIECE_3: 12.0, PIECE_2: 53.5 },
        guaranteeStar3: { CARD_4: 2.0, CARD_3: 8.0, PIECE_4: 12.0, PIECE_3: 78.0 },
        guaranteeChara: { CARD_4: 1.0, CARD_3: 4.0, CARD_2: 95.0 },
        pityStar4: { CARD_4: 100.0 },
        pickupShareOfStar4: 0.6,
        normalBanner: { PIECE_4: 0.5, PIECE_3: 4.5, PIECE_2: 25.0, PIECE_1: 35.0, GEM_4: 5.0, GEM_3: 12.0, GEM_2: 18.0 },
    },
    pools: {
        rareCards: rareCardsByRank,
        limitedCards,
        rareMemoria: rareMemoriaByRank,
        normalMemoria: normalMemoriaByRank,
        normalGems,
    },
    animationMeta,
};

fs.writeFileSync(OUT_PATH, JSON.stringify(catalog));
console.log(
    `Wrote ${OUT_PATH}: ${schedules.length} schedules, ` +
    `rareCards(2*=${rareCardsByRank.RANK_2.length}, 3*=${rareCardsByRank.RANK_3.length}, 4*=${rareCardsByRank.RANK_4.length}), ` +
    `limited4*=${limitedCards.length}, ` +
    `rareMemoria(2*=${rareMemoriaByRank.RANK_2.length}, 3*=${rareMemoriaByRank.RANK_3.length}, 4*=${rareMemoriaByRank.RANK_4.length}), ` +
    `normalGems=${normalGems.length}`
);
