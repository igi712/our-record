// magica/js/mission/mission-store.js — Mission catalog loader, progression state, reward crediting, and badge tracking.

import { repoUrl } from '../paths.js';
import { loadGachaState, saveGachaState } from '../gacha/gacha-store.js';
import { adjustShopBalance, adjustShopOwnedCountByKey } from '../shop-top.js';
import { addUserMemoria } from '../memoria/memoria-store.js';
import { addPresent } from '../present-list.js';
import { loadScene0Progress } from '../scene0-state.js';

const CATALOG_URL = repoUrl('assets/missionCatalog.json');
const STORAGE_KEY = 'mrMissionState';

const SHOP_BALANCE_ITEMS = new Set([
    'RICHE',
    'PRISM',
    'DAILY_COIN',
    'ARENA_COIN',
    'YELL',
    'DESTINY_CRYSTAL',
]);

let catalogCache = null;
let catalogPromise = null;
let stateCache = null;

function pad2(n) {
    return String(n).padStart(2, '0');
}

export function formatTodayKey(now = new Date()) {
    return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function formatTimestamp(now = new Date()) {
    return `${now.getFullYear()}/${pad2(now.getMonth() + 1)}/${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
}

export async function loadMissionCatalog() {
    if (catalogCache) return catalogCache;
    if (!catalogPromise) {
        catalogPromise = fetch(CATALOG_URL)
            .then((r) => {
                if (!r.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${r.status}`);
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

export function getMissionCatalogSync() {
    return catalogCache;
}

function buildDefaultState(catalog) {
    const today = formatTodayKey();
    const ts = formatTimestamp();

    const state = {
        version: 1,
        dailyDate: today,
        lastLoginDate: today,
        loginDays: 7,
        dailyProgress: {
            119: 1, // Clear 1 Story (claimable)
            116: 3, // Clear 3 Stories (claimable)
            120: 3, // Clear 5 Stories (3/5)
            118: 3, // Clear 10 Stories (3/10)
            125: 1, // Battle in Mirrors 1 time (claimable)
            122: 1, // Battle in Mirrors 3 times (1/3)
            126: 1, // Battle in Mirrors 5 times (1/5)
            131: 0, // Enhance Memoria 1 time (live-tracked!)
        },
        dailyReceived: {},
        totalProgress: {
            CLEAR_MAIN_CHAPTER: 3,
            CLEAR_MAIN_CHAPTER_2: 0,
            CLEAR_SUB_CHAPTER: 1,
            CLEAR_SUB_CHAPTER_2: 0,
            CLEAR_CHARA_STORY: 3,
            LOGIN_DAYS: 7,
            USER_RANK: 25,
            COMPOSE_CARD: 1,
            COMPOSE_PIECE: 1,
            EQUIPMENT_PIECE: 1,
            SAVE_SUPPORT_DECK: 1,
            CHANGE_PASSWORD: 0,
            CARD_LEVEL_MAX: 2,
            CUSTOMIZE_CARD: 5,
            EVOLVE_CARD: 2,
            LIMIT_BREAK_CARD: 1,
            CARD_EPISODE_LEVEL_MAX: 1,
            MAGIA_LEVEL_UP: 3,
            MAGIA_LEVEL_MAX: 1,
            OPEN_DOPPEL: 1,
            ARENA_BATTLE: 5,
            ARENA_WIN: 3,
            OPEN_ENHANCEMENT_CELL: 10,
            OPEN_ATB_ENHANCEMENT_CELL: 10,
        },
        totalReceived: {},
        limitedProgress: {
            // Group 124 (Magical Girl Growth Support): mix of single & Set (isDetailView) ready to claim
            300301: 1,
            300302: 5,
            300303: 10,
            300304: 15, // Set reward (isDetailView)
            300305: 15,
            300306: 15,
            300307: 15,
            300308: 1,
            300309: 5,  // Set reward (isDetailView)
            300310: 5,
            300311: 1,  // Set reward (isDetailView)
            300312: 2,
            300313: 2,
            300314: 3,  // Set reward (isDetailView)
            300315: 3,
            300326: 5,
            300327: 5,
            300328: 5,
            // Group 230 (scene0 Missions): Film 1 ready to claim
            300801: 1,
        },
        limitedReceived: {},
        doppelProgress: {},
        doppelReceived: {},
        panelProgress: {
            // Card 1 (68): 7 received, 2 ready to claim -> claiming both completes Card 1 & unlocks Card 2!
            300105: 1,
            300102: 2,
            300103: 1,
            300104: 3,
            300101: 1,
            300106: 1,
            300107: 1,
            300108: 1, // Ready to claim
            300109: 1, // Ready to claim
            // Card 2 (76): locked until Card 1 is completed; mix of cleared & uncleared once unlocked
            300205: 2,
            300202: 1,
            300203: 1,
            300204: 3,
            300201: 25,
            300206: 3,
            300207: 7,
            300208: 0,
            300209: 3,
        },
        panelReceived: {
            300105: ts,
            300102: ts,
            300103: ts,
            300104: ts,
            300101: ts,
            300106: ts,
            300107: ts,
        },
    };

    // Seed Doppel Challenge progress across the 8 characters
    if (catalog?.doppelGroups) {
        for (const group of catalog.doppelGroups) {
            const list = group.challenges || [];
            if (group.charaNo === 1001) {
                // Iroha: 31/33 received, last 2 ready to Receive so user can experience the gauge-up & Doppel Complete animation!
                list.forEach((c, idx) => {
                    state.doppelProgress[c.id] = c.count;
                    if (idx < list.length - 2) {
                        state.doppelReceived[c.id] = ts;
                    }
                });
            } else if (group.charaNo === 1002 || group.charaNo === 1003 || group.charaNo === 1005) {
                // Yachiyo, Tsuruno, Felicia: first 12 received, next 3 claimable, rest in progress
                list.forEach((c, idx) => {
                    if (idx < 12) {
                        state.doppelProgress[c.id] = c.count;
                        state.doppelReceived[c.id] = ts;
                    } else if (idx < 15) {
                        state.doppelProgress[c.id] = c.count;
                    } else {
                        state.doppelProgress[c.id] = 0;
                    }
                });
            } else if (group.charaNo === 2003 || group.charaNo === 4001) {
                // Homura (Glasses), Oriko: first 4 received, next 2 claimable
                list.forEach((c, idx) => {
                    if (idx < 4) {
                        state.doppelProgress[c.id] = c.count;
                        state.doppelReceived[c.id] = ts;
                    } else if (idx < 6) {
                        state.doppelProgress[c.id] = c.count;
                    } else {
                        state.doppelProgress[c.id] = 0;
                    }
                });
            } else {
                // Sana (1004), Kaede (1011): first 2 claimable, rest uncleared
                list.forEach((c, idx) => {
                    state.doppelProgress[c.id] = idx < 2 ? c.count : 0;
                });
            }
        }
    }

    return state;
}

function ensureDailyRollover(st) {
    const today = formatTodayKey();
    let changed = false;
    if (st.dailyDate !== today) {
        st.dailyDate = today;
        st.dailyProgress = {};
        st.dailyReceived = {};
        changed = true;
    }
    if (st.lastLoginDate !== today) {
        st.lastLoginDate = today;
        st.loginDays = Math.max(1, Number(st.loginDays || 0) + 1);
        st.totalProgress = st.totalProgress || {};
        st.totalProgress.LOGIN_DAYS = Math.max(Number(st.totalProgress.LOGIN_DAYS || 0), st.loginDays);
        changed = true;
    }
    return changed;
}

function syncExternalProgress(st) {
    // Sync scene0 cleared films into group 230 (300801..301201)
    try {
        const s0 = loadScene0Progress();
        if (s0?.clearedDays && typeof s0.clearedDays === 'object') {
            const filmMissionMap = [
                [1, 300801],
                [2, 300802],
                [4, 300901],
                [7, 301001],
                [11, 301101],
                [13, 301201],
            ];
            for (const [filmNo, cid] of filmMissionMap) {
                const days = s0.clearedDays[String(filmNo)] || s0.clearedDays[filmNo];
                if (Array.isArray(days) && days.length > 0) {
                    st.limitedProgress[cid] = Math.max(Number(st.limitedProgress[cid] || 0), 1);
                }
            }
        }
    } catch {}
}

export function loadMissionState(catalog = catalogCache) {
    if (stateCache) {
        if (ensureDailyRollover(stateCache)) saveMissionState(stateCache);
        syncExternalProgress(stateCache);
        return stateCache;
    }
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                stateCache = {
                    version: 1,
                    dailyDate: parsed.dailyDate || formatTodayKey(),
                    lastLoginDate: parsed.lastLoginDate || formatTodayKey(),
                    loginDays: Number(parsed.loginDays) || 7,
                    dailyProgress: parsed.dailyProgress && typeof parsed.dailyProgress === 'object' ? parsed.dailyProgress : {},
                    dailyReceived: parsed.dailyReceived && typeof parsed.dailyReceived === 'object' ? parsed.dailyReceived : {},
                    totalProgress: parsed.totalProgress && typeof parsed.totalProgress === 'object' ? parsed.totalProgress : {},
                    totalReceived: parsed.totalReceived && typeof parsed.totalReceived === 'object' ? parsed.totalReceived : {},
                    limitedProgress: parsed.limitedProgress && typeof parsed.limitedProgress === 'object' ? parsed.limitedProgress : {},
                    limitedReceived: parsed.limitedReceived && typeof parsed.limitedReceived === 'object' ? parsed.limitedReceived : {},
                    doppelProgress: parsed.doppelProgress && typeof parsed.doppelProgress === 'object' ? parsed.doppelProgress : {},
                    doppelReceived: parsed.doppelReceived && typeof parsed.doppelReceived === 'object' ? parsed.doppelReceived : {},
                    panelProgress: parsed.panelProgress && typeof parsed.panelProgress === 'object' ? parsed.panelProgress : {},
                    panelReceived: parsed.panelReceived && typeof parsed.panelReceived === 'object' ? parsed.panelReceived : {},
                };
                if (ensureDailyRollover(stateCache)) saveMissionState(stateCache);
                syncExternalProgress(stateCache);
                return stateCache;
            }
        }
    } catch {}

    stateCache = buildDefaultState(catalog);
    syncExternalProgress(stateCache);
    if (catalog) saveMissionState(stateCache);
    return stateCache;
}

