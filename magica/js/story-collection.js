// magica/js/story-collection.js — Archive -> Stories (#/StoryCollection) controller

import { repoUrl, magicaUrl } from './paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm, stopBgm } from './engine/audio.js';
import { playUsmMovie, stopUsmMovie, isUsmMoviePlaying } from './engine/usm-player.js';
import { playStory, stopStoryPlayer, isStoryPlaying, getStoryBookmark } from './story/story-player.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    clearStageModels
} from './engine/l2d-stage.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import {
    openStoryOutlinePopup,
    openStoryGalleryPopup,
    openStoryNoticePopup,
    closeStoryPopup
} from './popups.js';

const CATALOG_URL = repoUrl('assets/storyCatalog.json');
const COLLECTION_BG = 'bg/web/web_0015.ExportJson';
const COLLECTION_BGM = 'bgm02_anime11_hca.hca';
const COLLECTION_X_OFFSET = -262;
const STORAGE_CONTINUOUS_KEY = 'continuousPlayFlag';
const STORAGE_UI_STATE_KEY = 'mrStoryCollectionUiState';

function loadStoryCollectionUiState() {
    try {
        const raw = sessionStorage.getItem(STORAGE_UI_STATE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
        return null;
    }
}

function captureStoryCollectionUiState() {
    const root = document.getElementById('StoryCollection');
    if (!root) return null;
    const prev = loadStoryCollectionUiState() || {};
    const openChaptersByTab = { ...(prev.openChaptersByTab || {}) };
    const scrollTopByTab = { ...(prev.scrollTopByTab || {}) };

    for (const tabKey of renderedTabs) {
        const tabEl = root.querySelector(`#${tabKey}`);
        if (!tabEl) continue;
        openChaptersByTab[tabKey] = storySearchTouchedTabs.has(tabKey)
            ? storySearchTouchedTabs.get(tabKey)
            : captureTabOpenChapterKeys(tabEl);
        const wrap = root.querySelector(`#${tabKey}HiddenWrap`);
        if (wrap) scrollTopByTab[tabKey] = wrap.scrollTop;
    }

    const tabScrollEl = root.querySelector('#storyTabScroll');
    const state = {
        activeTab,
        tabScrollTop: tabScrollEl ? tabScrollEl.scrollTop : (prev.tabScrollTop || 0),
        openChaptersByTab,
        scrollTopByTab
    };
    try {
        sessionStorage.setItem(STORAGE_UI_STATE_KEY, JSON.stringify(state));
    } catch {}
    return state;
}

function restoreStoryCollectionScroll(state) {
    const root = document.getElementById('StoryCollection');
    if (!state || !root) return;
    const apply = () => {
        const tabScrollEl = root.querySelector('#storyTabScroll');
        if (tabScrollEl && Number.isFinite(state.tabScrollTop)) {
            tabScrollEl.scrollTop = state.tabScrollTop;
        }
        const activeScrollEl = root.querySelector(`#${activeTab}HiddenWrap`);
        const savedY = state.scrollTopByTab?.[activeTab];
        if (activeScrollEl && Number.isFinite(savedY)) {
            activeScrollEl.scrollTop = savedY;
        }
    };
    apply();
    requestAnimationFrame(apply);
}
const PROLOGUE_STORIES = [
    '000001-1',
    '000002-1',
    '000003-1',
    '000003-2',
    '000003-3',
    '000003-4',
    '000003-5'
];

const MOVIE_PATHS = {
    ep1opening: 'resource/movie/other/op_movie.usm',
    ep1ending: 'resource/movie/other/102005_epilogue.usm',
    ep1ending_mn: 'resource/movie/other/102005_epilogue_mn.usm',
    ep2opening: 'resource/movie/other/op_movie2.usm',
    ep2ending: 'resource/movie/other/103305_epilogue.usm'
};

let catalogCache = null;
let activeController = null;
let storyCollectionToken = 0;
let activeTab = 'main';
let continuousPlay = false;
let renderedTabs = new Set();
let storySearchTouchedTabs = new Map();

// Search UX: wait for a typing pause before filtering/expanding, and only auto-expand
// when the query is specific enough (not a 1-char prefix and not dozens of matches).
const STORY_SEARCH_DEBOUNCE_MS = 250;
const STORY_SEARCH_MIN_AUTO_EXPAND_CHARS = 2;
const STORY_SEARCH_MAX_AUTO_EXPAND_CHAPTERS = 6;

async function loadStoryCatalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

function splitStoryIds(raw) {
    if (Array.isArray(raw)) return raw.filter(Boolean);
    return String(raw || '')
        .replace(/:/g, ',')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
}

let storyCatalogBaseIdMap = null;

function buildBaseIdMap(catalog) {
    if (storyCatalogBaseIdMap) return storyCatalogBaseIdMap;
    const map = new Map();
    const register = (raw) => {
        for (const fullId of splitStoryIds(raw)) {
            const uIdx = fullId.indexOf('_');
            if (uIdx > 0) {
                const base = fullId.slice(0, uIdx);
                if (!map.has(base)) map.set(base, fullId);
            }
        }
    };
    const walk = (node) => {
        if (!node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            for (const item of node) walk(item);
            return;
        }
        if (typeof node.storyIds === 'string') register(node.storyIds);
        if (Array.isArray(node.storyArr)) {
            for (const s of node.storyArr) {
                if (typeof s === 'string') register(s);
                else if (s && typeof s.storyId === 'string') register(s.storyId);
            }
        }
        for (const val of Object.values(node)) {
            if (val && typeof val === 'object') walk(val);
        }
    };
    walk(catalog);
    storyCatalogBaseIdMap = map;
    return map;
}

function resolveCatalogStoryIds(ids, catalog) {
    if (!catalog) return ids;
    const map = buildBaseIdMap(catalog);
    return ids.map((id) => (id.includes('_') ? id : (map.get(id) || id)));
}

function parseStoryRouteParams(hash = window.location.hash) {
    const raw = String(hash || '');
    const qIdx = raw.indexOf('?');
    const pathPart = qIdx >= 0 ? raw.slice(0, qIdx) : raw;
    const queryPart = qIdx >= 0 ? raw.slice(qIdx + 1) : '';
    const params = new URLSearchParams(queryPart);

    let storyParam = params.get('story') || '';
    if (!storyParam && pathPart.startsWith('#/StoryPlayer/')) {
        storyParam = decodeURIComponent(pathPart.slice('#/StoryPlayer/'.length)).replace(/\/+$/, '');
    }
    const storyIds = splitStoryIds(storyParam);
    const turnVal = Number(params.get('turn'));
    const startTurn = Number.isInteger(turnVal) && turnVal > 0 ? turnVal : 0;
    return { storyIds, startTurn };
}

function setStoryCollectionHash(ids = null, startTurn = 0) {
    try {
        if (!window.location.hash.startsWith('#/StoryCollection') && !window.location.hash.startsWith('#/StoryPlayer')) {
            return;
        }
        if (Array.isArray(ids) && ids.length > 0) {
            const q = new URLSearchParams();
            q.set('story', ids.join(','));
            if (startTurn > 0) q.set('turn', String(startTurn));
            history.replaceState(null, '', `#/StoryCollection?${q.toString()}`);
        } else {
            history.replaceState(null, '', '#/StoryCollection');
        }
    } catch {}
}

// --- Clean hooks for future Story Player / USM Movie Player / MagiRepo ---

export async function handleStoryPlayback(storyIds, meta = {}) {
    if (isStoryPlaying() || isUsmMoviePlaying()) return;
    if (meta.mirrorBattle) {
        openStoryNoticePopup({
            title: 'Story Confirmation',
            message: 'Arc 2 Chapter 12 Mirror Battle is an interactive battle sequence, not a story script.'
        });
        return;
    }

    const ids = splitStoryIds(storyIds);
    console.info('[story-collection] playStory:', meta, ids);
    if (ids.length === 0) {
        openStoryNoticePopup({
            title: 'Story Confirmation',
            message: 'There is no story available.'
        });
        return;
    }

    const token = storyCollectionToken;
    const root = document.getElementById('StoryCollection');
    const savedUiState = captureStoryCollectionUiState();
    stopBgm({ fadeMs: 220 }).catch((e) => console.warn('[story-collection] stopBgm error:', e));
    setStoryCollectionHash(ids, Number(meta.startTurn) || 0);

    try {
        await playStory(ids, meta);
        if (token === storyCollectionToken) {
            setStoryCollectionHash(null);
            root.querySelector('#middlePlayBtn')?.classList.toggle('on', Boolean(getStoryBookmark()));
            restoreStoryCollectionScroll(savedUiState);
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) =>
                console.warn('[story-collection] BGM resume error:', e)
            );
        }
    } catch (err) {
        console.warn('[story-collection] Story playback failed:', ids[0], err);
        if (token === storyCollectionToken) {
            setStoryCollectionHash(null);
            root.querySelector('#middlePlayBtn')?.classList.toggle('on', Boolean(getStoryBookmark()));
            restoreStoryCollectionScroll(savedUiState);
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) =>
                console.warn('[story-collection] BGM resume error:', e)
            );
            openStoryNoticePopup({
                title: 'Story Playback',
                message: err?.message || 'Failed to load story data.'
            });
        }
    }
}

