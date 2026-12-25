#!/usr/bin/env node
/**
 * Build Shop catalog (assets/shopCatalog.json) and bundle required Shop UI &
 * item/currency image_web sprites into magica/resource/image_web/ (prioritizing
 * EN overlays over JP assets).
 *
 * Requires local sibling directories under ../ (connect, assets/totentanz,
 * assets/MagiRecoStatic).
 *
 * Usage:
 *   node scripts/build-shop-catalog.js
 */

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const PARENT = path.resolve(REPO, '..');

const CONNECT_DIR = path.join(PARENT, 'connect');
const EN_DATA_DIR = path.join(PARENT, 'assets', 'totentanz', 'en-data');

const IMG_WEB_SOURCES = [
    path.join(PARENT, 'assets', 'totentanz', 'en-image_web', 'magica', 'resource', 'image_web'),
    path.join(PARENT, 'assets', 'MagiRecoStatic', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'todestrieb-na', 'docs', 'magica', 'resource', 'image_web'),
    path.join(REPO, 'assets', 'puella-historia', 'magica', 'resource', 'image_web'),
];

const OUTPUT_IMG_DIR = path.join(REPO, 'magica', 'resource', 'image_web');
const OUTPUT_CATALOG = path.join(REPO, 'assets', 'shopCatalog.json');

// Active snapshot cutoff in connect/shopList.json (final live month, 2024/07).
const ACTIVE_END_CUTOFF = '2024/07/01';

// Official/clean EN shop tab names (fullwidth '＠' creates a 2-line tab break, stripped in header).
const EN_SHOP_NAMES = {
    793: 'Coordinator Coin＠(Yellow-Green)',
    247: 'Magia Stones＠(Paid)',
    1: 'Magia Stones',
    2: 'Mirrors Coins',
    3: 'Support Points',
    72: 'Daily Coins',
    4: 'Magia Chips',
    252: 'Destiny＠Bottles',
    66: 'Destiny＠Crystals',
    360: "Mitama's Medals",
    639: 'Innocent＠Gem Shards',
    742: 'Past Memoria',
};

const EMOTION_PACK_NAMES = {
    SET_GIFT_811_PACK: ['Emotion Fragment Set (Loathing)', 'Loathing'],
    SET_GIFT_821_PACK: ['Emotion Fragment Set (Grief)', 'Grief'],
    SET_GIFT_831_PACK: ['Emotion Fragment Set (Rage)', 'Rage'],
    SET_GIFT_841_PACK: ['Emotion Fragment Set (Terror)', 'Terror'],
    SET_GIFT_851_PACK: ['Emotion Fragment Set (Amazement)', 'Amazement'],
    SET_GIFT_861_PACK: ['Emotion Fragment Set (Vigilance)', 'Vigilance'],
    SET_GIFT_871_PACK: ['Emotion Fragment Set (Ecstasy)', 'Ecstasy'],
    SET_GIFT_881_PACK: ['Emotion Fragment Set (Admiration)', 'Admiration'],
};

const EN_ITEM_OVERRIDES = {
    GACHA10_TICKET: ['10x Fate Weave Ticket', 'Used to draw a 10x Fate Weave.'],
    GACHA_TICKET: ['Fate Weave Ticket', 'Used to draw a 1x Fate Weave.'],
    RESET_ENHANCE: ['Vessel of Origin', "Resets a Magical Girl's Spirit Enhancement grid."],
    PRISM: ['Magia Chip', 'Can be exchanged for Destiny Gems and Magical Girls.'],
    EVENTSTORY_OPEN_KEY: ['Fragment of Reminiscence', 'Unlocks unread Event Stories in the Archive.'],
    SCENEZERO_SIDE_TICKET: ['Door Prize Film', 'Unlocks Side Stories in scene0.'],
    LIMIT_BREAK_ALL: ['Innocent Gem', 'Unlocks a Magic Slot for any Magical Girl.'],
    OVER_LIMITTER_CORE: ['Overlimiter Core', 'Ascends a 4★ Memoria by 1 level.'],
    HOME_MAP_11011: ['Background "Shinsei Ward Panorama (Day)"', 'Home Screen background: Shinsei Ward Panorama (Day).'],
    HOME_MAP_11012: ['Background "Shinsei Ward Panorama (Evening)"', 'Home Screen background: Shinsei Ward Panorama (Evening).'],
    HOME_MAP_11013: ['Background "Shinsei Ward Panorama (Night)"', 'Home Screen background: Shinsei Ward Panorama (Night).'],
};

