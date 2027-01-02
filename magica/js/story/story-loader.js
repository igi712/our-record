// magica/js/story/story-loader.js — Story JSON fetcher, manifest extractor, and asset preloader.

import { magicaUrl, repoUrl } from '../paths.js';
import { resolveMaReAssetsBase, normalizeExpressionName } from '../viewer/model-assets.js';
import { parsePlist, loadCocosStudioFromLocalFiles } from '../../../lib/cocos-to-pixi.js';
import { loadStoryImage } from './story-utils.js';
import { findStoryOverride } from './story-overrides.js';

const CONCURRENCY = 6;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
export const EN_DOWNLOAD_RESOURCE_BASE = 'https://raw.githubusercontent.com/Puella-Care/en-download/refs/heads/main/magica/resource/download/asset/master/resource';
export const SCENE0_EXEDRA_REMOTE_BASE = 'https://raw.githubusercontent.com/igi712/scene0-exedra/refs/heads/main/resource';
const SCENE0_EXEDRA_PROBE_FILE = 'scenario/json/adv/scenario_9/902101-010.json';
const SCENE0_EXEDRA_IMG_PREFIX = 'scenario/img/scene0_exedra/';
const STORY_SETTINGS_STORAGE_KEY = 'mrStorySettings';

let cachedResourceBase = null;
let scene0ExedraBasePromise = null;

function isScene0ExedraEnabled() {
    try {
        const raw = localStorage.getItem(STORY_SETTINGS_STORAGE_KEY);
        if (!raw) return true;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.scene0ExedraMedia === 'boolean') {
            return parsed.scene0ExedraMedia;
        }
    } catch {}
    return true;
}

function getScene0ExedraBaseOverride() {
    try {
        if (window.MR_SCENE0_EXEDRA_BASE) {
            return String(window.MR_SCENE0_EXEDRA_BASE).replace(/\/+$/, '');
        }
    } catch {}
    try {
        const stored = localStorage.getItem('mrScene0ExedraBase');
        if (stored) return String(stored).replace(/\/+$/, '');
    } catch {}
    try {
        const params = new URLSearchParams(window.location.search);
        if (params.has('scene0ExedraBase')) {
            return String(params.get('scene0ExedraBase') || '').replace(/\/+$/, '');
        }
    } catch {}
    return null;
}

/**
 * Resolve the optional `scene0-exedra/resource` base URL
 * (null if disabled in Settings; otherwise override -> local symlink/folder -> remote GitHub).
 */
export async function resolveScene0ExedraResourceBase() {
    if (!isScene0ExedraEnabled()) return null;
    if (scene0ExedraBasePromise) return scene0ExedraBasePromise;
    scene0ExedraBasePromise = (async () => {
        const override = getScene0ExedraBaseOverride();
        if (override) return override;
        const localBase = repoUrl('assets/scene0-exedra/resource').replace(/\/+$/, '');
        try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 1500);
            const resp = await fetch(`${localBase}/${SCENE0_EXEDRA_PROBE_FILE}`, {
                method: 'HEAD',
                cache: 'no-store',
                signal: controller.signal
            });
            clearTimeout(timer);
            if (resp && resp.ok) return localBase;
        } catch {}
        return SCENE0_EXEDRA_REMOTE_BASE;
    })();
    return scene0ExedraBasePromise;
}

export const TURN_ARMATURE_EFFECTS = new Set(['ef_adv_02', 'ef_adv_06', 'ef_adv_10']);

/**
 * Resolve the base URL for `ma-re-data/resource` (local first, remote fallback).
 */
export async function resolveStoryResourceBase() {
    if (cachedResourceBase) return cachedResourceBase;
    const live2dBase = await resolveMaReAssetsBase();
    cachedResourceBase = String(live2dBase || '')
        .replace(/\/+$/, '')
        .replace(/\/image_native\/live2d_v4$/i, '');
    return cachedResourceBase;
}

/**
 * Resolve the URL of a scenario JSON from its storyId (e.g. `517310-1_6cQGi`).
 */
export function buildStoryJsonUrl(resourceBase, storyId) {
    const cleanId = String(storyId || '').trim().replace(/\.json$/i, '');
    const digitMatch = cleanId.match(/^(\d)/);
    const groupDigit = digitMatch ? digitMatch[1] : '1';
    return `${resourceBase}/scenario/json/adv/scenario_${groupDigit}/${cleanId}.json`;
}

function isRealBgImage(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    return IMAGE_EXT_RE.test(trimmed);
}

export function normalizeAudioKey(raw) {
    return String(raw || '')
        .trim()
        .replace(/_hca\.hca$/i, '')
        .replace(/\.hca$/i, '');
}

function isValidAudioName(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = normalizeAudioKey(name);
    return Boolean(trimmed) && trimmed.toLowerCase() !== 'stop';
}

