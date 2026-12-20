#!/usr/bin/env node
/**
 * Build assets/mainQuestCatalog.json and copy Main Story / QuestBattleSelect
 * image_web sprites into magica/resource/image_web/ (layering EN over JP).
 *
 * Usage:
 *   node scripts/build-quest-catalog.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const CONNECT_DIR = path.join(PARENT, 'connect');
const PH_SERVER_QB_DIR = path.join(PARENT, 'puella-historia-server-split', 'master', 'questBattle');
if (!fs.existsSync(path.join(CONNECT_DIR, 'userChapterList.json'))) {
    console.error(`[catalog] Cannot read ${CONNECT_DIR}/userChapterList.json`);
    process.exit(1);
}
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');
const PH_IMG_DIR = path.join(PARENT, 'assets', 'puella-historia', 'magica', 'resource', 'image_web');
const MAGIRECO_STATIC_IMG_DIR = path.join(PARENT, 'assets', 'MagiRecoStatic', 'magica', 'resource', 'image_web');
const TOTENTANZ_EN_IMG_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web');
const EN_IMG_CACHE_DIR = path.join(REPO, 'temp', 'en-image_web-cache', 'magica', 'resource', 'image_web');
const MARE_ADV_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'scenario', 'json', 'adv');

const OUTPUT_CATALOG = path.join(REPO, 'assets', 'mainQuestCatalog.json');
const OUTPUT_SUB_CATALOG = path.join(REPO, 'assets', 'subQuestCatalog.json');
const OUTPUT_CHARA_CATALOG = path.join(REPO, 'assets', 'charaQuestCatalog.json');
const OUTPUT_EVENT_CATALOG = path.join(REPO, 'assets', 'eventQuestCatalog.json');
const OUTPUT_PH_CATALOG = path.join(REPO, 'assets', 'puellaHistoriaCatalog.json');
const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');
const MARE_ONESHOT_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'scenario', 'json', 'oneShot');

// Arc 2 Another Story faction logo IDs (another_quest_2nd_logo_%02d.png):
// 01=Folklore of 0, 02=Neo-Magius, 03=Promised Blood, 04=Tokime Clan,
// 05=Kamihama Magia Union, 06=Puella Care, 07=Blank (multi-faction reportage).
// Ch.71 (05) & Ch.72 (02) are verified verbatim from connect/userSectionList.json;
// Ch.73..81 are mapped by each chapter's primary faction focus.
const ARC2_SUB_CHAPTER_LOGO = {
    71: 5,
    72: 2,
    73: 3,
    74: 6,
    75: 4,
    76: 5,
    77: 2,
    78: 2,
    79: 1,
    80: 5,
    81: 7,
};

const SECTION_103305_STORIES = [
    '103305-1_eP5wU', '103305-3_eP5wU', '103305-4_eP5wU', '103305-5_eP5wU',
    '103305-6_eP5wU', '103305-7_eP5wU', '103305-10_eP5wU', '103305-11_eP5wU',
    '103305-8_eP5wU', '103305-9_eP5wU', '103305-12_eP5wU', '103305-13_eP5wU',
    '103305-14_eP5wU', '103305-15_eP5wU', '103305-16_eP5wU', '103305-17_eP5wU',
    '103305-18_eP5wU', '103305-19_eP5wU',
];

const IMG_SEARCH_ORDER = [
    TOTENTANZ_EN_IMG_DIR,
    EN_IMG_CACHE_DIR,
    MAGIRECO_STATIC_IMG_DIR,
    PH_IMG_DIR,
];

function readJson(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function ensureDir(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true });
}

function copyLayeredAsset(relPath, altRelPaths = []) {
    const candidates = [relPath, ...altRelPaths];
    for (const root of IMG_SEARCH_ORDER) {
        for (const cand of candidates) {
            const src = path.join(root, ...cand.split('/'));
            if (fs.existsSync(src)) {
                const dest = path.join(OUTPUT_IMG_DIR, ...relPath.split('/'));
                ensureDir(path.dirname(dest));
                fs.copyFileSync(src, dest);
                return { copied: true, source: root, rel: cand };
            }
        }
    }
    return { copied: false };
}

function indexScenarioIds() {
    // Map bare id (e.g. "101301-1") -> actual filename without .json (e.g. "101301-1_1EqbA")
    const bareToFull = new Map();
    const bySection = new Map();
    if (!fs.existsSync(MARE_ADV_DIR)) return { bareToFull, bySection };
    for (const sub of fs.readdirSync(MARE_ADV_DIR, { withFileTypes: true })) {
        if (!sub.isDirectory()) continue;
        const dirPath = path.join(MARE_ADV_DIR, sub.name);
        for (const f of fs.readdirSync(dirPath)) {
            if (!f.endsWith('.json')) continue;
            const fullId = f.slice(0, -5);
            const bareId = fullId.split('_')[0];
            bareToFull.set(bareId, fullId);
            const dash = bareId.indexOf('-');
            if (dash > 0) {
                const secId = Number(bareId.slice(0, dash));
                if (Number.isFinite(secId)) {
                    if (!bySection.has(secId)) bySection.set(secId, []);
                    bySection.get(secId).push(fullId);
                }
            }
        }
    }
    for (const arr of bySection.values()) {
        arr.sort((a, b) => {
            const nA = parseInt(a.split('-')[1], 10) || 0;
            const nB = parseInt(b.split('-')[1], 10) || 0;
            return nA !== nB ? nA - nB : a.localeCompare(b);
        });
    }
    return { bareToFull, bySection };
}

function resolveStoryId(rawId, secret, bareToFull) {
    if (!rawId) return null;
    const clean = String(rawId).trim();
    if (!clean) return null;
    if (clean.includes('_')) return clean;
    const indexed = bareToFull.get(clean);
    if (indexed) return indexed;
    return secret ? `${clean}_${secret}` : clean;
}

function loadServerQuestBattlesBySection(sectionIds) {
    const wanted = new Set(sectionIds.map(Number));
    const shards = new Set(Array.from(wanted, (id) => String(id).slice(0, 3)));
    const bySec = new Map();
    for (const shard of shards) {
        const rows = readJson(path.join(PH_SERVER_QB_DIR, `${shard}.json`), []);
        for (const qb of rows) {
            const sid = Number(qb?.sectionId);
            if (!wanted.has(sid)) continue;
            if (!bySec.has(sid)) bySec.set(sid, []);
            bySec.get(sid).push(qb);
        }
    }
    return bySec;
}

function loadDefaultCardIdMap() {
    const map = new Map();
    const list = readJson(path.join(CONNECT_DIR, 'charaList.json'), []);
    for (const entry of list) {
        const cid = Number(entry?.charaId ?? entry?.chara?.id);
        const cardId = Number(entry?.chara?.defaultCardId ?? entry?.cardList?.[0]?.cardId);
        if (Number.isFinite(cid) && Number.isFinite(cardId)) {
            map.set(cid, cardId);
        }
    }
    return map;
}

const DEFAULT_CARD_ID_BY_CHARA = loadDefaultCardIdMap();

function chestColorFromReward(clearReward) {
    const c = clearReward?.item?.treasureChestColor;
    if (c === 'GOLD') return 'gold_close';
    if (c === 'SILVER') return 'silver_close';
    return 'bronze_close';
}

function chestColorFromCode(rewardCode, fallback = 'bronze_close') {
    const lc = String(rewardCode || '').toLowerCase();
    if (lc.includes('doppel') || lc.includes('piece') || lc.includes('presented_money')) return 'gold_close';
    if (lc.includes('live2d')) return 'silver_close';
    return fallback;
}

function translateMissionDesc(code, jpDesc) {
    if (!code) return jpDesc || '';
    if (code === 'CLEAR') return 'Clear Quest';
    if (code === 'NOT_DEAD') return 'Clear without losing any Magical Girls';
    if (code === 'NOT_CONTINUE') return 'Clear without using a Continue';
    if (code === 'NO_DAMAGE') return 'Clear without taking damage';
    const actionMatch = /^ACTION_(\d+)$/.exec(code);
    if (actionMatch) return `Clear within ${actionMatch[1]} Turn(s)`;
    const hpMatch = /^(?:HP_REMAIN_|HP_)(\d+)$/.exec(code);
    if (hpMatch) return `Clear with ${hpMatch[1]}% or more total HP remaining`;
    const memberMatch = /^(?:ONLY_MEMBER_COUNT_|MEMBER_)(\d+)$/.exec(code);
    if (memberMatch) return `Clear with a team of ${memberMatch[1]} or fewer`;
    const waveMatch = /^WAVE_(\d+)$/.exec(code);
    if (waveMatch) return `Clear within ${waveMatch[1]} Wave(s)`;
    if (code === 'CONNECT' || code === 'CONNECT_1' || code === 'COUNT_CONNECT_1') {
        return 'Use Connect 1 time(s)';
    }
    const connectMatch = /^(?:COUNT_CONNECT_|CONNECT_)(\d+)$/.exec(code);
    if (connectMatch) return `Use Connect ${connectMatch[1]} time(s)`;
    const magiaMatch = /^(?:COUNT_MAGIA_|MAGIA_)(\d+)$/.exec(code);
    if (magiaMatch) return `Use Magia ${magiaMatch[1]} time(s)`;
    const chargeMatch = /^(?:COUNT_CHARGE_|CHARGE_)(\d+)$/.exec(code);
    if (chargeMatch) return `Use Charge Combo ${chargeMatch[1]} time(s)`;
    return jpDesc || code;
}

function buildMainQuestCatalog() {
    const userChapters = readJson(path.join(CONNECT_DIR, 'userChapterList.json'), []);
    const userSections = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const userBattles = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);
    const enChaptersArr = readJson(path.join(EN_DATA_DIR, 'chapterList.json'), []);
    const enSectionsArr = readJson(path.join(EN_DATA_DIR, 'sectionList.json'), []);

    const enChapterMap = new Map(enChaptersArr.map((c) => [Number(c.chapterId), c]));
    const enSectionMap = new Map(enSectionsArr.map((s) => [Number(s.sectionId), s]));
    const { bareToFull, bySection } = indexScenarioIds();

    // Group battles by sectionId
    const battlesBySection = new Map();
    for (const ub of userBattles) {
        const qb = ub.questBattle;
        if (!qb) continue;
        const secId = Number(qb.sectionId);
        if (!battlesBySection.has(secId)) battlesBySection.set(secId, []);
        battlesBySection.get(secId).push(qb);
    }

    // Group MAIN sections by genericId (chapterId)
    const sectionsByChapter = new Map();
    for (const us of userSections) {
        const sec = us.section;
        if (!sec || sec.questType !== 'MAIN') continue;
        const chapId = Number(sec.genericId);
        if (!sectionsByChapter.has(chapId)) sectionsByChapter.set(chapId, []);
        sectionsByChapter.get(chapId).push(sec);
    }

    const rewardItemCodes = new Set();
    const parts = { 1: [], 2: [] };
    const missionStringToIdx = new Map();
    const missionStrings = [];
    function internMission(text) {
        if (!text) return -1;
        let idx = missionStringToIdx.get(text);
        if (idx === undefined) {
            idx = missionStrings.length;
            missionStrings.push(text);
            missionStringToIdx.set(text, idx);
        }
        return idx;
    }

    function inferSectionFromFiles(secId, chapterId, sectionNo, enSec) {
        let charaId = 1001;
        let defaultCardId = 10011;
        const oneShotPath = path.join(MARE_ONESHOT_DIR, `${secId}.json`);
        const osJson = readJson(oneShotPath, null);
        const firstCharaId = osJson?.story?.group_1?.[0]?.chara?.[0]?.id;
        if (Number.isFinite(Number(firstCharaId))) {
            const cid = Math.floor(Number(firstCharaId) / 100);
            if (cid >= 1000) {
                charaId = cid;
                defaultCardId = DEFAULT_CARD_ID_BY_CHARA.get(cid) ?? defaultCardId;
            }
        }

        const storyList = secId === 103305 ? SECTION_103305_STORIES.slice() : (bySection.get(secId) || []);
        // Infer story BG imagePath from the first scenario JSON's initial bg_adv_XXXXX.jpg
        let imagePath = '11011';
        if (storyList.length > 0) {
            const groupDigit = String(secId)[0] || '1';
            const advPath = path.join(MARE_ADV_DIR, `scenario_${groupDigit}`, `${storyList[0]}.json`);
            const advJson = readJson(advPath, null);
            const groups = advJson?.story ? Object.values(advJson.story) : [];
            outer: for (const g of groups) {
                if (!Array.isArray(g)) continue;
                for (const turn of g) {
                    if (typeof turn?.bg === 'string') {
                        const m = /bg_adv_(\w+)\.jpg/i.exec(turn.bg);
                        if (m) {
                            imagePath = m[1];
                            break outer;
                        }
                    }
                }
            }
        }

        // Group stories into STORY entries (1 story per row for story-only / synthesized episodes)
        const battles = storyList.map((sid, idx) => ({
            id: secId * 100 + idx + 1,
            idx: idx + 1,
            type: 'NONE',
            ap: 0,
            diff: 0,
            stories: [sid],
            missions: [],
            rewardCode: '',
        }));

        return {
            sectionId: secId,
            genericId: chapterId,
            genericIndex: sectionNo,
            secret: '',
            areaMapId: secId,
            mapFileExtention: 'png',
            imagePath,
            areaDetailName: enSec?.areaDetailName || '',
            title: enSec?.title || `Episode ${sectionNo}`,
            charaId,
            charaName: enSec?.charaName || '',
            defaultCardId,
            message: enSec?.message || '',
            outline: enSec?.outline || '',
            ap: 0,
            difficulty: 0,
            clearRewardCode: 'ITEM_PRESENTED_MONEY_5',
            clearReward: { item: { treasureChestColor: 'GOLD' } },
            _synthesizedBattles: battles,
        };
    }

    // Ensure all Main Story chapters 11..33 are represented (including Arc 2 Ch.11 Ep.2-5 & Ch.12 Ep.1-6)
    const userChapterMap = new Map();
    for (const uc of userChapters) {
        if (uc?.chapter?.questType === 'MAIN') {
            userChapterMap.set(Number(uc.chapterId), uc.chapter);
        }
    }
    const allMainChapterIds = new Set([...userChapterMap.keys(), 33]);

    for (const chapterId of allMainChapterIds) {
        const ch = userChapterMap.get(chapterId) || {
            chapterId,
            partNo: chapterId >= 21 ? 2 : 1,
            chapterNo: chapterId === 33 ? 12 : chapterId - 21,
            chapterType: 'NORMAL',
            questType: 'MAIN',
            chapterNoForView: String(chapterId === 33 ? 12 : chapterId),
            title: enChapterMap.get(chapterId)?.title || `Chapter ${chapterId}`,
            sectionCount: chapterId === 33 ? 6 : 5,
        };
        const partNo = Number(ch.partNo);
        if (partNo !== 1 && partNo !== 2) continue;

        const enCh = enChapterMap.get(chapterId);
        const existingSections = sectionsByChapter.get(chapterId) || [];
        const existingBySecId = new Map(existingSections.map((s) => [Number(s.sectionId), s]));

        // Merge in any missing sections from en-data/sectionList.json or ma-re-data for this chapter
        const secPrefix = `10${String(chapterId).padStart(2, '0')}`;
        for (const [secId, enSec] of enSectionMap.entries()) {
            const sStr = String(secId);
            if (!sStr.startsWith(secPrefix) || sStr.length !== 6) continue;
            if (existingBySecId.has(secId)) continue;
            const secNo = Number(sStr.slice(4));
            if (secNo <= 0) continue;
            if (!bySection.has(secId) && secId !== 103305) continue;
            existingBySecId.set(secId, inferSectionFromFiles(secId, chapterId, secNo, enSec));
        }

        const rawSections = Array.from(existingBySecId.values());
        if (rawSections.length === 0) continue;

        // Sort sections ascending by genericIndex (then sectionId)
        rawSections.sort((a, b) => (a.genericIndex - b.genericIndex) || (a.sectionId - b.sectionId));

        const chapterNoForView = enCh?.chapterNoForView || ch.chapterNoForView || String(ch.chapterNo);
        const chapterTitle = enCh?.title || ch.title || '';

        const sectionList = rawSections.map((sec) => {
            const secId = Number(sec.sectionId);
            const enSec = enSectionMap.get(secId);
            const secret = sec.secret || '';
            let battles;
            if (Array.isArray(sec._synthesizedBattles)) {
                battles = sec._synthesizedBattles;
            } else {
                const rawBattles = (battlesBySection.get(secId) || [])
                    .filter((qb) => qb.questBattleType === 'NORMAL' || qb.questBattleType === 'HARD' || qb.questBattleType === 'NONE');
                rawBattles.sort((a, b) => (a.sectionIndex - b.sectionIndex) || (a.questBattleId - b.questBattleId));

                battles = rawBattles.map((qb) => {
                    const startStory = resolveStoryId(qb.startStory, secret, bareToFull);
                    const endStory = resolveStoryId(qb.endStory, secret, bareToFull);
                    const stories = [];
                    if (startStory) stories.push(startStory);
                    if (Array.isArray(qb.questStoryList)) {
                        for (const extra of qb.questStoryList) {
                            const resolved = resolveStoryId(extra?.storyId || extra, secret, bareToFull);
                            if (resolved && !stories.includes(resolved)) stories.push(resolved);
                        }
                    }
                    if (endStory && !stories.includes(endStory)) stories.push(endStory);

                    const missions = [];
                    for (let m = 1; m <= 3; m++) {
                        const code = qb[`mission${m}`];
                        const jpDesc = qb[`missionMaster${m}`]?.description || '';
                        if (code || jpDesc) {
                            const idx = internMission(translateMissionDesc(code, jpDesc));
                            if (idx >= 0) missions.push(idx);
                        }
                    }

                    const rewardCode = qb.missionRewardCode || '';
                    if (rewardCode) rewardItemCodes.add(rewardCode);

                    const entry = {
                        id: qb.questBattleId,
                        idx: qb.sectionIndex,
                        type: qb.questBattleType,
                        stories,
                    };
                    if (qb.ap != null && qb.ap !== sec.ap) entry.ap = qb.ap;
                    if (qb.difficulty != null && qb.difficulty !== sec.difficulty) entry.diff = qb.difficulty;
                    if (missions.length) entry.m = missions;
                    if (rewardCode) entry.rc = rewardCode;
                    return entry;
                });
            }

            // Collect fallback section-level story list (for any section where battles don't list stories)
            const fallbackStories = bySection.get(secId) || [];

            if (sec.clearRewardCode) rewardItemCodes.add(sec.clearRewardCode);

            const outlineTitle = chapterNoForView === 'Prologue'
                ? `Story up to Prologue Ep.${sec.genericIndex}`
                : `Story up to Ch.${chapterNoForView} Ep.${sec.genericIndex}`;

            const entry = {
                sectionId: secId,
                sectionNo: sec.genericIndex,
                areaMapId: sec.areaMapId ?? null,
                mapExt: sec.mapFileExtention || 'ExportJson',
                imagePath: sec.imagePath || '',
                areaDetailName: enSec?.areaDetailName || sec.areaDetailName || '',
                title: enSec?.title || sec.title || '',
                charaId: sec.charaId ?? null,
                charaName: enSec?.charaName || sec.charaName || '',
                defaultCardId: sec.defaultCardId ?? null,
                message: enSec?.message || sec.message || '',
                outlineTitle,
                outline: enSec?.outline || sec.outline || '',
                ap: sec.ap ?? 0,
                difficulty: sec.difficulty ?? 0,
                clearRewardCode: sec.clearRewardCode || '',
                chestColor: chestColorFromReward(sec.clearReward),
                battles,
                fallbackStories: battles.some((b) => b.stories.length > 0) ? undefined : fallbackStories,
            };
            if (sec.pointX != null) entry.pointX = Number(sec.pointX);
            if (sec.pointY != null) entry.pointY = Number(sec.pointY);
            if (sec.parameter != null && sec.parameter !== '') {
                const pNum = Number(sec.parameter);
                if (Number.isFinite(pNum)) entry.branchCharId = pNum;
            }
            if (sec.connectPointIds) {
                const conns = String(sec.connectPointIds)
                    .split(',')
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n) && n > 0);
                if (conns.length > 0) entry.connectPointIds = conns;
            }
            if (sec.iconId != null) entry.iconId = Number(sec.iconId);
            if (sec.miniCharaNos) {
                const minis = String(sec.miniCharaNos)
                    .split(',')
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n) && n !== 0);
                if (minis.length > 0) entry.miniCharaNos = minis;
            }
            return entry;
        });

        const chapterEntry = {
            chapterId,
            partNo,
            chapterNo: ch.chapterNo,
            chapterType: ch.chapterType || 'NORMAL',
            chapterNoForView,
            title: chapterTitle,
            sectionCount: Math.max(ch.sectionCount ?? 0, sectionList.length),
            sectionList,
        };
        const vpm = ch.viewParameterMap;
        if (vpm && typeof vpm === 'object') {
            if (vpm.MAP_WIDTH != null) chapterEntry.mapWidth = Number(vpm.MAP_WIDTH);
            if (vpm.MAP_HEIGHT != null) chapterEntry.mapHeight = Number(vpm.MAP_HEIGHT);
            if (vpm.NORMALSECTIONID != null) chapterEntry.normalSectionId = Number(vpm.NORMALSECTIONID);
        }
        parts[partNo].push(chapterEntry);
    }

    // Sort chapters descending by chapterNo (matches Magia Record MainQuest display order)
    parts[1].sort((a, b) => b.chapterNo - a.chapterNo);
    parts[2].sort((a, b) => b.chapterNo - a.chapterNo);

    const catalog = {
        missions: missionStrings,
        part1: parts[1],
        part2: parts[2],
    };

    ensureDir(path.dirname(OUTPUT_CATALOG));
    fs.writeFileSync(OUTPUT_CATALOG, JSON.stringify(catalog));
    const kb = (fs.statSync(OUTPUT_CATALOG).size / 1024).toFixed(1);
    console.log(`[catalog] Wrote ${OUTPUT_CATALOG} (${kb} KB) — Part 1: ${parts[1].length} chapters, Part 2: ${parts[2].length} chapters`);
    return { catalog, rewardItemCodes };
}

function parseParameterString(raw) {
    const out = {};
    if (!raw || typeof raw !== 'string') return out;
    for (const part of raw.split(',')) {
        const eq = part.indexOf('=');
        if (eq > 0) {
            out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
        }
    }
    return out;
}

function buildSubQuestCatalog() {
    const userChapters = readJson(path.join(CONNECT_DIR, 'userChapterList.json'), []);
    const userSections = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const userBattles = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);
    const enChaptersArr = readJson(path.join(EN_DATA_DIR, 'chapterList.json'), []);
    const enSectionsArr = readJson(path.join(EN_DATA_DIR, 'sectionList.json'), []);

    const enChapterMap = new Map(enChaptersArr.map((c) => [Number(c.chapterId), c]));
    const enSectionMap = new Map(enSectionsArr.map((s) => [Number(s.sectionId), s]));
    const { bareToFull, bySection } = indexScenarioIds();

    const battlesBySection = new Map();
    for (const ub of userBattles) {
        const qb = ub.questBattle;
        if (!qb) continue;
        const secId = Number(qb.sectionId);
        if (!battlesBySection.has(secId)) battlesBySection.set(secId, []);
        battlesBySection.get(secId).push(qb);
    }

    const sectionsByChapter = new Map();
    for (const us of userSections) {
        const sec = us.section;
        if (!sec || sec.questType !== 'SUB') continue;
        const chapId = Number(sec.genericId);
        if (!sectionsByChapter.has(chapId)) sectionsByChapter.set(chapId, []);
        sectionsByChapter.get(chapId).push(sec);
    }

    const rewardItemCodes = new Set();
    const parts = { 1: [], 2: [] };
    const missionStringToIdx = new Map();
    const missionStrings = [];
    function internMission(text) {
        if (!text) return -1;
        let idx = missionStringToIdx.get(text);
        if (idx === undefined) {
            idx = missionStrings.length;
            missionStrings.push(text);
            missionStringToIdx.set(text, idx);
        }
        return idx;
    }

    const defaultArc2Missions = [
        internMission(translateMissionDesc('NOT_DEAD', '')),
        internMission(translateMissionDesc('ACTION_15', '')),
        internMission(translateMissionDesc('HP_50', '')),
    ];

    function inferArc2SubSection(secId, chapterId, sectionNo, enSec) {
        let charaId = 1001;
        let defaultCardId = 10011;
        const oneShotPath = path.join(MARE_ONESHOT_DIR, `${secId}.json`);
        const osJson = readJson(oneShotPath, null);
        const firstCharaId = osJson?.story?.group_1?.[0]?.chara?.[0]?.id;
        if (Number.isFinite(Number(firstCharaId))) {
            const cid = Math.floor(Number(firstCharaId) / 100);
            if (cid >= 1000) {
                charaId = cid;
                defaultCardId = DEFAULT_CARD_ID_BY_CHARA.get(cid) ?? defaultCardId;
            }
        }

        const storyList = bySection.get(secId) || [];
        let imagePath = '21075';
        if (storyList.length > 0) {
            const advPath = path.join(MARE_ADV_DIR, 'scenario_2', `${storyList[0]}.json`);
            const advJson = readJson(advPath, null);
            const groups = advJson?.story ? Object.values(advJson.story) : [];
            outer: for (const g of groups) {
                if (!Array.isArray(g)) continue;
                for (const turn of g) {
                    if (typeof turn?.bg === 'string') {
                        const m = /bg_adv_(\w+)\.jpg/i.exec(turn.bg);
                        if (m) {
                            imagePath = m[1];
                            break outer;
                        }
                    }
                }
            }
        }

        const battles = storyList.map((sid, idx) => ({
            id: secId * 100 + idx + 1,
            idx: idx + 1,
            type: 'NORMAL',
            stories: [sid],
            m: defaultArc2Missions.slice(),
            rc: 'ITEM_PRISM_1',
        }));
        rewardItemCodes.add('ITEM_PRISM_1');

        const logoId = ARC2_SUB_CHAPTER_LOGO[chapterId] || 7;
        const textId = Math.max(1, chapterId - 70);

        return {
            sectionId: secId,
            genericId: chapterId,
            genericIndex: sectionNo,
            secret: '',
            areaMapId: 2002,
            imagePath,
            areaDetailName: enSec?.areaDetailName || '',
            title: enSec?.title || `Episode ${sectionNo}`,
            charaId,
            charaName: enSec?.charaName || '',
            defaultCardId,
            message: enSec?.message || '',
            outline: enSec?.outline || '',
            ap: 10,
            difficulty: 20,
            clearRewardCode: 'ITEM_PRESENTED_MONEY_5',
            clearReward: { item: { treasureChestColor: 'GOLD' } },
            parameter: `CHAPTER_LOGO=${logoId},CHAPTER_TEXT=${textId}`,
            _synthesizedBattles: battles,
        };
    }

    const userChapterMap = new Map();
    for (const uc of userChapters) {
        if (uc?.chapter?.questType === 'SUB') {
            userChapterMap.set(Number(uc.chapterId), uc.chapter);
        }
    }

    // Arc 1: 52..60 (Ch.2..10), Arc 2: 71..81 (Ch.1..11)
    const allSubChapterIds = new Set([...userChapterMap.keys()]);
    for (let id = 71; id <= 81; id++) allSubChapterIds.add(id);

    for (const chapterId of allSubChapterIds) {
        const isArc2 = chapterId >= 71;
        const partNo = isArc2 ? 2 : 1;
        const defaultChapNo = isArc2 ? (chapterId - 70) : (chapterId - 50);
        const enCh = enChapterMap.get(chapterId);
        const ch = userChapterMap.get(chapterId) || {
            chapterId,
            partNo,
            chapterNo: defaultChapNo,
            chapterType: 'NORMAL',
            questType: 'SUB',
            chapterNoForView: String(defaultChapNo),
            title: enCh?.title || `Chapter ${defaultChapNo}`,
            sectionCount: 0,
        };

        const existingSections = sectionsByChapter.get(chapterId) || [];
        const existingBySecId = new Map(existingSections.map((s) => [Number(s.sectionId), s]));

        // Merge missing Arc 2 sections (72 Ep.2-3 & 73..81) from en-data + ma-re-data
        if (isArc2) {
            const secPrefix = `20${String(chapterId).padStart(2, '0')}`;
            for (const [secId, enSec] of enSectionMap.entries()) {
                const sStr = String(secId);
                if (!sStr.startsWith(secPrefix) || sStr.length !== 6) continue;
                if (existingBySecId.has(secId)) continue;
                const secNo = Number(sStr.slice(4));
                if (secNo <= 0 || !bySection.has(secId)) continue;
                existingBySecId.set(secId, inferArc2SubSection(secId, chapterId, secNo, enSec));
            }
        }

        const rawSections = Array.from(existingBySecId.values());
        if (rawSections.length === 0) continue;

        rawSections.sort((a, b) => (a.genericIndex - b.genericIndex) || (a.sectionId - b.sectionId));

        const chapterNoForView = enCh?.chapterNoForView || ch.chapterNoForView || String(ch.chapterNo);
        const chapterTitle = enCh?.title || ch.title || '';

        const sectionList = rawSections.map((sec) => {
            const secId = Number(sec.sectionId);
            const enSec = enSectionMap.get(secId);
            const secret = sec.secret || '';
            let battles;
            if (Array.isArray(sec._synthesizedBattles)) {
                battles = sec._synthesizedBattles;
            } else {
                const rawBattles = (battlesBySection.get(secId) || [])
                    .filter((qb) => qb.questBattleType === 'NORMAL' || qb.questBattleType === 'NONE');
                rawBattles.sort((a, b) => (a.sectionIndex - b.sectionIndex) || (a.questBattleId - b.questBattleId));

                battles = rawBattles.map((qb) => {
                    const startStory = resolveStoryId(qb.startStory, secret, bareToFull);
                    const endStory = resolveStoryId(qb.endStory, secret, bareToFull);
                    const stories = [];
                    if (startStory) stories.push(startStory);
                    if (Array.isArray(qb.questStoryList)) {
                        for (const extra of qb.questStoryList) {
                            const resolved = resolveStoryId(extra?.storyId || extra, secret, bareToFull);
                            if (resolved && !stories.includes(resolved)) stories.push(resolved);
                        }
                    }
                    if (endStory && !stories.includes(endStory)) stories.push(endStory);

                    const missions = [];
                    for (let m = 1; m <= 3; m++) {
                        const code = qb[`mission${m}`];
                        const jpDesc = qb[`missionMaster${m}`]?.description || '';
                        if (code || jpDesc) {
                            const idx = internMission(translateMissionDesc(code, jpDesc));
                            if (idx >= 0) missions.push(idx);
                        }
                    }

                    const rewardCode = qb.missionRewardCode || '';
                    if (rewardCode) rewardItemCodes.add(rewardCode);

                    const entry = {
                        id: qb.questBattleId,
                        idx: qb.sectionIndex,
                        type: qb.questBattleType,
                        stories,
                    };
                    if (qb.ap != null && qb.ap !== sec.ap) entry.ap = qb.ap;
                    if (qb.difficulty != null && qb.difficulty !== sec.difficulty) entry.diff = qb.difficulty;
                    if (missions.length) entry.m = missions;
                    if (rewardCode) entry.rc = rewardCode;
                    return entry;
                });
            }

            const fallbackStories = bySection.get(secId) || [];
            if (sec.clearRewardCode) rewardItemCodes.add(sec.clearRewardCode);

            const prms = parseParameterString(sec.parameter);
            const logoId = isArc2 ? (Number(prms.CHAPTER_LOGO) || ARC2_SUB_CHAPTER_LOGO[chapterId] || 7) : null;
            const textId = isArc2 ? (Number(prms.CHAPTER_TEXT) || Math.max(1, chapterId - 70)) : null;

            const entry = {
                sectionId: secId,
                sectionNo: sec.genericIndex,
                areaMapId: sec.areaMapId ?? null,
                imagePath: sec.imagePath || '',
                areaDetailName: enSec?.areaDetailName || sec.areaDetailName || '',
                title: enSec?.title || sec.title || '',
                charaId: sec.charaId ?? null,
                charaName: enSec?.charaName || sec.charaName || '',
                defaultCardId: sec.defaultCardId ?? null,
                message: enSec?.message || sec.message || '',
                outlineTitle: `Story up to Ch.${chapterNoForView} Ep.${sec.genericIndex}`,
                outline: enSec?.outline || sec.outline || '',
                ap: sec.ap ?? 10,
                difficulty: sec.difficulty ?? 20,
                clearRewardCode: sec.clearRewardCode || '',
                chestColor: chestColorFromReward(sec.clearReward),
                battles,
                fallbackStories: battles.some((b) => b.stories.length > 0) ? undefined : fallbackStories,
            };
            if (logoId != null) entry.logoId = logoId;
            if (textId != null) entry.textId = textId;
            return entry;
        });

        parts[partNo].push({
            chapterId,
            partNo,
            chapterNo: ch.chapterNo,
            chapterType: ch.chapterType || 'NORMAL',
            chapterNoForView,
            title: chapterTitle,
            sectionCount: Math.max(ch.sectionCount ?? 0, sectionList.length),
            sectionList,
        });
    }

    parts[1].sort((a, b) => b.chapterNo - a.chapterNo);
    parts[2].sort((a, b) => b.chapterNo - a.chapterNo);

    const subCatalog = {
        missions: missionStrings,
        part1: parts[1],
        part2: parts[2],
    };

    ensureDir(path.dirname(OUTPUT_SUB_CATALOG));
    fs.writeFileSync(OUTPUT_SUB_CATALOG, JSON.stringify(subCatalog));
    const kb = (fs.statSync(OUTPUT_SUB_CATALOG).size / 1024).toFixed(1);
    console.log(`[catalog] Wrote ${OUTPUT_SUB_CATALOG} (${kb} KB) — Part 1: ${parts[1].length} chapters, Part 2: ${parts[2].length} chapters`);
    return { subCatalog, subRewardItemCodes: rewardItemCodes };
}

function buildCharaQuestCatalog() {
    const storyCatalog = readJson(path.join(REPO, 'assets', 'storyCatalog.json'), {});
    const charaList = readJson(path.join(REPO, 'assets', 'charaList.json'), []);
    const charaCards = readJson(path.join(REPO, 'assets', 'charaCards.json'), []);
    const enMsgRaw = readJson(path.join(EN_DATA_DIR, 'charaMessageList.json'), {});
    const enSectionList = readJson(path.join(EN_DATA_DIR, 'sectionList.json'), []);
    const enLive2dList = readJson(path.join(EN_DATA_DIR, 'live2dList.json'), []);
    const userCharaList = readJson(path.join(CONNECT_DIR, 'userCharaList.json'), []);
    const userSectionList = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const userQuestBattleList = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);

    const enMissionMap = {
        NOT_DEAD: 'Clear without any Magical Girls defeated',
        ACTION_15: 'Clear within 15 turns',
        ACTION_20: 'Clear within 20 turns',
        ACTION_25: 'Clear within 25 turns',
        HP_50: 'Clear with 50% HP or more',
        NO_CONTINUE: 'Clear without continuing',
    };
    const missionStrings = [];
    const missionIndex = new Map();
    const internMission = (text) => {
        if (!text) return -1;
        if (missionIndex.has(text)) return missionIndex.get(text);
        const idx = missionStrings.length;
        missionStrings.push(text);
        missionIndex.set(text, idx);
        return idx;
    };

    const charaById = new Map();
    for (const c of charaList) charaById.set(Number(c.id), c);

    const cardByCharaId = new Map();
    for (const c of charaCards) cardByCharaId.set(Number(c.charaId), c);

    // EN messages keyed by charaId -> { [messageId]: message }
    const messagesByChara = new Map();
    for (const m of Object.values(enMsgRaw || {})) {
        if (!m || !m.charaNo) continue;
        const cid = Number(m.charaNo);
        const mid = Number(m.messageId);
        if (mid < 6 || mid > 11) continue;
        if (!messagesByChara.has(cid)) messagesByChara.set(cid, {});
        if (m.message) messagesByChara.get(cid)[mid] = m.message;
    }
    // Fill missing messages from connect/userCharaList.json (JP fallback)
    for (const uc of userCharaList || []) {
        const cid = Number(uc.charaId);
        const list = uc?.chara?.charaMessageList || [];
        if (!messagesByChara.has(cid)) messagesByChara.set(cid, {});
        const map = messagesByChara.get(cid);
        for (const m of list) {
            const mid = Number(m.messageId);
            if (mid < 6 || mid > 11) continue;
            if (!map[mid] && m.message) map[mid] = m.message;
        }
    }

    const enSecById = new Map();
    for (const s of enSectionList || []) enSecById.set(Number(s.sectionId), s);

    const connectSecById = new Map();
    for (const u of userSectionList || []) {
        if (u?.section?.sectionId) connectSecById.set(Number(u.section.sectionId), u.section);
    }

    const battlesBySec = new Map();
    for (const ub of userQuestBattleList || []) {
        const qb = ub?.questBattle;
        if (!qb?.sectionId) continue;
        const sid = Number(qb.sectionId);
        if ((sid >= 300000 && sid < 400000) || (sid >= 700000 && sid < 800000)) {
            if (!battlesBySec.has(sid)) battlesBySec.set(sid, []);
            battlesBySec.get(sid).push(qb);
        }
    }

    const live2dByChara = new Map();
    for (const l of enLive2dList || []) {
        const cid = Number(l.charaId);
        if (!live2dByChara.has(cid)) live2dByChara.set(cid, []);
        live2dByChara.get(cid).push(l);
    }

    const resolveBgFromStory = (storyArr, subdir) => {
        for (const rawId of storyArr || []) {
            const file = path.join(MARE_ADV_DIR, subdir, `${rawId}.json`);
            const j = readJson(file);
            const groups = j?.story ? Object.values(j.story) : [];
            for (const turns of groups) {
                if (!Array.isArray(turns)) continue;
                for (const t of turns) {
                    const m = typeof t?.bg === 'string' && t.bg.match(/^bg_adv_(\d+)\.jpg$/i);
                    if (m) return m[1];
                }
            }
        }
        return null;
    };

    const resolveCostumeLive2d = (charaId, secId, connectSec, scSec) => {
        const l2dList = live2dByChara.get(charaId) || [];
        const byId = new Map(l2dList.map((l) => [String(l.live2dId).padStart(2, '0'), l.description]));
        const byDesc = new Map(l2dList.map((l) => [String(l.description || '').toLowerCase(), String(l.live2dId).padStart(2, '0')]));

        // 1. Exact genericId from connect/userSectionList.json
        if (connectSec?.genericId) {
            const lid = String(connectSec.genericId).slice(-2).padStart(2, '0');
            return { live2dId: lid, costumeTitle: byId.get(lid) || '' };
        }
        // 2. Match storyCatalog sectionNo against live2d description (e.g. "Swimsuit")
        const secNo = String(scSec?.sectionNo || '').trim().toLowerCase();
        if (secNo && secNo !== 'costume story' && byDesc.has(secNo)) {
            const lid = byDesc.get(secNo);
            return { live2dId: lid, costumeTitle: byId.get(lid) || '' };
        }
        // 3. Check oneShot/<sectionId>.json for a non-default live2dId
        const oneShot = readJson(path.join(MARE_ONESHOT_DIR, `${secId}.json`));
        const osChar = oneShot?.story?.group_1?.[0]?.chara?.[0];
        if (osChar?.id) {
            const s = String(osChar.id);
            if (s.startsWith(String(charaId)) && s.length === String(charaId).length + 2) {
                const lid = s.slice(-2);
                if (lid !== '00' && lid !== '01' && lid !== '02' && byId.has(lid)) {
                    return { live2dId: lid, costumeTitle: byId.get(lid) || '' };
                }
            }
        }
        // 4. Scan first ADV scenario for a costume live2dId belonging to charaId
        for (const rawId of scSec?.storyArr || []) {
            const j = readJson(path.join(MARE_ADV_DIR, 'scenario_7', `${rawId}.json`));
            if (!j?.story) continue;
            for (const turns of Object.values(j.story)) {
                if (!Array.isArray(turns)) continue;
                for (const t of turns) {
                    for (const ch of t?.chara || []) {
                        const s = String(ch?.id || '');
                        if (s.startsWith(String(charaId)) && s.length === String(charaId).length + 2) {
                            const lid = s.slice(-2);
                            if (lid !== '00' && lid !== '01' && lid !== '02' && byId.has(lid)) {
                                return { live2dId: lid, costumeTitle: byId.get(lid) || '' };
                            }
                        }
                    }
                }
            }
        }
        return { live2dId: '00', costumeTitle: '' };
    };

    const rewardItemCodes = new Set();
    const { bareToFull } = indexScenarioIds();
    const resolveStoryFull = (raw) => {
        if (!raw) return null;
        const s = String(raw);
        if (s.includes('_')) return s;
        return bareToFull.get(s) || s;
    };

    const formatChestColor = (rewardCode, fallback = 'bronze_close') => {
        const lc = String(rewardCode || '').toLowerCase();
        if (lc.includes('doppel')) return 'gold_close';
        if (lc.includes('live2d')) return 'silver_close';
        if (lc.includes('piece')) return 'gold_close';
        if (lc.includes('presented_money')) return 'gold_close';
        return fallback;
    };

    const defaultMissions = (charaId, isDoppel) => [
        internMission(enMissionMap.NOT_DEAD),
        internMission(enMissionMap.ACTION_15),
        internMission(isDoppel ? `Clear with ${charaById.get(charaId)?.name || 'this Magical Girl'} in team` : enMissionMap.NO_CONTINUE),
    ];

    const charaEntries = [];
    const scCharaList = Array.isArray(storyCatalog.chara) ? storyCatalog.chara : [];

    for (const scCh of scCharaList) {
        const charaId = Number(scCh.chapterId);
        if (!Number.isFinite(charaId)) continue;
        const meta = charaById.get(charaId);
        const card = cardByCharaId.get(charaId);
        const displayCardId = Number(scCh.displayCardId || card?.displayCardId || card?.cardId || `${charaId}1`);
        const rawName = card?.name || meta?.name || scCh.title || `Magical Girl ${charaId}`;
        const name = charaId === 1042 && rawName === 'Kyubert' ? 'Lil Kyubey' : rawName;
        const title = card?.title || null;
        const attributeId = card?.attributeId || 'LIGHT';
        const kana = meta?.kana || name;
        const messages = messagesByChara.get(charaId) || {};

        const sections = [];
        const costumeSections = [];

        for (const scSec of scCh.sectionList || []) {
            const secId = Number(scSec.sectionId);
            const isCostume = secId >= 700000 && secId < 800000;
            const enSec = enSecById.get(secId);
            const connectSec = connectSecById.get(secId);
            const storyArr = Array.isArray(scSec.storyArr) ? scSec.storyArr.map(resolveStoryFull).filter(Boolean) : [];
            const genericIndex = isCostume
                ? (connectSec?.genericIndex ?? (secId % 10))
                : (connectSec?.genericIndex ?? (secId % 10));
            const isDoppel = !isCostume && genericIndex === 4;

            const rawSecTitle = (enSec?.title && !/[^\x00-\x7F]/.test(enSec.title))
                ? enSec.title
                : (scSec.title || enSec?.title || connectSec?.title || (isDoppel ? `${name}'s Doppel` : `Ep.${genericIndex}`));
            const secTitle = charaId === 1042 ? rawSecTitle.replace(/\bKyubert\b/g, name) : rawSecTitle;

            const ap = connectSec?.ap ?? (isCostume ? 10 : (isDoppel ? 20 : [0, 8, 12, 16][genericIndex] || 12));
            const difficulty = connectSec?.difficulty ?? (isCostume ? 30 : (isDoppel ? 80 : [0, 10, 30, 50][genericIndex] || 30));
            const message = enSec?.message || connectSec?.message || '';
            const clearRewardCode = connectSec?.clearRewardCode
                || (isCostume ? 'ITEM_PRESENTED_MONEY_3' : (isDoppel ? `DOPPEL_${charaId}00` : (genericIndex === 3 ? 'ITEM_PRESENTED_MONEY_5' : 'ITEM_PRESENTED_MONEY_5')));
            if (clearRewardCode.startsWith('ITEM_')) rewardItemCodes.add(clearRewardCode);

            const chestColor = connectSec?.clearReward?.item?.treasureChestColor
                ? `${String(connectSec.clearReward.item.treasureChestColor).toLowerCase()}_close`
                : formatChestColor(clearRewardCode, isCostume ? 'gold_close' : 'bronze_close');

            const imagePath = connectSec?.imagePath
                || resolveBgFromStory(storyArr, isCostume ? 'scenario_7' : 'scenario_3')
                || (isDoppel ? '21251' : '11061');

            let battles = [];
            const realBattles = battlesBySec.get(secId);
            if (realBattles && realBattles.length > 0) {
                battles = realBattles
                    .slice()
                    .sort((a, b) => a.sectionIndex - b.sectionIndex)
                    .map((qb) => {
                        const rc = qb.missionRewardCode || 'ITEM_PRISM_1';
                        if (rc.startsWith('ITEM_')) rewardItemCodes.add(rc);
                        const stories = [];
                        const pushStory = (raw) => {
                            const resolved = resolveStoryFull(raw?.storyId || raw);
                            if (resolved && !stories.includes(resolved)) stories.push(resolved);
                        };
                        pushStory(qb.startStory);
                        if (Array.isArray(qb.questStoryList)) {
                            for (const extra of qb.questStoryList) pushStory(extra);
                        }
                        pushStory(qb.endStory);
                        const m1 = internMission(enMissionMap[qb.mission1] || qb.missionMaster1?.description || enMissionMap.NOT_DEAD);
                        const m2 = internMission(enMissionMap[qb.mission2] || qb.missionMaster2?.description || enMissionMap.ACTION_15);
                        const m3 = internMission(
                            qb.mission3?.startsWith('MEMBER_CHARA_')
                                ? `Clear with ${name} in team`
                                : (enMissionMap[qb.mission3] || qb.missionMaster3?.description || enMissionMap.NO_CONTINUE)
                        );
                        return {
                            id: Number(qb.questBattleId),
                            idx: Number(qb.sectionIndex),
                            type: qb.questBattleType || 'NORMAL',
                            ap,
                            diff: difficulty,
                            rc,
                            m: [m1, m2, m3],
                            stories,
                        };
                    });
            } else if (isCostume) {
                rewardItemCodes.add('ITEM_PRISM_1');
                battles = [{
                    id: secId * 10 + 1,
                    idx: 1,
                    type: 'NORMAL',
                    ap,
                    diff: difficulty,
                    rc: 'ITEM_PRISM_1',
                    m: defaultMissions(charaId, false),
                    stories: storyArr,
                }];
            } else {
                rewardItemCodes.add('ITEM_PRISM_1');
                const mList = defaultMissions(charaId, isDoppel);
                const splits = isDoppel
                    ? [[], [], []]
                    : storyArr.length >= 4
                        ? [[storyArr[0]], [storyArr[1]], storyArr.slice(2)]
                        : storyArr.length === 3
                            ? [[storyArr[0]], [storyArr[1]], [storyArr[2]]]
                            : storyArr.length === 2
                                ? [[storyArr[0]], [storyArr[1]], []]
                                : [[...storyArr], [], []];
                battles = splits.map((st, i) => ({
                    id: secId * 10 + (i + 1),
                    idx: i + 1,
                    type: 'NORMAL',
                    ap,
                    diff: difficulty,
                    rc: 'ITEM_PRISM_1',
                    m: mList,
                    stories: st,
                }));
            }

            const entry = {
                sectionId: secId,
                genericIndex,
                title: secTitle,
                charaId,
                charaName: name,
                defaultCardId: displayCardId,
                imagePath,
                ap,
                difficulty,
                message,
                clearRewardCode,
                chestColor,
                battles,
            };

            if (isCostume) {
                const { live2dId, costumeTitle } = resolveCostumeLive2d(charaId, secId, connectSec, scSec);
                entry.live2dId = live2dId;
                entry.costumeTitle = costumeTitle || (scSec.sectionNo && scSec.sectionNo !== 'Costume Story' ? scSec.sectionNo : '');
                costumeSections.push(entry);
            } else {
                sections.push(entry);
            }
        }

        sections.sort((a, b) => a.genericIndex - b.genericIndex);
        costumeSections.sort((a, b) => a.genericIndex - b.genericIndex);

        if (sections.length > 0 || costumeSections.length > 0) {
            charaEntries.push({
                charaId,
                name,
                kana,
                title,
                attributeId,
                displayCardId,
                messages,
                sections,
                costumeSections,
            });
        }
    }

    charaEntries.sort((a, b) => a.charaId - b.charaId);

    const charaCatalog = {
        missions: missionStrings,
        chara: charaEntries,
    };

    ensureDir(path.dirname(OUTPUT_CHARA_CATALOG));
    fs.writeFileSync(OUTPUT_CHARA_CATALOG, JSON.stringify(charaCatalog));
    const kb = (fs.statSync(OUTPUT_CHARA_CATALOG).size / 1024).toFixed(1);
    const totalMgs = charaEntries.reduce((n, c) => n + c.sections.length, 0);
    const totalCostume = charaEntries.reduce((n, c) => n + c.costumeSections.length, 0);
    console.log(`[catalog] Wrote ${OUTPUT_CHARA_CATALOG} (${kb} KB) — ${charaEntries.length} characters, ${totalMgs} MGS sections, ${totalCostume} costume sections`);
    return { charaCatalog, charaRewardItemCodes: rewardItemCodes };
}

const EVENT_PARAM_ORDER = ['FIRE', 'WATER', 'TIMBER', 'LIGHT', 'DARK', 'ALL'];
const EVENT_PARAM_LABEL = {
    FIRE: 'Flame',
    WATER: 'Aqua',
    TIMBER: 'Forest',
    LIGHT: 'Light',
    DARK: 'Dark',
    ALL: 'All Elements',
};
const EVENT_DIFF_TITLE = {
    1: 'BATTLE ◆ Beginner',
    2: 'BATTLE ◆ Initiate',
    3: 'BATTLE ◆ Advanced',
    4: 'BATTLE ◆ Master',
};
const VALID_COMPOSE_ATTRS = new Set(['fire', 'water', 'timber', 'light', 'dark', 'all']);

function resolveEventDropRelPath(code) {
    if (!code || typeof code !== 'string') return null;
    const giftMatch = /^GIFT_(\d+)_\d+$/.exec(code);
    if (giftMatch) {
        return `gift/item_gift_a_${giftMatch[1]}.png`;
    }
    const composeMatch = /^ITEM_COMPOSE_ITEM_([A-Z]+)(?:_(PP|P))?_\d+$/.exec(code);
    if (composeMatch) {
        const attr = composeMatch[1].toLowerCase();
        if (!VALID_COMPOSE_ATTRS.has(attr)) return null;
        const suffix = composeMatch[2] ? `_${composeMatch[2].toLowerCase()}` : '';
        return `item/compose_item_${attr}_a${suffix}.png`;
    }
    return null;
}

function buildEventQuestCatalog() {
    const userSections = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const userBattles = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);
    const imageNativeDir = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'image_native');
    const hasLocalNative = fs.existsSync(imageNativeDir);

    const battlesBySection = new Map();
    for (const ub of userBattles) {
        const qb = ub.questBattle;
        if (!qb) continue;
        const secId = Number(qb.sectionId);
        if (!battlesBySection.has(secId)) battlesBySection.set(secId, []);
        battlesBySection.get(secId).push(qb);
    }

    const missionStringToIdx = new Map();
    const missionStrings = [];
    function internMission(text) {
        if (!text) return -1;
        let idx = missionStringToIdx.get(text);
        if (idx === undefined) {
            idx = missionStrings.length;
            missionStrings.push(text);
            missionStringToIdx.set(text, idx);
        }
        return idx;
    }

    const rewardItemCodes = new Set();
    const sections = [];
    const seenParams = new Set();

    for (const us of userSections) {
        const sec = us.section;
        if (!sec || sec.questType !== 'ENHANCEMENT_AROUSAL') continue;
        const param = String(sec.parameter || '').toUpperCase();
        if (!EVENT_PARAM_ORDER.includes(param) || seenParams.has(param)) continue;
        seenParams.add(param);

        const rawBattles = (battlesBySection.get(Number(sec.sectionId)) || [])
            .slice()
            .sort((a, b) => (b.sectionIndex || 0) - (a.sectionIndex || 0));

        const battles = rawBattles.map((qb) => {
            const idx = Number(qb.sectionIndex) || 1;
            const missions = [1, 2, 3].map((n) => {
                const code = qb[`mission${n}`];
                const jpDesc = qb[`missionMaster${n}`]?.description || '';
                return internMission(translateMissionDesc(code, jpDesc));
            });
            const rc = qb.missionRewardCode || '';
            if (rc) rewardItemCodes.add(rc);

            const dropsSet = new Set();
            for (const key of ['defaultDropItem', 'dropItem1', 'dropItem2', 'dropItem3', 'dropItem4', 'dropItem5']) {
                const dropObj = qb[key];
                if (!dropObj) continue;
                for (const [dk, dv] of Object.entries(dropObj)) {
                    if (!dk.startsWith('rewardCode') || typeof dv !== 'string') continue;
                    const rel = resolveEventDropRelPath(dv);
                    if (!rel) continue;
                    if (hasLocalNative && !fs.existsSync(path.join(imageNativeDir, ...rel.split('/')))) continue;
                    dropsSet.add(rel);
                }
            }

            return {
                id: Number(qb.questBattleId),
                idx,
                title: qb.title || EVENT_DIFF_TITLE[idx] || `BATTLE ◆ ${idx}`,
                ap: Number(qb.ap) || 0,
                diff: Number(qb.difficulty) || 0,
                missions,
                rc,
                chest: 'gold_close',
                drops: Array.from(dropsSet),
            };
        });

        sections.push({
            sectionId: Number(sec.sectionId),
            parameter: param,
            title: `Labyrinth of Enhancement & Awakening`,
            subLabel: EVENT_PARAM_LABEL[param] || param,
            battles,
        });
    }

    sections.sort((a, b) => EVENT_PARAM_ORDER.indexOf(a.parameter) - EVENT_PARAM_ORDER.indexOf(b.parameter));

    const eventCatalog = {
        missions: missionStrings,
        sections,
    };

    ensureDir(path.dirname(OUTPUT_EVENT_CATALOG));
    fs.writeFileSync(OUTPUT_EVENT_CATALOG, JSON.stringify(eventCatalog));
    const kb = (fs.statSync(OUTPUT_EVENT_CATALOG).size / 1024).toFixed(1);
    const totalBattles = sections.reduce((n, s) => n + s.battles.length, 0);
    console.log(`[catalog] Wrote ${OUTPUT_EVENT_CATALOG} (${kb} KB) — ${sections.length} sections, ${totalBattles} battles`);
    return { eventCatalog, eventRewardItemCodes: rewardItemCodes };
}

function buildPuellaHistoriaCatalog() {
    const userSections = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const userBattles = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);
    const enSectionsArr = readJson(path.join(EN_DATA_DIR, 'sectionList.json'), []);
    const enSectionMap = new Map(enSectionsArr.map((s) => [Number(s.sectionId), s]));
    const storyCatalog = readJson(path.join(REPO, 'assets', 'storyCatalog.json'), {});
    const charaList = readJson(path.join(REPO, 'assets', 'charaList.json'), []);
    const charaCards = readJson(path.join(REPO, 'assets', 'charaCards.json'), []);
    const charaCardMap = new Map();
    for (const entry of (Array.isArray(charaCards) ? charaCards : Object.values(charaCards || {}))) {
        const cid = entry?.charaId ?? entry?.id;
        const cardId = entry?.displayCardId ?? entry?.cardId;
        if (cid != null && cardId != null) charaCardMap.set(Number(cid), Number(cardId));
    }
    const overviewJson = readJson(
        path.join(PARENT, 'assets', 'puella-historia', 'magica', 'resource', 'image_web', '_json', 'puellaHistoria', 'overview.json'),
        { overviewList: {} }
    );
    const { bareToFull } = indexScenarioIds();

    const charaNameMap = new Map();
    const charaEntries = Array.isArray(charaList) ? charaList : Object.values(charaList || {});
    for (const c of charaEntries) {
        const cid = c?.id ?? c?.charaId;
        if (c && cid != null && c.name) {
            charaNameMap.set(Number(cid), String(c.name));
        }
    }

    const sectionMap = new Map();
    for (const us of userSections) {
        if (us?.section) sectionMap.set(Number(us.sectionId || us.section.sectionId), us.section);
    }

    const battlesBySection = new Map();
    for (const ub of userBattles) {
        const qb = ub.questBattle;
        if (!qb) continue;
        const secId = Number(qb.sectionId);
        if (!battlesBySection.has(secId)) battlesBySection.set(secId, []);
        battlesBySection.get(secId).push(qb);
    }

    const phStoryEntries = new Map();
    for (const entry of (storyCatalog.puellaHistoria || [])) {
        phStoryEntries.set(Number(entry.eventId), entry);
    }

    const missionStringToIdx = new Map();
    const missionStrings = [];
    function internMission(text) {
        if (!text) return -1;
        let idx = missionStringToIdx.get(text);
        if (idx === undefined) {
            idx = missionStrings.length;
            missionStrings.push(text);
            missionStringToIdx.set(text, idx);
        }
        return idx;
    }

    function resolveStoryFullId(rawId) {
        if (!rawId) return null;
        const str = String(rawId).trim();
        if (!str) return null;
        if (str.includes('_')) return str;
        return bareToFull.get(str) || str;
    }

    function splitStoryIds(raw) {
        if (!raw) return [];
        return String(raw).split(/[,:]/).map((s) => resolveStoryFullId(s)).filter(Boolean);
    }

    const rewardItemCodes = new Set();

    // 1. Present Day Kamihama (puellaHistoriaNum: 99, section 103401..103407)
    // Dynamic stages advance speaker/location/dialogue/outline as episodes are cleared.
    const commonSec = sectionMap.get(103401) || {};
    const commonEpisodes = [
        { idx: 0, title: 'Prologue', storyId: resolveStoryFullId('103401-1') },
        { idx: 1, title: 'Ep. 1', storyId: resolveStoryFullId('103402-1') },
        { idx: 2, title: 'Ep. 2', storyId: resolveStoryFullId('103403-1') },
        { idx: 3, title: 'Ep. 3', storyId: resolveStoryFullId('103404-1') },
        { idx: 4, title: 'Ep. 4', storyId: resolveStoryFullId('103405-1') },
        { idx: 5, title: 'Ep. 5', storyId: resolveStoryFullId('103406-1') },
        { idx: 6, title: 'Ep. 6', storyId: resolveStoryFullId('103407-1') },
    ].filter((ep) => ep.storyId);

    const commonStageMeta = [
        { stageIdx: 0, sectionId: 103401, charaId: 1020 },
        { stageIdx: 1, sectionId: 103402, charaId: 1016 },
        { stageIdx: 2, sectionId: 103403, charaId: 1017 },
        { stageIdx: 3, sectionId: 103404, charaId: 1020 },
        { stageIdx: 4, sectionId: 103405, charaId: 1002 },
        { stageIdx: 5, sectionId: 103406, charaId: 1005 },
        { stageIdx: 6, sectionId: 103407, charaId: 1002 },
    ];
    const commonStages = commonStageMeta.map((sm) => {
        const enSt = enSectionMap.get(sm.sectionId) || {};
        const fallbackCardId = charaCardMap.get(sm.charaId) || (sm.charaId === 1002 ? 10022 : 10204);
        return {
            stageIdx: sm.stageIdx,
            sectionId: sm.sectionId,
            oneShotSectionId: sm.sectionId,
            areaDetailName: enSt.areaDetailName || '',
            charaId: sm.charaId,
            charaName: enSt.charaName || charaNameMap.get(sm.charaId) || '',
            message: enSt.message || '',
            outline: enSt.outline || '',
            outlineTitle: enSt.title || 'Present Day Kamihama',
            outlineCardId: fallbackCardId,
        };
    });
    const firstCommonStage = commonStages[0];

    const commonStory = {
        sectionId: 103401,
        oneShotSectionId: firstCommonStage.oneShotSectionId,
        num: 99,
        title: firstCommonStage.outlineTitle || 'Present Day Kamihama',
        jpTitle: commonSec.title || '現代神浜編',
        areaDetailName: firstCommonStage.areaDetailName,
        imagePath: commonSec.imagePath || '19093',
        charaId: firstCommonStage.charaId,
        charaName: firstCommonStage.charaName,
        message: firstCommonStage.message,
        outline: firstCommonStage.outline,
        outlineTitle: firstCommonStage.outlineTitle,
        outlineCardId: firstCommonStage.outlineCardId,
        stages: commonStages,
        ap: 0,
        difficulty: 1,
        battles: commonEpisodes.map((ep) => ({
            id: 1034010 + ep.idx + 1,
            idx: ep.idx,
            title: ep.title,
            type: 'NONE',
            ap: 0,
            diff: 1,
            stories: [ep.storyId],
            missions: [-1, -1, -1],
            rc: '',
            chest: 'bronze_close',
        })),
    };

    // 2. The 6 Historical Eras (puellaHistoriaNum: 1..6, sections 103501..104001)
    // Default stage is Part 1 (103X01); advances dynamically to Part 2 (103X02) once all
    // Part 1 battles are cleared or any Part 2 battle is cleared.
    const eraMeta = [
        { num: 1, sectionId: 103501, part1CharaId: 1045, part2SectionId: 103502, part2CharaId: 1046, eventId: 1183, bgm: 'bgm01_battle05_hca.hca', defaultTitle: 'Battle Maidens of Kamihama' },
        { num: 2, sectionId: 103601, part1CharaId: 1025, part2SectionId: 103602, part2CharaId: 1048, eventId: 1186, bgm: 'bgm03_story08_hca.hca', defaultTitle: 'Mirage of Alexandria' },
        { num: 3, sectionId: 103701, part1CharaId: 1049, part2SectionId: 103702, part2CharaId: 1050, eventId: 1190, bgm: 'bgm01_battle04_hca.hca', defaultTitle: 'Valkyrie of Vik' },
        { num: 4, sectionId: 103801, part1CharaId: 1051, part2SectionId: 103802, part2CharaId: 1051, eventId: 1191, bgm: 'bgm03_story18_hca.hca', defaultTitle: 'Rakshasi of Tibet' },
        { num: 5, sectionId: 103901, part1CharaId: 1052, part2SectionId: 103902, part2CharaId: 1052, eventId: 1194, bgm: 'bgm05_event10_hca.hca', defaultTitle: 'Heiress of Yamatai' },
        { num: 6, sectionId: 104001, part1CharaId: 1053, part2SectionId: 104002, extraSectionIds: [104003], part2CharaId: 1053, eventId: 1196, bgm: 'bgm23_magus02_hca.hca', defaultTitle: 'Sweetheart of Pax Romana' },
    ];

    const phServerSectionIds = [104101, 104102];
    for (const meta of eraMeta) {
        phServerSectionIds.push(meta.sectionId, meta.part2SectionId, ...(meta.extraSectionIds || []));
    }
    const serverBattlesBySec = loadServerQuestBattlesBySection(phServerSectionIds);

    function extractPhStories(qb, initial = []) {
        const stories = [...initial];
        const add = (raw) => {
            const full = resolveStoryFullId(raw?.storyId || raw);
            if (full && !stories.includes(full)) stories.push(full);
        };
        add(qb.startStory);
        add(qb.onlyStory);
        if (Array.isArray(qb.questStoryList)) {
            for (const extra of qb.questStoryList) add(extra);
        }
        add(qb.endStory);
        return stories;
    }

    function mapPhMissions(qb) {
        return [1, 2, 3].map((n) => {
            const code = qb[`mission${n}`];
            const jpDesc = qb[`missionMaster${n}`]?.description || '';
            return internMission(translateMissionDesc(code, jpDesc));
        });
    }

    const eras = eraMeta.map((meta) => {
        const sec = sectionMap.get(meta.sectionId) || {};
        const enPart1 = enSectionMap.get(meta.sectionId) || {};
        const enPart2 = enSectionMap.get(meta.part2SectionId) || enPart1;
        const storyEntry = phStoryEntries.get(meta.eventId) || { eventName: '', storyList: [] };
        const ov = overviewJson.overviewList?.[String(meta.num)] || {};
        const rawTitle = enPart1.title
            || enPart2.title
            || String(storyEntry.eventName || '').replace(/^Puella Historia:\s*/i, '').trim()
            || meta.defaultTitle;

        const sortBySectionIndex = (list) => list.slice().sort((a, b) => (Number(a.sectionIndex) || 0) - (Number(b.sectionIndex) || 0));
        const serverPart1 = serverBattlesBySec.get(meta.sectionId) || [];
        const rawBattles = sortBySectionIndex(serverPart1.length > 0 ? serverPart1 : (battlesBySection.get(meta.sectionId) || []));

        const coveredStories = new Set();
        const battles = [];

        // Integrate OP (51XX10-0) into the start of BATTLE 1 (no standalone OP row in game)
        const opItem = (storyEntry.storyList || []).find((s) => /^OP$/i.test(String(s.storyTitle || '').trim()));
        const opIds = opItem ? splitStoryIds(opItem.storyIds) : [];
        opIds.forEach((id) => coveredStories.add(id.split('_')[0]));

        let defaultMissions = [-1, -1, -1];
        let defaultRc = 'ITEM_PRESENTED_MONEY_3';
        let defaultAp = Number(sec.ap) || 10;
        let defaultDiff = Number(sec.difficulty) || 30;

        rawBattles.forEach((qb, i) => {
            const idx = i + 1;
            const stories = extractPhStories(qb, i === 0 ? opIds : []);
            stories.forEach((full) => coveredStories.add(full.split('_')[0]));
            const missions = mapPhMissions(qb);
            const rc = qb.missionRewardCode || defaultRc;
            if (rc) rewardItemCodes.add(rc);
            if (i === 0) {
                defaultMissions = missions;
                defaultRc = rc;
                defaultAp = Number(qb.ap ?? sec.ap) || 10;
                defaultDiff = Number(qb.difficulty ?? sec.difficulty) || 30;
            }
            battles.push({
                id: Number(qb.questBattleId),
                idx,
                title: qb.questBattleType === 'NONE' ? `STORY ${idx}` : `BATTLE ${idx}`,
                type: qb.questBattleType || 'NORMAL',
                ap: Number(qb.ap ?? sec.ap) || 10,
                diff: Number(qb.difficulty ?? sec.difficulty) || 30,
                stories,
                missions,
                rc,
                chest: chestColorFromCode(rc, 'bronze_close'),
            });
        });

        const part1Count = battles.length;

        // Append Part 2/3 battles from server master data when available
        const part2SectionIds = [meta.part2SectionId, ...(meta.extraSectionIds || [])];
        const part2RawBattles = [];
        for (const p2SecId of part2SectionIds) {
            const rows = serverBattlesBySec.get(p2SecId) || [];
            part2RawBattles.push(...sortBySectionIndex(rows));
        }

        let nextIdx = battles.length + 1;
        for (const qb of part2RawBattles) {
            const stories = extractPhStories(qb);
            stories.forEach((full) => coveredStories.add(full.split('_')[0]));
            const missions = mapPhMissions(qb);
            const rc = qb.missionRewardCode || defaultRc;
            if (rc) rewardItemCodes.add(rc);
            battles.push({
                id: Number(qb.questBattleId),
                idx: nextIdx,
                title: qb.questBattleType === 'NONE' ? `STORY ${nextIdx}` : `BATTLE ${nextIdx}`,
                type: qb.questBattleType || 'NORMAL',
                ap: Number(qb.ap ?? defaultAp) || 10,
                diff: Number(qb.difficulty ?? defaultDiff) || 30,
                stories,
                missions,
                rc,
                chest: chestColorFromCode(rc, 'bronze_close'),
            });
            nextIdx++;
        }

        // Fallback: append any story episodes not yet covered by Part 1/2/3 questBattle rows
        for (const item of (storyEntry.storyList || [])) {
            const ids = splitStoryIds(item.storyIds);
            const uncovered = ids.filter((id) => !coveredStories.has(id.split('_')[0]));
            if (uncovered.length === 0) continue;
            ids.forEach((id) => coveredStories.add(id.split('_')[0]));
            if (defaultRc) rewardItemCodes.add(defaultRc);
            battles.push({
                id: meta.sectionId * 100 + nextIdx,
                idx: nextIdx,
                title: `BATTLE ${nextIdx}`,
                type: 'NORMAL',
                ap: defaultAp,
                diff: defaultDiff,
                stories: ids,
                missions: defaultMissions,
                rc: defaultRc,
                chest: chestColorFromCode(defaultRc, 'bronze_close'),
            });
            nextIdx++;
        }

        const stages = [
            {
                part: 1,
                sectionId: meta.sectionId,
                oneShotSectionId: meta.sectionId,
                areaDetailName: enPart1.areaDetailName || sec.areaDetailName || '',
                charaId: meta.part1CharaId,
                charaName: enPart1.charaName || charaNameMap.get(meta.part1CharaId) || sec.charaName || '',
                message: enPart1.message || sec.message || '',
            },
            {
                part: 2,
                sectionId: meta.part2SectionId,
                oneShotSectionId: meta.part2SectionId,
                areaDetailName: enPart2.areaDetailName || enPart1.areaDetailName || sec.areaDetailName || '',
                charaId: meta.part2CharaId,
                charaName: enPart2.charaName || charaNameMap.get(meta.part2CharaId) || '',
                message: enPart2.message || enPart1.message || '',
            },
        ];

        return {
            num: meta.num,
            sectionId: meta.sectionId,
            oneShotSectionId: stages[0].oneShotSectionId,
            eventId: meta.eventId,
            bgm: meta.bgm,
            title: rawTitle,
            jpTitle: sec.title || '',
            areaDetailName: stages[0].areaDetailName,
            imagePath: sec.imagePath || '',
            charaId: stages[0].charaId,
            charaName: stages[0].charaName,
            message: stages[0].message,
            part1Count,
            stages,
            ap: Number(sec.ap) || 10,
            difficulty: Number(sec.difficulty) || 30,
            overview: {
                title: ov.title || rawTitle,
                text: String(ov.mainText || '').replace(/＠/g, '\n'),
                img: ov.img ? String(ov.img).replace(/^\//, '') : `page/quest/puellaHistoria/top/synopsis_s_0${meta.num}.png`,
            },
            battles,
        };
    });

    // 3. Pillar of Tomorrow (SingleRaid, eventId: 99)
    // Fixed coordinates verified verbatim from lastBattle/Model.js
    const lastEntry = phStoryEntries.get(99) || { storyList: [] };
    const raidCoords = [
        { x: 742, y: 1662 },
        { x: 918, y: 1514 },
        { x: 1129, y: 1426 },
        { x: 1296, y: 1330 },
        { x: 994, y: 1291 },
        { x: 1197, y: 1211 },
        { x: 1062, y: 1101 },
        { x: 1120, y: 861 },
    ];
    const raidMissions = [
        internMission('Clear without losing any Magical Girls'),
        internMission('Clear within 15 Turn(s)'),
        internMission('Clear without using a Continue'),
    ];
    const raid104101 = (serverBattlesBySec.get(104101) || []).slice().sort((a, b) => (Number(a.sectionIndex) || 0) - (Number(b.sectionIndex) || 0));
    const raid104102 = (serverBattlesBySec.get(104102) || []).slice().sort((a, b) => (Number(a.sectionIndex) || 0) - (Number(b.sectionIndex) || 0));
    const raidPoints = raidCoords.map((pt, i) => {
        const isLast = i === raidCoords.length - 1;
        const pointId = 10 + i;
        const qb = isLast ? raid104102[0] : raid104101[i];
        const fallbackStories = isLast
            ? [resolveStoryFullId('519810-1'), resolveStoryFullId('519810-2')].filter(Boolean)
            : [resolveStoryFullId(`104101-${i + 1}`)].filter(Boolean);
        const stories = qb ? extractPhStories(qb) : fallbackStories;
        const rc = qb?.missionRewardCode || 'ITEM_PRESENTED_MONEY_3';
        if (rc) rewardItemCodes.add(rc);
        return {
            pointId,
            dayId: String(i + 1),
            battleNo: i + 1,
            iconType: isLast ? 'LAST' : 'BOSS',
            x: pt.x,
            y: pt.y,
            title: isLast ? 'Ep.9 & Epilogue' : `Ep.${i + 2}`,
            ap: Number(qb?.ap ?? 10) || 10,
            diff: Number(qb?.difficulty ?? (isLast ? 100 : 60 + i * 5)) || 20,
            rc,
            chest: chestColorFromCode(rc, 'bronze_close'),
            missions: qb ? mapPhMissions(qb) : raidMissions,
            stories,
        };
    });

    const lastBattle = {
        eventId: 99,
        title: lastEntry.eventName || 'Pillar of Tomorrow',
        bgm: 'bgm22_battle07_hca.hca',
        openingStoryId: resolveStoryFullId('519810-0'),
        epilogueStoryIds: [resolveStoryFullId('519810-1'), resolveStoryFullId('519810-2')].filter(Boolean),
        points: raidPoints,
        specials: (lastEntry.storyList || [])
            .filter((s) => String(s.storyIds || '').includes('519810-1'))
            .filter((s) => /519810-1[1-8]/.test(String(s.storyIds || '')))
            .map((s) => ({ title: s.storyTitle, storyIds: splitStoryIds(s.storyIds) })),
    };

    const phCatalog = {
        prologueStoryId: resolveStoryFullId('103401-1'),
        missions: missionStrings,
        commonStory,
        eras,
        lastBattle,
    };

    ensureDir(path.dirname(OUTPUT_PH_CATALOG));
    fs.writeFileSync(OUTPUT_PH_CATALOG, JSON.stringify(phCatalog));
    const kb = (fs.statSync(OUTPUT_PH_CATALOG).size / 1024).toFixed(1);
    console.log(`[catalog] Wrote ${OUTPUT_PH_CATALOG} (${kb} KB) — ${eras.length} eras, ${commonStory.battles.length} common episodes, ${raidPoints.length} raid points`);
    return { phCatalog, phRewardItemCodes: rewardItemCodes };
}