export function saveMissionState(state = stateCache) {
    if (!state) return;
    stateCache = state;
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {}
    dispatchMissionChange();
}

function dispatchMissionChange() {
    const count = catalogCache ? getClaimableMissionCount(catalogCache) : null;
    window.dispatchEvent(new CustomEvent('mrv2:missionStateChange', { detail: { count } }));
}

export function resetMissionState() {
    stateCache = null;
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {}
    if (catalogCache) {
        loadMissionState(catalogCache);
        saveMissionState(stateCache);
    } else {
        dispatchMissionChange();
    }
}

export function getMissionProgressSummary() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return { hasData: false, label: 'Default' };
        const st = JSON.parse(raw);
        const totalClaimed =
            Object.keys(st.dailyReceived || {}).length +
            Object.keys(st.totalReceived || {}).length +
            Object.keys(st.limitedReceived || {}).length +
            Object.keys(st.doppelReceived || {}).length +
            Object.keys(st.panelReceived || {}).length;
        return {
            hasData: true,
            label: `${totalClaimed} claimed`,
        };
    } catch {
        return { hasData: false, label: 'Default' };
    }
}

// ---------------------------------------------------------------------------
// Query helpers matching original MissionTopView / DoppelMissionTop / PanelMissionTop
// ---------------------------------------------------------------------------

