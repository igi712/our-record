// magica/js/chara-quest.js — Magical Girl Stories & Costume Stories (#/CharaQuest) controller.

import { repoUrl, magicaUrl } from './paths.js';
import {
    changeBg,
    preloadBg,
    getImageNativeBase,
    setBgPortrait,
    setBgWebcamVideo
} from './engine/bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import {
    clearStageModels,
    getScenarioPlayer,
    stopVoice
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import { openStoryNoticePopup, closeStoryPopup } from './popups.js';
import {
    QUEST_BGM,
    getClearedBattleIds,
    resolveRewardIconSrc
} from './main-quest.js';

const CHARA_CATALOG_URL = repoUrl('assets/charaQuestCatalog.json');
const CHARA_COMMON_BG = Object.freeze({ dir: 'web', file: 'web_common.ExportJson', id: 'web_common' });
const SORT_MEMORY_KEY = 'SortFilterMemoryList';
const SORT_BUCKET_KEY = 'CharaQuest';
const STORAGE_UI_STATE_KEY = 'mrCharaQuestUiState';

const ATTRIBUTES = ['FIRE', 'WATER', 'TIMBER', 'LIGHT', 'DARK', 'VOID'];

let catalogCache = null;
let catalogIndex = null;
let activeController = null;
let sectionController = null;
let routeToken = 0;

let currentViewType = 'CHARA'; // 'CHARA' | 'COSTUME'
let currentAtt = 'ALL';
let sortPrm = ''; // '' | 'newAsc' | 'clearAsc'
let selectedChara = null; // { type: 'CHARA' | 'COSTUME', charaId: number }
let shouldQuickRestore = false;

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function readSortPrm() {
    try {
        const raw = localStorage.getItem(SORT_MEMORY_KEY);
        if (!raw) return '';
        const parsed = JSON.parse(raw);
        const val = parsed?.[SORT_BUCKET_KEY];
        return (val === 'newAsc' || val === 'clearAsc') ? val : '';
    } catch {
        return '';
    }
}

function saveSortPrm(val) {
    try {
        const raw = localStorage.getItem(SORT_MEMORY_KEY);
        const map = raw ? JSON.parse(raw) : {};
        const next = (map && typeof map === 'object') ? map : {};
        next[SORT_BUCKET_KEY] = val;
        localStorage.setItem(SORT_MEMORY_KEY, JSON.stringify(next));
    } catch {}
}

