// magica/js/scene0-state.js — Scene0 catalog loader, progression persistence, and unlock helpers.

import { repoUrl } from './paths.js';
import { getImageNativeBase } from './engine/bg.js';

export const SCENE0_CATALOG_URL = repoUrl('assets/scene0Catalog.json');
export const SCENE0_BGM = 'bgm01_anime11_hca.hca';
export const SCENE0_OP_MOVIE = 'other/op_movie3.usm';

export const SCENE0_TOP_BG_BEFORE = Object.freeze({
    id: 'web:web_scene0_topBG_2.ExportJson',
    dir: 'web',
    file: 'web_scene0_topBG_2.ExportJson',
});
export const SCENE0_TOP_BG_AFTER = Object.freeze({
    id: 'web:web_scene0_topBG.ExportJson',
    dir: 'web',
    file: 'web_scene0_topBG.ExportJson',
});
export const SCENE0_STORY_BG_BEFORE = Object.freeze({
    id: 'web:web_scene0_storyBG_2.ExportJson',
    dir: 'web',
    file: 'web_scene0_storyBG_2.ExportJson',
});
export const SCENE0_STORY_BG_AFTER = Object.freeze({
    id: 'web:web_scene0_storyBG.ExportJson',
    dir: 'web',
    file: 'web_scene0_storyBG.ExportJson',
});

const STORAGE_PROGRESS_KEY = 'mrScene0Progress';
const STORAGE_OP_KEY = 'watchScene0OP';
const EN_SCENE0_NATIVE_BASE = 'https://raw.githubusercontent.com/Puella-Care/en-download/refs/heads/main/magica/resource/download/asset/master/resource/image_native';

let catalogCache = null;
let imageNativeBaseCache = null;
let nativeSpritesPromise = null;

function defaultProgress() {
    return {
        unlockAll: false,
        clearedDays: {},        // { [webFilmNo]: number[] }
        clearedSideStories: {}, // { [sideFilmId]: number[] }
        beforeFilm1AnimSeen: false,
        lastFilmKey: null,
        battleDifficulty: 1,
    };
}

export function loadScene0Progress() {
    try {
        const raw = localStorage.getItem(STORAGE_PROGRESS_KEY);
        if (!raw) return defaultProgress();
        const parsed = JSON.parse(raw);
        return {
            ...defaultProgress(),
            ...(parsed && typeof parsed === 'object' ? parsed : {}),
            clearedDays: (parsed && parsed.clearedDays && typeof parsed.clearedDays === 'object') ? parsed.clearedDays : {},
            clearedSideStories: (parsed && parsed.clearedSideStories && typeof parsed.clearedSideStories === 'object') ? parsed.clearedSideStories : {},
        };
    } catch {
        return defaultProgress();
    }
}

export function saveScene0Progress(progress) {
    try {
        localStorage.setItem(STORAGE_PROGRESS_KEY, JSON.stringify(progress));
    } catch {}
}

export function hasWatchedScene0Op() {
    try {
        return localStorage.getItem(STORAGE_OP_KEY) === 'true';
    } catch {
        return false;
    }
}

export function markWatchedScene0Op() {
    try {
        localStorage.setItem(STORAGE_OP_KEY, 'true');
    } catch {}
}

export function isScene0UnlockAll() {
    return Boolean(loadScene0Progress().unlockAll);
}

export function setScene0UnlockAll(enabled) {
    const p = loadScene0Progress();
    p.unlockAll = Boolean(enabled);
    saveScene0Progress(p);
    return p;
}

export function resetScene0Progress() {
    const p = defaultProgress();
    saveScene0Progress(p);
    return p;
}

export function markBeforeFilm1AnimSeen() {
    const p = loadScene0Progress();
    p.beforeFilm1AnimSeen = true;
    saveScene0Progress(p);
}

export function setLastScene0FilmKey(key) {
    const p = loadScene0Progress();
    p.lastFilmKey = key;
    saveScene0Progress(p);
}

export function getScene0BattleDifficulty() {
    const lv = Number(loadScene0Progress().battleDifficulty || 1);
    return lv >= 1 && lv <= 3 ? lv : 1;
}

export function setScene0BattleDifficulty(level) {
    const p = loadScene0Progress();
    p.battleDifficulty = Math.max(1, Math.min(3, Number(level) || 1));
    saveScene0Progress(p);
}

export function isScene0DayCleared(webFilmNo, day, progress = loadScene0Progress()) {
    if (progress.unlockAll) return true;
    const list = progress.clearedDays[String(webFilmNo)];
    return Array.isArray(list) && list.includes(Number(day));
}

