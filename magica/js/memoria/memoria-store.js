// magica/js/memoria/memoria-store.js — User Memoria inventory, 4 Named Vaults, Enhancement/Ascension items, and exact MemoriaUtil formulas.

import { repoUrl } from '../paths.js';
import {
    getShopBalance,
    adjustShopBalance,
    getShopOwnedCountByKey,
    adjustShopOwnedCountByKey,
} from '../shop-top.js';
import {
    loadFormationState,
    saveFormationState,
    loadMemoriaSets,
    saveMemoriaSets,
    QUEST_DECK_TYPES,
    DECK_TYPE_SUPPORT,
    DECK_TYPE_ARENA,
} from '../formation/formation-store.js';

const CATALOG_URL = repoUrl('assets/memoriaCatalog.json');
const STORAGE_KEY = 'mrUserMemoriaState';

export const STOCK_CAPACITY = 500;
export const VAULT_CAPACITY = 500;
export const VAULT_COUNT = 4;

// Exact cumulative EXP table (level 1..50 -> index 0..49) from MemoriaUtil.js
export const EX_ARR = Object.freeze([
    0, 100, 210, 330, 460, 600, 760, 950, 1180, 1460,
    1800, 2210, 2690, 3240, 3860, 4550, 5310, 6140, 7040, 8010,
    9050, 10160, 11340, 12590, 13910, 15300, 16760, 18290, 19890, 21560,
    23300, 25110, 26990, 28940, 30960, 33050, 35210, 37440, 39740, 42110,
    44550, 47060, 49640, 52290, 55010, 57800, 60660, 63590, 66590, 69660,
]);

// Exact per-level EXP requirement table (level 1..49 -> index 1..49) from MemoriaUtil.js
export const PAR_EX_ARR = Object.freeze([
    0, 100, 110, 120, 130, 140, 160, 190, 230, 280,
    340, 410, 480, 550, 620, 690, 760, 830, 900, 970,
    1040, 1110, 1180, 1250, 1320, 1390, 1460, 1530, 1600, 1670,
    1740, 1810, 1880, 1950, 2020, 2090, 2160, 2230, 2300, 2370,
    2440, 2510, 2580, 2650, 2720, 2790, 2860, 2930, 3000, 3070,
]);

const BASE_MAX_LV = Object.freeze({
    RANK_1: 10,
    RANK_2: 15,
    RANK_3: 20,
    RANK_4: 30,
    RANK_5: 50,
});