export async function handleMoviePlayback(movieId) {
    if (isUsmMoviePlaying()) return;
    const moviePath = MOVIE_PATHS[movieId] || '';
    console.info('[story-collection] playMovie:', { movieId, moviePath });
    if (!moviePath) {
        openStoryNoticePopup({
            title: 'Movie Playback',
            message: 'The selected movie is not available.'
        });
        return;
    }

    const token = storyCollectionToken;
    // Start playUsmMovie synchronously within the click gesture so AudioContext unlocks cleanly.
    const playPromise = playUsmMovie(moviePath);
    stopBgm({ fadeMs: 220 }).catch((e) => console.warn('[story-collection] stopBgm error:', e));

    try {
        await playPromise;
        if (token === storyCollectionToken) {
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) =>
                console.warn('[story-collection] BGM resume error:', e)
            );
        }
    } catch (err) {
        console.warn('[story-collection] Movie playback failed:', movieId, err);
        if (token === storyCollectionToken) {
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) =>
                console.warn('[story-collection] BGM resume error:', e)
            );
            openStoryNoticePopup({
                title: 'Movie Playback',
                message: err?.message || 'Failed to play the movie.'
            });
        }
    }
}

export function handleMagiRepoClick() {
    window.location.hash = '#/MagiRepo';
}

// --- DOM Builders ---

function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    return el;
}

function createGoldBtn(className, upperText, mainText) {
    const p = createEl('p', `sb_gold_01 TE ${className}`);
    p.appendChild(createEl('span', 'b_screen'));
    if (upperText) {
        p.appendChild(createEl('span', 'buttonUpper c_gold', upperText));
        p.appendChild(document.createElement('br'));
    }
    p.appendChild(document.createTextNode(mainText));
    return p;
}

function createBannerImage(relPath, fallbackTitle) {
    const img = document.createElement('img');
    img.className = 'titleWrapper';
    img.loading = 'lazy';
    img.alt = fallbackTitle || '';
    img.src = magicaUrl(`resource/image_web/${relPath}`);
    img.addEventListener('error', () => {
        const parent = img.parentElement;
        if (!parent) return;
        img.remove();
        parent.appendChild(createEl('span', 'bannerFallback', fallbackTitle || 'Story'));
    }, { once: true });
    return img;
}