export function normalizeResourceRelPath(rawPath) {
    return String(rawPath || '')
        .trim()
        .replace(/^\/+/, '')
        .replace(/^resource\//i, '');
}

const UI_IMAGE_PATHS = Object.freeze({
    narration: 'resource/image_native/story/narration.png',
    thinking: 'resource/image_native/story/bg_adv_think.png',
    blackframe: 'resource/image_native/story/blackFrame.png',
    sepiaframe: 'resource/image_native/story/sepiaFrame.png'
});

function collectTurnEffectAssets(rawEffect, armaturesSet, uiImagesSet) {
    const lower = String(rawEffect || '').trim().toLowerCase();
    if (!lower || lower === 'stop') return;
    const norm = lower === 'thinkin' ? 'thinking'
        : (lower === 'blackeffect' ? 'blackframe' : lower);
    if (TURN_ARMATURE_EFFECTS.has(norm)) {
        armaturesSet.add(`image_native/effect/story/${norm}.ExportJson`);
    } else if (norm === 'thinking' || norm === 'blackframe' || norm === 'sepiaframe') {
        uiImagesSet.add(norm);
    }
}

const CHARA_EFFECT_ARMATURES = new Set([
    'ef_adv_01',
    'ef_adv_05',
    'ef_adv_07',
    'ef_adv_08',
    'ef_adv_09',
    'emotion_angry_0',
    'emotion_angry_1',
    'emotion_joy_0',
    'emotion_sad_0',
    'emotion_surprise_0',
    '7000_attack01',
    '7001_attack02',
    '7002_damage01',
    '7003_damage02',
    '7004_kimochiaura01',
    '7005_kimochiaura02',
    'shizuku_darkaura'
]);

function collectCharaEffectArmatures(rawEffect, armaturesSet) {
    const norm = String(rawEffect || '').trim().toLowerCase().replace(/^effect_/, '');
    if (!norm) return;
    if (norm === '7006_ribbon') {
        armaturesSet.add('image_native/effect/story/7006_ribbon_back.ExportJson');
        armaturesSet.add('image_native/effect/story/7006_ribbon_front.ExportJson');
        return;
    }
    if (norm === 'kimochiaura') {
        armaturesSet.add('image_native/effect/story/7004_kimochiaura01.ExportJson');
        armaturesSet.add('image_native/effect/story/7005_kimochiaura02.ExportJson');
        return;
    }
    if (CHARA_EFFECT_ARMATURES.has(norm)) {
        armaturesSet.add(`image_native/effect/story/${norm}.ExportJson`);
    }
}

/**
 * Walk every turn in a parsed scenario JSON and extract all deduplicated asset references.
 */
export function extractStoryAssetManifest(storyJson) {
    const bgs = new Set();
    const coverBgs = new Set();
    const items = new Set();
    const armatures = new Set();
    const uiImages = new Set();
    const logos = new Set();
    const charaIds = new Set();
    const charaSprites = new Set();
    const charaUsage = new Map(); // id -> { faces: Set<string>, motions: Set<number> }
    const sharedExtraFaces = new Set();
    const sharedExtraMotions = new Set();
    const bgms = new Set();
    const ses = new Set();
    const surrounds = new Set();
    const jingles = new Set();
    const voices = new Set();
    const voiceFulls = new Set();
    const movies = new Set();
    let hasChapterCard = false;

    const ensureCharaUsage = (idStr) => {
        let usage = charaUsage.get(idStr);
        if (!usage) {
            usage = { faces: new Set(), motions: new Set() };
            charaUsage.set(idStr, usage);
        }
        return usage;
    };

    let turnCount = 0;
    const rawStory = storyJson?.story;
    const groups = Array.isArray(rawStory)
        ? [rawStory]
        : (rawStory && typeof rawStory === 'object' ? Object.values(rawStory) : []);

    for (const group of groups) {
        if (!Array.isArray(group)) continue;
        for (const turn of group) {
            if (!turn || Array.isArray(turn) || typeof turn !== 'object') continue;
            turnCount++;

            for (const bg of [turn.bg, turn.narrationBg, turn.questBg]) {
                if (isRealBgImage(bg)) bgs.add(bg.trim());
            }
            if (typeof turn.narrationBg === 'string' && turn.narrationBg.trim().toLowerCase() === 'narration') {
                uiImages.add('narration');
            }
            if (isRealBgImage(turn.FnarrationCoverBg)) {
                coverBgs.add(turn.FnarrationCoverBg.trim());
            }

            if (turn.chapterIn) {
                hasChapterCard = true;
                armatures.add('image_native/effect/story/ef_adv_chapter.ExportJson');
            }
            for (const tc of [turn.turnChangeIn, turn.turnChangeOut, turn.questTurnChangeIn, turn.questTurnChangeOut]) {
                if (typeof tc !== 'string') continue;
                const logoMatch = tc.match(/logo_([a-z0-9]+)/i);
                if (logoMatch) logos.add(logoMatch[1].toLowerCase());
                if (/film/i.test(tc)) armatures.add('image_native/effect/story/film_cut.ExportJson');
            }

            const bgChangeEff = String(turn.bgChangeEffect || '').trim();
            if (bgChangeEff === 'enterWitchSpace') {
                armatures.add('image_native/effect/story/ef_adv_03.ExportJson');
            } else if (bgChangeEff === 'cameraPan') {
                armatures.add('image_native/effect/story/general/camera_pan.ExportJson');
            }

            if (turn.bgEffect && typeof turn.bgEffect === 'string') {
                const normBgEff = turn.bgEffect.trim().toLowerCase();
                if (normBgEff === 'thinking' || normBgEff === 'thinkin') {
                    uiImages.add('thinking');
                }
            }

            if (isValidAudioName(turn.bgm)) bgms.add(normalizeAudioKey(turn.bgm));
            if (isValidAudioName(turn.se)) ses.add(normalizeAudioKey(turn.se));
            if (isValidAudioName(turn.surround)) surrounds.add(normalizeAudioKey(turn.surround));
            if (isValidAudioName(turn.jingle)) jingles.add(normalizeAudioKey(turn.jingle));
            if (isValidAudioName(turn.voice)) voices.add(normalizeAudioKey(turn.voice));
            if (isValidAudioName(turn.voiceFull)) voiceFulls.add(normalizeAudioKey(turn.voiceFull));
            if (isValidAudioName(turn.voiceFullAuto)) voiceFulls.add(normalizeAudioKey(turn.voiceFullAuto));
            if (turn.movie && typeof turn.movie === 'string' && turn.movie.trim()) {
                movies.add(turn.movie.trim());
            }

            const textFields = [
                turn.textLeft,
                turn.textRight,
                turn.textCenter,
                turn.text,
                turn.narration,
                turn.progressNarration,
                turn.Fnarration,
                turn.progressFnarration,
                turn.textAvLeft,
                turn.textAvRight,
                turn.textAvCenter
            ];
            if (Array.isArray(turn.select)) {
                for (const opt of turn.select) {
                    if (opt && typeof opt.textSelect === 'string') textFields.push(opt.textSelect);
                }
            }

            for (const textField of textFields) {
                if (typeof textField !== 'string' || !textField.includes('[')) continue;
                const tagRe = /\[([a-zA-Z0-9_]+):([^\]]*)\]/g;
                let match;
                while ((match = tagRe.exec(textField)) !== null) {
                    const tag = match[1].toLowerCase();
                    const val = match[2];
                    if (tag === 'chara' || tag === 'live2dname') {
                        const parts = val.split(':');
                        const target = String(parts[0] || '').trim();
                        const targetUsage = (tag === 'chara' && /^\d+$/.test(target))
                            ? ensureCharaUsage(target)
                            : null;
                        for (const rawCmd of parts.slice(1)) {
                            const cmd = rawCmd.trim();
                            const vfMatch = cmd.match(/^voiceFull_(.+)$/i);
                            if (vfMatch && isValidAudioName(vfMatch[1])) {
                                voiceFulls.add(normalizeAudioKey(vfMatch[1]));
                            } else if (/^effect_/i.test(cmd)) {
                                collectCharaEffectArmatures(cmd, armatures);
                            } else {
                                const faceMatch = cmd.match(/^face_(.+)$/i);
                                if (faceMatch) {
                                    const normFace = normalizeExpressionName(faceMatch[1]);
                                    if (normFace) {
                                        if (targetUsage) targetUsage.faces.add(normFace);
                                        else sharedExtraFaces.add(normFace);
                                    }
                                    continue;
                                }
                                const motionMatch = cmd.match(/^motion_(\d+)$/i);
                                if (motionMatch) {
                                    const mNum = Number(motionMatch[1]);
                                    if (Number.isFinite(mNum)) {
                                        if (targetUsage) targetUsage.motions.add(mNum);
                                        else sharedExtraMotions.add(mNum);
                                    }
                                }
                            }
                        }
                        continue;
                    }
                    if (tag === 'turneffect') {
                        collectTurnEffectAssets(val, armatures, uiImages);
                        continue;
                    }
                    if (tag === 'bgeffect') {
                        const normBgEff = String(val || '').trim().toLowerCase();
                        if (normBgEff === 'thinking' || normBgEff === 'thinkin') {
                            uiImages.add('thinking');
                        }
                        continue;
                    }
                    if (!isValidAudioName(val)) continue;
                    const normalized = normalizeAudioKey(val);
                    if (tag === 'se') ses.add(normalized);
                    else if (tag === 'surround') surrounds.add(normalized);
                    else if (tag === 'jingle') jingles.add(normalized);
                    else if (tag === 'bgm') bgms.add(normalized);
                    else if (tag === 'voice') voices.add(normalized);
                    else if (tag === 'voicefull' || tag === 'voicefullauto') voiceFulls.add(normalized);
                }
            }

            if (Array.isArray(turn.item)) {
                for (const it of turn.item) {
                    if (!it || it.base64) continue;
                    const p = String(it.path || '').trim();
                    if (!p || p.includes('base64_encode')) continue;
                    items.add(p);
                }
            }

            if (turn.turnEffect && typeof turn.turnEffect === 'string') {
                collectTurnEffectAssets(turn.turnEffect, armatures, uiImages);
            }

            if (Array.isArray(turn.armatureList)) {
                for (const arm of turn.armatureList) {
                    const fp = normalizeResourceRelPath(arm?.filePath);
                    if (fp) armatures.add(fp);
                }
            }

            if (Array.isArray(turn.chara)) {
                for (const ch of turn.chara) {
                    if (!ch || typeof ch !== 'object') continue;
                    if (ch.id != null && Number(ch.id) > 0) {
                        const idStr = String(ch.id);
                        const isSprite = typeof ch.name === 'string' && /^sprite_/i.test(ch.name.trim());
                        if (isSprite) {
                            const hasCutIn = ch.cutInId != null && Number.isFinite(Number(ch.cutInId));
                            const spriteKey = hasCutIn
                                ? `${idStr}_${String(Number(ch.cutInId)).padStart(2, '0')}`
                                : idStr;
                            charaSprites.add(spriteKey);
                        } else {
                            charaIds.add(idStr);
                            const usage = ensureCharaUsage(idStr);
                            if (ch.face && typeof ch.face === 'string') {
                                const normFace = normalizeExpressionName(ch.face);
                                if (normFace) usage.faces.add(normFace);
                            }
                            if (ch.motion != null && Number.isFinite(Number(ch.motion))) {
                                usage.motions.add(Number(ch.motion));
                            }
                            if (Array.isArray(ch.motionList)) {
                                for (const m of ch.motionList) {
                                    if (Number.isFinite(Number(m))) usage.motions.add(Number(m));
                                }
                            }
                        }
                    }
                    if (ch.effect) collectCharaEffectArmatures(ch.effect, armatures);
                    if (isValidAudioName(ch.voice)) voices.add(normalizeAudioKey(ch.voice));
                    if (isValidAudioName(ch.voiceFull)) voiceFulls.add(normalizeAudioKey(ch.voiceFull));
                    if (isValidAudioName(ch.voiceFullAuto)) voiceFulls.add(normalizeAudioKey(ch.voiceFullAuto));
                }
            }
        }
    }

    if (sharedExtraFaces.size > 0 || sharedExtraMotions.size > 0) {
        for (const usage of charaUsage.values()) {
            for (const f of sharedExtraFaces) usage.faces.add(f);
            for (const m of sharedExtraMotions) usage.motions.add(m);
        }
    }

    return {
        version: Number.isFinite(Number(storyJson?.version)) ? Number(storyJson.version) : 0,
        turnCount,
        groupCount: groups.length,
        bgs: [...bgs],
        coverBgs: [...coverBgs],
        items: [...items],
        armatures: [...armatures],
        uiImages: [...uiImages],
        logos: [...logos],
        hasChapterCard,
        charaIds: [...charaIds],
        charaSprites: [...charaSprites],
        charaUsage,
        bgms: [...bgms],
        ses: [...ses],
        surrounds: [...surrounds],
        jingles: [...jingles],
        voices: [...voices],
        voiceFulls: [...voiceFulls],
        movies: [...movies]
    };
}