const STAT_MULT = Object.freeze({
    RANK_1: [1, 1, 1.05, 1.11, 1.16, 1.22, 1.27, 1.33, 1.38, 1.44, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_2: [1, 1, 1.03, 1.07, 1.1, 1.14, 1.17, 1.21, 1.25, 1.28, 1.32, 1.35, 1.39, 1.42, 1.46, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_3: [1, 1, 1.02, 1.05, 1.07, 1.1, 1.13, 1.15, 1.18, 1.21, 1.23, 1.26, 1.28, 1.31, 1.34, 1.36, 1.39, 1.42, 1.44, 1.47, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_4: [1, 1, 1.01, 1.03, 1.05, 1.06, 1.08, 1.1, 1.12, 1.13, 1.15, 1.17, 1.18, 1.2, 1.22, 1.24, 1.25, 1.27, 1.29, 1.31, 1.32, 1.34, 1.36, 1.37, 1.39, 1.41, 1.43, 1.44, 1.46, 1.48, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
});

const PRICE_ARR = Object.freeze([0, 100, 300, 1000, 5000, 2000]);
const BASE_COMPOSE_EXP = Object.freeze({ RANK_1: 100, RANK_2: 200, RANK_3: 500, RANK_4: 1000 });

// Exact JP enhancement/ascension item specs (MemoriaUtil.getPieceModeFromItemModel)
export const COMPOSE_ITEMS = Object.freeze({
    MEMORIA_CIRCUIT: Object.freeze({
        itemId: 'MEMORIA_CIRCUIT',
        name: 'Memoria Circuit',
        rank: 'RANK_2',
        pieceKind: 'REINFORCEMENT',
        mode: 'compose',
        defaultQty: 25,
    }),
    MEMORIA_CIRCUIT_CORE: Object.freeze({
        itemId: 'MEMORIA_CIRCUIT_CORE',
        name: 'Memoria Circuit Core',
        rank: 'RANK_4',
        pieceKind: 'REINFORCEMENT',
        mode: 'compose',
        defaultQty: 12,
    }),
    OVER_LIMITTER: Object.freeze({
        itemId: 'OVER_LIMITTER',
        name: 'Overlimiter',
        rank: 'RANK_3',
        pieceKind: 'LIMIT_BREAK',
        mode: 'limitbreak',
        defaultQty: 6,
    }),
    OVER_LIMITTER_CORE: Object.freeze({
        itemId: 'OVER_LIMITTER_CORE',
        name: 'Overlimiter Core',
        rank: 'RANK_4',
        pieceKind: 'LIMIT_BREAK',
        mode: 'limitbreak',
        defaultQty: 6,
    }),
});

export const COMPOSE_ITEM_IDS = Object.freeze([
    'MEMORIA_CIRCUIT',
    'MEMORIA_CIRCUIT_CORE',
    'OVER_LIMITTER',
    'OVER_LIMITTER_CORE',
]);

// Iconic starter Memoria (varied ranks + duplicates for testing Enhance, Ascend, 4 Vaults, Sell)
const STARTER_SPECS = Object.freeze([
    // ★4 (with duplicates of 1069 & 1070 for Ascension)
    { pieceId: 1069, level: 30, lbCount: 1, protect: true, archive: 0 },
    { pieceId: 1069, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1069, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1070, level: 15, lbCount: 0, protect: true, archive: 0 },
    { pieceId: 1070, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1067, level: 50, lbCount: 4, protect: true, archive: 0 },
    { pieceId: 1068, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1071, level: 10, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1072, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1105, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1107, level: 20, lbCount: 2, protect: true, archive: 0 },
    // ★3 (with duplicates of 1050 & 1051)
    { pieceId: 1049, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1050, level: 10, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1050, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1051, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1051, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1052, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1053, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1054, level: 1, lbCount: 0, protect: false, archive: 0 },
    // ★2 (with duplicates of 1017 & 1019)
    { pieceId: 1016, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1017, level: 5, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1017, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1018, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1019, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1019, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1020, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1021, level: 1, lbCount: 0, protect: false, archive: 0 },
    // ★1 (great for Sell / Select all ★1s / Enhance fodder)
    { pieceId: 1001, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1001, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1002, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1003, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1004, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1005, level: 1, lbCount: 0, protect: false, archive: 0 },
    { pieceId: 1006, level: 1, lbCount: 0, protect: false, archive: 0 },
    // Starter entries in Vault 1 so Vault immediately has content
    { pieceId: 1055, level: 1, lbCount: 0, protect: false, archive: 1 },
    { pieceId: 1056, level: 1, lbCount: 0, protect: false, archive: 1 },
    { pieceId: 1022, level: 1, lbCount: 0, protect: false, archive: 1 },
]);

let catalogPromise = null;
let catalogCache = null;
let catalogMapCache = null;
let stateCache = null;
let pendingComposeTargetId = null;

function formatDateStamp(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    const ss = String(d.getSeconds()).padStart(2, '0');
    return `${y}/${m}/${day} ${hh}:${mm}:${ss}`;
}

function normalizeArchiveNum(val) {
    if (val === true) return 1;
    if (val === false || val == null) return 0;
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(VAULT_COUNT, Math.floor(n));
}

function createDefaultStorages() {
    const out = [];
    for (let i = 1; i <= VAULT_COUNT; i++) {
        out.push({ setNum: i, name: `Vault ${i}` });
    }
    return out;
}

function createDefaultComposeItems() {
    const out = {};
    for (const id of COMPOSE_ITEM_IDS) {
        out[id] = COMPOSE_ITEMS[id].defaultQty;
    }
    return out;
}

export async function loadMemoriaCatalogData() {
    if (catalogCache && catalogMapCache) {
        return { list: catalogCache, map: catalogMapCache };
    }
    if (!catalogPromise) {
        catalogPromise = fetch(CATALOG_URL)
            .then((r) => {
                if (!r.ok) throw new Error(`HTTP ${r.status}`);
                return r.json();
            })
            .then((list) => {
                catalogCache = Array.isArray(list) ? list : [];
                catalogMapCache = new Map();
                for (const p of catalogCache) {
                    catalogMapCache.set(Number(p.pieceId), p);
                }
                return { list: catalogCache, map: catalogMapCache };
            })
            .catch((err) => {
                catalogPromise = null;
                throw err;
            });
    }
    return catalogPromise;
}

export function getCatalogPiece(pieceId) {
    return catalogMapCache?.get(Number(pieceId)) || null;
}

// --- Exact MemoriaUtil formulas ---

export function getMaxLevel(rank, lbCount = 0) {
    const lb = Math.min(4, Math.max(0, Number(lbCount) || 0));
    const base = BASE_MAX_LV[rank] ?? 30;
    return Math.min(50, base + 5 * lb);
}

export function getRankNumber(rank) {
    return Number(String(rank || '').replace('RANK_', '')) || 1;
}

export function getParam(piece, level) {
    if (!piece) return { hp: 0, attack: 0, defense: 0 };
    const table = STAT_MULT[piece.rank] || STAT_MULT.RANK_4;
    const lv = Math.max(1, Math.min(table.length - 1, Number(level) || 1));
    const mult = table[lv] ?? 1;
    return {
        hp: Math.floor((piece.hp | 0) * mult) | 0,
        attack: Math.floor((piece.attack | 0) * mult) | 0,
        defense: Math.floor((piece.defense | 0) * mult) | 0,
    };
}

export function getPieceSkill(piece, lbCount = 4) {
    if (!piece) return null;
    if (Number(lbCount) >= 4 || !piece.baseSkill) {
        return piece.skill || piece.baseSkill || null;
    }
    return piece.baseSkill;
}

export function getNextExp(experience, level, maxLevel) {
    if (level >= maxLevel) return 0;
    const req = PAR_EX_ARR[level] || 100;
    return Math.max(0, req - (Number(experience) || 0));
}

export function getGaugePercent(experience, level, maxLevel) {
    if (level >= maxLevel) return 100;
    const req = PAR_EX_ARR[level] || 100;
    const pct = Math.floor(((Number(experience) || 0) / req) * 100);
    return Math.max(0, Math.min(100, pct));
}

export function getComposeFactor(rank) {
    switch (rank) {
        case 'RANK_1': return 1;
        case 'RANK_2': return 2;
        case 'RANK_3': return 3;
        case 'RANK_4': return 4;
        default: return 4;
    }
}

export function getComposeCost(target, materialCount) {
    const count = Math.max(0, Number(materialCount) || 0);
    if (count === 0 || !target) return 0;
    const rank = target.piece?.rank || target.rank || 'RANK_4';
    const factor = getComposeFactor(rank);
    return Math.floor((49 + (Number(target.level) || 1)) * factor) * count;
}

export function getComposeExp(materials) {
    let total = 0;
    for (const mat of materials || []) {
        const rank = mat.piece?.rank || mat.rank || 'RANK_1';
        const base = BASE_COMPOSE_EXP[rank] || 0;
        const lvIdx = Math.max(0, Math.min(EX_ARR.length - 1, (Number(mat.level) || 1) - 1));
        const matTotalExp = (Number(mat.experience) || 0) + (EX_ARR[lvIdx] || 0);
        total += base + matTotalExp / 10;
    }
    return Math.floor(total);
}

export function getSellPrice(rank, lbCount = 0) {
    const r = getRankNumber(rank);
    const lb = Math.min(4, Math.max(0, Number(lbCount) || 0));
    return (PRICE_ARR[r] || 100) * (lb + 1);
}

export function getComposeItemPieceModel(itemId) {
    const spec = COMPOSE_ITEMS[String(itemId)];
    if (!spec) return null;
    const lbCount = 4;
    const level = getMaxLevel(spec.rank, lbCount);
    return {
        itemId: spec.itemId,
        rank: spec.rank,
        experience: 0,
        lbCount,
        level,
        piece: {
            name: spec.name,
            rank: spec.rank,
            pieceKind: spec.pieceKind,
        },
    };
}

export function getComposeItemExp(itemId) {
    const model = getComposeItemPieceModel(itemId);
    return model ? getComposeExp([model]) : 0;
}

export function getComposeItemCount(itemId) {
    const id = String(itemId);
    if (!COMPOSE_ITEMS[id]) return 0;
    const st = loadUserMemoriaState();
    const base = Math.max(0, Number(st.composeItems?.[id] ?? 0));
    const shopBonus = Math.max(0, Number(getShopOwnedCountByKey(`ITEM:${id}`) || 0));
    return base + shopBonus;
}

export function consumeComposeItem(itemId, qty) {
    const id = String(itemId);
    const need = Math.max(0, Math.floor(Number(qty) || 0));
    if (!COMPOSE_ITEMS[id] || need === 0) return true;
    const total = getComposeItemCount(id);
    if (total < need) return false;
    const st = loadUserMemoriaState();
    const base = Math.max(0, Number(st.composeItems?.[id] ?? 0));
    const fromBase = Math.min(base, need);
    st.composeItems[id] = base - fromBase;
    saveUserMemoriaState();
    const rem = need - fromBase;
    if (rem > 0) {
        adjustShopOwnedCountByKey(`ITEM:${id}`, -rem);
    }
    return true;
}

/**
 * Simulates applying `materials` (Memoria instances or `getComposeItemPieceModel()` items)
 * with optional expMultiplier 1.0 / 1.5 / 2.0 to `target`.
 */
export function simulateCompose(target, materials, expMultiplier = 1) {
    const piece = target.piece || getCatalogPiece(target.pieceId);
    const rank = piece?.rank || 'RANK_4';
    const curLb = Math.min(4, Math.max(0, Number(target.lbCount) || 0));
    let addLb = 0;
    if (curLb < 4) {
        for (const m of materials || []) {
            const isSamePiece = m.pieceId != null && Number(m.pieceId) === Number(target.pieceId);
            const isLbItem = m.piece?.pieceKind === 'LIMIT_BREAK';
            if (isSamePiece || isLbItem) {
                addLb++;
            }
        }
        if (curLb + addLb > 4) addLb = 4 - curLb;
    }
    const nextLb = curLb + addLb;
    const nextMaxLv = getMaxLevel(rank, nextLb);

    const baseExp = getComposeExp(materials);
    const gainedExp = Math.floor(baseExp * expMultiplier);
    const startLv = Math.max(1, Number(target.level) || 1);
    const startTotalExp = (EX_ARR[startLv - 1] || 0) + (Number(target.experience) || 0) + gainedExp;

    let lv = startLv;
    while (lv < nextMaxLv && lv < EX_ARR.length && startTotalExp >= EX_ARR[lv]) {
        lv++;
    }
    let nextExp = 0;
    if (lv < nextMaxLv) {
        nextExp = Math.max(0, startTotalExp - (EX_ARR[lv - 1] || 0));
    } else {
        lv = nextMaxLv;
        nextExp = 0;
    }

    const stats = getParam(piece, lv);
    return {
        level: lv,
        maxLevel: nextMaxLv,
        experience: nextExp,
        lbCount: nextLb,
        gainedExp,
        hp: stats.hp,
        attack: stats.attack,
        defense: stats.defense,
    };
}

/**
 * Classifies a catalog Memoria into exact JP MemoriaUtil effect filter categories
 * using precomputed `verbCode`-derived `effectTypes` from `memoriaCatalog.json`.
 */
export function getEffectTypes(piece, lbCount = 4) {
    const sk = getPieceSkill(piece, lbCount);
    if (Array.isArray(sk?.effectTypes) && sk.effectTypes.length > 0) {
        return sk.effectTypes;
    }
    if (Array.isArray(piece?.skill?.effectTypes) && piece.skill.effectTypes.length > 0) {
        return piece.skill.effectTypes;
    }
    return ['ETC'];
}

// --- Persistence & User Inventory ---

function createStarterState() {
    const now = Date.now();
    const items = STARTER_SPECS.map((spec, idx) => ({
        id: `mp_${idx + 1}`,
        pieceId: spec.pieceId,
        level: spec.level,
        experience: 0,
        lbCount: spec.lbCount,
        protect: Boolean(spec.protect),
        archive: normalizeArchiveNum(spec.archive),
        createdAt: formatDateStamp(new Date(now - (STARTER_SPECS.length - idx) * 60000)),
    }));
    return {
        nextSeq: items.length + 1,
        items,
        storages: createDefaultStorages(),
        composeItems: createDefaultComposeItems(),
    };
}

export function loadUserMemoriaState() {
    if (stateCache) return stateCache;
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && Array.isArray(parsed.items)) {
                const defaultStorages = createDefaultStorages();
                const storages = defaultStorages.map((def, i) => {
                    const saved = Array.isArray(parsed.storages) ? parsed.storages[i] : null;
                    const name = typeof saved?.name === 'string' && saved.name.trim()
                        ? saved.name.trim().slice(0, 10)
                        : def.name;
                    return { setNum: i + 1, name };
                });
                const defaultComposeItems = createDefaultComposeItems();
                const composeItems = {};
                for (const id of COMPOSE_ITEM_IDS) {
                    const val = parsed.composeItems?.[id];
                    composeItems[id] = Number.isFinite(Number(val))
                        ? Math.max(0, Math.floor(Number(val)))
                        : defaultComposeItems[id];
                }
                stateCache = {
                    nextSeq: Math.max(parsed.items.length + 1, Number(parsed.nextSeq) || 1),
                    items: parsed.items.map((it) => ({
                        id: String(it.id),
                        pieceId: Number(it.pieceId),
                        level: Math.max(1, Number(it.level) || 1),
                        experience: Math.max(0, Number(it.experience) || 0),
                        lbCount: Math.max(0, Math.min(4, Number(it.lbCount) || 0)),
                        protect: Boolean(it.protect),
                        archive: normalizeArchiveNum(it.archive),
                        createdAt: String(it.createdAt || formatDateStamp()),
                    })),
                    storages,
                    composeItems,
                };
                return stateCache;
            }
        }
    } catch {}
    stateCache = createStarterState();
    saveUserMemoriaState();
    return stateCache;
}

export function saveUserMemoriaState() {
    if (!stateCache) return;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(stateCache));
    } catch {}
}

