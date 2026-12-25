// magica/js/chara-collection-detail.js — Character Archive Detail controller (#/CharaCollectionDetail).
// Faithful to original CollectionDetailView: opens on About (status) with full card art,
// Skills, Settings (disks/icon/outfits), card zoom, intro voice, and transformation movie;
// switches to Live2D stage on the Voices tab (including fullscreen voice playback).

import { state, getOutfitsForCharacter, buildModelId } from './viewer/model.js';
import { repoUrl } from './paths.js';
import { preloadModelToRam } from './viewer/model-assets.js';
import { preloadScenarioVoices } from './viewer/scenario-sequence.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import { stopUsmMovie } from './engine/usm-player.js';
import { isDragScrollActive } from './engine/common-events.js';
import {
    DEFAULT_CHARA_ID,
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    loadCharaAttributes,
    ensureMetadataLoaded,
    loadOutfitModels,
    loadScenarioForOutfit,
    bumpOutfitChangeToken,
    getOutfitChangeToken,
    getScenarioPlayer,
    getActiveModelEntries,
    setModelFadeAlpha,
    fadeModelTo,
    cancelModelFades,
    stopVoice,
    clearStageModels
} from './engine/l2d-stage.js';
import {
    getCharaDetailEntry,
    resolveImageNativeBase,
    applyDetailCardImage,
    renderCharaStatusSection,
    updateIllustratorRow,
    renderCharaSkillsSection,
    renderCharaSettingsSection,
    bindCardImageActions,
    setupDetailDragScroll
} from './chara-detail-view.js';

const DETAIL_BG = 'bg/web/web_0015.ExportJson';
const DETAIL_BGM = 'bgm02_anime11_hca.hca';
const DETAIL_X_OFFSET = -262;
const QUOTE_CREDITS_URL = repoUrl('assets/quoteCredits.json');
const QUOTE_CREDITS_VISIBLE_MS = 1800;

let currentLoadedCharaId = null;
let currentActiveTab = 'status';
let detailVoicePrefix = '00';
let detailScenarioUrl = '';
let detailScenarioId = '';
let detailActive = false;
let detailRequestToken = 0;
let voiceFullScreen = false;
let detailFullscreenActive = false;
let loadedVoiceKey = ''; // `${charaId}_${live2dId}` currently on Live2D stage
let prefetchedScenarioKey = ''; // `${charaId}_${live2dId}` whose scenario JSON is prefetched/in-flight
let prefetchedScenarioPromise = null;
let prefetchedScenarioResult = null;
let appliedVoiceListKey = ''; // `${charaId}_${live2dId}` currently applied to #charaVoice buttons
let activeExprFilter = null;
let activeMotionFilter = null;
let activeController = null;
let quoteCreditsData = null;
let quoteCreditsPromise = null;
let quoteCreditsEl = null;
let quoteCreditsTimer = 0;
let lastShownQuoteCredits = '';

function ensureQuoteCreditsLoaded() {
    if (quoteCreditsData) return Promise.resolve(quoteCreditsData);
    if (!quoteCreditsPromise) {
        quoteCreditsPromise = fetch(QUOTE_CREDITS_URL)
            .then((resp) => (resp.ok ? resp.json() : null))
            .then((data) => {
                quoteCreditsData = (data && typeof data === 'object' && !Array.isArray(data)) ? data : {};
                return quoteCreditsData;
            })
            .catch(() => {
                quoteCreditsData = {};
                return quoteCreditsData;
            });
    }
    return quoteCreditsPromise;
}

function hideQuoteCredits() {
    if (quoteCreditsTimer) {
        clearTimeout(quoteCreditsTimer);
        quoteCreditsTimer = 0;
    }
    if (quoteCreditsEl) {
        quoteCreditsEl.classList.remove('visible');
        quoteCreditsEl.textContent = '';
    }
}

function ensureQuoteCreditsEl() {
    if (quoteCreditsEl && quoteCreditsEl.isConnected) return quoteCreditsEl;
    const cardDetail = document.getElementById('cardDetail');
    if (!cardDetail) return null;
    if (!quoteCreditsEl) {
        quoteCreditsEl = document.createElement('div');
        quoteCreditsEl.className = 'quoteCreditsOverlay';
    }
    cardDetail.appendChild(quoteCreditsEl);
    return quoteCreditsEl;
}

