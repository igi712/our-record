// js/config-top.js — Settings (#/ConfigTop) controller

import { getCommittedHomeBg, setCommittedHomeBg } from './background-set.js';
import { resolveSavedHomeBackground, DEFAULT_HOME_BGM_FILE } from './home-bg.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, clearBgCache } from './engine/bg.js';
import {
    startBgm,
    startSe,
    getVolumeSteps,
    setBgmVolumeStep,
    setSeVolumeStep,
    setVoiceVolumeStep,
    clearAudioCache
} from './engine/audio.js';
import {
    clearStageModels
} from './engine/l2d-stage.js';
import {
    getPlayerName,
    getPlayerId,
    openNameChangePopup,
    openConfigNoticePopup,
    openConfigConfirmPopup,
    copyTextToClipboard
} from './popups.js';
import {
    importStoryOverrideFiles,
    listStoryOverridePacks,
    setStoryOverridePackEnabled,
    deleteStoryOverridePack,
    parseLocalStoryJsonFile
} from './story/story-overrides.js';
import {
    playStory,
    isStoryPlaying,
    getStoryBookmark,
    clearStoryBookmark,
    STORY_AUTO_SPEED_OPTIONS,
    getStorySettings,
    setStorySettings,
    getStoryAutoSpeedLabel
} from './story/story-player.js';
import { clearStoryAssetCache } from './story/story-loader.js';
import { loadScene0Progress, hasWatchedScene0Op, resetScene0Progress } from './scene0-state.js';
import {
    SHOPKEEPER_OPTIONS,
    getShopkeeperMode,
    setShopkeeperMode,
    getShopkeeperModeLabel,
    getShopProgressSummary,
    resetShopState
} from './shop-top.js';
import {
    getMissionProgressSummary,
    resetMissionState
} from './mission/mission-store.js';
import { ramFolderCache } from './viewer/model-assets.js';
import { scenarioCache, voiceCache } from './viewer/scenario-sequence.js';

const CONFIG_COMMON_BG = { dir: 'web', file: 'web_common.ExportJson', id: 'web_common' };
const CONFIG_TAB_TITLES = Object.freeze({
    user: 'Game Settings',
    datas: 'Manage Data'
});

const STORY_CHOICES_KEY = 'mrStorySelectedChoices';
const QUEST_PROGRESS_LOCAL_KEYS = Object.freeze([
    'mrMainQuestClearedBattles',
    'mrMainQuestSeenOutlines',
    'MainQuestSelectPart',
    'SubQuestSelectPart',
    'watchPuellaHistoriaPrologue',
    'watchPuellaHistoriaLastOpening'
]);
const QUEST_PROGRESS_SESSION_KEYS = Object.freeze([
    'mrMainQuestUiState',
    'mrSubQuestUiState',
    'mrCharaQuestUiState',
    'mrEventQuestUiState',
    'mrStoryCollectionUiState'
]);
const SCENE0_OP_KEY = 'watchScene0OP';

function readJsonArrayLength(key) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return 0;
        const arr = JSON.parse(raw);
        return Array.isArray(arr) ? arr.length : 0;
    } catch {
        return 0;
    }
}

function getStoryProgressSummary() {
    const hasBookmark = Boolean(getStoryBookmark());
    const choiceCount = readJsonArrayLength(STORY_CHOICES_KEY);
    const parts = [];
    if (hasBookmark) parts.push('1 bookmark');
    if (choiceCount > 0) parts.push(choiceCount === 1 ? '1 choice' : `${choiceCount} choices`);
    return {
        hasData: parts.length > 0,
        label: parts.length > 0 ? `${parts.join(', ')} saved` : 'Nothing saved'
    };
}

