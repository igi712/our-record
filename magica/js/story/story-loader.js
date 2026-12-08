// magica/js/story/story-loader.js — Story JSON fetcher, manifest extractor, and asset preloader.

import { resolveMaReAssetsBase, normalizeExpressionName } from '../viewer/model-assets.js';
import { parsePlist, loadCocosStudioFromLocalFiles } from '../../../lib/cocos-to-pixi.js';

const CONCURRENCY = 6;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
export const EN_DOWNLOAD_RESOURCE_BASE = 'https://raw.githubusercontent.com/Puella-Care/en-download/refs/heads/main/magica/resource/download/asset/master/resource';

let cachedResourceBase = null;
const seAvailabilityCache = new Map();

/**
 * Probe once per resourceBase whether unpacked `sound_native/se/` exists (local-only, omitted in remote ma-re-data).
 */
export async function probeStorySeAvailability(resourceBase, signal) {
    const base = String(resourceBase || '').replace(/\/+$/, '');
    if (!base) return false;
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    if (seAvailabilityCache.has(base)) {
        return seAvailabilityCache.get(base);
    }

    const probePromise = (async () => {
        const probeController = new AbortController();
        const timer = setTimeout(() => probeController.abort(), 2500);
        const onOuterAbort = () => probeController.abort();
        if (signal) signal.addEventListener('abort', onOuterAbort, { once: true });
        try {
            const resp = await fetch(`${base}/sound_native/se/7226_shock_hca.hca`, {
                method: 'HEAD',
                cache: 'no-store',
                signal: probeController.signal
            });
            if (resp && resp.ok) return true;
        } catch (err) {
            if (signal?.aborted) {
                seAvailabilityCache.delete(base);
                throw err;
            }
        } finally {
            clearTimeout(timer);
            if (signal) signal.removeEventListener('abort', onOuterAbort);
        }
        console.info('[story-loader] sound_native/se/ unavailable at base; skipping story SE fetches');
        return false;
    })();

    seAvailabilityCache.set(base, probePromise);
    return probePromise;
}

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

function isValidAudioName(name) {
    if (!name || typeof name !== 'string') return false;
    const trimmed = name.trim();
    return Boolean(trimmed) && trimmed.toLowerCase() !== 'stop';
}

