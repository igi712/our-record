#!/usr/bin/env node
/**
 * Build Items catalog (assets/itemCatalog.json) and bundle required Items UI
 * image_web sprites into magica/resource/image_web/ (prioritizing EN overlays
 * over JP assets).
 *
 * Heavy on-demand assets (image_native/gift/*, image_native/chara/*_h.png, and
 * page/collection/sticker/*) are NOT copied into git — they are resolved at
 * runtime via resolveImageNativeBase() and EN/NA/PH fallback URLs.
 *
 * Requires local sibling directories under ../ (connect, assets/totentanz,
 * assets/MagiRecoStatic, puella-historia-server-split).
 *
 * Usage:
 *   node scripts/build-item-catalog.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const CONNECT_DIR = path.join(PARENT, 'connect');
const PH_MASTER_DIR = path.join(PARENT, 'puella-historia-server-split', 'master');
const PH_MASTER_CHARA_DIR = path.join(PH_MASTER_DIR, 'chara');
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');

const IMG_WEB_SOURCES = [
    path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web'),
    path.join(PARENT, 'assets', 'MagiRecoStatic', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'todestrieb-na', 'docs', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'puella-historia', 'magica', 'resource', 'image_web'),
];

const NA_STICKER_DIR = path.join(
    PARENT,
    'assets',
    'MagiRecoStatic',
    'magica',
    'resource',
    'image_web',
    'page',
    'collection',
    'sticker'
);
const EN_STICKER_DIR = path.join(
    PARENT,
    'assets',
    'totentanz',
    'en-image_web',
    'magica',
    'resource',
    'image_web',
    'page',
    'collection',
    'sticker'
);
const PH_STICKER_DIR = path.join(
    REPO,
    'assets',
    'puella-historia',
    'magica',
    'resource',
    'image_web',
    'page',
    'collection',
    'sticker'
);

const MARE_GIFT_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'image_native', 'gift');
const MARE_CHARA_DIR = path.join(REPO, 'assets', 'ma-re-data', 'resource', 'image_native', 'chara');

const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');
const OUTPUT_CATALOG = path.join(REPO, 'assets', 'itemCatalog.json');

const ITEM_UI_SPRITES = [
    'page/item/itemlist_geminfo.png',
    'page/item/tag_cristal.png',
    'page/item/arrow.png',
    'page/item/partition.png',
    'page/collection/stickerDetail/btn_camera.png',
    'page/collection/stickerDetail/main_text_frame.png',
    'page/collection/stickerDetail/sticker_frame.png',
    'page/collection/stickerDetail/text_headmark.png',
    'item/main/destiny_crystal.png',
    'item/main/prism.png',
    'item/main/compose_item_fire.png',
    'item/main/compose_item_fire_p.png',
    'item/main/compose_item_fire_pp.png',
    'item/main/compose_item_water.png',
    'item/main/compose_item_water_p.png',
    'item/main/compose_item_water_pp.png',
    'item/main/compose_item_timber.png',
    'item/main/compose_item_timber_p.png',
    'item/main/compose_item_timber_pp.png',
    'item/main/compose_item_light.png',
    'item/main/compose_item_light_p.png',
    'item/main/compose_item_light_pp.png',
    'item/main/compose_item_dark.png',
    'item/main/compose_item_dark_p.png',
    'item/main/compose_item_dark_pp.png',
    'item/main/compose_item_all.png',
    'item/main/compose_item_all_p.png',
    'item/main/compose_item_all_pp.png',
    'item/main/compose_item_life.png',
    'item/main/compose_item_power.png',
    'item/main/compose_item_protect.png',
];

const EN_COMPOSE_NAMES = {
    COMPOSE_ITEM_FIRE: 'Flame Gem',
    COMPOSE_ITEM_FIRE_P: 'Flame Gem +',
    COMPOSE_ITEM_FIRE_PP: 'Flame Gem ++',
    COMPOSE_ITEM_WATER: 'Aqua Gem',
    COMPOSE_ITEM_WATER_P: 'Aqua Gem +',
    COMPOSE_ITEM_WATER_PP: 'Aqua Gem ++',
    COMPOSE_ITEM_TIMBER: 'Forest Gem',
    COMPOSE_ITEM_TIMBER_P: 'Forest Gem +',
    COMPOSE_ITEM_TIMBER_PP: 'Forest Gem ++',
    COMPOSE_ITEM_LIGHT: 'Light Gem',
    COMPOSE_ITEM_LIGHT_P: 'Light Gem +',
    COMPOSE_ITEM_LIGHT_PP: 'Light Gem ++',
    COMPOSE_ITEM_DARK: 'Dark Gem',
    COMPOSE_ITEM_DARK_P: 'Dark Gem +',
    COMPOSE_ITEM_DARK_PP: 'Dark Gem ++',
    COMPOSE_ITEM_ALL: 'Master Gem',
    COMPOSE_ITEM_ALL_P: 'Master Gem +',
    COMPOSE_ITEM_ALL_PP: 'Master Gem ++',
    COMPOSE_ITEM_LIFE: 'Life Gem',
    COMPOSE_ITEM_POWER: 'Power Gem',
    COMPOSE_ITEM_PROTECT: 'Protection Gem',
};

function readJson(filePath, fallback = null) {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
}

function listFilesSet(dirPath) {
    if (!fs.existsSync(dirPath)) return new Set();
    return new Set(fs.readdirSync(dirPath));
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

function getComposeSortScore(itemCode) {
    let score = 1;
    if (itemCode.includes('COMPOSE_ITEM_FIRE')) score = -60;
    else if (itemCode.includes('COMPOSE_ITEM_WATER')) score = -50;
    else if (itemCode.includes('COMPOSE_ITEM_TIMBER')) score = -40;
    else if (itemCode.includes('COMPOSE_ITEM_LIGHT')) score = -30;
    else if (itemCode.includes('COMPOSE_ITEM_DARK')) score = -20;
    else if (itemCode.includes('COMPOSE_ITEM_ALL')) score = -10;
    if (score < 0) {
        if (itemCode.includes('_PP')) score += 2;
        else if (itemCode.includes('_P')) score += 1;
    }
    return score;
}

function resolveDefaultRank(charaId, connectCharaMap, masterCharaDir) {
    // Prefer official master chara defaultCard.rank when available
    const masterFile = path.join(masterCharaDir, `${charaId}.json`);
    const master = readJson(masterFile);
    if (master?.defaultCard?.rank) return master.defaultCard.rank;

    // Fallback to lowest cardId digit in connect/charaList.json
    const c = connectCharaMap.get(Number(charaId));
    if (c && Array.isArray(c.cardList) && c.cardList.length > 0) {
        const minCardId = Math.min(...c.cardList.map((entry) => Number(entry.cardId) || 99999));
        const star = minCardId % 10;
        if (star >= 1 && star <= 5) return `RANK_${star}`;
    }
    return 'RANK_4';
}

function main() {
    const masterItems = readJson(path.join(PH_MASTER_DIR, 'item.json'));
    const connectItems = Array.isArray(masterItems) ? masterItems : readJson(path.join(CONNECT_DIR, 'itemList.json'));
    const connectGifts = readJson(path.join(CONNECT_DIR, 'giftList.json'));
    const connectCharas = readJson(path.join(CONNECT_DIR, 'charaList.json'), []);
    if (!Array.isArray(connectItems) || !Array.isArray(connectGifts)) {
        console.error('Error: master/item.json (or ../connect/itemList.json) and ../connect/giftList.json are required.');
        process.exit(1);
    }

    const enItemsArr = readJson(path.join(EN_DATA_DIR, 'itemList.json'), []);
    const enGiftsArr = readJson(path.join(EN_DATA_DIR, 'giftList.json'), []);
    const repoCardsArr = readJson(path.join(REPO, 'assets', 'charaCards.json'), []);

    const enItemsMap = new Map(enItemsArr.map((x) => [x.itemCode, x]));
    const enGiftsMap = new Map(enGiftsArr.map((x) => [Number(x.id), x]));
    const connectCharaMap = new Map(connectCharas.map((x) => [Number(x.charaId), x]));

    const giftFiles = listFilesSet(MARE_GIFT_DIR);
    const charaFiles = listFilesSet(MARE_CHARA_DIR);
    const phStickerFiles = listFilesSet(PH_STICKER_DIR);
    const naStickerFiles = listFilesSet(NA_STICKER_DIR);
    const enStickerFiles = listFilesSet(EN_STICKER_DIR);

    // 1. Copy required small UI sprites
    const copiedSprites = new Set();
    const missingSprites = [];
    for (const rel of ITEM_UI_SPRITES) {
        if (!copyImageWeb(rel, copiedSprites)) {
            missingSprites.push(rel);
        }
    }

    // 2. COMPOSE items (Materials tab, first section)
    const composeItems = connectItems
        .filter((it) => it.itemType === 'COMPOSE' || String(it.itemCode || '').startsWith('COMPOSE_ITEM_'))
        .sort((a, b) => {
            const diff = getComposeSortScore(a.itemCode) - getComposeSortScore(b.itemCode);
            return diff !== 0 ? diff : a.itemCode.localeCompare(b.itemCode);
        })
        .map((it) => {
            const en = enItemsMap.get(it.itemCode);
            const codeLower = it.itemCode.toLowerCase();
            copyImageWeb(`item/main/${codeLower}.png`, copiedSprites);
            return {
                itemCode: it.itemCode,
                name: EN_COMPOSE_NAMES[it.itemCode] || en?.name || it.name,
                imagePath: codeLower,
            };
        });

    // 3. Gifts (Materials tab, second section — Awakening/Magia/Spirit Enhancement materials)
    const gifts = connectGifts
        .filter((g) => {
            const id = Number(g.id);
            if (!Number.isFinite(id) || id <= 0) return false;
            // Filter to gifts that actually have an icon in image_native/gift/
            return giftFiles.size === 0 || giftFiles.has(`item_gift_${id}.png`);
        })
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((g) => {
            const id = Number(g.id);
            const en = enGiftsMap.get(id);
            return {
                giftId: id,
                name: en?.name || g.name,
                imagePath: `item_gift_${id}`,
            };
        });

    // 4. Destiny Gems (from repo charaCards.json, sorted by charaId)
    const gems = repoCardsArr
        .filter((c) => {
            const id = Number(c.charaId);
            if (!Number.isFinite(id) || id <= 0) return false;
            return charaFiles.size === 0 || charaFiles.has(`chara_${id}_h.png`);
        })
        .sort((a, b) => Number(a.charaId) - Number(b.charaId))
        .map((c) => {
            const id = Number(c.charaId);
            const defaultRank = resolveDefaultRank(id, connectCharaMap, PH_MASTER_CHARA_DIR);
            const entry = {
                charaId: id,
                name: c.name,
                defaultRank,
                revision: Number.isFinite(Number(c.revision)) ? Number(c.revision) : 3,
            };
            if (c.title) entry.title = c.title;
            return entry;
        });

    // 5. Magical Girl Stickers (from connect/itemList.json where itemCode includes _STICKER_)
    const stickers = connectItems
        .filter((it) => {
            const code = String(it.itemCode || '');
            if (!code.includes('_STICKER_')) return false;
            const lower = code.toLowerCase();
            return phStickerFiles.has(`${lower}_s.png`) || naStickerFiles.has(`${lower}_s.png`) || enStickerFiles.has(`${lower}_s.png`);
        })
        .sort((a, b) => {
            const sa = Number(a.sortKey ?? -1);
            const sb = Number(b.sortKey ?? -1);
            if (sa !== sb) return sa - sb;
            return String(a.itemCode).localeCompare(String(b.itemCode));
        })
        .map((it) => {
            const code = String(it.itemCode);
            const lower = code.toLowerCase();
            const en = enItemsMap.get(code);
            const rawParam = String(en?.parameter || it.parameter || '');
            const parts = rawParam.split(',');
            const number = (parts[0] || '').trim();
            let live2dPlace = (parts[1] || '').trim();
            if (live2dPlace === 'なし') live2dPlace = 'Nowhere';

            // Extract 4-digit charaId from suffix like *_STICKER_100100 -> 1001 (for Camera shortcut)
            const idMatch = code.match(/_STICKER_(\d{4})\d{2}$/);
            const charaId = idMatch ? Number(idMatch[1]) : null;

            const entry = {
                itemCode: code,
                imagePath: lower,
                name: en?.name || it.name || code,
                description: en?.description || it.description || '',
                shortDescription: en?.shortDescription || it.shortDescription || '',
                number,
                live2d: live2dPlace,
                hasLarge: phStickerFiles.has(`${lower}_l.png`) || naStickerFiles.has(`${lower}_l.png`) || enStickerFiles.has(`${lower}_l.png`),
            };
            if (charaId) entry.charaId = charaId;
            if (enStickerFiles.has(`${lower}_s.png`) || enStickerFiles.has(`${lower}_l.png`)) entry.en = true;
            if (naStickerFiles.has(`${lower}_s.png`) || naStickerFiles.has(`${lower}_l.png`)) entry.na = true;
            return entry;
        });

    const catalog = {
        prism: {
            name: enItemsMap.get('PRISM')?.name || 'Magia Chip',
            description: 'Can be exchanged for Destiny Gems and Magical Girls.',
        },
        crystal: {
            name: enItemsMap.get('DESTINY_CRYSTAL')?.name || 'Destiny Crystal',
            description: 'Collect 5 to exchange for a ★4 Magical Girl.',
        },
        composeItems,
        gifts,
        gems,
        stickers,
    };

    fs.writeFileSync(OUTPUT_CATALOG, JSON.stringify(catalog, null, 2) + '\n', 'utf8');

    console.log(`Built ${path.relative(REPO, OUTPUT_CATALOG)}:`);
    console.log(`  composeItems: ${composeItems.length}`);
    console.log(`  gifts:        ${gifts.length}`);
    console.log(`  gems:         ${gems.length}`);
    console.log(`  stickers:     ${stickers.length} (EN img: ${stickers.filter((s) => s.en).length}, NA img: ${stickers.filter((s) => s.na).length})`);
    console.log(`  UI sprites copied: ${copiedSprites.size}`);
    if (missingSprites.length) {
        console.warn('  Missing UI sprites:', missingSprites);
    }
}

main();
