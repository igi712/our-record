// magica/js/memoria-collection.js — Archive -> Memoria (#/PieceCollection) controller & Memoria detail popup

import { repoUrl } from './paths.js';
import { resolveMaReAssetsBase } from './viewer/model-assets.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from './story/story-loader.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, startSe } from './engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import {
    getPieceSkill,
    getOwnedPieceCounts,
    canMemoriaLimitBreak,
    setPendingComposeTarget,
} from './memoria/memoria-store.js';

const CATALOG_URL = repoUrl('assets/memoriaCatalog.json');
const COLLECTION_BG = 'bg/web/web_0015.ExportJson';
const COLLECTION_BGM = 'bgm02_anime11_hca.hca';
const COLLECTION_X_OFFSET = -262;

// Exact level & stat multiplier tables from original memoriaUtil.js
const BASE_MAX_LV = {
    RANK_1: 10,
    RANK_2: 15,
    RANK_3: 20,
    RANK_4: 30,
    RANK_5: 50
};

const STAT_MULT = {
    RANK_1: [1, 1, 1.05, 1.11, 1.16, 1.22, 1.27, 1.33, 1.38, 1.44, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_2: [1, 1, 1.03, 1.07, 1.1, 1.14, 1.17, 1.21, 1.25, 1.28, 1.32, 1.35, 1.39, 1.42, 1.46, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_3: [1, 1, 1.02, 1.05, 1.07, 1.1, 1.13, 1.15, 1.18, 1.21, 1.23, 1.26, 1.28, 1.31, 1.34, 1.36, 1.39, 1.42, 1.44, 1.47, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5],
    RANK_4: [1, 1, 1.01, 1.03, 1.05, 1.06, 1.08, 1.1, 1.12, 1.13, 1.15, 1.17, 1.18, 1.2, 1.22, 1.24, 1.25, 1.27, 1.29, 1.31, 1.32, 1.34, 1.36, 1.37, 1.39, 1.41, 1.43, 1.44, 1.46, 1.48, 1.5, 1.55, 1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9, 1.95, 2, 2.05, 2.1, 2.15, 2.2, 2.25, 2.3, 2.35, 2.4, 2.45, 2.5]
};

const ATTRIBUTE_LABELS = {
    ALL: '',
    FIRE: 'Flame',
    WATER: 'Aqua',
    TIMBER: 'Forest',
    LIGHT: 'Light',
    DARK: 'Dark'
};

let catalogCache = null;
let imageNativeBaseCache = null;
let activeController = null;
let detailController = null;
let detailCleanup = null;
let iconObserver = null;
let memoriaRequestToken = 0;
let savedScrollTop = 0;

function getMaxLevel(rank, lbCount = 4) {
    const lb = Math.min(4, Math.max(0, Number(lbCount) || 0));
    const base = BASE_MAX_LV[rank] ?? 30;
    return Math.min(50, base + 5 * lb);
}

function getParam(piece, level) {
    const table = STAT_MULT[piece.rank] || STAT_MULT.RANK_4;
    const mult = table[level] ?? table[table.length - 1] ?? 1;
    return {
        hp: Math.floor((piece.hp | 0) * mult) | 0,
        attack: Math.floor((piece.attack | 0) * mult) | 0,
        defense: Math.floor((piece.defense | 0) * mult) | 0
    };
}

async function loadMemoriaCatalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

async function resolveImageNativeBase() {
    if (imageNativeBaseCache) return imageNativeBaseCache;
    const live2dBase = await resolveMaReAssetsBase();
    imageNativeBaseCache = String(live2dBase || '')
        .replace(/\/+$/, '')
        .replace(/\/live2d_v4$/i, '');
    return imageNativeBaseCache;
}

function appendTextWithLineBreaks(el, text) {
    el.textContent = '';
    const parts = String(text || '').split(/＠|<br\s*\/?>/gi);
    parts.forEach((part, idx) => {
        if (idx > 0) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(part));
    });
}

function setupDragScroll(scrollEl, signal) {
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

export function closeMemoriaDetail() {
    if (detailController) {
        detailController.abort();
        detailController = null;
    }
    const existing = document.getElementById('memoriaDetailWrap');
    if (existing) existing.remove();
    document.getElementById('ui-layer')?.classList.remove('memoria-detail-open');
    const cleanup = detailCleanup;
    detailCleanup = null;
    if (typeof cleanup === 'function') cleanup();
}

export async function openMemoriaDetailById(pieceId, { imgBase = '', onClose = null, userPiece = null, onToggleProtect = null } = {}) {
    if (!pieceId) return false;
    const [catalog, resolvedBase] = await Promise.all([
        loadMemoriaCatalog().catch(() => []),
        imgBase ? Promise.resolve(imgBase) : resolveImageNativeBase().catch(() => ''),
    ]);
    const piece = catalog.find((p) => Number(p.pieceId) === Number(pieceId));
    if (!piece) return false;

    const popupArea = document.getElementById('popupArea');
    const prevVis = popupArea ? popupArea.style.visibility : '';
    const hadVisiblePopupArea = Boolean(popupArea && popupArea.style.visibility !== 'hidden');
    if (hadVisiblePopupArea) {
        popupArea.style.visibility = 'hidden';
    }

    openMemoriaDetail(piece, resolvedBase, { userPiece, onToggleProtect });
    detailCleanup = () => {
        if (hadVisiblePopupArea && popupArea) {
            popupArea.style.visibility = prevVis;
        }
        onClose?.();
    };
    return true;
}

const PAR_EX_ARR_DETAIL = [
    0, 100, 110, 120, 130, 140, 160, 190, 230, 280,
    340, 410, 480, 550, 620, 690, 760, 830, 900, 970,
    1040, 1110, 1180, 1250, 1320, 1390, 1460, 1530, 1600, 1670,
    1740, 1810, 1880, 1950, 2020, 2090, 2160, 2230, 2300, 2370,
    2440, 2510, 2580, 2650, 2720, 2790, 2860, 2930, 3000, 3070,
];

export function openMemoriaDetail(piece, imgBase, options = {}) {
    closeMemoriaDetail();
    const uiLayer = document.getElementById('ui-layer');
    if (!uiLayer || !piece) return;
    if (options?.playSe !== false) startSe(1002);

    const userPiece = options?.userPiece || null;
    const lbCount = userPiece ? Math.max(0, Math.min(4, Number(userPiece.lbCount) || 0)) : 4;
    const maxLevel = getMaxLevel(piece.rank, lbCount);
    const level = userPiece ? Math.max(1, Math.min(maxLevel, Number(userPiece.level) || 1)) : maxLevel;
    const experience = userPiece ? Math.max(0, Number(userPiece.experience) || 0) : 0;
    const isMaxLv = level >= maxLevel;
    const reqExp = PAR_EX_ARR_DETAIL[level] || 100;
    const expPct = isMaxLv ? 100 : Math.min(100, Math.floor((experience / reqExp) * 100));
    const nextExpText = isMaxLv ? 'MAX' : String(Math.max(0, reqExp - experience));
    const stats = getParam(piece, level);
    const pieceType = piece.pieceType === 'SKILL' ? 'SKILL' : 'ABILITY';
    const typeLabel = pieceType === 'SKILL' ? 'Skill Type' : 'Ability Type';

    const wrap = document.createElement('div');
    wrap.id = 'memoriaDetailWrap';

    const inner = document.createElement('div');
    inner.className = 'memoriaDetailPopInner';

    const closeBtn = document.createElement('span');
    closeBtn.className = 'closeDefault se_cancel popupCloseBtn TE';
    closeBtn.id = 'memoriaPopClose';
    inner.appendChild(closeBtn);

    const whiteLine = document.createElement('div');
    whiteLine.className = 'whiteLine';
    inner.appendChild(whiteLine);

    // Header name banner
    const nameWrap = document.createElement('div');
    nameWrap.className = `memoriaNameWrap ${pieceType}`;

    const typeIcon = document.createElement('span');
    typeIcon.className = 'memoriaTypeIcon';
    nameWrap.appendChild(typeIcon);

    const nameSpan = document.createElement('span');
    nameSpan.className = 'memoriaName c_white';
    nameSpan.textContent = piece.pieceName || '';
    nameWrap.appendChild(nameSpan);

    const typeName = document.createElement('span');
    typeName.className = 'memoriaTypeName';
    typeName.textContent = typeLabel;
    nameWrap.appendChild(typeName);
    inner.appendChild(nameWrap);

    // Main detail body
    const body = document.createElement('div');
    body.id = 'memoriaDetailPopup';

    // Left card artwork (click to zoom)
    const cardImageWrap = document.createElement('div');
    cardImageWrap.className = 'popupCardImage';
    const cardImg = document.createElement('img');
    const fallbackCardSrc = `${imgBase}/memoria/memoria_${piece.pieceId}_c.png`;
    if (piece.enCardImg) {
        cardImg.onerror = () => {
            cardImg.onerror = null;
            cardImg.src = fallbackCardSrc;
        };
        cardImg.src = `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/memoria/memoria_${piece.pieceId}_c.png`;
    } else {
        cardImg.src = fallbackCardSrc;
    }
    cardImg.alt = piece.pieceName || '';
    cardImageWrap.appendChild(cardImg);
    body.appendChild(cardImageWrap);

    const showActionButtons = Boolean(userPiece && options?.showActionButtons);
    const hideHasNum = Boolean(options?.hideHasNum) || [1147, 1148, 1297, 1298].includes(Number(piece.pieceId));
    const activeSkill = getPieceSkill(piece, lbCount);

    // Right info frame
    const detailWrap = document.createElement('div');
    detailWrap.className = `popupDetailWrap commonFrame5 ${pieceType}${showActionButtons ? '' : ' btnHide'}`;
    detailWrap.id = 'memoriaPopScroll';

    const hideArea = document.createElement('div');
    hideArea.className = 'hideArea';

    const infoWrap = document.createElement('div');
    infoWrap.className = 'infoWrap';

    // Stats block
    const paramWrap = document.createElement('div');
    paramWrap.className = 'paramWrap';

    const cardLevelP = document.createElement('p');
    cardLevelP.className = 'cardLevel';
    const nowLvSpan = document.createElement('span');
    nowLvSpan.className = 'nowLevel c_purple';
    nowLvSpan.textContent = String(level);
    cardLevelP.appendChild(nowLvSpan);
    cardLevelP.appendChild(document.createTextNode(`/${maxLevel}`));
    paramWrap.appendChild(cardLevelP);

    const lbTitle = document.createElement('p');
    lbTitle.className = 'memPopLbTitle c_gold';
    lbTitle.textContent = 'Ascension';
    paramWrap.appendChild(lbTitle);

    const lbList = document.createElement('ul');
    lbList.className = `lbCount_3 thisLb${lbCount}`;
    for (let i = 1; i <= 4; i++) {
        const li = document.createElement('li');
        li.className = `statuslb${i}`;
        lbList.appendChild(li);
    }
    paramWrap.appendChild(lbList);

    const expWrap = document.createElement('div');
    expWrap.className = 'expWrap';
    const expBar = document.createElement('span');
    expBar.className = 'exp';
    expBar.style.width = `${expPct}%`;
    expWrap.appendChild(expBar);
    paramWrap.appendChild(expWrap);

    const expNum = document.createElement('p');
    expNum.className = 'expNum c_gold';
    expNum.textContent = `${expPct}%`;
    paramWrap.appendChild(expNum);

    const nextLvWrap = document.createElement('p');
    nextLvWrap.className = 'nextLvWrap';
    const nextGold = document.createElement('span');
    nextGold.className = 'c_gold';
    nextGold.textContent = 'NEXT';
    const nextExp = document.createElement('span');
    nextExp.className = 'nextExp';
    nextExp.textContent = nextExpText;
    nextLvWrap.appendChild(nextGold);
    nextLvWrap.appendChild(document.createTextNode('\u00A0'));
    nextLvWrap.appendChild(nextExp);
    paramWrap.appendChild(nextLvWrap);

    const hpSpan = document.createElement('span');
    hpSpan.className = 'cardHp';
    hpSpan.textContent = String(stats.hp);
    paramWrap.appendChild(hpSpan);

    const atkSpan = document.createElement('span');
    atkSpan.className = 'cardAttack';
    atkSpan.textContent = String(stats.attack);
    paramWrap.appendChild(atkSpan);

    const defSpan = document.createElement('span');
    defSpan.className = 'cardDefense';
    defSpan.textContent = String(stats.defense);
    paramWrap.appendChild(defSpan);

    infoWrap.appendChild(paramWrap);

    // Stock / Vault owned counts (JP MemoriaPopup `.hasNumWrap`)
    if (!hideHasNum) {
        const counts = getOwnedPieceCounts(piece.pieceId);
        const hasNumWrap = document.createElement('div');
        hasNumWrap.className = 'hasNumWrap';
        hasNumWrap.innerHTML = `
          <dl class="common_dl"><dt>Stock</dt><dd>${counts.stock}</dd></dl>
          <dl class="rowWrap common_dl"><dt>Vault</dt><dd>${counts.vault}</dd></dl>
        `;
        infoWrap.appendChild(hasNumWrap);
    }

    // Skill + Usable + Description block
    const effectiveWrap = document.createElement('div');
    effectiveWrap.className = 'effectiveWrap';

    const cardSkillWrap = document.createElement('div');
    cardSkillWrap.className = 'cardSkillWrap';

    const skillImageSpan = document.createElement('span');
    skillImageSpan.className = 'skillImage';
    if (activeSkill && activeSkill.groupId != null) {
        const skImg = document.createElement('img');
        skImg.src = `${imgBase}/art/icon_skill_${activeSkill.groupId}.png`;
        skImg.alt = '';
        skillImageSpan.appendChild(skImg);
    } else {
        skillImageSpan.textContent = 'All';
    }
    cardSkillWrap.appendChild(skillImageSpan);

    const skillNameSpan = document.createElement('span');
    skillNameSpan.className = `skillName c_white ${pieceType}`;
    skillNameSpan.textContent = activeSkill?.name || '-';
    cardSkillWrap.appendChild(skillNameSpan);

    const skillDescSpan = document.createElement('span');
    skillDescSpan.className = 'skillDescription';
    skillDescSpan.textContent = activeSkill?.shortDescription || '-';
    cardSkillWrap.appendChild(skillDescSpan);

    effectiveWrap.appendChild(cardSkillWrap);

    if (pieceType === 'SKILL' && activeSkill?.intervalTurn != null) {
        const intervalDiv = document.createElement('div');
        intervalDiv.className = 'intervalTurn c_gold';
        intervalDiv.textContent = `Turn(s) Until Available\u00A0${activeSkill.intervalTurn}`;
        effectiveWrap.appendChild(intervalDiv);
    }

    const equipDl = document.createElement('dl');
    equipDl.className = 'equipLimited common_dl';
    const equipDt = document.createElement('dt');
    equipDt.className = 'limitedTitle';
    equipDt.textContent = 'Usable';
    const equipDd = document.createElement('dd');
    equipDd.className = 'canEquip';

    const attLabel = ATTRIBUTE_LABELS[piece.attributeId] || '';
    const charaParts = Array.isArray(piece.charaNames) ? piece.charaNames.filter(Boolean) : [];
    const usableParts = [];
    if (attLabel) usableParts.push(attLabel);
    if (charaParts.length) usableParts.push(charaParts.join(', '));
    equipDd.textContent = usableParts.length ? usableParts.join(' / ') : 'All';

    equipDl.appendChild(equipDt);
    equipDl.appendChild(equipDd);
    effectiveWrap.appendChild(equipDl);

    const hrDiv = document.createElement('div');
    hrDiv.className = 'memoriaHr common_line lc_beige';
    effectiveWrap.appendChild(hrDiv);

    const descDiv = document.createElement('div');
    descDiv.className = 'cardDescription';
    appendTextWithLineBreaks(descDiv, piece.description);
    effectiveWrap.appendChild(descDiv);

    infoWrap.appendChild(effectiveWrap);

    // Illustrator
    const illusDiv = document.createElement('div');
    illusDiv.className = 'illustrator';
    appendTextWithLineBreaks(illusDiv, piece.illustrator || '―');
    infoWrap.appendChild(illusDiv);

    hideArea.appendChild(infoWrap);
    detailWrap.appendChild(hideArea);

    if (showActionButtons) {
        const enhanceBtn = document.createElement('div');
        enhanceBtn.id = 'strengtheningBtn';
        const isLvMax = level >= maxLevel;
        enhanceBtn.className = `sb_pink01 TE se_decide${isLvMax ? ' off' : ''}`;
        enhanceBtn.textContent = 'Enhance';
        detailWrap.appendChild(enhanceBtn);

        const ascendBtn = document.createElement('div');
        ascendBtn.id = 'breakthroughBtn';
        const canAscend = canMemoriaLimitBreak({ ...userPiece, piece });
        ascendBtn.className = `sb_pink01 TE se_decide${canAscend ? '' : ' off'}`;
        ascendBtn.textContent = 'Ascend';
        detailWrap.appendChild(ascendBtn);

        enhanceBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isLvMax || isDragScrollActive()) return;
            setPendingComposeTarget(userPiece.id);
            closeMemoriaDetail();
            window.location.hash = '#/MemoriaCompose/compose';
        });
        ascendBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!canAscend || isDragScrollActive()) return;
            setPendingComposeTarget(userPiece.id);
            closeMemoriaDetail();
            window.location.hash = '#/MemoriaCompose/limitbreak';
        });
    }

    body.appendChild(detailWrap);

    let protectBtn = null;
    if (userPiece && typeof options?.onToggleProtect === 'function') {
        let isProtected = Boolean(userPiece.protect);
        protectBtn = document.createElement('span');
        protectBtn.id = 'memoriaProtect';
        protectBtn.className = `se_decide${isProtected ? ' protected' : ''}`;
        protectBtn.textContent = isProtected ? 'Locked' : 'Lock';
        body.appendChild(protectBtn);

        protectBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive()) return;
            isProtected = !isProtected;
            protectBtn.classList.toggle('protected', isProtected);
            protectBtn.textContent = isProtected ? 'Locked' : 'Lock';
            options.onToggleProtect(isProtected);
        });
    }

    inner.appendChild(body);
    wrap.appendChild(inner);

    uiLayer.classList.add('memoria-detail-open');
    uiLayer.appendChild(wrap);

    // Bind detail popup interactions
    detailController = new AbortController();
    const { signal } = detailController;
    setupDragScroll(hideArea, signal);

    closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        closeMemoriaDetail();
    }, { signal });

    cardImageWrap.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        cardImageWrap.classList.toggle('zoom');
    }, { signal });

    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if (cardImageWrap.classList.contains('zoom')) {
            cardImageWrap.classList.remove('zoom');
            return;
        }
        closeMemoriaDetail();
    }, { signal });
}