export function getDailyMissionEntries(catalog = catalogCache) {
    if (!catalog) return [];
    const st = loadMissionState(catalog);
    const todayPrefix = formatTodayKey().replace(/-/g, '/');
    const out = [];
    for (const c of catalog.daily || []) {
        const recAt = st.dailyReceived[c.id];
        if (recAt && String(recAt).slice(0, 10) === todayPrefix) continue;
        const clearedCount = Math.max(0, Number(st.dailyProgress[c.id] || 0));
        out.push({
            challengeId: c.id,
            challenge: c,
            clearedCount,
            receivedAt: recAt || null,
            isClear: clearedCount >= c.count,
        });
    }
    return out.sort((a, b) => {
        const sa = a.isClear ? -999 + a.challenge.sortKey : a.challenge.sortKey;
        const sb = b.isClear ? -999 + b.challenge.sortKey : b.challenge.sortKey;
        return sa - sb || a.challengeId - b.challengeId;
    });
}

export function getTotalMissionEntries(catalog = catalogCache) {
    if (!catalog) return [];
    const st = loadMissionState(catalog);
    const out = [];
    for (const c of catalog.total || []) {
        if (st.totalReceived[c.id]) continue;
        if (c.requiredChallengeId && !st.totalReceived[c.requiredChallengeId]) continue;
        const clearedCount = Math.max(0, Number(st.totalProgress[c.bean] || 0));
        out.push({
            challengeId: c.id,
            challenge: c,
            clearedCount,
            receivedAt: null,
            isClear: clearedCount >= c.count,
        });
    }
    return out.sort((a, b) => {
        const sa = a.isClear ? -999 + a.challenge.sortKey : a.challenge.sortKey;
        const sb = b.isClear ? -999 + b.challenge.sortKey : b.challenge.sortKey;
        return sa - sb || a.challengeId - b.challengeId;
    });
}

