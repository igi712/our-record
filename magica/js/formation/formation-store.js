// magica/js/formation/formation-store.js — Formation catalog loader and team state persistence.

import { repoUrl } from '../paths.js';

const STORAGE_KEY = 'mrFormationState';
const MEMORIA_SETS_KEY = 'mrMemoriaSets';
const MEMORIA_SET_COUNT = 20;
const DEFAULT_SHEET_ID = 111; // Brave Echelon

function normalizePieceRef(val) {
    if (val == null || val === '') return null;
    if (typeof val === 'string') {
        const s = val.trim();
        if (!s) return null;
        if (/^\d+$/.test(s)) return Number(s);
        return s;
    }
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? n : null;
}

export const SUPPORT_ATTRIBUTES = ['ALL', 'FIRE', 'WATER', 'TIMBER', 'LIGHT', 'DARK'];

export const DECK_TYPE_SUPPORT = 20;
export const DECK_TYPE_ARENA = 21;
export const QUEST_DECK_TYPES = [11, 12, 13, 14, 15, 16, 17, 18, 19];

let catalogPromise = null;
let cachedData = null;
let pendingFormationSession = null;

export function setPendingFormationSession(session) {
    pendingFormationSession = session;
}

export function getPendingFormationSession() {
    return pendingFormationSession;
}

export function clearPendingFormationSession() {
    pendingFormationSession = null;
}

export async function loadFormationData() {
    if (cachedData) return cachedData;
    if (!catalogPromise) {
        catalogPromise = Promise.all([
            fetch(repoUrl('assets/formationCatalog.json')).then((r) => r.json()),
            fetch(repoUrl('assets/charaCards.json')).then((r) => r.json()),
            fetch(repoUrl('assets/charaDetailCatalog.json')).then((r) => r.json()),
            fetch(repoUrl('assets/memoriaCatalog.json')).then((r) => r.json()),
        ]).then(([sheets, cards, detailCatalog, memoriaList]) => {
            const sheetMap = new Map();
            for (const s of sheets) sheetMap.set(Number(s.id), s);

            const cardMap = new Map();
            for (const c of cards) {
                const detail = detailCatalog[String(c.charaId)];
                const matchedCard = detail?.cards?.find((dc) => Number(dc.cardId) === Number(c.displayCardId))
                    || detail?.cards?.[detail.cards.length - 1]
                    || null;
                const enriched = {
                    ...c,
                    commands: matchedCard?.commands || ['MPUP', 'RANGE_H', 'RANGE_V', 'CHARGE', 'CHARGE'],
                    cardSkill: matchedCard?.cardSkill || null,
                    cardMagia: matchedCard?.cardMagia || null,
                    doppelCardMagia: matchedCard?.doppelCardMagia || null,
                    doppelCharaNo: matchedCard?.doppelCharaNo || null,
                };
                cardMap.set(Number(c.charaId), enriched);
            }

            const memoriaMap = new Map();
            for (const m of memoriaList) memoriaMap.set(Number(m.pieceId), m);

            cachedData = {
                sheets,
                sheetMap,
                cards: Array.from(cardMap.values()),
                cardMap,
                memoriaList,
                memoriaMap,
            };
            return cachedData;
        }).catch((err) => {
            catalogPromise = null;
            throw err;
        });
    }
    return catalogPromise;
}