function showQuoteCreditsForScenario(scenarioId, scenarioSource) {
    if (!detailActive || detailFullscreenActive || currentActiveTab !== 'voice' || scenarioSource !== 'en-download' || !scenarioId) {
        lastShownQuoteCredits = '';
        hideQuoteCredits();
        return;
    }
    const reqToken = detailRequestToken;
    const activeId = String(scenarioId);
    ensureQuoteCreditsLoaded().then((data) => {
        if (!detailActive || detailFullscreenActive || currentActiveTab !== 'voice' || reqToken !== detailRequestToken || activeId !== detailScenarioId) {
            return;
        }
        const lines = Object.hasOwn(data, activeId) ? data[activeId] : null;
        const text = Array.isArray(lines) ? lines.filter(Boolean).join('\n') : '';
        if (!text) {
            lastShownQuoteCredits = '';
            hideQuoteCredits();
            return;
        }
        if (text === lastShownQuoteCredits) return;

        hideQuoteCredits();
        const el = ensureQuoteCreditsEl();
        if (!el) return;
        el.textContent = text;
        el.classList.add('visible');
        lastShownQuoteCredits = text;

        quoteCreditsTimer = setTimeout(() => {
            quoteCreditsTimer = 0;
            hideQuoteCredits();
        }, QUOTE_CREDITS_VISIBLE_MS);
    });
}

function fadeInActiveModels(ms = 250) {
    cancelModelFades();
    getActiveModelEntries().forEach((m) => {
        if (!m || m.destroyed) return;
        setModelFadeAlpha(m, 0);
        m.visible = true;
        fadeModelTo(m, ms, 1);
    });
}

function setFullscreenUi(active) {
    detailFullscreenActive = Boolean(active);
    if (detailFullscreenActive) {
        hideQuoteCredits();
    }
    const cardDetail = document.getElementById('cardDetail');
    cardDetail?.classList.toggle('showLive2dFullscreen', detailFullscreenActive);
    if (detailActive) {
        const globalBackBtn = document.getElementById('globalBackBtn');
        if (globalBackBtn) {
            globalBackBtn.style.display = detailFullscreenActive ? 'none' : 'block';
        }
    }
}

function updateHeaderName(nameEl, charaName, charaTitle) {
    if (!nameEl || !charaName) return;
    nameEl.innerHTML = '';
    nameEl.appendChild(document.createTextNode(charaName + ' '));
    if (charaTitle) {
        const titleSpan = document.createElement('span');
        titleSpan.className = 'title ts_pink';
        titleSpan.textContent = charaTitle;
        nameEl.appendChild(titleSpan);
    }
}

function getAvailableVoiceKeys(scenarioJson) {
    const keys = new Set();
    if (scenarioJson?.story) {
        Object.values(scenarioJson.story).forEach((steps) => {
            if (!Array.isArray(steps)) return;
            steps.forEach((step) => {
                if (!Array.isArray(step.chara)) return;
                step.chara.forEach((c) => {
                    if (c.voice) keys.add(c.voice);
                });
            });
        });
    }
    return keys;
}

function updateVoiceButtonsVisibility(charaId, prefix, availableKeys) {
    const categories = document.querySelectorAll('#cardDetail #charaVoice .commonFrame3');
    categories.forEach((category) => {
        const voiceBtns = category.querySelectorAll('.voiceBtn');
        let visibleCount = 0;

        voiceBtns.forEach((btn) => {
            const voiceId = btn.getAttribute('data-voice');
            const voiceKey = `vo_char_${charaId}_${prefix}_${voiceId}`;
            if (availableKeys.has(voiceKey)) {
                btn.style.display = '';
                visibleCount++;
            } else {
                btn.style.display = 'none';
            }
        });

        category.style.display = visibleCount > 0 ? '' : 'none';
    });
}

function hideAllVoiceButtons() {
    document.querySelectorAll('#cardDetail #charaVoice .commonFrame3').forEach((category) => {
        category.style.display = 'none';
    });
}

