#!/usr/bin/env node
/**
 * Build Archive catalogs (assets/doppelCatalog.json, assets/enemyCatalog.json,
 * assets/memoriaCatalog.json) and bundle required Archive UI image_web sprites
 * into magica/resource/image_web/ (prioritizing EN overlays over JP assets).
 *
 * Requires local sibling directories under ../ (puella-historia-server-split,
 * connect, assets/totentanz, assets/MagiRecoStatic).
 *
 * Usage:
 *   node scripts/build-archive-catalogs.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const CONNECT_DIR = path.join(PARENT, 'connect');
const PH_MASTER_DIR = path.join(PARENT, 'puella-historia-server-split', 'master');
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');
const EN_DOWNLOAD_IMG_NATIVE = path.join(
    PARENT,
    'assets',
    'totentanz',
    'en-download',
    'magica',
    'resource',
    'download',
    'asset',
    'master',
    'resource',
    'image_native'
);
const MARE_IMG_NATIVE = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'image_native');

const IMG_WEB_SOURCES = [
    path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web'),
    path.join(PARENT, 'assets', 'MagiRecoStatic', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'todestrieb-na', 'docs', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'puella-historia', 'magica', 'resource', 'image_web'),
];

const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');
const OUTPUT_DOPPEL = path.join(REPO, 'assets', 'doppelCatalog.json');
const OUTPUT_ENEMY = path.join(REPO, 'assets', 'enemyCatalog.json');
const OUTPUT_MEMORIA = path.join(REPO, 'assets', 'memoriaCatalog.json');

const UI_SPRITES = [
    // Doppel & Witch/Rumor Archive
    'page/collection/header.png',
    'page/collection/witch_header.png',
    'page/collection/btn_doppel_back.png',
    'page/collection/doppel_frame.png',
    'page/collection/doppel_none.png',
    'page/collection/witch_frame.png',
    'page/collection/satellite_frame.png',
    'page/collection/rumor_frame.png',
    'page/collection/icon_unknown.png',
    'page/collection/detail_line.png',
    'page/collection/bg_frame.png',
    // Memoria Archive & Memoria Detail Popup
    'page/collection/memoria_notopen_bg.png',
    'page/memoria/btn_memoria_l.png',
    'page/memoria/btn_memoria_m.png',
    'page/memoria/btn_memoria_s.png',
    'page/memoria/memoria_headerpanel_l.png',
    'page/memoria/memoria_pop_title.png',
    'page/memoria/memoria_pop_skill.png',
    'page/memoria/memoria_pop_ability.png',
    'page/memoria/memoria_limitbrake_frame.png',
    'page/memoria/memoria_limitbreak_on.png',
    'page/memoria/memoria_compose_guage_wrap.png',
    'page/memoria/memoria_compose_guage.png',
];

function readJson(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function ensureDir(dirPath) {
    fs.mkdirSync(dirPath, { recursive: true });
}

function listFilesSet(dirPath) {
    if (!fs.existsSync(dirPath)) return new Set();
    return new Set(fs.readdirSync(dirPath));
}

function copyUiSprites() {
    let copied = 0;
    const missing = [];
    for (const rel of UI_SPRITES) {
        let src = null;
        let srcName = null;
        for (const base of IMG_WEB_SOURCES) {
            const candidate = path.join(base, rel);
            if (fs.existsSync(candidate)) {
                src = candidate;
                srcName = path.relative(PARENT, base);
                break;
            }
        }
        if (!src) {
            missing.push(rel);
            continue;
        }
        const dest = path.join(OUTPUT_IMG_DIR, rel);
        ensureDir(path.dirname(dest));
        fs.copyFileSync(src, dest);
        copied++;
        console.log(`  [sprite] ${rel}  <-  ${srcName}`);
    }
    if (missing.length) {
        console.warn(`  [WARN] Missing sprites (${missing.length}):`, missing.join(', '));
    }
    console.log(`Copied ${copied}/${UI_SPRITES.length} Archive UI sprites.`);
}

function buildDoppelCatalog() {
    const masterList = readJson(path.join(PH_MASTER_DIR, 'doppel.json'))
        || readJson(path.join(CONNECT_DIR, 'doppelList.json'));
    if (!Array.isArray(masterList)) {
        throw new Error('Could not read master/doppel.json or connect/doppelList.json');
    }

    const enList = readJson(path.join(EN_DATA_DIR, 'doppelList.json'), []);
    const enById = new Map();
    for (const d of enList) {
        if (d && d.id != null) enById.set(Number(d.id), d);
    }

    const mareFiles = listFilesSet(path.join(MARE_IMG_NATIVE, 'doppel_w'));
    const out = [];
    let skippedNoImg = 0;

    for (const d of masterList) {
        if (!d || !d.archive) continue;
        const id = Number(d.id);
        const hasS = mareFiles.size === 0 || mareFiles.has(`doppel_${id}_s.png`);
        const hasL = mareFiles.size === 0 || mareFiles.has(`doppel_${id}_l.png`);
        const hasC = mareFiles.size === 0 || mareFiles.has(`doppel_${id}_c.png`);
        if (!hasS || !hasL || !hasC) {
            skippedNoImg++;
            console.warn(`  [doppel] Missing image(s) for id=${id} (s:${hasS}, l:${hasL}, c:${hasC})`);
            continue;
        }
        const en = enById.get(id);
        out.push({
            id,
            name: (en && en.name) || d.name || '',
            title: (en && en.title) || d.title || '',
            description: (en && en.description) || d.description || '',
            designer: (en && en.designer) || d.designer || '',
        });
    }

    out.sort((a, b) => a.id - b.id);
    fs.writeFileSync(OUTPUT_DOPPEL, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log(`Built ${path.relative(REPO, OUTPUT_DOPPEL)}: ${out.length} doppels (skipped ${skippedNoImg} missing assets).`);
}

function buildEnemyCatalog() {
    const masterList = readJson(path.join(PH_MASTER_DIR, 'enemy.json'))
        || readJson(path.join(CONNECT_DIR, 'enemyList.json'));
    if (!Array.isArray(masterList)) {
        throw new Error('Could not read master/enemy.json or connect/enemyList.json');
    }

    const mareFiles = listFilesSet(path.join(MARE_IMG_NATIVE, 'enemy_w'));
    const enFiles = listFilesSet(path.join(EN_DOWNLOAD_IMG_NATIVE, 'enemy_w'));

    const out = [];
    let skippedNoImg = 0;
    let enImgCount = 0;

    for (const e of masterList) {
        if (!e || e.enemyId == null) continue;
        const enemyId = Number(e.enemyId);
        const enemyNo = Number(e.enemyNo);
        const hasS = mareFiles.size === 0 || mareFiles.has(`enemy_${enemyNo}_s.png`);
        const hasL = mareFiles.size === 0 || mareFiles.has(`enemy_${enemyNo}_l.png`);
        const hasC = mareFiles.size === 0 || mareFiles.has(`enemy_${enemyNo}_c.png`);
        if (!hasS || !hasL || !hasC) {
            skippedNoImg++;
            console.warn(`  [enemy] Missing image(s) for enemyId=${enemyId} enemyNo=${enemyNo} (s:${hasS}, l:${hasL}, c:${hasC})`);
            continue;
        }
        const enNameImg = enFiles.has(`enemy_${enemyNo}_c.png`);
        if (enNameImg) enImgCount++;
        const entry = {
            enemyId,
            enemyNo,
            type: Number(e.type) || 1,
            name: e.name || '',
            description: e.description || '',
            designer: e.designer || '',
        };
        if (e.title) entry.title = e.title;
        if (enNameImg) entry.enNameImg = true;
        out.push(entry);
    }

    out.sort((a, b) => a.enemyId - b.enemyId);
    fs.writeFileSync(OUTPUT_ENEMY, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log(`Built ${path.relative(REPO, OUTPUT_ENEMY)}: ${out.length} enemies (${enImgCount} EN title images, skipped ${skippedNoImg} missing assets).`);
}

function buildMemoriaCatalog() {
    // Load master piece records from master/piece/*.json
    const pieceDir = path.join(PH_MASTER_DIR, 'piece');
    const masterById = new Map();
    if (fs.existsSync(pieceDir)) {
        for (const file of fs.readdirSync(pieceDir)) {
            if (!file.endsWith('.json')) continue;
            const arr = readJson(path.join(pieceDir, file), []);
            for (const p of arr) {
                if (p && p.pieceId != null) masterById.set(Number(p.pieceId), p);
            }
        }
    }

    // Check connect/pieceList.json as the exact collection ordering / membership reference
    const connectList = readJson(path.join(CONNECT_DIR, 'pieceList.json'), []);
    console.log(`  [memoria] master pieces: ${masterById.size}, connect/pieceList: ${connectList.length}`);

    const sourceList = connectList.length > 0
        ? connectList.map((cp) => masterById.get(Number(cp.pieceId)) || cp)
        : Array.from(masterById.values());

    // Add any master pieces missing from connectList? Let's report count first.
    const connectIds = new Set(connectList.map((p) => Number(p.pieceId)));
    const extraMaster = [];
    for (const [id, p] of masterById) {
        if (connectIds.size > 0 && !connectIds.has(id)) extraMaster.push(p);
    }
    if (extraMaster.length > 0) {
        console.log(`  [memoria] ${extraMaster.length} pieces in master/piece/ not in connect/pieceList:`, extraMaster.slice(0, 10).map((p) => `${p.pieceId}(${p.pieceKind || p.pieceType})`).join(', '));
    }

    const enPieceList = readJson(path.join(EN_DATA_DIR, 'pieceList.json'), []);
    const enPieceById = new Map();
    for (const p of enPieceList) {
        if (p && p.pieceId != null) enPieceById.set(Number(p.pieceId), p);
    }

    const enSkillMap = readJson(path.join(EN_DATA_DIR, 'pieceSkillMap.json'), {});
    const enCharaList = readJson(path.join(EN_DATA_DIR, 'charaList.json'), []);
    const enCharaNameById = new Map();
    for (const c of enCharaList) {
        if (c && c.id != null && c.name) enCharaNameById.set(Number(c.id), c.name);
    }

    const mareMemFiles = listFilesSet(path.join(MARE_IMG_NATIVE, 'memoria'));
    const mareArtFiles = listFilesSet(path.join(MARE_IMG_NATIVE, 'art'));
    const enMemFiles = listFilesSet(path.join(EN_DOWNLOAD_IMG_NATIVE, 'memoria'));

    const out = [];
    let enTextCount = 0;
    let enSkillCount = 0;
    let enImgCount = 0;
    let skippedNoImg = 0;
    let missingSkillIcons = 0;

    for (const p of sourceList) {
        if (!p || p.pieceId == null) continue;
        const pieceId = Number(p.pieceId);
        const hasS = mareMemFiles.size === 0 || mareMemFiles.has(`memoria_${pieceId}_s.png`);
        const hasC = mareMemFiles.size === 0 || mareMemFiles.has(`memoria_${pieceId}_c.png`);
        if (!hasS || !hasC) {
            skippedNoImg++;
            continue;
        }

        const en = enPieceById.get(pieceId);
        if (en && en.pieceName) enTextCount++;

        // In MemoriaCollection, MemoriaPopup.maxParamPopup always renders lbCount = 4 (pieceSkill2 || pieceSkill)
        const rawSkill = p.pieceSkill2 || p.pieceSkill || null;
        let skill = null;
        if (rawSkill) {
            const skillIdKey = String(rawSkill.id ?? p.skillId2 ?? p.skillId ?? '');
            const enSkill = enSkillMap[skillIdKey] || null;
            if (enSkill) enSkillCount++;
            const groupId = rawSkill.groupId != null ? Number(rawSkill.groupId) : (p.pieceSkill?.groupId != null ? Number(p.pieceSkill.groupId) : null);
            if (groupId != null && mareArtFiles.size > 0 && !mareArtFiles.has(`icon_skill_${groupId}.png`)) {
                missingSkillIcons++;
            }
            skill = {
                groupId,
                name: (enSkill && enSkill.name) || rawSkill.name || '',
                shortDescription: (enSkill && enSkill.shortDescription) || rawSkill.shortDescription || '',
            };
            if (rawSkill.intervalTurn != null) {
                skill.intervalTurn = Number(rawSkill.intervalTurn);
            }
        }

        let charaNames = null;
        if (Array.isArray(p.charaList) && p.charaList.length > 0) {
            charaNames = p.charaList.map((c) => {
                const cid = Number(c.charaId);
                return enCharaNameById.get(cid) || c.name || '';
            }).filter(Boolean);
        }

        const enCardImg = enMemFiles.has(`memoria_${pieceId}_c.png`);
        if (enCardImg) enImgCount++;

        const entry = {
            pieceId,
            pieceType: p.pieceType || 'ABILITY',
            rank: p.rank || 'RANK_1',
            pieceName: (en && en.pieceName) || p.pieceName || '',
            attributeId: p.attributeId || 'ALL',
            hp: Number(p.hp) || 0,
            attack: Number(p.attack) || 0,
            defense: Number(p.defense) || 0,
            description: (en && en.description) || p.description || '',
            illustrator: (en && en.illustrator) || p.illustrator || '―',
        };
        if (skill) entry.skill = skill;
        if (charaNames && charaNames.length > 0) entry.charaNames = charaNames;
        if (enCardImg) entry.enCardImg = true;
        out.push(entry);
    }

    out.sort((a, b) => a.pieceId - b.pieceId);
    fs.writeFileSync(OUTPUT_MEMORIA, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log(
        `Built ${path.relative(REPO, OUTPUT_MEMORIA)}: ${out.length} memoria `
        + `(${enTextCount} EN names, ${enSkillCount} EN skills, ${enImgCount} EN card images, `
        + `skipped ${skippedNoImg} missing assets, missing skill icons: ${missingSkillIcons}).`
    );
}

function main() {
    console.log('=== Copying Archive UI sprites ===');
    copyUiSprites();
    console.log('\n=== Building Archive catalogs ===');
    buildDoppelCatalog();
    buildEnemyCatalog();
    buildMemoriaCatalog();
}

main();