export function resetUserMemoriaState() {
    stateCache = null;
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {}
}

export function getVaultStorages() {
    return loadUserMemoriaState().storages.map((s) => ({ ...s }));
}

export function getVaultName(setNum) {
    const n = Math.max(1, Math.min(VAULT_COUNT, Number(setNum) || 1));
    const st = loadUserMemoriaState();
    return st.storages[n - 1]?.name || `Vault ${n}`;
}

export function setVaultName(setNum, name) {
    const n = Math.max(1, Math.min(VAULT_COUNT, Number(setNum) || 1));
    const st = loadUserMemoriaState();
    const cleaned = String(name || '').trim().slice(0, 10) || `Vault ${n}`;
    if (st.storages[n - 1]) {
        st.storages[n - 1].name = cleaned;
        saveUserMemoriaState();
    }
    return cleaned;
}

export function addUserMemoria(pieceId, { level = 1, lbCount = 0, archive = 0 } = {}) {
    const st = loadUserMemoriaState();
    const id = `mp_${st.nextSeq++}`;
    const item = {
        id,
        pieceId: Number(pieceId),
        level: Math.max(1, Number(level) || 1),
        experience: 0,
        lbCount: Math.max(0, Math.min(4, Number(lbCount) || 0)),
        protect: false,
        archive: normalizeArchiveNum(archive),
        createdAt: formatDateStamp(),
    };
    st.items.push(item);
    saveUserMemoriaState();
    return item;
}

