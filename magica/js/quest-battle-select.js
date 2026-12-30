// magica/js/quest-battle-select.js — Episode / Battle Select (#/QuestBattleSelect/<sectionId>) controller.

import { magicaUrl, repoUrl } from './paths.js';
import { changeBg, preloadBg, removeBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { startBgm } from './engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    clearStageModels,
    loadOutfitModels,
    setModelFadeAlpha,
    fadeModelTo,
    cancelModelFades,
    bumpOutfitChangeToken,
    getOutfitChangeToken,
    getActiveModelEntries
} from './engine/l2d-stage.js';
import { state, resolveMaReAssetsBase } from './viewer/model.js';
import { playStory, stopStoryPlayer, isStoryPlaying } from './story/story-player.js';
import { markDragScroll, isDragScrollActive } from './engine/common-events.js';
import {
    getPlayerName,
    openStoryOutlinePopup,
    openStoryNoticePopup,
    openStoryGuidePopup,
    closeStoryPopup
} from './popups.js';
import {
    QUEST_BGM,
    loadMainQuestCatalog,
    getMainQuestMode,
    getClearedBattleIds,
    markBattleCleared,
    hasSeenSectionOutline,
    markSectionOutlineSeen,
    resolveRewardIconSrc,
    getBattlesForMode,
    setActiveSpecialChapterId,
    setLastMapPointId
} from './main-quest.js';
import { loadSubQuestCatalog } from './sub-quest.js';
import { loadCharaQuestCatalog } from './chara-quest.js';
import { recordMissionProgress } from './mission/mission-store.js';
import {
    loadPuellaHistoriaCatalog,
    isPuellaHistoriaSectionId,
    PH_COMMON_BG,
    PH_TOP_BGM
} from './puella-historia-top.js';

// Native QuestBattleSelect spawns Live2D at x=280 on 1024px stage (512 - 280 = 232).
const QUEST_BATTLE_X_OFFSET = -232;
const STORAGE_REPLAY_CUTSCENES_KEY = 'mrQuestReplayCutscenes';

let activeController = null;
let routeToken = 0;
let storyGuideCatalogPromise = null;

function loadStoryGuideCatalog() {
    if (!storyGuideCatalogPromise) {
        storyGuideCatalogPromise = fetch(repoUrl('assets/storyGuideCatalog.json'))
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null);
    }
    return storyGuideCatalogPromise;
}

// Debug helper: run `window.__storyGuideAll()` in DevTools console to inspect all Story Guide entries at once.
window.__storyGuideAll = async () => {
    const catalog = await loadStoryGuideCatalog();
    if (!catalog || !catalog.slots) return;
    const allItems = [];
    for (const [slotId, items] of Object.entries(catalog.slots)) {
        for (const it of items) {
            allItems.push({
                ...it,
                note: it.note ? `[${slotId}] ${it.note}` : `[${slotId}]`
            });
        }
    }
    openStoryGuidePopup({
        chapterLabel: `All Entries (${allItems.length})`,
        isFinale: false,
        beforeItems: allItems,
        afterItems: []
    });
    return allItems.length;
};

function getReplayCutscenesEnabled() {
    try {
        const raw = localStorage.getItem(STORAGE_REPLAY_CUTSCENES_KEY);
        if (raw === '0') return false;
    } catch {}
    return true;
}

function setReplayCutscenesEnabled(enabled) {
    try {
        localStorage.setItem(STORAGE_REPLAY_CUTSCENES_KEY, enabled ? '1' : '0');
    } catch {}
}

async function fetchOneShotSpec(sectionId) {
    try {
        const l2dBase = await resolveMaReAssetsBase();
        const resourceBase = String(l2dBase || '').replace(/\/image_native\/live2d_v4\/?$/, '');
        if (!resourceBase) return null;
        const url = `${resourceBase}/scenario/json/oneShot/${sectionId}.json`;
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const json = await resp.json();
        const groups = json?.story ? Object.values(json.story) : [];
        for (const turns of groups) {
            if (!Array.isArray(turns)) continue;
            for (const turn of turns) {
                if (Array.isArray(turn?.chara) && turn.chara.length > 0) {
                    return turn.chara[0];
                }
            }
        }
    } catch {}
    return null;
}

