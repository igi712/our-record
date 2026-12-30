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
const MARE_MOVIE_CHAR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'movie', 'char');
const NA_MAGIREPO_IMG_DIR = path.join(
    PARENT,
    'assets',
    'MagiRecoStatic',
    'magica',
    'resource',
    'image_web',
    'page',
    'collection',
    'magirepo',
    'img'
);
const PH_MAGIREPO_IMG_DIR = path.join(
    REPO,
    'assets',
    'puella-historia',
    'magica',
    'resource',
    'image_web',
    'page',
    'collection',
    'magirepo',
    'img'
);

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
const OUTPUT_CHARA_DETAIL = path.join(REPO, 'assets', 'charaDetailCatalog.json');
const OUTPUT_MAGIREPO = path.join(REPO, 'assets', 'magiRepoCatalog.json');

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
    // Character Detail & Unit Detail Overlay
    'page/chara/chara_sheet.png',
    'page/chara/tree/bg_skill.png',
    'page/chara/tree/bg_ability.png',
    'common/chara/command_blast.png',
    'common/chara/command_blast_h.png',
    'common/chara/command_blast_v.png',
    'common/chara/command_range_s.png',
    'common/chara/bg_disc_accele.png',
    'common/chara/bg_disc_blast.png',
    'common/chara/bg_disc_charge.png',
    'common/chara/disc_accele_text.png',
    'common/chara/disc_blast_h_text.png',
    'common/chara/disc_blast_v_text.png',
    'common/chara/disc_range_s_text.png',
    'common/chara/disc_range_b_text.png',
    'common/chara/disc_charge_text.png',
    'common/chara/frame_live2d_select.png',
    'common/chara/icon_doppel_null.png',
    'common/btn/btn_m_pink.png',
    'common/btn/btn_m_selected.png',
    // MagiRepo UI chrome
    'page/collection/magirepo/common/bg_story.png',
    'page/collection/magirepo/common/btn_next.png',
    'page/collection/magirepo/common/btn_prev.png',
    'page/collection/magirepo/common/btn_story.png',
    'page/collection/magirepo/common/chara_l.png',
    'page/collection/magirepo/common/chara_r.png',
    'page/collection/magirepo/common/header_chara.png',
    'page/collection/magirepo/common/loading.png',
    'page/collection/magirepo/common/num_0.png',
    'page/collection/magirepo/common/num_1.png',
    'page/collection/magirepo/common/num_2.png',
    'page/collection/magirepo/common/num_3.png',
    'page/collection/magirepo/common/num_4.png',
    'page/collection/magirepo/common/num_5.png',
    'page/collection/magirepo/common/num_6.png',
    'page/collection/magirepo/common/num_7.png',
    'page/collection/magirepo/common/num_8.png',
    'page/collection/magirepo/common/num_9.png',
    'page/collection/magirepo/common/num_sharp.png',
    'page/collection/magirepo/common/tag_part1.png',
    'page/collection/magirepo/common/tag_part2.png',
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

        const computeEffectTypes = (raw) => {
            if (!raw) return ['ETC'];
            const tags = [];
            for (let i = 1; raw[`art${i}`]; i++) {
                const vc = raw[`art${i}`].verbCode;
                let tag;
                switch (vc) {
                    case 'HEAL':
                    case 'RESURRECT':
                    case 'REVOKE':
                        tag = 'HEAL';
                        break;
                    case 'BUFF':
                    case 'BUFF_DYING':
                    case 'BUFF_HPMAX':
                    case 'BUFF_PARTY_DIE':
                    case 'BUFF_DIE':
                        tag = 'BUFF';
                        break;
                    case 'DEBUFF':
                    case 'DEBUFF_DIE':
                        tag = 'ANTI';
                        break;
                    case 'CONDITION_GOOD':
                    case 'IGNORE':
                    case 'ENCHANT':
                        tag = 'EFFECT';
                        break;
                    case 'CONDITION_BAD':
                        tag = 'BADSTATUS';
                        break;
                    default:
                        tag = 'ETC';
                        break;
                }
                if (pieceId === 1147 || pieceId === 1148) tag = 'ETC';
                if (tag && !tags.includes(tag)) tags.push(tag);
            }
            return tags.length > 0 ? tags : ['ETC'];
        };

        const buildSkillObj = (raw, fallbackId, countEn) => {
            if (!raw) return null;
            const skillIdKey = String(raw.id ?? fallbackId ?? '');
            const enSkill = enSkillMap[skillIdKey] || null;
            if (countEn && enSkill) enSkillCount++;
            const groupId = raw.groupId != null ? Number(raw.groupId) : (p.pieceSkill?.groupId != null ? Number(p.pieceSkill.groupId) : null);
            if (countEn && groupId != null && mareArtFiles.size > 0 && !mareArtFiles.has(`icon_skill_${groupId}.png`)) {
                missingSkillIcons++;
            }
            const obj = {
                groupId,
                name: (enSkill && enSkill.name) || raw.name || '',
                shortDescription: (enSkill && enSkill.shortDescription) || raw.shortDescription || '',
                effectTypes: computeEffectTypes(raw),
            };
            if (raw.intervalTurn != null) {
                obj.intervalTurn = Number(raw.intervalTurn);
            }
            return obj;
        };

        // `skill` is MLB skill (pieceSkill2 || pieceSkill) for MemoriaCollection compatibility;
        // `baseSkill` is lb 0..3 skill (pieceSkill) whenever it exists and differs from `skill`.
        const rawMlbSkill = p.pieceSkill2 || p.pieceSkill || null;
        const skill = buildSkillObj(rawMlbSkill, p.skillId2 ?? p.skillId, true);
        const rawBaseSkill = (p.pieceSkill && p.pieceSkill2 && p.pieceSkill !== p.pieceSkill2) ? p.pieceSkill : null;
        const baseSkill = buildSkillObj(rawBaseSkill, p.skillId, false);

        let charaIds = null;
        let charaNames = null;
        if (Array.isArray(p.charaList) && p.charaList.length > 0) {
            charaIds = p.charaList.map((c) => Number(c.charaId)).filter(Number.isFinite);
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
        if (p.pieceKind && p.pieceKind !== 'NORMAL') entry.pieceKind = p.pieceKind;
        if (skill) entry.skill = skill;
        if (baseSkill) entry.baseSkill = baseSkill;
        if (charaIds && charaIds.length > 0) entry.charaIds = charaIds;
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

const MAX_LV_BY_RANK = {
    RANK_1: 40,
    RANK_2: 50,
    RANK_3: 60,
    RANK_4: 80,
    RANK_5: 100,
};

const MAX_GROWTH_BY_RANK = {
    RANK_1: 2.0,
    RANK_2: 2.2,
    RANK_3: 2.4,
    RANK_4: 2.6,
    RANK_5: 3.0,
};

const GROWTH_TYPE_MULT = {
    BALANCE: { atk: 1.0, def: 1.0, hp: 1.0 },
    ATTACK: { atk: 1.03, def: 0.97, hp: 0.98 },
    DEFENSE: { atk: 0.98, def: 1.05, hp: 0.97 },
    HP: { atk: 0.97, def: 0.98, hp: 1.04 },
    ATKDEF: { atk: 1.02, def: 1.01, hp: 0.99 },
    ATKHP: { atk: 1.01, def: 0.99, hp: 1.02 },
    DEFHP: { atk: 0.99, def: 1.02, hp: 1.01 },
};

function computeMaxCardStats(card) {
    const rank = card.rank || 'RANK_4';
    const k = MAX_GROWTH_BY_RANK[rank] ?? 1;
    const m = GROWTH_TYPE_MULT[card.growthType] || GROWTH_TYPE_MULT.BALANCE;
    const baseAtk = Number(card.attack) || 0;
    const baseDef = Number(card.defense) || 0;
    const baseHp = Number(card.hp) || 0;
    return {
        maxLevel: MAX_LV_BY_RANK[rank] ?? 80,
        hp: (baseHp + baseHp * k * m.hp) | 0,
        attack: (baseAtk + baseAtk * k * m.atk) | 0,
        defense: (baseDef + baseDef * k * m.def) | 0,
    };
}

function buildCharaDetailCatalog() {
    const charaDir = path.join(PH_MASTER_DIR, 'chara');
    const cardDir = path.join(PH_MASTER_DIR, 'card');
    const enhDir = path.join(PH_MASTER_DIR, 'charaEnhancementCell');

    if (!fs.existsSync(charaDir) || !fs.existsSync(cardDir)) {
        throw new Error('Missing master/chara or master/card directories');
    }

    const masterCardsById = new Map();
    for (const file of fs.readdirSync(cardDir)) {
        if (!file.endsWith('.json')) continue;
        const arr = readJson(path.join(cardDir, file), []);
        for (const c of arr) {
            if (c && c.cardId != null) masterCardsById.set(Number(c.cardId), c);
        }
    }

    const enhanceSkillsByGroup = new Map();
    if (fs.existsSync(enhDir)) {
        for (const file of fs.readdirSync(enhDir)) {
            if (!file.endsWith('.json')) continue;
            const arr = readJson(path.join(enhDir, file), []);
            for (const cell of arr) {
                if (!cell || cell.groupId == null) continue;
                if ((cell.enhancementType === 'SKILL' || cell.enhancementType === 'ABILITY') && cell.emotionSkill) {
                    const gid = Number(cell.groupId);
                    if (!enhanceSkillsByGroup.has(gid)) enhanceSkillsByGroup.set(gid, []);
                    enhanceSkillsByGroup.get(gid).push(cell.emotionSkill);
                }
            }
        }
    }

    const enCharaList = readJson(path.join(EN_DATA_DIR, 'charaList.json'), []);
    const enCharaById = new Map(enCharaList.filter((c) => c && c.id != null).map((c) => [Number(c.id), c]));

    const enCardList = readJson(path.join(EN_DATA_DIR, 'cardList.json'), []);
    const enCardById = new Map(enCardList.filter((c) => c && c.cardId != null).map((c) => [Number(c.cardId), c]));

    const enCardSkillMap = readJson(path.join(EN_DATA_DIR, 'cardSkillMap.json'), {});
    const enCardMagiaMap = readJson(path.join(EN_DATA_DIR, 'cardMagiaMap.json'), {});
    const enDoppelMagiaMap = readJson(path.join(EN_DATA_DIR, 'doppelCardMagiaMap.json'), {});
    const enPieceSkillMap = readJson(path.join(EN_DATA_DIR, 'pieceSkillMap.json'), {});
    const enEmotionSkillMap = readJson(path.join(EN_DATA_DIR, 'emotionSkillMap.json'), {});

    const movieFiles = listFilesSet(MARE_MOVIE_CHAR);
    const out = {};
    let charaCount = 0;
    let movieCount = 0;

    for (const file of fs.readdirSync(charaDir)) {
        if (!file.endsWith('.json')) continue;
        const arr = readJson(path.join(charaDir, file), []);
        for (const ch of arr) {
            if (!ch || ch.id == null) continue;
            const charaId = Number(ch.id);
            const enCh = enCharaById.get(charaId);

            // Collect all rarity cards belonging to this character.
            const rawCardRefs = [];
            const seenCardIds = new Set();
            const addCard = (cardObj) => {
                if (!cardObj || cardObj.cardId == null) return;
                const cid = Number(cardObj.cardId);
                if (seenCardIds.has(cid)) return;
                seenCardIds.add(cid);
                rawCardRefs.push(masterCardsById.get(cid) || cardObj);
            };
            addCard(ch.defaultCard);
            for (let i = 1; i <= 5; i++) addCard(ch[`evolutionCard${i}`]);
            if (Array.isArray(ch.cardList)) {
                for (const ref of ch.cardList) addCard(ref?.card || { cardId: ref?.cardId });
            }

            const cards = rawCardRefs.map((card) => {
                const cardId = Number(card.cardId);
                const enCard = enCardById.get(cardId);
                const rank = card.rank || 'RANK_4';
                const rankNum = Number(String(rank).split('_')[1]) || 4;
                const stats = computeMaxCardStats(card);

                const commands = [
                    card.commandType1,
                    card.commandType2,
                    card.commandType3,
                    card.commandType4,
                    card.commandType5,
                ].filter(Boolean);

                let cardSkill = null;
                if (card.cardSkill) {
                    const skId = String(card.cardSkill.id ?? card.skillId ?? '');
                    const enSk = enCardSkillMap[skId];
                    cardSkill = {
                        groupId: Number(card.cardSkill.groupId) || null,
                        name: (enSk && enSk.name) || card.cardSkill.name || '',
                        shortDescription: (enSk && enSk.shortDescription) || card.cardSkill.shortDescription || '',
                    };
                }

                let cardMagia = null;
                if (card.cardMagia) {
                    const mgId = String(card.cardMagia.id ?? card.magiaId ?? '');
                    const enMg = enCardMagiaMap[mgId];
                    cardMagia = {
                        groupId: Number(card.cardMagia.groupId) || null,
                        name: (enMg && enMg.name) || card.cardMagia.name || '',
                        shortDescription: (enMg && enMg.shortDescription) || card.cardMagia.shortDescription || '',
                    };
                }

                let doppelCardMagia = null;
                if (card.doppelCardMagia) {
                    const dpId = String(card.doppelCardMagia.id ?? card.doppelMagiaId ?? '');
                    const enDp = enDoppelMagiaMap[dpId] || enCardMagiaMap[dpId];
                    doppelCardMagia = {
                        name: (enDp && enDp.name) || card.doppelCardMagia.name || '',
                        shortDescription: (enDp && enDp.shortDescription) || card.doppelCardMagia.shortDescription || '',
                    };
                }

                const rawEx = (Array.isArray(card.maxPieceSkillList) && card.maxPieceSkillList.length > 0)
                    ? card.maxPieceSkillList
                    : (Array.isArray(card.pieceSkillList) ? card.pieceSkillList : []);
                const exSkills = rawEx.map((ex) => {
                    const exId = String(ex.id ?? '');
                    const enEx = enPieceSkillMap[exId];
                    return {
                        groupId: Number(ex.groupId) || null,
                        name: (enEx && enEx.name) || ex.name || '',
                        shortDescription: (enEx && enEx.shortDescription) || ex.shortDescription || '',
                    };
                });

                const customizeBonus = { HP: '+0%', ATTACK: '+0%', DEFENSE: '+0%', ACCEL: '+0%', BLAST: '+0%', CHARGE: '+0%' };
                if (card.cardCustomize) {
                    for (let i = 1; i <= 6; i++) {
                        const code = card.cardCustomize[`bonusCode${i}`];
                        const num = Number(card.cardCustomize[`bonusNum${i}`]) || 0;
                        if (code && num) customizeBonus[code] = `+${num / 10}%`;
                    }
                }

                const cardEntry = {
                    cardId,
                    rank,
                    rankNum,
                    cardName: (enCard && enCard.cardName) || (enCh && enCh.name) || card.cardName || '',
                    illustrator: (enCard && enCard.illustrator) || card.illustrator || (enCh && enCh.designer) || ch.designer || '―',
                    miniCharaNo: Number(card.miniCharaNo) || Number(`${charaId}00`),
                    magiaCharaNo: Number(card.magiaCharaNo) || Number(card.miniCharaNo) || Number(`${charaId}00`),
                    maxLevel: stats.maxLevel,
                    hp: stats.hp,
                    attack: stats.attack,
                    defense: stats.defense,
                    commands,
                    customizeBonus,
                };
                if (card.doppelCharaNo) cardEntry.doppelCharaNo = Number(card.doppelCharaNo);
                if (card.doppelMagiaId) cardEntry.doppelMagiaId = Number(card.doppelMagiaId);
                if (cardSkill) cardEntry.cardSkill = cardSkill;
                if (cardMagia) cardEntry.cardMagia = cardMagia;
                if (doppelCardMagia) cardEntry.doppelCardMagia = doppelCardMagia;
                if (exSkills.length > 0) cardEntry.exSkills = exSkills;
                return cardEntry;
            }).sort((a, b) => a.rankNum - b.rankNum || a.cardId - b.cardId);

            if (cards.length === 0) continue;

            const rawEnh = ch.enhancementGroupId != null ? (enhanceSkillsByGroup.get(Number(ch.enhancementGroupId)) || []) : [];
            const seenEnhIds = new Set();
            const enhanceSkills = [];
            for (const sk of rawEnh) {
                const sid = Number(sk.id);
                if (seenEnhIds.has(sid)) continue;
                seenEnhIds.add(sid);
                const enEm = enEmotionSkillMap[String(sid)];
                enhanceSkills.push({
                    type: sk.type === 'SKILL' ? 'SKILL' : 'ABILITY',
                    groupId: Number(sk.groupId) || null,
                    name: (enEm && enEm.name) || sk.name || '',
                    shortDescription: (enEm && enEm.shortDescription) || sk.shortDescription || '',
                });
            }
            enhanceSkills.sort((a, b) => (a.type === 'SKILL' ? 0 : 1) - (b.type === 'SKILL' ? 0 : 1));

            // Faithful to native MovieSceneLayer::RegistCharaMovieList:
            // queue movie_<id>.usm followed by movie_<id>_1.usm, _2.usm, ... until the first missing index.
            const charaMovieFiles = [];
            if (movieFiles.has(`movie_${charaId}.usm`)) {
                charaMovieFiles.push(`char/movie_${charaId}.usm`);
                let seqIdx = 1;
                while (movieFiles.has(`movie_${charaId}_${seqIdx}.usm`)) {
                    charaMovieFiles.push(`char/movie_${charaId}_${seqIdx}.usm`);
                    seqIdx++;
                }
            } else if (movieFiles.has(`movie_${charaId}_1.usm`)) {
                charaMovieFiles.push(`char/movie_${charaId}_1.usm`);
            }
            if (charaMovieFiles.length > 0) movieCount++;

            const entry = {
                charaId,
                name: (enCh && enCh.name) || ch.name || '',
                kana: (enCh && enCh.kana) || ch.kana || '',
                attributeId: ch.attributeId || cards[cards.length - 1].attributeId || 'LIGHT',
                initialType: ch.initialType || 'BALANCE',
                description: (enCh && enCh.description) || ch.description || '',
                school: (enCh && enCh.school) || ch.school || '―',
                designer: (enCh && enCh.designer) || ch.designer || '―',
                voiceActor: (enCh && enCh.voiceActor) || ch.voiceActor || '―',
                cards,
            };
            if (ch.title || (enCh && enCh.title)) entry.title = (enCh && enCh.title) || ch.title;
            if (ch.doubleUnitFlg) entry.doubleUnitFlg = true;
            if (charaMovieFiles.length > 0) entry.movieFiles = charaMovieFiles;
            if (enhanceSkills.length > 0) entry.enhanceSkills = enhanceSkills;

            out[String(charaId)] = entry;
            charaCount++;
        }
    }

    const sortedOut = {};
    for (const key of Object.keys(out).sort((a, b) => Number(a) - Number(b))) {
        sortedOut[key] = out[key];
    }
    fs.writeFileSync(OUTPUT_CHARA_DETAIL, JSON.stringify(sortedOut) + '\n', 'utf8');
    const sizeKb = (fs.statSync(OUTPUT_CHARA_DETAIL).size / 1024).toFixed(1);
    console.log(`Built ${path.relative(REPO, OUTPUT_CHARA_DETAIL)}: ${charaCount} characters (${movieCount} movies, ${sizeKb} KB).`);
}

function buildMagiRepoCatalog() {
    const rawList = readJson(path.join(CONNECT_DIR, 'magiRepoList.json'), []);
    if (!Array.isArray(rawList) || rawList.length === 0) {
        throw new Error('Could not read connect/magiRepoList.json');
    }

    const naFiles = new Set();
    if (fs.existsSync(NA_MAGIREPO_IMG_DIR)) {
        for (const sub of fs.readdirSync(NA_MAGIREPO_IMG_DIR)) {
            const subPath = path.join(NA_MAGIREPO_IMG_DIR, sub);
            if (!fs.statSync(subPath).isDirectory()) continue;
            for (const f of fs.readdirSync(subPath)) {
                naFiles.add(`/${sub}/${f}`);
            }
        }
    }

    const byPart = new Map();
    for (const item of rawList) {
        if (!item || item.part == null || item.number == null || !item.imagePath) continue;
        const part = Number(item.part);
        const number = Number(item.number);
        const key = `part${part}`;
        if (!byPart.has(key)) byPart.set(key, new Map());
        const entry = { part, number, imagePath: item.imagePath };
        if (naFiles.has(item.imagePath)) entry.na = true;
        byPart.get(key).set(number, entry);
    }

    // Also include any missing numbered episodes present in puella-historia/magirepo/img (e.g. #203, #271).
    let addedExtra = 0;
    if (fs.existsSync(PH_MAGIREPO_IMG_DIR)) {
        for (const sub of fs.readdirSync(PH_MAGIREPO_IMG_DIR)) {
            const mPart = sub.match(/^part(\d+)$/);
            if (!mPart) continue;
            const part = Number(mPart[1]);
            const key = `part${part}`;
            if (!byPart.has(key)) byPart.set(key, new Map());
            const map = byPart.get(key);
            const subPath = path.join(PH_MAGIREPO_IMG_DIR, sub);
            for (const f of fs.readdirSync(subPath)) {
                const mFile = f.match(/^magirepo_\d+_(\d+)\.png$/i);
                if (!mFile) continue;
                const number = Number(mFile[1]);
                if (!map.has(number)) {
                    const imagePath = `/${sub}/${f}`;
                    const entry = { part, number, imagePath };
                    if (naFiles.has(imagePath)) entry.na = true;
                    map.set(number, entry);
                    addedExtra++;
                }
            }
        }
    }

    const out = {};
    let total = 0;
    let naCount = 0;
    for (const key of Array.from(byPart.keys()).sort()) {
        const list = Array.from(byPart.get(key).values()).sort((a, b) => a.number - b.number);
        const padLen = list.length >= 100 ? 3 : (list.length >= 10 ? 2 : 1);
        for (const ep of list) {
            ep.textNumber = String(ep.number).padStart(padLen, '0');
            if (ep.na) naCount++;
        }
        out[key] = list;
        total += list.length;
    }

    fs.writeFileSync(OUTPUT_MAGIREPO, JSON.stringify(out, null, 2) + '\n', 'utf8');
    console.log(`Built ${path.relative(REPO, OUTPUT_MAGIREPO)}: ${total} episodes (${naCount} NA EN, ${addedExtra} extra from PH).`);
}

function main() {
    console.log('=== Copying Archive UI sprites ===');
    copyUiSprites();
    console.log('\n=== Building Archive catalogs ===');
    buildDoppelCatalog();
    buildEnemyCatalog();
    buildMemoriaCatalog();
    buildCharaDetailCatalog();
    buildMagiRepoCatalog();
}

main();