function matchesDeckRef(ref, userPieceId, legacyPieceId) {
    if (ref == null) return false;
    if (typeof ref === 'string') {
        return userPieceId != null && ref === String(userPieceId);
    }
    return legacyPieceId != null && Number(ref) === Number(legacyPieceId);
}

/**
 * Returns which deck categories currently equip a given owned instance (or legacy pieceId).
 * Categories: 'quest', 'support', 'arena', 'pieceSet'
 */
export function getEquippedDecksForInstance(userPieceId, legacyPieceId = null) {
    const decks = [];
    const formState = loadFormationState();
    if (formState?.decks) {
        for (const dt of QUEST_DECK_TYPES) {
            const d = formState.decks[String(dt)];
            if (d?.slots && Object.values(d.slots).some((s) => s?.pieces?.some((p) => matchesDeckRef(p, userPieceId, legacyPieceId)))) {
                decks.push('quest');
                break;
            }
        }
        const sup = formState.decks[String(DECK_TYPE_SUPPORT)];
        if (sup?.slots && Object.values(sup.slots).some((s) => s?.pieces?.some((p) => matchesDeckRef(p, userPieceId, legacyPieceId)))) {
            decks.push('support');
        }
        const arena = formState.decks[String(DECK_TYPE_ARENA)];
        if (arena?.slots && Object.values(arena.slots).some((s) => s?.pieces?.some((p) => matchesDeckRef(p, userPieceId, legacyPieceId)))) {
            decks.push('arena');
        }
    }
    const sets = loadMemoriaSets();
    if (sets.some((s) => s?.pieces?.some((p) => matchesDeckRef(p, userPieceId, legacyPieceId)))) {
        decks.push('pieceSet');
    }
    return decks;
}