function getLimitedGroupClearedNonMetaCount(group, st) {
    let n = 0;
    for (const c of group.challenges || []) {
        if (c.bean === 'CLEAR_MISSION_IN_GROUP_COUNT') continue;
        if (st.limitedReceived[c.id] || Number(st.limitedProgress[c.id] || 0) >= c.count) {
            n++;
        }
    }
    return n;
}

export function getLimitedGroupViews(catalog = catalogCache) {
    if (!catalog) return [];
    const st = loadMissionState(catalog);
    const nowMs = Date.now();
    const out = [];

    for (const g of catalog.limitedGroups || []) {
        const startMs = Date.parse(g.startAt);
        const endMs = Date.parse(g.endAt || g.closeAt);
        const closeMs = Date.parse(g.closeAt || g.endAt);
        const openFlag = (!Number.isFinite(startMs) || startMs <= nowMs) && (!Number.isFinite(closeMs) || closeMs >= nowMs);
        if (!openFlag) continue;

        const isGracePeriod = Number.isFinite(endMs) && Number.isFinite(closeMs) && nowMs > endMs && nowMs <= closeMs;
        const clearedInGroup = getLimitedGroupClearedNonMetaCount(g, st);

        const entries = [];
        for (const c of g.challenges || []) {
            if (st.limitedReceived[c.id]) continue;
            const clearedCount = c.bean === 'CLEAR_MISSION_IN_GROUP_COUNT'
                ? clearedInGroup
                : Math.max(0, Number(st.limitedProgress[c.id] || 0));
            const isClear = clearedCount >= c.count;
            if (isGracePeriod && !isClear) continue;
            entries.push({
                challengeId: c.id,
                challenge: c,
                clearedCount,
                receivedAt: null,
                isClear,
            });
        }

        // Original JP behavior: hide COMPOSE_SUPPORT tab once all missions in the group are claimed
        if (g.viewType === 'COMPOSE_SUPPORT' && entries.length === 0) continue;

        entries.sort((a, b) => {
            const sa = a.isClear ? -999 + a.challenge.sortKey : a.challenge.sortKey;
            const sb = b.isClear ? -999 + b.challenge.sortKey : b.challenge.sortKey;
            return sa - sb || a.challengeId - b.challengeId;
        });

        const claimableCount = entries.filter((e) => e.isClear).length;
        out.push({
            ...g,
            checkId: `e_${g.id}`,
            entries,
            claimableCount,
            isGracePeriod,
        });
    }
    return out;
}