function copyQuestSprites(catalog, rewardItemCodes) {
    const assets = [
        // Bottom tab bar + common quest chrome
        'page/quest/footer_rainbow.png',
        'page/quest/footer_line.png',
        'page/quest/badge.png',
        'page/quest/tab_main_quest.png',
        'page/quest/tab_main_quest_s.png',
        'page/quest/tab_side_quest.png',
        'page/quest/tab_side_quest_s.png',
        'page/quest/tab_side_quest_gray.png',
        'page/quest/tab_side_quest_gray_s.png',
        'page/quest/tab_chara_quest.png',
        'page/quest/tab_chara_quest_s.png',
        'page/quest/tab_event_quest_a.png',
        'page/quest/tab_event_quest_s_a.png',
        'page/quest/focus_banner_bg_a.png',
        'page/quest/bg_section_newest.png',
        'page/quest/chapter_header.png',
        'page/quest/chapter_header_02.png',
        'page/quest/btn_list_open.png',
        'page/quest/btn_list_close.png',
        'page/quest/reward.png',
        'page/quest/quest_state_new.png',
        'page/quest/quest_state_clear.png',
        'page/quest/quest_state_comp.png',
        'page/quest/icon_notclear.png',
        'page/quest/icon_complete.png',
        'page/quest/bg_place_l.png',
        'page/quest/bg_place_c.png',
        'page/quest/bg_place_r.png',

        // MainQuest banners & toggles
        'page/quest/main/bg_chapter_a.png',
        'page/quest/main/bg_chapter_challenge_a.png',
        'page/quest/main/bg_section.png',
        'page/quest/main/bg_section_02.png',
        'page/quest/main/bg_section_02_off.png',
        'page/quest/main/bg_section_challenge.png',
        'page/quest/main/bg_section_challenge_02.png',
        'page/quest/main/bg_section_detail_a.png',
        'page/quest/main/bg_section_detail_02_a.png',
        'page/quest/main/bg_section_detail_challenge_a.png',
        'page/quest/main/bg_section_detail_challenge_02.png',
        'page/quest/main/bg_quest_battle.png',
        'page/quest/main/bg_quest_battle_02.png',
        'page/quest/main/bg_quest_battle_challenge.png',
        'page/quest/main/bg_quest_battle_challenge_02.png',
        'page/quest/main/bg_quest_story_02.png',
        'page/quest/main/btn_challenge_a.png',
        'page/quest/main/btn_normal_a.png',
        'page/quest/main/btn_first.png',
        'page/quest/main/btn_second.png',
        'page/quest/main/icon_challenge.png',
        'page/quest/main/icon_clear.png',
        'page/quest/main/titleBg/bg_chapter_17.png',
        'page/quest/main/titleBg/bg_chapter_18.png',
        'page/quest/main/titleBg/bg_chapter_19.png',
        'page/quest/main/titleBg/bg_chapter_29.png',
        'page/quest/main/titleBg/bg_chapter_challenge_17.png',
        'page/quest/main/titleBg/bg_chapter_challenge_18.png',
        'page/quest/main/titleBg/bg_chapter_challenge_19.png',
        'page/quest/main/titleBg/bg_chapter_challenge_29.png',

        // SubQuest (Another Story) banners & toggles
        'page/quest/sub/bg_chapter_a.png',
        'page/quest/sub/bg_chapter_2.png',
        'page/quest/sub/bg_section.png',
        'page/quest/sub/bg_section_2.png',
        'page/quest/sub/bg_section_detail.png',
        'page/quest/sub/bg_section_detail_02_a.png',
        'page/quest/sub/bg_quest_battle.png',
        'page/quest/sub/bg_quest_battle_02.png',
        'page/quest/sub/btn_first.png',
        'page/quest/sub/btn_second.png',
        'page/quest/sub/chapter_header_02_sub.png',
        'page/quest/sub/icon_clear_2.png',
        'page/quest/sub/reward.png',

        // Puella Historia entry button on MainQuest
        'page/quest/puellaHistoria/top/btn_main.png',

        // QuestBattleSelect sprites
        'page/quest/questBattle/section_header.png',
        'page/quest/questBattle/section_header_02.png',
        'page/quest/questBattle/section_header_another_02.png',
        'page/quest/questBattle/bg_serif.png',
        'page/quest/questBattle/bg_point_frame.png',
        'page/quest/questBattle/bg_reward.png',
        'page/quest/questBattle/mission.png',
        'page/quest/questBattle/complete.png',
        'page/quest/questBattle/mission_star_l_on.png',
        'page/quest/questBattle/mission_star_l_off.png',
        'page/quest/questBattle/mission_star_s_on.png',
        'page/quest/questBattle/mission_star_s_off.png',
        'page/quest/questBattle/icon_ap_zero_02.png',
        'page/quest/questBattle/icon_auto.png',

        // Branch / SingleRaid map overlay chrome
        'page/quest/main/singleraid/section_newest.png',
        'page/chara/tree/btn_big_on.png',
        'page/chara/tree/btn_big_off.png',
        'page/chara/tree/btn_small_on.png',
        'page/chara/tree/btn_small_off.png',
        'page/chara/tree/btn_navi.png',

        // CharaQuest (Magical Girl Stories) & Costume Stories
        'page/quest/icon_lock.png',
        'page/quest/icon_doppel_lock.png',
        'page/quest/chara/bg_chara_a.png',
        'page/quest/chara/bg_quest_battle.png',
        'page/quest/chara/bg_section.png',
        'page/quest/chara/bg_section_detail.png',
        'page/quest/chara/chara_name_bg.png',
        'page/quest/chara/chara_name_bg_twinkle_00.png',
        'page/quest/chara/chara_name_bg_twinkle_01.png',
        'page/quest/chara/chara_name_line.png',
        'page/quest/chara/frame_chara.png',
        'page/quest/chara/header_chara.png',
        'page/quest/chara/icon_clear.png',
        'page/quest/chara/icon_doppel_clear.png',
        'page/quest/chara/icon_doppel_complete.png',
        'page/quest/chara/icon_doppel_notclear.png',
        'page/quest/chara/pattern_bg_00.png',
        'page/quest/chara/pattern_bg_01.png',
        'page/quest/costume/bg_costume.png',
        'page/quest/costume/bg_quest_battle.png',
        'page/quest/costume/bg_section.png',
        'page/quest/costume/bg_section_detail_a.png',
        'page/quest/costume/header_costume.png',
        'common/chara/chara_base_S.png',
        'common/chara/chara_frame_S.png',
        'item/main/live2d.png',
        'item/main/doppel.png',
        'item/frame/item_frame03.png',

        // Common treasure chests & filter toggle icons
        'common/treasure/bronze_close.png',
        'common/treasure/silver_close.png',
        'common/treasure/gold_close.png',
        'common/filter/icon_filter_on.png',
        'common/filter/icon_filter_off.png',

        // EventQuest (Labyrinth Quests) chrome
        'page/quest/week/week_title.png',
        'page/quest/week/bg_mission.png',
        'page/quest/week/bg_chapter_compose_a.png',
        'page/quest/week/week_header_a.png',
        'page/quest/week/bg_quest_battle_compose.png',

        // Puella Historia hub, popups, ripple, chapter list & SingleRaid drawer chrome
        'page/quest/puellaHistoria/archives/story_collection_commontitle.png',
        'page/quest/puellaHistoria/commonStory/bg_puellahistoria_page_title_a.png',
        'page/quest/puellaHistoria/commonStory/bg_quest_story.png',
        'page/quest/puellaHistoria/commonStory/btn_puellahistoria.png',
        'page/quest/puellaHistoria/top/bg_popup_title_c.png',
        'page/quest/puellaHistoria/top/bg_popup_title_l.png',
        'page/quest/puellaHistoria/top/bg_popup_title_r.png',
        'page/quest/puellaHistoria/top/btn_main.png',
        'page/quest/puellaHistoria/top/btn_turquoise_c.png',
        'page/quest/puellaHistoria/top/btn_turquoise_l.png',
        'page/quest/puellaHistoria/top/btn_turquoise_r.png',
        'page/quest/puellaHistoria/top/efe_circle_01.png',
        'page/quest/puellaHistoria/top/efe_circle_02.png',
        'page/quest/puellaHistoria/top/efe_circle_03.png',
        'page/quest/puellaHistoria/top/efe_circle_04.png',
        'page/quest/puellaHistoria/top/event_pop.png',
        'page/quest/puellaHistoria/top/popup_01.png',
        'page/quest/puellaHistoria/top/popup_window_L.png',
        'page/quest/puellaHistoria/top/popup_window_M.png',
        'page/quest/puellaHistoria/top/popup_window_R.png',
        'page/quest/puellaHistoria/top/popup_window_overview.png',
        'page/quest/puellaHistoria/top/synopsis_s_01.png',
        'page/quest/puellaHistoria/top/synopsis_s_02.png',
        'page/quest/puellaHistoria/top/synopsis_s_03.png',
        'page/quest/puellaHistoria/top/synopsis_s_04.png',
        'page/quest/puellaHistoria/top/synopsis_s_05.png',
        'page/quest/puellaHistoria/top/synopsis_s_06.png',
        'page/quest/puellaHistoria/top/tab_mapquest.png',
        'page/quest/puellaHistoria/top/tab_mapquest_off.png',
        'page/quest/puellaHistoria/top/tab_turquoise.png',
        'page/quest/puellaHistoria/top/tab_turquoise_gray.png',
        'page/quest/questBattle/bg_reward.png',
        'page/quest/questBattle/mission.png',
        'page/quest/questBattle/complete.png',
        'page/quest/questBattle/mission_star_s_on.png',
        'page/quest/questBattle/mission_star_s_off.png',
    ];

    // Chapter title graphics (chapter_11_a.png..chapter_23_a.png and chapter_24.png..chapter_33.png)
    const allChapters = [...catalog.part1, ...catalog.part2];
    for (const ch of allChapters) {
        const id = ch.chapterId;
        if (id < 24) {
            assets.push(`chapter/chapter_${id}_a.png`);
        } else {
            assets.push(`chapter/chapter_${id}.png`);
        }
    }

    // Item icons referenced by clearRewardCode / missionRewardCode (e.g., ITEM_PRESENTED_MONEY_5 -> item/main/presented_money.png)
    for (const code of rewardItemCodes) {
        const lc = String(code).toLowerCase();
        if (lc.startsWith('item_')) {
            const parts = lc.split('_');
            if (parts.length >= 3) {
                // e.g. item_presented_money_5 -> presented_money
                const itemName = parts.slice(1, -1).join('_');
                assets.push(`item/main/${itemName}.png`);
            }
        }
    }

    const uniqueAssets = Array.from(new Set(assets));
    let copied = 0;
    const missing = [];
    for (const rel of uniqueAssets) {
        const alts = [];
        // Allow fallback from _a variant to non-_a only for text-bearing EN sprites
        // (e.g., EN MagiRecoStatic chapter_11.png). Purely decorative widescreen _a
        // backgrounds (focus_banner_bg_a, bg_chapter_a, bg_chapter_challenge_a,
        // bg_section_detail_a) must use their full-width puella-historia _a versions.
        if (rel.startsWith('chapter/chapter_') && rel.endsWith('_a.png')) {
            alts.push(rel.replace(/_a\.png$/, '.png'));
        } else if (rel === 'page/quest/main/btn_challenge_a.png') {
            alts.push('page/quest/main/btn_challenge.png');
        } else if (rel === 'page/quest/main/btn_normal_a.png') {
            alts.push('page/quest/main/btn_normal.png');
        } else if (rel === 'page/quest/tab_event_quest_a.png') {
            alts.push('page/quest/tab_event_quest.png');
        } else if (rel === 'page/quest/tab_event_quest_s_a.png') {
            alts.push('page/quest/tab_event_quest_s.png');
        }

        const res = copyLayeredAsset(rel, alts);
        if (res.copied) copied++;
        else missing.push(rel);
    }

    console.log(`[assets] Copied ${copied}/${uniqueAssets.length} quest image_web sprites.`);
    if (missing.length > 0) {
        console.log(`[assets] Missing (${missing.length}):`, missing);
    }
}

const { catalog, rewardItemCodes } = buildMainQuestCatalog();
const { subRewardItemCodes } = buildSubQuestCatalog();
const { charaRewardItemCodes } = buildCharaQuestCatalog();
const { eventRewardItemCodes } = buildEventQuestCatalog();
const { phRewardItemCodes } = buildPuellaHistoriaCatalog();
const allRewardItemCodes = new Set([...rewardItemCodes, ...subRewardItemCodes, ...charaRewardItemCodes, ...eventRewardItemCodes, ...phRewardItemCodes]);
copyQuestSprites(catalog, allRewardItemCodes);