export function getEquippedDecksForPieceId(pieceId) {
    return getEquippedDecksForInstance(null, Number(pieceId));
}

/**
 * Unequips an owned instance (or legacy pieceId) from every Quest, Support, Mirrors team and Memoria Set.
 */
export function unequipMemoriaFromAllDecks(userPieceId, legacyPieceId = null) {
    const formState = loadFormationState();
    let changedDeck = false;
    for (const deck of Object.values(formState.decks || {})) {
        for (const slot of Object.values(deck?.slots || {})) {
            if (!Array.isArray(slot?.pieces)) continue;
            for (let i = 0; i < slot.pieces.length; i++) {
                if (matchesDeckRef(slot.pieces[i], userPieceId, legacyPieceId)) {
                    slot.pieces[i] = null;
                    changedDeck = true;
                }
            }
        }
    }
    if (changedDeck) saveFormationState(formState);

    const sets = loadMemoriaSets();
    let changedSets = false;
    for (const s of sets) {
        if (!Array.isArray(s?.pieces)) continue;
        for (let i = 0; i < s.pieces.length; i++) {
            if (matchesDeckRef(s.pieces[i], userPieceId, legacyPieceId)) {
                s.pieces[i] = null;
                changedSets = true;
            }
        }
    }
    if (changedSets) saveMemoriaSets(sets);
}

export function unequipPieceIdFromAllDecks(pieceId) {
    unequipMemoriaFromAllDecks(null, Number(pieceId));
}