function createStaticPrologueWrap() {
    const wrap = createEl('div', 'wrap');

    const titleWrap = createEl('div', 'chapterTitleWrap commonFrame4 se_tabs');
    titleWrap.dataset.chapter = '00';
    titleWrap.appendChild(createEl('h3', 'chapterNumber', 'Prologue'));
    titleWrap.appendChild(createEl('div', 'panArrow chapterIdPan00'));
    wrap.appendChild(titleWrap);

    const listWrap = createEl('div', 'sectionListWrap chapterId00');
    const secWrap = createEl('div', 'sectionWrap commonFrame3 CLEARED');
    secWrap.appendChild(createEl('span', 'sectionTitle', 'Again, Another Witch'));
    secWrap.appendChild(createEl('h2', 'sectionNumber', 'Prologue'));
    const startBtn = createGoldBtn('se_decide storyStart prologueStart', 'CLEAR', 'Playback');
    startBtn.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        handleStoryPlayback(PROLOGUE_STORIES, { tab: 'main', chapterId: 0, title: 'Prologue' });
    });
    secWrap.appendChild(startBtn);
    listWrap.appendChild(secWrap);
    wrap.appendChild(listWrap);

    return wrap;
}

function createStandardChapterWrap(chapter, tabKey, catalog) {
    const wrap = createEl('div', 'wrap');
    const chapterKey = String(chapter.chapterId);

    const titleWrap = createEl('div', 'chapterTitleWrap commonFrame4 se_tabs');
    titleWrap.dataset.chapter = chapterKey;

    if (chapter.chapterLabel) {
        titleWrap.appendChild(createEl('h3', 'chapterNumber', chapter.chapterLabel));
    } else if (chapter.displayCardId) {
        const faceDiv = createEl('div', 'faceImg');
        const img = document.createElement('img');
        img.loading = 'lazy';
        img.alt = '';
        img.src = magicaUrl(`resource/image_native/card/image/card_${chapter.displayCardId}_f.png`);
        img.addEventListener('error', () => {
            img.style.visibility = 'hidden';
        }, { once: true });
        faceDiv.appendChild(img);
        titleWrap.appendChild(faceDiv);
    }

    titleWrap.appendChild(createEl('div', 'chapterTitle', chapter.title));
    titleWrap.appendChild(createEl('div', `panArrow chapterIdPan${chapterKey}`));
    wrap.appendChild(titleWrap);

    if (chapter.hasGallery) {
        const galleryBtn = createEl(
            'div',
            `popupGalleryBtn chapterGallery${chapterKey} sb_gold_01 se_decide TE`,
            'View Gallery'
        );
        galleryBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const partGalleries = (catalog.stills || []).filter((g) => g.partNo === chapter.partNo);
            openStoryGalleryPopup({
                galleries: partGalleries,
                initialChapterId: chapter.chapterId
            });
        });
        wrap.appendChild(galleryBtn);
    }

    const sectionListWrap = createEl(
        'div',
        `sectionListWrap chapterId${chapterKey}${chapter.hasGallery ? ' gallery' : ''}`
    );

    const sections = chapter.sectionList || [];
    sections.forEach((sec, secIdx) => {
        if (sec.hasMirrorBattle) {
            const mirrorWrap = createEl('div', 'sectionWrap commonFrame3 CLEARED mirrorBattle');
            mirrorWrap.appendChild(createEl('span', 'sectionTitle', 'The Beginning of a Miracle'));
            mirrorWrap.appendChild(createEl('h2', 'sectionNumber', 'Chapter 12'));
            const mBtn = createGoldBtn('se_decide storyStart', null, 'Playback');
            mBtn.addEventListener('click', (e) => {
                e.preventDefault();
                if (isDragScrollActive()) return;
                handleStoryPlayback(['mirror_battle_103305'], {
                    tab: tabKey,
                    chapterId: chapter.chapterId,
                    sectionId: sec.sectionId,
                    mirrorBattle: true
                });
            });
            mirrorWrap.appendChild(mBtn);
            sectionListWrap.appendChild(mirrorWrap);
        }

        const secWrap = createEl('div', 'sectionWrap commonFrame3 CLEARED');
        if (sec.sectionId != null) secWrap.classList.add(`sectionId${sec.sectionId}`);

        secWrap.appendChild(createEl('span', 'sectionTitle', sec.title || ''));
        const numLabel = sec.sectionLabel || sec.sectionNo || '';
        if (numLabel) {
            secWrap.appendChild(createEl('h2', 'sectionNumber', numLabel));
        }

        if (sec.outline) {
            const outlineBtn = createGoldBtn('se_decide outline', null, 'The Story So Far');
            outlineBtn.addEventListener('click', (e) => {
                e.preventDefault();
                if (isDragScrollActive()) return;
                openStoryOutlinePopup({
                    title: sec.outlineTitle || `${numLabel} Summary`,
                    outline: sec.outline,
                    defaultCardId: sec.outlineCardId || 10011
                });
            });
            secWrap.appendChild(outlineBtn);
        }

        const playBtn = createGoldBtn('se_decide storyStart', 'CLEAR', 'Playback');
        playBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;

            let ids;
            if (continuousPlay) {
                if (tabKey === 'arena') {
                    const allLayers = catalog.arena || [];
                    const startIdx = allLayers.findIndex((a) => a.chapterId === chapter.chapterId);
                    ids = allLayers
                        .slice(startIdx >= 0 ? startIdx : 0)
                        .flatMap((a) => a.sectionList?.[0]?.storyArr || []);
                } else {
                    ids = sections.slice(secIdx).flatMap((s) => s.storyArr || []);
                }
            } else {
                ids = (sec.storyArr || []).slice();
            }

            handleStoryPlayback(ids, {
                tab: tabKey,
                chapterId: chapter.chapterId,
                sectionId: sec.sectionId,
                continuous: continuousPlay
            });
        });
        secWrap.appendChild(playBtn);
        sectionListWrap.appendChild(secWrap);
    });

    wrap.appendChild(sectionListWrap);
    return wrap;
}

