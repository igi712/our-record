#!/usr/bin/env node
// scripts/build-story-guide-catalog.js
// Builds assets/storyGuideCatalog.json from the local Excel guides,
// assets/storyCatalog.json, and ../puella-historia-server-split/master/section/CHARA.json.
//
// Usage: node scripts/build-story-guide-catalog.js

'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const ROOT = path.resolve(__dirname, '..');
const PARENT = path.resolve(ROOT, '..');

const STORY_CATALOG_PATH = path.join(ROOT, 'assets', 'storyCatalog.json');
const CHARA_LIST_PATH = path.join(ROOT, 'assets', 'charaList.json');
const OUT_PATH = path.join(ROOT, 'assets', 'storyGuideCatalog.json');

const STORY_MAP_XLSX = path.join(PARENT, 'Magia Record Story Map.xlsx');
const EVENT_GUIDE_XLSX = path.join(PARENT, 'MagiReco Event Guide.xlsx');
const STORY_VIDEOS_XLSX = path.join(PARENT, 'MagiReco Story Videos.xlsx');
const CHARA_SECTION_JSON = path.join(PARENT, 'puella-historia-server-split', 'master', 'section', 'CHARA.json');

// ---------------------------------------------------------------------------
// Minimal pure-Node .xlsx reader (ZIP central directory + XML parser)
// ---------------------------------------------------------------------------
function readZipEntries(filePath) {
    const buf = fs.readFileSync(filePath);
    let eocdOffset = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
        if (buf.readUInt32LE(i) === 0x06054b50) {
            eocdOffset = i;
            break;
        }
    }
    if (eocdOffset < 0) throw new Error(`Not a valid ZIP/XLSX: ${filePath}`);
    const cdSize = buf.readUInt32LE(eocdOffset + 12);
    const cdOffset = buf.readUInt32LE(eocdOffset + 16);
    const entries = new Map();
    let p = cdOffset;
    while (p < cdOffset + cdSize) {
        if (buf.readUInt32LE(p) !== 0x02014b50) break;
        const method = buf.readUInt16LE(p + 10);
        const compSize = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28);
        const extraLen = buf.readUInt16LE(p + 30);
        const commentLen = buf.readUInt16LE(p + 32);
        const localOffset = buf.readUInt32LE(p + 42);
        const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
        p += 46 + nameLen + extraLen + commentLen;

        const lNameLen = buf.readUInt16LE(localOffset + 26);
        const lExtraLen = buf.readUInt16LE(localOffset + 28);
        const dataStart = localOffset + 30 + lNameLen + lExtraLen;
        const slice = buf.subarray(dataStart, dataStart + compSize);
        const data = method === 0 ? slice : zlib.inflateRawSync(slice);
        entries.set(name, data);
    }
    return entries;
}

function decodeXmlEntities(str) {
    return str
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
        .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)));
}

function colLettersToIndex(letters) {
    let idx = 0;
    for (let i = 0; i < letters.length; i++) {
        idx = idx * 26 + (letters.charCodeAt(i) - 64);
    }
    return idx - 1;
}

function excelSerialToIso(serial) {
    const n = Number(serial);
    if (!Number.isFinite(n) || n < 30000 || n > 60000) return null;
    const ms = Math.round((n - 25569) * 86400 * 1000);
    const d = new Date(ms);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function readXlsxSheet(filePath, sheetIndex = 1) {
    const entries = readZipEntries(filePath);
    const sharedStrings = [];
    if (entries.has('xl/sharedStrings.xml')) {
        const xml = entries.get('xl/sharedStrings.xml').toString('utf8');
        const siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
        let m;
        while ((m = siRe.exec(xml))) {
            const parts = [];
            const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
            let tm;
            while ((tm = tRe.exec(m[1]))) {
                parts.push(decodeXmlEntities(tm[1]));
            }
            sharedStrings.push(parts.join(''));
        }
    }

    const sheetKey = `xl/worksheets/sheet${sheetIndex}.xml`;
    if (!entries.has(sheetKey)) throw new Error(`Missing ${sheetKey} in ${filePath}`);
    const sheetXml = entries.get(sheetKey).toString('utf8');

    const rows = [];
    const rowRe = /<row\b[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
    let rm;
    while ((rm = rowRe.exec(sheetXml))) {
        const rowNum = Number(rm[1]);
        const rowCells = {};
        const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
        let cm;
        while ((cm = cellRe.exec(rm[2]))) {
            const attrs = cm[1];
            const inner = cm[2] || '';
            if (!inner) continue;
            const refM = /r="([A-Z]+)\d+"/.exec(attrs);
            if (!refM) continue;
            const colIdx = colLettersToIndex(refM[1]);
            const typeM = /t="([^"]+)"/.exec(attrs);
            const cellType = typeM ? typeM[1] : '';
            let val = '';
            if (cellType === 'inlineStr') {
                const tRe = /<t\b[^>]*>([\s\S]*?)<\/t>/g;
                const parts = [];
                let tm;
                while ((tm = tRe.exec(inner))) parts.push(decodeXmlEntities(tm[1]));
                val = parts.join('');
            } else {
                const vM = /<v>([\s\S]*?)<\/v>/.exec(inner);
                if (vM) {
                    val = cellType === 's'
                        ? (sharedStrings[Number(vM[1])] || '')
                        : decodeXmlEntities(vM[1]);
                }
            }
            rowCells[colIdx] = val;
        }
        rows.push({ rowNum, cells: rowCells });
    }
    return rows;
}

// ---------------------------------------------------------------------------
// Date & string helpers
// ---------------------------------------------------------------------------
function parseGuideDate(raw) {
    if (raw === undefined || raw === null) return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (/^\d{5}(\.\d+)?$/.test(s)) return excelSerialToIso(s);
    const firstLine = s.split(/\r?\n/)[0].trim();
    // DD/MM/YYYY
    const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(firstLine);
    if (dmy) {
        const d = Number(dmy[1]);
        const m = Number(dmy[2]);
        const y = Number(dmy[3]);
        // Guard against MM/DD/YYYY if second number > 12
        const mm = m > 12 ? d : m;
        const dd = m > 12 ? m : d;
        return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
    }
    const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(firstLine);
    if (iso) return iso[0];
    return null;
}