export function getDoppelGroupViews(catalog = catalogCache) {
    if (!catalog) return [];
    const st = loadMissionState(catalog);
    return (catalog.doppelGroups || []).map((g) => {
        let claimableCount = 0;
        let receivedCount = 0;
        const allEntries = (g.challenges || []).map((c) => {
            const recAt = st.doppelReceived[c.id] || null;
            const clearedCount = Math.max(0, Number(st.doppelProgress[c.id] || 0));
            const isClear = clearedCount >= c.count;
            if (recAt) receivedCount++;
            else if (isClear) claimableCount++;
            return {
                challengeId: c.id,
                challenge: c,
                clearedCount,
                receivedAt: recAt,
                isClear,
            };
        });
        const sortedAll = allEntries.slice().sort((a, b) => {
            const sa = a.isClear ? -999 + a.challenge.sortKey : a.challenge.sortKey;
            const sb = b.isClear ? -999 + b.challenge.sortKey : b.challenge.sortKey;
            return sa - sb || a.challengeId - b.challengeId;
        });
        const visibleEntries = sortedAll.filter((e) => !e.receivedAt);
        const totalLength = allEntries.length;
        return {
            charaNo: g.charaNo,
            name: g.name,
            totalLength,
            receivedCount,
            claimableCount,
            isComplete: totalLength > 0 && receivedCount >= totalLength,
            progressPercent: totalLength > 0 ? (receivedCount / totalLength) * 100 : 100,
            entries: visibleEntries,
            allEntries: sortedAll,
        };
    });
}

export function isPanelGroupComplete(panelId, catalog = catalogCache) {
    if (!catalog) return false;
    const st = loadMissionState(catalog);
    const group = (catalog.panelGroups || []).find((g) => g.id === Number(panelId));
    if (!group || !group.challenges?.length) return false;
    return group.challenges.every((c) => Boolean(st.panelReceived[c.id]));
}

export function getPanelGroupViews(catalog = catalogCache) {
    if (!catalog) return [];
    const st = loadMissionState(catalog);
    return (catalog.panelGroups || []).map((g) => {
        const isLocked = g.requiredGroupId ? !isPanelGroupComplete(g.requiredGroupId, catalog) : false;
        const tiles = (g.challenges || []).slice(0, 9);
        const lastChallenge = (g.challenges || [])[9] || null;

        let tilesReceivedCount = 0;
        const tileEntries = tiles.map((c) => {
            const recAt = st.panelReceived[c.id] || null;
            const clearedCount = Math.max(0, Number(st.panelProgress[c.id] || 0));
            const isClear = clearedCount >= c.count;
            if (recAt) tilesReceivedCount++;
            return {
                challengeId: c.id,
                challenge: c,
                clearedCount,
                receivedAt: recAt,
                isClear,
                isLast: false,
            };
        });

        let lastEntry = null;
        if (lastChallenge) {
            const recAt = st.panelReceived[lastChallenge.id] || null;
            const clearedCount = tilesReceivedCount;
            lastEntry = {
                challengeId: lastChallenge.id,
                challenge: lastChallenge,
                clearedCount,
                receivedAt: recAt,
                isClear: clearedCount >= lastChallenge.count,
                isLast: true,
            };
        }

        const allEntries = lastEntry ? [...tileEntries, lastEntry] : tileEntries;
        const claimableCount = isLocked
            ? 0
            : allEntries.filter((e) => !e.receivedAt && e.isClear).length;
        const isComplete = allEntries.length > 0 && allEntries.every((e) => Boolean(e.receivedAt));

        return {
            ...g,
            isLocked,
            isComplete,
            claimableCount,
            tileEntries,
            lastEntry,
            allEntries,
        };
    });
}

