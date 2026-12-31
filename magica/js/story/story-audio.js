// magica/js/story/story-audio.js — Magia Record ADV Story audio manager & lip-sync source (Step 4).
//
// Manages story BGM, surround beds/SFX, SE, jingles, and character/full voices,
// hooking into `engine/audio.js` volume settings and providing upstream AnalyserNodes
// for Live2D audio-driven lip-sync.

import { magicaUrl } from '../paths.js';
import {
    getHcaRuntime,
    getBgmVolume,
    getSeVolume,
    getVoiceVolume,
    onBgmVolumeChange,
    onSeVolumeChange,
    onVoiceVolumeChange,
    safeStopHcaPlayer
} from '../engine/audio.js';

const KEY1 = 0x01395C51;
const KEY2 = 0x00000000;

function normalizeAudioKey(raw) {
    return String(raw || '')
        .trim()
        .replace(/_hca\.hca$/i, '')
        .replace(/\.hca$/i, '');
}

function buildAudioUrl(resourceBase, kind, name) {
    const cleanBase = String(resourceBase || '').replace(/\/+$/, '');
    if (kind === 'se') {
        return magicaUrl(`resource/sound_native/se/${name}_hca.hca`);
    }
    if (kind === 'bgm') return `${cleanBase}/sound_native/bgm/${name}_hca.hca`;
    if (kind === 'surround') return `${cleanBase}/sound_native/surround/${name}_hca.hca`;
    if (kind === 'jingle') return `${cleanBase}/sound_native/jingle/${name}_hca.hca`;
    if (kind === 'voice') return `${cleanBase}/sound_native/voice/${name}_hca.hca`;
    if (kind === 'voiceFull') return `${cleanBase}/sound_native/${name}_hca.hca`;
    return '';
}

function disconnectSafely(node) {
    try { node?.disconnect?.(); } catch {}
}

function stopBufferSourceSafely(src) {
    if (!src) return;
    try { src.onended = null; } catch {}
    try { src.stop(0); } catch {}
    disconnectSafely(src);
}

/**
 * Create a per-session Story audio manager bound to `resourceBase`.
 */