export function normalizeResourceRelPath(rawPath) {
    return String(rawPath || '')
        .trim()
        .replace(/^\/+/, '')
        .replace(/^resource\//i, '');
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
    const items = new Set();
    const armatures = new Set();
    const logos = new Set();
    const charaIds = new Set();
    const charaSprites = new Set();
    const charaUsage = new Map(); // id -> { faces: Set<string>, motions: Set<number> }
    const bgms = new Set();
    const ses = new Set();
    const surrounds = new Set();
    const jingles = new Set();
    const voices = new Set();
    const voiceFulls = new Set();
    const movies = new Set();
    let hasChapterCard = false;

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

            for (const bg of [turn.bg, turn.narrationBg, turn.FnarrationCoverBg, turn.questBg]) {
                if (isRealBgImage(bg)) bgs.add(bg.trim());
            }

            if (turn.chapterIn) hasChapterCard = true;
            for (const tc of [turn.turnChangeIn, turn.turnChangeOut, turn.questTurnChangeIn, turn.questTurnChangeOut]) {
                if (typeof tc !== 'string') continue;
                const logoMatch = tc.match(/logo_([a-z0-9]+)/i);
                if (logoMatch) logos.add(logoMatch[1].toLowerCase());
            }

            if (isValidAudioName(turn.bgm)) bgms.add(turn.bgm.trim());
            if (isValidAudioName(turn.se)) ses.add(turn.se.trim());
            if (isValidAudioName(turn.surround)) surrounds.add(turn.surround.trim());
            if (isValidAudioName(turn.jingle)) jingles.add(turn.jingle.trim());
            if (isValidAudioName(turn.voice)) voices.add(turn.voice.trim());
            if (isValidAudioName(turn.voiceFull)) voiceFulls.add(turn.voiceFull.trim());
            if (isValidAudioName(turn.voiceFullAuto)) voiceFulls.add(turn.voiceFullAuto.trim());
            if (turn.movie && typeof turn.movie === 'string' && turn.movie.trim()) {
                movies.add(turn.movie.trim());
            }

            for (const textField of [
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
            ]) {
                if (typeof textField !== 'string' || !textField.includes('[')) continue;
                const tagRe = /\[([a-zA-Z0-9_]+):([^\]]*)\]/g;
                let match;
                while ((match = tagRe.exec(textField)) !== null) {
                    const tag = match[1].toLowerCase();
                    const val = match[2];
                    if (tag === 'chara' || tag === 'live2dname') {
                        const parts = val.split(':');
                        for (const rawCmd of parts.slice(1)) {
                            const cmd = rawCmd.trim();
                            const vfMatch = cmd.match(/^voiceFull_(.+)$/i);
                            if (vfMatch && isValidAudioName(vfMatch[1])) {
                                voiceFulls.add(vfMatch[1].trim());
                            } else if (/^effect_/i.test(cmd)) {
                                collectCharaEffectArmatures(cmd, armatures);
                            }
                        }
                        continue;
                    }
                    if (!isValidAudioName(val)) continue;
                    const trimmed = val.trim();
                    if (tag === 'se') ses.add(trimmed);
                    else if (tag === 'surround') surrounds.add(trimmed);
                    else if (tag === 'jingle') jingles.add(trimmed);
                    else if (tag === 'bgm') bgms.add(trimmed);
                    else if (tag === 'voice') voices.add(trimmed);
                    else if (tag === 'voicefull' || tag === 'voicefullauto') voiceFulls.add(trimmed);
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

            if (Array.isArray(turn.armatureList)) {
                for (const arm of turn.armatureList) {
                    const fp = String(arm?.filePath || '').trim();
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
                            let usage = charaUsage.get(idStr);
                            if (!usage) {
                                usage = { faces: new Set(), motions: new Set() };
                                charaUsage.set(idStr, usage);
                            }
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
                    if (isValidAudioName(ch.voice)) voices.add(ch.voice.trim());
                    if (isValidAudioName(ch.voiceFull)) voiceFulls.add(ch.voiceFull.trim());
                    if (isValidAudioName(ch.voiceFullAuto)) voiceFulls.add(ch.voiceFullAuto.trim());
                }
            }
        }
    }

    return {
        version: Number.isFinite(Number(storyJson?.version)) ? Number(storyJson.version) : 0,
        turnCount,
        groupCount: groups.length,
        bgs: [...bgs],
        items: [...items],
        armatures: [...armatures],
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

function loadImage(url, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
        }
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const onAbort = () => {
            img.src = '';
            reject(new DOMException('Aborted', 'AbortError'));
        };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });

        img.onload = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve(img);
        };
        img.onerror = () => {
            if (signal) signal.removeEventListener('abort', onAbort);
            reject(new Error(`Image load failed: ${url}`));
        };
        img.src = url;
    });
}

