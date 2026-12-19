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
    EN_IMG_CACHE_DIR,
    TOTENTANZ_EN_IMG_DIR,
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

function chestColorFromReward(clearReward) {
    const c = clearReward?.item?.treasureChestColor;
    if (c === 'GOLD') return 'gold_close';
    if (c === 'SILVER') return 'silver_close';
    return 'bronze_close';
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
                defaultCardId = Number(`${cid}1`);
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
                defaultCardId = Number(`${cid}1`);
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

        // Common treasure chests & filter toggle icons
        'common/treasure/bronze_close.png',
        'common/treasure/silver_close.png',
        'common/treasure/gold_close.png',
        'common/filter/icon_filter_on.png',
        'common/filter/icon_filter_off.png',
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
const allRewardItemCodes = new Set([...rewardItemCodes, ...subRewardItemCodes]);
copyQuestSprites(catalog, allRewardItemCodes);