// --- Low-level preload helpers ---

async function fetchArrayBuffer(url, signal) {
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${url}`);
    return resp.arrayBuffer();
}

async function preloadImageToRam(url, signal, objectUrls) {
    if (String(url).startsWith('data:')) {
        return loadStoryImage(url, signal);
    }
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${url}`);
    const blob = await resp.blob();
    const objUrl = URL.createObjectURL(blob);
    objectUrls?.add(objUrl);
    try {
        return await loadStoryImage(objUrl, signal);
    } catch (err) {
        if (objectUrls) objectUrls.delete(objUrl);
        URL.revokeObjectURL(objUrl);
        throw err;
    }
}

const MAX_RECENT_CACHED_PARTS = 2;
const recentStoryParts = []; // [{ storyId, assets }] most-recent first

function collectKeepObjectUrls(extraAssets = null) {
    const keep = new Set();
    for (const entry of recentStoryParts) {
        if (entry?.assets?._objectUrls) {
            for (const u of entry.assets._objectUrls) keep.add(u);
        }
    }
    if (extraAssets?._objectUrls) {
        for (const u of extraAssets._objectUrls) keep.add(u);
    }
    return keep;
}

export function cacheStoryAssets(storyId, assets) {
    if (!assets) return;
    const key = String(storyId || '').trim();
    const removed = [];
    for (let i = recentStoryParts.length - 1; i >= 0; i--) {
        const entry = recentStoryParts[i];
        if (entry.assets === assets || (key && entry.storyId === key)) {
            recentStoryParts.splice(i, 1);
            if (entry.assets !== assets) removed.push(entry.assets);
        }
    }
    recentStoryParts.unshift({ storyId: key, assets });
    while (recentStoryParts.length > MAX_RECENT_CACHED_PARTS) {
        const evicted = recentStoryParts.pop();
        if (evicted?.assets && evicted.assets !== assets) {
            removed.push(evicted.assets);
        }
    }
    if (removed.length > 0) {
        const keepUrls = collectKeepObjectUrls();
        for (const oldAssets of removed) {
            disposeStoryAssets(oldAssets, { _objectUrls: keepUrls });
        }
    }
}