function applyOneShotPose(spec) {
    if (!spec) return;
    const ctrl = state.currentController;
    if (!ctrl) return;
    try {
        if (typeof spec.cheek === 'number') ctrl.setCheek?.(spec.cheek, false);
        if (typeof spec.eyeClose === 'number') {
            if (typeof ctrl.setEyeClosed === 'function') ctrl.setEyeClosed(spec.eyeClose === 1, false);
            else ctrl.setEyeClose?.(spec.eyeClose === 1, false);
        }
        if (typeof spec.tear === 'number') ctrl.setTear?.(spec.tear, false);
        if (typeof spec.soulGem === 'number') ctrl.setSoulGem?.(spec.soulGem, false);
        if (spec.face) ctrl.setExpressionByName?.(spec.face);
        if (typeof spec.motion === 'number') {
            const motionIdx = ctrl.motionIndexByNumber?.get(spec.motion);
            if (motionIdx !== undefined) {
                ctrl.startMotion(ctrl.defaultMotionGroup, motionIdx);
            }
        }
    } catch (err) {
        console.warn('[quest-battle-select] Failed to apply oneShot pose:', err);
    }
}

function waitMs(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function revealSpeakerWithFade(oneShot, token, outfitToken, waitUntilReady) {
    if (waitUntilReady) {
        await waitUntilReady;
        await waitMs(80);
    }
    if (token !== routeToken || outfitToken !== getOutfitChangeToken()) return;
    applyOneShotPose(oneShot);
    const models = getActiveModelEntries();
    for (const model of models) {
        if (!model || model.destroyed) continue;
        setModelFadeAlpha(model, 0);
        model.visible = true;
    }
    await new Promise((r) => requestAnimationFrame(r));
    if (token !== routeToken || outfitToken !== getOutfitChangeToken()) return;
    for (const model of models) {
        if (!model || model.destroyed) continue;
        fadeModelTo(model, 260, 1);
    }
}

async function spawnSectionSpeaker(section, token, waitUntilReady = null) {
    const oneShot = await fetchOneShotSpec(section.oneShotSectionId || section.sectionId);
    if (token !== routeToken) return;

    let charaId = Number(section.charaId) || null;
    let live2dId = '00';
    if (oneShot && Number.isFinite(Number(oneShot.id))) {
        const rawId = String(oneShot.id);
        if (rawId.length >= 6) {
            charaId = Number(rawId.slice(0, -2));
            live2dId = rawId.slice(-2);
        }
    }
    if (!charaId) return;

    setStageContext({ mode: 'detail', portrait: false, menuClosed: false, detailFullscreen: false });
    setStageXOffset(QUEST_BATTLE_X_OFFSET);

    const outfitToken = bumpOutfitChangeToken();
    try {
        const ok = await loadOutfitModels(charaId, live2dId, outfitToken, null, null, null, {
            startHidden: true,
            showConnecting: false
        });
        if (!ok || token !== routeToken || outfitToken !== getOutfitChangeToken()) return;
        await revealSpeakerWithFade(oneShot, token, outfitToken, waitUntilReady);
    } catch (err) {
        // Fallback to default outfit '00' if specific oneShot costume isn't present
        if (live2dId !== '00' && token === routeToken) {
            const fallbackToken = bumpOutfitChangeToken();
            try {
                const ok = await loadOutfitModels(charaId, '00', fallbackToken, null, null, null, {
                    startHidden: true,
                    showConnecting: false
                });
                if (ok && token === routeToken && fallbackToken === getOutfitChangeToken()) {
                    await revealSpeakerWithFade(oneShot, token, fallbackToken, waitUntilReady);
                }
            } catch (err2) {
                console.warn('[quest-battle-select] Speaker Live2D unavailable:', charaId, err2);
            }
        } else {
            console.warn('[quest-battle-select] Speaker Live2D unavailable:', charaId, err);
        }
    }
}

function setMessageHtml(el, rawMessage) {
    el.innerHTML = '';
    const playerName = getPlayerName();
    const text = String(rawMessage || '').replace(/userName/g, playerName);
    const lines = text.replace(/＠/g, '\n').split('\n');
    lines.forEach((line, idx) => {
        if (idx > 0) el.appendChild(document.createElement('br'));
        el.appendChild(document.createTextNode(line));
    });
}

function renderBattleList(listEl, section, battles, missionStrings, clearedSet, { isPh = false, isPhCommon = false } = {}) {
    listEl.innerHTML = '';
    // Magia Record displays battles in descending order (highest BATTLE N at top)
    const descBattles = [...battles].sort((a, b) => (b.idx - a.idx) || (b.id - a.id));
    const frag = document.createDocumentFragment();

    for (const battle of descBattles) {
        const isStoryOnly = battle.type === 'NONE';
        const isCleared = clearedSet.has(Number(battle.id));
        const stateCls = isCleared ? 'comp' : 'new';

        const li = document.createElement('li');
        li.className = `quest se_decide${isStoryOnly ? ' questBattleTypeNONE' : ''}`;
        li.dataset.battleId = String(battle.id);

        const stateEl = document.createElement('span');
        stateEl.className = `questState ${stateCls}`;
        li.appendChild(stateEl);

        const firstView = document.createElement('div');
        firstView.className = 'firstView';

        const titleEl = document.createElement('span');
        titleEl.className = 'questTitle c_white';
        if (isPhCommon) {
            titleEl.textContent = battle.idx === 0 ? 'Prologue' : `STORY ${battle.idx}`;
        } else {
            titleEl.textContent = isPh && battle.title
                ? battle.title
                : `${isStoryOnly ? 'STORY' : 'BATTLE'} ${battle.idx}`;
        }
        firstView.appendChild(titleEl);

        const starsUl = document.createElement('ul');
        starsUl.className = 'mission';
        for (let i = 0; i < 3; i++) {
            const starLi = document.createElement('li');
            if (isCleared) starLi.className = 'cleared';
            starsUl.appendChild(starLi);
        }
        firstView.appendChild(starsUl);
        li.appendChild(firstView);

        const secondView = document.createElement('ul');
        secondView.className = 'secondView';
        const missionIds = Array.isArray(battle.m)
            ? battle.m
            : (Array.isArray(battle.missions) ? battle.missions : []);
        for (let i = 0; i < 3; i++) {
            const mLi = document.createElement('li');
            if (isCleared) mLi.className = 'cleared';
            const desc = missionIds[i] !== undefined ? (missionStrings[missionIds[i]] || '') : '';
            mLi.textContent = desc || '-';
            secondView.appendChild(mLi);
        }
        li.appendChild(secondView);

        const treasure = document.createElement('span');
        treasure.className = 'treasure';
        const tTitle = document.createElement('div');
        tTitle.className = isCleared ? 'title clear' : 'title';
        treasure.appendChild(tTitle);

        const img = document.createElement('img');
        const chest = battle.chest || 'bronze_close';
        img.className = isCleared && battle.rc ? 'itemImg' : 'treasureImg';
        img.src = resolveRewardIconSrc(battle.rc, chest, isCleared);
        img.alt = '';
        img.onerror = () => {
            img.onerror = null;
            img.className = 'treasureImg';
            img.src = magicaUrl(`resource/image_web/common/treasure/${chest}.png`);
        };
        treasure.appendChild(img);
        li.appendChild(treasure);

        if (isPh && !isPhCommon) {
            const diffPill = document.createElement('span');
            diffPill.className = 'pointFrame difficultyFrame';
            diffPill.innerHTML = `Diff.<span>${battle.diff || section.difficulty || '-'}</span>`;
            li.appendChild(diffPill);

            const apPill = document.createElement('span');
            apPill.className = 'pointFrame apFrame';
            apPill.innerHTML = `AP:<span>${battle.ap ?? section.ap ?? 0}</span>`;
            li.appendChild(apPill);
        }

        const touchObj = document.createElement('span');
        touchObj.className = 'touchObj';
        li.appendChild(touchObj);

        frag.appendChild(li);
    }

    listEl.appendChild(frag);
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

function resolvePhSectionView(section, clearedSet, isPhCommon) {
    const stages = Array.isArray(section?.stages) ? section.stages : null;
    if (!stages || stages.length === 0) return section;

    let stage = stages[0];
    const battles = Array.isArray(section.battles) ? section.battles : [];
    if (isPhCommon) {
        // Advance through Present Day Kamihama stages 0..6 as preceding episodes clear
        let maxClearedIdx = -1;
        for (const b of battles) {
            if (clearedSet.has(Number(b.id)) && b.idx > maxClearedIdx) {
                maxClearedIdx = b.idx;
            }
        }
        const targetIdx = Math.min(stages.length - 1, Math.max(0, maxClearedIdx + 1));
        stage = stages[targetIdx] || stages[0];
    } else if (stages.length >= 2) {
        // Eras default to Part 1; switch to Part 2 if all Part 1 battles are cleared
        // or any Part 2 battle is cleared.
        const part1Count = Number(section.part1Count) || 0;
        const part1Battles = battles.filter((b) => b.idx <= part1Count);
        const part2Battles = battles.filter((b) => b.idx > part1Count);
        const allPart1Cleared = part1Battles.length > 0 && part1Battles.every((b) => clearedSet.has(Number(b.id)));
        const anyPart2Cleared = part2Battles.some((b) => clearedSet.has(Number(b.id)));
        if (allPart1Cleared || anyPart2Cleared) {
            stage = stages[1];
        }
    }

    return {
        ...section,
        oneShotSectionId: stage.oneShotSectionId ?? section.oneShotSectionId,
        areaDetailName: stage.areaDetailName ?? section.areaDetailName,
        charaId: stage.charaId ?? section.charaId,
        charaName: stage.charaName ?? section.charaName,
        message: stage.message ?? section.message,
        outline: stage.outline ?? section.outline,
        outlineTitle: stage.outlineTitle ?? section.outlineTitle,
        outlineCardId: stage.outlineCardId ?? section.outlineCardId,
    };
}

function applySectionChrome(root, activeSection) {
    const areaEl = root.querySelector('.areaDetailName');
    if (areaEl) {
        areaEl.textContent = activeSection.areaDetailName || '';
        areaEl.classList.toggle('empty', !activeSection.areaDetailName);
    }
    const charaWrap = root.querySelector('#charaWrap');
    const charaNameEl = root.querySelector('#charaWrap .charaName');
    const serifEl = root.querySelector('#charaWrap .serifFont');
    if (charaNameEl) charaNameEl.textContent = activeSection.charaName || '';
    if (serifEl) setMessageHtml(serifEl, activeSection.message || '');
    if (charaWrap) charaWrap.classList.toggle('empty', !activeSection.charaName && !activeSection.message);
}

export async function enterQuestBattleSelect({ sectionId, fromRoute = null, releaseOutgoing, onConnectingDone, onReveal, onBeforeReveal } = {}) {
    const token = ++routeToken;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }

    setBgWebcamVideo(null);
    setBgPortrait(false);

    const root = document.getElementById('QuestBattleSelect');
    if (!root) return;

    // On Branch -> BattleSelect, keep the map & cursor visible behind Connecting...
    // long enough for the 417ms cursor slide to finish + pause briefly at peak overlap.
    const minConnectMs = fromRoute === 'MainQuestBranch'
        ? 520
        : (fromRoute ? 200 : 0);
    const connectStart = performance.now();

    const numSecId = Number(sectionId);
    const isPhSection = isPuellaHistoriaSectionId(numSecId);
    const isSubSection = numSecId >= 200000 && numSecId < 300000;
    const isCharaSection = numSecId >= 300000 && numSecId < 400000;
    const isCostumeSection = numSecId >= 700000 && numSecId < 800000;
    const isCharaOrCostume = isCharaSection || isCostumeSection;

    const { catalog, index } = isPhSection
        ? await loadPuellaHistoriaCatalog()
        : (isCharaOrCostume
            ? await loadCharaQuestCatalog()
            : (isSubSection ? await loadSubQuestCatalog() : await loadMainQuestCatalog()));
    if (token !== routeToken) return;

    const found = index.sectionById.get(numSecId);
    if (!found) {
        window.location.hash = isPhSection
            ? '#/PuellaHistoriaTop'
            : (isCharaOrCostume ? '#/CharaQuest' : (isSubSection ? '#/SubQuest' : '#/MainQuest'));
        return;
    }

    const { section: rawSection } = found;
    const isPhCommon = isPhSection && found.kind === 'common';
    const initialCleared = getClearedBattleIds();
    let activeSection = isPhSection ? resolvePhSectionView(rawSection, initialCleared, isPhCommon) : rawSection;
    const chapter = found.chapter || { partNo: 1, chapterNoForView: '' };
    if (!isPhSection && !isSubSection && !isCharaOrCostume && (chapter.chapterType === 'BRANCH' || chapter.chapterType === 'SINGLERAID')) {
        setActiveSpecialChapterId(chapter.chapterId);
        setLastMapPointId(activeSection.sectionId);
    }
    const mode = (isPhSection || isSubSection || isCharaOrCostume) ? 'NORMAL' : getMainQuestMode();
    const isChallenge = !isPhSection && !isSubSection && !isCharaOrCostume && mode === 'HARD';
    const battles = isPhSection
        ? (Array.isArray(activeSection.battles) ? activeSection.battles : [])
        : getBattlesForMode(activeSection, mode);
    const allStoryOnly = battles.length > 0 && battles.every((b) => b.type === 'NONE');
    const battleById = new Map(battles.map((b) => [Number(b.id), b]));

    if (isPhSection) {
        root.className = isPhCommon ? 'puellaHistoriaCommonStory MAIN' : 'puellaHistoria MAIN';
    } else {
        const questType = isCostumeSection ? 'COSTUME' : (isCharaSection ? 'CHARA' : (isSubSection ? 'SUB' : 'MAIN'));
        root.className = isCharaOrCostume ? questType : `${questType} season${chapter.partNo}`;
        if (isChallenge) root.classList.add('challenge');
    }
    if (allStoryOnly) root.classList.add('questBattleTypeNONE');

    const storyTypeTextEl = root.querySelector('#questDetail .storyType .text');
    if (storyTypeTextEl) {
        storyTypeTextEl.textContent = isCostumeSection
            ? 'Costume Story'
            : (isCharaSection ? 'Chara Story' : (isSubSection ? 'Another Story' : 'Main Story'));
    }

    // Area location pill + Speaker dialogue box
    applySectionChrome(root, activeSection);

    const section = activeSection;

    // Header badge, title, difficulty, AP
    const chLabelWrap = root.querySelector('#questDetail .chapterLabelWrap');
    const secNoEl = root.querySelector('#questDetail .sectionNo');
    if (chLabelWrap) {
        if (isCharaOrCostume) {
            chLabelWrap.classList.remove('isPrologue');
            chLabelWrap.textContent = '';
        } else {
            const isPrologue = String(chapter.chapterNoForView).toLowerCase() === 'prologue';
            chLabelWrap.classList.toggle('isPrologue', isPrologue);
            if (isPrologue) {
                chLabelWrap.textContent = 'Prologue';
            } else {
                chLabelWrap.innerHTML = `Ch.<span class="chapterNo">${chapter.chapterNoForView}: </span>`;
            }
        }
    }
    if (secNoEl) {
        if (isCostumeSection) {
            secNoEl.textContent = 'Costume';
        } else if (isCharaSection) {
            const idx = Number(section.genericIndex || 0);
            secNoEl.textContent = idx === 4 ? 'Doppel' : `Ep. ${idx}`;
        } else {
            secNoEl.textContent = `Ep. ${section.sectionNo}`;
        }
    }

    const titleEl = root.querySelector('#questDetail .title');
    if (titleEl) titleEl.textContent = section.title || '';

    const firstBattle = battles[0] || null;
    const displayDiff = isChallenge
        ? (firstBattle?.diff ?? section.difficulty ?? '-')
        : (section.difficulty || firstBattle?.diff || '-');
    const displayAp = isChallenge
        ? (firstBattle?.ap ?? section.ap ?? '-')
        : (section.ap || firstBattle?.ap || '-');
    const diffEl = root.querySelector('#questDetail .difficultyVal');
    const apEl = root.querySelector('#questDetail .apVal');
    if (diffEl) diffEl.textContent = String(displayDiff);
    if (apEl) apEl.textContent = String(displayAp);

    // Replay Cutscenes button visual state
    const advSkipBtn = root.querySelector('#advSkipPopBtn');
    const syncReplayBtn = () => {
        if (!advSkipBtn) return;
        const on = getReplayCutscenesEnabled();
        advSkipBtn.classList.toggle('on', on);
        advSkipBtn.classList.toggle('sb_gold_03', on);
        advSkipBtn.classList.toggle('sb_gold_02', !on);
    };
    syncReplayBtn();

    // Story Guide button (Main Story & Puella Historia chapters)
    const storyGuideBtn = root.querySelector('#storyGuideBtn');
    const phStoryGuideBtn = root.querySelector('#phStoryGuideBtn');
    storyGuideBtn?.classList.add('hide');
    phStoryGuideBtn?.classList.add('hide');
    const guideChapterKey = isPhSection
        ? `ph:${section.sectionId}`
        : (!isSubSection && !isCharaSection && !isCostumeSection && chapter?.chapterId
            ? String(chapter.chapterId)
            : null);
    let activeGuideData = null;
    if (guideChapterKey) {
        loadStoryGuideCatalog().then((guideCatalog) => {
            if (token !== routeToken || !guideCatalog?.chapters) return;
            const chInfo = guideCatalog.chapters[guideChapterKey];
            if (!chInfo) return;
            activeGuideData = {
                chapterLabel: chInfo.label,
                releaseDate: chInfo.releaseDate || '',
                isFinale: Boolean(chInfo.isFinale),
                beforeItems: guideCatalog.slots?.[chInfo.before] || [],
                afterItems: guideCatalog.slots?.[chInfo.after] || [],
                tiers: guideCatalog.tiers || []
            };
            if (isPhSection) {
                phStoryGuideBtn?.classList.remove('hide');
            } else {
                storyGuideBtn?.classList.remove('hide');
            }
        });
    }

    // Render battle / story list
    const listEl = root.querySelector('#questLinkList');
    const scrollWrap = root.querySelector('#questLinkListWrap .hiddenWrap');
    if (listEl) {
        listEl.className = 'scrollInner first';
        renderBattleList(listEl, section, battles, catalog.missions || [], getClearedBattleIds(), { isPh: isPhSection, isPhCommon });
    }

    const sectionBgm = isPhCommon
        ? PH_TOP_BGM
        : (isPhSection && section.bgm ? section.bgm : QUEST_BGM);

    // Preload background (web_PuellaHistoria_19093_01.ExportJson for Present Day Kamihama, else bg_adv_<imagePath>.jpg)
    const bgTarget = isPhCommon
        ? PH_COMMON_BG
        : (section.imagePath
            ? { id: `story:bg_adv_${section.imagePath}`, dir: 'story', file: `bg_adv_${section.imagePath}.jpg` }
            : null);
    if (bgTarget) {
        try {
            await preloadBg(bgTarget);
        } catch (err) {
            console.warn('[quest-battle-select] Story BG preload failed:', bgTarget.file, err);
        }
    }
    if (token !== routeToken) return;

    const elapsed = performance.now() - connectStart;
    if (minConnectMs > elapsed) {
        await waitMs(minConnectMs - elapsed);
        if (token !== routeToken) return;
    }

    const useBlackBeat = fromRoute === 'MainQuestBranch' || fromRoute === 'MainQuestSingleRaid';

    let resolveUiFadeDone;
    const uiFadeDonePromise = new Promise((resolve) => { resolveUiFadeDone = resolve; });

    let revealPromise;
    if (useBlackBeat) {
        // Branch/SingleRaid -> BattleSelect: outgoing map/nodes pop to black,
        // UI fades in, then story BG swaps in abruptly from black mid-fade.
        onConnectingDone?.();
        releaseOutgoing?.();
        clearStageModels();
        await removeBg();
        if (token !== routeToken) return;

        startBgm(sectionBgm);

        await waitMs(180);
        if (token !== routeToken) return;

        spawnSectionSpeaker(section, token, uiFadeDonePromise);

        revealPromise = typeof onReveal === 'function'
            ? onReveal()
            : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);
        if (scrollWrap) scrollWrap.scrollTop = 0;

        if (bgTarget) {
            await waitMs(90);
            if (token !== routeToken) return;
            changeBg(bgTarget, { crossfadeMs: 0 }).catch((err) => {
                console.warn('[quest-battle-select] Story BG display failed:', err);
            });
        }
    } else {
        // CharaQuest/MainQuest/SubQuest -> BattleSelect: crossfade BG directly
        // into the episode background without flashing to black.
        onConnectingDone?.();
        releaseOutgoing?.();
        clearStageModels();
        startBgm(sectionBgm);

        spawnSectionSpeaker(section, token, uiFadeDonePromise);

        if (bgTarget) {
            changeBg(bgTarget, { crossfadeMs: fromRoute ? 260 : 0 }).catch((err) => {
                console.warn('[quest-battle-select] Story BG crossfade failed:', err);
            });
        }

        revealPromise = typeof onReveal === 'function'
            ? onReveal()
            : (typeof onBeforeReveal === 'function' ? onBeforeReveal() : null);
        if (scrollWrap) scrollWrap.scrollTop = 0;
    }

    await revealPromise;
    if (token !== routeToken) return;
    resolveUiFadeDone();

    // Show "The Story So Far" outline popup on the first time opening this episode
    if (section.outline && !hasSeenSectionOutline(section.sectionId)) {
        markSectionOutlineSeen(section.sectionId);
        openStoryOutlinePopup({
            title: section.outlineTitle || section.title,
            outline: section.outline,
            defaultCardId: section.outlineCardId || section.defaultCardId || 10011,
            variant: isPhSection ? 'puellaHistoria' : ''
        });
    }

    const controller = new AbortController();
    activeController = controller;
    const { signal } = controller;

    bindTouchFeedback(root, signal);
    if (scrollWrap) bindDragScroll(scrollWrap, signal);

    // Puella Historia Archive & Title buttons
    root.querySelector('#archiveBtn')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        window.location.hash = '#/StoryCollection/puellaHistoria';
    }, { signal });
    root.querySelector('#questDetail .puellaHistoriaTitleImg')?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        window.location.hash = '#/PuellaHistoriaTop';
    }, { signal });

    // Missions view toggle
    root.querySelector('#questDetail .missionBtn')?.addEventListener('click', () => {
        if (isDragScrollActive() || !listEl) return;
        const showingFirst = listEl.classList.contains('first');
        listEl.classList.toggle('first', !showingFirst);
        listEl.classList.toggle('second', showingFirst);
    }, { signal });

    // Replay Cutscenes toggle
    advSkipBtn?.addEventListener('click', () => {
        if (isDragScrollActive()) return;
        setReplayCutscenesEnabled(!getReplayCutscenesEnabled());
        syncReplayBtn();
    }, { signal });

    // Story Guide popup
    const onOpenStoryGuide = () => {
        if (isDragScrollActive() || !activeGuideData) return;
        openStoryGuidePopup(activeGuideData);
    };
    storyGuideBtn?.addEventListener('click', onOpenStoryGuide, { signal });
    phStoryGuideBtn?.addEventListener('click', onOpenStoryGuide, { signal });

    // Launch story sequence when tapping a battle / story row
    listEl?.addEventListener('click', async (e) => {
        if (isDragScrollActive() || isStoryPlaying()) return;
        const questEl = e.target.closest('.quest[data-battle-id]');
        if (!questEl) return;

        const battleId = Number(questEl.dataset.battleId);
        const battle = battleById.get(battleId);
        if (!battle) return;

        const storyIds = Array.isArray(battle.stories) ? battle.stories.filter(Boolean) : [];
        if (storyIds.length === 0) {
            openStoryNoticePopup({
                title: `${battle.type === 'NONE' ? 'STORY' : 'BATTLE'} ${battle.idx}`,
                message: 'This quest has no story scenes (battle gameplay is not implemented yet).'
            });
            return;
        }

        const isReplay = battle.type === 'NONE' ? false : !getReplayCutscenesEnabled();
        if (isReplay && getClearedBattleIds().has(battleId)) {
            openStoryNoticePopup({
                title: 'Replay Cutscenes OFF',
                message: 'Enable "Replay Cutscenes" at the top right to re-read cleared battle cutscenes.'
            });
            return;
        }

        try {
            await playStory(storyIds, {
                title: `${section.title} (${isPhSection && battle.title ? battle.title : `${battle.type === 'NONE' ? 'STORY' : 'BATTLE'} ${battle.idx}`})`,
                allowSave: false
            });
            if (token !== routeToken) return;
            markBattleCleared(battleId);
            try {
                const qt = section.sectionType === 'SUB'
                    ? 'SUB'
                    : section.sectionType === 'CHARA'
                        ? 'CHARA'
                        : section.sectionType === 'EVENT'
                            ? 'EVENT'
                            : 'MAIN';
                recordMissionProgress('CLEAR_QUEST', 1, { questType: qt });
            } catch {}
            const updatedCleared = getClearedBattleIds();
            const curScroll = scrollWrap ? scrollWrap.scrollTop : 0;
            renderBattleList(listEl, activeSection, battles, catalog.missions || [], updatedCleared, { isPh: isPhSection, isPhCommon });
            if (scrollWrap) scrollWrap.scrollTop = curScroll;
            if (isPhSection) {
                const nextSection = resolvePhSectionView(rawSection, updatedCleared, isPhCommon);
                const speakerChanged = nextSection.oneShotSectionId !== activeSection.oneShotSectionId;
                activeSection = nextSection;
                applySectionChrome(root, activeSection);
                if (speakerChanged) {
                    spawnSectionSpeaker(activeSection, token);
                } else {
                    for (const m of getActiveModelEntries()) {
                        if (m && !m.destroyed) m.visible = true;
                    }
                }
            } else {
                // Ensure speaker Live2D remains visible after story overlay restores stage
                for (const m of getActiveModelEntries()) {
                    if (m && !m.destroyed) m.visible = true;
                }
            }
            startBgm(sectionBgm, { autoplay: true }).catch(() => {});
        } catch (err) {
            console.warn('[quest-battle-select] Story playback failed:', storyIds, err);
            if (token === routeToken) {
                startBgm(sectionBgm, { autoplay: true }).catch(() => {});
                openStoryNoticePopup({
                    title: 'Story Unavailable',
                    message: 'Could not load this story scenario.'
                });
            }
        }
    }, { signal });
}

export function leaveQuestBattleSelect() {
    routeToken++;
    stopStoryPlayer();
    closeStoryPopup({ immediate: true });
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    cancelModelFades();
    clearStageModels();
}