export function getClaimableMissionCount(catalog = catalogCache) {
    if (!catalog) return 0;
    let total = 0;
    total += getDailyMissionEntries(catalog).filter((e) => e.isClear).length;
    total += getTotalMissionEntries(catalog).filter((e) => e.isClear).length;
    for (const g of getLimitedGroupViews(catalog)) total += g.claimableCount;
    for (const g of getDoppelGroupViews(catalog)) total += g.claimableCount;
    for (const g of getPanelGroupViews(catalog)) total += g.claimableCount;
    return total;
}

// ---------------------------------------------------------------------------
// Reward granting (credits Gacha / Shop / Memoria / Present Box stores)
// ---------------------------------------------------------------------------

export function grantMissionRewards(rewardList) {
    if (!Array.isArray(rewardList) || rewardList.length === 0) return { hasCard: false };
    let hasCard = false;
    let gachaDirty = false;
    let gachaSt = null;

    const getGacha = () => {
        if (!gachaSt) gachaSt = loadGachaState();
        return gachaSt;
    };

    for (const r of rewardList) {
        if (!r) continue;
        const qty = Math.max(1, Math.floor(Number(r.quantity) || 1));
        switch (r.presentType) {
            case 'ITEM': {
                const code = String(r.itemId || '').toUpperCase();
                if (code === 'PRESENTED_MONEY' || code === 'MONEY') {
                    const g = getGacha();
                    g.money = (Number(g.money) || 0) + qty;
                    gachaDirty = true;
                } else if (code === 'GACHA_TICKET') {
                    const g = getGacha();
                    g.gachaTickets = (Number(g.gachaTickets) || 0) + qty;
                    gachaDirty = true;
                } else if (code === 'GACHA10_TICKET') {
                    const g = getGacha();
                    g.gacha10Tickets = (Number(g.gacha10Tickets) || 0) + qty;
                    gachaDirty = true;
                } else if (code === 'YELL') {
                    const g = getGacha();
                    g.yell = (Number(g.yell) || 0) + qty;
                    gachaDirty = true;
                    try { adjustShopBalance('YELL', qty, false); } catch {}
                } else if (SHOP_BALANCE_ITEMS.has(code)) {
                    try { adjustShopBalance(code, qty, false); } catch {}
                } else if (code) {
                    try { adjustShopOwnedCountByKey(`ITEM:${code}`, qty); } catch {}
                }
                break;
            }
            case 'RICHE': {
                try { adjustShopBalance('RICHE', qty, false); } catch {}
                break;
            }
            case 'GIFT': {
                const gid = Number(r.genericId);
                if (gid) {
                    try { adjustShopOwnedCountByKey(`GIFT:${gid}`, qty); } catch {}
                }
                break;
            }
            case 'PIECE':
            case 'MAXPIECE': {
                const pid = Number(r.pieceId || r.genericId);
                if (pid) {
                    const isMax = r.presentType === 'MAXPIECE';
                    for (let i = 0; i < qty; i++) {
                        try {
                            addUserMemoria(pid, { level: isMax ? 50 : 1, lbCount: isMax ? 4 : 0 });
                        } catch {}
                    }
                }
                break;
            }
            case 'CARD': {
                hasCard = true;
                try {
                    addPresent({
                        presentType: 'CARD',
                        itemId: `card_${r.cardId}`,
                        cardId: r.cardId,
                        displayName: r.displayName || `Magical Girl ${r.cardId}`,
                        quantity: qty,
                        presentComment: 'Mission Reward',
                        category: 'OTHER',
                    });
                } catch {}
                break;
            }
            default:
                break;
        }
    }

    if (gachaDirty && gachaSt) {
        try { saveGachaState(gachaSt); } catch {}
    }

    return { hasCard };
}