function createDefaultState() {
    const decks = {};
    for (let i = 0; i < QUEST_DECK_TYPES.length; i++) {
        const dt = QUEST_DECK_TYPES[i];
        decks[String(dt)] = {
            deckType: dt,
            name: `Team ${i + 1}`,
            formationSheetId: DEFAULT_SHEET_ID,
            leaderPos: 5,
            slots: {},
        };
    }

    // Starter Team 1: Mikazuki Villa on Brave Echelon (positions 1, 3, 5, 7, 9)
    decks['11'].slots = {
        '5': { charaId: 1001, pieces: [null, null, null, null] },
        '1': { charaId: 1002, pieces: [null, null, null, null] },
        '3': { charaId: 1003, pieces: [null, null, null, null] },
        '7': { charaId: 1004, pieces: [null, null, null, null] },
        '9': { charaId: 1005, pieces: [null, null, null, null] },
    };

    // Support Team (deckType 20: 1=ALL, 2=FIRE, 3=WATER, 4=TIMBER, 5=LIGHT, 6=DARK)
    decks[String(DECK_TYPE_SUPPORT)] = {
        deckType: DECK_TYPE_SUPPORT,
        name: 'Support Team',
        formationSheetId: DEFAULT_SHEET_ID,
        leaderPos: 1,
        slots: {
            '1': { charaId: 1001, pieces: [null, null, null, null] },
            '2': { charaId: 1003, pieces: [null, null, null, null] },
            '3': { charaId: 1002, pieces: [null, null, null, null] },
            '4': { charaId: 1004, pieces: [null, null, null, null] },
            '5': { charaId: 2001, pieces: [null, null, null, null] },
            '6': { charaId: 1005, pieces: [null, null, null, null] },
        },
    };

    // Mirrors Team (deckType 21)
    decks[String(DECK_TYPE_ARENA)] = {
        deckType: DECK_TYPE_ARENA,
        name: 'Mirrors Team',
        formationSheetId: DEFAULT_SHEET_ID,
        leaderPos: 5,
        slots: {
            '5': { charaId: 1001, pieces: [null, null, null, null] },
            '1': { charaId: 1002, pieces: [null, null, null, null] },
            '3': { charaId: 1003, pieces: [null, null, null, null] },
        },
    };

    return {
        activeQuestDeckType: 11,
        decks,
    };
}

function normalizeDeck(deck, fallbackDeck) {
    const base = {
        deckType: Number(deck?.deckType ?? fallbackDeck.deckType),
        name: typeof deck?.name === 'string' && deck.name.trim() ? deck.name.slice(0, 10) : fallbackDeck.name,
        formationSheetId: Number(deck?.formationSheetId || fallbackDeck.formationSheetId || DEFAULT_SHEET_ID),
        leaderPos: Number(deck?.leaderPos || fallbackDeck.leaderPos || 5),
        slots: {},
    };
    const rawSlots = deck?.slots && typeof deck.slots === 'object' ? deck.slots : {};
    for (const [pos, entry] of Object.entries(rawSlots)) {
        if (!entry || !entry.charaId) continue;
        const pieces = Array.isArray(entry.pieces)
            ? [0, 1, 2, 3].map((idx) => normalizePieceRef(entry.pieces[idx]))
            : [null, null, null, null];
        base.slots[String(pos)] = {
            charaId: Number(entry.charaId),
            pieces,
        };
    }
    return base;
}

export function loadFormationState() {
    const def = createDefaultState();
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return def;
        const parsed = JSON.parse(raw);
        const state = {
            activeQuestDeckType: QUEST_DECK_TYPES.includes(Number(parsed?.activeQuestDeckType))
                ? Number(parsed.activeQuestDeckType)
                : 11,
            decks: {},
        };
        for (const [key, fallbackDeck] of Object.entries(def.decks)) {
            state.decks[key] = parsed?.decks?.[key]
                ? normalizeDeck(parsed.decks[key], fallbackDeck)
                : fallbackDeck;
        }
        return state;
    } catch {
        return def;
    }
}

export function saveFormationState(state) {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
}

export function loadMemoriaSets() {
    const sets = [];
    for (let i = 0; i < MEMORIA_SET_COUNT; i++) {
        sets.push({
            setNum: i + 1,
            name: `Memoria Set ${i + 1}`,
            pieces: [null, null, null, null],
        });
    }
    try {
        const raw = localStorage.getItem(MEMORIA_SETS_KEY);
        if (!raw) return sets;
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return sets;
        for (let i = 0; i < MEMORIA_SET_COUNT; i++) {
            const item = parsed[i];
            if (!item || typeof item !== 'object') continue;
            sets[i] = {
                setNum: i + 1,
                name: typeof item.name === 'string' && item.name.trim()
                    ? item.name.slice(0, 14)
                    : `Memoria Set ${i + 1}`,
                pieces: Array.isArray(item.pieces)
                    ? [0, 1, 2, 3].map((idx) => normalizePieceRef(item.pieces[idx]))
                    : [null, null, null, null],
            };
        }
    } catch {}
    return sets;
}