export function clearStoryAssetCache() {
    while (recentStoryParts.length > 0) {
        const entry = recentStoryParts.pop();
        if (entry?.assets) disposeStoryAssets(entry.assets);
    }
}

export function disposeStoryAssets(assets, keepAssets = null) {
    if (!assets) return;
    if (assets._objectUrls) {
        const keepUrls = keepAssets?._objectUrls || null;
        for (const objUrl of assets._objectUrls) {
            if (keepUrls && keepUrls.has(objUrl)) continue;
            try { URL.revokeObjectURL(objUrl); } catch {}
        }
        assets._objectUrls.clear();
    }
}

function collectArmatureFrameAudio(armJson, outSet) {
    const armatures = Array.isArray(armJson?.armature_data) ? armJson.armature_data : [];
    for (const arm of armatures) {
        const movs = Array.isArray(arm?.mov_data) ? arm.mov_data : [];
        for (const mov of movs) {
            const bones = Array.isArray(mov?.mov_bone_data) ? mov.mov_bone_data : [];
            for (const bone of bones) {
                const frames = Array.isArray(bone?.frame_data) ? bone.frame_data : [];
                for (const frame of frames) {
                    const evt = String(frame?.evt || '').trim();
                    if (!evt) continue;
                    let m = evt.match(/^se_(.+)$/i);
                    if (m && isValidAudioName(m[1])) {
                        outSet.add(`se:${normalizeAudioKey(m[1])}`);
                        continue;
                    }
                    m = evt.match(/^bgm_(.+)$/i);
                    if (m && isValidAudioName(m[1])) {
                        outSet.add(`bgm:${normalizeAudioKey(m[1])}`);
                        continue;
                    }
                    m = evt.match(/^surround_(.+)$/i);
                    if (m && isValidAudioName(m[1])) {
                        outSet.add(`surround:${normalizeAudioKey(m[1])}`);
                    }
                }
            }
        }
    }
}

function isRemoteMaReDataBase(resourceBase) {
    return /^https?:\/\/raw\.githubusercontent\.com\/igi712\/ma-re-data\//i.test(String(resourceBase || ''));
}

async function fetchSeArrayBuffer(resourceBase, name, signal) {
    const primaryUrl = magicaUrl(`resource/sound_native/se/${name}_hca.hca`);
    try {
        return await fetchArrayBuffer(primaryUrl, signal);
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
        if (!isRemoteMaReDataBase(resourceBase)) {
            const fallbackUrl = `${resourceBase}/sound_native/se/${name}_hca.hca`;
            if (fallbackUrl !== primaryUrl) {
                return fetchArrayBuffer(fallbackUrl, signal);
            }
        }
        throw err;
    }
}

async function fetchTextWithFallback(primaryUrl, fallbackUrl, signal) {
    try {
        const resp = await fetch(primaryUrl, { signal });
        if (resp && resp.ok) return await resp.text();
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
    }
    if (fallbackUrl && fallbackUrl !== primaryUrl) {
        try {
            const resp = await fetch(fallbackUrl, { signal });
            if (resp && resp.ok) return await resp.text();
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
        }
    }
    return null;
}

async function fetchBlobWithFallback(primaryUrl, fallbackUrl, signal) {
    try {
        const resp = await fetch(primaryUrl, { signal });
        if (resp && resp.ok) return await resp.blob();
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
    }
    if (fallbackUrl && fallbackUrl !== primaryUrl) {
        try {
            const resp = await fetch(fallbackUrl, { signal });
            if (resp && resp.ok) return await resp.blob();
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
        }
    }
    return null;
}

async function fetchExportJsonResponseMaybeGzip(url, signal) {
    try {
        let resp = await fetch(url, { signal });
        if (resp && resp.ok) return resp;
        if (!/\.gz$/i.test(url)) {
            resp = await fetch(`${url}.gz`, { signal });
            if (resp && resp.ok) return resp;
        }
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
    }
    return null;
}

async function fetchExportJsonTextMaybeGzip(url, signal, fallbackUrl = null) {
    let resp = await fetchExportJsonResponseMaybeGzip(url, signal);
    if (!resp && fallbackUrl && fallbackUrl !== url) {
        resp = await fetchExportJsonResponseMaybeGzip(fallbackUrl, signal);
    }
    if (!resp || !resp.ok) throw new Error(`HTTP 404: ${url}`);

    const buf = await resp.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let text;
    if (bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b && typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('gzip');
        const decompressed = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
        text = new TextDecoder('utf-8').decode(decompressed);
    } else {
        text = new TextDecoder('utf-8').decode(bytes);
    }
    // Strip trailing NUL bytes occasionally present in compressed Cocos ExportJson files
    return text.replace(/\0+$/, '').trim();
}

function collectMissingSpriteFrames(json, loadedFrameNames) {
    const missing = new Set();
    const armatures = Array.isArray(json?.armature_data) ? json.armature_data : [];
    for (const arm of armatures) {
        const bones = Array.isArray(arm?.bone_data) ? arm.bone_data : [];
        for (const bone of bones) {
            const displays = Array.isArray(bone?.display_data) ? bone.display_data : [];
            for (const disp of displays) {
                if (!disp || Number(disp.displayType ?? 0) !== 0 || !disp.name) continue;
                const name = String(disp.name);
                if (!loadedFrameNames.has(name) && !loadedFrameNames.has(`${name}.png`)) {
                    missing.add(name);
                }
            }
        }
    }
    return missing;
}