function renderMemoriaList(catalog, imgBase) {
    const root = document.getElementById('MemoriaCollection');
    if (!root) return;

    const scrollEl = root.querySelector('#memoriaScrollWrap');
    const wrapInner = root.querySelector('#memoriaWrapInner');
    const countEl = root.querySelector('#info_memoriaCount');
    const capEl = root.querySelector('#info_memoriaCapacity');
    if (!scrollEl || !wrapInner) return;

    if (countEl) countEl.textContent = String(catalog.length);
    if (capEl) capEl.textContent = String(catalog.length);

    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }

    if ('IntersectionObserver' in window) {
        iconObserver = new IntersectionObserver((entries, observer) => {
            for (const entry of entries) {
                if (!entry.isIntersecting) continue;
                const img = entry.target;
                const src = img.dataset.lazySrc;
                if (src) {
                    img.src = src;
                    delete img.dataset.lazySrc;
                }
                observer.unobserve(img);
            }
        }, {
            root: scrollEl,
            rootMargin: '320px 0px 320px 0px',
            threshold: 0
        });
    }

    if (wrapInner.children.length > 0) {
        if (iconObserver) {
            wrapInner.querySelectorAll('img[data-lazy-src]').forEach((img) => iconObserver.observe(img));
        }
        scrollEl.scrollTop = savedScrollTop;
        return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < catalog.length; i++) {
        const piece = catalog[i];
        const tile = document.createElement('div');
        tile.className = `userMemoriaIcon se_decide ${piece.pieceType || 'ABILITY'}`;
        tile.dataset.index = String(i);

        const cardInner = document.createElement('div');
        cardInner.className = 'cardInner';

        const img = document.createElement('img');
        img.alt = piece.pieceName || '';
        img.decoding = 'async';
        const src = `${imgBase}/memoria/memoria_${piece.pieceId}_s.png`;
        if (iconObserver) {
            img.dataset.lazySrc = src;
            iconObserver.observe(img);
        } else {
            img.src = src;
        }

        cardInner.appendChild(img);
        tile.appendChild(cardInner);
        frag.appendChild(tile);
    }

    wrapInner.innerHTML = '';
    wrapInner.appendChild(frag);
    scrollEl.scrollTop = savedScrollTop;
}