function createBannerPillsWrap(item, chapterKey, startBtnClass, tabKey) {
    const wrap = createEl('div', 'wrap');

    const titleWrap = createEl('div', 'chapterTitleWrap commonFrame4 se_tabs');
    titleWrap.dataset.chapter = chapterKey;
    titleWrap.dataset.search = [item.eventName, item.subtitle].filter(Boolean).join(' ');
    const titleDiv = createEl('div', 'chapterTitle');
    titleDiv.appendChild(createBannerImage(item.banner, item.eventName));
    titleWrap.appendChild(titleDiv);
    titleWrap.appendChild(createEl('div', `panArrow chapterIdPan${chapterKey}`));
    wrap.appendChild(titleWrap);

    const sectionListWrap = createEl('div', `sectionListWrap chapterId${chapterKey}`);
    const multiStory = createEl('div', 'eventMultiStory');

    const stories = item.storyList || [];
    stories.forEach((st, idx) => {
        const btnWrap = createEl('div', 'btnWrap');
        const pill = createEl('span', `mb_white TE se_decide ${startBtnClass}`);
        pill.dataset.ids = st.storyIds || '';
        pill.appendChild(createEl('span', 'b_screen'));
        pill.appendChild(document.createTextNode(st.storyTitle || ''));
        pill.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;
            const ids = continuousPlay
                ? stories.slice(idx).flatMap((entry) => splitStoryIds(entry.storyIds))
                : splitStoryIds(st.storyIds);
            handleStoryPlayback(ids, {
                tab: tabKey,
                eventId: item.id ?? item.eventId ?? item.campaignId,
                storyTitle: st.storyTitle,
                continuous: continuousPlay
            });
        });
        btnWrap.appendChild(pill);
        multiStory.appendChild(btnWrap);
    });

    sectionListWrap.appendChild(multiStory);
    wrap.appendChild(sectionListWrap);
    return wrap;
}

function createBranchOrWitchWrap(item, chapterKey) {
    const isWitch = item.eventType === 'WITCH';
    const wrap = createEl('div', `wrap ${isWitch ? 'WITCH' : 'BRANCH'}`);

    const titleWrap = createEl('div', 'chapterTitleWrap commonFrame4 se_tabs');
    titleWrap.dataset.chapter = chapterKey;
    titleWrap.dataset.search = [item.eventName, item.subtitle].filter(Boolean).join(' ');
    const titleDiv = createEl('div', 'chapterTitle');
    titleDiv.appendChild(createBannerImage(item.banner, item.eventName));
    titleWrap.appendChild(titleDiv);
    titleWrap.appendChild(createEl('div', `panArrow chapterIdPan${chapterKey}`));
    wrap.appendChild(titleWrap);

    const sectionListWrap = createEl('div', `sectionListWrap chapterId${chapterKey}`);

    (item.storyList || []).forEach((st, idx) => {
        const row = createEl('div', 'commonFrame3 storyWrap');
        row.dataset.search = [st.storyTitle, st.pointTitle].filter(Boolean).join(' ');

        const charaBox = createEl('div', 'branchStoryChara');
        const label = isWitch ? (st.storyTitle || '') : (st.pointTitle || '');
        charaBox.appendChild(createEl('p', 'charaTxt', label));

        const headerImg = document.createElement('img');
        headerImg.loading = 'lazy';
        headerImg.alt = '';
        if (isWitch) {
            headerImg.src = idx === 0
                ? magicaUrl('resource/image_web/event/branch/common/quest_header_9900.png')
                : magicaUrl('resource/image_web/event/eventWitch/common/story_collection_header.png');
        } else {
            headerImg.src = Number(st.charaId) === 9900 || st.charaId == null
                ? magicaUrl('resource/image_web/event/branch/common/quest_header_9900.png')
                : magicaUrl(`resource/image_web/event/branch/${item.id}/quest_header_${st.charaId}.png`);
        }
        charaBox.appendChild(headerImg);
        row.appendChild(charaBox);

        if (!isWitch && Number(st.charaId) !== 9900) {
            row.appendChild(createEl('span', 'branchStoryTitle', st.storyTitle || ''));
        }

        const btnWrap = createEl('div', 'btnWrap');
        const playBtn = createGoldBtn('se_decide eventStoryStart', null, 'Playback');
        playBtn.dataset.ids = st.storyIds || '';
        playBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;
            handleStoryPlayback(splitStoryIds(st.storyIds), {
                tab: 'event',
                eventId: item.id,
                eventType: item.eventType,
                storyTitle: st.storyTitle
            });
        });
        btnWrap.appendChild(playBtn);
        row.appendChild(btnWrap);

        sectionListWrap.appendChild(row);
    });

    wrap.appendChild(sectionListWrap);
    return wrap;
}

