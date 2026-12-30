// magica/js/chara-detail-view.js — Shared renderer & catalog for Character Detail
// Used by Archive -> CharaCollectionDetail (#/CharaCollectionDetail) and
// Unit -> CharaTop detail overlay (#detailBtn).

import { repoUrl, magicaUrl } from './paths.js';
import { resolveMaReAssetsBase } from './viewer/model-assets.js';
import { getScenarioPlayer, stopVoice } from './engine/l2d-stage.js';
import { startBgm, stopBgm, getCurrentBgmFile, startSe } from './engine/audio.js';
import { playUsmMovie, isUsmMoviePlaying } from './engine/usm-player.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { openStoryNoticePopup } from './popups.js';

const CATALOG_URL = repoUrl('assets/charaDetailCatalog.json');
const VISUAL_STORAGE_KEY = 'mrCharaVisualSettings';

export const CHARA_TYPE_LABELS = Object.freeze({
    BALANCE: 'Balanced',
    ATTACK: 'Attack',
    DEFENSE: 'Defense',
    MAGIA: 'Magia',
    HEAL: 'Heal',
    SUPPORT: 'Support',
    ULTIMATE: 'Ultimate',
    CIRCLE_MAGIA: 'Cycle Magia',
    CIRCLE_SUPPORT: 'Cycle Support',
    EXCEED: 'Exceed',
    AKUMA: 'Devil',
    DEVIL: 'Devil',
    ARUTEMETTO: 'Ultimate',
    INFINITE: 'Infinite',
    MUGENDAI: 'Infinite',
    MYSTIC: 'Mystic',
    LASTCONNECT: 'Last Connect',
});

let catalogCache = null;
let catalogPromise = null;
let imageNativeBaseCache = null;

export async function loadCharaDetailCatalog() {
    if (catalogCache) return catalogCache;
    if (!catalogPromise) {
        catalogPromise = fetch(CATALOG_URL)
            .then((resp) => {
                if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
                return resp.json();
            })
            .then((data) => {
                catalogCache = (data && typeof data === 'object') ? data : {};
                return catalogCache;
            })
            .catch((err) => {
                catalogPromise = null;
                throw err;
            });
    }
    return catalogPromise;
}

export async function getCharaDetailEntry(charaId) {
    const cat = await loadCharaDetailCatalog();
    return cat[String(Number(charaId))] || null;
}

export async function resolveImageNativeBase() {
    if (imageNativeBaseCache) return imageNativeBaseCache;
    const live2dBase = await resolveMaReAssetsBase();
    imageNativeBaseCache = String(live2dBase || '')
        .replace(/\/+$/, '')
        .replace(/\/live2d_v4$/i, '');
    return imageNativeBaseCache;
}

// --- Saved per-character visual settings (displayCardId & command visual) ---

function readVisualSettingsMap() {
    try {
        const raw = localStorage.getItem(VISUAL_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') return parsed;
        }
    } catch {}
    return {};
}

export function getSavedCharaVisual(charaId) {
    const map = readVisualSettingsMap();
    return map[String(Number(charaId))] || null;
}

export function saveCharaVisual(charaId, patch) {
    const key = String(Number(charaId));
    const map = readVisualSettingsMap();
    map[key] = { ...(map[key] || {}), ...patch };
    try {
        localStorage.setItem(VISUAL_STORAGE_KEY, JSON.stringify(map));
    } catch {}
    return map[key];
}

// --- Shared DOM helpers ---

export function appendTextWithBreaks(el, text) {
    el.textContent = '';
    const parts = String(text || '').split(/＠|<br\s*\/?>/gi);
    parts.forEach((part, idx) => {
        if (idx > 0) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(part));
    });
}

export function setupDetailDragScroll(scrollEl, signal) {
    if (!scrollEl) return;
    let dragging = false;
    let startY = 0;
    let startTop = 0;
    let moved = false;

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        startY = e.clientY;
        startTop = scrollEl.scrollTop;
    }, { signal });

    window.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const scale = window.cameraContainer?.scale?.x || 1;
        const dy = (e.clientY - startY) / scale;
        if (!moved && Math.abs(dy) > 6) {
            moved = true;
            markDragScroll();
        }
        if (moved) {
            scrollEl.scrollTop = startTop - dy;
        }
    }, { signal });

    const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll();
    };
    window.addEventListener('pointerup', endDrag, { signal });
    window.addEventListener('pointercancel', endDrag, { signal });
}

function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
}

// --- Card Image & Frame updater ---