function loadUiState() {
    try {
        const raw = sessionStorage.getItem(STORAGE_UI_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object') ? parsed : null;
    } catch {
        return null;
    }
}

function saveUiState(root) {
    if (!root) return;
    const wrap = root.querySelector('#charaQuestWrap');
    const prev = loadUiState() || {};
    const scrollTopByType = { ...(prev.scrollTopByType || {}) };
    if (wrap && wrap.clientHeight > 0 && !root.querySelector('#charaList')?.classList.contains('hide')) {
        scrollTopByType[currentViewType] = wrap.scrollTop;
    }
    try {
        sessionStorage.setItem(STORAGE_UI_STATE_KEY, JSON.stringify({
            viewType: currentViewType,
            att: currentAtt,
            scrollTopByType,
        }));
    } catch {}
}

export async function loadCharaQuestCatalog() {
    if (catalogCache && catalogIndex) {
        return { catalog: catalogCache, index: catalogIndex };
    }
    const resp = await fetch(CHARA_CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CHARA_CATALOG_URL}: ${resp.status}`);
    const data = await resp.json();
    const sectionById = new Map();
    const charaById = new Map();
    for (const ch of data.chara || []) {
        charaById.set(Number(ch.charaId), ch);
        for (const sec of ch.sections || []) {
            sectionById.set(Number(sec.sectionId), { section: sec, chara: ch, questType: 'CHARA' });
        }
        for (const sec of ch.costumeSections || []) {
            sectionById.set(Number(sec.sectionId), { section: sec, chara: ch, questType: 'COSTUME' });
        }
    }
    catalogCache = data;
    catalogIndex = { sectionById, charaById };
    return { catalog: catalogCache, index: catalogIndex };
}

function computeSectionStatus(section, clearedSet) {
    const battles = Array.isArray(section.battles) ? section.battles : [];
    if (battles.length === 0) return 'new';
    let allCleared = true;
    for (const b of battles) {
        if (!clearedSet.has(Number(b.id))) {
            allCleared = false;
            break;
        }
    }
    // Battles completed via the story viewer count all missions as cleared (matching MainQuest/SubQuest).
    return allCleared ? 'comp' : 'new';
}

function getOrderLabel(prm) {
    if (prm === 'newAsc') return 'Not Cleared';
    if (prm === 'clearAsc') return 'Not Completed';
    return 'No Sort';
}

function updateOrderBtn(root) {
    const btn = root.querySelector('#orderBtn');
    if (btn) btn.textContent = getOrderLabel(sortPrm);
}

function applySortOrder(root) {
    const inner = root.querySelector('#charaQuestInner');
    if (!inner) return;
    const cards = Array.from(inner.querySelectorAll('.charaWrap')).map((dom, origIdx) => {
        const tips = dom.querySelectorAll('.questState li');
        let newFlag = false;
        let clearFlag = false;
        for (const li of tips) {
            if (li.classList.contains('new')) newFlag = true;
            if (li.classList.contains('clear')) clearFlag = true;
        }
        return { dom, origIdx, newFlag, clearFlag };
    });

    cards.sort((a, b) => {
        if (sortPrm === 'newAsc') {
            if (a.newFlag && !b.newFlag) return -1;
            if (!a.newFlag && b.newFlag) return 1;
        } else if (sortPrm === 'clearAsc') {
            if (a.clearFlag && !b.clearFlag) return -1;
            if (!a.clearFlag && b.clearFlag) return 1;
        }
        return a.origIdx - b.origIdx;
    });

    cards.forEach((item, idx) => {
        item.dom.style.order = String(idx);
    });
}

function updateEmptyCaption(root, countsByType) {
    const caption = root.querySelector('#charaQuestCation');
    if (!caption) return;
    const counts = countsByType[currentViewType] || {};
    let visible = 0;
    if (currentAtt === 'ALL') {
        for (const att of ATTRIBUTES) visible += counts[att] || 0;
    } else {
        visible = counts[currentAtt] || 0;
    }
    caption.classList.toggle('none', visible > 0);
}

function buildCharaCardEl(chara, questType, clearedSet) {
    const sections = questType === 'CHARA' ? (chara.sections || []) : (chara.costumeSections || []);
    const el = document.createElement('div');
    const attrClass = String(chara.attributeId || 'LIGHT').toLowerCase();
    el.className = `charaWrap se_decide ${attrClass} ${questType}`;
    el.dataset.charaId = String(chara.charaId);
    el.dataset.questType = questType;

    const attrWrap = document.createElement('div');
    attrWrap.className = 'attribute';
    const attrSpan = document.createElement('span');
    attrSpan.className = `${chara.attributeId || 'LIGHT'} type_f`;
    attrWrap.appendChild(attrSpan);
    el.appendChild(attrWrap);

    const nameEl = document.createElement('p');
    nameEl.className = 'charaName';
    nameEl.textContent = chara.name || '';
    if (chara.title) {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'charaNameTitle';
        titleSpan.textContent = chara.title;
        nameEl.appendChild(titleSpan);
    }
    el.appendChild(nameEl);

    const imgWrap = document.createElement('div');
    imgWrap.className = 'charaImg';
    const img = document.createElement('img');
    img.src = magicaUrl(`resource/image_native/card/image/card_${chara.displayCardId}_f.png`);
    img.alt = '';
    img.loading = 'lazy';
    img.onerror = () => {
        img.onerror = null;
        getImageNativeBase()
            .then((base) => {
                img.src = `${base}/card/image/card_${chara.displayCardId}_f.png`;
            })
            .catch(() => {});
    };
    imgWrap.appendChild(img);
    el.appendChild(imgWrap);

    const ul = document.createElement('ul');
    ul.className = sections.length > 8 ? 'questState multiLine' : 'questState';
    for (const sec of sections) {
        const li = document.createElement('li');
        li.className = computeSectionStatus(sec, clearedSet);
        ul.appendChild(li);
    }
    el.appendChild(ul);

    return el;
}

function renderCharaGrid(root, catalog, clearedSet) {
    const inner = root.querySelector('#charaQuestInner');
    if (!inner) return { countsByType: { CHARA: {}, COSTUME: {} }, badgeByType: { CHARA: 0, COSTUME: 0 } };

    const countsByType = {
        CHARA: { FIRE: 0, WATER: 0, TIMBER: 0, LIGHT: 0, DARK: 0, VOID: 0 },
        COSTUME: { FIRE: 0, WATER: 0, TIMBER: 0, LIGHT: 0, DARK: 0, VOID: 0 },
    };
    const badgeByType = { CHARA: 0, COSTUME: 0 };

    inner.innerHTML = '';
    const frag = document.createDocumentFragment();
    const list = catalog.chara || [];

    for (const chara of list) {
        const attr = chara.attributeId || 'LIGHT';
        if (chara.sections && chara.sections.length > 0) {
            frag.appendChild(buildCharaCardEl(chara, 'CHARA', clearedSet));
            if (attr in countsByType.CHARA) countsByType.CHARA[attr] += 1;
            for (const sec of chara.sections) {
                if (computeSectionStatus(sec, clearedSet) === 'new') badgeByType.CHARA += 1;
            }
        }
    }

    for (const chara of list) {
        const attr = chara.attributeId || 'LIGHT';
        if (chara.costumeSections && chara.costumeSections.length > 0) {
            frag.appendChild(buildCharaCardEl(chara, 'COSTUME', clearedSet));
            if (attr in countsByType.COSTUME) countsByType.COSTUME[attr] += 1;
            for (const sec of chara.costumeSections) {
                if (computeSectionStatus(sec, clearedSet) === 'new') badgeByType.COSTUME += 1;
            }
        }
    }

    inner.appendChild(frag);

    for (const type of ['CHARA', 'COSTUME']) {
        const tab = root.querySelector(`#toggleBtns li.${type}`);
        if (!tab) continue;
        const count = badgeByType[type];
        tab.classList.toggle('batch', count > 0);
        const batchEl = tab.querySelector('.batch');
        if (batchEl) batchEl.textContent = count > 0 ? String(count) : '';
    }

    return { countsByType, badgeByType };
}