function applyScenarioResult(charaId, result, key, { preloadVoices = false } = {}) {
    if (!result) return;
    detailVoicePrefix = result.voicePrefix || '00';
    detailScenarioUrl = result.scenarioUrl || '';
    detailScenarioId = result.scenarioId || '';
    if (result.scenarioJson) {
        const availableKeys = getAvailableVoiceKeys(result.scenarioJson);
        updateVoiceButtonsVisibility(charaId, detailVoicePrefix, availableKeys);
        appliedVoiceListKey = key || '';
        if (preloadVoices) {
            preloadScenarioVoices(Array.from(availableKeys), getScenarioPlayer().voice).catch((e) =>
                console.warn('[detail] voice preload error:', e)
            );
        }
    } else {
        hideAllVoiceButtons();
        appliedVoiceListKey = key || '';
    }
    if (currentActiveTab === 'voice') {
        showQuoteCreditsForScenario(detailScenarioId, result.scenarioSource);
    }
}

function prefetchScenarioForOutfit(charaId, live2dId) {
    const lid = String(live2dId || '00').padStart(2, '0');
    const key = `${Number(charaId)}_${lid}`;
    if (prefetchedScenarioKey === key && prefetchedScenarioPromise) {
        return prefetchedScenarioPromise;
    }

    const reqToken = detailRequestToken;
    prefetchedScenarioKey = key;
    prefetchedScenarioResult = null;
    if (appliedVoiceListKey !== key) {
        detailScenarioUrl = '';
        detailScenarioId = '';
        appliedVoiceListKey = '';
        hideAllVoiceButtons();
    }

    const promise = loadScenarioForOutfit(charaId, lid)
        .catch(() => null)
        .then((res) => {
            if (reqToken !== detailRequestToken || !detailActive || prefetchedScenarioKey !== key) {
                return null;
            }
            prefetchedScenarioResult = res;
            applyScenarioResult(charaId, res, key, { preloadVoices: false });
            return res;
        });

    prefetchedScenarioPromise = promise;
    return promise;
}

async function activateVoiceStage(charaId, live2dId) {
    const lid = String(live2dId || '00').padStart(2, '0');
    const targetKey = `${Number(charaId)}_${lid}`;
    if (loadedVoiceKey === targetKey && getActiveModelEntries().length > 0) {
        if (prefetchedScenarioResult && prefetchedScenarioKey === targetKey) {
            showQuoteCreditsForScenario(detailScenarioId, prefetchedScenarioResult.scenarioSource);
        }
        return;
    }

    const reqToken = detailRequestToken;
    const token = bumpOutfitChangeToken();
    const defaultModelId = buildModelId(charaId, lid);

    // Reuse already-prefetched (or in-flight) outfit scenario JSON so #charaVoice buttons don't pop
    // and the Live2D preloader fetches all expressions and motions used by the actual voice lines.
    const scenarioRes = (prefetchedScenarioKey === targetKey && prefetchedScenarioResult)
        ? prefetchedScenarioResult
        : await prefetchScenarioForOutfit(charaId, lid);
    if (reqToken !== detailRequestToken || token !== getOutfitChangeToken() || !detailActive || currentActiveTab !== 'voice') {
        return;
    }

    const scenarioJson = scenarioRes?.scenarioJson || null;
    const allowedModels = new Set([defaultModelId]);
    const allowedExpressions = new Set();
    const allowedMotions = new Set();
    const allowedVoices = new Set();

    if (scenarioJson?.story) {
        const scenarioMatchesOutfit = scenarioRes?.voicePrefix === lid;
        Object.values(scenarioJson.story).forEach((steps) => {
            if (!Array.isArray(steps)) return;
            steps.forEach((step) => {
                if (!Array.isArray(step.chara)) return;
                step.chara.forEach((c) => {
                    if (c.id && scenarioMatchesOutfit) allowedModels.add(String(c.id));
                    if (c.face) {
                        allowedExpressions.add(
                            c.face.replace(/\.exp3\.json$/, '').replace(/\.exp\.json$/, '').replace(/\.json$/, '')
                        );
                    }
                    if (typeof c.motion === 'number') allowedMotions.add(c.motion);
                    if (c.voice) allowedVoices.add(c.voice);
                });
            });
        });
    }

    // Pass null (load all) rather than an empty Set if the scenario had no entries, so motions/expressions aren't stripped.
    const exprFilter = allowedExpressions.size > 0 ? allowedExpressions : null;
    const motionFilter = allowedMotions.size > 0 ? allowedMotions : null;
    activeExprFilter = exprFilter;
    activeMotionFilter = motionFilter;

    const seqPlayer = getScenarioPlayer();
    await Promise.all([
        ...Array.from(allowedModels).map((modelId) =>
            preloadModelToRam(modelId, { allowedExpressions: exprFilter, allowedMotions: motionFilter, showConnecting: false }).catch((e) =>
                console.warn('[detail] model preload error:', e)
            )
        ),
        preloadScenarioVoices(Array.from(allowedVoices), seqPlayer.voice).catch((e) =>
            console.warn('[detail] voice preload error:', e)
        )
    ]);

    if (reqToken !== detailRequestToken || token !== getOutfitChangeToken() || !detailActive || currentActiveTab !== 'voice') {
        return;
    }

    try {
        const loadedOk = await loadOutfitModels(charaId, lid, token, exprFilter, motionFilter, null, {
            startHidden: true,
            showConnecting: false
        });
        if (!loadedOk || reqToken !== detailRequestToken || token !== getOutfitChangeToken() || !detailActive || currentActiveTab !== 'voice') {
            if (currentActiveTab !== 'voice' || !detailActive) clearStageModels();
            return;
        }
        loadedVoiceKey = targetKey;
        applyScenarioResult(charaId, scenarioRes, targetKey, { preloadVoices: true });
        fadeInActiveModels(250);
    } catch (e) {
        console.error('[detail] Voice Live2D load failed:', e);
    }
}