export function saveMemoriaSets(sets) {
    try {
        localStorage.setItem(MEMORIA_SETS_KEY, JSON.stringify(sets));
    } catch {}
}

export function cloneDeck(deck) {
    const slots = {};
    for (const [pos, entry] of Object.entries(deck.slots || {})) {
        if (!entry || !entry.charaId) continue;
        slots[String(pos)] = {
            charaId: Number(entry.charaId),
            pieces: [0, 1, 2, 3].map((i) => normalizePieceRef(entry.pieces?.[i])),
        };
    }
    return {
        deckType: Number(deck.deckType),
        name: String(deck.name || ''),
        formationSheetId: Number(deck.formationSheetId || DEFAULT_SHEET_ID),
        leaderPos: Number(deck.leaderPos || 5),
        slots,
    };
}

export function decksEqual(a, b) {
    if (!a || !b) return false;
    if (a.deckType !== b.deckType) return false;
    if (a.name !== b.name) return false;
    if (a.formationSheetId !== b.formationSheetId) return false;
    if (a.leaderPos !== b.leaderPos) return false;
    const keysA = Object.keys(a.slots || {}).filter((k) => a.slots[k]?.charaId).sort();
    const keysB = Object.keys(b.slots || {}).filter((k) => b.slots[k]?.charaId).sort();
    if (keysA.length !== keysB.length) return false;
    for (let i = 0; i < keysA.length; i++) {
        const k = keysA[i];
        if (k !== keysB[i]) return false;
        const sa = a.slots[k];
        const sb = b.slots[k];
        if (sa.charaId !== sb.charaId) return false;
        for (let p = 0; p < 4; p++) {
            if ((sa.pieces?.[p] || null) !== (sb.pieces?.[p] || null)) return false;
        }
    }
    return true;
}

export function getActiveLeaderCard(data) {
    const state = loadFormationState();
    const deck = state.decks[String(state.activeQuestDeckType)] || state.decks['11'];
    if (deck) {
        const leaderEntry = deck.slots?.[String(deck.leaderPos)];
        if (leaderEntry?.charaId && data.cardMap.has(leaderEntry.charaId)) {
            return data.cardMap.get(leaderEntry.charaId);
        }
        for (const entry of Object.values(deck.slots || {})) {
            if (entry?.charaId && data.cardMap.has(entry.charaId)) {
                return data.cardMap.get(entry.charaId);
            }
        }
    }
    return data.cardMap.get(1001) || data.cards[0] || null;
}

export function computeSlotStats(card, pieceIds, memoriaMap, resolveRef = null) {
    const baseHp = (Number(card.hp) || 0) + (Number(card.addendHp) || 0);
    const baseAtk = (Number(card.attack) || 0) + (Number(card.addendAttack) || 0);
    const baseDef = (Number(card.defense) || 0) + (Number(card.addendDefense) || 0);
    let memoriaHp = 0;
    let memoriaAttack = 0;
    let memoriaDefense = 0;
    for (const pid of pieceIds || []) {
        if (!pid) continue;
        const m = typeof resolveRef === 'function' ? resolveRef(pid) : memoriaMap.get(Number(pid));
        if (!m) continue;
        memoriaHp += Number(m.hp) || 0;
        memoriaAttack += Number(m.attack) || 0;
        memoriaDefense += Number(m.defense) || 0;
    }
    return {
        hp: baseHp,
        attack: baseAtk,
        defense: baseDef,
        memoriaHp,
        memoriaAttack,
        memoriaDefense,
        addHp: baseHp + memoriaHp,
        addAttack: baseAtk + memoriaAttack,
        addDefense: baseDef + memoriaDefense,
    };
}

export function getSlotMaxMemoria(card) {
    return Math.min(4, Math.max(1, (Number(card?.revision) || 0) + 1));
}