/**
 * Resolves a deck/set piece reference (either owned `userPieceId` string like `"mp_1"` or
 * legacy numeric catalog `pieceId`) into an enriched Memoria record for Formation/Set views.
 */
export function resolveMemoriaRef(ref, fallbackCatalogMap = null) {
    if (ref == null) return null;
    const map = catalogMapCache || fallbackCatalogMap;
    if (!map) return null;
    const st = loadUserMemoriaState();

    if (typeof ref === 'string') {
        const raw = st.items.find((it) => it.id === ref);
        if (!raw) return null;
        const piece = map.get(Number(raw.pieceId));
        if (!piece) return null;
        const maxLevel = getMaxLevel(piece.rank, raw.lbCount);
        const level = Math.min(raw.level, maxLevel);
        const stats = getParam(piece, level);
        return {
            ...raw,
            level,
            maxLevel,
            hp: stats.hp,
            attack: stats.attack,
            defense: stats.defense,
            piece,
            isOwned: true,
        };
    }

    const pid = Number(ref);
    if (!Number.isFinite(pid) || pid <= 0) return null;
    // Prefer strongest owned Stock instance if available
    const ownedStock = st.items
        .filter((it) => it.archive === 0 && it.pieceId === pid)
        .sort((a, b) => (b.lbCount - a.lbCount) || (b.level - a.level));
    if (ownedStock.length > 0) {
        return resolveMemoriaRef(ownedStock[0].id, map);
    }
    const piece = map.get(pid);
    if (!piece) return null;
    const maxLevel = getMaxLevel(piece.rank, 4);
    const stats = getParam(piece, maxLevel);
    return {
        id: String(pid),
        pieceId: pid,
        level: maxLevel,
        maxLevel,
        experience: 0,
        lbCount: 4,
        protect: false,
        archive: 0,
        hp: stats.hp,
        attack: stats.attack,
        defense: stats.defense,
        piece,
        isOwned: false,
    };
}

/**
 * Checks if a Memoria can be Ascended right now (duplicate copy in Stock OR matching Overlimiter).
 */
export function canMemoriaLimitBreak(item, stockCountByPiece = null) {
    if (!item || item.lbCount >= 4) return false;
    const piece = item.piece || getCatalogPiece(item.pieceId);
    if (!piece || piece.pieceKind === 'LIMIT_BREAK') return false;
    const copies = stockCountByPiece
        ? (stockCountByPiece.get(Number(item.pieceId)) || 0)
        : loadUserMemoriaState().items.filter((it) => it.archive === 0 && it.pieceId === Number(item.pieceId)).length;
    if (copies > 1) return true;
    if (piece.rank === 'RANK_3' && getComposeItemCount('OVER_LIMITTER') > 0) return true;
    if (piece.rank === 'RANK_4' && getComposeItemCount('OVER_LIMITTER_CORE') > 0) return true;
    return false;
}

/**
 * Builds enriched view models for a storage location:
 * - `storage = 0` (or `archive: false`): Main Stock
 * - `storage = 1..4`: Vault N
 * - `archive: true` (legacy): Vault 1
 */
export function getEnrichedMemoriaList({ storage = null, archive = false } = {}) {
    const targetStorage = storage != null ? normalizeArchiveNum(storage) : (archive ? 1 : 0);
    const st = loadUserMemoriaState();
    const map = catalogMapCache;
    if (!map) return [];

    // Precompute equipped decks per owned instance (plus legacy numeric pieceId fallback on strongest copy)
    const legacyEquippedByPiece = new Map();
    const primaryLegacyInstanceId = new Map();
    if (targetStorage === 0) {
        const stockByPiece = new Map();
        for (const it of st.items) {
            if (it.archive !== 0) continue;
            if (!stockByPiece.has(it.pieceId)) stockByPiece.set(it.pieceId, []);
            stockByPiece.get(it.pieceId).push(it);
        }
        for (const [pid, instances] of stockByPiece.entries()) {
            const legacyEq = getEquippedDecksForPieceId(pid);
            if (legacyEq.length > 0) {
                legacyEquippedByPiece.set(pid, legacyEq);
                const sorted = [...instances].sort((a, b) => (b.lbCount - a.lbCount) || (b.level - a.level));
                primaryLegacyInstanceId.set(pid, sorted[0].id);
            }
        }
    }

    // Count copies in Stock per pieceId for `canLB`
    const stockCountByPiece = new Map();
    for (const it of st.items) {
        if (it.archive === 0) {
            stockCountByPiece.set(it.pieceId, (stockCountByPiece.get(it.pieceId) || 0) + 1);
        }
    }

    const list = [];
    for (const it of st.items) {
        if (it.archive !== targetStorage) continue;
        const piece = map.get(Number(it.pieceId));
        if (!piece) continue;
        const maxLevel = getMaxLevel(piece.rank, it.lbCount);
        const level = Math.min(it.level, maxLevel);
        const stats = getParam(piece, level);

        let equipDeck = [];
        if (targetStorage === 0) {
            const direct = getEquippedDecksForInstance(it.id, null);
            const legacy = primaryLegacyInstanceId.get(it.pieceId) === it.id
                ? (legacyEquippedByPiece.get(it.pieceId) || [])
                : [];
            equipDeck = Array.from(new Set([...direct, ...legacy]));
        }

        const canLB = targetStorage === 0 && canMemoriaLimitBreak({ ...it, piece }, stockCountByPiece);
        list.push({
            ...it,
            level,
            maxLevel,
            hp: stats.hp,
            attack: stats.attack,
            defense: stats.defense,
            piece,
            equipFlag: equipDeck.length > 0,
            equipDeck,
            canLB,
            effectTypes: getEffectTypes(piece, it.lbCount),
        });
    }
    return list;
}