function deactivateVoiceStage() {
    bumpOutfitChangeToken();
    loadedVoiceKey = '';
    stopVoice();
    clearStageModels();
    hideQuoteCredits();
    lastShownQuoteCredits = '';
    document.querySelectorAll('#cardDetail .voiceBtn.current').forEach((b) => b.classList.remove('current'));
}

function switchTab(nextTab, charaId) {
    const cardDetail = document.getElementById('cardDetail');
    const detailTab = document.getElementById('detailTab');
    const detailWrap = document.getElementById('cardDetailWrap');
    const cardImageWrap = document.getElementById('detailCardImage');
    const hiddenWrap = document.getElementById('hiddenWrap');
    if (!cardDetail || !detailTab || !detailWrap) return;

    currentActiveTab = nextTab;
    detailTab.querySelectorAll('li').forEach((t) => {
        t.classList.toggle('current', t.getAttribute('data-type') === nextTab);
    });
    detailWrap.className = `cardDetailWrap ${nextTab}`;
    if (hiddenWrap) hiddenWrap.scrollTop = 0;

    if (nextTab === 'voice') {
        cardDetail.classList.add('voiceMode');
        if (cardImageWrap) {
            cardImageWrap.classList.remove('zoom');
            cardImageWrap.classList.add('hide');
        }
        stopVoice();
        activateVoiceStage(charaId, state.currentLive2dId || '00');
    } else {
        cardDetail.classList.remove('voiceMode');
        deactivateVoiceStage();
        if (cardImageWrap) {
            cardImageWrap.classList.remove('hide');
        }
    }
}

async function finishFullScreen() {
    if (!detailFullscreenActive) return;

    const reqToken = detailRequestToken;
    const token = bumpOutfitChangeToken();

    stopVoice();
    cancelModelFades();
    setFullscreenUi(false);
    setStageContext({ mode: 'detail', detailFullscreen: false });
    setStageXOffset(DETAIL_X_OFFSET);
    applySubtitlePlacement({ isDual: state.dualMode });

    const charaId = state.currentCharacterId || DEFAULT_CHARA_ID;
    const live2dId = String(state.currentLive2dId || '00').padStart(2, '0');
    const loadedOk = await loadOutfitModels(charaId, live2dId, token, activeExprFilter, activeMotionFilter, null, {
        startHidden: true,
        showConnecting: false
    });
    if (!loadedOk || reqToken !== detailRequestToken || token !== getOutfitChangeToken() || !detailActive) return;
    fadeInActiveModels(250);
}