export function markScene0DayCleared(webFilmNo, day) {
    const p = loadScene0Progress();
    const k = String(webFilmNo);
    const list = Array.isArray(p.clearedDays[k]) ? p.clearedDays[k] : [];
    const d = Number(day);
    if (!list.includes(d)) {
        list.push(d);
        p.clearedDays[k] = list;
        saveScene0Progress(p);
    }
    return p;
}

export function isScene0SectionCleared(filmSection, progress = loadScene0Progress()) {
    if (!filmSection || !Array.isArray(filmSection.days) || filmSection.days.length === 0) return false;
    if (progress.unlockAll) return true;
    return filmSection.days.every((d) => isScene0DayCleared(filmSection.webFilmNo, d.day, progress));
}

export function isScene0Film1Cleared(catalog, progress = loadScene0Progress()) {
    if (progress.unlockAll) return true;
    const f1 = catalog?.films?.find((f) => f.webFilmNo === 1);
    return isScene0SectionCleared(f1, progress);
}

export function isScene0SideStoryCleared(sideFilmId, epId, progress = loadScene0Progress()) {
    if (progress.unlockAll) return true;
    const list = progress.clearedSideStories[String(sideFilmId)];
    return Array.isArray(list) && list.includes(Number(epId));
}

export function markScene0SideStoryCleared(sideFilmId, epId) {
    const p = loadScene0Progress();
    const k = String(sideFilmId);
    const list = Array.isArray(p.clearedSideStories[k]) ? p.clearedSideStories[k] : [];
    const id = Number(epId);
    if (!list.includes(id)) {
        list.push(id);
        p.clearedSideStories[k] = list;
        saveScene0Progress(p);
    }
    return p;
}

export async function loadScene0Catalog() {
    if (catalogCache) return catalogCache;
    const resp = await fetch(SCENE0_CATALOG_URL);
    if (!resp.ok) throw new Error(`Failed to fetch ${SCENE0_CATALOG_URL}: ${resp.status}`);
    catalogCache = await resp.json();
    return catalogCache;
}

export async function ensureScene0ImageNativeBase() {
    if (imageNativeBaseCache) return imageNativeBaseCache;
    const base = await getImageNativeBase();
    imageNativeBaseCache = String(base || '').replace(/\/+$/, '');
    return imageNativeBaseCache;
}

export function getScene0FilmThumbUrl(thumbFilename) {
    if (!thumbFilename || !imageNativeBaseCache) return '';
    return `${imageNativeBaseCache}/scene/scene0/film/${thumbFilename}`;
}

export function getScene0DayTagUrl(dayNum, selected = false) {
    if (!imageNativeBaseCache || !dayNum) return '';
    const pad = String(dayNum).padStart(2, '0');
    return `${imageNativeBaseCache}/scene/scene0/day/calender_day${pad}${selected ? '_s' : ''}.png`;
}

export function getScene0MonitorDayUrl(dayNum, isExtra = false) {
    if (!imageNativeBaseCache || !dayNum) return '';
    const pad = String(dayNum).padStart(2, '0');
    return `${imageNativeBaseCache}/scene/scene0/day/screen_day${pad}${isExtra ? '_s' : ''}.png`;
}

function parseCocosPlistFrames(xmlText, sheetUrl) {
    const frames = new Map();
    const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
    const topDict = doc.querySelector('plist > dict');
    if (!topDict) return frames;

    let framesDict = null;
    const children = [...topDict.children];
    for (let i = 0; i < children.length - 1; i++) {
        if (children[i].tagName === 'key' && children[i].textContent.trim() === 'frames') {
            framesDict = children[i + 1];
            break;
        }
    }
    if (!framesDict) return frames;

    const fKids = [...framesDict.children];
    for (let i = 0; i < fKids.length - 1; i += 2) {
        if (fKids[i].tagName !== 'key' || fKids[i + 1].tagName !== 'dict') continue;
        const name = fKids[i].textContent.trim();
        const props = {};
        const dKids = [...fKids[i + 1].children];
        for (let j = 0; j < dKids.length - 1; j += 2) {
            if (dKids[j].tagName !== 'key') continue;
            props[dKids[j].textContent.trim()] = dKids[j + 1].textContent.trim();
        }
        let x = 0;
        let y = 0;
        let w = 0;
        let h = 0;
        const rectStr = props.frame || props.textureRect;
        if (rectStr) {
            const m = rectStr.match(/\{\{(-?\d+),(-?\d+)\},\{(\d+),(\d+)\}\}/);
            if (m) {
                x = Number(m[1]);
                y = Number(m[2]);
                w = Number(m[3]);
                h = Number(m[4]);
            }
        } else if (props.width && props.height) {
            x = Number(props.x || 0);
            y = Number(props.y || 0);
            w = Number(props.width);
            h = Number(props.height);
        }
        let offsetX = 0;
        let offsetY = 0;
        if (props.offsetX !== undefined) offsetX = Number(props.offsetX) || 0;
        if (props.offsetY !== undefined) offsetY = Number(props.offsetY) || 0;
        if (props.offset) {
            const om = props.offset.match(/\{(-?[\d.]+),(-?[\d.]+)\}/);
            if (om) {
                offsetX = Number(om[1]) || 0;
                offsetY = Number(om[2]) || 0;
            }
        }
        if (w > 0 && h > 0) {
            frames.set(name, { sheetUrl, x, y, w, h, offsetX, offsetY });
        }
    }
    return frames;
}