export function applyDetailCardImage(cardImageWrap, { detail, card, frameCard = null, imgBase, showZoomProfile = false }) {
    if (!cardImageWrap || !detail || !card) return;
    const attLower = String(detail.attributeId || 'LIGHT').toLowerCase();
    const frameTarget = frameCard || card;
    const rankLower = String(frameTarget.rank || 'RANK_5').toLowerCase();
    const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_${attLower}_${rankLower}.png`);
    const cardUrl = `${imgBase}/card/image/card_${card.cardId}_c.png`;

    const frameEl = cardImageWrap.querySelector('.cardFrame');
    if (frameEl) {
        frameEl.className = `cardFrame ${frameTarget.rank} ${detail.attributeId}`;
        frameEl.style.backgroundImage = `url("${frameUrl}")`;
    }

    const cardImg = cardImageWrap.querySelector('.cardImg');
    if (cardImg) {
        cardImg.src = cardUrl;
        cardImg.alt = card.cardName || detail.name || '';
    }

    const zoomImg = cardImageWrap.querySelector('.zoomImg img');
    if (zoomImg) {
        zoomImg.src = cardUrl;
        zoomImg.alt = card.cardName || detail.name || '';
    }

    const isLilKyubey = Number(detail.charaId) === 1042;
    const special = cardImageWrap.querySelector('.cardNameSpecial');
    if (special) {
        special.style.display = isLilKyubey ? '' : 'none';
        special.textContent = isLilKyubey ? (card.cardName || detail.name || '') : '';
    }
    const specialZoom = cardImageWrap.querySelector('.cardNameSpecialZoom');
    if (specialZoom) {
        specialZoom.style.display = isLilKyubey ? '' : 'none';
        specialZoom.textContent = isLilKyubey ? (card.cardName || detail.name || '') : '';
    }

    const zoomProfileP = cardImageWrap.querySelector('.zoomProfile p');
    if (zoomProfileP && showZoomProfile) {
        appendTextWithBreaks(zoomProfileP, detail.description || '');
    }

    const movieBtn = cardImageWrap.querySelector('.moviePlayBtn');
    if (movieBtn) {
        const hasMovie = (Array.isArray(detail.movieFiles) && detail.movieFiles.length > 0) || Boolean(detail.movieFile);
        movieBtn.classList.toggle('hide', !hasMovie);
    }
}

// --- About Tab (#charaStatus) ---

export function renderCharaStatusSection(container, {
    detail,
    topCard,
    displayCard,
    imgBase,
    mode = 'collection', // 'collection' | 'charaTop'
    charaCardOverride = null,
}) {
    if (!container || !detail || !topCard) return;
    container.innerHTML = '';

    const activeCard = displayCard || topCard;
    const maxRare = topCard.rankNum || Number(String(topCard.rank).split('_')[1]) || 5;
    const maxLevel = charaCardOverride?.maxLevel ?? topCard.maxLevel ?? 100;
    const level = charaCardOverride?.level ?? maxLevel;
    const revision = charaCardOverride?.revision ?? 3;
    const magiaLevel = charaCardOverride?.magiaLevel ?? 5;
    const episodeLevel = charaCardOverride?.episodeLevel ?? 5;
    const hp = charaCardOverride?.hp ?? topCard.hp ?? 0;
    const attack = charaCardOverride?.attack ?? topCard.attack ?? 0;
    const defense = charaCardOverride?.defense ?? topCard.defense ?? 0;
    const addendHp = charaCardOverride?.addendHp ?? 0;
    const addendAttack = charaCardOverride?.addendAttack ?? 0;
    const addendDefense = charaCardOverride?.addendDefense ?? 0;
    const typeLabel = CHARA_TYPE_LABELS[detail.initialType] || detail.initialType || 'Balance';

    const statusBlock = makeEl('div', 'status');

    // Static mini-chara + pedestal + stars
    const miniWrap = makeEl('div', 'cardDetailMiniChara');
    const miniImg = document.createElement('img');
    miniImg.src = `${imgBase}/mini/image/mini_${topCard.miniCharaNo}_s.png`;
    miniImg.alt = '';
    miniImg.onerror = () => { miniImg.style.display = 'none'; };
    miniWrap.appendChild(miniImg);

    const miniBg = makeEl('span', 'bg');
    const rareEl = makeEl('div', `rare ${topCard.rank}`);
    for (let i = 0; i < maxRare; i++) {
        rareEl.appendChild(document.createElement('span'));
    }
    miniBg.appendChild(rareEl);
    miniWrap.appendChild(miniBg);
    statusBlock.appendChild(miniWrap);

    // Status rows
    const statusWrap = makeEl('div', 'statusWrap');

    // Level + EXP gauge
    const levelDiv = makeEl('div', 'level');
    const lvFlex = makeEl('div', 'flexBox');
    lvFlex.appendChild(makeEl('span', 'thStyle', 'Lvl.'));
    const lvP = makeEl('p', 'detailLv tdStyle');
    lvP.appendChild(makeEl('span', 'currentLv c_red', level));
    lvP.appendChild(makeEl('span', 'sla', '/'));
    lvP.appendChild(makeEl('span', 'maxLv', maxLevel));
    lvFlex.appendChild(lvP);
    levelDiv.appendChild(lvFlex);

    const lvGauge = makeEl('div', 'gauge');
    if (level >= maxLevel) lvGauge.appendChild(makeEl('div', 'levelMax'));
    const lvExpWrap = makeEl('div', 'expGaugeWrap');
    const lvExpInner = makeEl('div', 'expGaugeInner');
    lvExpInner.style.width = '100%';
    lvExpWrap.appendChild(lvExpInner);
    lvExpWrap.appendChild(makeEl('div', 'bg'));
    lvGauge.appendChild(lvExpWrap);
    levelDiv.appendChild(lvGauge);
    statusWrap.appendChild(levelDiv);

    // Type
    const typeDiv = makeEl('div', 'type flexBox');
    typeDiv.appendChild(makeEl('span', 'thStyle', 'Type'));
    typeDiv.appendChild(makeEl('span', 'tdStyle', typeLabel));
    statusWrap.appendChild(typeDiv);

    // Magic Lvl (revision)
    const revDiv = makeEl('div', 'revision');
    const revFlex = makeEl('div', 'flexBox');
    revFlex.appendChild(makeEl('span', 'thStyle', 'Magic Lvl.'));
    revFlex.appendChild(makeEl('span', 'c_red tdStyle', revision));
    revDiv.appendChild(revFlex);
    const revUl = makeEl('ul', 'flexBox revisionIcon');
    for (let i = 0; i < 3; i++) {
        revUl.appendChild(makeEl('li', i < revision ? 'on' : ''));
    }
    revDiv.appendChild(revUl);
    statusWrap.appendChild(revDiv);

    // Magia Lvl
    const magDiv = makeEl('div', 'magiaLv');
    const magFlex = makeEl('div', 'flexBox');
    magFlex.appendChild(makeEl('span', 'thStyle', 'Magia Lvl.'));
    magFlex.appendChild(makeEl('span', 'tdStyle c_red', magiaLevel));
    magDiv.appendChild(magFlex);
    const magUl = makeEl('ul', 'flexBox magiaLvIcon');
    for (let i = 0; i < 5; i++) {
        const cls = i < magiaLevel ? 'on' : (i < episodeLevel ? 'off' : 'none');
        magUl.appendChild(makeEl('li', cls));
    }
    magDiv.appendChild(magUl);
    statusWrap.appendChild(magDiv);

    // Episode Lvl
    const epDiv = makeEl('div', 'epLv');
    const epFlex = makeEl('div', 'flexBox');
    epFlex.appendChild(makeEl('span', 'thStyle', 'Episode Lvl.'));
    const epTd = makeEl('span', 'c_red tdStyle');
    epTd.appendChild(document.createTextNode(String(episodeLevel)));
    if (episodeLevel >= 5) epTd.appendChild(makeEl('div', 'epLevelMax'));
    const epGauge = makeEl('div', 'gauge');
    const epExpWrap = makeEl('div', 'expGaugeWrap');
    const epExpInner = makeEl('div', 'expGaugeInner3');
    epExpInner.style.width = '100%';
    epExpWrap.appendChild(epExpInner);
    epExpWrap.appendChild(makeEl('div', 'bg'));
    epGauge.appendChild(epExpWrap);
    epTd.appendChild(epGauge);
    epFlex.appendChild(epTd);
    epDiv.appendChild(epFlex);
    statusWrap.appendChild(epDiv);

    statusBlock.appendChild(statusWrap);
    container.appendChild(statusBlock);

    // Stats Table
    const statsDiv = makeEl('div', 'popupCharaStatus');
    if (mode === 'charaTop') {
        const headerRow = makeEl('div', 'flexBox statusTitle');
        for (const lbl of ['Total', 'Base', 'Memoria', 'Spirit', 'Attr.']) {
            headerRow.appendChild(makeEl('p', 'tdStyle c_gold', lbl));
        }
        statsDiv.appendChild(headerRow);

        const rows = [
            ['HP', hp + addendHp, hp, addendHp],
            ['ATK', attack + addendAttack, attack, addendAttack],
            ['DEF', defense + addendDefense, defense, addendDefense],
        ];
        rows.forEach(([label, total, base, spirit], idx) => {
            const row = makeEl('div', idx === 0 ? 'flexBox mt0' : 'flexBox');
            row.appendChild(makeEl('p', 'thStyle', label));
            row.appendChild(makeEl('p', spirit > 0 ? 'tdStyle c_red' : 'tdStyle', total));
            row.appendChild(makeEl('p', 'tdStyle', base));
            row.appendChild(makeEl('p', 'tdStyle', '-'));
            row.appendChild(makeEl('p', 'tdStyle', spirit > 0 ? `+${spirit}` : '-'));
            row.appendChild(makeEl('p', 'tdStyle', '-'));
            statsDiv.appendChild(row);
        });
    } else {
        const headerRow = makeEl('div', 'flexBox statusTitle');
        headerRow.appendChild(makeEl('p', 'tdStyle c_gold', 'MAX'));
        headerRow.appendChild(makeEl('p', 'tdStyle', ''));
        headerRow.appendChild(makeEl('p', 'tdStyle', ''));
        statsDiv.appendChild(headerRow);

        for (const [label, val] of [['HP', hp], ['ATK', attack], ['DEF', defense]]) {
            const row = makeEl('div', 'flexBox');
            row.appendChild(makeEl('p', 'thStyle', label));
            row.appendChild(makeEl('p', 'tdStyle c_red', val));
            row.appendChild(makeEl('p', 'tdStyle', ''));
            row.appendChild(makeEl('p', 'tdStyle', ''));
            statsDiv.appendChild(row);
        }
    }
    container.appendChild(statsDiv);

    // Awakening Materials Bonus (CharaTop detail mode)
    if (mode === 'charaTop' && topCard.customizeBonus) {
        const custWrap = makeEl('div', 'popupCustomize flexBox');
        custWrap.appendChild(makeEl('span', 'thStyle', 'Materials'));
        const custRight = makeEl('div', 'flexBox');
        const bonus = topCard.customizeBonus;
        for (const [lbl, key] of [['HP', 'HP'], ['ATK', 'ATTACK'], ['DEF', 'DEFENSE']]) {
            const item = makeEl('span', 'customizeStatus flexBox');
            item.appendChild(makeEl('span', 'title tdStyle c_gold', lbl));
            item.appendChild(makeEl('span', 'tdStyle', bonus[key] || '+0%'));
            custRight.appendChild(item);
        }
        const diskAddends = [
            ['accele', 'ACCEL', Number(charaCardOverride?.addendAccelBonus) || 0],
            ['blast', 'BLAST', Number(charaCardOverride?.addendBlastBonus) || 0],
            ['charge', 'CHARGE', Number(charaCardOverride?.addendChargeBonus) || 0],
        ];
        for (const [cls, key, addendVal] of diskAddends) {
            const cell = makeEl('span', `customizeCommand ${cls} tdStyle`, bonus[key] || '+0%');
            if (addendVal > 0) {
                cell.appendChild(makeEl('span', 'addendPrm c_pink', `(+${addendVal / 10}%)`));
            }
            custRight.appendChild(cell);
        }
        custWrap.appendChild(custRight);
        container.appendChild(custWrap);
    }

    // Archive-only Profile / School / Character Design / Illustrator / CV
    // (In CharaTop detail mode, bio text lives in Card Zoom .zoomProfile.)
    if (mode !== 'charaTop') {
        const profWrap = makeEl('div', 'profileWrap');
        profWrap.appendChild(makeEl('div', 'thStyle', 'Profile'));
        const profDetail = makeEl('div', 'detail commonFrame3');
        appendTextWithBreaks(profDetail, detail.description || '―');
        profWrap.appendChild(profDetail);
        container.appendChild(profWrap);

        const ex1Outer = makeEl('div', 'flexBox');
        const ex1 = makeEl('div', 'exProfile1 flexBox');
        ex1.appendChild(makeEl('span', 'thStyle', 'School'));
        ex1.appendChild(makeEl('span', 'tdStyle', detail.school || '―'));
        ex1Outer.appendChild(ex1);
        container.appendChild(ex1Outer);

        const ex2 = makeEl('div', 'exProfile2');
        const rowDesigner = makeEl('div', 'flexBox');
        rowDesigner.appendChild(makeEl('span', 'thStyle small', 'Character Design'));
        rowDesigner.appendChild(makeEl('span', 'tdStyle', detail.designer || '―'));
        ex2.appendChild(rowDesigner);

        const rowIllust = makeEl('div', 'flexBox');
        rowIllust.appendChild(makeEl('span', 'thStyle illustTitle', `★${activeCard.rankNum} Illustrator`));
        rowIllust.appendChild(makeEl('span', 'illustrator tdStyle', activeCard.illustrator || '―'));
        ex2.appendChild(rowIllust);

        const rowCv = makeEl('div', 'flexBox');
        rowCv.appendChild(makeEl('span', 'thStyle', 'CV'));
        rowCv.appendChild(makeEl('span', 'tdStyle', detail.voiceActor || '―'));
        ex2.appendChild(rowCv);

        container.appendChild(ex2);
    }
}

export function updateIllustratorRow(rootEl, card) {
    if (!rootEl || !card) return;
    const titleEl = rootEl.querySelector('.illustTitle');
    const valEl = rootEl.querySelector('.illustrator');
    if (titleEl) titleEl.textContent = `★${card.rankNum} Illustrator`;
    if (valEl) valEl.textContent = card.illustrator || '―';
}

// --- Skills Tab (#charaSkill) ---

function createSkillRow(skill, imgBase) {
    const row = makeEl('div', 'flexBox');
    const imgP = makeEl('p', 'img');
    if (skill.groupId) {
        const icon = document.createElement('img');
        icon.src = `${imgBase}/art/icon_skill_${skill.groupId}.png`;
        icon.alt = '';
        icon.onerror = () => { icon.style.display = 'none'; };
        imgP.appendChild(icon);
    }
    row.appendChild(imgP);

    const detailWrap = makeEl('div', 'detailWrap');
    detailWrap.appendChild(makeEl('p', 'name c_purple', skill.name || '―'));
    detailWrap.appendChild(makeEl('div', 'common_line lc_beige'));
    const descP = makeEl('p', 'detail');
    appendTextWithBreaks(descP, skill.shortDescription || '');
    detailWrap.appendChild(descP);
    row.appendChild(detailWrap);
    return row;
}

export function renderCharaSkillsSection(container, {
    detail,
    topCard,
    imgBase,
    includeEnhance = false,
    magiaLevel = 5,
    episodeLevel = 5,
}) {
    if (!container || !detail || !topCard) return;
    container.innerHTML = '';

    // 1. Disks
    const cmdFrame = makeEl('div', 'commonFrame3 command');
    cmdFrame.appendChild(makeEl('p', 'common_title_frame', 'Disks'));
    const cmdList = makeEl('ul', 'commandList');
    const cmds = Array.isArray(topCard.commands) ? topCard.commands : [];
    for (let i = 0; i < 5; i++) {
        cmdList.appendChild(makeEl('li', cmds[i] || ''));
    }
    cmdFrame.appendChild(cmdList);
    container.appendChild(cmdFrame);

    // 2. EX Skill (optional)
    if (Array.isArray(topCard.exSkills) && topCard.exSkills.length > 0) {
        const exFrame = makeEl('div', 'commonFrame3 connect');
        exFrame.appendChild(makeEl('p', 'common_title_frame', 'EX Skill'));
        for (const ex of topCard.exSkills) {
            exFrame.appendChild(createSkillRow(ex, imgBase));
        }
        container.appendChild(exFrame);
    }

    // 3. Connect
    if (topCard.cardSkill) {
        const connFrame = makeEl('div', 'commonFrame3 connect');
        connFrame.appendChild(makeEl('p', 'common_title_frame', 'Connect'));
        connFrame.appendChild(createSkillRow(topCard.cardSkill, imgBase));
        container.appendChild(connFrame);
    }

    // 4. Magia + Doppel
    if (topCard.cardMagia) {
        const magFrame = makeEl('div', 'commonFrame3 magia');
        magFrame.appendChild(makeEl('div', 'border'));
        magFrame.appendChild(makeEl('p', 'common_title_frame', 'Magia'));

        const magLvRow = makeEl('div', 'flexBox magiaLevel');
        magLvRow.appendChild(document.createTextNode('Magia Lvl. '));
        const magLvVal = makeEl('span', 'c_red', magiaLevel);
        magLvVal.style.marginLeft = '5px';
        magLvRow.appendChild(magLvVal);
        const magUl = makeEl('ul', 'flexBox magiaLvIcon');
        for (let i = 0; i < 5; i++) {
            const cls = i < magiaLevel ? 'on' : (i < episodeLevel ? 'off' : 'none');
            magUl.appendChild(makeEl('li', cls));
        }
        magLvRow.appendChild(magUl);
        magFrame.appendChild(magLvRow);

        const magDetail = makeEl('div', 'magiaDetail');
        magDetail.appendChild(createSkillRow(topCard.cardMagia, imgBase));
        magFrame.appendChild(magDetail);

        if (topCard.doppelCharaNo && topCard.doppelCardMagia) {
            const dpWrap = makeEl('div', 'doppel doppelDetail');
            const dpRow = makeEl('div', 'flexBox');
            const dpImgP = makeEl('p', 'img doppel');
            const dpImg = document.createElement('img');
            dpImg.src = `${imgBase}/mini/image/mini_${topCard.doppelCharaNo}_dd.png`;
            dpImg.alt = '';
            dpImg.onerror = () => { dpImg.style.display = 'none'; };
            dpImgP.appendChild(dpImg);
            dpImgP.appendChild(makeEl('span', 'bg'));
            dpRow.appendChild(dpImgP);

            const dpDetailWrap = makeEl('div', 'detailWrap');
            dpDetailWrap.appendChild(makeEl('p', 'name c_purple', topCard.doppelCardMagia.name || '―'));
            dpDetailWrap.appendChild(makeEl('div', 'common_line lc_beige'));
            const dpDesc = makeEl('p', 'detail');
            appendTextWithBreaks(dpDesc, topCard.doppelCardMagia.shortDescription || '');
            dpDetailWrap.appendChild(dpDesc);
            dpRow.appendChild(dpDetailWrap);

            dpWrap.appendChild(dpRow);
            magFrame.appendChild(dpWrap);
        }

        container.appendChild(magFrame);
    }

    // 5. Spirit Enhancement Skills (CharaTop detail mode)
    if (includeEnhance && Array.isArray(detail.enhanceSkills) && detail.enhanceSkills.length > 0) {
        const enhFrame = makeEl('div', 'commonFrame3 enhance');
        enhFrame.appendChild(makeEl('p', 'common_title_frame', 'Spirit Enhancement'));
        const listWrap = document.createElement('div');
        for (const sk of detail.enhanceSkills) {
            const row = makeEl('div', `getWrap ${sk.type === 'SKILL' ? 'skill' : 'ability'}`);
            if (sk.groupId) {
                const icon = document.createElement('img');
                icon.className = 'artIcon';
                icon.src = `${imgBase}/art/icon_skill_${sk.groupId}.png`;
                icon.alt = '';
                icon.onerror = () => { icon.style.display = 'none'; };
                row.appendChild(icon);
            }
            row.appendChild(makeEl('p', 'skillName c_purple', sk.name || '―'));
            const desc = makeEl('p', 'skillDescription');
            appendTextWithBreaks(desc, sk.shortDescription || '');
            row.appendChild(desc);
            listWrap.appendChild(row);
        }
        enhFrame.appendChild(listWrap);
        container.appendChild(enhFrame);
    }
}

// --- Settings Tab (#charaIllust / #charaSetting) ---

export function renderCharaSettingsSection(container, {
    detail,
    topCard,
    selectedCardId,
    commandVisualType = 'CHARA', // 'CHARA' | 'CARD'
    commandVisualId = null,
    imgBase,
    homeOutfits = [],
    storyOutfits = [],
    selectedLive2dId = '00',
    onSelectCard,
    onSelectCommandVisual,
    onSelectOutfit,
}) {
    if (!container || !detail || !topCard) return;
    container.innerHTML = '';

    const cards = Array.isArray(detail.cards) ? detail.cards : [topCard];
    const attLower = String(detail.attributeId || 'LIGHT').toLowerCase();

    // 1. Disks Visual Preview & Selector
    const discFrame = makeEl('div', 'commonFrame3 discSetting');
    discFrame.appendChild(makeEl('p', 'common_title_frame', 'Disks'));

    const resolveDiscImgUrl = (type, id) => (
        type === 'CARD'
            ? `${imgBase}/card/image/card_${id}_d.png`
            : `${imgBase}/mini/image/mini_${id || topCard.miniCharaNo}_d.png`
    );

    const discPreview = makeEl('div', 'discPreview flexBox');
    const cmds = Array.isArray(topCard.commands) ? topCard.commands : [];
    const initialDiscUrl = resolveDiscImgUrl(
        commandVisualType,
        commandVisualType === 'CARD' ? (commandVisualId || topCard.cardId) : (commandVisualId || topCard.miniCharaNo)
    );
    for (let i = 0; i < 5; i++) {
        const wrap = makeEl('div', `discWrap ${cmds[i] || ''}`);
        wrap.appendChild(makeEl('div', 'discText'));
        const img = document.createElement('img');
        img.src = initialDiscUrl;
        img.alt = '';
        wrap.appendChild(img);
        discPreview.appendChild(wrap);
    }
    discFrame.appendChild(discPreview);
    discFrame.appendChild(makeEl('div', 'common_line lc_beige'));

    const discBtnRow = makeEl('div', 'flexBox miniCharaBtn');
    const sdBtn = makeEl('p', `mb_pink se_decide${commandVisualType === 'CHARA' ? ' selected' : ''}`, 'SD');
    sdBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive() || sdBtn.classList.contains('selected')) return;
        discBtnRow.querySelectorAll('.mb_pink.selected').forEach((b) => b.classList.remove('selected'));
        sdBtn.classList.add('selected');
        const nextUrl = resolveDiscImgUrl('CHARA', topCard.miniCharaNo);
        discPreview.querySelectorAll('img').forEach((im) => { im.src = nextUrl; });
        onSelectCommandVisual?.('CHARA', topCard.miniCharaNo);
    });
    discBtnRow.appendChild(sdBtn);

    cards.forEach((c) => {
        const isSelected = commandVisualType === 'CARD' && Number(commandVisualId) === Number(c.cardId);
        const btn = makeEl('p', `mb_pink se_decide${isSelected ? ' selected' : ''}`, `★${c.rankNum}`);
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive() || btn.classList.contains('selected')) return;
            discBtnRow.querySelectorAll('.mb_pink.selected').forEach((b) => b.classList.remove('selected'));
            btn.classList.add('selected');
            const nextUrl = resolveDiscImgUrl('CARD', c.cardId);
            discPreview.querySelectorAll('img').forEach((im) => { im.src = nextUrl; });
            onSelectCommandVisual?.('CARD', c.cardId);
        });
        discBtnRow.appendChild(btn);
    });
    discFrame.appendChild(discBtnRow);
    container.appendChild(discFrame);

    // 2. Icon / Card Illustration Selector
    const iconFrame = makeEl('div', 'commonFrame3');
    iconFrame.appendChild(makeEl('p', 'common_title_frame', 'Icon'));
    const iconRow = makeEl('div', 'flexBox');

    cards.forEach((c) => {
        const wrap = makeEl('div', 'cardIllustWrap');
        const iconBox = makeEl('div', `userCharaIcon ${c.rank} ${detail.attributeId}`);
        const rankLower = String(c.rank || 'RANK_4').toLowerCase();

        const attSpan = makeEl('span', 'att');
        attSpan.style.backgroundImage = `url("${magicaUrl(`resource/image_native/card/frame/att_${attLower}.png`)}")`;
        const rankSpan = makeEl('span', 'rank');
        rankSpan.style.backgroundImage = `url("${magicaUrl(`resource/image_native/card/frame/frame_${rankLower}.png`)}")`;
        const bgSpan = makeEl('span', 'bg');
        bgSpan.style.backgroundImage = `url("${magicaUrl(`resource/image_native/card/frame/bg_${attLower}.png`)}")`;
        const faceImg = document.createElement('img');
        faceImg.src = magicaUrl(`resource/image_native/card/image/card_${c.cardId}_f.png`);
        faceImg.onerror = () => {
            faceImg.onerror = null;
            faceImg.src = `${imgBase}/card/image/card_${c.cardId}_f.png`;
        };
        faceImg.alt = '';

        iconBox.appendChild(attSpan);
        iconBox.appendChild(rankSpan);
        iconBox.appendChild(faceImg);
        iconBox.appendChild(bgSpan);
        wrap.appendChild(iconBox);

        const isCur = Number(c.cardId) === Number(selectedCardId);
        const starBtn = makeEl('p', `mb_pink se_decide${isCur ? ' selected' : ''}`, `★${c.rankNum}`);
        starBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive() || starBtn.classList.contains('selected')) return;
            iconRow.querySelectorAll('.mb_pink.selected').forEach((b) => b.classList.remove('selected'));
            starBtn.classList.add('selected');
            onSelectCard?.(c);
        });
        wrap.appendChild(starBtn);
        iconRow.appendChild(wrap);
    });
    iconFrame.appendChild(iconRow);
    container.appendChild(iconFrame);

    // 3. Outfits (Home Page Outfits + optional Story Outfits)
    const addOutfitBlock = (title, list) => {
        if (!Array.isArray(list) || list.length === 0) return;
        const frame = makeEl('div', 'commonFrame3');
        frame.appendChild(makeEl('p', 'common_title_frame', title));
        const btnsWrap = makeEl('div', 'live2dBtns');
        for (const outfit of list) {
            const lid = String(outfit.live2dId).padStart(2, '0');
            const isCur = lid === String(selectedLive2dId).padStart(2, '0');
            const btn = makeEl('div', `commonFrame4 outfitBtn c_gold se_decide${isCur ? ' current' : ''}`, outfit.description || lid);
            btn.dataset.live2did = lid;
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                if (isDragScrollActive() || btn.classList.contains('current')) return;
                container.querySelectorAll('.outfitBtn.current').forEach((b) => b.classList.remove('current'));
                btn.classList.add('current');
                onSelectOutfit?.(outfit);
            });
            btnsWrap.appendChild(btn);
        }
        frame.appendChild(btnsWrap);
        container.appendChild(frame);
    };

    addOutfitBlock('Home Page Outfit', homeOutfits);
    addOutfitBlock('Story Outfits', storyOutfits);
}

// --- Shared Card Zoom, Intro Voice & Transformation Movie bindings ---

export function bindCardImageActions(cardImageWrap, {
    detail,
    signal,
    onBeforeMovie,
    onAfterMovie,
    isStillActive = () => true,
}) {
    if (!cardImageWrap || !detail) return;

    const toggleZoom = (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        cardImageWrap.classList.toggle('zoom');
    };

    const cardImg = cardImageWrap.querySelector('.cardImg');
    if (cardImg) {
        cardImg.addEventListener('click', (e) => {
            if (cardImageWrap.classList.contains('zoom')) return;
            e.stopPropagation();
            toggleZoom(e);
        }, { signal });
    }

    cardImageWrap.addEventListener('click', (e) => {
        if (!cardImageWrap.classList.contains('zoom')) return;
        if (e.target.closest('.zoomProfile')) return;
        toggleZoom(e);
    }, { signal });

    const toggleProfileBtn = cardImageWrap.querySelector('.textToggleBtn');
    if (toggleProfileBtn) {
        toggleProfileBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const prof = cardImageWrap.querySelector('.zoomProfile');
            if (!prof) return;
            const showing = prof.classList.toggle('show');
            toggleProfileBtn.innerHTML = '<span class="b_screen"></span>' + (showing ? 'Hide Profile' : 'Show Profile');
        }, { signal });
    }

    const voiceBtn = cardImageWrap.querySelector('.voicePlayBtn');
    if (voiceBtn) {
        voiceBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive()) return;
            stopVoice();
            const voiceFile = `vo_char_${detail.charaId}_00_01_hca.hca`;
            getScenarioPlayer().voice.play(voiceFile).catch((err) => {
                console.warn('[chara-detail] Intro voice play failed:', voiceFile, err);
            });
        }, { signal });
    }

    const movieBtn = cardImageWrap.querySelector('.moviePlayBtn');
    if (movieBtn) {
        movieBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            e.stopPropagation();
            const moviePlaylist = (Array.isArray(detail.movieFiles) && detail.movieFiles.length > 0)
                ? detail.movieFiles
                : (detail.movieFile ? [detail.movieFile] : []);
            if (isDragScrollActive() || moviePlaylist.length === 0 || isUsmMoviePlaying()) return;

            stopVoice();
            const prevBgm = getCurrentBgmFile();
            onBeforeMovie?.();

            // Start USM movie synchronously inside click gesture to unlock AudioContext cleanly.
            const playPromise = playUsmMovie(moviePlaylist);
            stopBgm({ fadeMs: 220 }).catch(() => {});

            try {
                await playPromise;
            } catch (err) {
                console.warn('[chara-detail] Transformation movie playback failed:', moviePlaylist, err);
                if (isStillActive()) {
                    openStoryNoticePopup({
                        title: 'Movie Playback',
                        message: err?.message || 'Failed to play the transformation movie.',
                    });
                }
            } finally {
                onAfterMovie?.();
                if (isStillActive() && prevBgm) {
                    startBgm(prevBgm, { autoplay: true }).catch(() => {});
                }
            }
        }, { signal });
    }
}

let popupOverlayEl = null;
let popupOverlayController = null;
let popupOverlayCleanup = null;
let popupOverlayReqToken = 0;

export function closeCharaDetailPopup() {
    popupOverlayReqToken++;
    if (popupOverlayController) {
        popupOverlayController.abort();
        popupOverlayController = null;
    }
    if (popupOverlayEl) {
        popupOverlayEl.remove();
        popupOverlayEl = null;
    }
    document.getElementById('ui-layer')?.classList.remove('chara-detail-popup-open');
    stopVoice();
    const cleanup = popupOverlayCleanup;
    popupOverlayCleanup = null;
    if (typeof cleanup === 'function') cleanup();
}

export async function openCharaDetailPopup(charaId, { cardId = null, nativeRoot = '', onClose = null } = {}) {
    if (!charaId) return false;
    closeCharaDetailPopup();
    const uiLayer = document.getElementById('ui-layer');
    if (!uiLayer) return false;

    const reqToken = ++popupOverlayReqToken;
    const [detailEntry, imgBase] = await Promise.all([
        getCharaDetailEntry(charaId).catch(() => null),
        resolveImageNativeBase().catch(() => nativeRoot || ''),
    ]);
    if (!detailEntry || reqToken !== popupOverlayReqToken) return false;
    startSe(1002);

    const popupArea = document.getElementById('popupArea');
    const prevPopupAreaVisibility = popupArea ? popupArea.style.visibility : '';
    const hadVisiblePopupArea = Boolean(popupArea && popupArea.style.visibility !== 'hidden');
    if (hadVisiblePopupArea) {
        popupArea.style.visibility = 'hidden';
    }

    popupOverlayCleanup = () => {
        if (hadVisiblePopupArea && popupArea) {
            popupArea.style.visibility = prevPopupAreaVisibility;
        }
        onClose?.();
    };

    const overlay = document.createElement('div');
    overlay.id = 'charaDetailPopupOverlay';
    overlay.className = 'cardDetailView charaDetailMode';
    overlay.innerHTML = `
        <span class="collectionBack se_cancel"></span>
        <div class="detailCardName">
            <span class="attIcon"></span>
            <p class="charaName ts_pink"></p>
            <p class="charaKana"></p>
        </div>
        <div class="detailCardImage">
            <div class="cardFrame"></div>
            <img class="cardImg se_tabs" alt="">
            <div class="cardNameSpecial" style="display: none;"></div>
            <div class="zoomImg se_tabs">
                <img alt="">
                <div class="cardNameSpecialZoom" style="display: none;"></div>
                <div class="zoomProfile show">
                    <p class="ts_black"></p>
                    <div class="textToggleBtn sb_gold_02 se_tabs TE"><span class="b_screen"></span>Hide Profile</div>
                </div>
            </div>
            <span class="moviePlayBtn se_tabs TE"></span>
            <span class="voicePlayBtn se_tabs TE"></span>
        </div>
        <ul class="detailTab common_tab t_gold">
            <li data-type="status" class="current se_tabs TE"><span>About</span></li>
            <li data-type="skill" class="se_tabs TE"><span>Skills</span></li>
        </ul>
        <div class="cardDetailWrap status">
            <div class="hiddenWrap">
                <div class="scrollInner">
                    <div class="charaStatus"></div>
                    <div class="charaSkill"></div>
                </div>
            </div>
        </div>
    `;

    uiLayer.classList.add('chara-detail-popup-open');
    uiLayer.appendChild(overlay);
    popupOverlayEl = overlay;

    popupOverlayController = new AbortController();
    const { signal } = popupOverlayController;

    const attEl = overlay.querySelector('.attIcon');
    if (attEl) attEl.className = `attIcon ${String(detailEntry.attributeId || 'light').toLowerCase()}`;

    const nameEl = overlay.querySelector('.charaName');
    if (nameEl) {
        nameEl.textContent = '';
        nameEl.appendChild(document.createTextNode(`${detailEntry.name || ''} `));
        if (detailEntry.title) {
            const titleSpan = document.createElement('span');
            titleSpan.className = 'title ts_pink';
            titleSpan.textContent = detailEntry.title;
            nameEl.appendChild(titleSpan);
        }
    }

    const cards = Array.isArray(detailEntry.cards) && detailEntry.cards.length > 0 ? detailEntry.cards : [];
    const topCard = cards[cards.length - 1];
    const selectedCard = (cardId && cards.find((c) => Number(c.cardId) === Number(cardId))) || topCard;

    const cardImageWrap = overlay.querySelector('.detailCardImage');
    const detailWrap = overlay.querySelector('.cardDetailWrap');
    const hiddenWrap = overlay.querySelector('.hiddenWrap');
    const statusContainer = overlay.querySelector('.charaStatus');
    const skillContainer = overlay.querySelector('.charaSkill');

    if (topCard) {
        applyDetailCardImage(cardImageWrap, {
            detail: detailEntry,
            card: selectedCard,
            frameCard: selectedCard || topCard,
            imgBase,
            showZoomProfile: true,
        });
        bindCardImageActions(cardImageWrap, {
            detail: detailEntry,
            signal,
            isStillActive: () => Boolean(popupOverlayEl && popupOverlayEl.isConnected),
        });
        renderCharaStatusSection(statusContainer, {
            detail: detailEntry,
            topCard: selectedCard || topCard,
            displayCard: selectedCard || topCard,
            imgBase,
            mode: 'collection',
        });
        renderCharaSkillsSection(skillContainer, {
            detail: detailEntry,
            topCard: selectedCard || topCard,
            imgBase,
            includeEnhance: true,
            magiaLevel: 5,
            episodeLevel: 5,
        });
    }

    setupDetailDragScroll(hiddenWrap, signal);

    const detailTab = overlay.querySelector('.detailTab');
    detailTab?.addEventListener('click', (e) => {
        const tab = e.target.closest('li[data-type]');
        if (!tab || tab.classList.contains('off') || tab.classList.contains('current')) return;
        e.preventDefault();
        const type = tab.getAttribute('data-type');
        detailTab.querySelectorAll('li').forEach((t) => t.classList.toggle('current', t === tab));
        if (detailWrap) detailWrap.className = `cardDetailWrap ${type}`;
        if (hiddenWrap) hiddenWrap.scrollTop = 0;
    }, { signal });

    overlay.querySelector('.collectionBack')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        closeCharaDetailPopup();
    }, { signal });

    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (cardImageWrap?.classList.contains('zoom')) {
            cardImageWrap.classList.remove('zoom');
            return;
        }
        closeCharaDetailPopup();
    }, { signal });

    return true;
}