function setupStaticListeners(charaId, signal) {
    const cardDetail = document.getElementById('cardDetail');
    if (!cardDetail) return;

    // Tab clicks
    const detailTab = document.getElementById('detailTab');
    if (detailTab) {
        detailTab.addEventListener('click', (e) => {
            const tab = e.target.closest('li[data-type]');
            if (!tab || tab.classList.contains('off') || tab.classList.contains('current')) return;
            e.preventDefault();
            switchTab(tab.getAttribute('data-type'), charaId);
        }, { signal });
    }

    // Voice fullscreen switch
    const displaySwitch = cardDetail.querySelector('.voiceDisplaySwitch');
    if (displaySwitch) {
        displaySwitch.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;
            voiceFullScreen = !voiceFullScreen;
            displaySwitch.querySelector('.voiceCheck')?.classList.toggle('on', voiceFullScreen);
        }, { signal });
    }

    // Fullscreen exit buttons
    cardDetail.querySelectorAll('.fullScreenEnd').forEach((btn) => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            finishFullScreen().catch((err) => {
                console.error('[detail] Failed to exit fullscreen voice mode:', err);
            });
        }, { signal });
    });

    // Voice line buttons (delegated on #charaVoice)
    const charaVoice = document.getElementById('charaVoice');
    if (charaVoice) {
        charaVoice.addEventListener('click', async (e) => {
            const btn = e.target.closest('.voiceBtn');
            if (!btn || isDragScrollActive()) return;
            e.preventDefault();

            const voiceId = btn.getAttribute('data-voice');
            const activeCharaId = state.currentCharacterId || DEFAULT_CHARA_ID;
            const live2dId = String(state.currentLive2dId || '00').padStart(2, '0');
            const targetKey = `${Number(activeCharaId)}_${live2dId}`;
            if (!detailScenarioUrl || appliedVoiceListKey !== targetKey || loadedVoiceKey !== targetKey) {
                return;
            }
            const voiceKey = `vo_char_${activeCharaId}_${detailVoicePrefix}_${voiceId}`;
            const seqPlayer = getScenarioPlayer();

            if (voiceFullScreen) {
                const reqToken = detailRequestToken;
                const token = bumpOutfitChangeToken();

                stopVoice();
                cancelModelFades();
                cardDetail.querySelectorAll('.voiceBtn.current').forEach((b) => b.classList.remove('current'));

                setFullscreenUi(true);
                setStageContext({ mode: 'detail', detailFullscreen: true });
                setStageXOffset(0);
                applySubtitlePlacement({ isDual: state.dualMode });

                try {
                    const loadedOk = await loadOutfitModels(activeCharaId, live2dId, token, activeExprFilter, activeMotionFilter, null, {
                        startHidden: true,
                        showConnecting: false
                    });
                    if (!loadedOk || reqToken !== detailRequestToken || token !== getOutfitChangeToken() || !detailActive) return;

                    seqPlayer.controller = state.currentController;
                    fadeInActiveModels(250);
                    await seqPlayer.loadAndPlayVoice(detailScenarioUrl, voiceKey, activeCharaId);
                } catch (err) {
                    console.error('[detail] Error playing fullscreen voice button:', err);
                }
                return;
            }

            cardDetail.querySelectorAll('.voiceBtn.current').forEach((b) => b.classList.remove('current'));
            btn.classList.add('current');

            try {
                seqPlayer.controller = state.currentController;
                await seqPlayer.loadAndPlayVoice(detailScenarioUrl, voiceKey, activeCharaId);
            } catch (err) {
                console.error('[detail] Error playing voice button:', err);
            }
        }, { signal });
    }

    // Touch highlight feedback on left buttons
    cardDetail.addEventListener('pointerdown', (e) => {
        const el = e.target.closest('.moviePlayBtn, .voicePlayBtn');
        if (el) el.classList.add('touch');
    }, { signal });
    const clearTouch = () => {
        cardDetail.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    // Escape exits card zoom or fullscreen voice mode without navigating back
    window.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const cardImageWrap = document.getElementById('detailCardImage');
        if (cardImageWrap?.classList.contains('zoom')) {
            e.preventDefault();
            e.stopPropagation();
            cardImageWrap.classList.remove('zoom');
        } else if (detailFullscreenActive) {
            e.preventDefault();
            e.stopPropagation();
            finishFullScreen().catch((err) => {
                console.error('[detail] Failed to exit fullscreen voice mode:', err);
            });
        }
    }, { capture: true, signal });

    setupDetailDragScroll(document.getElementById('hiddenWrap'), signal);
}