function getQuestProgressSummary() {
    const battleCount = readJsonArrayLength('mrMainQuestClearedBattles');
    const outlineCount = readJsonArrayLength('mrMainQuestSeenOutlines');
    let watchedPhIntros = false;
    let hasPartSelection = false;
    try {
        watchedPhIntros = localStorage.getItem('watchPuellaHistoriaPrologue') === 'true'
            || localStorage.getItem('watchPuellaHistoriaLastOpening') === 'true';
        hasPartSelection = Boolean(
            localStorage.getItem('MainQuestSelectPart') || localStorage.getItem('SubQuestSelectPart')
        );
    } catch {}

    const parts = [];
    if (battleCount > 0) parts.push(battleCount === 1 ? '1 battle cleared' : `${battleCount} battles cleared`);
    if (outlineCount > 0) parts.push(outlineCount === 1 ? '1 outline seen' : `${outlineCount} outlines seen`);
    if (watchedPhIntros) parts.push('Intros watched');

    const hasData = parts.length > 0 || hasPartSelection;
    return {
        hasData,
        label: parts.length > 0 ? parts.join(', ') : (hasPartSelection ? 'Chapter selection saved' : 'Default')
    };
}

function getScene0ProgressSummary() {
    const p = loadScene0Progress();
    const watchedOp = hasWatchedScene0Op();
    let dayCount = 0;
    for (const days of Object.values(p.clearedDays || {})) {
        if (Array.isArray(days)) dayCount += days.length;
    }
    let sideCount = 0;
    for (const eps of Object.values(p.clearedSideStories || {})) {
        if (Array.isArray(eps)) sideCount += eps.length;
    }

    const parts = [];
    if (p.unlockAll) parts.push('All unlocked');
    if (dayCount > 0) parts.push(dayCount === 1 ? '1 day cleared' : `${dayCount} days cleared`);
    if (sideCount > 0) parts.push(sideCount === 1 ? '1 side story' : `${sideCount} side stories`);
    if (watchedOp) parts.push('OP watched');

    const hasOther = Boolean(p.beforeFilm1AnimSeen || p.lastFilmKey || (p.battleDifficulty && p.battleDifficulty !== 1));
    const hasData = parts.length > 0 || hasOther;
    return {
        hasData,
        label: parts.length > 0 ? parts.join(', ') : (hasOther ? 'State saved' : 'Default')
    };
}

function clearStoryProgress() {
    clearStoryBookmark();
    try { localStorage.removeItem(STORY_CHOICES_KEY); } catch {}
}

function clearQuestProgress() {
    for (const key of QUEST_PROGRESS_LOCAL_KEYS) {
        try { localStorage.removeItem(key); } catch {}
    }
    for (const key of QUEST_PROGRESS_SESSION_KEYS) {
        try { sessionStorage.removeItem(key); } catch {}
    }
}

function clearScene0Progress() {
    resetScene0Progress();
    try { localStorage.removeItem(SCENE0_OP_KEY); } catch {}
}

async function clearRuntimeCaches() {
    clearStoryAssetCache();
    clearBgCache();
    clearAudioCache();
    ramFolderCache.clear();
    scenarioCache.clear();
    voiceCache.clear();
    if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
        try {
            const keys = await caches.keys();
            await Promise.all(keys.map((k) => caches.delete(k)));
        } catch {}
    }
}

let activeController = null;
let shopkeeperPopupController = null;
let shopkeeperPopupEl = null;
let configTopActive = false;
let configRequestToken = 0;

function closeShopkeeperPopup({ immediate = false } = {}) {
    if (shopkeeperPopupController) {
        shopkeeperPopupController.abort();
        shopkeeperPopupController = null;
    }
    const el = shopkeeperPopupEl;
    shopkeeperPopupEl = null;
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.remove('show');
    if (!el) return;
    if (immediate) {
        el.remove();
        return;
    }
    el.classList.remove('open');
    el.classList.add('close');
    setTimeout(() => el.remove(), 200);
}

function ensureConfigPopupArea() {
    let area = document.getElementById('popupArea');
    if (!area) {
        area = document.createElement('div');
        area.id = 'popupArea';
        const curtain = document.createElement('div');
        curtain.id = 'popupCurtain';
        area.appendChild(curtain);
        document.body.appendChild(area);
    }
    return area;
}