const JP_DESC_MAP = new Map([
    ['魔法少女の覚醒に使用するアイテム', 'Used for Awakening Magical Girls.'],
    ['魔法少女のマギア強化に使用するアイテム', 'Used for enhancing Magia.'],
    ['魔法少女の覚醒・マギア強化に使用するアイテム', 'Used for Awakening and enhancing Magia.'],
    ['魔法少女の精神強化に使用するアイテム', 'Used for Spirit Enhancement.'],
    ['魔法少女を強化することができるアイテム', 'Used to enhance Magical Girls.'],
    ['所持している場合、デスティニージェムを獲得', 'Grants a Destiny Gem if already owned.'],
    ['APを全回復するアイテム', 'Fully restores AP.'],
    ['APを50回復するアイテム', 'Restores 50 AP.'],
    ['BPを回復するアイテム', 'Restores BP.'],
    ['デスティニージェムと交換できるアイテム', 'Can be exchanged for Destiny Gems.'],
    ['未読イベントのアーカイブ解放用アイテムです。', 'Unlocks unread Event Stories in the Archive.'],
]);

const SHOP_UI_SPRITES = [
    'page/shop/btn_minus.png',
    'page/shop/btn_plus.png',
    'page/shop/icon_purchased.png',
    'page/shop/icon_recommend.png',
    'page/shop/icon_recommend_tab.png',
    'common/icon/icon_purchased.png',
    'common/icon/icon_info.png',
    'common/btn/tab_gold_off_b_c.png',
    'common/btn/tab_gold_off_b_l.png',
    'common/btn/tab_gold_off_b_r.png',
    'common/btn/tab_gold_on_b_c.png',
    'common/btn/tab_gold_on_b_l.png',
    'common/btn/tab_gold_on_b_r.png',
    'common/btn/tab_green_off_b_c.png',
    'common/btn/tab_green_off_b_l.png',
    'common/btn/tab_green_off_b_r.png',
    'common/btn/tab_green_on_b_c.png',
    'common/btn/tab_green_on_b_l.png',
    'common/btn/tab_green_on_b_r.png',
    'item/main/item_bg.png',
    'common/chara/chara_frame_S.png',
    'common/chara/chara_base_S.png',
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

function getCostIconRelPath(itemId) {
    let id = String(itemId || 'MONEY');
    let sub = '';
    if (id === 'RICHE') {
        sub = 'icon_cursechip';
    } else {
        if (id.includes('EVENT_')) {
            sub += 'event/';
            if (id.includes('GROUPBATTLE') && id.includes('_COIN')) {
                id = 'event_groupbattle_coin';
            } else if (id.includes('TRAINING') && id.split('_').length < 4) {
                id = 'event_training_potion';
            } else if (!id.includes('ARENARANKING_EXCHANGE') && id.includes('ARENARANKING')) {
                id = 'event_arenaranking_1013_exchange_1';
            }
        } else if (id.includes('CAMPAIGN_')) {
            sub += 'campaign/';
        } else if (id.includes('GACHA_FREEBIE_')) {
            const parts = id.split('_');
            if (Number.isNaN(Number(parts[2]))) {
                sub += 'gacha/';
                parts.pop();
                id = parts.join('_');
            } else {
                sub += 'gacha_old/';
            }
        } else if (id.includes('SELECTABLE_MEMORIA_TICKET_')) {
            const parts = id.split('_');
            if (Number.isNaN(Number(parts[3]))) {
                sub += 'gacha/';
                parts.pop();
                id = parts.join('_');
            }
        }
        sub += `icon_${id.toLowerCase()}`;
    }
    return `common/icon/${sub}_f.png`;
}

function getItemWebRelPath(it) {
    if (it.shopItemType === 'ITEM') {
        let code = String(it.item?.itemCode || it.genericId || '');
        const parts = code.split('_');
        let dir;
        if (code.includes('LIMIT_BREAK_ALL_PIECE')) {
            dir = 'main/';
            code = 'LIMIT_BREAK_ALL_PIECE';
        } else if (code.includes('LIMIT_BREAK_ALL')) {
            dir = 'main/';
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
            dir = 'main/';
            if (Number.isNaN(Number(parts[3]))) {
                parts.pop();
                code = parts.join('_');
            }
        } else {
            dir = code.includes('EVENT_') ? 'event/' : 'main/';
        }
        return `item/${dir}${code.toLowerCase()}.png`;
    }
    if (it.shopItemType === 'SET') {
        return `item/set/${String(it.genericId || '').toLowerCase()}.png`;
    }
    return null;
}

function resolveCharaName(charaId, maps, fallbackName, fallbackTitle) {
    const id = Number(charaId);
    const enChara = maps.enCharas.get(id);
    const repoCard = maps.repoCards.get(id);
    const name = enChara?.name || repoCard?.name || fallbackName || `Chara ${id}`;
    const title = enChara?.title || repoCard?.title || fallbackTitle || '';
    return { name, title, fullName: title ? `${name} (${title})` : name };
}

function localizeShopItem(it, maps) {
    const type = it.shopItemType;
    const fallbackName = String(it.name || '').trim();
    const fallbackDesc = String(it.description || '').trim();

    if (type === 'CARD') {
        const charaId = Number(it.chara?.id || it.card?.charaNo || 0);
        const c = resolveCharaName(charaId, maps, it.card?.cardName || fallbackName, it.chara?.title);
        const limitedPrefix = fallbackName.startsWith('【期間限定】') ? '[Limited] ' : '';
        const name = `${limitedPrefix}${c.fullName}`;
        const description = JP_DESC_MAP.get(fallbackDesc) || 'Grants a Destiny Gem if already owned.';
        return { name, description };
    }

    if (type === 'GEM') {
        const charaId = Number(it.genericId || 0);
        const c = resolveCharaName(charaId, maps, '', '');
        return {
            name: 'Destiny Gem',
            description: `Used to unlock Magic Slots for ${c.fullName}.`,
        };
    }

    if (type === 'PIECE' || type === 'MAXPIECE') {
        const pieceId = Number(it.piece?.pieceId || it.genericId || 0);
        const enPiece = maps.enPieces.get(pieceId) || maps.repoMemoria.get(pieceId);
        const pieceName = enPiece?.pieceName || enPiece?.name || it.piece?.pieceName || fallbackName;
        const name = pieceName;
        const description = type === 'MAXPIECE'
            ? `Memoria "${pieceName}" (Max Lvl. / Fully Ascended)`
            : `Memoria "${pieceName}"`;
        return { name, description };
    }

    if (type === 'GIFT') {
        const giftId = Number(it.gift?.id || it.genericId || 0);
        const enGift = maps.enGifts.get(giftId);
        const name = enGift?.name || it.gift?.name || fallbackName;
        const description = JP_DESC_MAP.get(fallbackDesc) || 'Used for Awakening and enhancing Magia.';
        return { name, description };
    }

    if (type === 'FORMATION_SHEET') {
        const sheetId = Number(it.formationSheet?.id || it.genericId || 0);
        const enSheet = maps.enFormations.get(sheetId);
        return {
            name: enSheet?.name || it.formationSheet?.name || fallbackName,
            description: enSheet?.description || it.formationSheet?.description || fallbackDesc,
        };
    }

    if (type === 'LIVE2D') {
        const charaId = Number(it.chara?.id || 0);
        const l2dId = String(it.live2d?.live2dId || '').padStart(2, '0');
        const c = resolveCharaName(charaId, maps, it.chara?.name || '', it.chara?.title || '');
        const outfitDesc = maps.enLive2d.get(`${charaId}_${l2dId}`)
            || maps.repoLive2d.get(`${charaId}_${l2dId}`)
            || it.live2d?.description
            || 'Outfit';
        if (charaId === 1039 && (l2dId === '02' || l2dId === '03')) {
            return {
                name: `Sudachi's Translator (${outfitDesc})`,
                description: 'Translates Sudachi Sawa\'s voice lines.',
            };
        }
        return {
            name: `${c.name}'s Outfit [${outfitDesc}]`,
            description: `Home Screen outfit for ${c.fullName}.`,
        };
    }

    if (type === 'ITEM') {
        const code = String(it.item?.itemCode || it.genericId || '');
        const override = EN_ITEM_OVERRIDES[code];
        const enItem = maps.enItems.get(code);
        let name = override?.[0] || enItem?.name || it.item?.name || fallbackName;
        let description = override?.[1] || enItem?.description || JP_DESC_MAP.get(fallbackDesc) || fallbackDesc;
        // Clean up HOME_* background items using bgCatalog when available
        if (it.item?.itemType === 'BACKGROUND' || code.startsWith('HOME_')) {
            const bgKey = code.toLowerCase().replace(/^home_/, 'home:web_');
            const bgName = maps.bgNames.get(bgKey) || maps.bgNames.get(code);
            if (bgName) {
                name = `Background "${bgName}"`;
                description = `Home Screen background: ${bgName}.`;
            } else if (!/[A-Za-z]/.test(name)) {
                name = fallbackName.replace(/^背景「(.+)」$/, 'Background "$1"');
                description = 'Home Screen background.';
            }
        }
        return { name, description };
    }

    if (type === 'SET') {
        const gid = String(it.genericId || '');
        const rewardCode = String(it.rewardCode || '');

        if (EMOTION_PACK_NAMES[gid]) {
            const [packName, emotion] = EMOTION_PACK_NAMES[gid];
            return {
                name: packName,
                description: `Set of ${emotion} Fragment x8, + x3, and ++ x1.`,
            };
        }

        if (gid === 'RICHE_PACK') {
            const m = rewardCode.match(/RICHE_(\d+)/);
            const qty = m ? Number(m[1]).toLocaleString('en-US') : '';
            return {
                name: 'Curse Chips',
                description: qty ? `${qty} Curse Chips` : 'Curse Chips',
            };
        }

        if (gid === 'SET_MONTHLY_M_A') {
            return {
                name: 'Enhancement Support Pack',
                description: 'Set of Memoria & Spirit Enhancement materials. Tap icon for details. (Monthly)',
            };
        }

        if (gid === 'SET_EPISODE_COMPOSE_PP') {
            return {
                name: 'Clear Album',
                description: 'Set of 10 items used to raise Episode Level.',
            };
        }

        if (gid === 'AP_PACK_S') {
            return {
                name: 'Recovery Potion Set (S)',
                description: 'Set of AP Potion (x3), BP Potion (x3), and AP Potion 50 (x3).',
            };
        }

        if (gid === 'AP_PACK_M') {
            return {
                name: 'Recovery Potion Set (M)',
                description: 'Set of AP Potion (x15), BP Potion (x15), and AP Potion 50 (x15).',
            };
        }

        if (gid === 'GACHATICKET_PACK') {
            return {
                name: 'Fate Weave Ticket Set',
                description: 'Set of Fate Weave Ticket (x1), AP Potion (x1), and BP Potion (x1).',
            };
        }

        if (gid === 'GACHATICKET10_PACK') {
            return {
                name: '10x Fate Weave Ticket Set',
                description: 'Set of 10x Fate Weave Ticket (x1), AP Potion (x5), and BP Potion (x5).',
            };
        }

        if (gid === 'SET_SCENEZERO_PLAY_TICKET') {
            return {
                name: 'Recall Lamp Set',
                description: 'Set of 20 Recall Lamps for scene0.',
            };
        }

        // Daily Coin single-gift sets: SET_GIFT_301 -> rewardCode "GIFT_301_3"
        const giftMatch = rewardCode.match(/^GIFT_(\d+)_(\d+)$/);
        if (giftMatch) {
            const giftId = Number(giftMatch[1]);
            const qty = Number(giftMatch[2]);
            const enGift = maps.enGifts.get(giftId);
            const giftName = enGift?.name || fallbackName;
            return {
                name: qty > 1 ? `${giftName} x${qty}` : giftName,
                description: `Set of ${qty} ${giftName} (Awakening & Magia material).`,
            };
        }

        return { name: fallbackName, description: fallbackDesc };
    }

    return { name: fallbackName, description: fallbackDesc };
}

function buildFormationPlaces(sheet) {
    if (!sheet) return [];
    const places = [];
    for (let i = 1; i <= 9; i++) {
        if (sheet[`placeSkill${i}`] || sheet[`place${i}`]) places.push(i);
    }
    return places;
}

function main() {
    const shopListPath = path.join(CONNECT_DIR, 'shopList.json');
    if (!fs.existsSync(shopListPath)) {
        console.error(`Missing ${shopListPath}. Ensure ../connect/shopList.json exists.`);
        process.exit(1);
    }

    const rawShops = readJson(shopListPath, []);
    const enItemsArr = readJson(path.join(EN_DATA_DIR, 'itemList.json'), []);
    const enGiftsArr = readJson(path.join(EN_DATA_DIR, 'giftList.json'), []);
    const enPiecesArr = readJson(path.join(EN_DATA_DIR, 'pieceList.json'), []);
    const enCharasArr = readJson(path.join(EN_DATA_DIR, 'charaList.json'), []);
    const enFormationsArr = readJson(path.join(EN_DATA_DIR, 'formationSheetList.json'), []);
    const enLive2dArr = readJson(path.join(EN_DATA_DIR, 'live2dList.json'), []);

    const repoCardsArr = readJson(path.join(REPO, 'assets', 'charaCards.json'), []);
    const repoMemoriaArr = readJson(path.join(REPO, 'assets', 'memoriaCatalog.json'), []);
    const repoLive2dArr = readJson(path.join(REPO, 'assets', 'live2dList.json'), []);
    const repoBgArr = readJson(path.join(REPO, 'assets', 'bgCatalog.json'), []);

    const maps = {
        enItems: new Map(enItemsArr.map((x) => [String(x.itemCode), x])),
        enGifts: new Map(enGiftsArr.map((x) => [Number(x.id), x])),
        enPieces: new Map(enPiecesArr.map((x) => [Number(x.pieceId), x])),
        enCharas: new Map(enCharasArr.map((x) => [Number(x.id), x])),
        enFormations: new Map(enFormationsArr.map((x) => [Number(x.id), x])),
        enLive2d: new Map(enLive2dArr.map((x) => [`${Number(x.charaId)}_${String(x.live2dId).padStart(2, '0')}`, x.description])),
        repoCards: new Map(repoCardsArr.map((x) => [Number(x.charaId), x])),
        repoMemoria: new Map(repoMemoriaArr.map((x) => [Number(x.pieceId), x])),
        repoLive2d: new Map(repoLive2dArr.map((x) => [`${Number(x.charaId)}_${String(x.live2dId).padStart(2, '0')}`, x.description])),
        bgNames: new Map(
            (Array.isArray(repoBgArr?.home) ? repoBgArr.home : [])
                .filter((x) => x && x.id && x.label)
                .map((x) => [String(x.id).toLowerCase(), x.label])
        ),
    };

    const copied = new Set();
    const missingSprites = [];

    for (const rel of SHOP_UI_SPRITES) {
        if (!copyImageWeb(rel, copied)) missingSprites.push(rel);
    }

    rawShops.sort((a, b) => (a.sortkey || 0) - (b.sortkey || 0));

    const shopsOut = [];
    let totalItems = 0;

    for (const s of rawShops) {
        const shopCostIcon = getCostIconRelPath(s.itemId);
        if (!copyImageWeb(shopCostIcon, copied)) missingSprites.push(shopCostIcon);

        const activeRaw = (s.shopItemList || []).filter(
            (it) => !it.endAt || it.endAt >= ACTIVE_END_CUTOFF
        );
        activeRaw.sort((a, b) => (a.sortkey || 0) - (b.sortkey || 0));

        const currencyInfo = maps.enItems.get(String(s.itemId));
        const itemsOut = [];

        for (const it of activeRaw) {
            const costIcon = getCostIconRelPath(it.needItemId);
            if (!copyImageWeb(costIcon, copied)) missingSprites.push(costIcon);

            const itemWebIcon = getItemWebRelPath(it);
            if (itemWebIcon && !copyImageWeb(itemWebIcon, copied)) {
                missingSprites.push(itemWebIcon);
            }

            let detailImage = null;
            if (it.isDetailView) {
                const relDetail = `page/shop/detail/${String(it.genericId || '').toLowerCase()}.png`;
                if (copyImageWeb(relDetail, copied)) {
                    detailImage = relDetail;
                }
            }

            const { name, description } = localizeShopItem(it, maps);

            const entry = {
                id: it.id,
                shopId: s.shopId,
                shopItemType: it.shopItemType,
                genericId: String(it.genericId ?? ''),
                name,
                description,
                needItemId: String(it.needItemId || s.itemId),
                needNumber: Number(it.needNumber) || 0,
                costIcon,
            };

            if (it.consumeType) entry.consumeType = it.consumeType;
            if (it.limitedNumber != null) entry.limitedNumber = Number(it.limitedNumber);
            if (it.endAt) entry.endAt = it.endAt;
            if (it.recommend) entry.recommend = true;
            if (it.rewardCode) entry.rewardCode = it.rewardCode;
            if (itemWebIcon) entry.itemWebIcon = itemWebIcon;
            if (detailImage) entry.detailImage = detailImage;

            if (it.shopItemType === 'CARD' && it.card) {
                entry.card = {
                    cardId: Number(it.card.cardId),
                    charaNo: Number(it.card.charaNo || it.chara?.id || 0),
                    rank: it.card.rank,
                    attributeId: it.card.attributeId,
                };
            } else if ((it.shopItemType === 'PIECE' || it.shopItemType === 'MAXPIECE') && it.piece) {
                entry.piece = {
                    pieceId: Number(it.piece.pieceId),
                    rank: it.piece.rank,
                };
            } else if (it.shopItemType === 'GIFT' && it.gift) {
                entry.giftId = Number(it.gift.id);
            } else if (it.shopItemType === 'LIVE2D') {
                entry.live2d = {
                    charaId: Number(it.chara?.id || 0),
                    live2dId: String(it.live2d?.live2dId || '').padStart(2, '0'),
                };
            } else if (it.shopItemType === 'FORMATION_SHEET' && it.formationSheet) {
                entry.formation = {
                    id: Number(it.formationSheet.id),
                    places: buildFormationPlaces(it.formationSheet),
                };
            } else if (it.shopItemType === 'ITEM' && it.item) {
                entry.itemType = it.item.itemType || '';
            }

            itemsOut.push(entry);
        }

        totalItems += itemsOut.length;

        shopsOut.push({
            shopId: s.shopId,
            shopType: s.shopType,
            name: EN_SHOP_NAMES[s.shopId] || s.name,
            itemId: String(s.itemId),
            currencyName: currencyInfo?.name || (s.itemId === 'MONEY' ? 'Magia Stone' : (s.itemId === 'RICHE' ? 'Curse Chips' : s.itemId)),
            costIcon: shopCostIcon,
            sortkey: Number(s.sortkey) || 0,
            items: itemsOut,
        });
    }

    fs.writeFileSync(OUTPUT_CATALOG, JSON.stringify({ shops: shopsOut }, null, 2) + '\n', 'utf8');

    console.log(`Wrote ${OUTPUT_CATALOG}: ${shopsOut.length} shops, ${totalItems} items`);
    console.log(`Bundled ${copied.size} image_web sprites into ${OUTPUT_IMG_DIR}`);
    if (missingSprites.length > 0) {
        console.warn(`Missing ${missingSprites.length} sprites:`, missingSprites);
    }
}

main();