export function createStoryAudioManager({ resourceBase } = {}) {
    let partAssets = null;
    const decryptedCache = new Map();   // `${kind}:${name}` -> Promise<Uint8Array | null>
    const seDecodedCache = new Map();   // `${kind}:${name}` -> Promise<AudioBuffer | null>
    const voiceDecodedCache = new Map(); // `${kind}:${name}` -> Promise<AudioBuffer | null>

    let seCtx = null;
    let seGainNode = null;
    let voiceCtx = null;

    // BGM state
    let bgmPlayer = null;
    let currentBgmName = null;
    let pendingBgmName = null;
    let pendingBgmPromise = null;
    let bgmToken = 0;
    let bgmFadeTimer = null;
    const fadingOutBgmPlayers = new Set();

    function stopFadingOutBgmPlayers(fadeMs = 30) {
        if (fadingOutBgmPlayers.size === 0) return;
        const stale = Array.from(fadingOutBgmPlayers);
        fadingOutBgmPlayers.clear();
        for (const p of stale) {
            safeStopHcaPlayer(p, { fadeMs }).catch(() => {});
        }
    }

    // Surround state (concurrent looping beds or one-shot SFX)
    const surroundPlayers = new Map(); // name -> HCAWebAudioLoopPlayer
    let surroundStopGen = 0;
    const activeSurroundOneShots = new Set();

    // One-shot SE & jingle sources
    const activeSeSources = new Set();
    const activeJingleSources = new Set();

    // Active voices + cancellation epochs
    const activeVoices = new Set();
    const stoppedVoiceKeys = new Set();
    const voiceKeyToken = new Map();
    const actorVoiceToken = new Map();
    let voiceStopAllEpoch = 0;
    let voiceAutoEpoch = 0;

    let disposed = false;

    function getSeContext() {
        if (disposed) return null;
        if (!seCtx || seCtx.state === 'closed') {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            seCtx = new AudioCtx();
            seGainNode = seCtx.createGain();
            seGainNode.gain.value = getSeVolume();
            seGainNode.connect(seCtx.destination);
        }
        return seCtx;
    }

    function getSeGain() {
        getSeContext();
        return seGainNode;
    }

    function getVoiceContext() {
        if (disposed) return null;
        if (!voiceCtx || voiceCtx.state === 'closed') {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            try {
                voiceCtx = new AudioCtx({ sampleRate: 44100 });
            } catch {
                voiceCtx = new AudioCtx();
            }
        }
        return voiceCtx;
    }

    const unsubBgmVol = onBgmVolumeChange((vol) => {
        if (!bgmFadeTimer && bgmPlayer && !bgmPlayer.closed && bgmPlayer.gainNode && bgmPlayer.audioCtx?.state !== 'closed') {
            const now = bgmPlayer.audioCtx.currentTime;
            const g = bgmPlayer.gainNode.gain;
            g.cancelScheduledValues(now);
            g.setValueAtTime(vol, now);
        }
    });

    const unsubSeVol = onSeVolumeChange((vol) => {
        if (seGainNode && seCtx && seCtx.state !== 'closed') {
            const now = seCtx.currentTime;
            const g = seGainNode.gain;
            g.cancelScheduledValues(now);
            g.setValueAtTime(vol, now);
        }
        for (const player of surroundPlayers.values()) {
            if (player && !player.closed && player.gainNode && player.audioCtx?.state !== 'closed') {
                const now = player.audioCtx.currentTime;
                const g = player.gainNode.gain;
                g.cancelScheduledValues(now);
                g.setValueAtTime(vol, now);
            }
        }
    });

    const unsubVoiceVol = onVoiceVolumeChange((vol) => {
        for (const entry of activeVoices) {
            if (entry.stopped || !entry.gainNode || !voiceCtx || voiceCtx.state === 'closed') continue;
            const now = voiceCtx.currentTime;
            const g = entry.gainNode.gain;
            g.cancelScheduledValues(now);
            g.setValueAtTime(vol, now);
        }
    });

    function setPartAssets(assets) {
        partAssets = assets || null;
        decryptedCache.clear();
        seDecodedCache.clear();
        voiceDecodedCache.clear();
        stoppedVoiceKeys.clear();
        voiceKeyToken.clear();
        actorVoiceToken.clear();
    }

    async function getDecryptedBytes(kind, name, signal) {
        const cleanName = normalizeAudioKey(name);
        if (!cleanName || disposed) return null;
        const cacheKey = `${kind}:${cleanName}`;
        if (decryptedCache.has(cacheKey)) {
            return decryptedCache.get(cacheKey);
        }

        const p = (async () => {
            try {
                let rawBytes = null;
                const preloaded = partAssets?.audio?.get(cacheKey);
                if (preloaded) {
                    // Always copy before passing to worker so preloaded ArrayBuffer stays intact
                    rawBytes = new Uint8Array(preloaded.slice(0));
                } else {
                    const url = buildAudioUrl(resourceBase, kind, cleanName);
                    if (!url) return null;
                    let resp = await fetch(url, signal ? { signal } : undefined);
                    if (!resp.ok && kind === 'se' && resourceBase && !/^https?:\/\/raw\.githubusercontent\.com\/igi712\/ma-re-data\//i.test(resourceBase)) {
                        const cleanBase = String(resourceBase).replace(/\/+$/, '');
                        const fallbackUrl = `${cleanBase}/sound_native/se/${cleanName}_hca.hca`;
                        if (fallbackUrl !== url) {
                            resp = await fetch(fallbackUrl, signal ? { signal } : undefined);
                        }
                    }
                    if (!resp.ok) {
                        console.warn(`[story-audio] Missing/failed audio ${cacheKey}: HTTP ${resp.status}`);
                        return null;
                    }
                    rawBytes = new Uint8Array(await resp.arrayBuffer());
                }

                if (disposed) return null;
                const { worker, hcaModule } = await getHcaRuntime();
                const info = new hcaModule.HCAInfo(rawBytes.slice(0));
                if (info.cipher === 0) return rawBytes;
                return await worker.decrypt(rawBytes, KEY1, KEY2);
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn(`[story-audio] Failed loading/decrypting ${cacheKey}:`, err?.message || err);
                }
                return null;
            }
        })();

        decryptedCache.set(cacheKey, p);
        return p;
    }

    async function decodeAudioBuffer(kind, name, ctx, cacheMap, signal) {
        const cleanName = normalizeAudioKey(name);
        if (!cleanName || !ctx || ctx.state === 'closed' || disposed) return null;
        const cacheKey = `${kind}:${cleanName}`;
        if (cacheMap.has(cacheKey)) {
            return cacheMap.get(cacheKey);
        }

        const p = (async () => {
            try {
                const decrypted = await getDecryptedBytes(kind, cleanName, signal);
                if (!decrypted || disposed || ctx.state === 'closed') return null;
                const { worker } = await getHcaRuntime();
                // Copy decrypted Uint8Array before transferring to worker so cached bytes are not detached
                const wav = await worker.decode(decrypted.slice(), 16);
                if (disposed || ctx.state === 'closed') return null;
                const wavBuffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
                return await ctx.decodeAudioData(wavBuffer);
            } catch (err) {
                if (err?.name !== 'AbortError') {
                    console.warn(`[story-audio] Failed decoding ${cacheKey}:`, err?.message || err);
                }
                return null;
            }
        })();

        cacheMap.set(cacheKey, p);
        return p;
    }

    function cancelBgmFadeTimer() {
        if (bgmFadeTimer) {
            clearTimeout(bgmFadeTimer);
            bgmFadeTimer = null;
        }
    }

    // Native StorySoundUnit::onBgm uses SoundManager::bgmPlayFade (1500ms fade-in/out)
    // and SoundManager::bgmStop (500ms fade-out).
    const BGM_STOP_FADE_MS = 500;
    const BGM_PLAY_FADE_MS = 1500;

    async function stopBgm({ fadeMs = BGM_STOP_FADE_MS } = {}) {
        cancelBgmFadeTimer();
        bgmToken++;
        currentBgmName = null;
        pendingBgmName = null;
        pendingBgmPromise = null;
        stopFadingOutBgmPlayers(Math.min(fadeMs, 30));
        if (bgmPlayer) {
            const oldPlayer = bgmPlayer;
            bgmPlayer = null;
            await safeStopHcaPlayer(oldPlayer, { fadeMs });
        }
    }

    async function playBgm(rawName) {
        const name = normalizeAudioKey(rawName);
        // Native StorySoundUnit::onBgm only calls SoundManager::bgmStop() on "stop";
        // empty strings fail FileUtils::isFileExist and leave the current BGM playing.
        if (!name) return;
        if (name.toLowerCase() === 'stop') {
            await stopBgm({ fadeMs: BGM_STOP_FADE_MS });
            return;
        }
        if (disposed) return;

        if (name === currentBgmName && bgmPlayer && !bgmPlayer.closed && !bgmFadeTimer) {
            try {
                if (needsAudioResume(bgmPlayer.audioCtx)) {
                    await bgmPlayer.audioCtx.resume().catch(() => {});
                }
                bgmPlayer.play();
            } catch {}
            return;
        }
        if (name === pendingBgmName && pendingBgmPromise) {
            await pendingBgmPromise;
            return;
        }

        cancelBgmFadeTimer();
        const token = ++bgmToken;
        pendingBgmName = name;

        const loadPromise = (async () => {
            const decrypted = await getDecryptedBytes('bgm', name);
            if (!decrypted || token !== bgmToken || disposed) return;

            let newPlayer = null;
            try {
                const { worker, hcaModule } = await getHcaRuntime();
                newPlayer = await hcaModule.HCAWebAudioLoopPlayer.create(decrypted.slice(), worker, getBgmVolume());
            } catch (err) {
                console.warn(`[story-audio] Failed to create BGM player for ${name}:`, err?.message || err);
                return;
            }

            if (token !== bgmToken || disposed) {
                await safeStopHcaPlayer(newPlayer, { fadeMs: 0 });
                return;
            }

            stopFadingOutBgmPlayers(30);

            if (bgmPlayer) {
                const oldPlayer = bgmPlayer;
                bgmPlayer = null;
                // Crossfade out the previous BGM concurrently with the new BGM's 1500ms fade-in
                fadingOutBgmPlayers.add(oldPlayer);
                safeStopHcaPlayer(oldPlayer, { fadeMs: BGM_PLAY_FADE_MS })
                    .catch(() => {})
                    .finally(() => fadingOutBgmPlayers.delete(oldPlayer));
            }

            if (token !== bgmToken || disposed) {
                await safeStopHcaPlayer(newPlayer, { fadeMs: 0 });
                return;
            }

            bgmPlayer = newPlayer;
            currentBgmName = name;
            pendingBgmName = null;
            pendingBgmPromise = null;
            bgmPlayer.playInBackground = true;
            const targetVol = getBgmVolume();
            if (bgmPlayer.gainNode && bgmPlayer.audioCtx) {
                const now = bgmPlayer.audioCtx.currentTime;
                bgmPlayer.gainNode.gain.setValueAtTime(0, now);
                if (targetVol > 0) {
                    bgmPlayer.gainNode.gain.linearRampToValueAtTime(targetVol, now + BGM_PLAY_FADE_MS / 1000);
                }
            }
            bgmPlayer.play();
        })();

        pendingBgmPromise = loadPromise;
        try {
            await loadPromise;
        } finally {
            if (token === bgmToken && pendingBgmPromise === loadPromise) {
                pendingBgmName = null;
                pendingBgmPromise = null;
            }
        }
    }

    function fadeOutBgm(durationMs = 1500) {
        cancelBgmFadeTimer();
        // Native SoundManager::bgmFadeOut clears lastPlayBgmName synchronously and cancels any earlier intent.
        bgmToken++;
        currentBgmName = null;
        pendingBgmName = null;
        pendingBgmPromise = null;
        if (!bgmPlayer || bgmPlayer.closed) {
            return;
        }
        const ms = Math.max(50, Number(durationMs) || 1500);
        const targetPlayer = bgmPlayer;
        const myToken = bgmToken;

        try {
            if (targetPlayer.gainNode && targetPlayer.audioCtx && targetPlayer.audioCtx.state !== 'closed') {
                const now = targetPlayer.audioCtx.currentTime;
                const g = targetPlayer.gainNode.gain;
                const startGain = g.value;
                g.cancelScheduledValues(now);
                g.setValueAtTime(startGain, now);
                g.linearRampToValueAtTime(0, now + ms / 1000);
            }
        } catch {}

        bgmFadeTimer = setTimeout(() => {
            bgmFadeTimer = null;
            if (bgmPlayer === targetPlayer && bgmToken === myToken) {
                bgmPlayer = null;
                safeStopHcaPlayer(targetPlayer, { fadeMs: 0 });
            }
        }, ms + 30);
    }

    function playOneShotOnSeContext(buffer, activeSet) {
        if (!buffer || disposed) return;
        const ctx = getSeContext();
        const gain = getSeGain();
        if (!ctx || !gain || ctx.state === 'closed') return;
        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(gain);
        activeSet.add(src);
        src.onended = () => {
            activeSet.delete(src);
            disconnectSafely(src);
        };
        try {
            src.start(0);
        } catch {
            activeSet.delete(src);
            disconnectSafely(src);
        }
    }

    async function stopSurround({ fadeMs = 30 } = {}) {
        surroundStopGen++;
        for (const src of activeSurroundOneShots) {
            stopBufferSourceSafely(src);
        }
        activeSurroundOneShots.clear();
        if (surroundPlayers.size > 0) {
            const oldPlayers = [...surroundPlayers.values()];
            surroundPlayers.clear();
            await Promise.allSettled(oldPlayers.map((p) => safeStopHcaPlayer(p, { fadeMs })));
        }
    }

    async function playSurround(rawName) {
        const name = normalizeAudioKey(rawName);
        if (!name || name.toLowerCase() === 'stop') {
            await stopSurround({ fadeMs: 30 });
            return;
        }
        if (disposed) return;

        // Native StorySoundUnit::onSurround allows concurrent surrounds with 0ms fade (we use 15ms/30ms WebAudio anti-pop ramps).
        const stopGen = surroundStopGen;
        const decrypted = await getDecryptedBytes('surround', name);
        if (!decrypted || stopGen !== surroundStopGen || disposed) return;

        let isLooping = false;
        let hcaModule = null;
        let worker = null;
        try {
            const runtime = await getHcaRuntime();
            worker = runtime.worker;
            hcaModule = runtime.hcaModule;
            const info = new hcaModule.HCAInfo(decrypted.slice(0));
            isLooping = Boolean(info.hasHeader?.['loop'] || (info.loop && info.loop.end > info.loop.start));
        } catch (err) {
            console.warn(`[story-audio] Failed inspecting surround HCA ${name}:`, err?.message || err);
            return;
        }

        if (stopGen !== surroundStopGen || disposed) return;

        if (isLooping) {
            const existing = surroundPlayers.get(name);
            if (existing && !existing.closed) {
                try {
                    if (needsAudioResume(existing.audioCtx)) {
                        await existing.audioCtx.resume().catch(() => {});
                    }
                    existing.play();
                } catch {}
                return;
            }

            let newPlayer = null;
            try {
                newPlayer = await hcaModule.HCAWebAudioLoopPlayer.create(decrypted.slice(), worker, getSeVolume());
            } catch (err) {
                console.warn(`[story-audio] Failed to create surround loop player for ${name}:`, err?.message || err);
                return;
            }

            if (stopGen !== surroundStopGen || disposed) {
                await safeStopHcaPlayer(newPlayer, { fadeMs: 0 });
                return;
            }

            const prevSame = surroundPlayers.get(name);
            if (prevSame && !prevSame.closed) {
                safeStopHcaPlayer(prevSame, { fadeMs: 30 }).catch(() => {});
            }

            surroundPlayers.set(name, newPlayer);
            newPlayer.playInBackground = true;
            const targetVol = getSeVolume();
            if (newPlayer.gainNode && newPlayer.audioCtx) {
                const now = newPlayer.audioCtx.currentTime;
                newPlayer.gainNode.gain.setValueAtTime(0, now);
                if (targetVol > 0) {
                    newPlayer.gainNode.gain.linearRampToValueAtTime(targetVol, now + 0.015);
                }
            }
            newPlayer.play();
        } else {
            const ctx = getSeContext();
            if (!ctx || stopGen !== surroundStopGen || disposed) return;
            const buffer = await decodeAudioBuffer('surround', name, ctx, seDecodedCache);
            if (!buffer || stopGen !== surroundStopGen || disposed) return;
            playOneShotOnSeContext(buffer, activeSurroundOneShots);
        }
    }

    function stopSe() {
        for (const src of activeSeSources) {
            stopBufferSourceSafely(src);
        }
        activeSeSources.clear();
    }

    async function playSe(rawName) {
        const name = normalizeAudioKey(rawName);
        if (!name || disposed) return;
        if (name.toLowerCase() === 'stop') {
            stopSe();
            return;
        }
        const ctx = getSeContext();
        if (!ctx) return;
        const buffer = await decodeAudioBuffer('se', name, ctx, seDecodedCache);
        if (!buffer || disposed) return;
        playOneShotOnSeContext(buffer, activeSeSources);
    }

    function stopJingle() {
        for (const src of activeJingleSources) {
            stopBufferSourceSafely(src);
        }
        activeJingleSources.clear();
    }

    async function playJingle(rawName) {
        const name = normalizeAudioKey(rawName);
        if (!name || disposed) return;
        if (name.toLowerCase() === 'stop') {
            stopJingle();
            return;
        }
        const ctx = getSeContext();
        if (!ctx) return;
        const buffer = await decodeAudioBuffer('jingle', name, ctx, seDecodedCache);
        if (!buffer || disposed) return;
        playOneShotOnSeContext(buffer, activeJingleSources);
    }

    function stopVoiceByKey(rawKey, { fadeMs = 20 } = {}) {
        const key = normalizeAudioKey(rawKey);
        if (!key) return;
        stoppedVoiceKeys.add(key);
        voiceKeyToken.set(key, (voiceKeyToken.get(key) || 0) + 1);
        for (const entry of [...activeVoices]) {
            if (entry.key === key) {
                entry.stop(fadeMs);
            }
        }
    }

    function stopVoicesForActor(actorKey, { fadeMs = 20 } = {}) {
        if (!actorKey) return;
        for (const entry of [...activeVoices]) {
            if (entry.actorKey === actorKey) {
                entry.stop(fadeMs);
            }
        }
    }

    function stopAutoVoices({ fadeMs = 20 } = {}) {
        voiceAutoEpoch++;
        for (const entry of [...activeVoices]) {
            if (entry.isAutoStop) {
                entry.stop(fadeMs);
            }
        }
    }

    function stopAllVoices({ fadeMs = 20 } = {}) {
        voiceStopAllEpoch++;
        voiceAutoEpoch++;
        stoppedVoiceKeys.clear();
        actorVoiceToken.clear();
        for (const entry of [...activeVoices]) {
            entry.stop(fadeMs);
        }
    }

    /**
     * Play a story voice clip (`voice` or `voiceFull`) and wire an upstream AnalyserNode
     * for live Live2D lip-sync. Resolves `true` if playback started or was superseded by
     * another turn/stop action, or `false` if the audio file was missing / failed to decode.
     */
    async function playVoice({
        kind = 'voiceFull',
        name,
        isAutoStop = false,
        actorKey = null,
        onAnalyserReady = null,
        onEnded = null
    } = {}) {
        const normKey = normalizeAudioKey(name);
        if (!normKey || normKey.toLowerCase() === 'stop' || disposed) return false;

        stoppedVoiceKeys.delete(normKey);
        const myStopAllEpoch = voiceStopAllEpoch;
        const myAutoEpoch = voiceAutoEpoch;
        const myKeyToken = voiceKeyToken.get(normKey) || 0;
        let myActorToken = 0;
        if (actorKey) {
            myActorToken = (actorVoiceToken.get(actorKey) || 0) + 1;
            actorVoiceToken.set(actorKey, myActorToken);
        }

        const ctx = getVoiceContext();
        if (!ctx) return false;

        const buffer = await decodeAudioBuffer(kind, normKey, ctx, voiceDecodedCache);
        if (!buffer) return false;

        const superseded =
            disposed ||
            ctx.state === 'closed' ||
            myStopAllEpoch !== voiceStopAllEpoch ||
            (isAutoStop && myAutoEpoch !== voiceAutoEpoch) ||
            myKeyToken !== (voiceKeyToken.get(normKey) || 0) ||
            stoppedVoiceKeys.has(normKey) ||
            (actorKey && actorVoiceToken.get(actorKey) !== myActorToken);

        if (superseded) {
            return true;
        }

        if (actorKey) {
            stopVoicesForActor(actorKey, { fadeMs: 15 });
        }

        if (ctx.state === 'suspended') {
            ctx.resume().catch(() => {});
        }

        const bufSrc = ctx.createBufferSource();
        bufSrc.buffer = buffer;

        // Keep AnalyserNode upstream of GainNode so lip-sync still works when voice volume is 0
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.65;

        const gainNode = ctx.createGain();
        gainNode.gain.value = getVoiceVolume();

        bufSrc.connect(analyser);
        analyser.connect(gainNode);
        gainNode.connect(ctx.destination);

        const freqBuf = new Uint8Array(analyser.frequencyBinCount);
        const entry = {
            key: normKey,
            actorKey,
            isAutoStop: Boolean(isAutoStop),
            src: bufSrc,
            analyser,
            gainNode,
            stopped: false,
            stop(fadeMs = 20) {
                if (entry.stopped) return;
                entry.stopped = true;
                activeVoices.delete(entry);
                try { bufSrc.onended = null; } catch {}
                try { onEnded?.(); } catch {}

                if (ctx.state === 'running' && fadeMs > 0) {
                    try {
                        const now = ctx.currentTime;
                        const g = gainNode.gain;
                        g.cancelScheduledValues(now);
                        g.setValueAtTime(g.value, now);
                        g.linearRampToValueAtTime(0, now + fadeMs / 1000);
                        setTimeout(() => {
                            stopBufferSourceSafely(bufSrc);
                            disconnectSafely(analyser);
                            disconnectSafely(gainNode);
                        }, fadeMs + 6);
                        return;
                    } catch {}
                }
                stopBufferSourceSafely(bufSrc);
                disconnectSafely(analyser);
                disconnectSafely(gainNode);
            }
        };

        activeVoices.add(entry);
        bufSrc.onended = () => {
            if (entry.stopped) return;
            entry.stopped = true;
            activeVoices.delete(entry);
            disconnectSafely(bufSrc);
            disconnectSafely(analyser);
            disconnectSafely(gainNode);
            try { onEnded?.(); } catch {}
        };

        try {
            onAnalyserReady?.(analyser, freqBuf);
        } catch {}

        try {
            bufSrc.start(0);
        } catch {
            entry.stop(0);
            return false;
        }
        return true;
    }

    function needsAudioResume(ctx) {
        return Boolean(ctx && ctx.state !== 'running' && ctx.state !== 'closed');
    }

    function resume() {
        if (disposed) return;
        try {
            if (needsAudioResume(voiceCtx)) voiceCtx.resume().catch(() => {});
        } catch {}
        try {
            if (needsAudioResume(seCtx)) seCtx.resume().catch(() => {});
        } catch {}
        try {
            if (needsAudioResume(bgmPlayer?.audioCtx)) bgmPlayer.audioCtx.resume().catch(() => {});
        } catch {}
        for (const player of surroundPlayers.values()) {
            try {
                if (needsAudioResume(player?.audioCtx)) player.audioCtx.resume().catch(() => {});
            } catch {}
        }
    }

    async function stopAll({ fadeMs = 120 } = {}) {
        stopAllVoices({ fadeMs: Math.min(25, fadeMs) });
        stopSe();
        stopJingle();
        await Promise.allSettled([
            stopBgm({ fadeMs }),
            stopSurround({ fadeMs })
        ]);
    }

    async function dispose() {
        if (disposed) return;
        disposed = true;
        unsubBgmVol();
        unsubSeVol();
        unsubVoiceVol();
        await stopAll({ fadeMs: 60 });
        try {
            if (voiceCtx && voiceCtx.state !== 'closed') await voiceCtx.close();
        } catch {}
        try {
            if (seCtx && seCtx.state !== 'closed') await seCtx.close();
        } catch {}
        voiceCtx = null;
        seCtx = null;
        seGainNode = null;
        partAssets = null;
        decryptedCache.clear();
        seDecodedCache.clear();
        voiceDecodedCache.clear();
    }

    return {
        setPartAssets,
        playBgm,
        stopBgm,
        fadeOutBgm,
        playSurround,
        stopSurround,
        playSe,
        stopSe,
        playJingle,
        stopJingle,
        playVoice,
        stopVoiceByKey,
        stopAutoVoices,
        stopVoicesForActor,
        stopAllVoices,
        resume,
        stopAll,
        dispose
    };
}