export function getEnrichedMemoriaById(userPieceId) {
    const st = loadUserMemoriaState();
    const raw = st.items.find((it) => it.id === String(userPieceId));
    if (!raw) return null;
    const list = getEnrichedMemoriaList({ storage: raw.archive });
    return list.find((m) => m.id === raw.id) || null;
}

export function getOwnedPieceCounts(pieceId) {
    const pid = Number(pieceId);
    const st = loadUserMemoriaState();
    let stock = 0;
    let vault = 0;
    for (const it of st.items) {
        if (it.pieceId !== pid) continue;
        if (it.archive === 0) stock++;
        else vault++;
    }
    return { stock, vault };
}

export function getStorageCount(storageNum = 0) {
    const s = normalizeArchiveNum(storageNum);
    return loadUserMemoriaState().items.filter((it) => it.archive === s).length;
}

export function getStockCount() {
    return getStorageCount(0);
}

export function getVaultCount(setNum = null) {
    if (setNum != null) return getStorageCount(setNum);
    return loadUserMemoriaState().items.filter((it) => it.archive > 0).length;
}

export function getRiche() {
    return getShopBalance('RICHE', false);
}

export function setMemoriaProtect(userPieceId, protect) {
    const st = loadUserMemoriaState();
    const item = st.items.find((it) => it.id === String(userPieceId));
    if (!item) return false;
    item.protect = Boolean(protect);
    saveUserMemoriaState();
    return true;
}

export function sellUserMemoria(userPieceIds) {
    const idSet = new Set((userPieceIds || []).map(String));
    if (idSet.size === 0) return { soldCount: 0, ccGained: 0, afterRiche: getRiche() };
    const st = loadUserMemoriaState();
    let soldCount = 0;
    let ccGained = 0;
    st.items = st.items.filter((it) => {
        if (!idSet.has(it.id)) return true;
        const piece = getCatalogPiece(it.pieceId);
        ccGained += getSellPrice(piece?.rank || 'RANK_1', it.lbCount);
        soldCount++;
        return false;
    });
    saveUserMemoriaState();
    const afterRiche = adjustShopBalance('RICHE', ccGained, false);
    return { soldCount, ccGained, afterRiche };
}

export function moveUserMemoriaToStorage(userPieceIds, targetStorageNum) {
    const target = normalizeArchiveNum(targetStorageNum);
    const idSet = new Set((userPieceIds || []).map(String));
    if (idSet.size === 0) return 0;
    const st = loadUserMemoriaState();
    let moved = 0;
    for (const it of st.items) {
        if (idSet.has(it.id) && it.archive !== target) {
            it.archive = target;
            moved++;
        }
    }
    if (moved > 0) saveUserMemoriaState();
    return moved;
}

export function moveUserMemoriaArchive(userPieceIds, toArchive) {
    return moveUserMemoriaToStorage(userPieceIds, toArchive ? 1 : 0);
}

/**
 * Executes Enhance or Ascend on `baseUserPieceId` consuming either:
 * - `isItem: false`: array of `materialUserPieceIds`
 * - `isItem: true`: array of `itemId` strings (e.g. `['MEMORIA_CIRCUIT', 'MEMORIA_CIRCUIT']`) or map `{ itemId: qty }`
 */