function normTitle(s) {
    return String(s || '')
        .toLowerCase()
        .replace(/[\u2018\u2019\u201c\u201d'`"~～☆♪★!！?？:：,，.。()\[\]（）［］「」『』\-–—△●]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

// ---------------------------------------------------------------------------
// Main Story & Puella Historia JP release timeline (verified from wiki)
// ---------------------------------------------------------------------------
const MAIN_CHAPTERS = [
    // Arc 1 (chapterId 11..20)
    { key: '11', label: 'Arc 1 Chapter 1', releaseDate: '2017-08-22', before: 'arc1-pre-ch1', after: 'arc1-ch1-ch2' },
    { key: '12', label: 'Arc 1 Chapter 2', releaseDate: '2017-08-22', before: 'arc1-ch1-ch2', after: 'arc1-ch2-ch3' },
    { key: '13', label: 'Arc 1 Chapter 3', releaseDate: '2017-08-22', before: 'arc1-ch2-ch3', after: 'arc1-ch3-ch4' },
    { key: '14', label: 'Arc 1 Chapter 4', releaseDate: '2017-09-04', before: 'arc1-ch3-ch4', after: 'arc1-ch4-ch5' },
    { key: '15', label: 'Arc 1 Chapter 5', releaseDate: '2017-10-23', before: 'arc1-ch4-ch5', after: 'arc1-ch5-ch6' },
    { key: '16', label: 'Arc 1 Chapter 6', releaseDate: '2017-12-25', before: 'arc1-ch5-ch6', after: 'arc1-ch6-ch7' },
    { key: '17', label: 'Arc 1 Chapter 7', releaseDate: '2018-04-23', before: 'arc1-ch6-ch7', after: 'arc1-ch7-ch8' },
    { key: '18', label: 'Arc 1 Chapter 8', releaseDate: '2018-06-18', before: 'arc1-ch7-ch8', after: 'arc1-ch8-ch9' },
    { key: '19', label: 'Arc 1 Chapter 9', releaseDate: '2018-09-03', before: 'arc1-ch8-ch9', after: 'arc1-ch9-ch10' },
    { key: '20', label: 'Arc 1 Chapter 10', releaseDate: '2019-03-05', before: 'arc1-ch9-ch10', after: 'arc1-intermission', isFinale: true },
    // Arc 2 (chapterId 21..33)
    { key: '21', label: 'Arc 2 Prologue', releaseDate: '2019-10-28', before: 'arc2-pre-prologue', after: 'arc2-ch1-ch2' },
    { key: '22', label: 'Arc 2 Chapter 1', releaseDate: '2019-10-28', before: 'arc2-pre-prologue', after: 'arc2-ch1-ch2' },
    { key: '23', label: 'Arc 2 Chapter 2', releaseDate: '2020-03-27', before: 'arc2-ch1-ch2', after: 'arc2-ch2-ch3' },
    { key: '24', label: 'Arc 2 Chapter 3', releaseDate: '2020-08-21', before: 'arc2-ch2-ch3', after: 'arc2-ch3-ch4' },
    { key: '25', label: 'Arc 2 Chapter 4', releaseDate: '2021-01-18', before: 'arc2-ch3-ch4', after: 'arc2-ch4-ch5' },
    { key: '26', label: 'Arc 2 Chapter 5', releaseDate: '2021-04-14', before: 'arc2-ch4-ch5', after: 'arc2-ch5-ch6' },
    { key: '27', label: 'Arc 2 Chapter 6', releaseDate: '2021-06-21', before: 'arc2-ch5-ch6', after: 'arc2-ch6-ch7' },
    { key: '28', label: 'Arc 2 Chapter 7', releaseDate: '2021-08-10', before: 'arc2-ch6-ch7', after: 'arc2-ch7-ch8' },
    { key: '29', label: 'Arc 2 Chapter 8', releaseDate: '2021-11-12', before: 'arc2-ch7-ch8', after: 'arc2-ch8-ch9' },
    { key: '30', label: 'Arc 2 Chapter 9', releaseDate: '2022-03-07', before: 'arc2-ch8-ch9', after: 'arc2-ch9-ch10' },
    { key: '31', label: 'Arc 2 Chapter 10', releaseDate: '2022-05-23', before: 'arc2-ch9-ch10', after: 'arc2-ch10-ch11' },
    { key: '32', label: 'Arc 2 Chapter 11', releaseDate: '2022-07-11', before: 'arc2-ch10-ch11', after: 'arc2-ch11-ch12' },
    { key: '33', label: 'Arc 2 Chapter 12', releaseDate: '2022-09-05', before: 'arc2-ch11-ch12', after: 'arc2-intermission', isFinale: true },
    // Puella Historia (keyed by ph:<sectionId>)
    { key: 'ph:103401', label: 'Puella Historia', releaseDate: '2023-01-27', before: 'arc2-intermission', after: 'ph-post-pillar', isFinale: true },
    { key: 'ph:103501', label: 'Battle Maidens of Kamihama', releaseDate: '2023-01-27', before: 'arc2-intermission', after: 'ph-era1-era2' },
    { key: 'ph:103601', label: 'Mirage of Alexandria', releaseDate: '2023-03-10', before: 'ph-era1-era2', after: 'ph-era2-era3' },
    { key: 'ph:103701', label: 'Valkyrie of Vik', releaseDate: '2023-04-24', before: 'ph-era2-era3', after: 'ph-era3-era4' },
    { key: 'ph:103801', label: 'Rakshasi of Tibet', releaseDate: '2023-05-19', before: 'ph-era3-era4', after: 'ph-era4-era5' },
    { key: 'ph:103901', label: 'Heiress of Yamatai', releaseDate: '2023-06-26', before: 'ph-era4-era5', after: 'ph-era5-era6' },
    { key: 'ph:104001', label: 'Sweetheart of Pax Romana', releaseDate: '2023-07-24', before: 'ph-era5-era6', after: 'ph-era6-pillar' },
    { key: 'ph:pillar', label: 'Pillar of Tomorrow', releaseDate: '2023-08-17', before: 'ph-era6-pillar', after: 'ph-post-pillar', isFinale: true }
];

// Explicit slot assignment for Arc 1 events (using release date + Event Guide timeline notes)
// Arc 1 chapter cutoffs (release dates):
//   Ch. 4: 2017-09-04  |  Ch. 5: 2017-10-23  |  Ch. 6: 2017-12-25
//   Ch. 7: 2018-04-23  |  Ch. 8: 2018-06-18  |  Ch. 9: 2018-09-03  |  Ch. 10: 2019-03-05
function slotForArc1Date(isoDate) {
    if (!isoDate) return 'arc1-intermission';
    if (isoDate < '2017-09-04') return 'arc1-pre-ch1';
    if (isoDate < '2017-10-23') return 'arc1-ch4-ch5';
    if (isoDate < '2017-12-25') return 'arc1-ch5-ch6';
    if (isoDate < '2018-04-23') return 'arc1-ch6-ch7';
    if (isoDate < '2018-06-18') return 'arc1-ch7-ch8';
    if (isoDate < '2018-09-03') return 'arc1-ch8-ch9';
    if (isoDate < '2019-03-05') return 'arc1-ch9-ch10';
    return 'arc1-intermission';
}

// Manual storyCatalog target overrides where Event Guide / Story Map titles differ from NA/JP catalog names
const MANUAL_TARGETS = new Map([
    // Arc 1 events
    ['a diary to write with you', { tab: 'event', key: '1003' }],
    ['mitama s special training kyouko and felicia episode', { tab: 'event', key: '1004' }],
    ['and so the azaleas bloom', { tab: 'event', key: '1005' }],
    ['magical halloween theater a magical girl troupe for a day', { tab: 'event', key: '1006' }],
    ['happier heights', { tab: 'event', key: '1007' }],
    ['another daze', { tab: 'event', key: '1008' }],
    ['mitama s special training amane sisters and tsuruno episode', { tab: 'event', key: '1009' }],
    ['christmas at mikazuki villa', { tab: 'event', key: '1010' }],
    ['happy new year at the mizuna shrine', { tab: 'event', key: '1011' }],
    ['mitama s special training iroha and yachiyo', { tab: 'event', key: '1012' }],
    ['à la carte valentine delivering everyone s feelings', { tab: 'event', key: '1014' }],
    ['the chiming bell that transcends time', { tab: 'event', key: '1015' }],
    ['mitama s special training alina and hinano episode', { tab: 'event', key: '1016' }],
    ['bye bye see you tomorrow', { tab: 'event', key: '1017' }],
    ['the howa howa girl tries her best', { tab: 'event', key: '1019' }],
    ['fm kamihama holy radio station', { tab: 'event', key: '1021' }],
    ['mitama s special training mitama episode', { tab: 'event', key: '1022' }],
    ['cross connection', { tab: 'event', key: '1023' }],
    ['a voice from beyond that strokes the ears', { tab: 'event', key: '1025' }],
    ['mitama s special training rumor tsuruno episode', { tab: 'event', key: '1026' }],
    ['spurred to separation', { tab: 'event', key: '1027' }],
    ['newbie maid carefree kanagi', { tab: 'event', key: '1028' }],
    ['mitama s special training akemi homura episode', { tab: 'event', key: '1029' }],
    ['the ribbon at the beach', { tab: 'event', key: '1030' }],
    ['mitama s special training felicia episode', { tab: 'event', key: '1031' }],
    ['mikazuki s summer vacation', { tab: 'event', key: '1032' }],
    ['and from here on the rumor of the rumor of the rumor', { tab: 'event', key: '1033' }],
    ['mitama s special training kaede episode', { tab: 'event', key: '1034' }],
    ['chiaki riko s it s okay to be clumsy', { tab: 'event', key: '1038' }],
    ['momoe nagisa s wish was granted', { tab: 'event', key: '1040' }],
    ['kamihama cheese panic', { tab: 'event', key: '1041' }],
    ['whereabouts of the feather', { tab: 'event', key: '1042' }],
    ['alina is coming to town white christmas rhapsody', { tab: 'event', key: '1045' }],
    ['mitama and the delicious new year s party', { tab: 'event', key: '1046' }],
    ['mitama s special training asuka episode', { tab: 'event', key: '1047' }],
    ['mitama s special training nanaka episode', { tab: 'event', key: '1048' }],
    ['beginning and eternal the lost record', { tab: 'event', key: '1049' }],
    ['à la carte valentine 2nd what if that girl took the lead role on this day', { tab: 'event', key: '1050' }],
    ['dreaming cherry blossoms', { tab: 'event', key: '1054' }],
    ['kamihama rarity star', { tab: 'event', key: '1056' }],
    ['leaving the nest looking skyward', { tab: 'event', key: '1057' }],
    ['scattered flowers melancholy chapter', { tab: 'event', key: '1060' }],
    ['sayuki steps up desuu', { tab: 'event', key: '1062' }],
    ['magia clash magical girl lyrical nanoha detonation', { tab: 'event', key: '1063' }],
    ['the ephemeral summer night', { tab: 'event', key: '1064' }],
    ['rebels from the land of everlasting night', { tab: 'event', key: '1065' }],
    ['the summer treasure that disappeared into the fire', { tab: 'event', key: '1067' }],

    // Arc 2 / Story Map events & specials
    ['green japser diviners', { tab: 'event', key: '1068' }],
    ['green jasper diviners', { tab: 'event', key: '1068' }],
    ['crimson resolve', { tab: 'event', key: '1074' }],
    ['ring around kamihama', { tab: 'special', key: '1072' }],
    ['a new beginning', { tab: 'event', key: '1069' }],
    ['from new breath', { tab: 'event', key: '1069' }],
    ['otsukimi is after an elegant tea party', { tab: 'event', key: '1071' }],
    ['training meiyui', { tab: 'event', key: '1073' }],
    ['rumors in disguise', { tab: 'event', key: '1075' }],
    ['the rondo of oblivion sleeps for eterntiy', { tab: 'event', key: '1078' }],
    ['the page i write on the holy night', { tab: 'event', key: '1080' }],
    ['warming valentine', { tab: 'special', key: '1112' }],
    ['happy new years first festival', { tab: 'event', key: '1082' }],
    ['training emiri', { tab: 'event', key: '1084' }],
    ['i ll keep waving at you', { tab: 'event', key: '1085' }],
    ['ranka s mgs', { tab: 'chara', key: '3044' }],
    ['the mirror world chocolatier', { tab: 'event', key: '1087' }],
    ['kamifest', { tab: 'event', key: '1093' }],
    ['tracks of cherry blossom', { tab: 'event', key: '1092' }],
    ['i the reincarnated overlord magnificently thwart their conspiracy', { tab: 'event', key: '1097' }],
    ['trick trouble school festival', { tab: 'event', key: '1099' }],
    ['the flower that blooms in a hollow heart', { tab: 'event', key: '1100' }],
    ['end of a legend the limits of light', { tab: 'event', key: '1102' }],
    ['training sudachi', { tab: 'event', key: '1103' }],
    ['mixed summer', { tab: 'event', key: '1105' }],
    ['unknown story', { tab: 'event', key: '1106' }],
    ['welcome to uwasa aquarium', { tab: 'event', key: '1107' }],
    ['let s go to the all gods festival', { tab: 'event', key: '1108' }],
    ['training shizuka', { tab: 'event', key: '1110' }],
    ['girls in the hood', { tab: 'event', key: '1111' }],
    ['a piece of hope that reaches beyond', { tab: 'event', key: '1114' }],
    ['training mikage', { tab: 'event', key: '1116' }],
    ['sentimental gaze', { tab: 'special', key: '1168' }],
    ['angels on the road', { tab: 'event', key: '1119' }],
    ['deliver smiles reindeer santa', { tab: 'special', key: '1175' }],
    ['christmas string', { tab: 'event', key: '1120' }],
    ['the dream that transcends day', { tab: 'event', key: '1121' }],
    ['halloween castle of prayer and mourning', { tab: 'event', key: '1115' }],
    ['memorable flower', { tab: 'event', key: '1123' }],
    ['bittersweet ai memory', { tab: 'event', key: '1125' }],
    ['where is ashley taylor s japanese horror', { tab: 'event', key: '1126' }],
    ['dependence blue', { tab: 'event', key: '1129' }],
    ['kamihama armageddon', { tab: 'event', key: '1130' }],
    ['the beginning of our overlapping dreams', { tab: 'event', key: '1132' }],
    ['the masked student council strikes back', { tab: 'event', key: '1134' }],
    ['my true self reflected in the mirror', { tab: 'event', key: '1135' }],
    ['the peaceful daily life of nayuta s family', { tab: 'event', key: '1136' }],
    ['extermination battle witch s paradise', { tab: 'event', key: '2009' }],
    ['the legendary story of the paper mulberry leaf', { tab: 'event', key: '1137' }],
    ['the call of the open sea', { tab: 'event', key: '1139' }],
    ['nacht marchen', { tab: 'event', key: '1140' }],
    ['please yuna', { tab: 'event', key: '1141' }],
    ['the great banquet that trascends time', { tab: 'event', key: '1142' }],
    ['moon viewing pajama party', { tab: 'special', key: '1251' }],
    ['only dreamers', { tab: 'event', key: '1144' }],
    ['the cuddly despairs', { tab: 'event', key: '1147' }],
    ['dream halloween festa', { tab: 'event', key: '1148' }],
    ['san kagura wants to be honest', { tab: 'special', key: '1264' }],
    ['battle museum yozuru', { tab: 'accomplish', key: '420131' }],
    ['miyuri yukari s current training', { tab: 'event', key: '1150' }],
    ['snow thawing befana', { tab: 'event', key: '1153' }],
    ['tokime clan tale', { tab: 'event', key: '1154' }],
    ['ashen revolution', { tab: 'event', key: '1156' }],
    ['homecoming', { tab: 'event', key: '1157' }],
    ['the inheritors of our souls', { tab: 'event', key: '1159' }],
    ['little bird s star', { tab: 'event', key: '1160' }],
    ['kamihama beach spa adventure', { tab: 'event', key: '1161' }],
    ['my only salvation', { tab: 'event', key: '1165' }],
    ['battle museum sudachi', { tab: 'accomplish', key: '420171' }],
    ['romance is a triangle love is smooth', { tab: 'event', key: '1167' }],
    ['urara a secret and a farewell party', { tab: 'event', key: '1164' }],
    ['rainbow colored summer', { tab: 'event', key: '1170' }],
    ['vibrant miracle', { tab: 'special', key: '1319' }],
    ['stardust mirage', { tab: 'event', key: '1171' }],
    ['closing and opening symposium', { tab: 'event', key: '1172' }],
    ['farewell storage', { tab: 'event', key: '1173' }],
    ['dark halloween is the color of love', { tab: 'event', key: '1176' }],
    ['battle museum kanagi', { tab: 'accomplish', key: '420221' }],
    ['mish mash aru chan alert', { tab: 'event', key: '1178' }],
    ['winter collection part 1', { tab: 'event', key: '1179' }],
    ['winter collection part 2', { tab: 'event', key: '1180' }],
    ['don t show tears to santa claus', { tab: 'special', key: '1341' }],
    ['feeling the winds of a new year', { tab: 'special', key: '1347' }],
    ['new years first dream of the year scramble', { tab: 'event', key: '1181' }],
    ['valentines day message', { tab: 'event', key: '1184' }],
    ['kamihama multiverse detective', { tab: 'event', key: '1189' }],
    ['battle museum ren', { tab: 'accomplish', key: '420271' }],
    ['a bouquet for tomorrow s happiness', { tab: 'event', key: '1193' }],
    ['summer pop festival', { tab: 'event', key: '1195' }],
    ['kagome s hundred monsters', { tab: 'event', key: '1197' }],
    ['paradise shift', { tab: 'event', key: '1199' }],
    ['mitsuru inami wants to be normal', { tab: 'event', key: '1200' }],
    ['agent magica', { tab: 'event', key: '1201' }],
    ['scene 0', { route: '#/Scene0Top' }],
    ['brethren come back to life on halloween', { tab: 'event', key: '1203' }],
    ['memory drops', { tab: 'event', key: '1205' }],
    ['happy new year dragon rush', { tab: 'event', key: '1206' }],
    ['from there to you', { tab: 'event', key: '1208' }],
    ['alina s atelier factor of despair part 1', { tab: 'event', key: '1210' }],
    ['kamihama big sports day', { tab: 'event', key: '1212' }],
    ['alina s atelier factor of despair part 2', { tab: 'event', key: '1214' }],
    ['last bird s hope', { tab: 'event', key: '1215' }],
    ['battle museum nanaka', { tab: 'accomplish', key: '420371' }],
    ['connecting threads current status with big sister', { tab: 'special', key: '1444' }],
    ['connecting threads for a fun evening', { tab: 'special', key: '1452' }],
    ['alina s atelier factor of despair part 3', { tab: 'event', key: '1219' }],
    ['connecting threads storytelling through drawings', { tab: 'special', key: '1460' }],
    ['last story the heart goes on forever', { tab: 'special', key: '1463' }]
]);

// Arc 1 event tier classification & plain-language notes
const ARC1_EVENT_TIERS = new Map([
    ['dreaming cherry blossoms', { tier: 'required', note: 'Follows Touka and Nemu after Arc 1 and leads into Arc 2.' }],
    ['whereabouts of the feather', { tier: 'recommended', note: 'Continues Shizuku Hozumi Magical Girl Story and ties into Arc 1 Chapter 8.' }],
    ['spurred to separation', { tier: 'recommended', note: 'Covers the history behind the East and West Kamihama divide.' }],
    ['and so the azaleas bloom', { tier: 'recommended', note: 'Origin story for Konoha, Hazuki, and Ayame before Arc 1.' }],
    ['scattered flowers melancholy chapter', { tier: 'recommended', note: 'Brings together the Azalea trio, the Apartment trio, and Nanaka.' }],
    ['bye bye see you tomorrow', { tier: 'optional', note: 'Origin story for Mito, Reira, and Seika.' }],
    ['a voice from beyond that strokes the ears', { tier: 'optional', note: 'Kanae and Mel look back on Yachiyo through Arc 1 Chapters 1-6.' }],
    ['mitama s special training iroha and yachiyo', { tier: 'optional', note: 'Yachiyo reflects on Kanae and Mel between Chapters 6 and 7.' }],
    ['and from here on the rumor of the rumor of the rumor', { tier: 'optional', note: '1st Anniversary event revisiting Uwasa from Arc 1 Chapters 2-7.' }],
    ['leaving the nest looking skyward', { tier: 'optional', note: 'Post-Arc 1 intermission story centered on Ui.' }],
    ['mitama s special training rumor tsuruno episode', { tier: 'optional', note: 'Side story set around Chapter 7.' }],
    ['mitama s special training akemi homura episode', { tier: 'optional', note: 'Homura investigates strange happenings in Kamihama.' }],
    ['mitama s special training felicia episode', { tier: 'optional', note: 'Side story centered on Felicia and Mikazuki Villa.' }],
    ['mitama s special training kaede episode', { tier: 'optional', note: 'Side story centered on Kaede.' }],
    ['mitama s special training asuka episode', { tier: 'optional', note: 'Side story centered on Asuka.' }],
    ['mitama s special training nanaka episode', { tier: 'optional', note: 'Side story centered on Nanaka.' }],
    ['momoe nagisa s wish was granted', { tier: 'optional', note: 'Nagisa backstory that connects to later Nagisa and Yu events.' }],
    ['a diary to write with you', { tier: 'skippable', note: 'Ren and Rika slice-of-life story.' }],
    ['magical halloween theater a magical girl troupe for a day', { tier: 'skippable', note: 'Karin Halloween event (set after Karin Misono Magical Girl Story).' }],
    ['happier heights', { tier: 'skippable', note: 'Kokoro and Masara slice-of-life story.' }],
    ['mitama s special training amane sisters and tsuruno episode', { tier: 'skippable', note: 'Tsuruno and the Amane sisters training story.' }],
    ['christmas at mikazuki villa', { tier: 'skippable', note: 'Mikazuki Villa Christmas story.' }],
    ['happy new year at the mizuna shrine', { tier: 'skippable', note: 'Mikazuki Villa New Year story.' }],
    ['à la carte valentine delivering everyone s feelings', { tier: 'skippable', note: 'Short Valentine side stories.' }],
    ['à la carte valentine 2nd what if that girl took the lead role on this day', { tier: 'skippable', note: 'Short Valentine side stories (Rika route follows her Magical Girl Story).' }],
    ['newbie maid carefree kanagi', { tier: 'skippable', note: 'Kanagi comedy story.' }],
    ['the ribbon at the beach', { tier: 'skippable', note: 'Mitakihara summer story.' }],
    ['mikazuki s summer vacation', { tier: 'skippable', note: 'Mikazuki Villa summer comedy.' }],
    ['chiaki riko s it s okay to be clumsy', { tier: 'skippable', note: 'Riko side story (set after Riko Chiaki Magical Girl Story).' }],
    ['alina is coming to town white christmas rhapsody', { tier: 'skippable', note: 'Alina and the Amane sisters Christmas story.' }],
    ['mitama and the delicious new year s party', { tier: 'skippable', note: 'Mitama and Kanagi New Year comedy.' }],
    ['sayuki steps up desuu', { tier: 'skippable', note: 'Sayuki slice-of-life story (set after Sayuki Fumino Magical Girl Story).' }],
    ['the ephemeral summer night', { tier: 'skippable', note: 'Amane sisters and Magius summer story.' }],
    ['the summer treasure that disappeared into the fire', { tier: 'skippable', note: 'Desert island summer comedy.' }],
    ['another daze', { tier: 'unnecessary', note: 'Kazumi Magica crossover event.' }],
    ['the chiming bell that transcends time', { tier: 'unnecessary', note: 'First Tart Magica crossover event.' }],
    ['cross connection', { tier: 'unnecessary', note: 'First Suzune Magica crossover event.' }],
    ['rebels from the land of everlasting night', { tier: 'unnecessary', note: 'Second Tart Magica crossover event.' }],
    ['magia clash magical girl lyrical nanoha detonation', { tier: 'unnecessary', note: 'Magical Girl Lyrical Nanoha Detonation crossover event.' }],
    ['fm kamihama holy radio station', { tier: 'unnecessary', note: 'MagiRepo April Fools comedy.' }],
    ['kamihama rarity star', { tier: 'unnecessary', note: 'MagiRepo April Fools comedy.' }],
    ['kamihama cheese panic', { tier: 'unnecessary', note: 'Nagisa comedy event.' }],
    ['beginning and eternal the lost record', { tier: 'unnecessary', note: 'Recap of the original anime told through Ultimate Madoka.' }],
    ['the howa howa girl tries her best', { tier: 'unnecessary', note: 'Mayu, Asuka, and Ria comedy mystery.' }],
    ['mitama s special training kyouko and felicia episode', { tier: 'unnecessary', note: 'Kyoko, Felicia, and Mitama cooking comedy.' }],
    ['mitama s special training alina and hinano episode', { tier: 'unnecessary', note: 'Hinano experiment comedy.' }],
    ['mitama s special training mitama episode', { tier: 'unnecessary', note: 'Mitama quiz show comedy.' }]
]);

// Fix typos & inconsistent punctuation from Story Map spreadsheet titles
const TITLE_FIXES = new Map([
    ['green japser diviners', 'Green Jasper Diviners'],
    ['the rondo of oblivion sleeps for eterntiy', 'The Rondo of Oblivion Sleeps for Eternity'],
    ['happy new years first festival', "Happy New Year's First Festival"],
    ['the great banquet that trascends time', 'The Great Banquet that Transcends Time'],
    ['nacht marchen', 'Nacht Märchen'],
    ['new years first dream of the year scramble', "New Year's First Dream of the Year Scramble"],
    ['valentines day message', "Valentine's Day Message"],
    ['scene 0', 'scene0'],
    ['last story the heart goes on forever', 'Last Story: The Heart Goes On Forever']
]);

// Plain-language rewrites for Story Map notes (matching README.md tone, without redundant tier labels)
const STORY_MAP_NOTES = new Map([
    ['green japser diviners', 'Introduces the Tokime Clan faction.'],
    ['crimson resolve', 'Introduces the Promised Blood faction.'],
    ['ring around kamihama', '2nd Anniversary login story; first half of From New Breath.'],
    ['a new beginning', '2nd Anniversary event covering the founding of the Kamihama Magia Union.'],
    ['otsukimi is after an elegant tea party', 'Introduces Kamihama side characters.'],
    ['training meiyui', 'Meiyui Doppel training event.'],
    ['i ll keep waving at you', 'Sets up faction tensions leading into Arc 2 Chapter 7.'],
    ['ranka s mgs', 'Sets up faction tensions leading into Arc 2 Chapter 7.'],
    ['the rondo of oblivion sleeps for eterntiy', 'Introduces Kamihama side characters.'],
    ['the page i write on the holy night', 'Rika and Ren Christmas story.'],
    ['warming valentine', 'Short Kamihama Valentine login story.'],
    ['rumors in disguise', 'Second Suzune Magica crossover event.'],
    ['happy new years first festival', 'Sayaka New Year story.'],
    ['training emiri', 'Emiri Doppel training event.'],
    ['the mirror world chocolatier', 'Mami and Nagisa Valentine story.'],
    ['tracks of cherry blossom', 'Focuses on Sakurako and her bonds.'],
    ['training sudachi', 'Sudachi character story.'],
    ['welcome to uwasa aquarium', 'Further character development for Sakurako.'],
    ['i the reincarnated overlord magnificently thwart their conspiracy', 'Introduces Kamihama side characters.'],
    ['trick trouble school festival', 'Introduces Kamihama side characters.'],
    ['the flower that blooms in a hollow heart', 'Side investigation running alongside Arc 2.'],
    ['kamifest', 'Non-canon April Fools comedy.'],
    ['end of a legend the limits of light', 'Third Tart Magica crossover event.'],
    ['mixed summer', 'Summer side event.'],
    ['unknown story', 'Mami summer story.'],
    ['girls in the hood', 'Introduces Mitsune and Jun ahead of Dependence Blue.'],
    ['training mikage', 'Mikage character story.'],
    ['sentimental gaze', 'Shizuku character story.'],
    ['let s go to the all gods festival', 'Follow-up on Arc 1 side characters.'],
    ['training shizuka', 'Shizuka adjusting to life in Kamihama.'],
    ['a piece of hope that reaches beyond', 'Origin story for Yachiyo and Mifuyu.'],
    ['christmas string', 'Touka and Nemu Christmas time-travel story.'],
    ['the dream that transcends day', 'Iroha and Ui side story.'],
    ['angels on the road', 'Side story featuring data-world characters.'],
    ['deliver smiles reindeer santa', 'Christmas login follow-up to Angels on the Road.'],
    ['dependence blue', 'Introduces the Neo-Magius faction.'],
    ['bittersweet ai memory', 'Character development for Sana.'],
    ['halloween castle of prayer and mourning', 'Character development for Kanagi.'],
    ['where is ashley taylor s japanese horror', 'Ashley Taylor comedy story.'],
    ['memorable flower', 'Third Suzune Magica crossover event.'],
    ['kamihama armageddon', 'Non-canon April Fools comedy.'],
    ['extermination battle witch s paradise', 'Mitakihara team event involving Mirrors time travel.'],
    ['the beginning of our overlapping dreams', 'Third Azalea trio event with setup for later chapters.'],
    ['the peaceful daily life of nayuta s family', 'Character development for Nayuta and Rabi.'],
    ['my true self reflected in the mirror', 'Mirrors time-travel side story.'],
    ['the masked student council strikes back', 'Fourth Tart Magica crossover event.'],
    ['the legendary story of the paper mulberry leaf', 'Introduces Tsuyu and Chizuru.'],
    ['the call of the open sea', 'Develops the bond between Mitama and Momoko.'],
    ['nacht marchen', 'Sayaka summer event.'],
    ['dream halloween festa', 'Alina and Karin Halloween event with light setup for the pair.'],
    ['please yuna', 'Casual Promised Blood hangout event.'],
    ['the great banquet that trascends time', 'Mirrors time-travel side story featuring the Mitakihara cast.'],
    ['moon viewing pajama party', 'Introduces Kamihama side characters.'],
    ['only dreamers', 'Introduces Kamihama side characters.'],
    ['the cuddly despairs', 'Second Kazumi Magica crossover event.'],
    ['ashen revolution', 'Introduces the Folklore of Zero faction.'],
    ['san kagura wants to be honest', 'Neo-Magius training story.'],
    ['battle museum yozuru', 'Yozuru backstory.'],
    ['snow thawing befana', 'Christmas event exploring Mitama and Mikage family history.'],
    ['tokime clan tale', 'Shizuka New Year story.'],
    ['miyuri yukari s current training', 'Miyuri training story.'],
    ['homecoming', 'Kyoko side story featuring her Doppel.'],
    ['my only salvation', 'Oriko Magica crossover event with Mitama scenes.'],
    ['the inheritors of our souls', 'Fifth Tart Magica crossover event featuring Kagome.'],
    ['little bird s star', 'Kuroe side story.'],
    ['kamihama beach spa adventure', 'Non-canon April Fools comedy.'],
    ['battle museum sudachi', 'Sudachi backstory.'],
    ['urara a secret and a farewell party', 'Follows Urara leaving Promised Blood.'],
    ['romance is a triangle love is smooth', 'Kamihama side characters event.'],
    ['stardust mirage', '5th Anniversary event.'],
    ['farewell storage', 'Mikoto backstory.'],
    ['rainbow colored summer', 'Short summer side stories.'],
    ['vibrant miracle', 'Recap of earlier anniversary events with commentary.'],
    ['closing and opening symposium', 'Arc 2 recap event.'],
    ['dark halloween is the color of love', 'Follow-up on Mitama and Kanagi.'],
    ['don t show tears to santa claus', 'Christmas login story leading into Puella Historia.'],
    ['feeling the winds of a new year', 'New Year login story checking in on the cast ahead of Puella Historia.'],
    ['battle museum kanagi', 'Follow-up on Kanagi.'],
    ['mish mash aru chan alert', 'Kagome side event.'],
    ['winter collection part 1', 'Mifuyu side event.'],
    ['winter collection part 2', 'Direct continuation of Winter Collection Part 1.'],
    ['new years first dream of the year scramble', 'Homura New Year story.'],
    ['valentines day message', 'Sudachi event and Puella Care follow-up.'],
    ['kamihama multiverse detective', 'Non-canon New Year mystery comedy.'],
    ['battle museum ren', 'Follow-up on Ren.'],
    ['a bouquet for tomorrow s happiness', 'Masara and Kokoro wedding event.'],
    ['summer pop festival', 'Nagisa summer event.'],
    ['kagome s hundred monsters', 'Kagome summer event.'],
    ['paradise shift', 'Follow-up to the ending of Puella Historia.'],
    ['memory drops', 'Follow-up on Mikoto.'],
    ['alina s atelier factor of despair part 1', 'Opening with Touka and Nemu connects to the finale; the Witch-sketching segments are optional.'],
    ['alina s atelier factor of despair part 2', 'Opening connects to the finale; the rest is optional.'],
    ['connecting threads current status with big sister', 'Final login series: looking back on the hospital days.'],
    ['connecting threads for a fun evening', 'Final login series: the last pajama party.'],
    ['alina s atelier factor of despair part 3', 'Opening connects to the finale; the rest is optional.'],
    ['connecting threads storytelling through drawings', 'Final login series: the final farewell.'],
    ['last bird s hope', 'Yu and Kuroe event where Iroha plays a major role.'],
    ['brethren come back to life on halloween', 'Promised Blood Halloween follow-up.'],
    ['mitsuru inami wants to be normal', 'Promised Blood side story.'],
    ['happy new year dragon rush', 'Asuka New Year story.'],
    ['from there to you', 'Apartment trio event with a brief nod to the main story at the end.'],
    ['battle museum nanaka', 'Follow-up on Nanaka.'],
    ['agent magica', 'Lycoris Recoil crossover event.'],
    ['scene 0', 'Standalone prequel to the original anime.'],
    ['kamihama big sports day', 'Non-canon April Fools comedy.']
]);

// Explicit slot overrides for Arc 1 events whose narrative placement differs from release date
const ARC1_SLOT_OVERRIDES = new Map([
    ['and so the azaleas bloom', 'arc1-ch4-ch5'],
    ['christmas at mikazuki villa', 'arc1-ch5-ch6'],
    ['mitama s special training iroha and yachiyo', 'arc1-ch6-ch7'],
    ['whereabouts of the feather', 'arc1-ch7-ch8'], // acknowledged in Ch. 8
    ['spurred to separation', 'arc1-ch7-ch8'],
    ['the howa howa girl tries her best', 'arc1-ch7-ch8'] // typo date 23/08/2018 in Event Guide; actually March 2018 (event 1019)
]);

function splitTitleAndNote(raw) {
    const s = String(raw || '').trim();
    const m = /^(.+?)\s*\(([^()]+)\)?\s*$/.exec(s);
    if (m) {
        return { title: m[1].trim(), note: m[2].trim() };
    }
    return { title: s, note: '' };
}

function cleanPrereq(raw) {
    if (!raw) return '';
    return String(raw).replace(/^\s*-\s*/, '').trim();
}

const PREREQ_RESOLVER = new Map([
    ['cherry blossom dreams', { label: 'Dreaming Cherry Blossoms', target: { tab: 'event', key: '1054' } }],
    ['a new beginning', { label: 'From New Breath', target: { tab: 'event', key: '1069' } }],
    ['chapter 10', { label: 'Arc 1 Chapter 10', target: { route: '#/MainQuest?part=1&chapter=20' } }],
    ['meiyui s mgs', { label: 'Meiyui Chun Magical Girl Story', target: { route: '#/CharaQuest?chara=3012' } }],
    ['my diary with you', { label: 'A Diary to Write With You', target: { tab: 'event', key: '1003' } }],
    ['cross connection', { label: 'Cross Connection', target: { tab: 'event', key: '1023' } }],
    ['nagisa s mgs', { label: 'Nagisa Momoe Magical Girl Story', target: { route: '#/CharaQuest?chara=2007' } }],
    ['nagisa s wish', { label: "Momoe Nagisa's Wish Was Granted", target: { tab: 'event', key: '1040' } }],
    ['otsukimi is after an elegant tea party', { label: 'Otsukimi is After an Elegant Tea Party', target: { tab: 'event', key: '1071' } }],
    ['rebel of a dawnless land', { label: 'Rebels from the Land of Everlasting Night', target: { tab: 'event', key: '1065' } }],
    ['wings in the wind', { label: 'Whereabouts of the Feather', target: { tab: 'event', key: '1042' } }],
    ['angels on the road', { label: 'Angels on the Road', target: { tab: 'event', key: '1119' } }],
    ['girls in the hood', { label: 'Girls in the Hood', target: { tab: 'event', key: '1111' } }],
    ['rumors in disguise', { label: 'Rumors in Disguise', target: { tab: 'event', key: '1075' } }],
    ['the flowers lament', { label: 'Scattered Flowers Melancholy Chapter', target: { tab: 'event', key: '1060' } }],
    ['end of a legend the limits of light', { label: 'End of a Legend, the Limits of Light', target: { tab: 'event', key: '1102' } }],
    ['arc 2 chapter 3', { label: 'Arc 2 Chapter 3', target: { route: '#/MainQuest?part=2&chapter=24' } }],
    ['alikari mgs', { label: 'Karin & Alina (Halloween) Magical Girl Story', target: { route: '#/CharaQuest?chara=1112' } }],
    ['arc 2 chapter 5', { label: 'Arc 2 Chapter 5', target: { route: '#/MainQuest?part=2&chapter=26' } }],
    ['dependence blue', { label: 'Dependence Blue', target: { tab: 'event', key: '1129' } }],
    ['arc 2 chapter 7', { label: 'Arc 2 Chapter 7', target: { route: '#/MainQuest?part=2&chapter=28' } }],
    ['hanna s mgs', { label: 'Hanna Sarasa Magical Girl Story', target: { route: '#/CharaQuest?chara=3018' } }],
    ['arc 2 chapter 10', { label: 'Arc 2 Chapter 10', target: { route: '#/MainQuest?part=2&chapter=31' } }],
    ['arc 2 chapter 11', { label: 'Arc 2 Chapter 11', target: { route: '#/MainQuest?part=2&chapter=32' } }],
    ['arc 2 chapter 12', { label: 'Arc 2 Chapter 12', target: { route: '#/MainQuest?part=2&chapter=33' } }],
    ['winter collection', { label: 'Winter Collection Part 1', target: { tab: 'event', key: '1179' } }],
    ['winter collection part 1', { label: 'Winter Collection Part 1', target: { tab: 'event', key: '1179' } }],
    ['pillar of tomorrow', { label: 'Puella Historia: Pillar of Tomorrow', target: { route: '#/PuellaHistoriaSingleRaid' } }],
    ['farewell storage', { label: 'Farewell Storage', target: { tab: 'event', key: '1173' } }],
    ['nemu s mgs', { label: 'Nemu Hiiragi Magical Girl Story', target: { route: '#/CharaQuest?chara=1014' } }],
    ['little bird s star', { label: "Little Bird's Star", target: { tab: 'event', key: '1160' } }],
    ['beachside bonds', { label: "Mikazuki's Summer Vacation", target: { tab: 'event', key: '1032' } }],
    ['yu s mgs', { label: 'Yu Magical Girl Story', target: { route: '#/CharaQuest?chara=3901' } }],
    ['see you tomorrow', { label: 'Bye Bye, See You Tomorrow', target: { tab: 'event', key: '1017' } }]
]);

function parsePrereqs(raw, selfTitle, validateTarget) {
    const cleaned = cleanPrereq(raw);
    if (!cleaned) return undefined;
    const selfNorm = normTitle(selfTitle);
    const parts = cleaned.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
    const out = [];
    for (const part of parts) {
        const norm = normTitle(part);
        if (!norm || norm === selfNorm) continue;
        const resolved = PREREQ_RESOLVER.get(norm);
        if (resolved) {
            const validTarget = validateTarget(resolved.target);
            out.push({ label: resolved.label, ...(validTarget ? { target: validTarget } : {}) });
        } else {
            out.push({ label: part });
        }
    }
    return out.length > 0 ? out : undefined;
}

function main() {
    const storyCatalog = JSON.parse(fs.readFileSync(STORY_CATALOG_PATH, 'utf8'));
    const charaList = JSON.parse(fs.readFileSync(CHARA_LIST_PATH, 'utf8'));
    const charaNameById = new Map(charaList.map(c => [String(c.id), c.title ? `${c.name} (${c.title})` : c.name]));
    const storyCharaIds = new Set((storyCatalog.chara || []).map(c => String(c.chapterId)));

    // Index storyCatalog for validation
    const validTargets = {
        event: new Set((storyCatalog.event || []).map(e => String(e.id))),
        special: new Set((storyCatalog.special || []).map(e => String(e.campaignId))),
        accomplish: new Set((storyCatalog.accomplish || []).map(e => String(e.chapterId))),
        sub: new Set((storyCatalog.sub || []).map(e => String(e.chapterId))),
        subSecond: new Set((storyCatalog.subSecond || []).map(e => String(e.chapterId))),
        chara: storyCharaIds,
        puellaHistoria: new Set((storyCatalog.puellaHistoria || []).map(e => String(e.eventId)))
    };

    function validateTarget(target) {
        if (!target) return null;
        if (target.route) return target;
        const set = validTargets[target.tab];
        if (!set || !set.has(String(target.key))) return null;
        return { tab: target.tab, key: String(target.key) };
    }

    // Build date lookup from MagiReco Event Guide.xlsx
    const eventGuideRows = readXlsxSheet(EVENT_GUIDE_XLSX, 1);
    const guideDateByNorm = new Map();
    const arc1GuideEvents = [];
    let currentGuideSection = '';

    for (const row of eventGuideRows) {
        if (row.rowNum < 5) continue;
        const dateRaw = row.cells[0];
        const titleRaw = (row.cells[1] || '').trim();
        const extraNotes = (row.cells[6] || '').trim();
        if (!titleRaw) continue;
        if (!dateRaw && /^(Arc 1|Arc 1 - Intermission|Arc 2|Arc 2 - Intermission|Puella Historia|Post-Puella Historia|Finale)/i.test(titleRaw)) {
            currentGuideSection = titleRaw;
            continue;
        }
        const isoDate = parseGuideDate(dateRaw);
        const norm = normTitle(titleRaw);
        if (isoDate) guideDateByNorm.set(norm, isoDate);
        if (currentGuideSection === 'Arc 1' || currentGuideSection === 'Arc 1 - Intermission') {
            arc1GuideEvents.push({
                title: titleRaw,
                norm,
                date: isoDate,
                section: currentGuideSection,
                extraNotes
            });
        }
    }

    // Initialize slots
    const slots = {};
    const ensureSlot = (slotId) => {
        if (!slots[slotId]) slots[slotId] = [];
        return slots[slotId];
    };

    // 1. Add Arc 1 events from Event Guide
    const unmatched = [];
    for (const ev of arc1GuideEvents) {
        const tierInfo = ARC1_EVENT_TIERS.get(ev.norm) || { tier: 'skippable', note: '' };
        const target = validateTarget(MANUAL_TARGETS.get(ev.norm));
        if (!target) unmatched.push(`Arc1: ${ev.title}`);
        const slotId = ev.section === 'Arc 1 - Intermission'
            ? 'arc1-intermission'
            : (ARC1_SLOT_OVERRIDES.get(ev.norm) || slotForArc1Date(ev.date));
        ensureSlot(slotId).push({
            title: ev.title,
            type: 'event',
            tier: tierInfo.tier,
            date: ev.date || undefined,
            note: tierInfo.note || undefined,
            target: target || undefined
        });
    }

    // 2. Add Arc 1 Another Story chapters (Ch. 2–10 -> sub chapterId 52–60)
    const arc1SubMap = [
        { ch: 2, id: '52', slot: 'arc1-ch2-ch3', title: 'Another Story Chapter 2: Odd One Out' },
        { ch: 3, id: '53', slot: 'arc1-ch3-ch4', title: 'Another Story Chapter 3: It Looks Just Like Us' },
        { ch: 4, id: '54', slot: 'arc1-ch4-ch5', title: 'Another Story Chapter 4: The City She Told Me About' },
        { ch: 5, id: '55', slot: 'arc1-ch5-ch6', title: 'Another Story Chapter 5: A Fascinating Secret' },
        { ch: 6, id: '56', slot: 'arc1-ch6-ch7', title: 'Another Story Chapter 6: A Stand-Off With Fate' },
        { ch: 7, id: '57', slot: 'arc1-ch7-ch8', title: 'Another Story Chapter 7: Eve of the Awakening' },
        { ch: 8, id: '58', slot: 'arc1-ch8-ch9', title: 'Another Story Chapter 8: Once More From Here' },
        { ch: 9, id: '59', slot: 'arc1-ch9-ch10', title: 'Another Story Chapter 9: Take My Hand' },
        { ch: 10, id: '60', slot: 'arc1-intermission', title: 'Another Story Chapter 10: The Place We Finally Reached' }
    ];
    for (const s of arc1SubMap) {
        ensureSlot(s.slot).unshift({
            title: s.title,
            type: 'sub',
            tier: 'recommended',
            target: { route: `#/SubQuest?part=1&chapter=${s.id}` }
        });
    }

    // 3. Parse Magia Record Story Map.xlsx (Arc 2 → Puella Historia → Finale)
    const storyMapRows = readXlsxSheet(STORY_MAP_XLSX, 1);
    const TIER_COLS = [
        { col: 1, tier: 'required' },
        { col: 2, tier: 'recommended' },
        { col: 3, tier: 'optional' },
        { col: 4, tier: 'skippable' },
        { col: 5, tier: 'unnecessary' }
    ];

    // Map Story Map milestone markers in Column A to the slot that follows them
    let currentSlot = 'arc2-pre-prologue';
    const arc2SubByNum = new Map((storyCatalog.subSecond || []).map((s, idx) => [idx + 1, s]));

    for (const row of storyMapRows) {
        if (row.rowNum < 3) continue;
        const colA = (row.cells[0] || '').trim();
        const prereq = cleanPrereq(row.cells[6]);

        if (colA) {
            if (/^Arc 2 Prologue/i.test(colA)) {
                currentSlot = 'arc2-ch1-ch2';
                continue;
            }
            const chM = /^Arc 2 Chapter (\d+)/i.exec(colA);
            if (chM) {
                const n = Number(chM[1]);
                currentSlot = n >= 12 ? 'arc2-intermission' : `arc2-ch${n}-ch${n + 1}`;
                continue;
            }
            const asM = /^Arc 2 Another Story (\d+)/i.exec(colA);
            if (asM) {
                const n = Number(asM[1]);
                const subEntry = arc2SubByNum.get(n);
                ensureSlot(currentSlot).unshift({
                    title: subEntry ? `Arc 2 Another Story Chapter ${n}: ${subEntry.title}` : `Arc 2 Another Story Chapter ${n}`,
                    type: 'sub',
                    tier: 'recommended',
                    target: subEntry ? { route: `#/SubQuest?part=2&chapter=${subEntry.chapterId}` } : undefined
                });
                continue;
            }
            if (/Battle Maidens of Kamihama/i.test(colA)) { currentSlot = 'ph-era1-era2'; continue; }
            if (/Mirage of Alexandria/i.test(colA)) { currentSlot = 'ph-era2-era3'; continue; }
            if (/Valkyrie of Vik/i.test(colA)) { currentSlot = 'ph-era3-era4'; continue; }
            if (/Rakshasi of Tibet/i.test(colA)) { currentSlot = 'ph-era4-era5'; continue; }
            if (/Yamataikoku/i.test(colA)) { currentSlot = 'ph-era5-era6'; continue; }
            if (/Pax Romana/i.test(colA)) { currentSlot = 'ph-era6-pillar'; continue; }
            if (/Pillar of Tomorrow/i.test(colA)) { currentSlot = 'ph-post-pillar'; continue; }
            if (/Connecting Threads: Storytelling/i.test(colA) || /^Last Story/i.test(colA)) {
                const { title, note } = splitTitleAndNote(colA);
                const norm = normTitle(title);
                const target = validateTarget(MANUAL_TARGETS.get(norm));
                const cleanTitle = TITLE_FIXES.get(norm) || title;
                const cleanNote = STORY_MAP_NOTES.has(norm) ? STORY_MAP_NOTES.get(norm) : note;
                ensureSlot('ph-post-pillar').push({
                    title: cleanTitle,
                    type: 'special',
                    tier: 'required',
                    note: cleanNote || undefined,
                    prereqs: parsePrereqs(prereq, cleanTitle, validateTarget),
                    target: target || undefined
                });
                continue;
            }
        }

        for (const { col, tier } of TIER_COLS) {
            const rawCell = (row.cells[col] || '').trim();
            if (!rawCell) continue;
            const { title, note } = splitTitleAndNote(rawCell);
            const norm = normTitle(title);
            const rawTarget = validateTarget(MANUAL_TARGETS.get(norm));
            if (!rawTarget) {
                unmatched.push(`StoryMap(${currentSlot}): ${title}`);
            }
            const itemType = rawTarget?.tab === 'chara' ? 'mgs'
                : rawTarget?.tab === 'accomplish' ? 'accomplish'
                : rawTarget?.tab === 'special' ? 'special'
                : rawTarget?.route ? 'special'
                : 'event';
            const displayTitle = (itemType === 'mgs' && rawTarget?.key && charaNameById.has(rawTarget.key))
                ? `${charaNameById.get(rawTarget.key)} Magical Girl Story`
                : (TITLE_FIXES.get(norm) || title);
            const cleanNote = STORY_MAP_NOTES.has(norm) ? STORY_MAP_NOTES.get(norm) : note;
            const target = rawTarget?.tab === 'chara'
                ? { route: `#/CharaQuest?chara=${rawTarget.key}` }
                : rawTarget;
            const date = guideDateByNorm.get(norm);
            ensureSlot(currentSlot).push({
                title: displayTitle,
                type: itemType,
                tier,
                date: date || undefined,
                note: cleanNote || undefined,
                prereqs: parsePrereqs(prereq, displayTitle, validateTarget),
                target: target || undefined
            });
        }
    }

    // 4. Parse MagiReco Story Videos.xlsx for rated MGS + server CHARA.json for exact Main Story gates
    const storyVideoRows = readXlsxSheet(STORY_VIDEOS_XLSX, 1);
    const ratedMgsByNorm = new Map();
    for (const row of storyVideoRows) {
        if (row.rowNum < 6) continue;
        const name = (row.cells[10] || '').trim(); // Col K
        const rating = (row.cells[14] || '').trim(); // Col O
        const comments = (row.cells[16] || '').trim(); // Col Q
        if (!name || !rating) continue;
        ratedMgsByNorm.set(normTitle(name), { name, rating, comments, rowNum: row.rowNum });
    }

    // Build actual sectionNo & chapter max sectionNo lookup from mainQuestCatalog.json
    const mainQuestCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'mainQuestCatalog.json'), 'utf8'));
    const sectionInfoById = new Map();
    for (const part of [mainQuestCatalog.part1 || [], mainQuestCatalog.part2 || []]) {
        for (const ch of part) {
            const list = ch.sectionList || [];
            const maxNo = list.reduce((acc, s) => Math.max(acc, Number(s.sectionNo) || 0), 0);
            for (const s of list) {
                sectionInfoById.set(Number(s.sectionId), {
                    sectionNo: Number(s.sectionNo),
                    isFinal: Number(s.sectionNo) >= maxNo
                });
            }
        }
    }

    // Official in-game Main Story gates from server CHARA.json
    const gatedByChara = new Map();
    if (fs.existsSync(CHARA_SECTION_JSON)) {
        const charaSections = JSON.parse(fs.readFileSync(CHARA_SECTION_JSON, 'utf8'));
        for (const sec of charaSections) {
            if (!sec.openConditionSectionId) continue;
            const reqId = Number(sec.openConditionSectionId);
            // Main story section IDs are 10<chapterId><ep>, e.g. 101407 -> chapterId 14, ep 7
            if (reqId < 101100 || reqId > 103399) continue;
            const reqChapterId = Math.floor((reqId - 100000) / 100);
            const secInfo = sectionInfoById.get(reqId);
            const reqEp = secInfo ? secInfo.sectionNo : (reqId % 100);
            const isFinal = secInfo ? secInfo.isFinal : false;
            const cid = String(sec.genericId);
            if (!gatedByChara.has(cid)) gatedByChara.set(cid, []);
            gatedByChara.get(cid).push({
                ep: sec.genericIndex,
                reqChapterId,
                reqEp,
                isFinal
            });
        }
    }

    // Add notable story-gated MGS (especially multi-episode gates like Iroha, Yachiyo, Touka, Nemu, Darkness Mitama, Dark Kanagi, etc.)
    const CHAPTER_AFTER_SLOT = new Map(MAIN_CHAPTERS.map(c => [Number(c.key), c.after]));
    const CHAPTER_LABEL = new Map(MAIN_CHAPTERS.map(c => [Number(c.key), c.label]));

    // Map charaId -> Raz rating from Story Videos
    function findRazRating(charaName) {
        const norm = normTitle(charaName);
        if (ratedMgsByNorm.has(norm)) return ratedMgsByNorm.get(norm);
        // Handle slight spelling variations (Kyoko/Kyouko, Mel/Meru, Tart/Darc, etc.)
        const alt = norm
            .replace(/\bkyoko\b/, 'kyouko')
            .replace(/\bleila\b/, 'reira')
            .replace(/\bswimsuit\b/, 'swimsuit ver')
            .replace(/\bkimono\b/, 'kimono ver');
        if (ratedMgsByNorm.has(alt)) return ratedMgsByNorm.get(alt);
        return null;
    }

    function razRatingToTier(ratingStr) {
        const r = String(ratingStr || '').toLowerCase();
        if (r.includes('very important')) return 'recommended';
        if (r.includes('important')) return 'optional';
        return 'skippable';
    }

    const addedMgsKeys = new Set(); // `${slotId}:${charaId}:${epLabel}`
    // Record Ranka MGS already added by Story Map
    addedMgsKeys.add('arc2-ch1-ch2:3044:');

    // Verified JP release-date slot & main-story relevance overrides for gated / Story Videos MGS.
    // Prevents duplicates across gatedByChara + KEY_UNGATED_MGS and replaces Raz's character-quality
    // ratings with strict main-story relevance.
    const MGS_OVERRIDES = new Map([
        // Launch / early Arc 1 (keep Iroha & Yachiyo multi-ep gates split where they actually unlocked)
        ['1001', { tier: 'recommended', multiEp: true }],
        ['1002', { tier: 'recommended', multiEp: true }],
        ['1004', { tier: 'recommended', slot: 'arc1-ch5-ch6' }], // Sana Futaba (2017-10-23, gated Ch. 5 Ep. 5)
        ['1005', { tier: 'recommended', slot: 'arc1-ch4-ch5' }], // Felicia Mitsuki (2017-09-04, gated Ch. 4 Ep. 2)
        ['1009', { tier: 'optional', slot: 'arc1-ch2-ch3' }], // Rena Minami (2017-08-22)
        ['1010', { tier: 'optional', slot: 'arc1-ch2-ch3' }], // Momoko Togame (2017-08-22)
        ['1011', { tier: 'optional', slot: 'arc1-ch2-ch3' }], // Kaede Akino (2017-08-22)
        ['1013', { tier: 'optional', slot: 'arc1-ch4-ch5' }], // Asuka Tatsuki (2017-08-22, gated Ch. 4 Ep. 2)
        ['3001', { tier: 'skippable', slot: 'arc1-ch2-ch3' }], // Kanoko Yayoi (2017-08-22, comedy/fashion)
        ['3002', { tier: 'skippable', slot: 'arc1-ch2-ch3' }], // Natsuki Utsuho (2017-08-22)
        ['3007', { tier: 'optional', slot: 'arc1-ch5-ch6', note: 'Prelude to Whereabouts of the Feather.' }], // Shizuku Hozumi (2017-08-22, gated Ch. 5 Ep. 5)
        ['3009', { tier: 'skippable', slot: 'arc1-ch5-ch6' }], // Manaka Kurumi (2017-08-22, gated Ch. 5 Ep. 5)
        ['3025', { tier: 'optional', slot: 'arc1-ch4-ch5', note: 'Precedes A Diary to Write With You.' }], // Ren Isuzu (2017-09-15)
        ['3026', { tier: 'optional', slot: 'arc1-ch4-ch5', note: 'Azalea trio backstory.' }], // Konoha Shizumi (2017-10-10)
        ['3030', { tier: 'skippable', slot: 'arc1-ch2-ch3' }], // Konomi Haruna (2017-08-22)
        ['3031', { tier: 'skippable', slot: 'arc1-pre-ch1' }], // Rika Ayano (2017-08-22, personal story, unrelated to main plot)
        ['1012', { tier: 'optional', slot: 'arc1-ch5-ch6', note: 'Precedes Magical Halloween Theater.' }], // Karin Misono (2017-10-30)
        ['2500', { tier: 'optional', slot: 'arc1-ch5-ch6' }], // Holy Mami (2017-12-15)
        ['1008', { tier: 'recommended', slot: 'arc1-ch6-ch7', note: 'Alina Gray backstory.' }], // Alina Gray (2018-03-02)
        ['1017', { tier: 'recommended', slot: 'arc1-ch6-ch7', note: 'Mitama backstory.' }], // Mitama Yakumo (2018-04-13)
        ['1103', { tier: 'skippable', slot: 'arc1-ch7-ch8', note: 'Mostly recaps main story events.' }], // Uwasa Tsuruno (2018-06-01)
        ['1006', { tier: 'recommended', slot: 'arc1-ch7-ch8' }], // Mifuyu Azusa (2018-06-08)
        ['1016', { tier: 'optional', slot: 'arc1-ch8-ch9' }], // Kanagi Izumi (2018-06-25)
        ['2101', { tier: 'recommended', slot: 'arc1-ch8-ch9', note: 'Magia Record core lore (Ep. 2-3).' }], // Ultimate Madoka (2018-08-21)
        ['2007', { tier: 'optional', slot: 'arc1-ch9-ch10' }], // Nagisa Momoe (2018-10-29)
        ['1108', { tier: 'optional', slot: 'arc1-ch9-ch10', note: 'Precedes Alina Is Coming to Town.' }], // Holy Alina (2018-12-11)
        ['1007', { tier: 'recommended', slot: 'arc1-ch9-ch10' }], // Touka Satomi (2019-03-05)
        ['1014', { tier: 'recommended', slot: 'arc1-intermission' }], // Nemu Hiiragi (2019-03-15)
        ['3043', { tier: 'optional', slot: 'arc1-intermission' }], // Eternal Sakura (2019-03-25)
        ['1015', { tier: 'skippable', slot: 'arc1-intermission' }], // Ui Tamaki (2019-04-26)
        ['3018', { tier: 'optional', slot: 'arc1-intermission', note: 'Prerequisite for Scattered Flowers Melancholy Chapter and Farewell Storage.' }], // Hanna Sarasa (2019-05-24)

        // Arc 2 (all mapped to verified JP release dates)
        ['3021', { tier: 'optional', slot: 'arc2-ch1-ch2' }], // Sakuya Suzuka (2020-01-27)
        ['3058', { tier: 'optional', slot: 'arc2-ch1-ch2' }], // Ryoko Natsu (2020-01-27)
        ['1039', { tier: 'optional', slot: 'arc2-ch2-ch3' }], // Sudachi Sawa (2020-07-06)
        ['3047', { tier: 'optional', slot: 'arc2-ch2-ch3' }], // Chika Aoba (2020-07-06)
        ['1042', { tier: 'optional', slot: 'arc2-ch2-ch3', note: 'Touka, Nemu, and Ui look into Lil Kyubey.' }], // Lil Kyubey (2020-08-21)
        ['1025', { tier: 'recommended', slot: 'arc2-ch3-ch4' }], // Shizuka Tokime (2020-09-18)
        ['1102', { tier: 'optional', slot: 'arc2-ch3-ch4', note: 'Flashback to Yachiyo, Mifuyu, and Kanae.' }], // Yachiyo & Mifuyu (Origin) (2020-10-12)
        ['1104', { tier: 'skippable', slot: 'arc2-ch4-ch5', note: 'Sana writes a picture book with Ui and Nemu.' }], // Uwasa Sana (2021-02-12)
        ['1037', { tier: 'recommended', slot: 'arc2-ch5-ch6' }], // Nayuta Satomi (2021-06-11)
        ['1031', { tier: 'recommended', slot: 'arc2-ch7-ch8' }], // San Kagura (2021-11-12)
        ['1032', { tier: 'recommended', slot: 'arc2-ch8-ch9' }], // Miyuri Yukari (2021-11-19)
        ['1034', { tier: 'recommended', slot: 'arc2-ch8-ch9' }], // Asahi Miura (2022-01-28)
        ['1028', { tier: 'recommended', slot: 'arc2-ch9-ch10' }], // Himena Aika (2022-05-23)
        ['1216', { tier: 'recommended', slot: 'arc2-intermission' }], // Kanagi Izumi (Eternal Darkness) (2022-10-03)
        ['1217', { tier: 'recommended', slot: 'arc2-intermission' }], // Mitama Yakumo (Eternal Darkness) (2022-10-24)
        ['1133', { tier: 'recommended', slot: 'arc2-intermission' }] // Rabi Himuro (Kimochi) (2022-11-14)
    ]);

    for (const [cid, gates] of gatedByChara.entries()) {
        if (!storyCharaIds.has(cid)) continue;
        const ov = MGS_OVERRIDES.get(cid);
        // Non-multiEp overrides are added once in their verified JP release slot below
        if (ov && !ov.multiEp) continue;
        const name = charaNameById.get(cid) || `Chara ${cid}`;
        const raz = findRazRating(name);
        const tier = ov?.tier || (raz ? razRatingToTier(raz.rating) : 'mgs');

        // Group consecutive episodes that share the same reqChapterId
        const byReqCh = new Map();
        for (const g of gates) {
            if (!byReqCh.has(g.reqChapterId)) byReqCh.set(g.reqChapterId, []);
            byReqCh.get(g.reqChapterId).push(g);
        }
        const isSplitAcrossChapters = byReqCh.size > 1;
        for (const [reqChId, list] of byReqCh.entries()) {
            const slotId = CHAPTER_AFTER_SLOT.get(reqChId);
            if (!slotId) continue;
            list.sort((a, b) => a.ep - b.ep);
            const eps = list.map(x => x.ep).filter(e => e <= 3);
            if (eps.length === 0) continue;
            const epLabel = isSplitAcrossChapters
                ? (eps.length === 1 ? `Ep. ${eps[0]}` : `Ep. ${eps[0]}-${eps[eps.length - 1]}`)
                : '';
            const dedupeKey = `${slotId}:${cid}:${epLabel}`;
            if (addedMgsKeys.has(dedupeKey)) continue;
            addedMgsKeys.add(dedupeKey);

            const reqEp = list[0].reqEp;
            const isFinal = list[0].isFinal;
            const chLbl = CHAPTER_LABEL.get(reqChId) || `Chapter ${reqChId}`;
            const gateNote = !isFinal ? `Unlocks after ${chLbl} Episode ${reqEp}.` : '';
            ensureSlot(slotId).push({
                title: epLabel ? `${name} Magical Girl Story ${epLabel}` : `${name} Magical Girl Story`,
                type: 'mgs',
                tier,
                note: gateNote || undefined,
                target: { route: `#/CharaQuest?chara=${cid}` }
            });
        }
    }

    // Add single-slot override MGS + Iroha Ep. 1 (verified JP release dates & main-story relevance)
    const KEY_UNGATED_MGS = [
        { cid: '1001', slot: 'arc1-pre-ch1', epLabel: 'Ep. 1', tier: 'recommended', note: 'Ep. 2 unlocks after Chapter 4; Ep. 3 after Chapter 5.' }
    ];
    for (const [cid, ov] of MGS_OVERRIDES.entries()) {
        if (ov.multiEp || !ov.slot) continue;
        KEY_UNGATED_MGS.push({ cid, slot: ov.slot, tier: ov.tier, note: ov.note });
    }
    for (const m of KEY_UNGATED_MGS) {
        if (!storyCharaIds.has(m.cid)) continue;
        // Skip if already added to this slot via gate or Story Map
        const hasInSlot = (slots[m.slot] || []).some(x => x.target?.route === `#/CharaQuest?chara=${m.cid}`);
        if (hasInSlot) continue;
        const name = charaNameById.get(m.cid) || `Chara ${m.cid}`;
        ensureSlot(m.slot).push({
            title: m.epLabel ? `${name} Magical Girl Story ${m.epLabel}` : `${name} Magical Girl Story`,
            type: 'mgs',
            tier: m.tier,
            note: m.note || undefined,
            target: { route: `#/CharaQuest?chara=${m.cid}` }
        });
    }

    // Add AI-rated un-gated Magical Girl Stories from scripts/mgs-guide-ratings.json
    const MGS_RATINGS_PATH = path.join(__dirname, 'mgs-guide-ratings.json');
    if (fs.existsSync(MGS_RATINGS_PATH)) {
        const mgsRatings = JSON.parse(fs.readFileSync(MGS_RATINGS_PATH, 'utf8'));
        const existingMgsIds = new Set();
        for (const list of Object.values(slots)) {
            for (const item of list) {
                const m = item.type === 'mgs' && item.target?.route
                    ? /chara=(\d+)/.exec(item.target.route)
                    : null;
                if (m) existingMgsIds.add(m[1]);
            }
        }
        for (const [cid, info] of Object.entries(mgsRatings)) {
            if (!storyCharaIds.has(cid) || existingMgsIds.has(cid)) continue;
            if (!info || !info.tier || !info.slot) continue;
            const name = charaNameById.get(cid) || `Chara ${cid}`;
            ensureSlot(info.slot).push({
                title: `${name} Magical Girl Story`,
                type: 'mgs',
                tier: info.tier,
                note: info.note || undefined,
                target: { route: `#/CharaQuest?chara=${cid}` }
            });
            existingMgsIds.add(cid);
        }
    }

    // Apply curated one-line synopses from scripts/story-guide-notes.json
    const GUIDE_NOTES_PATH = path.join(__dirname, 'story-guide-notes.json');
    if (fs.existsSync(GUIDE_NOTES_PATH)) {
        const guideNotes = JSON.parse(fs.readFileSync(GUIDE_NOTES_PATH, 'utf8'));
        const byTitle = guideNotes.byTitle || {};
        const byCharaId = guideNotes.byCharaId || {};
        for (const list of Object.values(slots)) {
            for (const item of list) {
                if (byTitle[item.title]) {
                    item.note = byTitle[item.title];
                    continue;
                }
                if (item.type === 'mgs' && item.target?.route) {
                    const m = /chara=(\d+)/.exec(item.target.route);
                    if (!m) continue;
                    const cid = m[1];
                    const epMatch = /(Ep\.\s*\d+(?:-\d+)?)/.exec(item.title);
                    const specificKey = epMatch ? `${cid}:${epMatch[1]}` : cid;
                    const syn = byCharaId[specificKey] || byCharaId[cid];
                    if (syn && !item.note) {
                        item.note = syn;
                    } else if (syn && /^(Alina Gray backstory\.|Mitama backstory\.|Azalea trio backstory\.|Prelude to Whereabouts of the Feather\.|Mostly recaps main story events\.|Precedes Alina Is Coming to Town\.|Touka, Nemu, and Ui look into Lil Kyubey\.|Flashback to Yachiyo, Mifuyu, and Kanae\.|Sana writes a picture book with Ui and Nemu\.)$/.test(item.note)) {
                        item.note = syn;
                    } else if (syn && /^Unlocks after /.test(item.note)) {
                        item.note = `${syn} (${item.note.replace(/\.$/, '')})`;
                    }
                }
            }
        }
    }

    // Sync event/special display titles (and prereq labels) to storyCatalog.json's Archive EN names
    const eventNameByKey = new Map();
    for (const e of storyCatalog.event || []) {
        if (!e.eventName) continue;
        const cleanName = String(e.eventName).replace(/\u200e/g, '').replace(/\u3000/g, ' ').trim();
        if (e.isRegular) eventNameByKey.set(`regular:${e.id}`, cleanName);
        else eventNameByKey.set(`${e.id}`, cleanName);
    }
    const specialNameByKey = new Map();
    for (const s of storyCatalog.special || []) {
        const raw = s.eventName || s.title || s.name;
        if (!raw) continue;
        specialNameByKey.set(`${s.id}`, String(raw).replace(/\u200e/g, '').replace(/\u3000/g, ' ').trim());
    }
    function resolveCatalogTitle(target, currentTitle) {
        if (!target || !target.tab || target.key == null) return currentTitle;
        const k = String(target.key);
        let catName = null;
        if (target.tab === 'event') catName = eventNameByKey.get(k) || null;
        else if (target.tab === 'special') catName = specialNameByKey.get(k) || null;
        if (!catName) return currentTitle;
        // Preserve "Part N" suffix when multiple entries share the same Archive eventName (e.g. Alina's Atelier)
        const partMatch = /\b(Part\s+\d+)\s*$/i.exec(currentTitle || '');
        if (partMatch && !new RegExp(`\\b${partMatch[1].replace(/\s+/, '\\s+')}\\b`, 'i').test(catName)) {
            return `${catName} ${partMatch[1]}`;
        }
        return catName;
    }
    // Extra prerequisites noted in MagiReco Event Guide.xlsx that aren't in Story Map
    const EXTRA_PREREQS = new Map([
        ['event:1003', [
            { label: 'Ren Isuzu Magical Girl Story', target: { route: '#/CharaQuest?chara=3025' } }
        ]],
        ['event:1006', [
            { label: 'Karin Misono Magical Girl Story', target: { route: '#/CharaQuest?chara=1012' } }
        ]],
        ['event:1042', [
            { label: 'Shizuku Hozumi Magical Girl Story', target: { route: '#/CharaQuest?chara=3007' } }
        ]],
        ['event:1045', [
            { label: 'Holy Alina Magical Girl Story', target: { route: '#/CharaQuest?chara=1108' } }
        ]],
        ['event:1060', [
            { label: 'And So, The Azaleas Bloom', target: { tab: 'event', key: '1005' } },
            { label: 'See You Tomorrow', target: { tab: 'event', key: '1017' } },
            { label: 'Nanaka Tokiwa Magical Girl Story', target: { route: '#/CharaQuest?chara=3005' } }
        ]],
        ['event:1069', [
            { label: 'Ring Around Kamihama', target: { tab: 'special', key: '1072' } }
        ]],
        ['event:1102', [
            { label: 'The Maiden of Hope ~Puella Magi☆Tart Magica~', target: { tab: 'event', key: '1015' } }
        ]],
        ['event:1129', [
            { label: 'Mitsune Miwa Magical Girl Story', target: { route: '#/CharaQuest?chara=3054' } }
        ]],
        ['event:1132', [
            { label: 'And So, The Azaleas Bloom', target: { tab: 'event', key: '1005' } }
        ]],
        ['event:1154', [
            { label: 'The Green Jasper Diviners', target: { tab: 'event', key: '1068' } }
        ]],
        ['event:1173', [
            { label: 'Mikoto Sena Magical Girl Story', target: { route: '#/CharaQuest?chara=1044' } }
        ]]
    ]);
    for (const list of Object.values(slots)) {
        for (const item of list) {
            if (item.target?.tab && item.target?.key != null) {
                const extra = EXTRA_PREREQS.get(`${item.target.tab}:${item.target.key}`);
                if (extra) {
                    const existing = Array.isArray(item.prereqs) ? item.prereqs : [];
                    item.prereqs = [...existing, ...extra];
                }
            }
            item.title = resolveCatalogTitle(item.target, item.title);
            if (Array.isArray(item.prereqs)) {
                for (const p of item.prereqs) {
                    if (p.target && (p.target.tab === 'event' || p.target.tab === 'special')) {
                        p.label = resolveCatalogTitle(p.target, p.label);
                    }
                }
            }
        }
    }

    // Sort items within each slot by tier order, then release date / original order
    const TIER_ORDER = { required: 0, recommended: 1, optional: 2, skippable: 3, unnecessary: 4, mgs: 5 };
    for (const slotId of Object.keys(slots)) {
        slots[slotId] = slots[slotId]
            .map((item, idx) => ({ item, idx }))
            .sort((a, b) => {
                const td = (TIER_ORDER[a.item.tier] ?? 9) - (TIER_ORDER[b.item.tier] ?? 9);
                if (td !== 0) return td;
                if (a.item.type === 'sub' && b.item.type !== 'sub') return -1;
                if (b.item.type === 'sub' && a.item.type !== 'sub') return 1;
                return a.idx - b.idx;
            })
            .map(x => x.item);
    }

    // Build chapters map
    const chapters = {};
    for (const ch of MAIN_CHAPTERS) {
        chapters[ch.key] = {
            label: ch.label,
            releaseDate: ch.releaseDate,
            before: ch.before,
            after: ch.after,
            ...(ch.isFinale ? { isFinale: true } : {})
        };
    }

    const out = {
        tiers: [
            { id: 'required', label: 'Required' },
            { id: 'recommended', label: 'Recommended' },
            { id: 'optional', label: 'Optional' },
            { id: 'skippable', label: 'Skippable' },
            { id: 'unnecessary', label: 'Unnecessary' },
            { id: 'mgs', label: 'Other Magical Girl Stories' }
        ],
        chapters,
        slots
    };

    fs.writeFileSync(OUT_PATH, JSON.stringify(out, null, 2) + '\n', 'utf8');

    // Summary stats
    let totalItems = 0;
    const byTier = {};
    for (const list of Object.values(slots)) {
        for (const it of list) {
            totalItems++;
            byTier[it.tier] = (byTier[it.tier] || 0) + 1;
        }
    }
    console.log(`Wrote ${OUT_PATH}`);
    console.log(`Chapters: ${Object.keys(chapters).length}, Slots: ${Object.keys(slots).length}, Items: ${totalItems}`);
    console.log('By tier:', byTier);
    if (unmatched.length > 0) {
        console.warn(`Unmatched targets (${unmatched.length}):`);
        unmatched.forEach(u => console.warn('  -', u));
    } else {
        console.log('All mapped targets verified against storyCatalog.json!');
    }
}

main();
