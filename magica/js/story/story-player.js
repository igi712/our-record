// magica/js/story/story-player.js — Magia Record ADV Story Stage & Turn Sequencer (Step 6).
//
// Manages the viewport-clipped 1024 x viewH Story Stage, PIXI Story BG, Live2D/sprite
// characters, `item` overlays, Cocos armatures/effects, chapter cards, `.usm` movies,
// curtain transitions, dialogue/narration/AV rendering, audio/lip-sync,
// HUD (`LOG`, `AUTO`, `PAUSE`, `SKIP`), Backlog modal, and branching (`select`/`changeGroup`).

import { getPlayerName, setPlayerName, copyTextToClipboard } from '../popups.js';
import { stopBgm } from '../engine/audio.js';
import { setBgVisible } from '../engine/bg.js';
import { setTapEffectSuppressed } from '../engine/common-events.js';
import { playUsmMovie, stopUsmMovie, playWebmMovie, stopWebmMovie, isUsmMoviePlaying, resolveMovieBase } from '../engine/usm-player.js';
import { setBackgroundActivity } from '../engine/background-runtime.js';
import { cacheStoryAssets, preloadStory, resolveStoryResourceBase, resolveScene0ExedraResourceBase, buildStoryJsonUrl } from './story-loader.js';
import { ensureStoryCreditsLoaded, getStoryCredits } from './story-credits.js';
import { isJpStoryByNametags } from './story-overrides.js';
import {
    showStoryLoading,
    setStoryLoadingCredits,
    hideStoryLoading,
    showStoryExitCurtain,
    fadeOutStoryExitCurtain
} from './story-loading.js';
import {
    startTypewriter,
    startNarrationReveal,
    parseStoryTextWithDirectives,
    renderStoryTokens,
    STORY_LOG_ALLOWED_COLORS
} from './story-text.js';
import { createStoryCharaManager } from './story-chara.js';
import { createStoryAudioManager } from './story-audio.js';
import { createStoryItemManager } from './story-items.js';
import { createStoryEffectsManager } from './story-effects.js';
import { waitMs } from './story-utils.js';
import { clearPixiBg, syncPixiBgLayout, resolveBgSpec, applyPixiBackground } from './story-bg.js';
import { DEFAULT_FADE_MS, clearCurtainLogos, runCurtainTransition } from './story-curtain.js';
import {
    NARRATION_FADE_MS,
    DEFAULT_NARRATION_COVER_OPACITY,
    createDefaultFnarrationState,
    hideDialogue,
    hideAvDialogue,
    prepareAvBox,
    setNarrationBg,
    setNarrationCover,
    showNarrationLayer,
    syncNarrationBottomCover,
    hideNarrationLayer,
    applyFnarrationCover,
    showFnarrationLayer,
    hideFnarrationLayer,
    prepareDialogueBox
} from './story-dialogue-ui.js';
import { createStageDom, syncStageBounds, spawnNativeTapEffect } from './story-stage-dom.js';

const CHARA_POST_BG_CROSSFADE_DELAY_MS = 200;
const CHARA_POST_FADEOUT_DELAY_MS = 100;
const CHARA_PRE_DIALOGUE_LEAD_MS = 150;
const NARRATION_POST_FADEOUT_DELAY_MS = 250;
const NARRATION_TEXT_FADEOUT_MS = 80;
const DIALOGUE_PRE_TYPE_DELAY_MS = 100;
const DIALOGUE_ARROW_DELAY_MS = 133;
const STORY_CHOICES_STORAGE_KEY = 'mrStorySelectedChoices';
const STORY_AUTO_MODE_STORAGE_KEY = 'mrStoryAutoMode';
const STORY_BOOKMARK_STORAGE_KEY = 'mrStoryBookmark';
const STORY_SETTINGS_STORAGE_KEY = 'mrStorySettings';

export const STORY_AUTO_SPEED_OPTIONS = Object.freeze([
    { id: 'normal', label: 'Normal', factor: 1.0 },
    { id: 'fast', label: 'Fast', factor: 0.5 },
    { id: 'slow', label: 'Slow', factor: 1.75 }
]);

const VALID_AUTO_SPEED_IDS = new Set(STORY_AUTO_SPEED_OPTIONS.map((o) => o.id));

export function getStorySettings() {
    let autoSpeed = 'normal';
    let instantText = false;
    let scene0ExedraMedia = true;
    try {
        const raw = localStorage.getItem(STORY_SETTINGS_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && VALID_AUTO_SPEED_IDS.has(parsed.autoSpeed)) {
                autoSpeed = parsed.autoSpeed;
            }
            if (parsed && typeof parsed.instantText === 'boolean') {
                instantText = parsed.instantText;
            }
            if (parsed && typeof parsed.scene0ExedraMedia === 'boolean') {
                scene0ExedraMedia = parsed.scene0ExedraMedia;
            }
        }
    } catch {}
    return { autoSpeed, instantText, scene0ExedraMedia };
}