export function executeMemoriaCompose(baseUserPieceId, materials, mode = 'compose', { isItem = false } = {}) {
    const st = loadUserMemoriaState();
    const baseRaw = st.items.find((it) => it.id === String(baseUserPieceId));
    if (!baseRaw) return { ok: false, reason: 'NO_BASE' };
    const piece = getCatalogPiece(baseRaw.pieceId);
    if (!piece) return { ok: false, reason: 'NO_CATALOG' };

    let matModels = [];
    let matIdSet = null;
    let itemCounts = null;
    let materialPieceIds = [];
    let materialItemIds = [];

    if (isItem) {
        itemCounts = {};
        if (Array.isArray(materials)) {
            for (const id of materials) {
                const key = String(id);
                itemCounts[key] = (itemCounts[key] || 0) + 1;
            }
        } else if (materials && typeof materials === 'object') {
            for (const [k, v] of Object.entries(materials)) {
                const qty = Math.max(0, Math.floor(Number(v) || 0));
                if (qty > 0) itemCounts[k] = qty;
            }
        }
        for (const [itemId, qty] of Object.entries(itemCounts)) {
            if (getComposeItemCount(itemId) < qty) {
                return { ok: false, reason: 'NO_ITEMS', itemId };
            }
            const model = getComposeItemPieceModel(itemId);
            if (!model) continue;
            for (let i = 0; i < qty; i++) {
                matModels.push(model);
                if (materialItemIds.length < 10) materialItemIds.push(itemId);
            }
        }
        if (matModels.length === 0) return { ok: false, reason: 'NO_MATERIALS' };
    } else {
        const matIds = (materials || []).map(String).filter((id) => id !== baseRaw.id);
        if (matIds.length === 0) return { ok: false, reason: 'NO_MATERIALS' };
        matIdSet = new Set(matIds);
        for (const it of st.items) {
            if (matIdSet.has(it.id)) {
                const p = getCatalogPiece(it.pieceId);
                if (p) {
                    matModels.push({ ...it, piece: p });
                    materialPieceIds.push(it.pieceId);
                }
            }
        }
        if (matModels.length === 0) return { ok: false, reason: 'NO_MATERIALS' };
    }

    const cost = getComposeCost({ ...baseRaw, piece }, matModels.length);
    const curRiche = getRiche();
    if (cost > curRiche) return { ok: false, reason: 'NO_CC', cost, curRiche };

    const beforeMaxLv = getMaxLevel(piece.rank, baseRaw.lbCount);
    const beforeStats = getParam(piece, baseRaw.level);
    const before = {
        id: baseRaw.id,
        pieceId: baseRaw.pieceId,
        rank: piece.rank,
        level: baseRaw.level,
        maxLevel: beforeMaxLv,
        experience: baseRaw.experience,
        lbCount: baseRaw.lbCount,
        hp: beforeStats.hp,
        attack: beforeStats.attack,
        defense: beforeStats.defense,
    };

    const isLimitBreak = mode === 'limitbreak';
    let successType = 1;
    let expMult = 1;
    if (!isLimitBreak) {
        const roll = Math.random();
        if (roll < 0.06) {
            successType = 3;
            expMult = 2.0;
        } else if (roll < 0.22) {
            successType = 2;
            expMult = 1.5;
        }
    }

    const sim = simulateCompose({ ...baseRaw, piece }, matModels, expMult);
    baseRaw.level = sim.level;
    baseRaw.experience = sim.experience;
    baseRaw.lbCount = sim.lbCount;

    if (isItem && itemCounts) {
        for (const [itemId, qty] of Object.entries(itemCounts)) {
            consumeComposeItem(itemId, qty);
        }
    } else if (matIdSet) {
        st.items = st.items.filter((it) => !matIdSet.has(it.id));
    }
    saveUserMemoriaState();
    const afterRiche = adjustShopBalance('RICHE', -cost, false);

    const after = {
        id: baseRaw.id,
        pieceId: baseRaw.pieceId,
        rank: piece.rank,
        level: baseRaw.level,
        maxLevel: sim.maxLevel,
        experience: baseRaw.experience,
        lbCount: baseRaw.lbCount,
        hp: sim.hp,
        attack: sim.attack,
        defense: sim.defense,
    };

    return {
        ok: true,
        isLimitBreak,
        isItem: Boolean(isItem),
        successType,
        gainedExp: sim.gainedExp,
        cost,
        afterRiche,
        piece,
        before,
        after,
        materialPieceIds,
        materialItemIds,
    };
}

export function setPendingComposeTarget(userPieceId) {
    pendingComposeTargetId = userPieceId ? String(userPieceId) : null;
}

export function getPendingComposeTarget() {
    return pendingComposeTargetId;
}

export function sampleOwnedPieceIds(count = 5) {
    const st = loadUserMemoriaState();
    const pool = st.items.filter((it) => it.archive === 0).map((it) => it.pieceId);
    const unique = Array.from(new Set(pool));
    for (let i = unique.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [unique[i], unique[j]] = [unique[j], unique[i]];
    }
    return unique.slice(0, count);
}