function renderTabContent(tabKey, catalog) {
    if (renderedTabs.has(tabKey)) return;
    renderedTabs.add(tabKey);

    const container = document.querySelector(`#StoryCollection #${tabKey} .scrollInner`);
    if (!container) return;

    const frag = document.createDocumentFragment();

    if (tabKey === 'main') {
        frag.appendChild(createStaticPrologueWrap());
    }

    if (
        tabKey === 'main' ||
        tabKey === 'mainSecond' ||
        tabKey === 'sub' ||
        tabKey === 'subSecond' ||
        tabKey === 'chara' ||
        tabKey === 'arena' ||
        tabKey === 'accomplish'
    ) {
        const list = catalog[tabKey] || [];
        if (list.length === 0 && tabKey !== 'main') {
            frag.appendChild(createEl('p', 'storyCautionText ts_white', 'There is no story available here.'));
        } else {
            for (const ch of list) {
                frag.appendChild(createStandardChapterWrap(ch, tabKey, catalog));
            }
        }
    } else if (tabKey === 'puellaHistoria') {
        const list = catalog.puellaHistoria || [];
        if (list.length === 0) {
            frag.appendChild(createEl('p', 'storyCautionText ts_white', 'There is no story available here.'));
        } else {
            for (const item of list) {
                frag.appendChild(
                    createBannerPillsWrap(item, `Event${item.eventId}`, 'puellaHistoriaStoryStart', 'puellaHistoria')
                );
            }
        }
    } else if (tabKey === 'event') {
        const list = catalog.event || [];
        if (list.length === 0) {
            frag.appendChild(createEl('p', 'storyCautionText ts_white', 'There is no story available here.'));
        } else {
            for (const item of list) {
                const key = `Event${item.id}`;
                if (item.eventType === 'BRANCH' || item.eventType === 'WITCH') {
                    frag.appendChild(createBranchOrWitchWrap(item, key));
                } else {
                    frag.appendChild(createBannerPillsWrap(item, key, 'eventStoryStart', 'event'));
                }
            }
        }
    } else if (tabKey === 'special') {
        const list = catalog.special || [];
        if (list.length === 0) {
            frag.appendChild(createEl('p', 'storyCautionText ts_white', 'There is no story available here.'));
        } else {
            for (const item of list) {
                frag.appendChild(
                    createBannerPillsWrap(item, `Special${item.campaignId}`, 'eventStoryStart', 'special')
                );
            }
        }
    }

    container.appendChild(frag);
}

// --- Story search ---

function captureTabOpenChapterKeys(tabEl) {
    const keys = [];
    tabEl.querySelectorAll('.chapterTitleWrap[data-chapter]').forEach((hdr) => {
        const key = hdr.dataset.chapter;
        if (!key) return;
        const sec = tabEl.getElementsByClassName(`chapterId${key}`)[0];
        if (sec?.classList.contains('on')) keys.push(key);
    });
    return keys;
}

function applyTabChapterOpenState(root, tabKey, openKeys) {
    const tabEl = root.querySelector(`#${tabKey}`);
    if (!tabEl) return;
    const openSet = new Set(openKeys || []);
    tabEl.querySelectorAll('.chapterTitleWrap[data-chapter]').forEach((hdr) => {
        const key = hdr.dataset.chapter;
        if (!key) return;
        const isOpen = openSet.has(key);
        const sec = tabEl.getElementsByClassName(`chapterId${key}`)[0];
        const arrow = tabEl.getElementsByClassName(`chapterIdPan${key}`)[0];
        const gallery = tabEl.getElementsByClassName(`chapterGallery${key}`)[0];
        sec?.classList.toggle('on', isOpen);
        arrow?.classList.toggle('on', isOpen);
        gallery?.classList.toggle('on', isOpen);
    });
}

function getChapterSearchText(wrap) {
    const titleWrap = wrap.querySelector('.chapterTitleWrap');
    if (!titleWrap) return (wrap.dataset.search || '').toLowerCase();
    return `${titleWrap.dataset.search || ''} ${titleWrap.textContent || ''}`.toLowerCase();
}

function getSectionItemSearchText(item) {
    const parts = [item.dataset.search || ''];
    if (item.classList.contains('sectionWrap')) {
        parts.push(item.querySelector('.sectionTitle')?.textContent || '');
        parts.push(item.querySelector('.sectionNumber')?.textContent || '');
    } else if (item.classList.contains('storyWrap')) {
        parts.push(item.querySelector('.branchStoryTitle')?.textContent || '');
        parts.push(item.querySelector('.charaTxt')?.textContent || '');
    } else if (item.classList.contains('btnWrap')) {
        parts.push(item.querySelector('.mb_white')?.textContent || '');
    } else {
        parts.push(item.textContent || '');
    }
    return parts.join(' ').toLowerCase();
}

// 1-2 char ASCII tokens must start a word so short names like "Ui" don't match
// "cuisine" / "swimsuit" / "Yui"; longer tokens and JP text keep substring matching.
function textMatchesSearchToken(text, token) {
    if (!token) return true;
    if (token.length >= 3 || /[^\x00-\x7f]/.test(token)) return text.includes(token);
    let idx = text.indexOf(token);
    while (idx !== -1) {
        const prev = idx > 0 ? text[idx - 1] : '';
        if (!prev || !/[a-z0-9]/.test(prev)) return true;
        idx = text.indexOf(token, idx + 1);
    }
    return false;
}

function clearStorySearchFilter(root = document.getElementById('StoryCollection')) {
    if (!root) return;
    root.querySelectorAll('#listWrap .search-hidden').forEach((el) => el.classList.remove('search-hidden'));
    root.querySelectorAll('#listWrap .storySearchEmpty').forEach((el) => el.remove());
    for (const [tabKey, openKeys] of storySearchTouchedTabs) {
        applyTabChapterOpenState(root, tabKey, openKeys);
    }
    storySearchTouchedTabs.clear();
}