function buildSectionRewardNode(section, isCleared, nativeRoot) {
    const span = document.createElement('span');
    span.className = 'treasure';
    const titleDiv = document.createElement('div');
    titleDiv.className = 'title';
    span.appendChild(titleDiv);

    const chestSrc = magicaUrl(`resource/image_web/common/treasure/${String(section.chestColor || 'bronze_close').toLowerCase()}.png`);
    const appendChest = () => {
        const img = document.createElement('img');
        img.src = chestSrc;
        img.alt = '';
        span.appendChild(img);
    };

    if (!isCleared || !section.clearRewardCode) {
        appendChest();
        return span;
    }

    const code = String(section.clearRewardCode).toLowerCase();
    if (code.includes('live2d') || code.includes('doppel')) {
        const parts = code.split('_');
        const miniId = code.includes('live2d') ? `${parts[1]}00` : parts[1];
        const imgWrap = document.createElement('div');
        imgWrap.className = 'imgWrap';

        const charaIcon = document.createElement('div');
        charaIcon.className = 'charaIcon';
        const maskWrap = document.createElement('div');
        maskWrap.className = 'maskWrap';
        const miniImg = document.createElement('img');
        miniImg.src = nativeRoot ? `${nativeRoot}/mini/image/mini_${miniId}_d.png` : chestSrc;
        miniImg.alt = '';
        miniImg.onerror = () => { miniImg.style.visibility = 'hidden'; };
        maskWrap.appendChild(miniImg);
        charaIcon.appendChild(maskWrap);
        imgWrap.appendChild(charaIcon);

        const overlay = document.createElement('img');
        overlay.src = magicaUrl(`resource/image_web/item/main/${code.includes('live2d') ? 'live2d' : 'doppel'}.png`);
        overlay.alt = '';
        imgWrap.appendChild(overlay);

        span.appendChild(imgWrap);
        return span;
    }

    if (code.includes('piece')) {
        const pieceId = code.split('_')[1];
        const img = document.createElement('img');
        img.src = nativeRoot ? `${nativeRoot}/memoria/memoria_${pieceId}_s.png` : chestSrc;
        img.alt = '';
        img.onerror = () => {
            img.onerror = null;
            img.src = chestSrc;
        };
        span.appendChild(img);
        return span;
    }

    if (code.includes('gem')) {
        const charaId = code.split('_')[1];
        const imgWrap = document.createElement('div');
        imgWrap.className = 'imgWrap';
        const frameImg = document.createElement('img');
        frameImg.src = magicaUrl('resource/image_web/item/frame/item_frame03.png');
        frameImg.alt = '';
        imgWrap.appendChild(frameImg);
        const charaImg = document.createElement('img');
        charaImg.src = nativeRoot ? `${nativeRoot}/chara/chara_${charaId}_h.png` : chestSrc;
        charaImg.alt = '';
        charaImg.onerror = () => {
            charaImg.onerror = null;
            charaImg.src = chestSrc;
        };
        imgWrap.appendChild(charaImg);
        span.appendChild(imgWrap);
        return span;
    }

    const img = document.createElement('img');
    img.src = resolveRewardIconSrc(section.clearRewardCode, section.chestColor, true);
    img.alt = '';
    img.onerror = () => {
        img.onerror = null;
        img.src = chestSrc;
    };
    span.appendChild(img);
    return span;
}