async function fetchArrayBuffer(url, signal) {
    const resp = await fetch(url, { signal });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${url}`);
    return resp.arrayBuffer();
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

async function preloadLive2DModel(resourceBase, charaId, usage, signal) {
    const modelDir = `${resourceBase}/image_native/live2d_v4/${charaId}`;
    let mainJsonName = 'model.model3.json';
    let modelUrl = `${modelDir}/${mainJsonName}`;
    let resp = await fetch(modelUrl, { signal });
    if (!resp.ok) {
        mainJsonName = 'model.json';
        modelUrl = `${modelDir}/${mainJsonName}`;
        resp = await fetch(modelUrl, { signal });
    }
    if (!resp.ok) {
        throw new Error(`Live2D model JSON missing for ${charaId} (HTTP ${resp.status})`);
    }
    const modelJson = await resp.json();

    // Fetch params.json softly (not all NPC/enemy models have it)
    let paramsJson = null;
    try {
        const pResp = await fetch(`${modelDir}/params.json`, { signal });
        if (pResp.ok) paramsJson = await pResp.json();
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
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

    const fileList = [
        makeVirtualFile([JSON.stringify(modelJson)], mainJsonName, 'application/json'),
        makeVirtualFile([JSON.stringify(paramsJson || {})], 'params.json', 'application/json'),
        ...fetched.filter(Boolean)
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
export async function preloadStory(storyId, { signal, onProgress } = {}) {
    const startMs = performance.now();
    const resourceBase = await resolveStoryResourceBase();
    const { json, storyUrl, storySource } = await fetchStoryJson(resourceBase, storyId, signal);
    const manifest = extractStoryAssetManifest(json);

    const assets = {
        bgs: new Map(),
        items: new Map(),
        armatures: new Map(),
        logos: new Map(),
        live2d: new Map(),
        charaSprites: new Map(),
        audio: new Map()
    };

    const jobs = [];

    for (const bg of manifest.bgs) {
        const url = `${resourceBase}/image_native/bg/story/${bg}`;
        jobs.push({
            label: `bg:${bg}`,
            run: async () => {
                const img = await loadImage(url, signal);
                assets.bgs.set(bg, img);
            }
        });
    }

    for (const itemPath of manifest.items) {
        const rel = normalizeResourceRelPath(itemPath);
        const enUrl = `${EN_DOWNLOAD_RESOURCE_BASE}/${rel}`;
        const fallbackUrl = `${resourceBase}/${rel}`;
        jobs.push({
            label: `item:${itemPath}`,
            run: async () => {
                try {
                    const img = await loadImage(enUrl, signal);
                    assets.items.set(itemPath, img);
                    return;
                } catch (err) {
                    if (err?.name === 'AbortError') throw err;
                }
                const img = await loadImage(fallbackUrl, signal);
                assets.items.set(itemPath, img);
            }
        });
    }

    for (const armPath of manifest.armatures) {
        jobs.push({
            label: `armature:${armPath}`,
            run: async () => {
                const data = await preloadArmature(resourceBase, armPath, signal);
                assets.armatures.set(armPath, data);
            }
        });
    }

    for (const faction of manifest.logos) {
        const url = `${resourceBase}/image_native/effect/story/logo_${faction}.png`;
        jobs.push({
            label: `logo:${faction}`,
            run: async () => {
                const img = await loadImage(url, signal);
                assets.logos.set(faction, img);
            }
        });
    }

    for (const charaId of manifest.charaIds) {
        jobs.push({
            label: `live2d:${charaId}`,
            run: async () => {
                const data = await preloadLive2DModel(
                    resourceBase,
                    charaId,
                    manifest.charaUsage.get(charaId),
                    signal
                );
                assets.live2d.set(charaId, data);
            }
        });
    }

    for (const spriteKey of manifest.charaSprites) {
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
                        const img = await loadImage(url, signal);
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

    const hasSeDir = manifest.ses.length > 0
        ? await probeStorySeAvailability(resourceBase, signal)
        : false;

    const audioSpecs = [
        ['bgm', manifest.bgms, (n) => `${resourceBase}/sound_native/bgm/${n}_hca.hca`],
        ...(hasSeDir ? [['se', manifest.ses, (n) => `${resourceBase}/sound_native/se/${n}_hca.hca`]] : []),
        ['surround', manifest.surrounds, (n) => `${resourceBase}/sound_native/surround/${n}_hca.hca`],
        ['jingle', manifest.jingles, (n) => `${resourceBase}/sound_native/jingle/${n}_hca.hca`],
        ['voice', manifest.voices, (n) => `${resourceBase}/sound_native/voice/${n}_hca.hca`],
        ['voiceFull', manifest.voiceFulls, (n) => `${resourceBase}/sound_native/${n}_hca.hca`]
    ];

    for (const [kind, list, toUrl] of audioSpecs) {
        for (const name of list) {
            const url = toUrl(name);
            jobs.push({
                label: `${kind}:${name}`,
                run: async () => {
                    const buf = await fetchArrayBuffer(url, signal);
                    assets.audio.set(`${kind}:${name}`, buf);
                }
            });
        }
    }

    const total = jobs.length;
    let loaded = 0;
    let failed = 0;
    const failedItems = [];

    const tasks = jobs.map((job) => async () => {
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
    });

    await runPool(tasks, CONCURRENCY, signal);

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