export function setStorySettings(patch) {
    const current = getStorySettings();
    const next = {
        autoSpeed: (patch && VALID_AUTO_SPEED_IDS.has(patch.autoSpeed)) ? patch.autoSpeed : current.autoSpeed,
        instantText: (patch && typeof patch.instantText === 'boolean') ? patch.instantText : current.instantText,
        scene0ExedraMedia: (patch && typeof patch.scene0ExedraMedia === 'boolean') ? patch.scene0ExedraMedia : current.scene0ExedraMedia
    };
    try {
        localStorage.setItem(STORY_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
    return next;
}

export function getStoryAutoSpeedLabel(id = getStorySettings().autoSpeed) {
    const opt = STORY_AUTO_SPEED_OPTIONS.find((o) => o.id === id) || STORY_AUTO_SPEED_OPTIONS[0];
    return opt.label;
}

function getStoryAutoSpeedFactor() {
    const { autoSpeed } = getStorySettings();
    const opt = STORY_AUTO_SPEED_OPTIONS.find((o) => o.id === autoSpeed);
    return opt ? opt.factor : 1.0;
}

export function getStoryBookmark() {
    try {
        const raw = localStorage.getItem(STORY_BOOKMARK_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.storyIds) || parsed.storyIds.length === 0) return null;
        return {
            storyIds: parsed.storyIds.map(String).filter(Boolean),
            partIndex: Math.max(0, Math.floor(Number(parsed.partIndex) || 0)),
            turnIndex: Math.max(0, Math.floor(Number(parsed.turnIndex) || 0)),
            groupKey: typeof parsed.groupKey === 'string' && parsed.groupKey ? parsed.groupKey : 'group_1'
        };
    } catch {
        return null;
    }
}

export function saveStoryBookmark(bookmark) {
    if (!bookmark || !Array.isArray(bookmark.storyIds) || bookmark.storyIds.length === 0) return;
    try {
        localStorage.setItem(STORY_BOOKMARK_STORAGE_KEY, JSON.stringify({
            storyIds: bookmark.storyIds.map(String).filter(Boolean),
            partIndex: Math.max(0, Math.floor(Number(bookmark.partIndex) || 0)),
            turnIndex: Math.max(0, Math.floor(Number(bookmark.turnIndex) || 0)),
            groupKey: typeof bookmark.groupKey === 'string' && bookmark.groupKey ? bookmark.groupKey : 'group_1'
        }));
    } catch {}
}

export function clearStoryBookmark() {
    try {
        localStorage.removeItem(STORY_BOOKMARK_STORAGE_KEY);
    } catch {}
}

let persistedAutoMode = false;

function loadAutoMode() {
    try {
        let raw = localStorage.getItem(STORY_AUTO_MODE_STORAGE_KEY);
        if (raw === null) {
            // Carry forward the previous session-only preference once.
            raw = sessionStorage.getItem(STORY_AUTO_MODE_STORAGE_KEY);
            if (raw !== null) {
                localStorage.setItem(STORY_AUTO_MODE_STORAGE_KEY, raw);
            }
        }
        if (raw !== null) {
            persistedAutoMode = raw === '1';
        }
    } catch {}
    return persistedAutoMode;
}

function saveAutoMode(enabled) {
    persistedAutoMode = !!enabled;
    try {
        localStorage.setItem(STORY_AUTO_MODE_STORAGE_KEY, persistedAutoMode ? '1' : '0');
    } catch {}
}

function loadSelectedChoiceIds() {
    try {
        const raw = localStorage.getItem(STORY_CHOICES_STORAGE_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return new Set(Array.isArray(arr) ? arr.map(Number).filter(Number.isFinite) : []);
    } catch {
        return new Set();
    }
}

function saveSelectedChoiceId(altId) {
    const id = Number(altId);
    if (!Number.isFinite(id)) return;
    try {
        const set = loadSelectedChoiceIds();
        set.add(id);
        localStorage.setItem(STORY_CHOICES_STORAGE_KEY, JSON.stringify([...set]));
    } catch {}
}

let activeSession = null;

async function preloadJpStoryFonts(bundle) {
    if (!document.fonts?.load || !bundle?.json?.story) return;
    // Pre-fetch all Google Fonts unicode-range subsets for kanji/kana in this part
    // while the Loading screen is up so glyphs never flash in a fallback font mid-typewriter.
    const chars = new Set();
    const addStr = (s) => {
        if (typeof s !== 'string') return;
        for (const ch of s) {
            if (ch.charCodeAt(0) > 0x7f) chars.add(ch);
        }
    };
    for (const group of Object.values(bundle.json.story)) {
        if (!Array.isArray(group)) continue;
        for (const t of group) {
            if (!t || typeof t !== 'object') continue;
            addStr(t.textLeft); addStr(t.textRight); addStr(t.textCenter);
            addStr(t.nameLeft); addStr(t.nameRight); addStr(t.nameCenter);
            addStr(t.narration); addStr(t.nameNarration); addStr(t.Fnarration);
            addStr(t.textAvLeft); addStr(t.textAvRight); addStr(t.textAvCenter);
            if (Array.isArray(t.select)) {
                for (const opt of t.select) addStr(opt?.textSelect);
            }
        }
    }
    if (chars.size > 0) {
        const sample = [...chars].join('');
        await Promise.race([
            document.fonts.load('500 27px "Noto Sans JP"', sample).catch(() => {}),
            new Promise((r) => setTimeout(r, 2000))
        ]);
    }
}

const REMOTE_MA_RE_RESOURCE_BASE = 'https://raw.githubusercontent.com/igi712/ma-re-data/main/resource';
const STORY_KANA_RE = /[\u3040-\u309F\u30A0-\u30FF]/;

async function fetchJpStoryJson(resourceBase, storyId, signal) {
    const candidates = [];
    if (resourceBase) candidates.push(String(resourceBase).replace(/\/+$/, ''));
    if (!candidates.some((b) => /^https?:\/\/raw\.githubusercontent\.com\/igi712\/ma-re-data\//i.test(b))) {
        candidates.push(REMOTE_MA_RE_RESOURCE_BASE);
    }
    for (const base of candidates) {
        try {
            const resp = await fetch(buildStoryJsonUrl(base, storyId), { signal });
            if (!resp || !resp.ok) continue;
            const json = await resp.json();
            if (storyJsonHasJapaneseText(json)) return json;
        } catch (err) {
            if (err?.name === 'AbortError' || signal?.aborted) throw err;
        }
    }
    return null;
}

function storyJsonHasJapaneseText(storyJson) {
    if (isJpStoryByNametags(storyJson)) return true;
    const rawStory = storyJson?.story;
    const groups = Array.isArray(rawStory)
        ? [rawStory]
        : (rawStory && typeof rawStory === 'object' ? Object.values(rawStory) : []);
    for (const turns of groups) {
        if (!Array.isArray(turns)) continue;
        for (const t of turns) {
            if (!t || typeof t !== 'object') continue;
            const fields = [t.textLeft, t.textRight, t.textCenter, t.text, t.textAvLeft, t.textAvRight, t.textAvCenter, t.narration, t.Fnarration, t.progressNarration, t.progressFnarration];
            for (const f of fields) {
                if (typeof f === 'string' && STORY_KANA_RE.test(f)) return true;
            }
        }
    }
    return false;
}

function collectTurnVoiceSpecs(turn) {
    const specs = [];
    if (!turn || typeof turn !== 'object') return specs;
    if (turn.voice) specs.push({ kind: 'voice', name: turn.voice });
    if (turn.voiceFull) specs.push({ kind: 'voiceFull', name: turn.voiceFull });
    if (turn.voiceFullAuto) specs.push({ kind: 'voiceFull', name: turn.voiceFullAuto });
    if (Array.isArray(turn.chara)) {
        for (const ch of turn.chara) {
            if (!ch || typeof ch !== 'object') continue;
            if (ch.voice) specs.push({ kind: 'voice', name: ch.voice });
            else if (ch.voiceFull) specs.push({ kind: 'voiceFull', name: ch.voiceFull });
            else if (ch.voiceFullAuto) specs.push({ kind: 'voiceFull', name: ch.voiceFullAuto });
        }
    }
    return specs;
}

function getJpGroupNameTable(jpJson, groupKey) {
    if (!jpJson || typeof jpJson !== 'object') return null;
    if (!jpJson._jpNameCache) jpJson._jpNameCache = new Map();
    if (jpJson._jpNameCache.has(groupKey)) return jpJson._jpNameCache.get(groupKey);
    const turns = getStoryGroup(jpJson, groupKey);
    const table = new Array(turns.length);
    const names = { left: '', right: '', center: '' };
    const avNames = { left: '', right: '', center: '' };
    let narrationName = '';
    let fnarrationName = '';
    const resolveName = (raw) => {
        const s = String(raw || '');
        if (s === 'userName') return getPlayerName();
        return s.replace(/\[userName\]/gi, () => getPlayerName());
    };
    for (let idx = 0; idx < turns.length; idx++) {
        const t = turns[idx];
        if (t && typeof t === 'object') {
            if (t.nameLeft !== undefined) names.left = resolveName(t.nameLeft);
            if (t.nameRight !== undefined) names.right = resolveName(t.nameRight);
            if (t.nameCenter !== undefined) names.center = resolveName(t.nameCenter);
            if (t.nameAvLeft !== undefined) avNames.left = resolveName(t.nameAvLeft);
            if (t.nameAvRight !== undefined) avNames.right = resolveName(t.nameAvRight);
            if (t.nameAvCenter !== undefined) avNames.center = resolveName(t.nameAvCenter);
            if (t.nameNarration !== undefined) narrationName = resolveName(t.nameNarration);
            if (t.nameFnarration !== undefined) fnarrationName = resolveName(t.nameFnarration);
        }
        table[idx] = {
            left: names.left,
            right: names.right,
            center: names.center,
            avLeft: avNames.left,
            avRight: avNames.right,
            avCenter: avNames.center,
            narration: narrationName,
            fnarration: fnarrationName
        };
    }
    jpJson._jpNameCache.set(groupKey, table);
    return table;
}

function resolveJpTurnContent(jpJson, groupKey, turnIdx, { kind = 'dialogue', choiceIndex = -1 } = {}) {
    if (!jpJson || !groupKey || !Number.isInteger(turnIdx) || turnIdx < 0) return null;
    const jpTurns = getStoryGroup(jpJson, groupKey);
    const t = jpTurns[turnIdx];
    if (!t || typeof t !== 'object') return null;
    const table = getJpGroupNameTable(jpJson, groupKey);
    const n = table?.[turnIdx] || {};

    if (kind === 'choice') {
        if (Array.isArray(t.select) && choiceIndex >= 0 && t.select[choiceIndex]) {
            return { speaker: '', text: String(t.select[choiceIndex].textSelect || '') };
        }
        return null;
    }
    if (kind === 'narration') {
        if (t.narration !== undefined) {
            return { speaker: n.narration || '', text: String(t.narration) };
        }
        if (t.Fnarration !== undefined) {
            return { speaker: n.fnarration || '', text: String(t.Fnarration) };
        }
        return null;
    }
    if (kind === 'fnarration') {
        if (t.Fnarration !== undefined) {
            return { speaker: n.fnarration || '', text: String(t.Fnarration) };
        }
        return null;
    }
    if (kind === 'av') {
        if (t.textAvLeft !== undefined) return { speaker: n.avLeft || '', text: String(t.textAvLeft) };
        if (t.textAvRight !== undefined) return { speaker: n.avRight || '', text: String(t.textAvRight) };
        if (t.textAvCenter !== undefined) return { speaker: n.avCenter || '', text: String(t.textAvCenter) };
        return null;
    }
    if (t.textLeft !== undefined) return { speaker: n.left || '', text: String(t.textLeft) };
    if (t.textRight !== undefined) return { speaker: n.right || '', text: String(t.textRight) };
    if (t.textCenter !== undefined) return { speaker: n.center || '', text: String(t.textCenter) };
    if (t.text !== undefined) return { speaker: n.center || n.left || n.right || '', text: String(t.text) };
    if (t.textAvLeft !== undefined) return { speaker: n.avLeft || '', text: String(t.textAvLeft) };
    if (t.textAvRight !== undefined) return { speaker: n.avRight || '', text: String(t.textAvRight) };
    if (t.textAvCenter !== undefined) return { speaker: n.avCenter || '', text: String(t.textAvCenter) };
    return null;
}

function startTurnVoices(turn, charaManager, audioManager, partSignal) {
    // Turn-level voices are off-screen speakers/narration: actorKey null so they never
    // drive on-stage lip-sync. Only chara[] voices bind to an actor.
    const specs = [];
    if (turn.voice) {
        specs.push({ kind: 'voice', name: turn.voice, isAutoStop: false, actorKey: null });
    }
    if (turn.voiceFull) {
        specs.push({ kind: 'voiceFull', name: turn.voiceFull, isAutoStop: false, actorKey: null });
    }
    if (turn.voiceFullAuto) {
        specs.push({ kind: 'voiceFull', name: turn.voiceFullAuto, isAutoStop: true, actorKey: null });
    }
    if (Array.isArray(turn.chara)) {
        for (const ch of turn.chara) {
            if (!ch || typeof ch !== 'object') continue;
            let kind = null;
            let name = null;
            let isAutoStop = false;
            if (ch.voice) {
                kind = 'voice';
                name = ch.voice;
            } else if (ch.voiceFull) {
                kind = 'voiceFull';
                name = ch.voiceFull;
            } else if (ch.voiceFullAuto) {
                kind = 'voiceFull';
                name = ch.voiceFullAuto;
                isAutoStop = true;
            }
            if (!name) continue;
            const actorKey = charaManager.resolveActorKey(ch);
            const lipState = actorKey
                ? charaManager.getLipSynchState(actorKey)
                : { mainLipSynch: true, dollLipSynch: false };
            specs.push({
                kind,
                name,
                isAutoStop,
                actorKey,
                mainLipSynch: ch.lipSynch !== undefined ? Number(ch.lipSynch) !== 0 : lipState.mainLipSynch,
                dollLipSynch: ch.dollLipSynch !== undefined ? Number(ch.dollLipSynch) === 1 : lipState.dollLipSynch
            });
        }
    }

    if (specs.length === 0) {
        return {
            hasVoice: false,
            anyStartedPromise: Promise.resolve(false),
            allEndedPromise: Promise.resolve()
        };
    }

    const endedPromises = [];
    const promises = specs.map((spec) => {
        let lipHandle = null;
        let activeAnalyser = null;
        let resolveEnd = null;
        endedPromises.push(new Promise((res) => { resolveEnd = res; }));
        const onAbortVoice = () => resolveEnd?.();
        if (partSignal) partSignal.addEventListener('abort', onAbortVoice, { once: true });

        return audioManager.playVoice({
            kind: spec.kind,
            name: spec.name,
            isAutoStop: spec.isAutoStop,
            actorKey: spec.actorKey,
            onAnalyserReady: (analyser, freqBuf) => {
                const useDoll = spec.dollLipSynch && !spec.mainLipSynch;
                activeAnalyser = analyser;
                if (spec.actorKey && (spec.mainLipSynch || spec.dollLipSynch)) {
                    lipHandle = charaManager.startAudioLipSync(spec.actorKey, analyser, freqBuf, {
                        dollLipSynch: useDoll
                    });
                }
                if (spec.actorKey) {
                    // Lets a later lipSynch/dollLipSynch turn attach or detach lip-sync while this clip plays.
                    charaManager.setVoiceAnalyser(
                        spec.actorKey,
                        analyser,
                        freqBuf,
                        lipHandle,
                        null,
                        lipHandle ? (useDoll ? 'doll' : 'main') : null
                    );
                }
            },
            onEnded: () => {
                if (spec.actorKey) charaManager.setVoiceAnalyser(spec.actorKey, null, null, null, activeAnalyser);
                lipHandle?.stop();
                lipHandle = null;
                if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
                resolveEnd?.();
            }
        }).then((started) => {
            if (!started) {
                if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
                resolveEnd?.();
            }
            return started;
        }).catch(() => {
            if (partSignal) partSignal.removeEventListener('abort', onAbortVoice);
            resolveEnd?.();
            return false;
        });
    });

    return {
        hasVoice: true,
        anyStartedPromise: Promise.all(promises).then((results) => results.some(Boolean)),
        allEndedPromise: Promise.all(endedPromises).then(() => {})
    };
}

function getStoryGroup(storyJson, groupKey = 'group_1') {
    const raw = storyJson?.story;
    if (Array.isArray(raw)) return raw;
    if (raw && typeof raw === 'object') {
        return Array.isArray(raw[groupKey]) ? raw[groupKey] : [];
    }
    return [];
}

export function isStoryPlaying() {
    return Boolean(activeSession);
}

export function stopStoryPlayer() {
    if (!activeSession) return;
    activeSession.stop({ immediate: true });
}

/**
 * Play one or more story part IDs sequentially using the Magia Record Loading Screen
 * and Turn Sequencer.
 */
export async function playStory(storyIds, meta = {}) {
    if (activeSession) return;
    const ids = Array.isArray(storyIds) ? storyIds.filter(Boolean) : [storyIds].filter(Boolean);
    if (ids.length === 0) return;

    const controller = new AbortController();
    const { signal } = controller;

    let tapResolver = null;
    let activeTypewriter = null;
    let activeLipSync = null;
    let audioManager = null;
    let stopped = false;
    let externalStop = false;
    let partController = null;
    let dom = null;

    const storyLog = [];
    let autoMode = loadAutoMode();
    let autoAdvanceTimer = 0;
    let autoWaitToken = 0;
    let logOpen = false;
    let pauseOpen = false;
    let selectOpen = false;
    let inputOpen = false;
    let uiHidden = false;
    let fastForwarding = false;
    let fastForwardInterval = 0;
    let activeLogVoiceToken = 0;
    let activeLogVoiceEl = null;
    let currentTurnVoices = [];
    let currentPartStoryId = '';
    let currentPartIsJpNative = false;
    let useJpText = false;
    const jpJsonCache = new Map();
    let currentJpJson = null;
    let currentLiveTextContext = null;
    let currentSelectContext = null;
    let jumpToTurnFn = null;
    let resourceBaseRef = '';
    let waitingTapMediaDone = true;
    let tapMediaToken = 0;
    let activeTurnAutoContext = null;
    let autoTurnSkipResolver = null;
    let skipHandlerFn = () => {
        if (partController) partController.abort();
    };

    const syncStoryBackgroundActivity = () => {
        if (stopped || logOpen || pauseOpen || selectOpen || inputOpen) {
            setBackgroundActivity('story-playback', false);
            return;
        }
        if (tapResolver && waitingTapMediaDone && !autoMode) {
            setBackgroundActivity('story-playback', false);
            return;
        }
        setBackgroundActivity('story-playback', true);
    };

    setBackgroundActivity('story-playback', true);

    const clearAutoTimer = () => {
        autoWaitToken++;
        if (autoAdvanceTimer) {
            clearTimeout(autoAdvanceTimer);
            autoAdvanceTimer = 0;
        }
    };

    const pushLogEntry = ({
        kind,
        pos = 'left',
        speaker = '',
        text = '',
        voices = null,
        partIdx = -1,
        groupKey = '',
        turnIdx = -1,
        choiceIndex = -1
    }) => {
        const { tokens } = parseStoryTextWithDirectives(String(text || ''));
        if (tokens.length === 0) return;
        const hasVisibleChar = tokens.some((t) => t.type === 'char' && t.text.trim().length > 0);
        if (!hasVisibleChar && !speaker) return;
        storyLog.push({
            kind,
            pos,
            speaker: String(speaker || '').trim(),
            tokens,
            voices: Array.isArray(voices) && voices.length > 0 ? voices : null,
            partIdx,
            groupKey,
            turnIdx,
            choiceIndex
        });
        if (storyLog.length > 400) storyLog.shift();
    };

    const stopReplayVoices = () => {
        activeLogVoiceToken++;
        if (activeLogVoiceEl) {
            activeLogVoiceEl.classList.remove('playing-voice');
            activeLogVoiceEl = null;
        }
        audioManager?.stopVoicesForActor('__story_replay__', { fadeMs: 25 });
    };

    const playReplayVoices = async (voices, itemEl = null) => {
        if (!audioManager || !Array.isArray(voices) || voices.length === 0 || stopped) return;
        stopReplayVoices();
        // Cancel any matching voice still playing (or decoding) from the active turn so
        // pressing R/V or clicking the current LOG line never overlaps two copies.
        for (const spec of voices) {
            if (spec?.name) audioManager.stopVoiceByKey(spec.name, { fadeMs: 20 });
        }
        const myToken = activeLogVoiceToken;
        if (itemEl) {
            activeLogVoiceEl = itemEl;
            itemEl.classList.add('playing-voice');
        }
        try {
            for (const spec of voices) {
                if (myToken !== activeLogVoiceToken || stopped) break;
                await new Promise((resolve) => {
                    audioManager.playVoice({
                        kind: spec.kind,
                        name: spec.name,
                        isAutoStop: false,
                        actorKey: '__story_replay__',
                        onEnded: resolve
                    }).then((started) => {
                        if (!started) resolve();
                    }).catch(() => resolve());
                });
            }
        } finally {
            if (myToken === activeLogVoiceToken) {
                if (activeLogVoiceEl) {
                    activeLogVoiceEl.classList.remove('playing-voice');
                    activeLogVoiceEl = null;
                }
            }
        }
    };

    const setUiHidden = (nextHidden) => {
        const flag = Boolean(nextHidden);
        if (uiHidden === flag || !dom) return;
        uiHidden = flag;
        dom.overlay.classList.toggle('story-ui-hidden', uiHidden);
        if (uiHidden) {
            stopFastForward();
            clearAutoTimer();
        } else {
            scheduleAutoAdvanceIfReady();
        }
    };

    const CTRL_FAST_FORWARD_DELAY_MS = 180;
    let ctrlFastForwardTimer = 0;

    const clearCtrlFastForwardTimer = () => {
        if (ctrlFastForwardTimer) {
            clearTimeout(ctrlFastForwardTimer);
            ctrlFastForwardTimer = 0;
        }
    };

    const stopFastForward = () => {
        clearCtrlFastForwardTimer();
        fastForwarding = false;
        if (fastForwardInterval) {
            clearInterval(fastForwardInterval);
            fastForwardInterval = 0;
        }
    };

    const startFastForward = () => {
        if (fastForwarding || stopped || logOpen || pauseOpen || selectOpen || inputOpen || uiHidden || isUsmMoviePlaying()) {
            return;
        }
        fastForwarding = true;
        handleAdvanceInput();
        fastForwardInterval = setInterval(() => {
            if (!fastForwarding || stopped || logOpen || pauseOpen || selectOpen || inputOpen || uiHidden || isUsmMoviePlaying()) {
                stopFastForward();
                return;
            }
            handleAdvanceInput();
        }, 85);
    };

    const scheduleAutoAdvanceIfReady = () => {
        clearAutoTimer();
        if (!autoMode || uiHidden || logOpen || pauseOpen || selectOpen || stopped || !tapResolver || !activeTurnAutoContext) {
            return;
        }
        const ctx = activeTurnAutoContext;
        const myToken = ++autoWaitToken;
        const isStale = () => (
            myToken !== autoWaitToken || !autoMode || uiHidden || logOpen || pauseOpen || selectOpen || stopped || !tapResolver
        );
        // Native StoryDelayUnit::onAutoTime (1.3s) starts right after text + onMessageEnd (0.1s)
        // in parallel with voice playback; StoryTurnQueueBase::update then polls isVoicePlaying()
        // and calls gotoNextTurn() immediately (0ms extra delay) once voice ends.
        // Unvoiced turns keep the calibrated 1685ms total (0.1s + 1.3s + 30fps dispatch overhead).
        const baseAutoDelayMs = ctx.noAutoDelay
            ? (ctx.isDialogue ? 100 : 0)
            : (ctx.hasVoice
                ? (ctx.isDialogue ? 1400 : 1300)
                : 1685);
        const textAutoDelayMs = Math.round(baseAutoDelayMs * getStoryAutoSpeedFactor());
        const textAutoDone = (ctx.textPromise || Promise.resolve()).then(() => new Promise((resolve) => {
            if (isStale()) {
                resolve();
                return;
            }
            const elapsedMs = ctx.textDoneAt != null ? Math.max(0, performance.now() - ctx.textDoneAt) : 0;
            const remainingMs = Math.max(0, textAutoDelayMs - elapsedMs);
            if (remainingMs <= 0) {
                resolve();
                return;
            }
            autoAdvanceTimer = setTimeout(() => {
                autoAdvanceTimer = 0;
                resolve();
            }, remainingMs);
        }));
        Promise.all([
            textAutoDone,
            ctx.voiceDonePromise || Promise.resolve()
        ]).then(() => {
            if (isStale()) {
                return;
            }
            const r = tapResolver;
            tapResolver = null;
            r();
        });
    };

    const renderLogItems = ({ preserveScroll = false } = {}) => {
        if (!dom) return;
        const prevScrollTop = preserveScroll ? dom.logScroll.scrollTop : 0;
        dom.logScroll.textContent = '';
        for (let entryIdx = 0; entryIdx < storyLog.length; entryIdx++) {
            const entry = storyLog[entryIdx];
            const item = document.createElement('div');
            let displaySpeaker = entry.speaker;
            let displayTokens = entry.tokens;
            if (useJpText && currentJpJson && entry.partIdx === currentPartIdx && entry.groupKey && Number.isInteger(entry.turnIdx)) {
                const jp = resolveJpTurnContent(currentJpJson, entry.groupKey, entry.turnIdx, {
                    kind: entry.kind,
                    choiceIndex: entry.choiceIndex
                });
                if (jp && jp.text) {
                    displaySpeaker = jp.speaker || displaySpeaker;
                    displayTokens = parseStoryTextWithDirectives(jp.text).tokens;
                }
            }
            if (entry.kind === 'dialogue') {
                const posClass = entry.pos === 'right'
                    ? 'pos-right'
                    : (entry.pos === 'center' ? 'pos-center' : (entry.pos === 'etc' ? 'pos-etc' : 'pos-left'));
                item.className = `storyLogItem kind-dialogue ${posClass}`;
                if (displaySpeaker) {
                    const spEl = document.createElement('div');
                    spEl.className = 'storyLogSpeaker';
                    spEl.textContent = displaySpeaker;
                    item.appendChild(spEl);
                } else {
                    item.classList.add('no-name');
                }
                const body = document.createElement('div');
                body.className = 'storyLogBody';
                renderStoryTokens(body, displayTokens, displayTokens.length, { allowedColors: STORY_LOG_ALLOWED_COLORS });
                item.appendChild(body);
            } else {
                item.className = `storyLogItem kind-${entry.kind}`;
                if (displaySpeaker) {
                    const spEl = document.createElement('div');
                    spEl.className = 'storyLogSpeaker';
                    spEl.textContent = displaySpeaker;
                    item.appendChild(spEl);
                }
                const body = document.createElement('div');
                body.className = 'storyLogBody';
                renderStoryTokens(body, displayTokens, displayTokens.length, { allowedColors: STORY_LOG_ALLOWED_COLORS });
                item.appendChild(body);
            }

            const canJump = Boolean(
                jumpToTurnFn
                && entry.partIdx === currentPartIdx
                && entry.groupKey
                && Number.isInteger(entry.turnIdx)
                && entry.turnIdx >= 0
            );
            const hasVoices = Array.isArray(entry.voices) && entry.voices.length > 0;
            if (hasVoices) {
                item.classList.add('has-voice');
            }
            if (hasVoices || canJump) {
                item.addEventListener('click', (e) => {
                    if (dom.logScroll._wasDragged) return;
                    if (e.shiftKey && canJump) {
                        e.stopPropagation();
                        jumpToTurnFn(entry.groupKey, entry.turnIdx, entryIdx);
                        return;
                    }
                    if (hasVoices) {
                        e.stopPropagation();
                        playReplayVoices(entry.voices, item);
                    }
                });
            }
            if (canJump) {
                item.addEventListener('contextmenu', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    jumpToTurnFn(entry.groupKey, entry.turnIdx, entryIdx);
                });
                let twoFingerStart = null;
                item.addEventListener('touchstart', (e) => {
                    if (e.touches.length === 2) {
                        twoFingerStart = {
                            t: performance.now(),
                            x0: e.touches[0].clientX,
                            y0: e.touches[0].clientY,
                            x1: e.touches[1].clientX,
                            y1: e.touches[1].clientY,
                            moved: false
                        };
                    } else {
                        twoFingerStart = null;
                    }
                }, { passive: true });
                item.addEventListener('touchmove', (e) => {
                    if (!twoFingerStart || e.touches.length !== 2) return;
                    const d0 = Math.hypot(e.touches[0].clientX - twoFingerStart.x0, e.touches[0].clientY - twoFingerStart.y0);
                    const d1 = Math.hypot(e.touches[1].clientX - twoFingerStart.x1, e.touches[1].clientY - twoFingerStart.y1);
                    if (d0 > 16 || d1 > 16) twoFingerStart.moved = true;
                }, { passive: true });
                item.addEventListener('touchend', (e) => {
                    if (!twoFingerStart) return;
                    if (e.touches.length === 0) {
                        const dt = performance.now() - twoFingerStart.t;
                        const isTap = !twoFingerStart.moved && dt < 400;
                        twoFingerStart = null;
                        if (isTap) {
                            e.preventDefault();
                            e.stopPropagation();
                            jumpToTurnFn(entry.groupKey, entry.turnIdx, entryIdx);
                        }
                    }
                });
                item.addEventListener('touchcancel', () => {
                    twoFingerStart = null;
                }, { passive: true });
            }
            dom.logScroll.appendChild(item);
        }
        dom.logScroll.scrollTop = preserveScroll ? prevScrollTop : dom.logScroll.scrollHeight;
    };

    const closeLogModal = () => {
        if (!logOpen || !dom) return;
        logOpen = false;
        stopReplayVoices();
        dom.logOverlay.classList.remove('visible');
        scheduleAutoAdvanceIfReady();
        syncStoryBackgroundActivity();
    };

    const openLogModal = () => {
        if (stopped || !dom) return;
        stopFastForward();
        if (uiHidden) setUiHidden(false);
        clearAutoTimer();
        if (pauseOpen) {
            pauseOpen = false;
            dom.pauseOverlay.classList.remove('visible');
        }
        renderLogItems({ preserveScroll: false });
        logOpen = true;
        dom.logOverlay.classList.add('visible');
        dom.logScroll.scrollTop = dom.logScroll.scrollHeight;
        syncStoryBackgroundActivity();
    };

    const copyCurrentScenePermalink = () => {
        if (stopped || !currentPartStoryId) return;
        const base = `${window.location.origin}${window.location.pathname}`;
        const url = `${base}#/StoryPlayer/${encodeURIComponent(currentPartStoryId)}?turn=${currentTurnIdx}`;
        copyTextToClipboard(url).catch(() => {
            console.warn('[story-player] Failed to copy scene permalink');
        });
    };

    const applyLiveTextLanguage = () => {
        if (!dom) return;
        dom.overlay.classList.toggle('story-jp-font', useJpText || currentPartIsJpNative);
        if (currentLiveTextContext) {
            const ctx = currentLiveTextContext;
            let speaker = ctx.enSpeaker;
            let text = ctx.enText;
            if (useJpText && currentJpJson) {
                const jp = resolveJpTurnContent(currentJpJson, ctx.groupKey, ctx.turnIdx, { kind: ctx.kind });
                if (jp && jp.text) {
                    speaker = jp.speaker || speaker;
                    text = jp.text;
                }
            }
            if (activeTypewriter && !activeTypewriter.isFinished()) {
                activeTypewriter.finishNow();
            }
            const safeText = String(text || '');
            if (ctx.kind === 'dialogue') {
                const hadArrow = dom.nextIndicator.classList.contains('visible');
                prepareDialogueBox(dom, {
                    position: ctx.dialoguePos,
                    speaker,
                    isShout: ctx.isShout
                });
                startTypewriter(dom.speechText, safeText, { reserveLayout: true }).finishNow();
                if (hadArrow) dom.nextIndicator.classList.add('visible');
            } else if (ctx.kind === 'av') {
                const hadArrow = dom.avNextIndicator.classList.contains('visible');
                prepareAvBox(dom, {
                    position: ctx.avPos,
                    speaker,
                    textColor: ctx.textColor,
                    nameColor: ctx.nameColor
                });
                startTypewriter(dom.avText, safeText, { reserveLayout: true }).finishNow();
                if (hadArrow) dom.avNextIndicator.classList.add('visible');
            } else if (ctx.kind === 'narration') {
                if (ctx.progressMode) {
                    startTypewriter(dom.narrationText, safeText, { reserveLayout: true }).finishNow();
                } else {
                    startNarrationReveal(dom.narrationText, safeText).finishNow();
                }
                syncNarrationBottomCover(dom);
            } else if (ctx.kind === 'fnarration') {
                if (ctx.progressMode) {
                    startTypewriter(dom.fnarrationText, safeText, { reserveLayout: true }).finishNow();
                } else {
                    startNarrationReveal(dom.fnarrationText, safeText).finishNow();
                }
            }
        }
        if (currentSelectContext && selectOpen) {
            const sc = currentSelectContext;
            sc.choices.forEach((choice, idx) => {
                const btn = sc.buttons[idx];
                const inner = btn?.querySelector('span');
                if (!inner) return;
                let choiceText = String(choice?.textSelect || '');
                if (useJpText && currentJpJson) {
                    const jp = resolveJpTurnContent(currentJpJson, sc.groupKey, sc.turnIdx, { kind: 'choice', choiceIndex: idx });
                    if (jp && jp.text) choiceText = jp.text;
                }
                const { tokens } = parseStoryTextWithDirectives(choiceText);
                renderStoryTokens(inner, tokens, tokens.length);
            });
        }
        if (logOpen) {
            renderLogItems({ preserveScroll: true });
        }
    };

    const toggleJpText = async () => {
        if (stopped || !dom || !currentPartStoryId) return;
        if (currentPartIsJpNative) return;
        if (!useJpText) {
            if (!jpJsonCache.has(currentPartStoryId)) {
                try {
                    const base = resourceBaseRef || await resolveStoryResourceBase();
                    const json = await fetchJpStoryJson(base, currentPartStoryId, signal);
                    jpJsonCache.set(currentPartStoryId, json);
                    if (json) {
                        preloadJpStoryFonts({ json }).catch(() => {});
                    } else {
                        console.info(`[story-player] No JP script available for ${currentPartStoryId}`);
                    }
                } catch {
                    jpJsonCache.set(currentPartStoryId, null);
                }
            }
            const cached = jpJsonCache.get(currentPartStoryId);
            if (!cached) return;
            currentJpJson = cached;
            useJpText = true;
            applyLiveTextLanguage();
        } else {
            useJpText = false;
            applyLiveTextLanguage();
        }
    };

    const stepBackOneLine = () => {
        if (stopped || !jumpToTurnFn || logOpen || pauseOpen || selectOpen || inputOpen || isUsmMoviePlaying()) return;
        if (uiHidden) setUiHidden(false);
        for (let idx = storyLog.length - 1; idx >= 0; idx--) {
            const entry = storyLog[idx];
            if (entry.partIdx !== currentPartIdx || !entry.groupKey || !Number.isInteger(entry.turnIdx)) continue;
            if (entry.groupKey === currentBookmarkGroupKey && entry.turnIdx >= currentTurnIdx) continue;
            jumpToTurnFn(entry.groupKey, entry.turnIdx, idx);
            return;
        }
    };

    const toggleAutoMode = () => {
        if (stopped || !dom) return;
        autoMode = !autoMode;
        saveAutoMode(autoMode);
        dom.autoBtn.classList.toggle('active', autoMode);
        if (autoMode) {
            scheduleAutoAdvanceIfReady();
        } else {
            clearAutoTimer();
        }
        syncStoryBackgroundActivity();
    };

    const allowSave = meta?.allowSave !== false;

    const openPauseModal = () => {
        if (!allowSave || stopped || !dom) return;
        clearAutoTimer();
        if (logOpen) {
            logOpen = false;
            dom.logOverlay.classList.remove('visible');
        }
        pauseOpen = true;
        dom.pauseOverlay.classList.add('visible');
        syncStoryBackgroundActivity();
    };

    const closePauseModal = () => {
        if (!pauseOpen || !dom) return;
        pauseOpen = false;
        dom.pauseOverlay.classList.remove('visible');
        scheduleAutoAdvanceIfReady();
        syncStoryBackgroundActivity();
    };

    const skipCurrentPart = () => {
        if (stopped || inputOpen) return;
        skipHandlerFn();
    };

    const stopActivePresentation = ({ fadeMs = 80, resolveAutoTurnSkip = true } = {}) => {
        audioManager?.stopAll({ fadeMs });
        if (activeLipSync) {
            activeLipSync.stop();
            activeLipSync = null;
        }
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        if (resolveAutoTurnSkip && autoTurnSkipResolver) {
            const r = autoTurnSkipResolver;
            autoTurnSkipResolver = null;
            r();
        }
        if (tapResolver) {
            const r = tapResolver;
            tapResolver = null;
            r();
        }
    };

    const stop = ({ immediate = false } = {}) => {
        if (immediate) externalStop = true;
        if (stopped) return;
        stopped = true;
        syncStoryBackgroundActivity();
        clearAutoTimer();
        if (partController) partController.abort();
        controller.abort();
        stopActivePresentation({ fadeMs: 80, resolveAutoTurnSkip: false });
    };

    const startPartIdx = Math.min(ids.length - 1, Math.max(0, Math.floor(Number(meta?.startPart) || 0)));
    let currentPartIdx = startPartIdx;
    let currentTurnIdx = Math.max(0, Math.floor(Number(meta?.startTurn) || 0));
    let currentBookmarkGroupKey = typeof meta?.startGroup === 'string' && meta.startGroup ? meta.startGroup : 'group_1';
    let pausedByUser = false;

    const pauseAndExit = () => {
        pausedByUser = true;
        if (!meta?.inlineStoryJson) {
            saveStoryBookmark({
                storyIds: ids,
                partIndex: currentPartIdx,
                turnIndex: 0,
                groupKey: 'group_1'
            });
        }
        stop();
    };

    activeSession = { stop, meta, ids };

    dom = createStageDom({
        onSkipClick: skipCurrentPart,
        onLogClick: () => (logOpen ? closeLogModal() : openLogModal()),
        onAutoClick: toggleAutoMode,
        onPauseClick: () => (pauseOpen ? closePauseModal() : openPauseModal()),
        onLogClose: closeLogModal,
        onPauseResume: closePauseModal,
        onPauseExit: pauseAndExit
    });
    dom.autoBtn.classList.toggle('active', autoMode);
    if (!allowSave) {
        dom.pauseBtn.style.display = 'none';
    }
    const storyPixiRoot = new PIXI.Container();
    const storyBgContainer = new PIXI.Container();
    const storyCharaBackFxContainer = new PIXI.Container();
    const storyCharaContainer = new PIXI.Container();
    const storyCharaFrontFxContainer = new PIXI.Container();
    storyCharaBackFxContainer.sortableChildren = true;
    storyCharaContainer.sortableChildren = true;
    storyCharaFrontFxContainer.sortableChildren = true;
    storyPixiRoot.addChild(storyBgContainer);
    storyPixiRoot.addChild(storyCharaBackFxContainer);
    storyPixiRoot.addChild(storyCharaContainer);
    storyPixiRoot.addChild(storyCharaFrontFxContainer);

    const bgState = { loadToken: 0, fadeToken: 0, fadeRafId: 0, fadeResolve: null, currentSpec: null };
    let effectsManager = null;
    const itemManager = createStoryItemManager({
        pixiBackContainer: storyCharaBackFxContainer,
        pixiFrontContainer: storyCharaFrontFxContainer,
        domFrontLayer: dom.frontItemLayer
    });
    const charaManager = createStoryCharaManager(storyCharaContainer, {
        onCharaEffect: (actorKey, effName, getPosFn, opts) => effectsManager?.playCharaEffect(actorKey, effName, getPosFn, {
            signal: partController?.signal,
            prewarmSec: opts?.isBehindCurtain ? 0.30 : 0,
            waitForFrameEvent: opts?.waitForFrameEvent || null
        }),
        onCharaDestroyed: (actorKey) => {
            effectsManager?.clearCharaEffects(actorKey);
        }
    });

    const syncPixiContainers = () => {
        const vp = window.VIEWPORT;
        if (vp) {
            const ox = -(vp.viewLeft || 0);
            const oy = -(vp.viewTop || 0);
            storyCharaBackFxContainer.position.set(ox, oy);
            storyCharaContainer.position.set(ox, oy);
            storyCharaFrontFxContainer.position.set(ox, oy);
        }
        syncPixiBgLayout(storyBgContainer);
        charaManager.onViewportChange();
        itemManager.onViewportChange();
        effectsManager?.onViewportChange();
    };

    const syncHandler = () => {
        syncStageBounds(dom.overlay, [dom.stage, dom.narrationStage, dom.frontItemStage, dom.curtainLogoStage, dom.selectStage, dom.hudStage, dom.logStage, dom.pauseStage, dom.inputStage, dom.tapLayer]);
        syncNarrationBottomCover(dom);
        syncPixiContainers();
    };

    let activeChapterHandle = null;

    const handleAdvanceInput = () => {
        if (stopped || isUsmMoviePlaying() || uiHidden || logOpen || pauseOpen || selectOpen || inputOpen) return;
        clearAutoTimer();
        if (autoTurnSkipResolver) {
            const r = autoTurnSkipResolver;
            autoTurnSkipResolver = null;
            r();
            return;
        }
        if (activeChapterHandle && activeChapterHandle.isInPhase()) {
            activeChapterHandle.skipToStay();
            return;
        }
        if (activeTypewriter && !activeTypewriter.isFinished()) {
            activeTypewriter.finishNow();
            return;
        }
        if (tapResolver) {
            const r = tapResolver;
            tapResolver = null;
            r();
        }
    };

    const onResumeAudio = () => {
        if (stopped || isUsmMoviePlaying()) return;
        audioManager?.resume();
    };

    const onVisibilityResume = () => {
        if (document.visibilityState === 'visible') {
            onResumeAudio();
        } else {
            stopFastForward();
        }
    };

    const onOverlayPointerDown = (e) => {
        audioManager?.resume();
        if (!stopped) spawnNativeTapEffect(dom.tapLayer, e);
    };

    const STAGE_LONG_PRESS_MS = 500;
    const STAGE_TOUCH_MOVE_SLOP = 16;
    const HUD_MODAL_SELECTOR = '.storySkipBtn, .storyHudCircleBtn, .storyLogOverlay, .storyPauseOverlay, .storySelectOverlay, .storyInputOverlay';
    let longPressTimer = 0;
    let longPressOrigin = null;
    let longPressTriggered = false;
    let stageTwoFingerStart = null;
    let suppressNextOverlayClick = false;

    const clearLongPress = () => {
        if (longPressTimer) {
            clearTimeout(longPressTimer);
            longPressTimer = 0;
        }
        longPressOrigin = null;
        if (longPressTriggered) {
            longPressTriggered = false;
            stopFastForward();
            suppressNextOverlayClick = true;
        }
    };

    const onOverlayTouchStart = (e) => {
        if (stopped || isUsmMoviePlaying() || logOpen || pauseOpen || selectOpen || inputOpen) {
            clearLongPress();
            stageTwoFingerStart = null;
            return;
        }
        if (e.target.closest(HUD_MODAL_SELECTOR)) {
            clearLongPress();
            stageTwoFingerStart = null;
            return;
        }
        if (e.touches.length === 2) {
            clearLongPress();
            stageTwoFingerStart = {
                t: performance.now(),
                x0: e.touches[0].clientX,
                y0: e.touches[0].clientY,
                x1: e.touches[1].clientX,
                y1: e.touches[1].clientY,
                moved: false
            };
        } else if (e.touches.length === 1 && !uiHidden) {
            stageTwoFingerStart = null;
            clearLongPress();
            longPressOrigin = { x: e.touches[0].clientX, y: e.touches[0].clientY };
            longPressTimer = setTimeout(() => {
                longPressTimer = 0;
                if (!longPressOrigin || stopped || isUsmMoviePlaying() || uiHidden || logOpen || pauseOpen || selectOpen || inputOpen) return;
                longPressTriggered = true;
                startFastForward();
            }, STAGE_LONG_PRESS_MS);
        } else {
            clearLongPress();
        }
    };

    const onOverlayTouchMove = (e) => {
        if (stageTwoFingerStart && e.touches.length === 2) {
            const d0 = Math.hypot(e.touches[0].clientX - stageTwoFingerStart.x0, e.touches[0].clientY - stageTwoFingerStart.y0);
            const d1 = Math.hypot(e.touches[1].clientX - stageTwoFingerStart.x1, e.touches[1].clientY - stageTwoFingerStart.y1);
            if (d0 > STAGE_TOUCH_MOVE_SLOP || d1 > STAGE_TOUCH_MOVE_SLOP) {
                stageTwoFingerStart.moved = true;
            }
        }
        if (longPressOrigin && e.touches.length === 1) {
            const d = Math.hypot(e.touches[0].clientX - longPressOrigin.x, e.touches[0].clientY - longPressOrigin.y);
            if (d > STAGE_TOUCH_MOVE_SLOP) {
                clearLongPress();
            }
        }
    };

    const onOverlayTouchEnd = (e) => {
        if (stageTwoFingerStart) {
            if (e.touches.length === 0) {
                const dt = performance.now() - stageTwoFingerStart.t;
                const isTap = !stageTwoFingerStart.moved && dt < 400;
                stageTwoFingerStart = null;
                if (isTap) {
                    e.preventDefault();
                    suppressNextOverlayClick = true;
                    setUiHidden(!uiHidden);
                    return;
                }
            }
        }
        if (e.touches.length === 0) {
            clearLongPress();
        }
    };

    const onOverlayTouchCancel = () => {
        stageTwoFingerStart = null;
        clearLongPress();
    };

    const onOverlayClick = (e) => {
        if (suppressNextOverlayClick) {
            suppressNextOverlayClick = false;
            return;
        }
        if (uiHidden) {
            setUiHidden(false);
            return;
        }
        if (e.target.closest(HUD_MODAL_SELECTOR)) {
            return;
        }
        handleAdvanceInput();
    };

    const onOverlayContextMenu = (e) => {
        if (stopped || isUsmMoviePlaying() || logOpen || pauseOpen || selectOpen || inputOpen) return;
        e.preventDefault();
        setUiHidden(!uiHidden);
    };

    const onOverlayWheel = (e) => {
        if (stopped || isUsmMoviePlaying() || logOpen || pauseOpen || selectOpen || inputOpen || uiHidden) return;
        if (e.deltaY < -20) {
            openLogModal();
        }
    };

    const onKeyDown = (e) => {
        if (stopped || isUsmMoviePlaying()) return;
        if (inputOpen) return;
        audioManager?.resume();
        if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            if (uiHidden) {
                setUiHidden(false);
            } else if (logOpen) {
                closeLogModal();
            } else if (pauseOpen) {
                closePauseModal();
            } else {
                stop();
            }
        } else if (e.key === 'Control') {
            if (!e.repeat) {
                clearCtrlFastForwardTimer();
                if (!e.shiftKey && !e.altKey && !e.metaKey) {
                    ctrlFastForwardTimer = setTimeout(() => {
                        ctrlFastForwardTimer = 0;
                        startFastForward();
                    }, CTRL_FAST_FORWARD_DELAY_MS);
                } else {
                    stopFastForward();
                }
            }
        } else if (e.key === ' ' || e.key === 'Enter') {
            stopFastForward();
            if (uiHidden) {
                e.preventDefault();
                e.stopPropagation();
                setUiHidden(false);
                return;
            }
            if (logOpen || pauseOpen || selectOpen) return;
            e.preventDefault();
            e.stopPropagation();
            handleAdvanceInput();
        } else if (e.ctrlKey || e.altKey || e.metaKey || e.key === 'Shift') {
            stopFastForward();
            return;
        } else if (e.key.toLowerCase() === 'f') {
            if (!logOpen && !pauseOpen && !selectOpen && !uiHidden) {
                e.preventDefault();
                e.stopPropagation();
                if (!e.repeat) startFastForward();
            }
        } else if (logOpen && (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'PageUp' || e.key === 'PageDown')) {
            e.preventDefault();
            e.stopPropagation();
            const page = e.key === 'PageUp' || e.key === 'PageDown';
            const step = page ? dom.logScroll.clientHeight * 0.9 : 60;
            dom.logScroll.scrollTop += (e.key === 'ArrowUp' || e.key === 'PageUp') ? -step : step;
        } else if (!e.repeat && runStoryHotkey(e.key.toLowerCase())) {
            e.preventDefault();
            e.stopPropagation();
        }
    };

    const onKeyUp = (e) => {
        if (e.key === 'Control' || e.key === 'Shift' || e.key.toLowerCase() === 'f') {
            stopFastForward();
        }
    };

    const onWindowBlur = () => {
        stopFastForward();
    };

    // VN-style hotkeys (also used by the gamepad poll). Returns true if handled.
    const runStoryHotkey = (action) => {
        if (action === 'j') {
            toggleJpText();
            return true;
        }
        if (action === 'c') {
            copyCurrentScenePermalink();
            return true;
        }
        if (selectOpen) return false;
        switch (action) {
            case 'h':
                if (logOpen || pauseOpen) return false;
                setUiHidden(!uiHidden);
                return true;
            case 'r':
            case 'v':
                if (logOpen || pauseOpen) return false;
                if (currentTurnVoices.length > 0) {
                    playReplayVoices(currentTurnVoices);
                }
                return true;
            case 'backspace':
            case 'arrowleft':
                stepBackOneLine();
                return true;
            case 'l':
                if (pauseOpen) return false;
                if (logOpen) closeLogModal(); else openLogModal();
                return true;
            case 'arrowup':
            case 'pageup':
                if (logOpen || pauseOpen) return false;
                openLogModal();
                return true;
            case 'arrowdown':
            case 'arrowright':
                if (uiHidden) {
                    setUiHidden(false);
                    return true;
                }
                handleAdvanceInput();
                return true;
            case 'a':
                toggleAutoMode();
                return true;
            case 's':
                if (logOpen || pauseOpen) return false;
                skipCurrentPart();
                return true;
            case 'p':
                if (pauseOpen) closePauseModal(); else openPauseModal();
                return true;
            default:
                return false;
        }
    };

    // Standard-mapping gamepad: A advance, B close log/pause, X auto, Y log,
    // RB skip, Start pause, D-pad/left stick Y scroll the log (D-pad up opens it).
    let gamepadRaf = 0;
    let gamepadPrev = [];
    const pollGamepad = () => {
        if (stopped) return;
        gamepadRaf = requestAnimationFrame(pollGamepad);
        const pads = Array.from(navigator.getGamepads?.() || []).filter((p) => p && p.connected);
        const pad = pads.find((p) => p.mapping === 'standard') || pads[0];
        if (!pad || isUsmMoviePlaying() || inputOpen) {
            gamepadPrev = [];
            return;
        }
        const down = (i) => Boolean(pad.buttons[i]?.pressed);
        const pressed = (i) => down(i) && !gamepadPrev[i];
        if (pressed(0)) {
            audioManager?.resume();
            handleAdvanceInput();
        }
        if (pressed(1)) {
            if (logOpen) closeLogModal(); else if (pauseOpen) closePauseModal();
        }
        if (pressed(2)) runStoryHotkey('a');
        if (pressed(3)) runStoryHotkey('l');
        if (pressed(5)) runStoryHotkey('s');
        if (pressed(9)) runStoryHotkey('p');
        if (logOpen) {
            const axis = Math.abs(pad.axes[1] || 0) > 0.3 ? pad.axes[1] : 0;
            const dir = (down(13) ? 1 : 0) - (down(12) ? 1 : 0) || axis;
            if (dir) dom.logScroll.scrollTop += dir * 18;
        } else if (pressed(12)) {
            runStoryHotkey('arrowup');
        }
        gamepadPrev = pad.buttons.map((b) => b.pressed);
    };

    const waitForTap = (partSignal, autoContext = null) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted) {
            resolve();
            return;
        }
        activeTurnAutoContext = autoContext;
        const mediaToken = ++tapMediaToken;
        waitingTapMediaDone = false;
        tapResolver = () => {
            tapMediaToken++;
            waitingTapMediaDone = true;
            activeTurnAutoContext = null;
            syncStoryBackgroundActivity();
            resolve();
        };
        syncStoryBackgroundActivity();
        const textPromise = autoContext?.textPromise || Promise.resolve();
        textPromise.then(() => {
            if (autoContext && autoContext.textDoneAt == null) {
                autoContext.textDoneAt = performance.now();
            }
        });
        Promise.all([
            textPromise,
            autoContext?.voiceDonePromise || Promise.resolve()
        ]).then(() => {
            if (mediaToken !== tapMediaToken || !tapResolver) return;
            waitingTapMediaDone = true;
            syncStoryBackgroundActivity();
        });
        scheduleAutoAdvanceIfReady();
    });

    const waitForChoice = (choices, partSignal, { partIdx = -1, groupKey = '', turnIdx = -1 } = {}) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted || !Array.isArray(choices) || choices.length === 0) {
            resolve(null);
            return;
        }
        stopFastForward();
        if (uiHidden) setUiHidden(false);
        clearAutoTimer();
        hideDialogue(dom);
        hideAvDialogue(dom);
        selectOpen = true;
        syncStoryBackgroundActivity();
        dom.selectOverlay.textContent = '';

        const savedChoices = loadSelectedChoiceIds();
        const btns = [];
        let resolved = false;
        let picking = false;
        let pickTimer = 0;
        let showTimer = 0;

        const finish = (choice) => {
            if (resolved) return;
            resolved = true;
            if (showTimer) {
                clearTimeout(showTimer);
                showTimer = 0;
            }
            if (pickTimer) {
                clearTimeout(pickTimer);
                pickTimer = 0;
            }
            if (partSignal) partSignal.removeEventListener('abort', onAbort);
            dom.selectOverlay.classList.remove('visible');
            dom.selectOverlay.textContent = '';
            currentSelectContext = null;
            selectOpen = false;
            syncStoryBackgroundActivity();
            resolve(choice);
        };
        const onAbort = () => finish(null);
        if (partSignal) partSignal.addEventListener('abort', onAbort, { once: true });

        showTimer = setTimeout(() => {
            showTimer = 0;
            if (!resolved && selectOpen) {
                dom.selectOverlay.classList.add('visible');
            }
        }, 90);

        choices.forEach((choice, choiceIdx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'storyChoiceBtn se_decide';
            if (choice?.alternativeId != null && savedChoices.has(Number(choice.alternativeId))) {
                btn.classList.add('previously-selected');
            }
            let choiceLabel = String(choice?.textSelect || '');
            if (useJpText && currentJpJson && groupKey && turnIdx >= 0) {
                const jp = resolveJpTurnContent(currentJpJson, groupKey, turnIdx, { kind: 'choice', choiceIndex: choiceIdx });
                if (jp && jp.text) choiceLabel = jp.text;
            }
            const { tokens } = parseStoryTextWithDirectives(choiceLabel);
            const inner = document.createElement('span');
            renderStoryTokens(inner, tokens, tokens.length);
            btn.appendChild(inner);
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (resolved || picking) return;
                picking = true;
                if (choice?.alternativeId != null) {
                    saveSelectedChoiceId(choice.alternativeId);
                }
                for (const b of btns) {
                    if (b === btn) {
                        b.classList.add('selected', 'choice-picked');
                    } else {
                        b.classList.add('choice-unpicked');
                    }
                }
                pushLogEntry({
                    kind: 'choice',
                    text: String(choice?.textSelect || ''),
                    partIdx,
                    groupKey,
                    turnIdx,
                    choiceIndex: choiceIdx
                });
                pickTimer = setTimeout(() => {
                    pickTimer = 0;
                    finish(choice);
                }, 400);
            });
            btns.push(btn);
            dom.selectOverlay.appendChild(btn);
        });
        currentSelectContext = { groupKey, turnIdx, choices, buttons: btns };
    });

    const waitForInputText = (promptText, partSignal) => new Promise((resolve) => {
        if (stopped || signal.aborted || partSignal?.aborted) {
            resolve();
            return;
        }
        stopFastForward();
        if (uiHidden) setUiHidden(false);
        inputOpen = true;
        syncStoryBackgroundActivity();
        const trimmedPrompt = typeof promptText === 'string' ? promptText.trim() : '';
        dom.inputTitle.textContent = (trimmedPrompt && trimmedPrompt !== '1' && trimmedPrompt.toLowerCase() !== 'username')
            ? trimmedPrompt
            : 'Enter your name';
        dom.inputField.value = getPlayerName();
        dom.inputOverlay.classList.add('visible');
        setTimeout(() => {
            if (inputOpen) dom.inputField.focus();
        }, 0);

        let done = false;
        const cleanup = () => {
            if (done) return;
            done = true;
            dom.inputCard.removeEventListener('submit', onSubmit);
            if (partSignal) partSignal.removeEventListener('abort', onAbort);
            dom.inputOverlay.classList.remove('visible');
            inputOpen = false;
            syncStoryBackgroundActivity();
            resolve();
        };
        const onSubmit = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const val = dom.inputField.value.trim();
            if (val) setPlayerName(val);
            cleanup();
        };
        const onAbort = () => cleanup();
        dom.inputCard.addEventListener('submit', onSubmit);
        if (partSignal) partSignal.addEventListener('abort', onAbort, { once: true });
    });

    const waitAutoTurnDelay = (ms, turnSignal, skippable) => {
        if (ms <= 0 || fastForwarding) return Promise.resolve();
        if (!skippable) return waitMs(ms, turnSignal);
        return new Promise((resolve) => {
            if (stopped || signal.aborted || turnSignal?.aborted) {
                resolve();
                return;
            }
            let done = false;
            let timer = 0;
            const finish = () => {
                if (done) return;
                done = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = 0;
                }
                if (autoTurnSkipResolver === finish) autoTurnSkipResolver = null;
                if (turnSignal) turnSignal.removeEventListener('abort', finish);
                resolve();
            };
            autoTurnSkipResolver = finish;
            if (turnSignal) turnSignal.addEventListener('abort', finish, { once: true });
            timer = setTimeout(finish, ms);
        });
    };

    let underlyingSuspended = false;
    let prevUiDisplay = '';
    let prevSceneBgVisible = true;
    let prevWorldVisible = true;
    const prevCameraChildren = [];

    const suspendUnderlyingScene = () => {
        if (underlyingSuspended) return;
        underlyingSuspended = true;
        setTapEffectSuppressed(true);
        // display: none, not visibility: hidden: #globalMenuContainer's inline visibility: visible
        // would override it and the gold MENU button peeks out at subpixel edges.
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            prevUiDisplay = uiLayer.style.display;
            uiLayer.style.display = 'none';
        }
        setBgVisible(false); // bg.js parents bgArmature to cameraContainer, not sceneBgContainer
        if (window.sceneBgContainer) {
            prevSceneBgVisible = window.sceneBgContainer.visible;
            window.sceneBgContainer.visible = false;
        }
        if (window.worldContainer) {
            prevWorldVisible = window.worldContainer.visible;
            window.worldContainer.visible = false;
        }
        prevCameraChildren.length = 0;
        const cam = window.cameraContainer;
        if (cam?.children) {
            for (const child of cam.children) {
                if (
                    child === storyPixiRoot ||
                    child === window.cameraMask ||
                    child === cam.mask ||
                    child === window.sceneBgContainer ||
                    child === window.worldContainer
                ) {
                    continue;
                }
                prevCameraChildren.push({ child, visible: child.visible });
                child.visible = false;
            }
        }
    };

    const restoreUnderlyingScene = () => {
        if (!underlyingSuspended) return;
        underlyingSuspended = false;
        setTapEffectSuppressed(false);
        const uiLayer = document.getElementById('ui-layer');
        if (uiLayer) {
            uiLayer.style.display = prevUiDisplay;
        }
        for (const entry of prevCameraChildren) {
            if (entry.child && !entry.child.destroyed) {
                entry.child.visible = entry.visible;
            }
        }
        prevCameraChildren.length = 0;
        setBgVisible(true);
        if (window.sceneBgContainer) {
            window.sceneBgContainer.visible = prevSceneBgVisible;
        }
        if (window.worldContainer) {
            window.worldContainer.visible = prevWorldVisible;
        }
    };

    let currentBundle = null;
    let lastShownCredits = '';
    try {
        ensureStoryCreditsLoaded();
        const resourceBase = await resolveStoryResourceBase();
        resourceBaseRef = resourceBase;
        audioManager = createStoryAudioManager({ resourceBase });
        effectsManager = createStoryEffectsManager({
            storyPixiRoot,
            bgContainer: storyBgContainer,
            pixiBackContainer: storyCharaBackFxContainer,
            pixiFrontContainer: storyCharaFrontFxContainer,
            turnEffectEl: dom.turnEffectLayer,
            flashEffectEl: dom.flashLayer,
            resourceBase,
            onFrameEventAudio: (kind, name) => {
                if (!audioManager || stopped) return;
                if (kind === 'se') audioManager.playSe(name).catch(() => {});
                else if (kind === 'bgm') audioManager.playBgm(name).catch(() => {});
                else if (kind === 'surround') audioManager.playSurround(name).catch(() => {});
            }
        });

        for (let partIdx = startPartIdx; partIdx < ids.length; partIdx++) {
            currentPartIdx = partIdx;
            if (stopped || signal.aborted) break;
            if (partIdx > startPartIdx) {
                await audioManager.stopAll({ fadeMs: 120 });
                await stopUsmMovie({ fadeMs: 0 });
            }
            const storyId = ids[partIdx];
            partController = new AbortController();
            const partSignal = partController.signal;

            // Show native Loading screen (fade menu to black first on initial UI launch,
            // instant on black between parts or direct URL entry).
            const shouldFadeBackdrop = partIdx === startPartIdx && !meta?.fromUrl;
            await showStoryLoading({ fadeBackdrop: shouldFadeBackdrop, fadeMs: 500 });
            if (stopped || signal.aborted) break;

            // Hide underlying SPA menu + Cocos BG/world while Story Player owns the viewport
            suspendUnderlyingScene();

            const bundle = await preloadStory(storyId, {
                signal,
                onStorySource: ({ storySource }) => {
                    if (storySource !== 'en-download' && storySource !== 'scene0-exedra') {
                        lastShownCredits = '';
                        setStoryLoadingCredits('');
                        return;
                    }
                    const creditsPartIdx = partIdx;
                    ensureStoryCreditsLoaded().then(() => {
                        if (stopped || signal.aborted || partSignal.aborted || currentPartIdx !== creditsPartIdx) return;
                        const credits = getStoryCredits(storyId);
                        if (!credits) {
                            lastShownCredits = '';
                            setStoryLoadingCredits('');
                            return;
                        }
                        if (credits === lastShownCredits) {
                            setStoryLoadingCredits('');
                            return;
                        }
                        setStoryLoadingCredits(credits, {
                            onShown: () => {
                                if (currentPartIdx === creditsPartIdx) {
                                    lastShownCredits = credits;
                                }
                            }
                        });
                    });
                },
                prevAssets: currentBundle?.assets || null,
                inlineJson: (partIdx === 0 && meta?.inlineStoryJson) ? meta.inlineStoryJson : null
            });
            if (currentBundle?.assets) {
                cacheStoryAssets(currentBundle.storyId, currentBundle.assets);
            }
            currentBundle = bundle;
            if (stopped || signal.aborted) break;
            if (bundle.manifest?.movies?.length > 0) {
                resolveMovieBase().catch(() => {});
            }

            const isJpStory = (bundle.storySource === 'override' || bundle.storySource === 'local')
                ? isJpStoryByNametags(bundle.json)
                : (bundle.storySource !== 'en-download' && bundle.storySource !== 'scene0-exedra');
            currentPartStoryId = storyId;
            currentPartIsJpNative = isJpStory;
            currentJpJson = jpJsonCache.get(storyId) || null;
            currentLiveTextContext = null;
            currentTurnVoices = [];
            if (useJpText && !isJpStory && !currentJpJson) {
                try {
                    const json = await fetchJpStoryJson(resourceBase, storyId, signal);
                    currentJpJson = json;
                    jpJsonCache.set(storyId, json);
                    if (json) {
                        preloadJpStoryFonts({ json }).catch(() => {});
                    }
                } catch {
                    jpJsonCache.set(storyId, null);
                }
            }
            dom.overlay.classList.toggle('story-jp-font', isJpStory || (useJpText && Boolean(currentJpJson)));
            if (isJpStory) {
                await preloadJpStoryFonts(bundle);
                if (stopped || signal.aborted) break;
            }
            audioManager.setPartAssets(bundle.assets);
            effectsManager.setPartAssets(bundle.assets);
            console.info(`[story-player] Loaded part ${partIdx + 1}/${ids.length}: ${storyId}`, bundle.stats);

            // Mount PIXI containers & DOM stage behind the Loading screen on first part
            if (!dom.overlay.parentNode) {
                if (window.cameraContainer) {
                    const mask = window.cameraContainer.mask;
                    const maskIdx = mask && mask.parent === window.cameraContainer
                        ? window.cameraContainer.getChildIndex(mask)
                        : -1;
                    if (maskIdx >= 0) {
                        window.cameraContainer.addChildAt(storyPixiRoot, maskIdx);
                    } else {
                        window.cameraContainer.addChild(storyPixiRoot);
                    }
                }
                syncStageBounds(dom.overlay, [dom.stage, dom.narrationStage, dom.frontItemStage, dom.curtainLogoStage, dom.selectStage, dom.hudStage, dom.logStage, dom.pauseStage, dom.inputStage, dom.tapLayer]);
                syncPixiContainers();
                document.body.appendChild(dom.overlay);
                window.addEventListener('mrv2:viewportChange', syncHandler);
                window.addEventListener('resize', syncHandler);
                dom.overlay.addEventListener('pointerdown', onOverlayPointerDown);
                dom.overlay.addEventListener('pointerup', onResumeAudio, true);
                dom.overlay.addEventListener('touchstart', onOverlayTouchStart, { passive: true });
                dom.overlay.addEventListener('touchmove', onOverlayTouchMove, { passive: true });
                dom.overlay.addEventListener('touchend', onOverlayTouchEnd);
                dom.overlay.addEventListener('touchcancel', onOverlayTouchCancel, { passive: true });
                dom.overlay.addEventListener('touchend', onResumeAudio, true);
                dom.overlay.addEventListener('click', onResumeAudio, true);
                dom.overlay.addEventListener('click', onOverlayClick);
                dom.overlay.addEventListener('contextmenu', onOverlayContextMenu);
                dom.overlay.addEventListener('wheel', onOverlayWheel, { passive: true });
                window.addEventListener('keydown', onKeyDown, true);
                window.addEventListener('keyup', onKeyUp, true);
                window.addEventListener('blur', onWindowBlur);
                gamepadRaf = requestAnimationFrame(pollGamepad);
                document.addEventListener('visibilitychange', onVisibilityResume);
                document.addEventListener('resume', onResumeAudio);
                window.addEventListener('pageshow', onResumeAudio);
                window.addEventListener('focus', onResumeAudio);
            }

            // Reset stage state cleanly for this part
            activeChapterHandle = null;
            selectOpen = false;
            dom.selectOverlay.classList.remove('visible');
            dom.selectOverlay.textContent = '';
            clearPixiBg(storyBgContainer, bgState);
            charaManager.clearAll();
            itemManager.clearAll();
            effectsManager.clearAll();
            hideDialogue(dom);
            hideAvDialogue(dom);
            hideNarrationLayer(dom, { instant: true });
            hideFnarrationLayer(dom, { instant: true });
            dom.curtain.classList.remove('white', 'roll-mode');
            dom.curtain.style.clipPath = '';
            dom.curtain.style.transform = '';
            clearCurtainLogos(dom);
            dom.curtain.style.transitionDuration = '0ms';
            dom.curtain.style.opacity = '1';
            dom.hudStage.style.visibility = 'hidden';

            if (partIdx === startPartIdx) {
                // Fade out any underlying menu BGM as Loading finishes so it doesn't bleed into the story
                await stopBgm({ fadeMs: 220 }).catch(() => {});
            }
            await hideStoryLoading({ instant: true });
            if (stopped || signal.aborted || partSignal.aborted) continue;

            // Brief black screen between LoadingScreen exit and StoryView::preloadFinished()
            await waitMs(120, partSignal);
            if (stopped || signal.aborted || partSignal.aborted) continue;
            dom.hudStage.style.visibility = '';

            let currentGroupKey = (partIdx === startPartIdx && typeof meta?.startGroup === 'string' && getStoryGroup(bundle.json, meta.startGroup).length > 0)
                ? meta.startGroup
                : 'group_1';
            currentBookmarkGroupKey = currentGroupKey;
            let turns = getStoryGroup(bundle.json, currentGroupKey);
            const skipTransitionMap = new Map();
            if (Array.isArray(bundle.json?.skipTransitionList)) {
                for (const st of bundle.json.skipTransitionList) {
                    if (!st || typeof st !== 'object' || !st.from) continue;
                    skipTransitionMap.set(String(st.from), {
                        to: st.to ? String(st.to) : '',
                        canSkip: st.canSkip !== false
                    });
                }
            }
            const updateSkipButtonState = () => {
                const trans = skipTransitionMap.get(currentGroupKey);
                dom.skipBtn.classList.toggle('disabled', Boolean(trans && trans.canSkip === false));
            };
            updateSkipButtonState();

            let pendingSkipGroup = null;
            let pendingJumpTarget = null;
            let activeGroupController = new AbortController();
            const onPartAbortForGroup = () => activeGroupController.abort();
            partSignal.addEventListener('abort', onPartAbortForGroup);

            jumpToTurnFn = (targetGroupKey, targetTurnIdx, logIdx = -1) => {
                if (stopped || signal.aborted || partSignal.aborted) return;
                const targetTurns = getStoryGroup(bundle.json, targetGroupKey);
                if (!targetTurns || targetTurnIdx < 0 || targetTurnIdx >= targetTurns.length) return;
                stopFastForward();
                clearAutoTimer();
                if (logOpen) closeLogModal();
                if (pauseOpen) closePauseModal();
                pendingJumpTarget = { groupKey: targetGroupKey, turnIdx: targetTurnIdx, logIdx };
                activeGroupController.abort();
                stopActivePresentation({ fadeMs: 40, resolveAutoTurnSkip: true });
            };

            skipHandlerFn = () => {
                const trans = skipTransitionMap.get(currentGroupKey);
                if (trans && trans.canSkip === false) return;
                clearAutoTimer();
                if (logOpen) closeLogModal();
                if (pauseOpen) closePauseModal();
                if (trans && trans.to && getStoryGroup(bundle.json, trans.to).length > 0) {
                    pendingSkipGroup = trans.to;
                    activeGroupController.abort();
                } else {
                    partController.abort();
                }
                stopActivePresentation({ fadeMs: 80, resolveAutoTurnSkip: true });
            };

            const names = { left: '', right: '', center: '' };
            const avNames = { left: '', right: '', center: '' };
            let textAvColor = '255255255';
            let textAvColorRGB = null;
            let nameAvColor = '';
            let nameAvColorRGB = '';
            let narrationLogName = '';
            let fnarrationLogName = '';

            let narrationActive = false;
            let narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
            let narrationAnchor = 'center';
            let narrationFontSize = null;
            let narrationLineSpace = null;
            let narrationLineMargin = null;
            let narrationHAlignment = 'center';
            let narrationPosX = 0;

            const fnarrationState = createDefaultFnarrationState();
            const resetFnarrationState = () => Object.assign(fnarrationState, createDefaultFnarrationState());

            const handleInlineDirective = (d) => {
                if (!d || stopped || signal.aborted || partSignal.aborted) return;
                const tag = d.tag;
                const val = d.value;
                if (tag === 'se') audioManager?.playSe(val).catch(() => {});
                else if (tag === 'surround') audioManager?.playSurround(val).catch(() => {});
                else if (tag === 'jingle') audioManager?.playJingle(val).catch(() => {});
                else if (tag === 'bgm') audioManager?.playBgm(val).catch(() => {});
                else if (tag === 'voice') audioManager?.playVoice({ kind: 'voice', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefull') audioManager?.playVoice({ kind: 'voiceFull', name: val, isAutoStop: false }).catch(() => {});
                else if (tag === 'voicefullauto') audioManager?.playVoice({ kind: 'voiceFull', name: val, isAutoStop: true }).catch(() => {});
                else if (tag === 'voicestop' || tag === 'voicefullstop') audioManager?.stopVoiceByKey(val);
                else if (tag === 'flasheffect') effectsManager?.playFlashEffect(val);
                else if (tag === 'bgeffect') effectsManager?.playBgEffect(val);
                else if (tag === 'turneffect') effectsManager?.setTurnEffect(val, { signal: partSignal }).catch(() => {});
                else if (tag === 'chara' || tag === 'live2dname') {
                    charaManager.applyInlineCharaDirective(val, {
                        matchByLive2dName: tag === 'live2dname',
                        onPlayVoice: (actorKey, voicePath) => {
                            audioManager?.playVoice({
                                kind: 'voiceFull',
                                name: voicePath,
                                isAutoStop: false,
                                actorKey
                            }).catch(() => {});
                        }
                    });
                }
            };

            const resolveSpeakerName = (raw) => {
                const s = String(raw || '');
                if (s === 'userName') return getPlayerName();
                return s.replace(/\[userName\]/gi, () => getPlayerName());
            };

            let i = 0;
            const requestedStartTurn = partIdx === startPartIdx ? Math.max(0, Math.floor(Number(meta?.startTurn) || 0)) : 0;
            if (requestedStartTurn > 0 && requestedStartTurn < turns.length) {
                let lastBg = '';
                let lastBgm = '';
                for (let k = 0; k < requestedStartTurn; k++) {
                    const pt = turns[k];
                    if (!pt || typeof pt !== 'object') continue;
                    const ptBg = (pt.bg !== undefined && pt.bg !== '') ? pt.bg : pt.questBg;
                    if (ptBg !== undefined && ptBg !== '') lastBg = String(ptBg);
                    if (pt.bgmFadeOut != null && Number(pt.bgmFadeOut) > 0) lastBgm = '';
                    if (pt.bgm !== undefined && String(pt.bgm).trim() !== '') lastBgm = String(pt.bgm);
                    if (pt.nameLeft !== undefined) names.left = resolveSpeakerName(pt.nameLeft);
                    if (pt.nameRight !== undefined) names.right = resolveSpeakerName(pt.nameRight);
                    if (pt.nameCenter !== undefined) names.center = resolveSpeakerName(pt.nameCenter);
                    if (pt.nameAvLeft !== undefined) avNames.left = resolveSpeakerName(pt.nameAvLeft);
                    if (pt.nameAvRight !== undefined) avNames.right = resolveSpeakerName(pt.nameAvRight);
                    if (pt.nameAvCenter !== undefined) avNames.center = resolveSpeakerName(pt.nameAvCenter);
                }
                if (lastBg) {
                    await applyPixiBackground(storyBgContainer, bgState, lastBg, bundle.assets, resourceBase, {
                        crossfade: false,
                        signal: partSignal
                    });
                }
                if (lastBgm && lastBgm.toLowerCase() !== 'stop') {
                    audioManager.playBgm(lastBgm).catch(() => {});
                }
                if (!turns[requestedStartTurn]?.turnChangeOut && !turns[requestedStartTurn]?.questTurnChangeOut) {
                    dom.curtain.style.transition = 'none';
                    dom.curtain.style.opacity = '0';
                }
                i = requestedStartTurn;
            }
            const applyPendingJump = async () => {
                const target = pendingJumpTarget;
                pendingJumpTarget = null;
                if (!target || stopped || signal.aborted || partSignal.aborted) return;
                const nextTurns = getStoryGroup(bundle.json, target.groupKey);
                if (!nextTurns || target.turnIdx < 0 || target.turnIdx >= nextTurns.length) return;

                activeGroupController = new AbortController();
                currentGroupKey = target.groupKey;
                turns = nextTurns;
                updateSkipButtonState();

                if (Number.isInteger(target.logIdx) && target.logIdx >= 0 && target.logIdx <= storyLog.length) {
                    storyLog.length = target.logIdx;
                }

                hideDialogue(dom);
                hideAvDialogue(dom);
                hideNarrationLayer(dom, { instant: true });
                hideFnarrationLayer(dom, { instant: true });
                charaManager.clearAll();
                itemManager.clearAll();
                effectsManager.clearAll();
                narrationActive = false;
                narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
                narrationAnchor = 'center';
                narrationFontSize = null;
                narrationLineSpace = null;
                narrationLineMargin = null;
                narrationHAlignment = 'center';
                narrationPosX = 0;
                resetFnarrationState();
                names.left = '';
                names.right = '';
                names.center = '';
                avNames.left = '';
                avNames.right = '';
                avNames.center = '';
                textAvColor = '255255255';
                textAvColorRGB = null;
                nameAvColor = '';
                nameAvColorRGB = '';
                narrationLogName = '';
                fnarrationLogName = '';
                currentLiveTextContext = null;
                currentTurnVoices = [];
                dom.curtain.classList.remove('white', 'roll-mode');
                dom.curtain.style.clipPath = '';
                dom.curtain.style.transform = '';
                clearCurtainLogos(dom);
                // Keep the black curtain closed while reconstructing scene/BG/narration layers
                // so a white BG (e.g. Ch. 1 turn 0) never flashes before narrationBg/cover paint.
                dom.curtain.style.transitionDuration = '0ms';
                dom.curtain.style.opacity = '1';
                void dom.curtain.offsetWidth;

                let lastBg = '';
                let lastBgm = '';
                let lastTurnEffect = '';
                let lastNarrationBg = '';
                const activeCharaMap = new Map();

                for (let k = 0; k < target.turnIdx; k++) {
                    const pt = turns[k];
                    if (!pt || typeof pt !== 'object') continue;
                    const ptBg = (pt.bg !== undefined && pt.bg !== '') ? pt.bg : pt.questBg;
                    if (ptBg !== undefined && ptBg !== '') lastBg = String(ptBg);
                    if (pt.bgmFadeOut != null && Number(pt.bgmFadeOut) > 0) lastBgm = '';
                    if (pt.bgm !== undefined && String(pt.bgm).trim() !== '') lastBgm = String(pt.bgm);
                    if (pt.turnEffect !== undefined) {
                        const te = String(pt.turnEffect).trim();
                        lastTurnEffect = te.toLowerCase() === 'stop' ? '' : te;
                    }
                    if (pt.nameLeft !== undefined) names.left = resolveSpeakerName(pt.nameLeft);
                    if (pt.nameRight !== undefined) names.right = resolveSpeakerName(pt.nameRight);
                    if (pt.nameCenter !== undefined) names.center = resolveSpeakerName(pt.nameCenter);
                    if (pt.nameAvLeft !== undefined) avNames.left = resolveSpeakerName(pt.nameAvLeft);
                    if (pt.nameAvRight !== undefined) avNames.right = resolveSpeakerName(pt.nameAvRight);
                    if (pt.nameAvCenter !== undefined) avNames.center = resolveSpeakerName(pt.nameAvCenter);
                    if (pt.textAvColor !== undefined) {
                        textAvColor = String(pt.textAvColor || '255255255');
                        textAvColorRGB = null;
                    }
                    if (pt.textAvColorRGB !== undefined) {
                        textAvColorRGB = String(pt.textAvColorRGB || '');
                        textAvColor = '';
                    }
                    if (pt.nameAvColor !== undefined) {
                        nameAvColor = String(pt.nameAvColor || '');
                        nameAvColorRGB = '';
                    }
                    if (pt.nameAvColorRGB !== undefined) {
                        nameAvColorRGB = String(pt.nameAvColorRGB || '');
                        nameAvColor = '';
                    }
                    if (pt.nameNarration !== undefined) narrationLogName = resolveSpeakerName(pt.nameNarration);
                    if (pt.nameFnarration !== undefined) fnarrationLogName = resolveSpeakerName(pt.nameFnarration);

                    if (pt.narrationAnchor !== undefined) {
                        narrationAnchor = String(pt.narrationAnchor || 'center');
                        if (narrationAnchor === 'bottom') {
                            narrationCoverOpacity = 100;
                            narrationFontSize = 27;
                            narrationLineSpace = 13;
                            narrationLineMargin = 14;
                        }
                    }
                    if (pt.narrationCoverOpacity !== undefined) narrationCoverOpacity = Number(pt.narrationCoverOpacity);
                    if (pt.narrationFontSize !== undefined) {
                        const fs = Number(pt.narrationFontSize);
                        narrationFontSize = Number.isFinite(fs) ? fs : null;
                    }
                    if (pt.narrationLineSpace !== undefined) narrationLineSpace = Number(pt.narrationLineSpace);
                    if (pt.narrationLineMargin !== undefined) narrationLineMargin = Number(pt.narrationLineMargin);
                    if (pt.narrationHAlignment !== undefined) narrationHAlignment = String(pt.narrationHAlignment || 'center');
                    if (pt.narrationPosX !== undefined) narrationPosX = Number(pt.narrationPosX) || 0;
                    if (pt.narrationBg !== undefined) lastNarrationBg = String(pt.narrationBg || '');
                    if (pt.narrationEffect === 'in' || pt.narration !== undefined || pt.progressNarration !== undefined) {
                        narrationActive = true;
                    }
                    if (pt.narrationEffect === 'out') {
                        narrationActive = false;
                        lastNarrationBg = '';
                        narrationLogName = '';
                        narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
                        narrationAnchor = 'center';
                        narrationFontSize = null;
                        narrationLineSpace = null;
                        narrationLineMargin = null;
                        narrationHAlignment = 'center';
                        narrationPosX = 0;
                    }

                    if (pt.FnarrationAnchor !== undefined) fnarrationState.anchor = String(pt.FnarrationAnchor || 'center');
                    if (pt.FnarrationCoverColor !== undefined) fnarrationState.coverColor = String(pt.FnarrationCoverColor || 'textBlack');
                    if (pt.FnarrationCoverOpacity !== undefined) fnarrationState.coverOpacity = Number(pt.FnarrationCoverOpacity);
                    if (pt.FnarrationCoverBg !== undefined) fnarrationState.coverBg = String(pt.FnarrationCoverBg || '');
                    if (pt.FnarrationFontSize !== undefined) fnarrationState.fontSize = Number(pt.FnarrationFontSize) || 22;
                    if (pt.FnarrationWidth !== undefined) fnarrationState.width = Number(pt.FnarrationWidth) || 0;
                    if (pt.FnarrationHeight !== undefined) fnarrationState.height = Number(pt.FnarrationHeight) || 0;
                    if (pt.FnarrationX !== undefined) fnarrationState.x = Number(pt.FnarrationX) || 0;
                    if (pt.FnarrationY !== undefined) fnarrationState.y = Number(pt.FnarrationY) || 0;
                    if (pt.FnarrationPosX !== undefined) fnarrationState.posX = Number(pt.FnarrationPosX) || 0;
                    if (pt.FnarrationHAlignment !== undefined) fnarrationState.hAlignment = String(pt.FnarrationHAlignment || 'center').toLowerCase();
                    if (pt.FnarrationLineSpace !== undefined) fnarrationState.lineSpace = Number(pt.FnarrationLineSpace);
                    if (pt.FnarrationLineMargin !== undefined) fnarrationState.lineMargin = Number(pt.FnarrationLineMargin);
                    if (pt.FnarrationTextColor !== undefined) {
                        fnarrationState.textColor = String(pt.FnarrationTextColor || 'textWhite');
                        fnarrationState.textColorRGB = null;
                    }
                    if (pt.FnarrationTextColorRGB !== undefined) {
                        fnarrationState.textColorRGB = String(pt.FnarrationTextColorRGB || '');
                        fnarrationState.textColor = '';
                    }
                    if (pt.FnarrationOutlineColor !== undefined) fnarrationState.outlineColor = String(pt.FnarrationOutlineColor || 'textBlack');
                    if (pt.FnarrationOutlineWeight !== undefined) fnarrationState.outlineWeight = Number(pt.FnarrationOutlineWeight);
                    if (pt.FnarrationEffect === 'in' || pt.Fnarration !== undefined || pt.progressFnarration !== undefined) {
                        fnarrationState.active = true;
                    }
                    if (pt.FnarrationEffect === 'out') {
                        resetFnarrationState();
                        fnarrationLogName = '';
                    }

                    if (pt.turnChangeIn || pt.questTurnChangeIn) {
                        activeCharaMap.clear();
                    }
                    if (Array.isArray(pt.chara)) {
                        for (const ch of pt.chara) {
                            if (!ch || typeof ch !== 'object') continue;
                            const key = ch.id != null ? String(ch.id) : (ch.pos != null ? `pos:${ch.pos}` : '');
                            if (!key) continue;
                            const eff = String(ch.effect || '').toLowerCase();
                            if (eff === 'fadeout' || Number(ch.motion) === 300) {
                                activeCharaMap.delete(key);
                            } else {
                                const prev = activeCharaMap.get(key) || {};
                                const merged = { ...prev, ...ch };
                                delete merged.effect;
                                delete merged.voice;
                                delete merged.voiceFull;
                                delete merged.voiceFullAuto;
                                activeCharaMap.set(key, merged);
                            }
                        }
                    }
                }

                const targetTurn = turns[target.turnIdx];
                if (narrationActive) {
                    if (lastNarrationBg) {
                        setNarrationBg(dom, lastNarrationBg, bundle.assets, resourceBase, { instant: true });
                    }
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        hAlign: narrationHAlignment,
                        posX: narrationPosX,
                        lineMargin: narrationLineMargin,
                        lineCount: 3,
                        progressMode: false,
                        instant: true
                    });
                }
                if (fnarrationState.active) {
                    showFnarrationLayer(dom, fnarrationState, bundle.assets, resourceBase, {
                        progressMode: false,
                        instant: true
                    });
                }
                const targetEntersWhiteNarration = targetTurn?.narrationEffect === 'in'
                    && String(targetTurn?.bg ?? targetTurn?.questBg ?? '').trim().toLowerCase() === 'white';
                const targetHasCurtainOut = Boolean(targetTurn?.turnChangeOut || targetTurn?.questTurnChangeOut);
                if (lastBg && !targetEntersWhiteNarration) {
                    await applyPixiBackground(storyBgContainer, bgState, lastBg, bundle.assets, resourceBase, {
                        crossfade: false,
                        signal: partSignal
                    });
                } else {
                    clearPixiBg(storyBgContainer, bgState);
                }
                if (lastBgm && lastBgm.toLowerCase() !== 'stop') {
                    audioManager.playBgm(lastBgm).catch(() => {});
                } else {
                    audioManager.stopBgm({ fadeMs: 60 }).catch(() => {});
                }
                if (lastTurnEffect) {
                    effectsManager.setTurnEffect(lastTurnEffect, { signal: partSignal }).catch(() => {});
                }
                if (activeCharaMap.size > 0) {
                    await charaManager.applyTurnChara(Array.from(activeCharaMap.values()), bundle.assets, resourceBase, {
                        isBehindCurtain: true,
                        signal: partSignal
                    });
                }
                if (!targetHasCurtainOut) {
                    dom.curtain.style.transitionDuration = '0ms';
                    dom.curtain.style.opacity = '0';
                    void dom.curtain.offsetWidth;
                }
                i = target.turnIdx;
            };

            const applyPendingSkipIfNeeded = () => {
                if (pendingJumpTarget) return true;
                if (!pendingSkipGroup || stopped || signal.aborted || partSignal.aborted) return false;
                const nextGroup = pendingSkipGroup;
                pendingSkipGroup = null;
                const nextTurns = getStoryGroup(bundle.json, nextGroup);
                if (nextTurns.length === 0) return false;
                activeGroupController = new AbortController();
                currentGroupKey = nextGroup;
                turns = nextTurns;
                i = 0;
                updateSkipButtonState();
                hideDialogue(dom);
                hideAvDialogue(dom);
                hideNarrationLayer(dom, { instant: true });
                hideFnarrationLayer(dom, { instant: true });
                charaManager.clearAll();
                itemManager.clearAll();
                effectsManager.clearAll();
                narrationActive = false;
                resetFnarrationState();
                narrationLogName = '';
                fnarrationLogName = '';
                dom.curtain.classList.remove('white', 'roll-mode');
                dom.curtain.style.clipPath = '';
                dom.curtain.style.transform = '';
                clearCurtainLogos(dom);
                dom.curtain.style.transitionDuration = '0ms';
                dom.curtain.style.opacity = '0';
                return true;
            };
            while (i < turns.length) {
                if (pendingJumpTarget) {
                    await applyPendingJump();
                    continue;
                }
                if (applyPendingSkipIfNeeded()) continue;
                if (stopped || signal.aborted || partSignal.aborted) break;
                const turnSignal = activeGroupController.signal;
                currentTurnIdx = i;
                currentBookmarkGroupKey = currentGroupKey;
                const turn = turns[i++];
                if (!turn || Array.isArray(turn) || typeof turn !== 'object') continue;

                if (turn.changeGroup && typeof turn.changeGroup === 'string') {
                    const nextTurns = getStoryGroup(bundle.json, turn.changeGroup);
                    if (nextTurns.length > 0) {
                        currentGroupKey = turn.changeGroup;
                        turns = nextTurns;
                        i = 0;
                        updateSkipButtonState();
                        continue;
                    }
                }

                // Stop auto-stop voices from previous turn and any explicit stop cues right at turn boundary.
                // Non-auto voice/voiceFull must NOT be stopped here or on turnChangeIn: they run until
                // voiceStop/voiceFullStop, same-actor replacement, or part end (000001-1 Turns 4-7 trail
                // past turnChangeIn until Turn 7's voiceStop).
                audioManager.stopAutoVoices();
                if (turn.voiceStop) audioManager.stopVoiceByKey(turn.voiceStop);
                if (turn.voiceFullStop) audioManager.stopVoiceByKey(turn.voiceFullStop);
                if (Array.isArray(turn.chara)) {
                    for (const ch of turn.chara) {
                        if (!ch || typeof ch !== 'object') continue;
                        if (ch.voiceStop) audioManager.stopVoiceByKey(ch.voiceStop);
                        if (ch.voiceFullStop) audioManager.stopVoiceByKey(ch.voiceFullStop);
                    }
                }

                const skippableAutoTurn = Number(turn.enableSkipAutoTurn) === 1;
                const turnChangeIn = turn.turnChangeIn || turn.questTurnChangeIn || '';
                const turnChangeOut = turn.turnChangeOut || turn.questTurnChangeOut || '';
                const turnBg = (turn.bg !== undefined && turn.bg !== '')
                    ? turn.bg
                    : (turn.questBg !== undefined && turn.questBg !== '' ? turn.questBg : '');

                // 1. autoTurnFirst: starts a non-blocking countdown at turn start (StoryDelayUnit::onAutoTurnFirst)
                // running concurrently with turnChangeOut / item actions / dialogue and auto-advancing once expired.
                const hasAutoTurnFirst = turn.autoTurnFirst != null && Number.isFinite(Number(turn.autoTurnFirst));
                const autoTurnFirstDeadline = hasAutoTurnFirst
                    ? performance.now() + Math.max(0, Number(turn.autoTurnFirst)) * 1000
                    : null;

                // 2. Native CommandPriority order: se (0x4a) and bgmFadeOut (0x48) execute BEFORE
                // turnChangeIn (0x44), so transition SEs (e.g. 7208_wander_into on whiteIn) play
                // as the curtain closes rather than after it finishes closing.
                if (turn.se !== undefined) {
                    audioManager.playSe(turn.se).catch(() => {});
                }
                if (turn.bgmFadeOut != null && Number(turn.bgmFadeOut) > 0) {
                    audioManager.fadeOutBgm(Number(turn.bgmFadeOut));
                }

                // 2b. turnChangeIn / questTurnChangeIn (curtain closes over previous scene BEFORE swapping BG/chara/text)
                const curtainClosed = Boolean(turnChangeIn);
                if (turnChangeIn) {
                    await runCurtainTransition(dom, turnChangeIn, turn.turnChangeInTime, 'in', {
                        assets: bundle.assets,
                        resourceBase,
                        effectsManager,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    // Closing the curtain always clears previous dialogue, characters & items behind it
                    // (new-scene items on the same turn are applied afterwards in Step 3; armatures persist)
                    hideDialogue(dom);
                    hideAvDialogue(dom);
                    charaManager.clearAll();
                    itemManager.clearAll();
                }

                // Dispatch turn-level BGM, surround, and jingle (priority 0xc/0xb, after turnChangeIn)
                if (turn.bgm !== undefined) {
                    audioManager.playBgm(turn.bgm).catch(() => {});
                }
                if (turn.surround !== undefined) {
                    audioManager.playSurround(turn.surround).catch(() => {});
                }
                if (turn.jingle !== undefined) {
                    audioManager.playJingle(turn.jingle).catch(() => {});
                }

                // 3. Apply persistent state & visual updates
                if (turn.nameLeft !== undefined) names.left = resolveSpeakerName(turn.nameLeft);
                if (turn.nameRight !== undefined) names.right = resolveSpeakerName(turn.nameRight);
                if (turn.nameCenter !== undefined) names.center = resolveSpeakerName(turn.nameCenter);

                if (turn.nameAvLeft !== undefined) avNames.left = resolveSpeakerName(turn.nameAvLeft);
                if (turn.nameAvRight !== undefined) avNames.right = resolveSpeakerName(turn.nameAvRight);
                if (turn.nameAvCenter !== undefined) avNames.center = resolveSpeakerName(turn.nameAvCenter);
                if (turn.textAvColor !== undefined) {
                    textAvColor = String(turn.textAvColor || '');
                    textAvColorRGB = '';
                    nameAvColor = '';
                    nameAvColorRGB = '';
                }
                if (turn.textAvColorRGB !== undefined) {
                    textAvColorRGB = String(turn.textAvColorRGB || '');
                    textAvColor = '';
                    nameAvColor = '';
                    nameAvColorRGB = '';
                }
                if (turn.nameAvColor !== undefined) {
                    nameAvColor = String(turn.nameAvColor || '');
                    nameAvColorRGB = '';
                }
                if (turn.nameAvColorRGB !== undefined) {
                    nameAvColorRGB = String(turn.nameAvColorRGB || '');
                    nameAvColor = '';
                }
                if (turn.nameNarration !== undefined) narrationLogName = resolveSpeakerName(turn.nameNarration);
                if (turn.nameFnarration !== undefined) fnarrationLogName = resolveSpeakerName(turn.nameFnarration);

                if (turn.narrationAnchor !== undefined) {
                    narrationAnchor = String(turn.narrationAnchor || 'center');
                    if (narrationAnchor === 'bottom') {
                        // Native StoryNarrationUnit::onNarrationAnchor("bottom") sets these defaults
                        // before any explicit per-turn overrides.
                        narrationCoverOpacity = 100;
                        narrationFontSize = 27;
                        narrationLineSpace = 13;
                        narrationLineMargin = 14;
                    }
                }
                if (turn.narrationCoverOpacity !== undefined) {
                    narrationCoverOpacity = Number(turn.narrationCoverOpacity);
                }
                if (turn.narrationFontSize !== undefined) {
                    const fs = Number(turn.narrationFontSize);
                    narrationFontSize = Number.isFinite(fs) ? fs : null;
                }
                if (turn.narrationLineSpace !== undefined) {
                    narrationLineSpace = Number(turn.narrationLineSpace);
                }
                if (turn.narrationLineMargin !== undefined) {
                    narrationLineMargin = Number(turn.narrationLineMargin);
                }
                if (turn.narrationHAlignment !== undefined) {
                    narrationHAlignment = String(turn.narrationHAlignment || 'center');
                }
                if (turn.narrationPosX !== undefined) {
                    narrationPosX = Number(turn.narrationPosX) || 0;
                }

                if (turn.FnarrationAnchor !== undefined) fnarrationState.anchor = String(turn.FnarrationAnchor || 'center');
                if (turn.FnarrationCoverColor !== undefined) fnarrationState.coverColor = String(turn.FnarrationCoverColor || 'textBlack');
                if (turn.FnarrationCoverOpacity !== undefined) fnarrationState.coverOpacity = Number(turn.FnarrationCoverOpacity);
                if (turn.FnarrationCoverBg !== undefined) fnarrationState.coverBg = String(turn.FnarrationCoverBg || '');
                if (turn.FnarrationFontSize !== undefined) fnarrationState.fontSize = Number(turn.FnarrationFontSize) || 22;
                if (turn.FnarrationWidth !== undefined) fnarrationState.width = Number(turn.FnarrationWidth) || 0;
                if (turn.FnarrationHeight !== undefined) fnarrationState.height = Number(turn.FnarrationHeight) || 0;
                if (turn.FnarrationX !== undefined) fnarrationState.x = Number(turn.FnarrationX) || 0;
                if (turn.FnarrationY !== undefined) fnarrationState.y = Number(turn.FnarrationY) || 0;
                if (turn.FnarrationPosX !== undefined) fnarrationState.posX = Number(turn.FnarrationPosX) || 0;
                if (turn.FnarrationHAlignment !== undefined) fnarrationState.hAlignment = String(turn.FnarrationHAlignment || 'center').toLowerCase();
                if (turn.FnarrationLineSpace !== undefined) fnarrationState.lineSpace = Number(turn.FnarrationLineSpace);
                if (turn.FnarrationLineMargin !== undefined) fnarrationState.lineMargin = Number(turn.FnarrationLineMargin);
                if (turn.FnarrationTextColor !== undefined) {
                    fnarrationState.textColor = String(turn.FnarrationTextColor || 'textWhite');
                    fnarrationState.textColorRGB = null;
                }
                if (turn.FnarrationTextColorRGB !== undefined) {
                    fnarrationState.textColorRGB = String(turn.FnarrationTextColorRGB || '');
                    fnarrationState.textColor = '';
                }
                if (turn.FnarrationOutlineColor !== undefined) fnarrationState.outlineColor = String(turn.FnarrationOutlineColor || 'textBlack');
                if (turn.FnarrationOutlineWeight !== undefined) fnarrationState.outlineWeight = Number(turn.FnarrationOutlineWeight);

                if (turn.textClear === 1) {
                    hideDialogue(dom);
                }
                if (turn.textAvClear === 1) {
                    hideAvDialogue(dom);
                }

                if (turn.deleteArmatureList) {
                    effectsManager.deleteArmatureList(turn.deleteArmatureList);
                }
                if (turn.chapterOut) {
                    await effectsManager.playChapterOut({ signal: partSignal });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const narrationStr = turn.narration !== undefined
                    ? String(turn.narration)
                    : (turn.progressNarration !== undefined ? String(turn.progressNarration) : null);
                const isProgressNarration = turn.progressNarration !== undefined;

                const fnarrationStr = turn.Fnarration !== undefined
                    ? String(turn.Fnarration)
                    : (turn.progressFnarration !== undefined ? String(turn.progressFnarration) : null);
                const isProgressFnarration = turn.progressFnarration !== undefined;

                if (narrationActive && turn.narrationEffect !== 'out' && dom.narrationText.childElementCount > 0 && !curtainClosed && narrationStr !== null) {
                    dom.narrationText.classList.add('fading-out');
                    await waitMs(NARRATION_TEXT_FADEOUT_MS, partSignal);
                    dom.narrationText.textContent = '';
                    dom.narrationText.classList.remove('fading-out');
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (fnarrationState.active && turn.FnarrationEffect !== 'out' && dom.fnarrationText.childElementCount > 0 && !curtainClosed && fnarrationStr !== null) {
                    dom.fnarrationText.classList.add('fading-out');
                    await waitMs(NARRATION_TEXT_FADEOUT_MS, partSignal);
                    dom.fnarrationText.textContent = '';
                    dom.fnarrationText.classList.remove('fading-out');
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const hasCurtainOut = Boolean(turnChangeOut);
                const isBehindCurtain = curtainClosed || hasCurtainOut || dom.curtain.style.opacity === '1';
                const bgChangeEff = String(turn.bgChangeEffect || '').trim();
                const isEnterWitchSpace = bgChangeEff === 'enterWitchSpace'
                    && !curtainClosed
                    && !hasCurtainOut;
                const isExitWitchSpace = bgChangeEff === 'exitWitchSpace'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;
                const isCameraPan = bgChangeEff === 'cameraPan'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;
                const willBgCrossfade = turnBg !== ''
                    && bgChangeEff === 'fade'
                    && !curtainClosed
                    && !hasCurtainOut
                    && storyBgContainer.children.length > 0;

                // If BG crossfades on this turn AND characters enter, spawn/warm them up hidden BEFORE
                // the crossfade starts so decoding doesn't hitch the BG fade, then reveal after it completes.
                let charaResult = null;
                if (willBgCrossfade && Array.isArray(turn.chara) && turn.chara.length > 0) {
                    charaResult = await charaManager.applyTurnChara(turn.chara, bundle.assets, resourceBase, {
                        isBehindCurtain,
                        deferEntrance: true,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                let didBgCrossfade = false;
                // Native StoryDataParseJson::parseTurn runs narrationBg (0x47) and
                // narrationEffect: "in" (0x38) BEFORE bg (0x31). Running them in this order
                // ensures e.g. turn 1 `bg:"white" + narrationBg:"narration" + narrationEffect:"in"`
                // fades the dark narration layer over turn 0's black screen before white BG snaps
                // underneath, avoiding a visible white flash.
                const enteringNarration = turn.narrationEffect === 'in' || (narrationStr !== null && !narrationActive);
                if (turn.narrationBg !== undefined) {
                    // Mid-narration BG swap crossfades over 0.4s (StoryNarrationUnit::setBg).
                    const useNarBgFade = !isBehindCurtain && dom.narrationBg.childElementCount > 0;
                    setNarrationBg(dom, turn.narrationBg, bundle.assets, resourceBase, {
                        crossfade: useNarBgFade,
                        instant: isBehindCurtain,
                        durationMs: useNarBgFade ? DEFAULT_FADE_MS : NARRATION_FADE_MS
                    });
                    if (useNarBgFade) {
                        didBgCrossfade = true;
                    }
                }
                const narrationLineCount = narrationStr !== null
                    ? Math.max(1, narrationStr.split('\n').length)
                    : 3;
                if (enteringNarration) {
                    narrationActive = true;
                    dom.narrationText.textContent = '';
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        hAlign: narrationHAlignment,
                        posX: narrationPosX,
                        lineMargin: narrationLineMargin,
                        lineCount: narrationLineCount,
                        progressMode: isProgressNarration,
                        instant: isBehindCurtain
                    });
                    if (!isBehindCurtain) {
                        await waitMs(NARRATION_FADE_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (narrationStr !== null && narrationActive) {
                    showNarrationLayer(dom, {
                        anchor: narrationAnchor,
                        coverOpacity: narrationCoverOpacity,
                        fontSize: narrationFontSize,
                        lineSpace: narrationLineSpace,
                        hAlign: narrationHAlignment,
                        posX: narrationPosX,
                        lineMargin: narrationLineMargin,
                        lineCount: narrationLineCount,
                        progressMode: isProgressNarration,
                        instant: false
                    });
                }

                if (turnBg !== '') {
                    if (isEnterWitchSpace) {
                        await effectsManager.playWitchSpaceTransition(
                            () => applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, { signal: turnSignal }),
                            { signal: turnSignal }
                        );
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else if (isExitWitchSpace) {
                        const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                            exitWitchSpace: true,
                            signal: turnSignal
                        });
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (bgResult?.fadePromise) {
                            await bgResult.fadePromise;
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                        }
                    } else if (isCameraPan) {
                        let newSpec = null;
                        try {
                            newSpec = await resolveBgSpec(turnBg, bundle.assets, resourceBase, turnSignal);
                        } catch (err) {
                            if (err?.name !== 'AbortError') newSpec = { kind: 'solid', color: 0x000000 };
                        }
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        const usedCocosPan = newSpec
                            ? await effectsManager.playCameraPanTransition({
                                oldSpec: bgState.currentSpec,
                                newSpec,
                                onCompleteSwap: () => applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, { crossfade: false, signal: turnSignal }),
                                signal: turnSignal
                            })
                            : false;
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (!usedCocosPan) {
                            const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                                crossfade: false,
                                cameraPan: true,
                                signal: turnSignal
                            });
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                            if (bgResult?.fadePromise) {
                                await bgResult.fadePromise;
                                if (applyPendingSkipIfNeeded()) continue;
                                if (stopped || signal.aborted || partSignal.aborted) break;
                            }
                        }
                    } else {
                        const bgResult = await applyPixiBackground(storyBgContainer, bgState, turnBg, bundle.assets, resourceBase, {
                            crossfade: willBgCrossfade,
                            cameraPan: false,
                            signal: turnSignal
                        });
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        if (willBgCrossfade && bgResult?.fadePromise) {
                            await bgResult.fadePromise;
                            if (applyPendingSkipIfNeeded()) continue;
                            if (stopped || signal.aborted || partSignal.aborted) break;
                        }
                    }
                }

                // Native StoryDataParseJson::parseTurn gives narrationEffect/FnarrationEffect "out"
                // priority 0x30 (after bg at 0x31, before turnChangeOut at 0x2e), so a same-turn bg
                // swaps behind the opaque narration layer before the narration layer fades out.
                if (turn.narrationEffect === 'out') {
                    await hideNarrationLayer(dom, { instant: isBehindCurtain, signal: turnSignal });
                    narrationActive = false;
                    narrationLogName = '';
                    narrationCoverOpacity = DEFAULT_NARRATION_COVER_OPACITY;
                    narrationAnchor = 'center';
                    narrationFontSize = null;
                    narrationLineSpace = null;
                    narrationLineMargin = null;
                    narrationHAlignment = 'center';
                    narrationPosX = 0;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (turn.FnarrationEffect === 'out') {
                    await hideFnarrationLayer(dom, { instant: isBehindCurtain, signal: turnSignal });
                    resetFnarrationState();
                    fnarrationLogName = '';
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                const willEnterNarration = !curtainClosed && enteringNarration;
                const deferItemsAfterPostReveal = !curtainClosed && (
                    hasCurtainOut ||
                    Boolean(turn.flashEffect) ||
                    willEnterNarration
                );
                let pendingItemPromise = null;
                if (Array.isArray(turn.item) && turn.item.length > 0 && !deferItemsAfterPostReveal) {
                    if (curtainClosed) {
                        await itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                            isBehindCurtain: true,
                            signal: partSignal
                        });
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else {
                        // Mid-scene item appear/hide runs concurrently with chara fadeout/appear
                        pendingItemPromise = itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                            isBehindCurtain: false,
                            signal: partSignal
                        });
                    }
                }

                let armatureWaitPromise = null;
                if (!hasCurtainOut && Array.isArray(turn.armatureList) && turn.armatureList.length > 0) {
                    const armRes = await effectsManager.applyArmatureList(turn.armatureList, bundle.assets, { signal: turnSignal });
                    armatureWaitPromise = armRes?.waitPromise || null;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.turnEffect !== undefined) {
                    await effectsManager.setTurnEffect(turn.turnEffect, {
                        instant: isBehindCurtain,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (!willBgCrossfade && Array.isArray(turn.chara) && turn.chara.length > 0) {
                    charaResult = await charaManager.applyTurnChara(turn.chara, bundle.assets, resourceBase, {
                        isBehindCurtain,
                        deferEntrance: hasCurtainOut,
                        signal: partSignal
                    });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // Check for dialogue / AV / narration / Fnarration on this turn
                let hasText = false;
                let dialoguePos = null;
                let dialogueText = null;
                let dialogueSpeaker = '';
                let avPos = null;
                let avDialogueText = null;
                let avSpeaker = '';

                if (turn.textLeft !== undefined) {
                    dialoguePos = 'left';
                    dialogueText = String(turn.textLeft);
                    dialogueSpeaker = names.left;
                } else if (turn.textRight !== undefined) {
                    dialoguePos = 'right';
                    dialogueText = String(turn.textRight);
                    dialogueSpeaker = names.right;
                } else if (turn.textCenter !== undefined) {
                    dialoguePos = 'center';
                    dialogueText = String(turn.textCenter);
                    dialogueSpeaker = names.center;
                } else if (turn.text !== undefined) {
                    dialoguePos = 'center';
                    dialogueText = String(turn.text);
                    dialogueSpeaker = names.center || names.left || names.right;
                } else if (turn.textAvLeft !== undefined) {
                    avPos = 'left';
                    avDialogueText = String(turn.textAvLeft);
                    avSpeaker = avNames.left;
                } else if (turn.textAvRight !== undefined) {
                    avPos = 'right';
                    avDialogueText = String(turn.textAvRight);
                    avSpeaker = avNames.right;
                } else if (turn.textAvCenter !== undefined) {
                    avPos = 'center';
                    avDialogueText = String(turn.textAvCenter);
                    avSpeaker = avNames.center;
                }

                const enteringFnarration = turn.FnarrationEffect === 'in' || (fnarrationStr !== null && !fnarrationState.active);
                if (enteringFnarration) {
                    fnarrationState.active = true;
                    dom.fnarrationText.textContent = '';
                    showFnarrationLayer(dom, fnarrationState, bundle.assets, resourceBase, {
                        progressMode: isProgressFnarration,
                        instant: isBehindCurtain
                    });
                    if (!isBehindCurtain) {
                        await waitMs(NARRATION_FADE_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (fnarrationStr !== null && fnarrationState.active) {
                    showFnarrationLayer(dom, fnarrationState, bundle.assets, resourceBase, {
                        progressMode: isProgressFnarration,
                        instant: false
                    });
                }

                // 4. turnChangeOut / questTurnChangeOut (curtain opens to reveal the new scene)
                if (turnChangeOut) {
                    await runCurtainTransition(dom, turnChangeOut, turn.turnChangeOutTime, 'out', {
                        assets: bundle.assets,
                        resourceBase,
                        effectsManager,
                        signal: turnSignal
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (charaResult?.hasDeferredUpdates) {
                        await charaResult.runDeferredUpdates(turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    if (charaResult?.hasDeferredEntrances) {
                        await waitMs(CHARA_POST_FADEOUT_DELAY_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                        await charaResult.runDeferredEntrances(turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    } else if (narrationStr !== null || fnarrationStr !== null) {
                        await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                } else if (willBgCrossfade && charaResult?.hasDeferredEntrances) {
                    // BG crossfade finished; wait ~200ms then fade character(s) in (~200ms) right before narration/dialogue
                    await waitMs(CHARA_POST_BG_CROSSFADE_DELAY_MS, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    await charaResult.runDeferredEntrances(turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                } else if (i === 0 && !turnChangeIn && dom.curtain.style.opacity === '1') {
                    // First turn had neither turnChangeIn nor turnChangeOut: reveal stage
                    dom.curtain.style.transitionDuration = `${DEFAULT_FADE_MS}ms`;
                    void dom.curtain.offsetWidth;
                    dom.curtain.style.opacity = '0';
                } else if (didBgCrossfade && (narrationStr !== null || fnarrationStr !== null)) {
                    // Crossfade runs concurrently (500ms); narration line 1 begins ~250ms in (matching 01:08.003 -> 01:08.271)
                    await waitMs(NARRATION_POST_FADEOUT_DELAY_MS, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // Post-reveal turn-level one-shot effects (`bgEffect`, `flashEffect`, deferred `item`/`armatureList`) & `chapterIn`
                if (hasCurtainOut && Array.isArray(turn.armatureList) && turn.armatureList.length > 0) {
                    const armRes = await effectsManager.applyArmatureList(turn.armatureList, bundle.assets, { signal: turnSignal });
                    armatureWaitPromise = armRes?.waitPromise || null;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }
                if (turn.bgEffect) {
                    effectsManager.playBgEffect(turn.bgEffect);
                }
                if (turn.flashEffect) {
                    effectsManager.playFlashEffect(turn.flashEffect);
                }
                if (deferItemsAfterPostReveal && Array.isArray(turn.item) && turn.item.length > 0) {
                    // In native StoryTurnQueueBase, flashEffect is dispatched before item commands
                    // (~5 frames / ~167ms), so fast flashes (150ms) finish before item actions begin.
                    if (turn.flashEffect && !hasCurtainOut) {
                        await waitMs(160, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    pendingItemPromise = itemManager.applyTurnItems(turn.item, bundle.assets, resourceBase, {
                        isBehindCurtain: false,
                        signal: partSignal
                    });
                }
                if (armatureWaitPromise) {
                    await armatureWaitPromise;
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.movie) {
                    await audioManager.stopAll({ fadeMs: 120 });
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    const rawMovie = String(turn.movie).trim();
                    const isWebm = /\.webm(\?.*)?$/i.test(rawMovie);
                    const onAbortMovie = () => {
                        void (isWebm ? stopWebmMovie({ fadeMs: 0 }) : stopUsmMovie({ fadeMs: 0 }));
                    };
                    partSignal.addEventListener('abort', onAbortMovie, { once: true });
                    // Native StoryMovieUnit::onMovie calls StoryView::onButtonVisible(false)
                    // before starting CriMovieLayer, then restores buttons in its callback.
                    const prevHudVisibility = dom.hudStage.style.visibility;
                    dom.hudStage.style.visibility = 'hidden';
                    try {
                        if (isWebm) {
                            const exBase = await resolveScene0ExedraResourceBase();
                            if (exBase) {
                                const rel = rawMovie.replace(/^\/+/, '').replace(/^movie\/+/i, '');
                                const movieUrl = `${exBase}/movie/${rel}`;
                                const vttCandidate = movieUrl.replace(/\.webm$/i, '.en-Latn.vtt');
                                let subtitleUrl = null;
                                try {
                                    const headResp = await fetch(vttCandidate, { method: 'HEAD', signal: partSignal });
                                    if (headResp && headResp.ok) subtitleUrl = vttCandidate;
                                } catch {}
                                await playWebmMovie(movieUrl, {
                                    subtitleUrl,
                                    fadeOutMs: 0
                                });
                            }
                        } else {
                            const movieRel = rawMovie.includes('/')
                                ? rawMovie
                                : (/^movie_\d+/i.test(rawMovie) ? `char/${rawMovie}` : `other/${rawMovie}`);
                            await playUsmMovie(movieRel, {
                                fadeInMs: 0,
                                fadeOutMs: 0
                            });
                        }
                    } catch (err) {
                        console.warn(`[story-player] Movie playback failed for "${rawMovie}":`, err?.message || err);
                    } finally {
                        dom.hudStage.style.visibility = prevHudVisibility;
                        partSignal.removeEventListener('abort', onAbortMovie);
                    }
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                if (turn.chapterIn) {
                    activeChapterHandle = await effectsManager.playChapterIn(storyId, { signal: partSignal });
                    if (stopped || signal.aborted || partSignal.aborted) {
                        activeChapterHandle = null;
                        break;
                    }
                    if (activeChapterHandle) {
                        await activeChapterHandle.stayReadyPromise;
                        activeChapterHandle = null;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                }

                const startCurrentTurnVoices = () => startTurnVoices(turn, charaManager, audioManager, partSignal);
                const turnVoices = collectTurnVoiceSpecs(turn);

                // Start text animation AFTER curtain opens
                const activeDlgText = dialogueText !== null ? dialogueText : avDialogueText;
                const activeDlgPos = dialoguePos || avPos;
                let turnVoiceStatus = null;
                let turnLogCharCount = 0;

                if (activeDlgText !== null) {
                    // In native StoryTurnQueueBase (1 cmd / 30fps frame), chara onPos and
                    // post-curtain turn commands (bgm/chara/name/textBg) run ~4-5 frames
                    // (~150ms) before text* opens the dialogue box.
                    const isOpeningFreshBox = !dom.speechBox.classList.contains('visible')
                        && !dom.avBox.classList.contains('visible');
                    if (charaResult?.hasImmediateEntrance || hasCurtainOut || (isOpeningFreshBox && Array.isArray(turn.chara) && turn.chara.length > 0)) {
                        await waitMs(CHARA_PRE_DIALOGUE_LEAD_MS, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    hasText = true;
                    narrationActive = false;
                    currentTurnVoices = turnVoices;
                    const activeSpeaker = dialogueText !== null ? dialogueSpeaker : avSpeaker;
                    const logPos = (dialogueText !== null && turn.text !== undefined
                        && turn.textLeft === undefined && turn.textRight === undefined && turn.textCenter === undefined)
                        ? 'etc'
                        : (activeDlgPos || 'left');
                    pushLogEntry({
                        kind: 'dialogue',
                        pos: logPos,
                        speaker: activeSpeaker,
                        text: activeDlgText,
                        voices: turnVoices,
                        partIdx,
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx
                    });
                    let renderSpeaker = activeSpeaker;
                    let renderText = activeDlgText;
                    if (useJpText && currentJpJson) {
                        const jp = resolveJpTurnContent(currentJpJson, currentGroupKey, currentTurnIdx, {
                            kind: dialogueText !== null ? 'dialogue' : 'av'
                        });
                        if (jp && jp.text) {
                            renderSpeaker = jp.speaker || renderSpeaker;
                            renderText = jp.text;
                        }
                    }
                    currentLiveTextContext = {
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx,
                        kind: dialogueText !== null ? 'dialogue' : 'av',
                        dialoguePos,
                        avPos,
                        isShout: turn.textBg === 'shout',
                        textColor: textAvColorRGB || textAvColor,
                        nameColor: nameAvColorRGB || nameAvColor,
                        enSpeaker: activeSpeaker,
                        enText: activeDlgText
                    };
                    turnLogCharCount = parseStoryTextWithDirectives(renderText).tokens.length;
                    if (dialogueText !== null) {
                        const replacingBox = dom.speechBox.classList.contains('visible');
                        prepareDialogueBox(dom, {
                            position: dialoguePos,
                            speaker: renderSpeaker,
                            isShout: turn.textBg === 'shout'
                        });
                        // Native StoryMessageUnit::messageAnimation plays SE #3 (1004_adv_word)
                        // whenever a new dialogue box replaces an already-visible one.
                        if (replacingBox) {
                            audioManager.playSe('1004_adv_word').catch(() => {});
                        }
                    } else {
                        const replacingAvBox = dom.avBox.classList.contains('visible');
                        prepareAvBox(dom, {
                            position: avPos,
                            speaker: renderSpeaker,
                            textColor: textAvColorRGB || textAvColor,
                            nameColor: nameAvColorRGB || nameAvColor
                        });
                        // Native StorySubtitleUnit::textStart also plays SE #3 (1004_adv_word)
                        // when replacing an already-visible subtitle box.
                        if (replacingAvBox) {
                            audioManager.playSe('1004_adv_word').catch(() => {});
                        }
                    }
                    const speakerSlotPos = activeDlgPos === 'left' ? 0 : (activeDlgPos === 'right' ? 2 : 1);
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (dialogueText !== null) {
                        charaManager.onMessageStart();
                    }
                    turnVoiceStatus = startCurrentTurnVoices();
                    if (!turnVoiceStatus.hasVoice) {
                        activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                            charaList: turn.chara,
                            text: renderText,
                            signal: partSignal
                        });
                    }
                    await waitMs(DIALOGUE_PRE_TYPE_DELAY_MS, partSignal);
                    if (stopped || signal.aborted || partSignal.aborted) break;

                    const targetTextEl = dialogueText !== null ? dom.speechText : dom.avText;
                    const tw = startTypewriter(targetTextEl, renderText, { onDirective: handleInlineDirective, reserveLayout: true });
                    activeTypewriter = tw;
                    if (getStorySettings().instantText || fastForwarding) {
                        tw.finishNow();
                    }
                    if (turnVoiceStatus.hasVoice) {
                        turnVoiceStatus.anyStartedPromise.then((started) => {
                            if (!started && !stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw && !tw.isFinished() && !activeLipSync) {
                                activeLipSync = charaManager.startTextLipSync(speakerSlotPos, {
                                    charaList: turn.chara,
                                    text: activeDlgText,
                                    signal: partSignal
                                });
                            }
                        });
                    }
                    const lipForTurn = activeLipSync;
                    tw.promise.then(async () => {
                        if (!turnVoiceStatus.hasVoice && lipForTurn && activeLipSync === lipForTurn) {
                            lipForTurn.stop();
                            activeLipSync = null;
                        } else if (activeLipSync) {
                            activeLipSync.stop();
                            activeLipSync = null;
                        }
                        if (stopped || signal.aborted || partSignal.aborted || activeTypewriter !== tw) return;
                        if (dialogueText !== null) {
                            await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                            if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                                dom.nextIndicator.classList.add('visible');
                            }
                        } else if (avDialogueText !== null) {
                            await waitMs(DIALOGUE_ARROW_DELAY_MS, partSignal);
                            if (!stopped && !signal.aborted && !partSignal.aborted && activeTypewriter === tw) {
                                // Native StorySubtitleUnit::addText scales glyphs via adjustFontSprite for [fontSize:N]
                                // without shrinking the 23px Label::getContentSize().width, so ef_adv_tap sits at
                                // unscaledWidth + 30 (left = unscaledWidth + 5 for 50px indicator).
                                const avFsMatch = avDialogueText.match(/\[fontSize:(\d+(?:\.\d+)?)\]/i);
                                const avFs = avFsMatch ? Number(avFsMatch[1]) : 23;
                                const wrapW = dom.avTextWrap.offsetWidth || 0;
                                if (wrapW > 0 && Number.isFinite(avFs) && avFs > 0 && avFs < 23) {
                                    const nativeUnscaledW = wrapW * (23 / avFs);
                                    const clampedLeft = Math.min(nativeUnscaledW + 5, 1024 - 332 - 50);
                                    dom.avNextIndicator.style.left = `${Math.round(clampedLeft)}px`;
                                } else {
                                    dom.avNextIndicator.style.left = '';
                                }
                                dom.avNextIndicator.classList.add('visible');
                            }
                        }
                    });
                } else if (narrationStr !== null) {
                    hasText = true;
                    currentTurnVoices = turnVoices;
                    pushLogEntry({
                        kind: 'narration',
                        speaker: narrationLogName,
                        text: narrationStr,
                        voices: turnVoices,
                        partIdx,
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx
                    });
                    let renderNarration = narrationStr;
                    if (useJpText && currentJpJson) {
                        const jp = resolveJpTurnContent(currentJpJson, currentGroupKey, currentTurnIdx, { kind: 'narration' });
                        if (jp && jp.text) renderNarration = jp.text;
                    }
                    currentLiveTextContext = {
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx,
                        kind: 'narration',
                        progressMode: isProgressNarration,
                        enSpeaker: narrationLogName,
                        enText: narrationStr
                    };
                    turnLogCharCount = parseStoryTextWithDirectives(renderNarration).tokens.length;
                    turnVoiceStatus = startCurrentTurnVoices();
                    activeTypewriter = isProgressNarration
                        ? startTypewriter(dom.narrationText, renderNarration, { charsPerSec: 50, onDirective: handleInlineDirective, reserveLayout: true })
                        : startNarrationReveal(dom.narrationText, renderNarration, { onDirective: handleInlineDirective });
                    if (getStorySettings().instantText || fastForwarding) {
                        activeTypewriter.finishNow();
                    }
                    if (narrationAnchor === 'bottom') {
                        syncNarrationBottomCover(dom);
                    }
                } else if (fnarrationStr !== null) {
                    hasText = true;
                    currentTurnVoices = turnVoices;
                    pushLogEntry({
                        kind: 'narration',
                        speaker: fnarrationLogName,
                        text: fnarrationStr,
                        voices: turnVoices,
                        partIdx,
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx
                    });
                    let renderFnarration = fnarrationStr;
                    if (useJpText && currentJpJson) {
                        const jp = resolveJpTurnContent(currentJpJson, currentGroupKey, currentTurnIdx, { kind: 'fnarration' });
                        if (jp && jp.text) renderFnarration = jp.text;
                    }
                    currentLiveTextContext = {
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx,
                        kind: 'fnarration',
                        progressMode: isProgressFnarration,
                        enSpeaker: fnarrationLogName,
                        enText: fnarrationStr
                    };
                    turnLogCharCount = parseStoryTextWithDirectives(renderFnarration).tokens.length;
                    turnVoiceStatus = startCurrentTurnVoices();
                    activeTypewriter = isProgressFnarration
                        ? startTypewriter(dom.fnarrationText, renderFnarration, { charsPerSec: 50, onDirective: handleInlineDirective, reserveLayout: true })
                        : startNarrationReveal(dom.fnarrationText, renderFnarration, {
                            lineAnimMs: 700,
                            lineDelayMs: 900,
                            onDirective: handleInlineDirective
                        });
                    if (getStorySettings().instantText || fastForwarding) {
                        activeTypewriter.finishNow();
                    }
                } else {
                    if (turnVoices.length > 0) currentTurnVoices = turnVoices;
                    turnVoiceStatus = startCurrentTurnVoices();
                }

                if (turn.inputText) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    await waitForInputText(turn.inputText, turnSignal);
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                }

                // 5. Branch choice (`select`) vs Advance trigger (`autoTurnNoDelay` / `autoTurnLast` vs tap/auto)
                const hasSelect = Array.isArray(turn.select) && turn.select.length > 0;
                if (hasSelect) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const chosen = await waitForChoice(turn.select, turnSignal, {
                        partIdx,
                        groupKey: currentGroupKey,
                        turnIdx: currentTurnIdx
                    });
                    if (applyPendingSkipIfNeeded()) continue;
                    if (stopped || signal.aborted || partSignal.aborted) break;
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (chosen && chosen.group) {
                        const branchTurns = getStoryGroup(bundle.json, chosen.group);
                        if (branchTurns.length > 0) {
                            currentGroupKey = chosen.group;
                            turns = branchTurns;
                            i = 0;
                            updateSkipButtonState();
                            continue;
                        }
                    }
                } else if (turn.autoTurnLast != null) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    let autoLastMs = Math.max(0, Number(turn.autoTurnLast)) * 1000;
                    // Native 30fps command dispatch + synchronous Live2D creation places the next turn's
                    // chara crossfade right around peak white (~350ms into 400ms FadeIn + 50ms Hold) and
                    // its dialogue box ~150ms later (via CHARA_PRE_DIALOGUE_LEAD_MS) on non-text slow-flash
                    // transition turns (e.g. flashWhiteSlow1 + autoTurnLast: 0.1).
                    if (!hasText && turn.flashEffect && String(turn.flashEffect).toLowerCase().includes('slow')) {
                        autoLastMs = Math.max(autoLastMs, 350);
                    }
                    // Native StoryTurnQueueBase dispatches 1 command per 30fps frame (~133-167ms for
                    // chara cheek/face/motion + autoTurnLast), allowing Live2D pose FadeInTime (0.2s)
                    // to settle before the next turn's wipe/curtain reveals the character.
                    if (!hasText && Array.isArray(turn.chara) && turn.chara.length > 0 && parallelVisuals.length === 0) {
                        if (charaResult?.hasImmediateEntrance) {
                            autoLastMs += 150;
                        } else {
                            autoLastMs = Math.max(autoLastMs, 160);
                        }
                    }
                    await waitAutoTurnDelay(autoLastMs, turnSignal, skippableAutoTurn);
                    if (applyPendingSkipIfNeeded()) continue;
                } else if (hasAutoTurnFirst) {
                    if (activeTypewriter) {
                        await activeTypewriter.promise;
                        activeTypewriter = null;
                    }
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    const remainingMs = Math.max(0, autoTurnFirstDeadline - performance.now());
                    if (remainingMs > 0) {
                        await waitAutoTurnDelay(remainingMs, turnSignal, skippableAutoTurn);
                        if (applyPendingSkipIfNeeded()) continue;
                    }
                } else if (hasText || turn.chapterIn || turnChangeOut || !curtainClosed || (!hasText && Array.isArray(turn.item)
                    && turn.item.some((it) => it && String(it.visible || '').trim().toLowerCase() === 'appear'))) {
                    if (!hasText && pendingItemPromise) {
                        await pendingItemPromise;
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    await waitForTap(turnSignal, {
                        textPromise: activeTypewriter?.promise || Promise.resolve(),
                        voiceDonePromise: turnVoiceStatus?.allEndedPromise || Promise.resolve(),
                        hasVoice: Boolean(turnVoiceStatus?.hasVoice),
                        isDialogue: activeDlgText !== null,
                        noAutoDelay: Number(turn.autoTurnNoDelay) === 1,
                        charCount: turnLogCharCount
                    });
                    clearAutoTimer();
                    if (activeLipSync) {
                        activeLipSync.stop();
                        activeLipSync = null;
                    }
                    if (activeTypewriter) {
                        activeTypewriter.cancel();
                        activeTypewriter = null;
                    }
                    if (applyPendingSkipIfNeeded()) continue;
                } else {
                    const parallelVisuals = [];
                    if (pendingItemPromise) parallelVisuals.push(pendingItemPromise);
                    if (charaResult?.exitPromise) parallelVisuals.push(charaResult.exitPromise);
                    if (parallelVisuals.length > 0) {
                        await Promise.allSettled(parallelVisuals);
                        if (applyPendingSkipIfNeeded()) continue;
                        if (stopped || signal.aborted || partSignal.aborted) break;
                    }
                    // Pure setup/transition turn with no text and no autoTurnLast
                    if (isBehindCurtain) {
                        await waitMs(60, turnSignal);
                        if (applyPendingSkipIfNeeded()) continue;
                    }
                }
            }
            jumpToTurnFn = null;
            partSignal.removeEventListener('abort', onPartAbortForGroup);
            dom.skipBtn.classList.remove('disabled');
        }
        if (!pausedByUser && !stopped) {
            const bm = getStoryBookmark();
            if (meta?.resumed || (bm && bm.storyIds[0] === ids[0])) {
                clearStoryBookmark();
            }
        }
    } finally {
        stopped = true;
        clearLongPress();
        stopFastForward();
        setBackgroundActivity('story-playback', false);
        clearAutoTimer();
        activeChapterHandle = null;
        logOpen = false;
        pauseOpen = false;
        selectOpen = false;
        inputOpen = false;
        autoTurnSkipResolver = null;
        await stopUsmMovie({ fadeMs: 0 });
        if (activeLipSync) {
            activeLipSync.stop();
            activeLipSync = null;
        }
        if (activeTypewriter) {
            activeTypewriter.cancel();
            activeTypewriter = null;
        }
        const showExitFade = !externalStop && Boolean(dom.overlay.parentNode);
        if (showExitFade) {
            dom.hudStage.style.visibility = 'hidden';
            showStoryExitCurtain();
        }
        const disposeAudioPromise = audioManager
            ? audioManager.dispose()
            : Promise.resolve();
        audioManager = null;
        charaManager.stopAllLipSync({ instant: true });
        charaManager.clearAll();
        itemManager.clearAll();
        effectsManager?.clearAll();
        clearPixiBg(storyBgContainer, bgState);
        if (currentBundle?.assets) {
            cacheStoryAssets(currentBundle.storyId, currentBundle.assets);
            currentBundle = null;
        }
        try {
            if (storyPixiRoot.parent) storyPixiRoot.parent.removeChild(storyPixiRoot);
            storyPixiRoot.destroy({ children: true });
        } catch {}
        window.removeEventListener('mrv2:viewportChange', syncHandler);
        window.removeEventListener('resize', syncHandler);
        dom.overlay.removeEventListener('pointerdown', onOverlayPointerDown);
        dom.overlay.removeEventListener('pointerup', onResumeAudio, true);
        dom.overlay.removeEventListener('touchstart', onOverlayTouchStart);
        dom.overlay.removeEventListener('touchmove', onOverlayTouchMove);
        dom.overlay.removeEventListener('touchend', onOverlayTouchEnd);
        dom.overlay.removeEventListener('touchcancel', onOverlayTouchCancel);
        dom.overlay.removeEventListener('touchend', onResumeAudio, true);
        dom.overlay.removeEventListener('click', onResumeAudio, true);
        dom.overlay.removeEventListener('click', onOverlayClick);
        dom.overlay.removeEventListener('contextmenu', onOverlayContextMenu);
        dom.overlay.removeEventListener('wheel', onOverlayWheel);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('keyup', onKeyUp, true);
        window.removeEventListener('blur', onWindowBlur);
        cancelAnimationFrame(gamepadRaf);
        document.removeEventListener('visibilitychange', onVisibilityResume);
        document.removeEventListener('resume', onResumeAudio);
        window.removeEventListener('pageshow', onResumeAudio);
        window.removeEventListener('focus', onResumeAudio);
        if (dom.overlay.parentNode) {
            dom.overlay.parentNode.removeChild(dom.overlay);
        }
        await hideStoryLoading({ instant: showExitFade });
        if (showExitFade) {
            await Promise.all([
                disposeAudioPromise,
                new Promise((r) => setTimeout(r, 300))
            ]);
            restoreUnderlyingScene();
            if (!externalStop) {
                fadeOutStoryExitCurtain(550);
            }
        } else {
            await disposeAudioPromise;
            restoreUnderlyingScene();
        }
        activeSession = null;
    }
}