function pickRandomQuote(chara) {
    const msgs = chara?.messages || {};
    const validIds = [6, 7, 8, 9, 10, 11].filter((id) => msgs[id]);
    let chosenId = null;
    if (validIds.length > 0) {
        chosenId = validIds[Math.floor(Math.random() * validIds.length)];
    } else {
        const fallbackKeys = Object.keys(msgs).filter((k) => msgs[k]);
        if (fallbackKeys.length > 0) {
            chosenId = Number(fallbackKeys[Math.floor(Math.random() * fallbackKeys.length)]);
        }
    }
    const text = chosenId != null ? String(msgs[chosenId] || '') : '';
    const voiceId = chosenId != null ? String(chosenId).padStart(2, '0') : null;
    return {
        messageId: chosenId,
        text,
        voiceFile: voiceId ? `vo_char_${chara.charaId}_00_${voiceId}_hca.hca` : null,
    };
}

function playCharaQuoteVoice(voiceFile) {
    if (!voiceFile) return;
    try {
        const player = getScenarioPlayer();
        player.voice.play(voiceFile).catch(() => {
            // Optional voice asset — fail softly for unvoiced characters or missing files.
        });
    } catch {}
}

function teardownSectionView() {
    if (sectionController) {
        sectionController.abort();
        sectionController = null;
    }
    stopVoice();
    const root = document.getElementById('CharaQuest');
    if (!root) return;
    const secWrap = root.querySelector('#charaSection');
    if (secWrap) {
        secWrap.className = 'hide';
        secWrap.innerHTML = '';
    }
}

function showCharaListView(root) {
    teardownSectionView();
    selectedChara = null;
    const orderBtn = root.querySelector('#orderBtn');
    const charaList = root.querySelector('#charaList');
    const linkWrap = root.querySelector('#questLinkBtnWrap');
    if (orderBtn) orderBtn.style.display = '';
    if (charaList) charaList.className = 'show';
    if (linkWrap) linkWrap.className = '';
}

function bindDragScroll(scrollEl, signal) {
    let dragging = false;
    let moved = false;
    let startY = 0;
    let startScrollTop = 0;

    scrollEl.addEventListener('dragstart', (e) => e.preventDefault(), { signal });

    scrollEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.pointerType === 'touch') return;
        dragging = true;
        moved = false;
        startY = e.clientY;
        startScrollTop = scrollEl.scrollTop;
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
            scrollEl.scrollTop = startScrollTop - dy;
        }
    }, { signal });

    const finishDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll();
    };
    window.addEventListener('pointerup', finishDrag, { signal });
    window.addEventListener('pointercancel', finishDrag, { signal });
}