/**
 * Load a CocosStudio `.ExportJson` (or `.ExportJson.gz`) armature and its `.plist`/`.png` textures
 * into `{ json, textures, particles }` ready for `new CocosStudioArmature(...)`.
 */
export async function loadStoryArmatureAssets(exportJsonUrl, signal, { fetchExpansion = false, fallbackExportJsonUrl = null } = {}) {
    const cleanUrl = String(exportJsonUrl || '').trim();
    const cleanFallback = fallbackExportJsonUrl ? String(fallbackExportJsonUrl).trim() : '';
    const baseDir = cleanUrl.slice(0, cleanUrl.lastIndexOf('/') + 1);
    const fallbackBaseDir = cleanFallback && cleanFallback !== cleanUrl
        ? cleanFallback.slice(0, cleanFallback.lastIndexOf('/') + 1)
        : '';
    const jsonName = cleanUrl.slice(cleanUrl.lastIndexOf('/') + 1).replace(/\.gz$/i, '') || 'armature.ExportJson';
    const jsonText = await fetchExportJsonTextMaybeGzip(cleanUrl, signal, cleanFallback || null);
    const json = JSON.parse(jsonText);

    let displayVersion = null;
    if (fetchExpansion && /\.ExportJson(\.gz)?$/i.test(cleanUrl)) {
        const expRel = jsonName.replace(/\.ExportJson$/i, '.ExpansionJson');
        const expText = await fetchTextWithFallback(
            `${baseDir}${expRel}`,
            fallbackBaseDir ? `${fallbackBaseDir}${expRel}` : null,
            signal
        );
        if (expText) {
            try {
                const expData = JSON.parse(expText);
                const dv = Number(expData?.displayVersion);
                if (Number.isFinite(dv)) displayVersion = dv;
            } catch {}
        }
    }

    const plistPaths = (Array.isArray(json?.config_file_path) ? json.config_file_path : [])
        .filter((p) => typeof p === 'string' && /\.plist$/i.test(p));
    const pngNames = new Set();
    const loadedFrameNames = new Set();

    const loadSinglePlist = async (plistPath) => {
        const xml = await fetchTextWithFallback(
            `${baseDir}${plistPath}`,
            fallbackBaseDir ? `${fallbackBaseDir}${plistPath}` : null,
            signal
        );
        if (!xml) return null;
        try {
            const parsed = parsePlist(xml);
            if (parsed?.frames) {
                pngNames.add(parsed.metadata?.textureFileName || plistPath.replace(/\.plist$/i, '.png'));
                for (const frameKey of Object.keys(parsed.frames)) {
                    loadedFrameNames.add(frameKey);
                }
            } else if (!parsed?.textureImageData && parsed?.textureFileName) {
                pngNames.add(parsed.textureFileName);
            }
            return new File([xml], plistPath, { type: 'application/xml' });
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
            return null;
        }
    };

    const plistFiles = (await Promise.all(plistPaths.map(loadSinglePlist))).filter(Boolean);

    // EN repacks (e.g. adv_eve_1030 in en-download) occasionally spill wider sprites onto
    // an extra numbered sheet (adv_eve_10305.plist) omitted from config_file_path.
    let missingFrames = collectMissingSpriteFrames(json, loadedFrameNames);
    if (missingFrames.size > 0) {
        const armStem = jsonName.replace(/\.ExportJson$/i, '');
        let maxSheetIdx = -1;
        for (const p of plistPaths) {
            if (p.startsWith(armStem)) {
                const suffix = p.slice(armStem.length, -'.plist'.length);
                if (/^\d+$/.test(suffix)) {
                    maxSheetIdx = Math.max(maxSheetIdx, Number(suffix));
                }
            }
        }
        if (maxSheetIdx >= 0) {
            for (let extra = maxSheetIdx + 1; extra <= maxSheetIdx + 2 && missingFrames.size > 0; extra++) {
                const extraFile = await loadSinglePlist(`${armStem}${extra}.plist`);
                if (!extraFile) break;
                plistFiles.push(extraFile);
                missingFrames = collectMissingSpriteFrames(json, loadedFrameNames);
            }
        }
    }

    const pngFiles = (await Promise.all([...pngNames].map(async (pngName) => {
        const blob = await fetchBlobWithFallback(
            `${baseDir}${pngName}`,
            fallbackBaseDir ? `${fallbackBaseDir}${pngName}` : null,
            signal
        );
        if (!blob) return null;
        return new File([blob], pngName, { type: 'image/png' });
    }))).filter(Boolean);

    const jsonFile = new File([jsonText], jsonName, { type: 'application/json' });
    const loaded = await loadCocosStudioFromLocalFiles([jsonFile, ...plistFiles, ...pngFiles]);
    loaded.displayVersion = displayVersion;
    return loaded;
}

const TINY_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';

function makeVirtualFile(parts, relPath, type = '') {
    const file = new File(parts, relPath, type ? { type } : undefined);
    Object.defineProperty(file, 'webkitRelativePath', { value: relPath });
    return file;
}