async function resolveSheetPngUrl(relPngPath, fallbackBase) {
    const enUrl = `${EN_SCENE0_NATIVE_BASE}/${relPngPath}`;
    try {
        const resp = await fetch(enUrl, { method: 'HEAD' });
        if (resp.ok) return enUrl;
    } catch {}
    return `${fallbackBase}/${relPngPath}`;
}

export async function loadScene0NativeSprites() {
    if (nativeSpritesPromise) return nativeSpritesPromise;
    nativeSpritesPromise = (async () => {
        const base = await ensureScene0ImageNativeBase();
        const atlases = [
            { plist: 'scene/scene0/anime/ui_scene0_story0.plist', png: 'scene/scene0/anime/ui_scene0_story0.png', preferEn: true },
            { plist: 'scene/scene0/plist/ui_scene0_story00_1.plist', png: 'scene/scene0/plist/ui_scene0_story00_1.png', preferEn: true },
            { plist: 'scene/scene0/plist/ui_scene0_story01_1.plist', png: 'scene/scene0/plist/ui_scene0_story01_1.png', preferEn: false },
            { plist: 'scene/scene0/plist/ui_scene0_story03_1.plist', png: 'scene/scene0/plist/ui_scene0_story03_1.png', preferEn: false },
            { plist: 'scene/scene0/plist/ui_scene0_story05_1.plist', png: 'scene/scene0/plist/ui_scene0_story05_1.png', preferEn: false },
            { plist: 'scene/scene0/plist/ui_scene0_story08_1.plist', png: 'scene/scene0/plist/ui_scene0_story08_1.png', preferEn: false },
        ];
        const allFrames = new Map();
        await Promise.all(atlases.map(async (atlas) => {
            try {
                const resp = await fetch(`${base}/${atlas.plist}`);
                if (!resp.ok) return;
                const xml = await resp.text();
                const sheetUrl = atlas.preferEn
                    ? await resolveSheetPngUrl(atlas.png, base)
                    : `${base}/${atlas.png}`;
                const frames = parseCocosPlistFrames(xml, sheetUrl);
                for (const [k, v] of frames) allFrames.set(k, v);
            } catch {}
        }));
        return allFrames;
    })();
    return nativeSpritesPromise;
}

export function applyScene0Sprite(el, spriteMap, name) {
    if (!el || !spriteMap) return false;
    const f = spriteMap.get(name);
    if (!f) return false;
    el.style.backgroundImage = `url("${f.sheetUrl}")`;
    el.style.backgroundPosition = `${-f.x}px ${-f.y}px`;
    el.style.backgroundRepeat = 'no-repeat';
    el.style.width = `${f.w}px`;
    el.style.height = `${f.h}px`;
    return true;
}

export function getUnlockedFilmSections(catalog, progress = loadScene0Progress()) {
    const unlockedSections = [];
    for (const sec of catalog.films) {
        if (progress.unlockAll) {
            unlockedSections.push(sec);
            continue;
        }
        if (sec.webFilmNo === 1) {
            unlockedSections.push(sec);
            continue;
        }
        const prev = catalog.films.find((f) => f.webFilmNo === sec.webFilmNo - 1);
        if (isScene0SectionCleared(prev, progress)) {
            unlockedSections.push(sec);
        } else {
            break;
        }
    }
    return unlockedSections;
}

/**
 * Filter Side Story groups by main-story film progress when UNLOCK: OFF
 * (Film.0 side stories use id=13 and wait until Film.0 / webFilmNo=15 unlocks).
 */
