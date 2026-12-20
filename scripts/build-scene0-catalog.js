#!/usr/bin/env node
/**
 * Build assets/scene0Catalog.json and copy Scene0 image_web UI sprites into
 * magica/resource/image_web/page/quest/scene0/ (layering EN over JP).
 *
 * Usage:
 *   node scripts/build-scene0-catalog.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const CONNECT_DIR = path.join(PARENT, 'connect');
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');
const TOTENTANZ_EN_IMG_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web');
const PH_IMG_DIR = path.join(REPO, 'assets', 'puella-historia', 'magica', 'resource', 'image_web');
const MARE_ADV9_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'scenario', 'json', 'adv', 'scenario_9');
const MARE_FILM_IMG_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'image_native', 'scene', 'scene0', 'film');

const OUTPUT_CATALOG = path.join(REPO, 'assets', 'scene0Catalog.json');
const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');

// Exact mapping from puella-historia/magica/js/quest/scene0/Utility.js convertFilmNo()
const FILM_MAP = {
    1:  { filmNo: 1,  version: 1, daySection: 0, sortNo: 3,  prefix: '9021', sectionId: 104201 },
    2:  { filmNo: 2,  version: 1, daySection: 0, sortNo: 4,  prefix: '9031', sectionId: 104202 },
    3:  { filmNo: 3,  version: 1, daySection: 0, sortNo: 5,  prefix: '9041', sectionId: 104203 },
    4:  { filmNo: 4,  version: 1, daySection: 0, sortNo: 6,  prefix: '9051', sectionId: 104204 },
    5:  { filmNo: 5,  version: 1, daySection: 0, sortNo: 7,  prefix: '9061', sectionId: 104205 },
    6:  { filmNo: 6,  version: 1, daySection: 0, sortNo: 8,  prefix: '9071', sectionId: 104206 },
    7:  { filmNo: 7,  version: 1, daySection: 0, sortNo: 9,  prefix: '9081', sectionId: 104207 },
    8:  { filmNo: 8,  version: 1, daySection: 0, sortNo: 10, prefix: '9091', sectionId: 104208 },
    9:  { filmNo: 9,  version: 1, daySection: 0, sortNo: 11, prefix: '9101', sectionId: 104209 },
    10: { filmNo: 10, version: 1, daySection: 0, sortNo: 12, prefix: '9111', sectionId: 104210 },
    11: { filmNo: 11, version: 1, daySection: 0, sortNo: 13, prefix: '9121', sectionId: 104211 },
    12: { filmNo: 12, version: 1, daySection: 0, sortNo: 14, prefix: '9131', sectionId: 104212, dayFilter: [1, 5, 6, 7] },
    13: { filmNo: 12, version: 1, daySection: 1, sortNo: 14, prefix: '9131', sectionId: 104213, dayFilter: [15] },
    14: { filmNo: 12, version: 1, daySection: 2, sortNo: 14, prefix: '9131', sectionId: 104214, dayFilter: [16] },
    15: { filmNo: 0,  version: 1, daySection: 0, sortNo: 1,  prefix: '9013', sectionId: 104215 },
    16: { filmNo: 1,  version: 0, daySection: 0, sortNo: 2,  prefix: '9024', sectionId: 104216 },
    17: { filmNo: 12, version: 1, daySection: 3, sortNo: 14, prefix: '9131', sectionId: 104217, dayFilter: [17], appendStories: ['913132-010', '913132-020'] },
    18: { filmNo: 13, version: 1, daySection: 0, sortNo: 15, prefix: '9141', sectionId: 104218, storyEnd: true },
};

function readJson(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function ensureDir(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true });
}

function isValidScenarioJson(filePath) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8').trim();
        return raw.startsWith('{');
    } catch {
        return false;
    }
}

function scanMainStoriesByPrefix() {
    const map = new Map(); // prefix -> Map<dayNum, string[]>
    if (!fs.existsSync(MARE_ADV9_DIR)) return map;
    const files = fs.readdirSync(MARE_ADV9_DIR).filter((f) => f.endsWith('.json')).sort();
    for (const f of files) {
        const id = f.replace(/\.json$/, '');
        // Skip side stories (have character suffixes like _homura, _madoka, etc.)
        if (/_(homura|madoka|mami|sayaka|kyoko|mabayu|kyubey|nagisa)/.test(id)) continue;
        const m = id.match(/^(\d{4})(\d{2})-/);
        if (!m) continue;
        if (!isValidScenarioJson(path.join(MARE_ADV9_DIR, f))) continue;
        const prefix = m[1];
        const day = Number(m[2]);
        if (!map.has(prefix)) map.set(prefix, new Map());
        const byDay = map.get(prefix);
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day).push(id);
    }
    return map;
}

function scanFilmThumbnails() {
    const set = new Set();
    if (!fs.existsSync(MARE_FILM_IMG_DIR)) return set;
    for (const f of fs.readdirSync(MARE_FILM_IMG_DIR)) {
        if (f.endsWith('.png')) set.add(f);
    }
    return set;
}

function buildCatalog() {
    const connectSections = readJson(path.join(CONNECT_DIR, 'userSectionList.json'), []);
    const connectBattles = readJson(path.join(CONNECT_DIR, 'userQuestBattleList.json'), []);
    const enSectionsRaw = readJson(path.join(EN_DATA_DIR, 'sectionList.json'), []);
    const enSectionsArr = Array.isArray(enSectionsRaw) ? enSectionsRaw : Object.values(enSectionsRaw || {});

    const enSectionById = new Map();
    for (const s of enSectionsArr) {
        const id = Number(s.sectionId || s.id);
        if (id) enSectionById.set(id, s);
    }

    const connectSectionById = new Map();
    for (const s of connectSections) {
        if (s && s.sectionId) connectSectionById.set(Number(s.sectionId), s.section || {});
    }

    const battlesBySectionId = new Map();
    for (const qbWrap of connectBattles) {
        const qb = qbWrap && qbWrap.questBattle;
        if (!qb || !qb.sectionId) continue;
        const sid = Number(qb.sectionId);
        if (!battlesBySectionId.has(sid)) battlesBySectionId.set(sid, []);
        battlesBySectionId.get(sid).push(qb);
    }
    for (const arr of battlesBySectionId.values()) {
        arr.sort((a, b) => a.questBattleId - b.questBattleId);
    }

    const scannedMain = scanMainStoriesByPrefix();
    const thumbFiles = scanFilmThumbnails();

    // 1. Main Films (webFilmNo 1..18 in true unlock order)
    const films = [];
    for (let webFilmNo = 1; webFilmNo <= 18; webFilmNo++) {
        const meta = FILM_MAP[webFilmNo];
        const enSec = enSectionById.get(meta.sectionId) || {};
        const connSec = connectSectionById.get(meta.sectionId) || {};
        const outline = String(enSec.outline || connSec.outline || '').trim();
        const title = String(enSec.title || connSec.title || `film${meta.filmNo}`);
        const isExtra = meta.filmNo === 0 || (meta.filmNo === 1 && meta.version === 0);

        let days = [];
        const connQbs = battlesBySectionId.get(meta.sectionId);
        if (connQbs && connQbs.length > 0) {
            days = connQbs.map((qb) => {
                const storyIds = String(qb.sceneZeroStoryIds || '')
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                const msg = (qb.parameterMap && qb.parameterMap.MESSAGE) ? String(qb.parameterMap.MESSAGE) : '';
                return {
                    day: Number(qb.sectionIndex),
                    storyIds,
                    checkMessage: msg,
                    needItemNum: Number(qb.needItemNum || 20),
                };
            });
        } else {
            const byDay = scannedMain.get(meta.prefix) || new Map();
            const dayNums = meta.dayFilter
                ? meta.dayFilter.slice()
                : [...byDay.keys()].sort((a, b) => a - b);
            for (const day of dayNums) {
                const storyIds = (byDay.get(day) || []).slice();
                if (meta.appendStories && day === dayNums[dayNums.length - 1]) {
                    for (const extraId of meta.appendStories) {
                        if (!storyIds.includes(extraId)) storyIds.push(extraId);
                    }
                }
                if (storyIds.length === 0) continue;
                days.push({
                    day,
                    storyIds,
                    checkMessage: '',
                    needItemNum: 20,
                });
            }
        }

        // Verify thumbnail filename for each day
        const filmPad = String(meta.filmNo).padStart(2, '0');
        for (const d of days) {
            const dayPad = String(d.day).padStart(2, '0');
            const thumb = `film${filmPad}_${meta.version}_${dayPad}.png`;
            if (thumbFiles.has(thumb)) {
                d.thumb = thumb;
            }
        }

        films.push({
            webFilmNo,
            filmNo: meta.filmNo,
            version: meta.version,
            daySection: meta.daySection,
            sortNo: meta.sortNo,
            isExtra,
            storyEnd: Boolean(meta.storyEnd),
            sectionId: meta.sectionId,
            title,
            outline,
            days,
        });
    }

    // 2. Side Stories (SCENE0_SIDESTORY_NUM 1..17)
    const sideStories = [];
    for (const s of connectSections) {
        const sec = s && s.section;
        const vpm = sec && sec.viewParameterMap;
        if (!vpm || !vpm.SCENE0_SIDESTORY_NUM) continue;
        const id = Number(vpm.SCENE0_SIDESTORY_NUM);
        const qbs = battlesBySectionId.get(Number(s.sectionId)) || [];
        const stories = qbs.map((qb, idx) => {
            const storyIds = String(qb.sceneZeroStoryIds || '')
                .split(',')
                .map((x) => x.trim())
                .filter(Boolean);
            const charaId = qb.parameterMap && qb.parameterMap.SIDESTORY_CHARANUM
                ? Number(qb.parameterMap.SIDESTORY_CHARANUM)
                : 1;
            return {
                id: idx + 1,
                questBattleId: qb.questBattleId,
                charaId,
                storyIds,
                needItemNum: Number(qb.needItemNum || 1),
            };
        });
        sideStories.push({
            id,
            sectionId: Number(s.sectionId),
            title: id === 13 ? 'Film.0' : `Film.${id}`,
            stories,
        });
    }
    sideStories.sort((a, b) => a.id - b.id);

    // 3. Challenge Battles (SCENE0_CHALLENGEBATTLE_NUM 1..3)
    const DIFFICULTY_LABELS = { 1: 'Difficult', 2: 'Perilous', 3: 'Despair' };
    const battles = [];
    for (const s of connectSections) {
        const sec = s && s.section;
        const vpm = sec && sec.viewParameterMap;
        if (!vpm || !vpm.SCENE0_CHALLENGEBATTLE_NUM) continue;
        const level = Number(vpm.SCENE0_CHALLENGEBATTLE_NUM);
        const enSec = enSectionById.get(Number(s.sectionId)) || {};
        const qbs = battlesBySectionId.get(Number(s.sectionId)) || [];
        const quests = qbs.map((qb, idx) => ({
            id: idx + 1,
            questBattleId: qb.questBattleId,
            bossName: (qb.parameterMap && qb.parameterMap.BOSS_NAME) ? String(qb.parameterMap.BOSS_NAME) : `Boss ${idx + 1}`,
            ap: Number(qb.ap || sec.ap || 10),
            difficulty: Number(qb.difficulty || sec.difficulty || 0),
            attribute: (qb.waveEnemyAttributeIdList && qb.waveEnemyAttributeIdList[0]) || '',
            missions: [
                qb.missionMaster1 && qb.missionMaster1.description || '',
                qb.missionMaster2 && qb.missionMaster2.description || '',
                qb.missionMaster3 && qb.missionMaster3.description || '',
            ].filter(Boolean),
            missionRewardCode: qb.missionRewardCode || '',
        }));
        battles.push({
            level,
            sectionId: Number(s.sectionId),
            title: String(enSec.title || DIFFICULTY_LABELS[level] || sec.title || `Level ${level}`),
            quests,
        });
    }
    battles.sort((a, b) => a.level - b.level);

    const catalog = {
        films,
        sideStories,
        battles,
    };

    ensureDir(path.dirname(OUTPUT_CATALOG));
    fs.writeFileSync(OUTPUT_CATALOG, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

    const totalMainDays = films.reduce((acc, f) => acc + f.days.length, 0);
    const totalMainStories = films.reduce((acc, f) => acc + f.days.reduce((a, d) => a + d.storyIds.length, 0), 0);
    const totalSide = sideStories.reduce((acc, g) => acc + g.stories.length, 0);
    const totalBat = battles.reduce((acc, g) => acc + g.quests.length, 0);
    console.log(`[scene0] Wrote ${OUTPUT_CATALOG}`);
    console.log(`[scene0] Films: ${films.length} sections, ${totalMainDays} days, ${totalMainStories} scenario files`);
    console.log(`[scene0] Side Stories: ${sideStories.length} films, ${totalSide} episodes`);
    console.log(`[scene0] Battles: ${battles.length} difficulties, ${totalBat} stages`);
}

function copyScene0Images() {
    const relSubdir = path.join('page', 'quest', 'scene0');
    const jpRoot = path.join(PH_IMG_DIR, relSubdir);
    const enRoot = path.join(TOTENTANZ_EN_IMG_DIR, relSubdir);
    const destRoot = path.join(OUTPUT_IMG_DIR, relSubdir);

    let jpCount = 0;
    let enCount = 0;

    function walkCopy(srcDir, targetDir) {
        if (!fs.existsSync(srcDir)) return 0;
        let count = 0;
        for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
            const s = path.join(srcDir, entry.name);
            const d = path.join(targetDir, entry.name);
            if (entry.isDirectory()) {
                count += walkCopy(s, d);
            } else {
                ensureDir(path.dirname(d));
                fs.copyFileSync(s, d);
                count++;
            }
        }
        return count;
    }

    jpCount = walkCopy(jpRoot, destRoot);
    enCount = walkCopy(enRoot, destRoot);
    console.log(`[scene0] Copied ${jpCount} JP sprites + ${enCount} EN overlay sprites -> ${destRoot}`);
}

buildCatalog();
copyScene0Images();