// ---------------------------------------------------------------------------
// Claim mutations
// ---------------------------------------------------------------------------

export function claimMission(scope, challengeId, catalog = catalogCache) {
    if (!catalog) return { ok: false, count: 0 };
    const st = loadMissionState(catalog);
    const id = Number(challengeId);
    const nowTs = formatTimestamp();

    let entry = null;
    if (scope === 'daily') {
        entry = getDailyMissionEntries(catalog).find((e) => e.challengeId === id && e.isClear);
        if (!entry) return { ok: false, count: 0 };
        st.dailyReceived[id] = nowTs;
    } else if (scope === 'total') {
        entry = getTotalMissionEntries(catalog).find((e) => e.challengeId === id && e.isClear);
        if (!entry) return { ok: false, count: 0 };
        st.totalReceived[id] = nowTs;
    } else if (scope === 'doppel') {
        for (const g of getDoppelGroupViews(catalog)) {
            const found = g.entries.find((e) => e.challengeId === id && e.isClear);
            if (found) { entry = found; break; }
        }
        if (!entry) return { ok: false, count: 0 };
        st.doppelReceived[id] = nowTs;
    } else if (scope === 'panel') {
        for (const g of getPanelGroupViews(catalog)) {
            if (g.isLocked) continue;
            const found = g.allEntries.find((e) => e.challengeId === id && !e.receivedAt && e.isClear);
            if (found) { entry = found; break; }
        }
        if (!entry) return { ok: false, count: 0 };
        st.panelReceived[id] = nowTs;
    } else {
        // Limited group scope ('e_<groupId>')
        const g = getLimitedGroupViews(catalog).find((x) => x.checkId === scope);
        entry = g?.entries.find((e) => e.challengeId === id && e.isClear);
        if (!entry) return { ok: false, count: 0 };
        st.limitedReceived[id] = nowTs;
    }

    const { hasCard } = grantMissionRewards(entry.challenge.rewardList);
    saveMissionState(st);
    return { ok: true, count: 1, hasCard, challenge: entry.challenge };
}

export function claimAllMissions(scope, catalog = catalogCache) {
    if (!catalog) return { ok: false, count: 0, ids: [] };
    const st = loadMissionState(catalog);
    const nowTs = formatTimestamp();
    let targets = [];

    if (scope === 'daily') {
        targets = getDailyMissionEntries(catalog).filter((e) => e.isClear);
        for (const e of targets) st.dailyReceived[e.challengeId] = nowTs;
    } else if (scope === 'total') {
        targets = getTotalMissionEntries(catalog).filter((e) => e.isClear);
        for (const e of targets) st.totalReceived[e.challengeId] = nowTs;
    } else {
        const g = getLimitedGroupViews(catalog).find((x) => x.checkId === scope);
        targets = (g?.entries || []).filter((e) => e.isClear);
        for (const e of targets) st.limitedReceived[e.challengeId] = nowTs;
    }

    if (targets.length === 0) return { ok: false, count: 0, ids: [] };

    let hasCard = false;
    for (const e of targets) {
        const res = grantMissionRewards(e.challenge.rewardList);
        if (res.hasCard) hasCard = true;
    }
    saveMissionState(st);
    return {
        ok: true,
        count: targets.length,
        hasCard,
        ids: targets.map((e) => e.challengeId),
    };
}

// ---------------------------------------------------------------------------
// Live progress hooks from other screens (Memoria, Formation, Quests, scene0)
// ---------------------------------------------------------------------------