function bindTouchFeedback(root, signal) {
    let pressed = null;
    const clear = () => {
        if (pressed) {
            pressed.classList.remove('touch');
            pressed = null;
        }
    };
    root.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.TE');
        if (!el || el.classList.contains('off')) return;
        clear();
        pressed = el;
        el.classList.add('touch');
    }, { signal });
    window.addEventListener('pointerup', clear, { signal });
    window.addEventListener('pointercancel', clear, { signal });
    signal.addEventListener('abort', clear);
}

async function openCharaSection(root, chara, questType, { skipIntro = false, token } = {}) {
    teardownSectionView();
    const secWrap = root.querySelector('#charaSection');
    const orderBtn = root.querySelector('#orderBtn');
    const charaList = root.querySelector('#charaList');
    const linkWrap = root.querySelector('#questLinkBtnWrap');
    if (!secWrap) return;

    selectedChara = { type: questType, charaId: Number(chara.charaId) };
    if (orderBtn) orderBtn.style.display = 'none';
    if (charaList) charaList.className = 'hide';
    if (linkWrap) linkWrap.className = 'hide';

    const quote = pickRandomQuote(chara);
    const quoteHtml = escapeHtml(quote.text).replace(/[＠@]/g, '<br>');
    const titleHtml = chara.title
        ? `<span class="animNameTitle c_white">${escapeHtml(chara.title)}</span>`
        : '';
    const listTitleHtml = chara.title
        ? `<span class="charaNameTitle c_white"> ${escapeHtml(chara.title)}</span>`
        : '';

    secWrap.innerHTML = `
        <div class="charaImg${skipIntro ? ' animEnd' : ''}">
            <img alt="">
        </div>
        <div id="animationWrap1"${skipIntro ? ' class="off"' : ''}>
            <div class="animName">${escapeHtml(chara.name)}${titleHtml}</div>
            <div class="charaNameLine"></div>
            <div class="charaNameBg"></div>
            <div class="twinkle1"></div>
            <div class="twinkle2"></div>
            <div class="charaText">${quoteHtml}</div>
        </div>
        <div id="animationWrap2"${skipIntro ? ' class="off"' : ''}>
            <div class="patternbg1"></div>
            <div class="patternbg2"></div>
            <div class="patternbg3"></div>
            <div class="patternbg4"></div>
        </div>
        <div id="questListWrap" class="${skipIntro ? '' : 'off'}">
            <div class="sectionType"></div>
            <div class="sectionName">
                <span class="attribute"><span class="${escapeHtml(chara.attributeId || 'LIGHT')} type_f"></span></span>${escapeHtml(chara.name)}${listTitleHtml}
                <div class="sectionNameHr"></div>
            </div>
            <div id="questList">
                <ul class="sectionList"></ul>
            </div>
        </div>
    `;

    // Resolve splash art card_<displayCardId>_l.png from remote/local image_native root
    let nativeRoot = '';
    const splashImg = secWrap.querySelector('.charaImg img');
    try {
        nativeRoot = await getImageNativeBase();
    } catch {}
    if (token !== routeToken) return;
    if (splashImg && nativeRoot) {
        splashImg.src = `${nativeRoot}/card/image/card_${chara.displayCardId}_l.png`;
    }

    // Build section list sorted highest genericIndex first (Doppel, Ep.3, Ep.2, Ep.1)
    const sectionListEl = secWrap.querySelector('#questList .sectionList');
    const clearedSet = getClearedBattleIds();
    const rawSections = questType === 'CHARA' ? (chara.sections || []) : (chara.costumeSections || []);
    const orderedSections = rawSections.slice().sort((a, b) => (b.genericIndex || 0) - (a.genericIndex || 0));

    if (sectionListEl) {
        const frag = document.createDocumentFragment();
        for (const sec of orderedSections) {
            const li = document.createElement('li');
            li.className = 'section se_decide';
            li.dataset.sectionId = String(sec.sectionId);

            const status = computeSectionStatus(sec, clearedSet);
            const stateSpan = document.createElement('span');
            stateSpan.className = `sectionState ${status}`;
            li.appendChild(stateSpan);

            li.appendChild(buildSectionRewardNode(sec, status !== 'new', nativeRoot));

            const idx = Number(sec.genericIndex || 0);
            if (idx > 0 && idx < 4) {
                const noSpan = document.createElement('span');
                noSpan.className = 'sectionNo';
                noSpan.textContent = `Ep.${idx}`;
                li.appendChild(noSpan);
            } else if (idx === 4) {
                const noSpan = document.createElement('span');
                noSpan.className = 'sectionNo';
                noSpan.textContent = 'Doppel';
                li.appendChild(noSpan);
            }

            const titleSpan = document.createElement('span');
            titleSpan.className = 'sectionTitle';
            titleSpan.textContent = sec.title || '';
            li.appendChild(titleSpan);

            if (questType === 'COSTUME' && sec.costumeTitle) {
                const costSpan = document.createElement('span');
                costSpan.className = 'costumeTitle';
                costSpan.textContent = sec.costumeTitle;
                li.appendChild(costSpan);
            }

            const tipWrap = document.createElement('span');
            tipWrap.className = 'questTip';
            for (const b of sec.battles || []) {
                const tip = document.createElement('span');
                tip.className = clearedSet.has(Number(b.id)) ? 'comp' : 'new';
                tipWrap.appendChild(tip);
            }
            li.appendChild(tipWrap);

            frag.appendChild(li);
        }
        sectionListEl.appendChild(frag);
    }

    secWrap.className = 'show';

    const controller = new AbortController();
    sectionController = controller;
    const { signal } = controller;

    const animWrap1 = secWrap.querySelector('#animationWrap1');
    const animWrap2 = secWrap.querySelector('#animationWrap2');
    const questListWrap = secWrap.querySelector('#questListWrap');
    const questListScroll = secWrap.querySelector('#questList');
    const charaImgEl = secWrap.querySelector('.charaImg');
    const patternbg4 = secWrap.querySelector('.patternbg4');

    let introFinished = skipIntro;
    const finishIntro = ({ stopAudio = false } = {}) => {
        if (introFinished) return;
        introFinished = true;
        charaImgEl?.classList.add('animEnd');
        animWrap1?.classList.add('off');
        animWrap2?.classList.add('off');
        questListWrap?.classList.remove('off');
        if (stopAudio) stopVoice();
    };

    if (!skipIntro) {
        animWrap1?.addEventListener('click', () => {
            if (isDragScrollActive()) return;
            finishIntro({ stopAudio: true });
        }, { signal });
        patternbg4?.addEventListener('animationend', () => {
            finishIntro({ stopAudio: false });
        }, { signal });
        setTimeout(() => {
            if (token !== routeToken || signal.aborted || introFinished) return;
            playCharaQuoteVoice(quote.voiceFile);
        }, 20);
    }

    if (questListScroll) {
        bindDragScroll(questListScroll, signal);
    }

    sectionListEl?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const secEl = e.target.closest('.section[data-section-id]');
        if (!secEl) return;
        const sectionId = Number(secEl.dataset.sectionId);
        if (!sectionId) return;
        shouldQuickRestore = true;
        saveUiState(root);
        stopVoice();
        window.location.hash = `#/QuestBattleSelect/${sectionId}`;
    }, { signal });
}