function applyStorySearchFilter() {
    const root = document.getElementById('StoryCollection');
    if (!root) return;
    const input = root.querySelector('#storySearchInput');
    const tokens = (input?.value || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) {
        clearStorySearchFilter(root);
        return;
    }

    const tabEl = root.querySelector(`#${activeTab}`);
    if (!tabEl) return;
    if (!storySearchTouchedTabs.has(activeTab)) {
        storySearchTouchedTabs.set(activeTab, captureTabOpenChapterKeys(tabEl));
    }
    // Re-derive open chapters from the pre-search snapshot for every query so earlier
    // keystrokes' expansions don't stick around.
    applyTabChapterOpenState(root, activeTab, storySearchTouchedTabs.get(activeTab));
    tabEl.querySelectorAll('.search-hidden').forEach((el) => el.classList.remove('search-hidden'));
    tabEl.querySelectorAll('.storySearchEmpty').forEach((el) => el.remove());

    const scrollInner = tabEl.querySelector('.scrollInner');
    if (!scrollInner) return;
    const wraps = [...scrollInner.children].filter((el) => el.classList.contains('wrap'));
    const visibleWraps = [];
    let visibleCount = 0;

    for (const wrap of wraps) {
        const chapterText = getChapterSearchText(wrap);
        const chapterMatches = tokens.every((t) => textMatchesSearchToken(chapterText, t));
        const sectionList = wrap.querySelector('.sectionListWrap');
        const items = sectionList
            ? [...sectionList.querySelectorAll('.sectionWrap, .storyWrap, .eventMultiStory > .btnWrap')]
            : [];
        let anyItemMatches = false;

        for (const item of items) {
            const itemText = getSectionItemSearchText(item);
            const itemMatches = chapterMatches || tokens.every((t) => textMatchesSearchToken(itemText, t));
            item.classList.toggle('search-hidden', !itemMatches);
            if (itemMatches) anyItemMatches = true;
        }

        const showWrap = chapterMatches || anyItemMatches;
        wrap.classList.toggle('search-hidden', !showWrap);
        if (!showWrap) continue;
        visibleCount += 1;
        visibleWraps.push(wrap);
    }

    const queryChars = tokens.join('').length;
    const shouldAutoExpand =
        queryChars >= STORY_SEARCH_MIN_AUTO_EXPAND_CHARS &&
        visibleCount <= STORY_SEARCH_MAX_AUTO_EXPAND_CHAPTERS;
    if (shouldAutoExpand) {
        for (const wrap of visibleWraps) {
            const sectionList = wrap.querySelector('.sectionListWrap');
            if (!sectionList) continue;
            sectionList.classList.add('on');
            wrap.querySelector('.panArrow')?.classList.add('on');
            wrap.querySelector('.popupGalleryBtn')?.classList.add('on');
        }
    }

    if (visibleCount === 0) {
        scrollInner.appendChild(createEl('p', 'storyCautionText ts_white storySearchEmpty', 'No stories found.'));
    }
}

// --- Drag-to-scroll helper ---

function attachDragScroll(scrollEl, signal) {
    if (!scrollEl) return;
    let dragging = false;
    let moved = false;
    let startY = 0;
    let startTop = 0;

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
            markDragScroll(140);
        }
        if (moved) {
            scrollEl.scrollTop = startTop - dy;
        }
    }, { signal });

    const end = () => {
        if (!dragging) return;
        dragging = false;
        if (moved) markDragScroll(140);
    };
    window.addEventListener('pointerup', end, { signal });
    window.addEventListener('pointercancel', end, { signal });
}

// --- View Setup ---