export function recordMissionProgress(eventType, amount = 1, meta = {}) {
    const delta = Math.max(1, Math.floor(Number(amount) || 1));
    const st = loadMissionState(catalogCache);
    let dirty = false;

    const bumpDaily = (id) => {
        st.dailyProgress[id] = Number(st.dailyProgress[id] || 0) + delta;
        dirty = true;
    };
    const bumpTotal = (bean) => {
        st.totalProgress[bean] = Number(st.totalProgress[bean] || 0) + delta;
        dirty = true;
    };
    const bumpLimited = (ids) => {
        for (const id of ids) {
            st.limitedProgress[id] = Number(st.limitedProgress[id] || 0) + delta;
        }
        dirty = true;
    };
    const bumpPanel = (id) => {
        st.panelProgress[id] = Number(st.panelProgress[id] || 0) + delta;
        dirty = true;
    };

    switch (eventType) {
        case 'COMPOSE_PIECE':
            bumpDaily(131);
            bumpTotal('COMPOSE_PIECE');
            bumpPanel(300109);
            break;
        case 'EQUIPMENT_PIECE':
            bumpTotal('EQUIPMENT_PIECE');
            bumpPanel(300108);
            break;
        case 'SAVE_SUPPORT_DECK':
            bumpTotal('SAVE_SUPPORT_DECK');
            bumpPanel(300107);
            break;
        case 'CLEAR_QUEST': {
            bumpDaily(119);
            bumpDaily(116);
            bumpDaily(120);
            bumpDaily(118);
            const qt = String(meta?.questType || '').toUpperCase();
            if (qt === 'MAIN') {
                bumpLimited([300301, 300302, 300303, 300304, 300305, 300306, 300307]);
                bumpPanel(300101);
            } else if (qt === 'SUB') {
                bumpLimited([300311, 300312, 300313]);
            } else if (qt === 'CHARA') {
                bumpTotal('CLEAR_CHARA_STORY');
                bumpLimited([300308, 300309, 300310]);
            } else if (qt === 'EVENT' || qt === 'LABYRINTH') {
                bumpLimited([300314, 300315, 300316, 300317, 300318, 300319, 300320, 300321, 300322, 300323, 300324, 300325]);
                bumpPanel(300106);
            }
            break;
        }
        case 'CLEAR_SCENE0_FILM': {
            const filmMap = { 1: 300801, 2: 300802, 4: 300901, 7: 301001, 11: 301101, 13: 301201 };
            const cid = filmMap[Number(meta?.film)];
            if (cid) bumpLimited([cid]);
            break;
        }
        default:
            break;
    }

    if (dirty) saveMissionState(st);
}

// ---------------------------------------------------------------------------
// Page link normalization (maps original client links to implemented SPA routes)
// ---------------------------------------------------------------------------

export function resolveMissionPageLink(rawLink) {
    const link = String(rawLink || '').trim();
    if (!link) return '#/MyPage';
    if (link === '#/FormationSupport') return '#/DeckFormation/support';
    if (link === '#/CharaListCompose' || link === '#/CharaListCustomize' || link === '#/CharaListComposeMagia' || link === '#/CharaListEquip') {
        return '#/CharaListTop';
    }
    if (link === '#/ArenaTop') return '#/DeckFormation/arena';
    if (link === '#/FollowTop') return '#/MyPage';
    if (
        link.startsWith('#/MainQuest') ||
        link.startsWith('#/SubQuest') ||
        link.startsWith('#/CharaQuest') ||
        link.startsWith('#/EventQuest') ||
        link.startsWith('#/Scene0Top') ||
        link.startsWith('#/CharaListTop') ||
        link.startsWith('#/FormationTop') ||
        link.startsWith('#/DeckFormation') ||
        link.startsWith('#/MemoriaTop') ||
        link.startsWith('#/MemoriaList') ||
        link.startsWith('#/GachaTop') ||
        link.startsWith('#/ShopTop') ||
        link.startsWith('#/ConfigTop') ||
        link.startsWith('#/MyPage')
    ) {
        return link;
    }
    return '#/MyPage';
}
