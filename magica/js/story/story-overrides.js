// magica/js/story/story-overrides.js — IndexedDB story JSON override packs, ZIP reader, and JP nametag detection.

const DB_NAME = 'mrStoryOverrides';
const DB_VERSION = 1;
const STORE_NAME = 'packs';
const KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;

let dbPromise = null;

function openOverridesDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            reject(new Error('IndexedDB is unavailable in this browser.'));
            return;
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME, { keyPath: 'id' });
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => {
            dbPromise = null;
            reject(req.error || new Error('Failed to open story overrides database.'));
        };
    });
    return dbPromise;
}

function normalizeStoryId(raw) {
    return String(raw || '').trim().replace(/\.json$/i, '');
}

function stripSecretSuffix(storyId) {
    return normalizeStoryId(storyId).replace(/_[A-Za-z0-9]+$/, '');
}

function isValidStoryJson(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
    const rawStory = obj.story;
    return Array.isArray(rawStory) || (Boolean(rawStory) && typeof rawStory === 'object');
}

function makePackId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `pack_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

async function getAllPacksRaw() {
    const db = await openOverridesDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => {
            const rows = Array.isArray(req.result) ? req.result : [];
            rows.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
            resolve(rows);
        };
        req.onerror = () => reject(req.error || new Error('Failed to read story override packs.'));
    });
}

async function putPackRaw(pack) {
    const db = await openOverridesDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(pack);
        tx.oncomplete = () => resolve(pack);
        tx.onerror = () => reject(tx.error || new Error('Failed to save story override pack.'));
    });
}

/**
 * Unpack `.json` scenario entries from a ZIP ArrayBuffer using native DecompressionStream.
 */
async function extractJsonEntriesFromZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const len = bytes.length;
    if (len < 22) throw new Error('Invalid ZIP file (too short).');

    // Locate End of Central Directory (EOCD) signature 0x06054b50
    const minEocdPos = Math.max(0, len - 65557);
    let eocdPos = -1;
    for (let i = len - 22; i >= minEocdPos; i--) {
        if (view.getUint32(i, true) === 0x06054b50) {
            eocdPos = i;
            break;
        }
    }
    if (eocdPos < 0) throw new Error('Invalid ZIP file (missing central directory).');

    const totalEntries = view.getUint16(eocdPos + 10, true);
    const cdOffset = view.getUint32(eocdPos + 16, true);
    const decoder = new TextDecoder('utf-8');

    const stories = {};
    let skipped = 0;
    let pos = cdOffset;

    for (let idx = 0; idx < totalEntries; idx++) {
        if (pos + 46 > len || view.getUint32(pos, true) !== 0x02014b50) {
            throw new Error('Corrupt ZIP central directory.');
        }
        const method = view.getUint16(pos + 10, true);
        const compressedSize = view.getUint32(pos + 20, true);
        const nameLen = view.getUint16(pos + 28, true);
        const extraLen = view.getUint16(pos + 30, true);
        const commentLen = view.getUint16(pos + 32, true);
        const localHeaderOffset = view.getUint32(pos + 42, true);

        const entryPath = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
        pos += 46 + nameLen + extraLen + commentLen;

        if (entryPath.endsWith('/')) continue;
        if (entryPath.startsWith('__MACOSX/') || entryPath.includes('/__MACOSX/')) continue;
        const baseName = entryPath.split('/').pop() || '';
        if (!baseName || baseName.startsWith('._') || !baseName.toLowerCase().endsWith('.json')) {
            skipped++;
            continue;
        }

        if (localHeaderOffset + 30 > len || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
            skipped++;
            continue;
        }
        const localNameLen = view.getUint16(localHeaderOffset + 26, true);
        const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > len) {
            skipped++;
            continue;
        }

        const compressedSlice = bytes.subarray(dataStart, dataEnd);
        let text = '';
        if (method === 0) {
            text = decoder.decode(compressedSlice);
        } else if (method === 8) {
            if (typeof DecompressionStream === 'undefined') {
                throw new Error('This browser does not support native ZIP decompression (DecompressionStream).');
            }
            const ds = new DecompressionStream('deflate-raw');
            text = await new Response(new Blob([compressedSlice]).stream().pipeThrough(ds)).text();
        } else {
            skipped++;
            continue;
        }

        try {
            const parsed = JSON.parse(text);
            if (!isValidStoryJson(parsed)) {
                skipped++;
                continue;
            }
            const storyId = normalizeStoryId(baseName);
            if (storyId) stories[storyId] = parsed;
        } catch {
            skipped++;
        }
    }

    return { stories, skipped };
}

/**
 * Parse a single local `.json` File for one-off playback.
 */
export async function parseLocalStoryJsonFile(file) {
    if (!file) throw new Error('No file selected.');
    const text = await file.text();
    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch {
        throw new Error(`Invalid JSON file: ${file.name}`);
    }
    if (!isValidStoryJson(parsed)) {
        throw new Error(`Not a valid Magia Record story JSON: ${file.name}`);
    }
    return {
        storyId: normalizeStoryId(file.name) || 'local_story',
        json: parsed,
        fileName: file.name
    };
}

/**
 * Import one or more `.zip` or `.json` files into IndexedDB as override pack(s).
 */
export async function importStoryOverrideFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) {
        return { packsAdded: 0, totalStories: 0, skipped: 0 };
    }

    let packsAdded = 0;
    let totalStories = 0;
    let skipped = 0;
    const looseStories = {};
    const looseNames = [];

    for (const file of files) {
        const lower = String(file.name || '').toLowerCase();
        if (lower.endsWith('.zip')) {
            const buf = await file.arrayBuffer();
            const res = await extractJsonEntriesFromZip(buf);
            skipped += res.skipped;
            const count = Object.keys(res.stories).length;
            if (count > 0) {
                const packName = file.name.replace(/\.zip$/i, '') || file.name;
                await putPackRaw({
                    id: makePackId(),
                    name: packName,
                    enabled: true,
                    createdAt: Date.now() + packsAdded,
                    stories: res.stories,
                    count
                });
                packsAdded++;
                totalStories += count;
            }
        } else if (lower.endsWith('.json')) {
            try {
                const { storyId, json } = await parseLocalStoryJsonFile(file);
                looseStories[storyId] = json;
                looseNames.push(storyId);
            } catch {
                skipped++;
            }
        } else {
            skipped++;
        }
    }

    const looseCount = Object.keys(looseStories).length;
    if (looseCount > 0) {
        const packName = looseCount === 1
            ? looseNames[0]
            : `Custom JSONs (${looseCount} files)`;
        await putPackRaw({
            id: makePackId(),
            name: packName,
            enabled: true,
            createdAt: Date.now() + packsAdded,
            stories: looseStories,
            count: looseCount
        });
        packsAdded++;
        totalStories += looseCount;
    }

    return { packsAdded, totalStories, skipped };
}

/**
 * List saved override packs (metadata only, newest first).
 */
export async function listStoryOverridePacks() {
    try {
        const rows = await getAllPacksRaw();
        return rows.map((p) => ({
            id: p.id,
            name: p.name,
            enabled: p.enabled !== false,
            count: Number(p.count) || Object.keys(p.stories || {}).length,
            createdAt: p.createdAt || 0
        }));
    } catch (err) {
        console.warn('[story-overrides] Failed to list packs:', err);
        return [];
    }
}

export async function setStoryOverridePackEnabled(packId, enabled) {
    const db = await openOverridesDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const getReq = store.get(packId);
        getReq.onsuccess = () => {
            const pack = getReq.result;
            if (!pack) {
                resolve(false);
                return;
            }
            pack.enabled = Boolean(enabled);
            store.put(pack);
        };
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('Failed to update override pack.'));
    });
}

export async function deleteStoryOverridePack(packId) {
    const db = await openOverridesDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(packId);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('Failed to delete override pack.'));
    });
}

export async function clearAllStoryOverridePacks() {
    const db = await openOverridesDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => reject(tx.error || new Error('Failed to clear override packs.'));
    });
}

/**
 * Find a matching story JSON in enabled IndexedDB override packs.
 * Checks exact storyId first, then bare ID without `_secret` suffix.
 */
export async function findStoryOverride(storyId) {
    const cleanId = normalizeStoryId(storyId);
    if (!cleanId) return null;
    const bareId = stripSecretSuffix(cleanId);

    let packs;
    try {
        packs = await getAllPacksRaw();
    } catch (err) {
        console.warn('[story-overrides] Override lookup failed:', err);
        return null;
    }

    const enabledPacks = packs.filter((p) => p && p.enabled !== false && p.stories);
    if (enabledPacks.length === 0) return null;

    // Pass 1: exact storyId match
    for (const pack of enabledPacks) {
        if (Object.prototype.hasOwnProperty.call(pack.stories, cleanId)) {
            return {
                json: pack.stories[cleanId],
                packId: pack.id,
                packName: pack.name,
                matchedId: cleanId
            };
        }
    }

    // Pass 2: bare storyId match (ignoring _secret suffix)
    if (bareId) {
        for (const pack of enabledPacks) {
            for (const key of Object.keys(pack.stories)) {
                if (stripSecretSuffix(key) === bareId) {
                    return {
                        json: pack.stories[key],
                        packId: pack.id,
                        packName: pack.name,
                        matchedId: key
                    };
                }
            }
        }
    }

    return null;
}

/**
 * Determine whether an overridden/local story JSON is JP by checking nametags for kana.
 * Avoids false positives from garbled witch/uwasa/familiar dialogue in EN scripts.
 */
export function isJpStoryByNametags(storyJson) {
    const rawStory = storyJson?.story;
    const groups = Array.isArray(rawStory)
        ? [rawStory]
        : (rawStory && typeof rawStory === 'object' ? Object.values(rawStory) : []);

    let sawNametag = false;
    let narrationHasKana = false;

    for (const turns of groups) {
        if (!Array.isArray(turns)) continue;
        for (const turn of turns) {
            if (!turn || typeof turn !== 'object') continue;
            for (const key of ['nameLeft', 'nameRight', 'nameCenter', 'nameNarration']) {
                const val = turn[key];
                if (typeof val === 'string' && val.trim()) {
                    sawNametag = true;
                    if (KANA_RE.test(val)) return true;
                }
            }
            if (!narrationHasKana) {
                for (const key of ['narration', 'Fnarration']) {
                    const val = turn[key];
                    if (typeof val === 'string' && KANA_RE.test(val)) {
                        narrationHasKana = true;
                    }
                }
            }
        }
    }

    // If nametags exist and none contained kana, it's EN; otherwise fall back to narration check
    return sawNametag ? false : narrationHasKana;
}
