// scripts/build-formation-catalog.js — Builds assets/formationCatalog.json from local master & EN translation data.

const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const MASTER_PATH = path.resolve(REPO_ROOT, '../puella-historia-server-split/master/formationSheet.json');
const EN_SHEETS_PATH = path.resolve(REPO_ROOT, '../assets/totentanz/en-data/formationSheetList.json');
const EN_SKILLS_PATH = path.resolve(REPO_ROOT, '../assets/totentanz/en-data/placeSkillMap.json');
const OUT_PATH = path.resolve(REPO_ROOT, 'assets/formationCatalog.json');

function readJson(filePath, fallback = null) {
    try {
        return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    } catch {
        return fallback;
    }
}

function tierFromValue(val) {
    const n = Number(val) || 0;
    if (n >= 200) return 3;
    if (n >= 150) return 2;
    return 1;
}

function deriveLegacyIcons(skill) {
    if (!skill || skill.id === 2 || !skill.groupId) return [];
    const icons = [];
    for (const k of ['art1', 'art2', 'art3']) {
        const art = skill[k];
        if (!art) continue;
        const code = String(art.effectCode || '');
        const tier = tierFromValue(art.effectValue);
        if (code === 'FORMATION_ATTACK_UP') icons.push(`attack_up${tier}`);
        else if (code === 'FORMATION_ATTACK_DOWN') icons.push('attack_down1');
        else if (code === 'FORMATION_DEFENSE_UP') icons.push(`defense_up${tier}`);
    }
    return icons;
}

function main() {
    if (!fs.existsSync(MASTER_PATH)) {
        console.error('Missing master formationSheet.json:', MASTER_PATH);
        process.exit(1);
    }
    const master = readJson(MASTER_PATH, []);
    const enSheetsRaw = readJson(EN_SHEETS_PATH, []);
    const enSkills = readJson(EN_SKILLS_PATH, {});

    const enSheetMap = new Map();
    for (const s of enSheetsRaw) {
        if (s && s.id != null) enSheetMap.set(Number(s.id), s);
    }

    const catalog = [];
    for (const raw of master) {
        const id = Number(raw.id);
        if (!Number.isFinite(id)) continue;
        const enSheet = enSheetMap.get(id);
        const posArr = [];
        const places = {};

        for (let pos = 1; pos <= 9; pos++) {
            const skillId = raw[`placeSkillId${pos}`];
            const skill = raw[`placeSkill${pos}`];
            if (skillId == null && !skill) continue;
            posArr.push(pos);

            const sid = Number(skill?.id ?? skillId ?? 2);
            const isDummy = sid === 2 || !skill?.groupId;
            if (!isDummy && skill) {
                const enSk = enSkills[String(sid)];
                places[String(pos)] = {
                    skillId: sid,
                    groupId: Number(skill.groupId) || 0,
                    viewAttributeId: String(skill.viewAttributeId || 'ALL'),
                    shortDescription: (enSk && enSk.shortDescription) ? enSk.shortDescription : (skill.shortDescription || ''),
                    legacyIcons: deriveLegacyIcons(skill),
                };
            }
        }

        catalog.push({
            id,
            name: (enSheet && enSheet.name) ? enSheet.name : (raw.name || `Formation ${id}`),
            description: (enSheet && enSheet.description) ? enSheet.description : (raw.description || ''),
            sheetType: Number(raw.sheetType) || 0,
            posArr,
            places,
        });
    }

    catalog.sort((a, b) => a.id - b.id);
    fs.writeFileSync(OUT_PATH, JSON.stringify(catalog, null, 2) + '\n', 'utf8');
    console.log(`Wrote ${catalog.length} formation sheets to ${path.relative(REPO_ROOT, OUT_PATH)}`);
}

main();
