// magica/js/scene0-battle.js — Scene0 Battle Select (visual / info-only showcase, #/Scene0BattleSelect).

import { magicaUrl } from './paths.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { isDragScrollActive } from './engine/common-events.js';
import {
    SCENE0_BGM,
    SCENE0_STORY_BG_AFTER,
    loadScene0Catalog,
    isScene0UnlockAll,
    getScene0BattleDifficulty,
    setScene0BattleDifficulty,
} from './scene0-state.js';

let activeToken = 0;
let cachedCatalog = null;
let boundRoot = null;
let activePopupEl = null;

function closeBattlePopup() {
    if (activePopupEl) {
        activePopupEl.remove();
        activePopupEl = null;
    }
}

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function openDifficultyPopup(root) {
    closeBattlePopup();
    const currentLevel = getScene0BattleDifficulty();
    const levels = (cachedCatalog?.battles || []).length
        ? cachedCatalog.battles
        : [
            { level: 1, title: 'Difficult' },
            { level: 2, title: 'Perilous' },
            { level: 3, title: 'Despair' },
        ];

    const curtain = document.createElement('div');
    curtain.className = 'scene0PopupCurtain popupContent typeC scene0BattleSelectChangeDifficultyLevelPopup';

    const inner = document.createElement('div');
    inner.className = 'popupInner';
    inner.innerHTML = `
        <span class="closeDefault se_cancel popupCloseBtn TE" role="button" tabindex="0" aria-label="Close"></span>
        <div class="popupTitle"><span class="titleImg"></span></div>
        <div class="popupTextArea">
            <div class="btnListSec">
                <ul id="btnList" class="level${currentLevel}"></ul>
            </div>
        </div>
    `;

    const btnList = inner.querySelector('#btnList');
    for (const lv of levels) {
        const li = document.createElement('li');
        li.className = `changeBtnSec level${lv.level}`;
        li.innerHTML = `
            <div class="checkIcon"></div>
            <div class="changeBtn TE se_decide" data-id="${lv.level}">${escapeHtml(lv.title)}</div>
        `;
        li.querySelector('.changeBtn')?.addEventListener('click', () => {
            setScene0BattleDifficulty(lv.level);
            closeBattlePopup();
            renderBattleBoard(root, cachedCatalog);
        });
        btnList.appendChild(li);
    }

    inner.querySelector('.closeDefault')?.addEventListener('click', closeBattlePopup);
    curtain.addEventListener('click', (e) => {
        if (e.target === curtain) closeBattlePopup();
    });

    curtain.appendChild(inner);
    (document.getElementById('ui-layer') || document.body).appendChild(curtain);
    activePopupEl = curtain;
}

function openBossDetailPopup(levelObj, quest) {
    closeBattlePopup();

    const curtain = document.createElement('div');
    curtain.className = 'scene0PopupCurtain popupContent typeA scene0BattleSelectBossPopup';

    const bossImgUrl = magicaUrl(`resource/image_web/page/quest/scene0/battleSelect/battle_detail/boss/img_boss_battle${quest.id}.png`);
    const chestUrl = magicaUrl('resource/image_web/common/treasure/gold_close.png');
    const missions = quest.missions && quest.missions.length ? quest.missions : ['Clear'];
    const missionsHtml = missions
        .map((m) => `<li>${escapeHtml(m)}</li>`)
        .join('');

    const inner = document.createElement('div');
    inner.className = 'popupInner';
    inner.innerHTML = `
        <span class="closeDefault se_cancel popupCloseBtn TE" role="button" tabindex="0" aria-label="Close"></span>
        <div class="popupTitle">
            <span class="badgeDifficultyLevel level${levelObj.level}"></span>
            <span class="battleTitle battle${quest.id}"></span>
        </div>
        <div class="popupTextArea">
            <div class="bossSec">
                <div class="bossImg">
                    <img src="${bossImgUrl}" alt="${escapeHtml(quest.bossName)}">
                </div>
                <div class="bossInfo">
                    <div class="bossName">${escapeHtml(quest.bossName)}</div>
                </div>
            </div>
            <div class="questSec">
                <div class="missionSec">
                    <div class="missionTitle"></div>
                    <div class="treasure">
                        <div class="title"></div>
                        <img class="treasureImg" src="${chestUrl}" alt="">
                    </div>
                    <ul class="missionList">${missionsHtml}</ul>
                </div>
                <div class="rewardSec">
                    <div class="rewardTitle"></div>
                    <div class="rewardItemList"></div>
                </div>
                <p class="apSec">
                    <span class="title">AP Cost</span>
                    <span class="num">${quest.ap}</span>
                </p>
                <div class="decideBtn off" title="Combat is not available in viewer mode"></div>
            </div>
        </div>
    `;

    inner.querySelector('.closeDefault')?.addEventListener('click', closeBattlePopup);
    curtain.addEventListener('click', (e) => {
        if (e.target === curtain) closeBattlePopup();
    });

    curtain.appendChild(inner);
    (document.getElementById('ui-layer') || document.body).appendChild(curtain);
    activePopupEl = curtain;
}

function renderBattleBoard(root, catalog) {
    const board = root.querySelector('#scene0BattleBoard');
    if (!board || !catalog) return;

    const level = getScene0BattleDifficulty();
    const levelObj = (catalog.battles || []).find((b) => b.level === level) || catalog.battles?.[0];
    if (!levelObj) return;

    board.className = `listSec level${levelObj.level}`;
    board.innerHTML = '';

    const badgeClass = isScene0UnlockAll() ? 'clear' : 'new';

    for (const q of levelObj.quests || []) {
        const sec = document.createElement('div');
        sec.className = 'battleBtnSec';
        sec.innerHTML = `
            <div class="battleBtn battle${q.id} ${badgeClass}">
                <div class="badge"></div>
                <div class="tapSec TE se_decide" role="button" tabindex="0" aria-label="${escapeHtml(q.bossName)}"></div>
            </div>
        `;
        sec.querySelector('.tapSec')?.addEventListener('click', (e) => {
            e.preventDefault();
            if (isDragScrollActive()) return;
            openBossDetailPopup(levelObj, q);
        });
        board.appendChild(sec);
    }
}

function bindBattleEvents(root) {
    if (boundRoot === root) return;
    boundRoot = root;

    root.querySelector('#changeDifficultyLevelBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        openDifficultyPopup(root);
    });
}

export function handleScene0BattleBack() {
    if (activePopupEl) {
        closeBattlePopup();
        return true;
    }
    return false;
}

export async function enterScene0Battle({ onReveal } = {}) {
    const token = ++activeToken;
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    const root = document.getElementById('Scene0BattleSelect');
    if (!root) return;

    prepareBgm(SCENE0_BGM);
    const catalog = await loadScene0Catalog();
    if (token !== activeToken) return;
    cachedCatalog = catalog;

    startBgm(SCENE0_BGM, { crossfadeMs: 1500 }).catch(() => {});
    await preloadBg(SCENE0_STORY_BG_AFTER).catch(() => {});
    if (token !== activeToken) return;
    document.body.classList.remove('connecting');
    await changeBg(SCENE0_STORY_BG_AFTER, { visible: true, autoplay: true, crossfadeMs: 250, waitForCrossfade: true }).catch(() => {});
    if (token !== activeToken) return;

    bindBattleEvents(root);
    renderBattleBoard(root, catalog);
    await onReveal?.();
}

export function leaveScene0Battle() {
    activeToken++;
    closeBattlePopup();
}