export function getUnlockedSideStoryGroups(catalog, progress = loadScene0Progress()) {
    const allGroups = catalog.sideStories || [];
    if (progress.unlockAll) return allGroups;
    const unlockedFilmNos = new Set(getUnlockedFilmSections(catalog, progress).map((s) => s.filmNo));
    return allGroups.filter((g) => {
        const filmNo = g.id === 13 ? 0 : g.id;
        return unlockedFilmNos.has(filmNo);
    });
}

/**
 * Compute visible film reels & day states following original Model.js getAfterFilm1Model().
 * In progressive mode, webFilmNo 1..18 unlock sequentially in true story order:
 *   Film.1 -> ... -> Film.12 (Days 1,5,6,7) -> Film.12 (Day 15) -> Film.12 (Day 16)
 *   -> Film.0 [green] -> Film.1 [green] -> Film.12 (Day 17) -> Film.13.
 */
export function buildAfterFilm1ViewModel(catalog, progress = loadScene0Progress()) {
    const unlockedSections = getUnlockedFilmSections(catalog, progress);

    // Merge sections sharing (filmNo, version) — specifically Film.12 (webFilmNo 12, 13, 14, 17).
    const reelMap = new Map();
    const clearRecollectionFilms = [];
    let latestUnlockedFilmKey = '1_1';
    let latestUnlockedDay = null;

    for (const sec of unlockedSections) {
        const key = `${sec.filmNo}_${sec.version}`;
        if (!reelMap.has(key)) {
            reelMap.set(key, {
                key,
                filmNo: sec.filmNo,
                version: sec.version,
                sortNo: sec.sortNo,
                isExtra: Boolean(sec.isExtra),
                label: `Film.${sec.filmNo}`,
                storyEnd: Boolean(sec.storyEnd),
                days: [],
                hasNew: false,
            });
        }
        const reel = reelMap.get(key);

        // Visible days in this section: all cleared days + first uncleared day (or all in unlockAll)
        const visibleDays = [];
        let foundUncleared = false;
        for (const d of sec.days) {
            const cleared = isScene0DayCleared(sec.webFilmNo, d.day, progress);
            if (cleared || !foundUncleared) {
                visibleDays.push({
                    ...d,
                    webFilmNo: sec.webFilmNo,
                    daySection: sec.daySection,
                    cleared,
                    status: cleared ? 'READY' : 'NEW',
                });
                if (!cleared) {
                    foundUncleared = true;
                    reel.hasNew = true;
                    latestUnlockedFilmKey = key;
                    latestUnlockedDay = d.day;
                }
            }
        }

        // Insert BROKEN film markers inside Film.12 (matching Model.js)
        if (sec.filmNo === 12 && sec.daySection === 1 && visibleDays.length > 0) {
            reel.days.push({ day: visibleDays[0].day - 1, status: 'BROKEN', daySection: 1 });
        }
        if (sec.filmNo === 12 && sec.daySection === 3 && visibleDays.length > 0) {
            reel.days.push({ day: visibleDays[0].day - 1, status: 'BROKEN', daySection: 3 });
        }

        for (const vd of visibleDays) {
            reel.days.push(vd);
        }

        // Recollections list: Film 1..12 cleared (Film 12 requires webFilmNo 17 cleared)
        if (sec.webFilmNo >= 1 && sec.webFilmNo <= 11 && isScene0SectionCleared(sec, progress)) {
            clearRecollectionFilms.push({
                filmNo: sec.filmNo,
                webFilmNo: sec.webFilmNo,
                outline: sec.outline,
            });
        } else if (sec.webFilmNo === 17 && isScene0SectionCleared(sec, progress)) {
            const f12 = catalog.films.find((f) => f.webFilmNo === 12);
            clearRecollectionFilms.push({
                filmNo: 12,
                webFilmNo: 12,
                outline: (f12 && f12.outline) || sec.outline,
            });
        }
    }

    const reels = [...reelMap.values()].sort((a, b) => a.sortNo - b.sortNo);

    // Choose default active film reel:
    // If there's an uncleared day in progressive mode, focus it; otherwise use lastFilmKey or Film.1.
    let activeFilmKey = '1_1';
    if (!progress.unlockAll && latestUnlockedDay !== null) {
        activeFilmKey = latestUnlockedFilmKey;
    } else if (progress.lastFilmKey && reelMap.has(progress.lastFilmKey)) {
        activeFilmKey = progress.lastFilmKey;
    } else if (reelMap.has('1_1')) {
        activeFilmKey = '1_1';
    } else if (reels.length > 0) {
        activeFilmKey = reels[0].key;
    }

    return {
        reels,
        activeFilmKey,
        latestUnlockedDay,
        clearRecollectionFilms,
        progress,
    };
}