function makePlaceholderFile(relPath) {
    const lower = String(relPath).toLowerCase();
    if (/\.(png|jpe?g|gif|webp)$/.test(lower)) {
        const bin = atob(TINY_PNG_B64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        return makeVirtualFile([new Blob([arr], { type: 'image/png' })], relPath, 'image/png');
    }
    if (/\.(json|exp3\.json|cdi3\.json)$/.test(lower)) {
        return makeVirtualFile([JSON.stringify({})], relPath, 'application/json');
    }
    if (/\.(mp3|wav|ogg|m4a)$/.test(lower)) {
        return makeVirtualFile([], relPath, 'application/octet-stream');
    }
    return null;
}

async function preloadLive2DModel(resourceBase, charaId, usage, signal, prevData = null) {
    const modelDir = prevData?.modelDir || `${resourceBase}/image_native/live2d_v4/${charaId}`;
    let mainJsonName = 'model.model3.json';
    let modelUrl = prevData?.modelUrl || `${modelDir}/${mainJsonName}`;
    let modelJson = prevData?.modelJson || null;
    let paramsJson = prevData?.paramsJson ?? null;

    if (!modelJson) {
        let resp = await fetch(modelUrl, { signal });
        if (!resp.ok) {
            mainJsonName = 'model.json';
            modelUrl = `${modelDir}/${mainJsonName}`;
            resp = await fetch(modelUrl, { signal });
        }
        if (!resp.ok) {
            throw new Error(`Live2D model JSON missing for ${charaId} (HTTP ${resp.status})`);
        }
        modelJson = await resp.json();

        // Fetch params.json softly (not all NPC/enemy models have it)
        try {
            const pResp = await fetch(`${modelDir}/params.json`, { signal });
            if (pResp.ok) paramsJson = await pResp.json();
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
        }
    } else if (modelUrl.endsWith('/model.json')) {
        mainJsonName = 'model.json';
    }

    const prevFilesByRel = new Map();
    if (Array.isArray(prevData?.fileList)) {
        for (const f of prevData.fileList) {
            const rel = f?.webkitRelativePath || f?.name;
            if (rel) prevFilesByRel.set(rel, f);
        }
    }

    // Collect core model files + referenced expressions/motions to package into File[]
    const filesToFetch = new Set();
    const refs = modelJson?.FileReferences;
    if (refs) {
        if (refs.Moc) filesToFetch.add(refs.Moc);
        if (Array.isArray(refs.Textures)) refs.Textures.forEach((t) => t && filesToFetch.add(t));
        if (refs.Physics) filesToFetch.add(refs.Physics);
        if (refs.Pose) filesToFetch.add(refs.Pose);
        if (refs.DisplayInfo) filesToFetch.add(refs.DisplayInfo);
        if (refs.UserData) filesToFetch.add(refs.UserData);

        if (Array.isArray(refs.Expressions)) {
            const wantFaces = usage?.faces;
            for (const expr of refs.Expressions) {
                const file = expr?.File || expr?.file;
                if (!file) continue;
                const normName = normalizeExpressionName(expr?.Name || expr?.name || file);
                const isDefault = normName === 'mtn_ex_010' || normName === 'mtn_ex_000';
                if (!wantFaces || wantFaces.size === 0 || isDefault || wantFaces.has(normName) || wantFaces.has(file)) {
                    filesToFetch.add(file);
                }
            }
        }

        if (refs.Motions && typeof refs.Motions === 'object') {
            const wantMotions = usage?.motions;
            const wantedKeys = new Set(['000', '001']);
            if (wantMotions) {
                for (const m of wantMotions) {
                    if (Number.isFinite(Number(m))) {
                        wantedKeys.add(String(Number(m)).padStart(3, '0'));
                    }
                }
            }
            for (const list of Object.values(refs.Motions)) {
                if (!Array.isArray(list)) continue;
                list.forEach((entry, idx) => {
                    const file = entry?.File || entry?.file;
                    if (!file) return;
                    const nameOrBase = String(entry?.Name || entry?.name || file.split('/').pop() || '');
                    const match = nameOrBase.match(/motion_(\d+)/i) || file.match(/motion_(\d+)/i);
                    const numKey = match ? String(Number(match[1])).padStart(3, '0') : null;
                    if (!numKey || idx === 0 || wantedKeys.has(numKey)) {
                        filesToFetch.add(file);
                    }
                    if (entry?.Sound) filesToFetch.add(entry.Sound);
                });
            }
        }
    } else {
        // Cubism 2 fallback
        if (modelJson?.model) filesToFetch.add(modelJson.model);
        if (modelJson?.physics) filesToFetch.add(modelJson.physics);
        if (modelJson?.pose) filesToFetch.add(modelJson.pose);
        if (Array.isArray(modelJson?.textures)) modelJson.textures.forEach((t) => t && filesToFetch.add(t));
    }

    const fetched = await Promise.all(
        [...filesToFetch].map(async (rel) => {
            const existing = prevFilesByRel.get(rel);
            if (existing) return existing;
            try {
                const r = await fetch(`${modelDir}/${rel}`, { signal });
                if (r.ok) {
                    const blob = await r.blob();
                    return makeVirtualFile([blob], rel, blob.type);
                }
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
            }
            return makePlaceholderFile(rel);
        })
    );

    // Keep any previously loaded expressions/motions as well so reused models stay complete.
    const mergedFiles = new Map();
    for (const [rel, f] of prevFilesByRel) {
        if (rel !== mainJsonName && rel !== 'params.json') mergedFiles.set(rel, f);
    }
    for (const f of fetched) {
        if (!f) continue;
        const rel = f.webkitRelativePath || f.name;
        if (rel) mergedFiles.set(rel, f);
    }

    const fileList = [
        prevFilesByRel.get(mainJsonName) || makeVirtualFile([JSON.stringify(modelJson)], mainJsonName, 'application/json'),
        prevFilesByRel.get('params.json') || makeVirtualFile([JSON.stringify(paramsJson || {})], 'params.json', 'application/json'),
        ...mergedFiles.values()
    ];

    return { charaId, modelDir, modelUrl, modelJson, paramsJson, fileList };
}

async function preloadArmature(resourceBase, filePath, signal) {
    const rel = normalizeResourceRelPath(filePath);
    const enUrl = `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`;
    const fallbackUrl = `${resourceBase}/${rel}`;
    return loadStoryArmatureAssets(enUrl, signal, {
        fetchExpansion: true,
        fallbackExportJsonUrl: enUrl !== fallbackUrl ? fallbackUrl : null
    });
}

async function runPool(tasks, concurrency, signal) {
    let idx = 0;
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
        while (idx < tasks.length) {
            if (signal?.aborted) return;
            const current = idx++;
            await tasks[current]();
        }
    });
    await Promise.all(workers);
}