function bindEvents(catalog, imgBase) {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('MemoriaCollection');
    if (!root) return;

    const scrollEl = root.querySelector('#memoriaScrollWrap');
    setupDragScroll(scrollEl, signal);
    scrollEl?.addEventListener('scroll', () => {
        savedScrollTop = scrollEl.scrollTop;
    }, { passive: true, signal });

    root.addEventListener('click', (e) => {
        const sizeBtn = e.target.closest('#MemoriaCollection #sizeChange');
        if (sizeBtn) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const memoriaWrap = root.querySelector('#memoriaWrap');
            if (!memoriaWrap) return;
            switch (sizeBtn.dataset.size) {
                case 'smaller':
                    memoriaWrap.classList.add('smaller');
                    sizeBtn.dataset.size = 'smallest';
                    sizeBtn.classList.add('smaller');
                    break;
                case 'smallest':
                    memoriaWrap.classList.remove('smaller');
                    memoriaWrap.classList.add('smallest');
                    sizeBtn.dataset.size = 'normal';
                    sizeBtn.classList.remove('smaller');
                    sizeBtn.classList.add('smallest');
                    break;
                default:
                    memoriaWrap.classList.remove('smallest');
                    sizeBtn.dataset.size = 'smaller';
                    sizeBtn.classList.remove('smallest');
                    break;
            }
            return;
        }

        const tile = e.target.closest('#MemoriaCollection #memoriaWrapInner .userMemoriaIcon');
        if (tile) {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const idx = Number(tile.dataset.index);
            const piece = catalog[idx];
            if (piece) openMemoriaDetail(piece, imgBase, { playSe: false });
        }
    }, { signal });
}