function setupStoryCollectionView(catalog, { restoreUiState = false } = {}) {
    resetStoryCollection();
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('StoryCollection');
    if (!root) return null;

    const searchInput = root.querySelector('#storySearchInput');
    if (searchInput) searchInput.value = '';
    clearStorySearchFilter(root);

    try {
        continuousPlay = localStorage.getItem(STORAGE_CONTINUOUS_KEY) === '1';
    } catch {
        continuousPlay = false;
    }

    const contBtn = root.querySelector('#continuousPlayBtn');
    const midBtn = root.querySelector('#middlePlayBtn');
    const listWrap = root.querySelector('#listWrap');
    const listTitleText = root.querySelector('#listTitle .headerTitle');
    const tabBtns = root.querySelectorAll('#tabBtn .btn');

    contBtn?.classList.toggle('on', continuousPlay);
    midBtn?.classList.toggle('on', Boolean(getStoryBookmark()));

    // Restore previous tab/accordions/scroll only when returning (e.g. from MagiRepo or story playback),
    // matching original fresh reset to Main Story at scroll 0 when entering from CollectionTop/MyPage.
    const validTabs = new Set([...tabBtns].map((b) => b.dataset.wrap).filter(Boolean));
    const hashTabMatch = /^#\/StoryCollection\/([A-Za-z0-9_]+)/.exec(window.location.hash || '');
    const hashParams = new URLSearchParams((window.location.hash || '').split('?')[1] || '');
    const queryTab = hashParams.get('tab');
    const queryOpen = hashParams.get('open');
    const requestedTab = (hashTabMatch && validTabs.has(hashTabMatch[1]))
        ? hashTabMatch[1]
        : (queryTab && validTabs.has(queryTab) ? queryTab : null);
    const savedState = (restoreUiState && !requestedTab) ? loadStoryCollectionUiState() : null;
    activeTab = requestedTab || ((savedState?.activeTab && validTabs.has(savedState.activeTab)) ? savedState.activeTab : 'main');
    renderedTabs = new Set();
    root.querySelectorAll('.listMain .scrollInner').forEach((el) => {
        el.innerHTML = '';
    });
    if (listWrap) listWrap.className = `commonFrame1 ${activeTab}`;
    let activeTabLabel = 'Main Story';
    tabBtns.forEach((btn) => {
        const isCur = btn.dataset.wrap === activeTab;
        btn.classList.toggle('current', isCur);
        if (isCur) {
            const lbl = btn.querySelector('span')?.textContent?.trim();
            if (lbl) activeTabLabel = lbl;
        }
    });
    if (listTitleText) listTitleText.textContent = activeTabLabel;

    renderTabContent(activeTab, catalog);
    applyStorySearchFilter();

    let deepLinkChapterKey = null;
    if (queryOpen) {
        if ((activeTab === 'event' || activeTab === 'puellaHistoria') && !queryOpen.startsWith('Event')) {
            deepLinkChapterKey = `Event${queryOpen}`;
        } else if (activeTab === 'special' && !queryOpen.startsWith('Special')) {
            deepLinkChapterKey = `Special${queryOpen}`;
        } else {
            deepLinkChapterKey = queryOpen;
        }
        const tabContainer = root.querySelector(`#${activeTab}`);
        if (tabContainer) {
            const sectionList = tabContainer.getElementsByClassName(`chapterId${deepLinkChapterKey}`)[0];
            const arrow = tabContainer.getElementsByClassName(`chapterIdPan${deepLinkChapterKey}`)[0];
            const galleryBtn = tabContainer.getElementsByClassName(`chapterGallery${deepLinkChapterKey}`)[0];
            if (sectionList) sectionList.classList.add('on');
            if (arrow) arrow.classList.add('on');
            if (galleryBtn) galleryBtn.classList.add('on');
        }
    }

    const savedOpenKeys = savedState?.openChaptersByTab?.[activeTab];
    if (Array.isArray(savedOpenKeys) && savedOpenKeys.length > 0) {
        const tabContainer = root.querySelector(`#${activeTab}`);
        if (tabContainer) {
            for (const chapterKey of savedOpenKeys) {
                const sectionList = tabContainer.getElementsByClassName(`chapterId${chapterKey}`)[0];
                const arrow = tabContainer.getElementsByClassName(`chapterIdPan${chapterKey}`)[0];
                const galleryBtn = tabContainer.getElementsByClassName(`chapterGallery${chapterKey}`)[0];
                if (sectionList) sectionList.classList.add('on');
                if (arrow) arrow.classList.add('on');
                if (galleryBtn) galleryBtn.classList.add('on');
            }
        }
    }

    // Drag-to-scroll on tab sidebar and each tab's list container
    attachDragScroll(root.querySelector('#storyTabScroll'), signal);
    root.querySelectorAll('.listMain .hiddenWrap').forEach((wrap) => {
        attachDragScroll(wrap, signal);
    });

    // Touch press highlight
    root.addEventListener('pointerdown', (e) => {
        const te = e.target.closest('#StoryCollection .TE');
        if (te) te.classList.add('touch');
    }, { signal });
    const clearTouch = () => {
        root.querySelectorAll('.TE.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    // Story search: debounce while typing so chapters don't flash open on every keystroke
    let storySearchTimer = 0;
    const runStorySearch = () => {
        if (storySearchTimer) {
            clearTimeout(storySearchTimer);
            storySearchTimer = 0;
        }
        applyStorySearchFilter();
        const hiddenWrap = root.querySelector(`#${activeTab}HiddenWrap`);
        if (hiddenWrap) hiddenWrap.scrollTop = 0;
    };
    searchInput?.addEventListener('input', () => {
        if (!searchInput.value.trim()) {
            runStorySearch();
            return;
        }
        if (storySearchTimer) clearTimeout(storySearchTimer);
        storySearchTimer = setTimeout(() => {
            storySearchTimer = 0;
            runStorySearch();
        }, STORY_SEARCH_DEBOUNCE_MS);
    }, { signal });
    searchInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            runStorySearch();
        }
    }, { signal });
    signal.addEventListener('abort', () => {
        if (storySearchTimer) clearTimeout(storySearchTimer);
    }, { once: true });

    // Top-right buttons
    contBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        continuousPlay = !continuousPlay;
        contBtn.classList.toggle('on', continuousPlay);
        try {
            localStorage.setItem(STORAGE_CONTINUOUS_KEY, continuousPlay ? '1' : '0');
        } catch {}
    }, { signal });

    midBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        const bookmark = getStoryBookmark();
        if (bookmark) {
            handleStoryPlayback(bookmark.storyIds, {
                startPart: bookmark.partIndex,
                startGroup: bookmark.groupKey,
                startTurn: bookmark.turnIndex,
                resumed: true
            });
            return;
        }
        openStoryNoticePopup({
            title: 'Story Confirmation',
            message: 'There is no story bookmark available.'
        });
    }, { signal });

    // Sidebar clicks (category tabs, movie buttons, MagiRepo)
    const tabList = root.querySelector('#tabBtn');
    tabList?.addEventListener('click', (e) => {
        const btn = e.target.closest('#tabBtn .btn');
        if (!btn || isDragScrollActive()) return;
        e.preventDefault();

        if (btn.classList.contains('movieBtn')) {
            handleMoviePlayback(btn.dataset.id);
            return;
        }
        if (btn.classList.contains('magirepo')) {
            handleMagiRepoClick();
            return;
        }

        const nextWrap = btn.dataset.wrap;
        if (!nextWrap || nextWrap === activeTab) return;

        tabBtns.forEach((b) => b.classList.remove('current'));
        btn.classList.add('current');

        if (listWrap) {
            listWrap.classList.remove(activeTab);
            listWrap.classList.add(nextWrap);
        }
        const label = btn.querySelector('span')?.textContent?.trim();
        if (listTitleText && label) listTitleText.textContent = label;

        activeTab = nextWrap;
        renderTabContent(activeTab, catalog);
        runStorySearch();

        captureStoryCollectionUiState();
    }, { signal });

    // Accordion expand/collapse on chapter headers
    listWrap?.addEventListener('click', (e) => {
        const header = e.target.closest('.chapterTitleWrap');
        if (!header || isDragScrollActive()) return;
        e.preventDefault();

        const chapterKey = header.dataset.chapter;
        if (!chapterKey) return;
        const tabContainer = root.querySelector(`#${activeTab}`);
        if (!tabContainer) return;

        const sectionList = tabContainer.getElementsByClassName(`chapterId${chapterKey}`)[0];
        const arrow = tabContainer.getElementsByClassName(`chapterIdPan${chapterKey}`)[0];
        const galleryBtn = tabContainer.getElementsByClassName(`chapterGallery${chapterKey}`)[0];

        if (!sectionList) return;
        const isOpen = sectionList.classList.toggle('on');
        if (arrow) arrow.classList.toggle('on', isOpen);
        if (galleryBtn) galleryBtn.classList.toggle('on', isOpen);
        captureStoryCollectionUiState();
    }, { signal });

    return savedState;
}