export function isMemoriaAllowedForChara(memoria, charaId, card = null) {
    if (!memoria) return false;
    if (Array.isArray(memoria.charaIds) && memoria.charaIds.length > 0) {
        if (!memoria.charaIds.includes(Number(charaId))) return false;
    } else if (Array.isArray(memoria.charaNames) && memoria.charaNames.length > 0) {
        const cardName = card?.name || '';
        if (!cardName || !memoria.charaNames.includes(cardName)) return false;
    }
    if (memoria.attributeId && memoria.attributeId !== 'ALL' && card?.attributeId) {
        if (memoria.attributeId !== card.attributeId) return false;
    }
    return true;
}

export function buildAutoDeck(deckCatType, sheet, { attributes = ['ALL'], type = 'attack' }, data) {
    const isSupport = deckCatType === 'support';
    const posArr = isSupport ? [1, 2, 3, 4, 5, 6] : (sheet?.posArr || [1, 3, 5, 7, 9]);

    const statValue = (card) => {
        if (type === 'defense') return (card.defense || 0) + (card.addendDefense || 0);
        if (type === 'hp') return (card.hp || 0) + (card.addendHp || 0);
        return (card.attack || 0) + (card.addendAttack || 0);
    };

    const sortedCards = [...data.cards].sort((a, b) => statValue(b) - statValue(a) || a.charaId - b.charaId);
    const slots = {};
    const usedCharas = new Set();

    if (isSupport) {
        // 1=ALL, 2=FIRE, 3=WATER, 4=TIMBER, 5=LIGHT, 6=DARK
        for (let i = 0; i < posArr.length; i++) {
            const pos = posArr[i];
            const reqAtt = SUPPORT_ATTRIBUTES[i];
            const pick = sortedCards.find((c) => !usedCharas.has(c.charaId) && (reqAtt === 'ALL' || c.attributeId === reqAtt));
            if (pick) {
                usedCharas.add(pick.charaId);
                slots[String(pos)] = { charaId: pick.charaId, pieces: [null, null, null, null] };
            }
        }
    } else {
        const useAll = !attributes.length || attributes.includes('ALL');
        const attSet = new Set(attributes);
        let pool = useAll ? sortedCards : sortedCards.filter((c) => attSet.has(c.attributeId));
        if (pool.length === 0) pool = sortedCards;
        for (const pos of posArr) {
            const pick = pool.find((c) => !usedCharas.has(c.charaId));
            if (!pick) break;
            usedCharas.add(pick.charaId);
            slots[String(pos)] = { charaId: pick.charaId, pieces: [null, null, null, null] };
        }
    }

    // Auto-equip Memoria: alternate ABILITY, SKILL, ABILITY, SKILL
    const memoriaScore = (m) => {
        if (type === 'defense') return (m.hp || 0) + (m.defense || 0);
        if (type === 'hp') return (m.hp || 0) * 2 + (m.attack || 0) + (m.defense || 0);
        return (m.hp || 0) + (m.attack || 0);
    };
    const abilityList = data.memoriaList
        .filter((m) => m.pieceType === 'ABILITY')
        .sort((a, b) => memoriaScore(b) - memoriaScore(a));
    const skillList = data.memoriaList
        .filter((m) => m.pieceType === 'SKILL')
        .sort((a, b) => memoriaScore(b) - memoriaScore(a));

    const usedPieces = new Set();
    const pattern = ['ABILITY', 'SKILL', 'ABILITY', 'SKILL'];

    for (const pos of posArr) {
        const entry = slots[String(pos)];
        if (!entry) continue;
        const card = data.cardMap.get(entry.charaId);
        const maxSlots = getSlotMaxMemoria(card);
        for (let s = 0; s < maxSlots; s++) {
            const list = pattern[s] === 'ABILITY' ? abilityList : skillList;
            const pick = list.find((m) => !usedPieces.has(m.pieceId) && isMemoriaAllowedForChara(m, entry.charaId, card));
            if (pick) {
                usedPieces.add(pick.pieceId);
                entry.pieces[s] = pick.pieceId;
            }
        }
    }

    const firstPos = posArr.find((p) => slots[String(p)]) ?? posArr[0];
    return { slots, leaderPos: firstPos };
}