export function handleCharaQuestBack() {
    const root = document.getElementById('CharaQuest');
    if (!root) return false;
    const secWrap = root.querySelector('#charaSection');
    if (secWrap && secWrap.classList.contains('show')) {
        shouldQuickRestore = false;
        showCharaListView(root);
        return true;
    }
    return false;
}

export async function enterCharaQuest({ fromRoute = null, releaseOutgoing, onReadyChrome, onReveal, onBeforeReveal } = {}) {
    const token = ++routeToken;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    teardownSectionView();

    setBgWebcamVideo(null);
    setBgPortrait(false);

    const root = document.getElementById('CharaQuest');
    if (!root) return;

    const fromMyPage = fromRoute === 'MyPage';
    const fromBattleSelect = fromRoute === 'QuestBattleSelect';
    const minConnectMs = fromMyPage ? 180 : (fromRoute ? 140 : 0);
    const connectStart = performance.now();

    const bgmPrepPromise = prepareBgm(QUEST_BGM).catch((err) => {
        console.warn('[chara-quest] Quest BGM pre-decode failed:', err);
    });
    const bgPrepPromise = preloadBg(CHARA_COMMON_BG).catch((err) => {
        console.warn('[chara-quest] web_common BG preload failed:', err);
    });

    const { catalog, index } = await loadCharaQuestCatalog();
    if (token !== routeToken) return;

    // Deep-link support: #/CharaQuest?chara=<charaId>
    const hashQueryIdx = window.location.hash.indexOf('?');
    const hashParams = hashQueryIdx >= 0 ? new URLSearchParams(window.location.hash.slice(hashQueryIdx + 1)) : null;
    const reqCharaId = Number(hashParams?.get('chara'));
    const deepLinkChara = reqCharaId ? index.charaById.get(reqCharaId) : null;

    const savedUi = loadUiState();
    sortPrm = readSortPrm();

    if (deepLinkChara) {
        currentViewType = 'CHARA';
    } else if (fromBattleSelect && shouldQuickRestore && selectedChara) {
        currentViewType = selectedChara.type;
    } else if (savedUi?.viewType === 'COSTUME' || savedUi?.viewType === 'CHARA') {
        currentViewType = savedUi.viewType;
    } else {
        currentViewType = 'CHARA';
    }

    if (savedUi?.att && (savedUi.att === 'ALL' || ATTRIBUTES.includes(savedUi.att))) {
        currentAtt = savedUi.att;
    } else {
        currentAtt = 'ALL';
    }

    const clearedSet = getClearedBattleIds();
    const { countsByType } = renderCharaGrid(root, catalog, clearedSet);

    const applyViewAndFilter = () => {
        root.className = currentViewType;
        root.querySelectorAll('#toggleBtns li[data-type]').forEach((li) => {
            li.classList.toggle('current', li.dataset.type === currentViewType);
        });
        const inner = root.querySelector('#charaQuestInner');
        if (inner) {
            inner.className = `charaQuestInner ${currentAtt.toLowerCase()}`;
        }
        root.querySelectorAll('#tabArea .tabBtns li[data-att]').forEach((li) => {
            li.classList.toggle('current', li.dataset.att === currentAtt);
        });
        updateOrderBtn(root);
        applySortOrder(root);
        updateEmptyCaption(root, countsByType);
    };

    applyViewAndFilter();

    const charaListEl = root.querySelector('#charaList');
    const linkWrap = root.querySelector('#questLinkBtnWrap');
    const orderBtn = root.querySelector('#orderBtn');
    if (charaListEl) charaListEl.className = 'show';
    if (linkWrap) linkWrap.className = '';
    if (orderBtn) orderBtn.style.display = '';

    const gridWrap = root.querySelector('#charaQuestWrap');
    const savedScroll = savedUi?.scrollTopByType?.[currentViewType] ?? 0;

    await Promise.all([bgmPrepPromise, bgPrepPromise]);
    if (token !== routeToken) return;

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    // 1. Keep previous tab hidden + Connecting... visible while BG crossfades
    if (fromMyPage) {
        releaseOutgoing?.();
        clearStageModels();
        startBgm(QUEST_BGM, { crossfadeMs: 1500 }).catch(() => {});
        await waitMs(120);
        if (token !== routeToken) return;
    } else {
        releaseOutgoing?.();
        clearStageModels();
        startBgm(QUEST_BGM).catch(() => {});
    }

    const bgFadeMs = fromMyPage ? 300 : (fromRoute ? 260 : 0);
    await changeBg(CHARA_COMMON_BG, { crossfadeMs: bgFadeMs, waitForCrossfade: bgFadeMs > 0 }).catch((err) => {
        console.warn('[chara-quest] web_common BG failed:', err);
    });
    if (token !== routeToken) return;

    // 2. Connecting... disappears, then MGS UI fades in
    const restoreQuickChara = deepLinkChara
        ? deepLinkChara
        : (fromBattleSelect && shouldQuickRestore && selectedChara
            ? index.charaById.get(selectedChara.charaId)
            : null);
    if (restoreQuickChara) {
        const targetType = deepLinkChara ? 'CHARA' : selectedChara.type;
        shouldQuickRestore = false;
        await openCharaSection(root, restoreQuickChara, targetType, { skipIntro: true, token });
        if (token !== routeToken) return;
    } else {
        shouldQuickRestore = false;
        selectedChara = null;
    }

    onReadyChrome?.();

    const revealPromise = typeof onReveal === 'function'
        ? onReveal()
        : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);

    if (gridWrap) {
        gridWrap.scrollTop = savedScroll;
        requestAnimationFrame(() => {
            if (token !== routeToken) return;
            gridWrap.scrollTop = savedScroll;
        });
    }

    await revealPromise;
    if (token !== routeToken) return;

    const controller = new AbortController();
    activeController = controller;
    const { signal } = controller;

    bindTouchFeedback(root, signal);
    if (gridWrap) bindDragScroll(gridWrap, signal);

    // Magical Girls / Costumes toggle
    root.querySelector('#toggleBtns')?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const li = e.target.closest('li[data-type]');
        if (!li) return;
        const nextType = li.dataset.type;
        if (nextType !== 'CHARA' && nextType !== 'COSTUME') return;
        if (nextType === currentViewType) return;
        saveUiState(root);
        currentViewType = nextType;
        applyViewAndFilter();
        const nextScroll = loadUiState()?.scrollTopByType?.[currentViewType] ?? 0;
        if (gridWrap) gridWrap.scrollTop = nextScroll;
    }, { signal });

    // Attribute filter tabs
    root.querySelector('#tabArea .tabBtns')?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const li = e.target.closest('li[data-att]');
        if (!li) return;
        const nextAtt = li.dataset.att;
        if (!nextAtt || nextAtt === currentAtt) return;
        currentAtt = nextAtt;
        applyViewAndFilter();
        if (gridWrap) gridWrap.scrollTop = 0;
    }, { signal });

    // Sort toggle button
    orderBtn?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        if (sortPrm === '') sortPrm = 'newAsc';
        else if (sortPrm === 'newAsc') sortPrm = 'clearAsc';
        else sortPrm = '';
        saveSortPrm(sortPrm);
        updateOrderBtn(root);
        applySortOrder(root);
        if (gridWrap) gridWrap.scrollTop = 0;
    }, { signal });

    // Character card tap -> splash intro + voice + episode list
    root.querySelector('#charaQuestInner')?.addEventListener('click', (e) => {
        if (isDragScrollActive()) return;
        const card = e.target.closest('.charaWrap[data-chara-id]');
        if (!card) return;
        const cid = Number(card.dataset.charaId);
        const type = card.dataset.questType === 'COSTUME' ? 'COSTUME' : 'CHARA';
        const chara = index.charaById.get(cid);
        if (!chara) return;
        saveUiState(root);
        openCharaSection(root, chara, type, { skipIntro: false, token });
    }, { signal });

    // Bottom Quest Tab Bar
    root.querySelector('#questLinkBtnWrap')?.addEventListener('click', (e) => {
        const li = e.target.closest('li[data-href]');
        if (!li || li.classList.contains('current')) return;
        const href = li.dataset.href;
        if (href === '#/MainQuest' || href === '#/SubQuest' || href === '#/EventQuest') {
            shouldQuickRestore = false;
            saveUiState(root);
            window.location.hash = href;
        }
    }, { signal });
}

export function leaveCharaQuest() {
    routeToken++;
    closeStoryPopup({ immediate: true });
    const root = document.getElementById('CharaQuest');
    if (root) saveUiState(root);
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    teardownSectionView();
}