async function fetchStoryJson(resourceBase, storyId, signal) {
    const override = await findStoryOverride(storyId);
    if (override) {
        console.info(`[story-loader] Using story override pack "${override.packName}" for ${storyId} (matched ${override.matchedId})`);
        return {
            json: override.json,
            storyUrl: `override://${override.packName}/${override.matchedId}`,
            storySource: 'override'
        };
    }

    const cleanId = String(storyId || '').trim().replace(/\.json$/i, '');
    if (/^9\d/.test(cleanId)) {
        const exBase = await resolveScene0ExedraResourceBase();
        if (exBase) {
            const exUrl = buildStoryJsonUrl(exBase, cleanId);
            try {
                const exResp = await fetch(exUrl, { signal });
                if (exResp && exResp.ok) {
                    return { json: await exResp.json(), storyUrl: exUrl, storySource: 'scene0-exedra' };
                }
            } catch (err) {
                if (err?.name === 'AbortError' || signal?.aborted) throw err;
            }
        }
    }

    const enUrl = buildStoryJsonUrl(EN_DOWNLOAD_RESOURCE_BASE, storyId);
    try {
        const enResp = await fetch(enUrl, { signal });
        if (enResp && enResp.ok) {
            return { json: await enResp.json(), storyUrl: enUrl, storySource: 'en-download' };
        }
    } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) throw err;
    }

    console.info(`[story-loader] Story JSON not found at en-download, falling back to ma-re-data: ${storyId}`);
    const fallbackUrl = buildStoryJsonUrl(resourceBase, storyId);
    const fallbackResp = await fetch(fallbackUrl, { signal });
    if (!fallbackResp.ok) {
        throw new Error(`Failed to fetch story JSON (${fallbackResp.status}): ${storyId}`);
    }
    return { json: await fallbackResp.json(), storyUrl: fallbackUrl, storySource: 'ma-re-data' };
}

/**
 * Fetch a story JSON and preload all assets referenced by it.
 * Missing/typo assets fail softly and are recorded in `stats.failedItems`.
 */