export async function enterMemoriaCollection({
    onBeforeReveal,
    hadLive2d = false,
    fromCollectionTop = false
} = {}) {
    const token = ++memoriaRequestToken;
    closeMemoriaDetail();

    const preloadTask = Promise.all([
        loadMemoriaCatalog(),
        resolveImageNativeBase(),
        preloadBg(COLLECTION_BG).catch((e) => console.warn('[memoria-collection] BG preload error:', e)),
        startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) => console.warn('[memoria-collection] BGM error:', e))
    ]);

    if (fromCollectionTop) {
        await new Promise((r) => setTimeout(r, 60));
        if (token !== memoriaRequestToken) return;
        document.body.classList.add('connecting');
    }

    const connectStart = performance.now();
    const [catalog, imgBase] = await preloadTask;
    if (token !== memoriaRequestToken) return;

    if (fromCollectionTop || hadLive2d) {
        const elapsed = performance.now() - connectStart;
        if (elapsed < 180) {
            await new Promise((r) => setTimeout(r, 180 - elapsed));
        }
        if (token !== memoriaRequestToken) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    clearStageModels();

    await changeBg(COLLECTION_BG, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((e) =>
        console.warn('[memoria-collection] BG change error:', e)
    );
    if (token !== memoriaRequestToken) return;

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    renderMemoriaList(catalog, imgBase);
    bindEvents(catalog, imgBase);

    document.body.classList.remove('connecting');
    const root = document.getElementById('MemoriaCollection');
    root?.classList.remove('fadein');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    if (root) {
        void root.offsetWidth;
        root.classList.add('fadein');
    }
}

export function leaveMemoriaCollection() {
    memoriaRequestToken++;
    closeMemoriaDetail();
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    if (iconObserver) {
        iconObserver.disconnect();
        iconObserver = null;
    }
    const scrollEl = document.querySelector('#MemoriaCollection #memoriaScrollWrap');
    if (scrollEl) savedScrollTop = scrollEl.scrollTop;
    document.getElementById('MemoriaCollection')?.classList.remove('fadein');
}