function resetDetailViewState(initialTab = 'status') {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    voiceFullScreen = false;
    detailFullscreenActive = false;
    currentActiveTab = initialTab;
    loadedVoiceKey = '';
    prefetchedScenarioKey = '';
    prefetchedScenarioPromise = null;
    prefetchedScenarioResult = null;
    appliedVoiceListKey = '';
    activeExprFilter = null;
    activeMotionFilter = null;
    detailScenarioUrl = '';
    detailScenarioId = '';
    detailVoicePrefix = '00';
    hideAllVoiceButtons();
    setStageContext({ detailFullscreen: false });

    const cardDetail = document.getElementById('cardDetail');
    const detailTab = document.getElementById('detailTab');
    const detailWrap = document.getElementById('cardDetailWrap');
    const cardImageWrap = document.getElementById('detailCardImage');

    if (detailTab) {
        detailTab.querySelectorAll('li').forEach((tab) => {
            tab.classList.toggle('current', tab.getAttribute('data-type') === initialTab);
        });
    }
    if (detailWrap) {
        detailWrap.className = `cardDetailWrap ${initialTab}`;
    }
    if (cardImageWrap) {
        cardImageWrap.classList.remove('zoom');
        cardImageWrap.classList.toggle('hide', initialTab === 'voice');
    }
    if (cardDetail) {
        cardDetail.classList.remove('showLive2dFullscreen');
        cardDetail.classList.toggle('voiceMode', initialTab === 'voice');
        cardDetail.querySelector('.voiceDisplaySwitch .voiceCheck')?.classList.remove('on');
        cardDetail.querySelectorAll('.voiceBtn.current').forEach((b) => b.classList.remove('current'));
    }

    const hiddenWrap = document.getElementById('hiddenWrap');
    if (hiddenWrap) hiddenWrap.scrollTop = 0;
}

function splitOutfitsForChara(charaId) {
    const outfits = getOutfitsForCharacter(charaId);
    const homeOutfits = [];
    const storyOutfits = [];
    for (const outfit of outfits) {
        const lid = String(outfit.live2dId).padStart(2, '0');
        const key = `${Number(charaId)}-${lid}`;
        if (state.registeredLive2dKeys && state.registeredLive2dKeys.has(key)) {
            homeOutfits.push(outfit);
        } else {
            storyOutfits.push(outfit);
        }
    }
    return { homeOutfits, storyOutfits };
}

