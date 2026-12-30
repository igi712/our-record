#!/usr/bin/env node
/**
 * Build Mission catalog (assets/missionCatalog.json) and bundle required Mission,
 * Doppel Mission, Panel Mission, and reward/animation image_web sprites into
 * magica/resource/image_web/ (prioritizing official NA EN sprites over JP).
 *
 * Requires local sibling directories under ../ (puella-historia-server-split,
 * connect, assets/totentanz, assets/MagiRecoStatic).
 *
 * Usage:
 *   node scripts/build-mission-catalog.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const MASTER_DIR = path.join(PARENT, 'puella-historia-server-split', 'master');
const CONNECT_DIR = path.join(PARENT, 'connect');
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');

const IMG_WEB_SOURCES = [
    path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web'),
    path.join(PARENT, 'assets', 'MagiRecoStatic', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'todestrieb-na', 'docs', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'puella-historia', 'magica', 'resource', 'image_web'),
];

const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');
const OUTPUT_CATALOG = path.join(REPO, 'assets', 'missionCatalog.json');

// Permanent / active limited groups to include in MissionTop.
// 68 & 76: Coordinator's Stamp Card 1 & 2 (PANEL)
// 124: Magical Girl Growth Support (COMPOSE_SUPPORT, includes set rewards with isDetailView)
// 230: scene0 Missions (COMPOSE_SUPPORT)
const INCLUDED_GROUP_IDS = new Set([68, 76, 124, 230]);

const EN_GROUP_META = {
    68: {
        name: "Coordinator's Stamp Card",
        shortName: "Coordinator's＠Stamp Card",
    },
    76: {
        name: "Coordinator's Stamp Card 2",
        shortName: "Coordinator's＠Stamp Card 2",
    },
    124: {
        name: 'Magical Girl Growth Support',
        shortName: 'Growth＠Support',
    },
    230: {
        name: 'scene0 Missions',
        shortName: 'scene0＠Missions',
    },
};

const DOPPEL_CHARA_NAMES = {
    1001: { short: 'Iroha', full: 'Iroha Tamaki', doppel: 'Doppel of Silence' },
    1002: { short: 'Yachiyo', full: 'Yachiyo Nanami', doppel: 'Doppel of Tear-Offs' },
    1003: { short: 'Tsuruno', full: 'Tsuruno Yui', doppel: 'Doppel of Feigned Ignorance' },
    1004: { short: 'Sana', full: 'Sana Futaba', doppel: 'Doppel of Self-Torture' },
    1005: { short: 'Felicia', full: 'Felicia Mitsuki', doppel: 'Doppel of Oblivion' },
    1011: { short: 'Kaede', full: 'Kaede Akino', doppel: 'Doppel of Coexistence' },
    2003: { short: 'Homura (Glasses Ver.)', full: 'Homura Akemi (Glasses Ver.)', doppel: 'Doppel of Fate' },
    4001: { short: 'Oriko', full: 'Oriko Mikuni', doppel: 'Doppel of Precognition' },
};

const MISSION_UI_SPRITES = [
    // MissionTop common
    'page/mission/badge.png',
    'page/mission/icon_mission_clear.png',
    'page/mission/mission_clear.png',
    'page/mission/mission_header2.png',
    // DoppelMission common
    'page/mission/doppelMission/common/anim_complete.png',
    'page/mission/doppelMission/common/anim_doppel_mark.png',
    'page/mission/doppelMission/common/anim_title.png',
    'page/mission/doppelMission/common/bg_doppel_mission_list.png',
    'page/mission/doppelMission/common/bg_progress_a.png',
    'page/mission/doppelMission/common/progress_gauge_c.png',
    'page/mission/doppelMission/common/progress_gauge_l.png',
    'page/mission/doppelMission/common/progress_gauge_r.png',
    // PanelMission common
    'page/mission/panelMission/common/btn_challenge.png',
    'page/mission/panelMission/common/btn_get.png',
    'page/mission/panelMission/common/btn_get_comp.png',
    'page/mission/panelMission/common/btn_get_gray.png',
    'page/mission/panelMission/common/icon_panelmission_clear.png',
    'page/mission/panelMission/common/mission_complete_b.png',
    'page/mission/panelMission/common/mission_complete_s.png',
    'page/mission/panelMission/common/mission_comp_ef.png',
    // PanelMission cards 68 & 76
    'page/mission/panelMission/68/banner.png',
    'page/mission/panelMission/68/panelmission_bg_b.png',
    'page/mission/panelMission/68/panelmission_bg_m.png',
    'page/mission/panelMission/68/panelmission_bg_t.png',
    'page/mission/panelMission/68/title_panelmission.png',
    'page/mission/panelMission/68/title_panelmission_info.png',
    'page/mission/panelMission/76/banner.png',
    'page/mission/panelMission/76/panelmission_bg_b.png',
    'page/mission/panelMission/76/panelmission_bg_m.png',
    'page/mission/panelMission/76/panelmission_bg_t.png',
    'page/mission/panelMission/76/title_panelmission.png',
    'page/mission/panelMission/76/title_panelmission_info.png',
    // Shared animation / icon sprites used by DoppelMission & PanelMission
    'page/quest/animation/clear_mask.png',
    'page/quest/animation/square_light.png',
    'page/quest/animation/light.png',
    'page/quest/animation/story_clear_magic_team.png',
    'page/quest/animation/section_clear_petal.png',
    'campaign/login_bonus/common/campaign_result_ribon.png',
    'common/icon/icon_info.png',
    'item/main/item_bg.png',
    'item/main/live2d.png',
    'item/main/doppel.png',
    'item/main/title.png',
    'item/main/riche.png',
];

function readJson(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function findImageWebSource(relPath) {
    for (const dir of IMG_WEB_SOURCES) {
        const full = path.join(dir, relPath);
        if (fs.existsSync(full)) return full;
    }
    return null;
}

function copyImageWeb(relPath, copiedSet) {
    if (!relPath || copiedSet.has(relPath)) return true;
    const src = findImageWebSource(relPath);
    if (!src) return false;
    const dst = path.join(OUTPUT_IMG_DIR, relPath);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    copiedSet.add(relPath);
    return true;
}

function plural(n, singular, pluralWord) {
    return n === 1 ? singular : (pluralWord || `${singular}s`);
}

function translateDailyName(c) {
    const n = Number(c.count) || 1;
    switch (c.bean) {
        case 'CLEAR_QUEST_TODAY':
            return `Clear ${n} ${plural(n, 'Story', 'Stories')}`;
        case 'ARENA_BATTLE_TODAY':
            return `Battle in Mirrors ${n} ${plural(n, 'time')}`;
        case 'COMPOSE_PIECE_TODAY':
            return `Enhance Memoria ${n} ${plural(n, 'time')}`;
        default:
            return c.displayName;
    }
}

function translateTotalName(c) {
    const raw = String(c.displayName || '');
    const n = Number(c.count) || 1;
    let m;

    switch (c.bean) {
        case 'CLEAR_MAIN_CHAPTER':
            if ((m = raw.match(/第(\d+)部(\d+)章/))) {
                return `Clear Main Story Arc ${m[1]} Chapter ${m[2]}`;
            }
            if ((m = raw.match(/(\d+)章/))) {
                return `Clear Main Story Chapter ${m[1]}`;
            }
            return `Clear Main Story Chapter ${n}`;
        case 'CLEAR_MAIN_CHAPTER_2':
            if (raw.includes('序章')) return 'Clear Main Story Arc 2 Prologue';
            if ((m = raw.match(/第(\d+)部(\d+)章/))) {
                return `Clear Main Story Arc ${m[1]} Chapter ${m[2]}`;
            }
            return `Clear Main Story Arc 2 Chapter ${n}`;
        case 'CLEAR_SUB_CHAPTER':
            if ((m = raw.match(/(\d+)章/))) {
                return `Clear Another Story Chapter ${m[1]}`;
            }
            return `Clear Another Story Chapter ${n}`;
        case 'CLEAR_SUB_CHAPTER_2':
            if ((m = raw.match(/第(\d+)部(\d+)章/))) {
                return `Clear Another Story Arc ${m[1]} Chapter ${m[2]}`;
            }
            return `Clear Another Story Arc 2 Chapter ${n}`;
        case 'CLEAR_CHARA_STORY':
            return `Clear ${n} Magical Girl ${plural(n, 'Story', 'Stories')}`;
        case 'LOGIN_DAYS':
            return `Log in for ${n} Total ${plural(n, 'Day')}`;
        case 'USER_RANK':
            return `Reach Player Rank ${n}`;
        case 'COMPOSE_CARD':
            return 'Enhance a Magical Girl';
        case 'COMPOSE_PIECE':
            return 'Enhance a Memoria';
        case 'EQUIPMENT_PIECE':
            return 'Equip a Memoria';
        case 'SAVE_SUPPORT_DECK':
            return 'Set a Support Team';
        case 'CHANGE_PASSWORD':
            return 'Set Transfer Password';
        case 'CARD_LEVEL_MAX':
            return `Max Level ${n} Magical ${plural(n, 'Girl')}`;
        case 'CUSTOMIZE_CARD':
            return `Set Awakening Materials ${n} ${plural(n, 'time')}`;
        case 'EVOLVE_CARD':
            return `Awaken a Magical Girl ${n} ${plural(n, 'time')}`;
        case 'LIMIT_BREAK_CARD':
            return `Unlock a Magic Slot ${n} ${plural(n, 'time')}`;
        case 'CARD_EPISODE_LEVEL_MAX':
            return `Max Episode Lvl. ${n} ${plural(n, 'time')}`;
        case 'MAGIA_LEVEL_UP':
            return `Raise Magia Lvl. ${n} ${plural(n, 'time')}`;
        case 'MAGIA_LEVEL_MAX':
            return `Max Magia Lvl. ${n} ${plural(n, 'time')}`;
        case 'OPEN_DOPPEL':
            return `Unlock ${n} ${plural(n, 'Doppel')}`;
        case 'ARENA_BATTLE':
            return `Battle in Mirrors ${n} ${plural(n, 'time')}`;
        case 'ARENA_WIN':
            return `Win in Mirrors ${n} ${plural(n, 'time')}`;
        case 'OPEN_ENHANCEMENT_CELL':
            return `Unlock ${n} Spirit Enhancement ${plural(n, 'Node')}`;
        case 'OPEN_ATB_ENHANCEMENT_CELL':
            return `Attribute Enhancement ${n} ${plural(n, 'time')}`;
        default:
            return raw;
    }
}

function translateDoppelName(c) {
    const raw = String(c.displayName || '');
    const meta = DOPPEL_CHARA_NAMES[c.charaNo] || { short: `Chara ${c.charaNo}`, full: `Chara ${c.charaNo}`, doppel: 'Doppel' };
    let m;

    if (c.bean === 'GET_CHARA') {
        return `Obtain Magical Girl "${meta.full}"!`;
    }
    if (c.bean === 'CARD_LEVEL_MAX') {
        const star = (raw.match(/★(\d+)/) || [])[1] || '';
        return `Enhance ★${star} ${meta.short} to Max Lvl.!`;
    }
    if (c.bean === 'CUSTOMIZE_CARD') {
        const star = (raw.match(/★(\d+)/) || [])[1] || '';
        const idx = (raw.match(/(\d+)個目/) || [])[1] || String(c.count || 1);
        return `Set an Awakening Material on ★${star} ${meta.short}!＠(Material #${idx})`;
    }
    if (c.bean === 'EVOLVE_CARD') {
        m = raw.match(/★(\d+).*?★(\d+)/);
        if (m) return `Awaken ★${m[1]} ${meta.short} to ★${m[2]}!`;
        return `Awaken ${meta.short}!`;
    }
    if (c.bean === 'CLEAR_CHARA_STORY') {
        const ep = (raw.match(/(\d+)話/) || [])[1] || '1';
        return `Clear ${meta.short}'s Magical Girl Story Ep. ${ep}!`;
    }
    if (c.bean === 'CARD_EPISODE_LEVEL_UP') {
        const lv = (raw.match(/Lv(\d+)/) || [])[1] || String(c.count || 2);
        return `Raise ${meta.short}'s Episode Lvl. to ${lv}!`;
    }
    if (c.bean === 'MAGIA_LEVEL_UP') {
        if (raw.includes('MP150')) {
            return `Raise ${meta.short}'s Magia Lvl. to 5 for 150 MP!`;
        }
        const lv = (raw.match(/Lv(\d+)/) || [])[1] || String(c.count || 2);
        return `Enhance ${meta.short}'s Magia to Lvl. ${lv}!`;
    }
    if (c.bean === 'OPEN_DOPPEL') {
        return `Clear ${meta.short}'s Doppel Quest to unlock＠"${meta.doppel}"!`;
    }
    return raw;
}

const EN_PANEL_NAMES = {
    // Card 1 (68)
    300105: 'Enhance a＠Magical Girl',
    300102: 'Clear Main Story＠Arc 1 Ch. 2',
    300103: 'Awaken a Magical＠Girl 1 time',
    300104: 'Follow 3＠other players',
    300101: 'Clear Main Story＠Arc 1 Ch. 3 Ep. 1',
    300106: 'Clear a Labyrinth＠Quest',
    300107: 'Set your＠Support Team',
    300108: 'Equip a＠Memoria',
    300109: 'Enhance a＠Memoria',
    300110: 'Clear all missions',
    // Card 2 (76)
    300205: 'Max Level 2＠Magical Girls',
    300202: 'Enhance Magia＠1 time',
    300203: 'Unlock a Magic＠Slot 1 time',
    300204: 'Clear Main Story＠Arc 1 Ch. 4',
    300201: 'Reach Player＠Rank 25',
    300206: 'Clear Main Story＠Arc 1 Ch. 5',
    300207: 'Log in for＠7 Total Days',
    300208: 'Clear Another＠Story Ch. 2',
    300209: 'Battle in Mirrors＠3 times',
    300210: 'Clear all missions',
};

function translateGroupMissionName(c) {
    if (EN_PANEL_NAMES[c.id]) return EN_PANEL_NAMES[c.id];
    const raw = String(c.displayName || '');
    const n = Number(c.count) || 1;
    let m;

    if ((m = raw.match(/^scene0\s+film(\d+)/i))) {
        return `Clear scene0 Film ${m[1]}`;
    }
    if (c.bean === 'CLEAR_MAIN_QUEST_TOTAL_COUNT') {
        return `Clear Main Story ${n} ${plural(n, 'time')}`;
    }
    if (c.bean === 'CLEAR_CHARA_QUEST_TOTAL_COUNT') {
        return `Clear Magical Girl Story ${n} ${plural(n, 'time')}`;
    }
    if (c.bean === 'CLEAR_SUB_QUEST_TOTAL_COUNT') {
        return `Clear Another Story ${n} ${plural(n, 'time')}`;
    }
    if (c.bean === 'CLEAR_DAY_OF_THE_WEEK_QUEST_TOTAL_COUNT') {
        return `Clear Labyrinth Quests ${n} ${plural(n, 'time')}`;
    }
    if (c.bean === 'ARENA_BATTLE') {
        return `Battle in Mirrors ${n} ${plural(n, 'time')}`;
    }
    if (c.bean === 'CLEAR_MISSION_IN_GROUP_COUNT') {
        if (raw.includes('全て')) return 'Clear all Magical Girl Growth Support Missions';
        return `Clear ${n} Magical Girl Growth Support Missions`;
    }
    return raw;
}

function resolveRewardImageRel(r, displayIconId) {
    if (displayIconId) {
        let p = String(displayIconId).toLowerCase();
        if (!p.includes('/')) p = `main/${p}`;
        return `item/${p}.png`;
    }
    switch (r.presentType) {
        case 'ITEM': {
            let code = String(r.itemId || '').toUpperCase();
            const parts = code.split('_');
            let dir = 'main/';
            if (code.includes('LIMIT_BREAK_ALL_PIECE')) {
                code = 'LIMIT_BREAK_ALL_PIECE';
            } else if (code.includes('LIMIT_BREAK_ALL')) {
                code = 'LIMIT_BREAK_ALL_A';
            } else if (code.includes('GACHA_FREEBIE_')) {
                if (Number.isNaN(Number(parts[2]))) {
                    dir = 'gacha/';
                    parts.pop();
                    code = parts.join('_');
                } else {
                    dir = 'gacha_old/';
                }
            } else if (code.includes('SELECTABLE_MEMORIA_TICKET_')) {
                if (Number.isNaN(Number(parts[3]))) {
                    parts.pop();
                    code = parts.join('_');
                }
            } else {
                dir = code.includes('EVENT_') ? 'event/' : 'main/';
                if (code.includes('GROUPBATTLE') && code.includes('_COIN')) code = 'EVENT_GROUPBATTLE_COIN';
                else if (code.includes('EVENT_TRAINING_') && parts.length < 4) code = 'EVENT_TRAINING_POTION';
                else if (code.includes('EVENT_DUNGEON_') && code.includes('_CURE_CP')) code = 'EVENT_DUNGEON_CURE_CP';
                else if (!code.includes('ARENARANKING_EXCHANGE') && code.includes('ARENARANKING')) code = 'EVENT_ARENARANKING_1013_EXCHANGE_1';
            }
            return `item/${dir}${code.toLowerCase()}.png`;
        }
        case 'RICHE':
            return 'item/main/riche.png';
        case 'TITLE':
            return 'item/main/title.png';
        case 'LIVE2D':
            return 'item/main/live2d.png';
        case 'DOPPEL':
            return 'item/main/doppel.png';
        case 'SET':
            return `item/set/${String(r.genericId || '').toLowerCase()}.png`;
        default:
            return null;
    }
}

function main() {
    const masterChallenges = readJson(path.join(MASTER_DIR, 'challenge.json'));
    const masterGroups = readJson(path.join(MASTER_DIR, 'limitedChallengeGroup.json'));
    if (!Array.isArray(masterChallenges) || !Array.isArray(masterGroups)) {
        console.error('[build-mission-catalog] Missing master/challenge.json or limitedChallengeGroup.json under ../puella-historia-server-split/master/');
        process.exit(1);
    }

    const enItems = readJson(path.join(EN_DATA_DIR, 'itemList.json'), []);
    const enGifts = readJson(path.join(EN_DATA_DIR, 'giftList.json'), []);
    const enCards = readJson(path.join(EN_DATA_DIR, 'cardList.json'), []);
    const enPieces = readJson(path.join(EN_DATA_DIR, 'pieceList.json'), []);
    const charaCards = readJson(path.join(REPO, 'assets', 'charaCards.json'), []);
    const itemCatalog = readJson(path.join(REPO, 'assets', 'itemCatalog.json'), {});
    const memoriaCatalog = readJson(path.join(REPO, 'assets', 'memoriaCatalog.json'), []);

    const EN_ITEM_OVERRIDES = {
        PRESENTED_MONEY: 'Magia Stone',
        YELL: 'Support Points',
        PRISM: 'Magia Chip',
        GACHA_TICKET: 'Fate Weave Ticket',
        GACHA10_TICKET: '10x Fate Weave Ticket',
        MEMORIA_CIRCUIT: 'Memoria Circuit',
        MEMORIA_CIRCUIT_CORE: 'Memoria Circuit Core',
        EVENTSTORY_OPEN_KEY: 'Fragment of Reminiscence',
    };

    const enItemNameMap = new Map(Object.entries(EN_ITEM_OVERRIDES));
    for (const it of enItems) {
        if (it?.itemCode && it?.name && !enItemNameMap.has(it.itemCode)) enItemNameMap.set(it.itemCode, it.name);
    }
    for (const key of ['composeItems', 'mainItems', 'items']) {
        if (Array.isArray(itemCatalog?.[key])) {
            for (const it of itemCatalog[key]) {
                if (it?.itemCode && it?.name && !enItemNameMap.has(it.itemCode)) enItemNameMap.set(it.itemCode, it.name);
            }
        }
    }
    const enGiftNameMap = new Map();
    for (const g of enGifts) {
        if (g?.id && g?.name) enGiftNameMap.set(Number(g.id), g.name);
    }
    const cardInfoMap = new Map();
    for (const c of enCards) {
        const cid = Number(c?.cardId || c?.id);
        if (cid) {
            cardInfoMap.set(cid, {
                cardId: cid,
                charaId: Number(c.charaNo || Math.floor(cid / 10)),
                rank: c.rank || 'RANK_4',
                attributeId: c.attributeId || 'LIGHT',
                name: c.cardName || c.name || `Card ${cid}`,
            });
        }
    }
    for (const c of charaCards) {
        const charaId = Number(c.charaId);
        if (!charaId) continue;
        for (const r of [1, 2, 3, 4, 5]) {
            const cid = charaId * 10 + r;
            if (!cardInfoMap.has(cid)) {
                cardInfoMap.set(cid, {
                    cardId: cid,
                    charaId,
                    rank: `RANK_${r}`,
                    attributeId: c.attributeId || 'LIGHT',
                    name: c.name || `Chara ${charaId}`,
                });
            }
        }
    }
    const pieceNameMap = new Map();
    const memList = Array.isArray(memoriaCatalog) ? memoriaCatalog : (memoriaCatalog?.memoria || []);
    for (const p of memList) {
        const pid = Number(p?.pieceId || p?.id);
        if (pid && (p?.name || p?.pieceName)) pieceNameMap.set(pid, p.name || p.pieceName);
    }
    for (const p of enPieces) {
        if (p?.pieceId && p?.pieceName && !pieceNameMap.has(Number(p.pieceId))) pieceNameMap.set(Number(p.pieceId), p.pieceName);
    }

    const copiedSprites = new Set();
    const missingSprites = [];

    for (const rel of MISSION_UI_SPRITES) {
        if (!copyImageWeb(rel, copiedSprites)) missingSprites.push(rel);
    }

    const normalizeReward = (r, displayIconId = '') => {
        const out = {
            presentType: r.presentType,
            quantity: Number(r.quantity) || 1,
        };
        if (r.itemId) out.itemId = r.itemId;
        if (r.genericId !== undefined && r.genericId !== null) out.genericId = r.genericId;
        if (r.cardId !== undefined && r.cardId !== null) out.cardId = Number(r.cardId);

        if (r.presentType === 'ITEM' && r.itemId) {
            out.displayName = enItemNameMap.get(r.itemId) || r.displayName || r.itemId;
        } else if (r.presentType === 'GIFT') {
            const gid = Number(r.genericId ?? r.gift?.key ?? r.gift?.id);
            out.genericId = gid;
            out.displayName = enGiftNameMap.get(gid) || r.displayName || `Material ${gid}`;
        } else if (r.presentType === 'RICHE') {
            out.displayName = 'Curse Chips';
        } else if (r.presentType === 'PIECE' || r.presentType === 'MAXPIECE') {
            const pid = Number(r.piece?.pieceId ?? r.piece?.key ?? r.genericId);
            out.pieceId = pid;
            out.displayName = pieceNameMap.get(pid) || r.displayName || `Memoria ${pid}`;
        } else if (r.presentType === 'CARD') {
            const cid = Number(r.cardId ?? r.card?.cardId ?? r.card?.key ?? r.genericId);
            const ci = cardInfoMap.get(cid);
            out.cardId = cid;
            out.card = ci || {
                cardId: cid,
                charaId: Math.floor(cid / 10),
                rank: `RANK_${cid % 10 || 4}`,
                attributeId: 'LIGHT',
                name: r.displayName || `Magical Girl ${cid}`,
            };
            out.displayName = out.card.name;
        } else if (r.presentType === 'LIVE2D') {
            const charaId = Number(r.live2d?.charaId ?? r.chara?.id ?? 1001);
            out.charaId = charaId;
            out.displayName = r.displayName || 'Live2D Outfit';
        } else if (r.presentType === 'DOPPEL') {
            const doppelId = Number(r.doppel?.id ?? r.genericId ?? 100101);
            out.doppelId = doppelId;
            out.displayName = r.displayName || 'Doppel';
        } else {
            out.displayName = r.displayName || r.presentType;
        }

        const rel = resolveRewardImageRel(out, '');
        if (rel) {
            if (!copyImageWeb(rel, copiedSprites)) missingSprites.push(rel);
        }
        if (displayIconId) {
            const iconRel = resolveRewardImageRel(out, displayIconId);
            if (iconRel && !copyImageWeb(iconRel, copiedSprites)) missingSprites.push(iconRel);
        }
        return out;
    };

    const serializeChallenge = (c, translatedName) => {
        const out = {
            id: Number(c.id),
            bean: c.bean || '',
            count: Number(c.count) || 1,
            displayName: translatedName,
            sortKey: Number(c.sortKey) || 0,
            rewardList: (c.rewardList || []).map((r, idx) => normalizeReward(r, idx === 0 ? c.displayIconId : '')),
        };
        if (c.pageLink) out.pageLink = c.pageLink;
        if (c.requiredChallengeId) out.requiredChallengeId = Number(c.requiredChallengeId);
        if (c.charaNo) out.charaNo = Number(c.charaNo);
        if (c.groupId) out.groupId = Number(c.groupId);
        if (c.parameter) out.parameter = String(c.parameter);
        if (c.isDetailView) out.isDetailView = true;
        if (c.displayIconId) out.displayIconId = c.displayIconId;
        if (c.rewardDescription) out.rewardDescription = c.rewardDescription;
        if (c.story) out.story = c.story;
        if (c.rewardRequiredId) out.rewardRequiredId = Number(c.rewardRequiredId);
        return out;
    };

    // 1. Daily challenges
    const daily = masterChallenges
        .filter((c) => c.bean && c.bean.endsWith('_TODAY'))
        .sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id))
        .map((c) => serializeChallenge(c, translateDailyName(c)));

    // 2. Total (Lifetime) challenges
    const total = masterChallenges
        .filter((c) => !c.charaNo && !c.groupId && !(c.bean && c.bean.endsWith('_TODAY')))
        .sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id))
        .map((c) => serializeChallenge(c, translateTotalName(c)));

    // 3. Doppel challenges grouped by charaNo
    const doppelMap = new Map();
    for (const c of masterChallenges) {
        if (!c.charaNo) continue;
        const charaNo = Number(c.charaNo);
        if (!doppelMap.has(charaNo)) doppelMap.set(charaNo, []);
        doppelMap.get(charaNo).push(serializeChallenge(c, translateDoppelName(c)));
    }
    const doppelCharas = Array.from(doppelMap.keys()).sort((a, b) => a - b);
    const doppelGroups = doppelCharas.map((charaNo) => {
        const list = doppelMap.get(charaNo).sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id));
        // Bundle banner & title sprites (NA EN prioritized)
        for (const f of [`page/mission/doppelMission/${charaNo}01/banner.png`, `page/mission/doppelMission/${charaNo}01/doppel_mission_title.png`]) {
            if (!copyImageWeb(f, copiedSprites)) missingSprites.push(f);
        }
        return {
            charaNo,
            name: DOPPEL_CHARA_NAMES[charaNo]?.full || `Chara ${charaNo}`,
            challenges: list,
        };
    });

    // 4. Limited & Panel mission groups
    const limitedGroups = [];
    const panelGroups = [];
    const sortedGroups = masterGroups
        .filter((g) => INCLUDED_GROUP_IDS.has(Number(g.id)))
        .sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id));

    for (const g of sortedGroups) {
        const gid = Number(g.id);
        const enMeta = EN_GROUP_META[gid] || {};
        const list = masterChallenges
            .filter((c) => Number(c.groupId) === gid)
            .sort((a, b) => (a.sortKey - b.sortKey) || (a.id - b.id))
            .map((c) => serializeChallenge(c, translateGroupMissionName(c)));
        const entry = {
            id: gid,
            viewType: g.viewType || 'EVENT',
            name: enMeta.name || g.name || `Group ${gid}`,
            shortName: enMeta.shortName || g.shortName || g.name || `Group ${gid}`,
            sortKey: Number(g.sortKey) || 0,
            startAt: g.startAt || '2020/01/01 00:00:00',
            endAt: g.endAt || g.closeAt || '2099/12/31 23:59:59',
            closeAt: g.closeAt || g.endAt || '2099/12/31 23:59:59',
            challenges: list,
        };
        if (g.requiredGroupId) entry.requiredGroupId = Number(g.requiredGroupId);
        if (g.eventId) entry.eventId = Number(g.eventId);
        if (g.campaignId) entry.campaignId = Number(g.campaignId);
        if (g.regularEventId) entry.regularEventId = Number(g.regularEventId);

        if (entry.viewType === 'PANEL') panelGroups.push(entry);
        else limitedGroups.push(entry);
    }

    const catalog = {
        daily,
        total,
        limitedGroups,
        doppelGroups,
        panelGroups,
    };

    fs.mkdirSync(path.dirname(OUTPUT_CATALOG), { recursive: true });
    fs.writeFileSync(OUTPUT_CATALOG, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

    console.log(`[build-mission-catalog] Wrote ${OUTPUT_CATALOG}`);
    console.log(`  daily: ${daily.length}, total: ${total.length}, limitedGroups: ${limitedGroups.length} (${limitedGroups.reduce((s, g) => s + g.challenges.length, 0)} missions), doppelGroups: ${doppelGroups.length} (${doppelGroups.reduce((s, g) => s + g.challenges.length, 0)} missions), panelGroups: ${panelGroups.length} (${panelGroups.reduce((s, g) => s + g.challenges.length, 0)} missions)`);
    console.log(`  bundled sprites: ${copiedSprites.size}`);
    if (missingSprites.length) {
        console.warn(`  missing sprites (${missingSprites.length}):`, [...new Set(missingSprites)]);
    }
}

main();