export function resetStoryCollection() {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}

export async function enterStoryCollection({ onBeforeReveal, hadLive2d = false, fromCollectionTop = false, fromMagiRepo = false } = {}) {
    const token = ++storyCollectionToken;
    let restoredState = null;

    if (fromCollectionTop) {
        const preloadTask = Promise.all([
            preloadBg(COLLECTION_BG).catch((e) => console.warn('[story-collection] BG preload error:', e)),
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) => console.warn('[story-collection] BGM error:', e)),
            loadStoryCatalog()
        ]);

        // Let CollectionTop right-side buttons fade/hide first.
        await new Promise((r) => setTimeout(r, 60));
        if (token !== storyCollectionToken) return;

        document.body.classList.add('connecting');
        const connectStart = performance.now();

        const [, , catalog] = await preloadTask;
        if (token !== storyCollectionToken) return;

        const elapsed = performance.now() - connectStart;
        if (elapsed < 180) {
            await new Promise((r) => setTimeout(r, 180 - elapsed));
        }
        if (token !== storyCollectionToken) return;

        document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
        setBgWebcamVideo(null);
        setBgPortrait(false);
        clearStageModels();

        const bgStart = performance.now();
        await changeBg(COLLECTION_BG, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((e) =>
            console.warn('[story-collection] BG error:', e)
        );
        if (token !== storyCollectionToken) return;

        const bgElapsed = performance.now() - bgStart;
        if (bgElapsed < 150) {
            await new Promise((r) => setTimeout(r, 150 - bgElapsed));
        }
        if (token !== storyCollectionToken) return;

        document.body.classList.remove('connecting');
        await new Promise((r) => setTimeout(r, 60));
        if (token !== storyCollectionToken) return;

        restoredState = setupStoryCollectionView(catalog, { restoreUiState: false });
    } else {
        const step1Start = performance.now();
        const [, , catalog] = await Promise.all([
            preloadBg(COLLECTION_BG).catch((e) => console.warn('[story-collection] BG preload error:', e)),
            startBgm(COLLECTION_BGM, { autoplay: true }).catch((e) => console.warn('[story-collection] BGM error:', e)),
            loadStoryCatalog()
        ]);
        if (token !== storyCollectionToken) return;

        if (hadLive2d) {
            const elapsed = performance.now() - step1Start;
            if (elapsed < 200) {
                await new Promise((r) => setTimeout(r, 200 - elapsed));
            }
            if (token !== storyCollectionToken) return;
        }

        document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
        setBgWebcamVideo(null);
        setBgPortrait(false);
        clearStageModels();

        await changeBg(COLLECTION_BG, { visible: true, autoplay: true, crossfadeMs: fromMagiRepo ? 0 : 250, waitForCrossfade: !fromMagiRepo }).catch((e) =>
            console.warn('[story-collection] BG error:', e)
        );
        if (token !== storyCollectionToken) return;

        document.body.classList.remove('connecting');
        restoredState = setupStoryCollectionView(catalog, { restoreUiState: fromMagiRepo });
    }

    setStageContext({ mode: 'detail' });
    setStageXOffset(COLLECTION_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    const root = document.getElementById('StoryCollection');
    root?.classList.remove('fadein');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    // Apply scroll positions after #StoryCollection is revealed (browsers clamp scrollTop to 0 while display:none).
    const openParam = new URLSearchParams((window.location.hash || '').split('?')[1] || '').get('open');
    if (openParam && root) {
        const openKey = ((activeTab === 'event' || activeTab === 'puellaHistoria') && !openParam.startsWith('Event'))
            ? `Event${openParam}`
            : (activeTab === 'special' && !openParam.startsWith('Special') ? `Special${openParam}` : openParam);
        const scrollToOpen = () => {
            const wrap = root.querySelector(`#${activeTab}HiddenWrap`);
            const hdr = root.querySelector(`#${activeTab} .chapterTitleWrap[data-chapter="${openKey}"]`);
            if (wrap && hdr && wrap.clientHeight > 0) {
                const wrapRect = wrap.getBoundingClientRect();
                const hdrRect = hdr.getBoundingClientRect();
                const scale = wrapRect.height / wrap.clientHeight || 1;
                wrap.scrollTop = Math.max(0, wrap.scrollTop + (hdrRect.top - wrapRect.top) / scale - 8);
            }
            const tabBtn = root.querySelector(`#tabBtn .btn[data-wrap="${activeTab}"]`);
            const tabScroll = root.querySelector('#storyTabScroll');
            if (tabScroll && tabBtn) {
                tabScroll.scrollTop = Math.max(0, tabBtn.offsetTop - 24);
            }
        };
        scrollToOpen();
        requestAnimationFrame(scrollToOpen);
    } else if (restoredState) {
        restoreStoryCollectionScroll(restoredState);
    } else if (root) {
        const tabScroll = root.querySelector('#storyTabScroll');
        if (tabScroll) tabScroll.scrollTop = 0;
        root.querySelectorAll('.listMain .hiddenWrap').forEach((wrap) => {
            wrap.scrollTop = 0;
        });
    }
    if (root) {
        void root.offsetWidth;
        root.classList.add('fadein');
    }

    const routeStory = parseStoryRouteParams(window.location.hash);
    if (routeStory.storyIds.length > 0 && token === storyCollectionToken) {
        const resolvedIds = resolveCatalogStoryIds(routeStory.storyIds, catalogCache);
        handleStoryPlayback(resolvedIds, {
            startTurn: routeStory.startTurn,
            fromUrl: true
        });
    }
}

export function leaveStoryCollection() {
    storyCollectionToken++;
    stopUsmMovie({ fadeMs: 0 });
    stopStoryPlayer();
    closeStoryPopup();
    document.getElementById('StoryCollection')?.classList.remove('fadein');
    resetStoryCollection();
}