export async function enterCharaCollectionDetail({ charaId = DEFAULT_CHARA_ID, onBeforeReveal, hadLive2d = false, fromCollection = false } = {}) {
    detailActive = true;
    const reqToken = ++detailRequestToken;

    const hashQuery = window.location.hash.split('?')[1] || '';
    const requestedTab = new URLSearchParams(hashQuery).get('tab');
    const initialTab = ['status', 'skill', 'voice', 'illust'].includes(requestedTab) ? requestedTab : 'status';

    const step1Start = performance.now();
    const [, , detailEntry, imgBase] = await Promise.all([
        preloadBg(DETAIL_BG).catch((e) => console.warn('[detail] background preload error:', e)),
        startBgm(DETAIL_BGM, { autoplay: true }).catch((e) => console.warn('[detail] bgm error:', e)),
        getCharaDetailEntry(charaId).catch((e) => {
            console.warn('[detail] charaDetailCatalog load error:', e);
            return null;
        }),
        resolveImageNativeBase().catch(() => ''),
        ensureMetadataLoaded().catch(() => {}),
        loadCharaAttributes().catch(() => ({}))
    ]);
    if (reqToken !== detailRequestToken || !detailActive) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) {
            await new Promise((r) => setTimeout(r, 200 - elapsed));
        }
        if (reqToken !== detailRequestToken || !detailActive) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    clearStageModels();
    await changeBg(DETAIL_BG, { visible: true, autoplay: true, crossfadeMs: fromCollection ? 0 : 250, waitForCrossfade: !fromCollection }).catch((e) =>
        console.warn('[detail] background error:', e)
    );
    if (reqToken !== detailRequestToken || !detailActive) return;

    setStageContext({ mode: 'detail', detailFullscreen: false });
    setStageXOffset(DETAIL_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    resetDetailViewState(initialTab);
    currentLoadedCharaId = charaId;
    state.currentCharacterId = charaId;
    state.currentLive2dId = '00';
    lastShownQuoteCredits = '';
    detailScenarioId = '';
    hideQuoteCredits();

    const charaMeta = state.charaListData?.find((c) => Number(c.id) === Number(charaId));
    const displayName = detailEntry?.name || charaMeta?.name || `Character ${charaId}`;
    const displayTitle = detailEntry?.title || charaMeta?.title || '';
    updateHeaderName(document.getElementById('charaNameText'), displayName, displayTitle);

    const attEl = document.getElementById('att');
    if (attEl) {
        const att = String(detailEntry?.attributeId || 'light').toLowerCase();
        attEl.className = `attIcon ${att}`;
    }

    activeController = new AbortController();
    const { signal } = activeController;

    const cardDetail = document.getElementById('cardDetail');
    const cardImageWrap = document.getElementById('detailCardImage');
    const statusContainer = document.getElementById('charaStatus');
    const skillContainer = document.getElementById('charaSkill');
    const illustContainer = document.getElementById('charaIllust');

    if (detailEntry && Array.isArray(detailEntry.cards) && detailEntry.cards.length > 0) {
        const topCard = detailEntry.cards[detailEntry.cards.length - 1];
        let selectedCard = topCard;

        applyDetailCardImage(cardImageWrap, { detail: detailEntry, card: selectedCard, imgBase });
        bindCardImageActions(cardImageWrap, {
            detail: detailEntry,
            signal,
            isStillActive: () => detailActive && reqToken === detailRequestToken
        });

        renderCharaStatusSection(statusContainer, {
            detail: detailEntry,
            topCard,
            displayCard: selectedCard,
            imgBase,
            mode: 'collection'
        });

        renderCharaSkillsSection(skillContainer, {
            detail: detailEntry,
            topCard,
            imgBase,
            includeEnhance: false
        });

        const { homeOutfits, storyOutfits } = splitOutfitsForChara(charaId);
        renderCharaSettingsSection(illustContainer, {
            detail: detailEntry,
            topCard,
            selectedCardId: selectedCard.cardId,
            commandVisualType: 'CHARA',
            commandVisualId: topCard.miniCharaNo,
            imgBase,
            homeOutfits,
            storyOutfits,
            selectedLive2dId: state.currentLive2dId,
            onSelectCard: (card) => {
                selectedCard = card;
                applyDetailCardImage(cardImageWrap, { detail: detailEntry, card, imgBase });
                updateIllustratorRow(cardDetail, card);
            },
            onSelectOutfit: (outfit) => {
                const nextLid = String(outfit.live2dId).padStart(2, '0');
                state.currentLive2dId = nextLid;
                loadedVoiceKey = '';
                prefetchScenarioForOutfit(charaId, nextLid);
            }
        });
    } else {
        // Fallback when character has no catalog entry (e.g. NPC/story-only ID)
        if (statusContainer) statusContainer.innerHTML = '';
        if (skillContainer) skillContainer.innerHTML = '';
        if (illustContainer) illustContainer.innerHTML = '';
    }

    setupStaticListeners(charaId, signal);

    // Prefetch default outfit's scenario JSON right away so the Voices list is already ready before tab switch.
    prefetchScenarioForOutfit(charaId, state.currentLive2dId || '00');

    document.body.classList.remove('connecting');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }

    if (initialTab === 'voice') {
        activateVoiceStage(charaId, state.currentLive2dId || '00');
    }
}

export function leaveCharaCollectionDetail({ keepStage = false } = {}) {
    detailActive = false;
    detailRequestToken++;
    currentLoadedCharaId = null;
    detailScenarioId = '';
    lastShownQuoteCredits = '';
    stopUsmMovie({ fadeMs: 0 }).catch(() => {});
    stopVoice();
    hideQuoteCredits();
    resetDetailViewState('status');
    if (!keepStage) {
        clearStageModels();
        document.body.classList.remove('connecting');
    }
}