export async function preloadStory(storyId, { signal, onProgress, onStorySource, prevAssets = null, inlineJson = null } = {}) {
    const startMs = performance.now();
    const resourceBase = await resolveStoryResourceBase();
    const { json, storyUrl, storySource } = inlineJson
        ? { json: inlineJson, storyUrl: `local://${storyId}`, storySource: 'local' }
        : await fetchStoryJson(resourceBase, storyId, signal);
    if (typeof onStorySource === 'function') {
        onStorySource({ storyId, storySource });
    }
    const manifest = extractStoryAssetManifest(json);

    const assetSources = [];
    if (prevAssets) assetSources.push(prevAssets);
    for (const entry of recentStoryParts) {
        if (entry?.assets && entry.assets !== prevAssets) {
            assetSources.push(entry.assets);
        }
    }
    const findCached = (getter) => {
        for (const src of assetSources) {
            const hit = getter(src);
            if (hit) return hit;
        }
        return null;
    };

    const objectUrls = new Set();
    const reuseImage = (img) => {
        if (!img) return null;
        if (typeof img.src === 'string' && img.src.startsWith('blob:')) {
            objectUrls.add(img.src);
        }
        return img;
    };
    const assets = {
        bgs: new Map(),
        items: new Map(),
        armatures: new Map(),
        uiImages: new Map(),
        logos: new Map(),
        live2d: new Map(),
        charaSprites: new Map(),
        audio: new Map(),
        _objectUrls: objectUrls
    };

    const jobs = [];

    for (const bg of manifest.bgs) {
        const reused = reuseImage(findCached((s) => s.bgs?.get(bg)));
        if (reused) {
            assets.bgs.set(bg, reused);
            continue;
        }
        const url = `${resourceBase}/image_native/bg/story/${bg}`;
        jobs.push({
            label: `bg:${bg}`,
            run: async () => {
                const img = await preloadImageToRam(url, signal, objectUrls);
                assets.bgs.set(bg, img);
            }
        });
    }

    for (const coverBg of manifest.coverBgs) {
        const reused = reuseImage(findCached((s) => s.items?.get(coverBg) || s.bgs?.get(coverBg)));
        if (reused) {
            assets.items.set(coverBg, reused);
            assets.bgs.set(coverBg, reused);
            continue;
        }
        const rel = normalizeResourceRelPath(coverBg);
        const candidates = rel.includes('/')
            ? [`${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`, `${resourceBase}/${rel}`]
            : [
                `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`,
                `${resourceBase}/${rel}`,
                `${resourceBase}/image_native/bg/story/${rel}`
            ];
        jobs.push({
            label: `coverBg:${coverBg}`,
            run: async () => {
                let lastErr = null;
                for (const url of candidates) {
                    try {
                        const img = await preloadImageToRam(url, signal, objectUrls);
                        assets.items.set(coverBg, img);
                        assets.bgs.set(coverBg, img);
                        return;
                    } catch (err) {
                        if (err?.name === 'AbortError') throw err;
                        lastErr = err;
                    }
                }
                if (lastErr) throw lastErr;
            }
        });
    }

    for (const uiKey of manifest.uiImages) {
        const reused = reuseImage(findCached((s) => s.uiImages?.get(uiKey)));
        if (reused) {
            assets.uiImages.set(uiKey, reused);
            continue;
        }
        const relPath = UI_IMAGE_PATHS[uiKey];
        if (!relPath) continue;
        const url = magicaUrl(relPath);
        jobs.push({
            label: `ui:${uiKey}`,
            run: async () => {
                const img = await preloadImageToRam(url, signal, objectUrls);
                assets.uiImages.set(uiKey, img);
            }
        });
    }

    if (manifest.hasChapterCard) {
        const sectionId = String(storyId || '').split('-')[0].trim();
        const groupDigit = sectionId[0] || '1';
        const chapterRel = `image_native/scene/story/scenario_${groupDigit}/story_chapter_${sectionId}.png`;
        const titleRel = `image_native/scene/story/scenario_${groupDigit}/story_title_${sectionId}.png`;
        for (const [key, rel] of [['chapter', chapterRel], ['chapterTitle', titleRel]]) {
            jobs.push({
                label: `ui:${key}`,
                run: async () => {
                    try {
                        const img = await preloadImageToRam(`${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`, signal, objectUrls);
                        assets.uiImages.set(key, img);
                        return;
                    } catch (err) {
                        if (err?.name === 'AbortError') throw err;
                    }
                    const img = await preloadImageToRam(`${resourceBase}/${rel}`, signal, objectUrls);
                    assets.uiImages.set(key, img);
                }
            });
        }
    }

    for (const itemPath of manifest.items) {
        const reused = reuseImage(findCached((s) => s.items?.get(itemPath)));
        if (reused) {
            assets.items.set(itemPath, reused);
            continue;
        }
        const rel = normalizeResourceRelPath(itemPath);
        const enUrl = `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`;
        const fallbackUrl = `${resourceBase}/${rel}`;
        jobs.push({
            label: `item:${itemPath}`,
            run: async () => {
                if (rel.startsWith(SCENE0_EXEDRA_IMG_PREFIX)) {
                    const exBase = await resolveScene0ExedraResourceBase();
                    if (exBase) {
                        const img = await preloadImageToRam(`${exBase}/${rel}`, signal, objectUrls);
                        assets.items.set(itemPath, img);
                        return;
                    }
                }
                try {
                    const img = await preloadImageToRam(enUrl, signal, objectUrls);
                    assets.items.set(itemPath, img);
                    return;
                } catch (err) {
                    if (err?.name === 'AbortError') throw err;
                }
                const img = await preloadImageToRam(fallbackUrl, signal, objectUrls);
                assets.items.set(itemPath, img);
            }
        });
    }

    for (const armPath of manifest.armatures) {
        const reused = findCached((s) => s.armatures?.get(armPath));
        if (reused) {
            assets.armatures.set(armPath, reused);
            continue;
        }
        jobs.push({
            label: `armature:${armPath}`,
            run: async () => {
                const data = await preloadArmature(resourceBase, armPath, signal);
                assets.armatures.set(armPath, data);
            }
        });
    }

    for (const faction of manifest.logos) {
        const reused = reuseImage(findCached((s) => s.logos?.get(faction)));
        if (reused) {
            assets.logos.set(faction, reused);
            continue;
        }
        const url = `${resourceBase}/image_native/effect/story/logo_${faction}.png`;
        jobs.push({
            label: `logo:${faction}`,
            run: async () => {
                const img = await preloadImageToRam(url, signal, objectUrls);
                assets.logos.set(faction, img);
            }
        });
    }

    for (const charaId of manifest.charaIds) {
        const prevChara = findCached((s) => s.live2d?.get(charaId));
        jobs.push({
            label: `live2d:${charaId}`,
            run: async () => {
                const data = await preloadLive2DModel(
                    resourceBase,
                    charaId,
                    manifest.charaUsage.get(charaId),
                    signal,
                    prevChara
                );
                assets.live2d.set(charaId, data);
            }
        });
    }

    for (const spriteKey of manifest.charaSprites) {
        const reused = reuseImage(findCached((s) => s.charaSprites?.get(spriteKey)));
        if (reused) {
            assets.charaSprites.set(spriteKey, reused);
            continue;
        }
        jobs.push({
            label: `sprite:${spriteKey}`,
            run: async () => {
                const hasSuffix = spriteKey.includes('_');
                const baseId = hasSuffix ? spriteKey.split('_')[0] : spriteKey;
                const candidates = hasSuffix
                    ? [
                        `${resourceBase}/image_native/chara/chara_${spriteKey}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${baseId}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${baseId}_00_b.png`
                    ]
                    : [
                        `${resourceBase}/image_native/chara/chara_${baseId}_b.png`,
                        `${resourceBase}/image_native/chara/chara_${baseId}_00_b.png`
                    ];
                let lastErr = null;
                for (const url of candidates) {
                    try {
                        const img = await preloadImageToRam(url, signal, objectUrls);
                        assets.charaSprites.set(spriteKey, img);
                        return;
                    } catch (err) {
                        if (err?.name === 'AbortError') throw err;
                        lastErr = err;
                    }
                }
                if (lastErr) throw lastErr;
            }
        });
    }

    const audioSpecs = [
        ['bgm', manifest.bgms, (n) => `${resourceBase}/sound_native/bgm/${n}_hca.hca`],
        ['se', manifest.ses, null],
        ['surround', manifest.surrounds, (n) => `${resourceBase}/sound_native/surround/${n}_hca.hca`],
        ['jingle', manifest.jingles, (n) => `${resourceBase}/sound_native/jingle/${n}_hca.hca`],
        ['voice', manifest.voices, (n) => `${resourceBase}/sound_native/voice/${n}_hca.hca`],
        ['voiceFull', manifest.voiceFulls, (n) => `${resourceBase}/sound_native/${n}_hca.hca`]
    ];

    for (const [kind, list, toUrl] of audioSpecs) {
        for (const name of list) {
            const cacheKey = `${kind}:${name}`;
            const reused = findCached((s) => s.audio?.get(cacheKey));
            if (reused) {
                assets.audio.set(cacheKey, reused);
                continue;
            }
            jobs.push({
                label: cacheKey,
                run: async () => {
                    const buf = kind === 'se'
                        ? await fetchSeArrayBuffer(resourceBase, name, signal)
                        : await fetchArrayBuffer(toUrl(name), signal);
                    assets.audio.set(cacheKey, buf);
                }
            });
        }
    }

    let total = jobs.length;
    let loaded = 0;
    let failed = 0;
    const failedItems = [];

    const runTrackedJob = (job) => async () => {
        try {
            await job.run();
            loaded++;
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            failed++;
            failedItems.push({ label: job.label, error: err?.message || String(err) });
            console.warn(`[story-loader] Soft-failed ${job.label}:`, err?.message || err);
        } finally {
            onProgress?.({ loaded, failed, total });
        }
    };

    await runPool(jobs.map(runTrackedJob), CONCURRENCY, signal);

    if (!signal?.aborted) {
        const extraAudioKeys = new Set();
        for (const armData of assets.armatures.values()) {
            collectArmatureFrameAudio(armData?.json, extraAudioKeys);
        }
        const extraJobs = [];
        for (const key of extraAudioKeys) {
            if (assets.audio.has(key)) continue;
            const reused = findCached((s) => s.audio?.get(key));
            if (reused) {
                assets.audio.set(key, reused);
                continue;
            }
            const sep = key.indexOf(':');
            const kind = key.slice(0, sep);
            const name = key.slice(sep + 1);
            if (!name) continue;
            extraJobs.push({
                label: key,
                run: async () => {
                    const buf = kind === 'se'
                        ? await fetchSeArrayBuffer(resourceBase, name, signal)
                        : kind === 'bgm'
                            ? await fetchArrayBuffer(`${resourceBase}/sound_native/bgm/${name}_hca.hca`, signal)
                            : await fetchArrayBuffer(`${resourceBase}/sound_native/surround/${name}_hca.hca`, signal);
                    assets.audio.set(key, buf);
                }
            });
        }
        if (extraJobs.length > 0) {
            total += extraJobs.length;
            await runPool(extraJobs.map(runTrackedJob), CONCURRENCY, signal);
        }
    }

    return {
        storyId,
        storyUrl,
        storySource,
        json,
        manifest,
        assets,
        stats: {
            total,
            loaded,
            failed,
            failedItems,
            elapsedMs: Math.round(performance.now() - startMs)
        }
    };
}