function applyConfigPopupScale(inner) {
    if (!inner) return;
    const scale = window.cameraContainer?.scale?.x || 1;
    inner.style.transformOrigin = 'center center';
    inner.style.transform = `scale(${scale})`;
}

function openShopkeeperPickerPopup({ onSelect } = {}) {
    closeShopkeeperPopup({ immediate: true });
    const popupArea = ensureConfigPopupArea();
    if (!popupArea) return;

    let selectedMode = getShopkeeperMode();
    const curtain = document.getElementById('popupCurtain');
    if (curtain) curtain.classList.add('show');

    const el = document.createElement('div');
    el.className = 'popupContent typeA shopkeeperPop open';
    el.innerHTML = `
        <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle">Shopkeeper</p>
            <div class="popupTextArea">
                <div class="shopkeeperList">
                    ${SHOPKEEPER_OPTIONS.map((opt) => `
                        <div class="commonFrame4 wrap se_decide TE shopkeeperOpt${opt.id === selectedMode ? ' current' : ''}" data-mode="${opt.id}">
                            <span class="optName">${opt.label}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
            <div class="shopkeeperBtnWrap">
                <span class="btn b_pink se_decide TE" id="shopkeeperDecide"><span class="b_screen"></span>Set</span>
            </div>
        </div>
    `;
    popupArea.appendChild(el);
    shopkeeperPopupEl = el;

    const innerEl = el.querySelector('.popupInner');
    applyConfigPopupScale(innerEl);

    shopkeeperPopupController = new AbortController();
    const { signal } = shopkeeperPopupController;

    const onResize = () => applyConfigPopupScale(innerEl);
    window.addEventListener('resize', onResize, { signal });
    window.addEventListener('mrv2:viewportChange', onResize, { signal });

    const handleClose = (e) => {
        if (e) e.preventDefault();
        closeShopkeeperPopup();
    };
    el.querySelectorAll('.popupCloseBtn').forEach((btn) => {
        btn.addEventListener('click', handleClose, { signal });
    });
    curtain?.addEventListener('click', handleClose, { signal });

    const listEl = el.querySelector('.shopkeeperList');
    listEl?.addEventListener('click', (e) => {
        const row = e.target.closest('.shopkeeperOpt');
        if (!row) return;
        e.preventDefault();
        selectedMode = row.dataset.mode;
        listEl.querySelectorAll('.shopkeeperOpt.current').forEach((n) => n.classList.remove('current'));
        row.classList.add('current');
    }, { signal });

    el.querySelector('#shopkeeperDecide')?.addEventListener('click', (e) => {
        e.preventDefault();
        const nextMode = setShopkeeperMode(selectedMode);
        if (typeof onSelect === 'function') onSelect(nextMode);
        closeShopkeeperPopup();
    }, { signal });
}

function syncConfigControls() {
    const nameEl = document.getElementById('configUserName');
    const idEl = document.getElementById('configPlayerId');
    const shopkeeperEl = document.getElementById('configShopkeeper');
    const autoSpeedEl = document.getElementById('configStoryAutoSpeed');
    const instantTextEl = document.getElementById('configStoryInstantText');
    const scene0ExedraEl = document.getElementById('configStoryScene0Exedra');
    const bgmSlider = document.getElementById('bgmSlider');
    const soundSlider = document.getElementById('soundSlider');
    const voiceSlider = document.getElementById('voiceSlider');

    if (nameEl) nameEl.textContent = getPlayerName();
    if (idEl) idEl.textContent = getPlayerId();
    if (shopkeeperEl) shopkeeperEl.textContent = getShopkeeperModeLabel();
    const storySettings = getStorySettings();
    if (autoSpeedEl) autoSpeedEl.textContent = getStoryAutoSpeedLabel(storySettings.autoSpeed);
    if (instantTextEl) instantTextEl.textContent = storySettings.instantText ? 'On' : 'Off';
    if (scene0ExedraEl) scene0ExedraEl.textContent = storySettings.scene0ExedraMedia ? 'On' : 'Off';

    const steps = getVolumeSteps();
    if (bgmSlider) bgmSlider.value = String(steps.bgm);
    if (soundSlider) soundSlider.value = String(steps.se);
    if (voiceSlider) voiceSlider.value = String(steps.voice);
}

function setupConfigTopView() {
    resetConfigTop();
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('ConfigTop');
    if (!root) return;

    syncConfigControls();

    const bgmSlider = document.getElementById('bgmSlider');
    const soundSlider = document.getElementById('soundSlider');
    const voiceSlider = document.getElementById('voiceSlider');

    bgmSlider?.addEventListener('input', (e) => {
        setBgmVolumeStep(Number(e.target.value));
    }, { signal });

    soundSlider?.addEventListener('input', (e) => {
        setSeVolumeStep(Number(e.target.value));
    }, { signal });

    soundSlider?.addEventListener('change', (e) => {
        const val = Number(e.target.value);
        if (val > 0) startSe(1008);
    }, { signal });

    voiceSlider?.addEventListener('input', (e) => {
        setVoiceVolumeStep(Number(e.target.value));
    }, { signal });

    document.getElementById('nameChange')?.addEventListener('click', (e) => {
        e.preventDefault();
        openNameChangePopup({
            currentName: getPlayerName(),
            onSave: (newName) => {
                const nameEl = document.getElementById('configUserName');
                if (nameEl) nameEl.textContent = newName;
            }
        });
    }, { signal });

    document.getElementById('idCopy')?.addEventListener('click', (e) => {
        e.preventDefault();
        copyTextToClipboard(getPlayerId()).then(() => {
            openConfigNoticePopup('Player ID', 'Copied to your clipboard.', 'OK');
        });
    }, { signal });

    document.getElementById('shopkeeperChange')?.addEventListener('click', (e) => {
        e.preventDefault();
        openShopkeeperPickerPopup({
            onSelect: (mode) => {
                const el = document.getElementById('configShopkeeper');
                if (el) el.textContent = getShopkeeperModeLabel(mode);
            }
        });
    }, { signal });

    document.getElementById('storyAutoSpeedChange')?.addEventListener('click', (e) => {
        e.preventDefault();
        const cur = getStorySettings().autoSpeed;
        const idx = STORY_AUTO_SPEED_OPTIONS.findIndex((o) => o.id === cur);
        const nextOpt = STORY_AUTO_SPEED_OPTIONS[(idx + 1) % STORY_AUTO_SPEED_OPTIONS.length];
        setStorySettings({ autoSpeed: nextOpt.id });
        const el = document.getElementById('configStoryAutoSpeed');
        if (el) el.textContent = nextOpt.label;
    }, { signal });

    document.getElementById('storyInstantTextChange')?.addEventListener('click', (e) => {
        e.preventDefault();
        const next = setStorySettings({ instantText: !getStorySettings().instantText });
        const el = document.getElementById('configStoryInstantText');
        if (el) el.textContent = next.instantText ? 'On' : 'Off';
    }, { signal });

    document.getElementById('storyScene0ExedraChange')?.addEventListener('click', (e) => {
        e.preventDefault();
        const next = setStorySettings({ scene0ExedraMedia: !getStorySettings().scene0ExedraMedia });
        const el = document.getElementById('configStoryScene0Exedra');
        if (el) el.textContent = next.scene0ExedraMedia ? 'On' : 'Off';
        clearStoryAssetCache();
    }, { signal });

    const configWrap = root.querySelector('#configWrap');
    const listTitle = root.querySelector('#listTitle');
    const tabItems = root.querySelectorAll('#menuPanel .common_tab li.se_tabs');
    const packsWrap = root.querySelector('#storyOverridePacksWrap');
    const resetProgressWrap = root.querySelector('#resetProgressWrap');
    const cacheClearBtn = root.querySelector('#cacheClearBtn');
    const importBtn = root.querySelector('#storyOverrideImportBtn');
    const importInput = root.querySelector('#storyOverrideFileInput');
    const localPlayBtn = root.querySelector('#storyLocalPlayBtn');
    const localPlayInput = root.querySelector('#storyLocalPlayInput');

    const renderProgressRows = () => {
        if (!resetProgressWrap || signal.aborted) return;
        const summaries = {
            story: getStoryProgressSummary(),
            quest: getQuestProgressSummary(),
            scene0: getScene0ProgressSummary(),
            shop: getShopProgressSummary(),
            mission: getMissionProgressSummary()
        };
        for (const [key, info] of Object.entries(summaries)) {
            const statusEl = resetProgressWrap.querySelector(`[data-status="${key}"]`);
            const btnEl = resetProgressWrap.querySelector(`[data-reset-btn="${key}"]`);
            if (statusEl) statusEl.textContent = info.label;
            if (btnEl) btnEl.classList.toggle('off', !info.hasData);
        }
    };

    const switchConfigTab = (tabType) => {
        if (!CONFIG_TAB_TITLES[tabType]) return;
        tabItems.forEach((li) => {
            li.classList.toggle('current', li.dataset.type === tabType);
        });
        if (configWrap) {
            configWrap.classList.remove('user', 'datas');
            configWrap.classList.add(tabType);
        }
        if (listTitle) {
            listTitle.textContent = CONFIG_TAB_TITLES[tabType];
        }
        const userWrapEl = root.querySelector('#userWrap');
        const dataWrapEl = root.querySelector('#dataWrap');
        if (userWrapEl) userWrapEl.scrollTop = 0;
        if (dataWrapEl) dataWrapEl.scrollTop = 0;
        if (tabType === 'datas') {
            renderOverridePacks();
            renderProgressRows();
        }
    };

    const renderOverridePacks = async () => {
        if (!packsWrap || signal.aborted) return;
        const packs = await listStoryOverridePacks();
        if (signal.aborted) return;

        packsWrap.innerHTML = '';

        if (packs.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'overrideEmpty';
            empty.textContent = 'No override packs imported.';
            packsWrap.appendChild(empty);
            return;
        }

        for (const pack of packs) {
            const row = document.createElement('div');
            row.className = `overridePackRow${pack.enabled ? ' on' : ''}`;
            row.dataset.packId = pack.id;

            const check = document.createElement('span');
            check.className = 'checkBox se_decide';
            check.title = pack.enabled ? 'Disable override pack' : 'Enable override pack';

            const meta = document.createElement('span');
            meta.className = 'overridePackMeta';

            const nameEl = document.createElement('span');
            nameEl.className = 'overridePackName';
            nameEl.textContent = pack.name;
            nameEl.title = pack.name;

            const countEl = document.createElement('span');
            countEl.className = 'overridePackCount';
            const label = pack.count === 1 ? '1 story' : `${pack.count} stories`;
            countEl.textContent = pack.enabled ? `${label} (Active)` : `${label} (Disabled)`;

            meta.appendChild(nameEl);
            meta.appendChild(countEl);

            const delBtn = document.createElement('span');
            delBtn.className = 'btn sb_gold_01 TE se_decide overrideDeleteBtn';
            delBtn.innerHTML = '<span class="b_screen"></span>Delete';

            row.appendChild(check);
            row.appendChild(meta);
            row.appendChild(delBtn);
            packsWrap.appendChild(row);
        }
    };

    tabItems.forEach((li) => {
        li.addEventListener('click', (e) => {
            e.preventDefault();
            const type = li.dataset.type;
            if (type && CONFIG_TAB_TITLES[type]) {
                switchConfigTab(type);
            }
        }, { signal });
    });

    switchConfigTab('user');

    packsWrap?.addEventListener('click', async (e) => {
        const row = e.target.closest('.overridePackRow');
        if (!row) return;
        const packId = row.dataset.packId;
        if (!packId) return;

        if (e.target.closest('.overrideDeleteBtn')) {
            e.preventDefault();
            await deleteStoryOverridePack(packId);
            await renderOverridePacks();
            return;
        }
        if (e.target.closest('.checkBox')) {
            e.preventDefault();
            const nextEnabled = !row.classList.contains('on');
            await setStoryOverridePackEnabled(packId, nextEnabled);
            await renderOverridePacks();
        }
    }, { signal });

    importBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (importInput) {
            importInput.value = '';
            importInput.click();
        }
    }, { signal });

    importInput?.addEventListener('change', async () => {
        const files = importInput.files;
        if (!files || files.length === 0) return;
        try {
            const res = await importStoryOverrideFiles(files);
            await renderOverridePacks();
            if (res.totalStories > 0) {
                const storyWord = res.totalStories === 1 ? 'story' : 'stories';
                const packWord = res.packsAdded === 1 ? 'pack' : 'packs';
                openConfigNoticePopup(
                    'Story Override Packs',
                    `Imported ${res.totalStories} ${storyWord} in ${res.packsAdded} ${packWord}.`,
                    'OK'
                );
            } else {
                openConfigNoticePopup(
                    'Story Override Packs',
                    'No valid Magia Record story JSON files were found.',
                    'OK'
                );
            }
        } catch (err) {
            console.error('[config-top] Failed to import override pack:', err);
            openConfigNoticePopup(
                'Story Override Packs',
                err?.message || 'Failed to import override pack.',
                'OK'
            );
        } finally {
            importInput.value = '';
        }
    }, { signal });

    localPlayBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isStoryPlaying()) return;
        if (localPlayInput) {
            localPlayInput.value = '';
            localPlayInput.click();
        }
    }, { signal });

    localPlayInput?.addEventListener('change', async () => {
        const file = localPlayInput.files?.[0];
        localPlayInput.value = '';
        if (!file || isStoryPlaying()) return;
        try {
            const parsed = await parseLocalStoryJsonFile(file);
            await playStory([parsed.storyId], {
                title: parsed.fileName,
                inlineStoryJson: parsed.json
            });
            if (configTopActive && !signal.aborted) {
                renderProgressRows();
                const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
                if (configTopActive && !signal.aborted) {
                    await startBgm(savedBg.bgmFile, { autoplay: true }).catch(() => {});
                }
            }
        } catch (err) {
            console.error('[config-top] Failed to play local story JSON:', err);
            openConfigNoticePopup(
                'Play Local Story JSON',
                err?.message || 'Failed to load story JSON.',
                'OK'
            );
        }
    }, { signal });

    resetProgressWrap?.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-reset-btn]');
        if (!btn || btn.classList.contains('off')) return;
        e.preventDefault();
        const kind = btn.dataset.resetBtn;
        if (kind === 'story') {
            openConfigConfirmPopup({
                title: 'Reset Story Data',
                message: 'Clear your saved story bookmark and selected dialogue choices?',
                confirmLabel: 'Reset',
                onConfirm: () => {
                    clearStoryProgress();
                    renderProgressRows();
                    openConfigNoticePopup('Manage Data', 'Story bookmark and choice history have been reset.', 'OK');
                }
            });
        } else if (kind === 'quest') {
            openConfigConfirmPopup({
                title: 'Reset Quest Progress',
                message: 'Reset cleared battles, seen chapter outlines, and watched Puella Historia intros?',
                confirmLabel: 'Reset',
                onConfirm: () => {
                    clearQuestProgress();
                    renderProgressRows();
                    openConfigNoticePopup('Manage Data', 'Quest and intro progress has been reset.', 'OK');
                }
            });
        } else if (kind === 'scene0') {
            openConfigConfirmPopup({
                title: 'Reset Scene 0 Progress',
                message: 'Reset all Scene 0 cleared films, side stories, unlock state, and watched OP?',
                confirmLabel: 'Reset',
                onConfirm: () => {
                    clearScene0Progress();
                    renderProgressRows();
                    openConfigNoticePopup('Manage Data', 'Scene 0 progress has been reset.', 'OK');
                }
            });
        } else if (kind === 'shop') {
            openConfigConfirmPopup({
                title: 'Reset Shop Data',
                message: 'Reset all simulated shop currency balances and purchased item stock?',
                confirmLabel: 'Reset',
                onConfirm: () => {
                    resetShopState();
                    renderProgressRows();
                    openConfigNoticePopup('Manage Data', 'Shop balances and purchases have been reset.', 'OK');
                }
            });
        } else if (kind === 'mission') {
            openConfigConfirmPopup({
                title: 'Reset Mission Progress',
                message: 'Reset all claimed Missions, Doppel Challenges, and Stamp Cards back to their default state?',
                confirmLabel: 'Reset',
                onConfirm: () => {
                    resetMissionState();
                    renderProgressRows();
                    openConfigNoticePopup('Manage Data', 'Mission progress has been reset.', 'OK');
                }
            });
        }
    }, { signal });

    cacheClearBtn?.addEventListener('click', (e) => {
        e.preventDefault();
        openConfigConfirmPopup({
            title: 'Clear Cache',
            message: 'Clear cached stories, backgrounds, Live2D models, and audio? Settings and progress will not be affected.',
            confirmLabel: 'Clear',
            onConfirm: async () => {
                await clearRuntimeCaches();
                openConfigNoticePopup('Clear Cache', 'Cache has been cleared.', 'OK');
            }
        });
    }, { signal });

    root.addEventListener('pointerdown', (e) => {
        const btn = e.target.closest('#ConfigTop .sb_gold_01:not(.off), #ConfigTop .b_pink:not(.off)');
        if (btn) btn.classList.add('touch');
    }, { signal });

    const clearTouch = () => {
        root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });
}

export function resetConfigTop() {
    closeShopkeeperPopup({ immediate: true });
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}

export async function enterConfigTop({ onBeforeReveal, hadLive2d = false } = {}) {
    configTopActive = true;
    const token = ++configRequestToken;

    const step1Start = performance.now();
    let bgTarget = CONFIG_COMMON_BG;
    const bgPreloadTask = preloadBg(CONFIG_COMMON_BG).catch((err) => {
        console.warn('[config-top] web_common BG preload failed, falling back:', err);
        bgTarget = 'bg/web/web_0015.ExportJson';
        return preloadBg(bgTarget).catch(() => {});
    });

    const bgmTask = (async () => {
        const savedBg = getCommittedHomeBg() || await resolveSavedHomeBackground();
        if (token !== configRequestToken || !configTopActive) return;
        setCommittedHomeBg(savedBg);
        await startBgm(savedBg.bgmFile, { autoplay: true }).catch((err) => {
            console.warn('[config-top] BGM load failed, falling back to default:', err);
            return startBgm(DEFAULT_HOME_BGM_FILE, { autoplay: true }).catch(() => {});
        });
    })();

    await Promise.all([bgPreloadTask, bgmTask]);
    if (token !== configRequestToken || !configTopActive) return;

    if (hadLive2d) {
        const elapsed = performance.now() - step1Start;
        if (elapsed < 200) {
            await new Promise((r) => setTimeout(r, 200 - elapsed));
        }
        if (token !== configRequestToken || !configTopActive) return;
    }

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);

    document.body.classList.remove('connecting');
    clearStageModels();
    await changeBg(bgTarget, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch((err) => {
        console.warn('[config-top] web_common BG failed, falling back:', err);
        return changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true });
    });
    if (token !== configRequestToken || !configTopActive) return;

    setupConfigTopView();
    const root = document.getElementById('ConfigTop');
    root?.classList.remove('fadein');
    if (typeof onBeforeReveal === 'function') {
        onBeforeReveal();
    }
    if (root) {
        void root.offsetWidth;
        root.classList.add('fadein');
    }
}

export function leaveConfigTop() {
    configTopActive = false;
    configRequestToken++;
    document.getElementById('ConfigTop')?.classList.remove('fadein');
    resetConfigTop();
}
