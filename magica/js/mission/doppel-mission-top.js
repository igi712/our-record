// magica/js/mission/doppel-mission-top.js — Doppel Unleashing Challenge (#/DoppelMissionTop/<charaId>) controller

import { magicaUrl } from '../paths.js';
import { changeBg, getImageNativeBase, setBgPortrait, setBgWebcamVideo } from '../engine/bg.js';
import { startBgm, startSe } from '../engine/audio.js';
import { clearStageModels, stopVoice } from '../engine/l2d-stage.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import { isDragScrollActive } from '../engine/common-events.js';
import {
    loadMissionCatalog,
    getDoppelGroupViews,
    claimMission,
    resolveMissionPageLink,
} from './mission-store.js';
import {
    MISSION_BG,
    buildMissionRewardIcon,
    setupVerticalDragScroll,
    openMissionNoticePopup,
    closeMissionPopup,
} from './mission-item-img.js';

let activeController = null;
let enterToken = 0;
let currentCharaId = 1001;
let cachedCatalog = null;
let cachedNativeBase = '';
let claimBusy = false;

function convertDisplayNameHtml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/＠/g, '<br>');
}

function preloadCompleteAnimImages() {
    const files = ['anim_title.png', 'anim_complete.png', 'anim_doppel_mark.png'];
    for (const f of files) {
        const img = new Image();
        img.src = magicaUrl(`resource/image_web/page/mission/doppelMission/common/${f}`);
    }
}

function playDoppelCompleteAnimation(root, signal) {
    root.querySelectorAll('.doppelMissionAnimationDom').forEach((el) => el.remove());

    const overlay = document.createElement('div');
    overlay.className = 'doppelMissionAnimationDom';
    overlay.innerHTML = `
        <div class="animDoms">
            <div class="animTitle"></div>
            <div class="animComplete"></div>
            <div class="animMarks">
                <div class="animMark"></div>
                <div class="animMarkBase"></div>
            </div>
        </div>
        <div id="missionClearBg"></div>
        <div id="missionClearMaskBg"></div>
    `;
    root.appendChild(overlay);

    const maskBg = overlay.querySelector('#missionClearMaskBg');
    const animMark = overlay.querySelector('.animMark');
    const animDoms = overlay.querySelector('.animDoms');

    let canDismiss = false;
    let dismissing = false;

    const triggerSe = () => {
        startSe('se/1603_mission_complete_hca.hca').catch(() => {});
    };

    maskBg?.addEventListener('animationend', triggerSe, { once: true, signal });
    const seFallback = setTimeout(triggerSe, 220);
    signal?.addEventListener('abort', () => clearTimeout(seFallback), { once: true });

    const enableDismiss = () => {
        canDismiss = true;
    };
    animMark?.addEventListener('animationend', enableDismiss, { once: true, signal });
    const dismissFallback = setTimeout(enableDismiss, 850);
    signal?.addEventListener('abort', () => clearTimeout(dismissFallback), { once: true });

    overlay.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!canDismiss || dismissing || isDragScrollActive()) return;
        dismissing = true;
        overlay.classList.add('allAnimationFadeOut');
        const removeEl = () => overlay.remove();
        animDoms?.addEventListener('animationend', removeEl, { once: true, signal });
        setTimeout(removeEl, 450);
    }, { signal });
}

function renderDoppelList(signal) {
    const root = document.getElementById('DoppelMissionTop');
    if (!root || !cachedCatalog) return;

    const groups = getDoppelGroupViews(cachedCatalog);
    const group = groups.find((g) => g.charaNo === currentCharaId);
    if (!group) {
        window.location.hash = '#/MissionTop/DOPPELMISSION';
        return;
    }

    const titleWrap = root.querySelector('#doppelMissionTitleWrap');
    if (titleWrap) {
        titleWrap.style.backgroundImage = `url('${magicaUrl(`resource/image_web/page/mission/doppelMission/${currentCharaId}01/doppel_mission_title.png`)}')`;
    }

    const charaImg = root.querySelector('#doppelMissionCharaImg');
    if (charaImg && cachedNativeBase) {
        charaImg.src = `${cachedNativeBase}/mini/image/mini_${currentCharaId}01_s.png`;
    }

    const receiveCntEl = root.querySelector('#receiveCnt');
    const totalCntEl = root.querySelector('#doppelMissionTotalCnt');
    const gaugeInner = root.querySelector('#doppelMissionGaugeInner');
    if (receiveCntEl) receiveCntEl.textContent = String(group.receivedCount);
    if (totalCntEl) totalCntEl.textContent = String(group.totalLength);
    if (gaugeInner) gaugeInner.style.width = `${group.progressPercent}%`;

    const scrollInner = root.querySelector('#doppelMissionScrollInner');
    if (!scrollInner) return;
    scrollInner.innerHTML = '';

    if (group.entries.length === 0) {
        scrollInner.innerHTML = '<p class="noMission">There are no available Missions</p>';
        return;
    }

    const frag = document.createDocumentFragment();
    for (const entry of group.entries) {
        const c = entry.challenge;
        const row = document.createElement('div');
        row.className = 'challenge';
        row.dataset.challengeId = String(entry.challengeId);

        if (entry.isClear) {
            const clearIcon = document.createElement('div');
            clearIcon.className = 'clearIcon';
            row.appendChild(clearIcon);

            const recBtn = document.createElement('div');
            recBtn.className = 'receiveBtn btn b_pink TE se_decide';
            recBtn.innerHTML = '<span class="b_screen"></span>Receive';
            recBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isDragScrollActive() || claimBusy) return;
                claimBusy = true;
                const res = claimMission('doppel', entry.challengeId, cachedCatalog);
                if (!res.ok) {
                    claimBusy = false;
                    return;
                }
                openMissionNoticePopup({
                    html: 'Mission Reward(s) Received<br><br>※The Item can be found in your inventory.',
                    onClose: () => {
                        claimBusy = false;
                        const updated = getDoppelGroupViews(cachedCatalog).find((g) => g.charaNo === currentCharaId);
                        if (!updated) return;
                        if (receiveCntEl) receiveCntEl.textContent = String(updated.receivedCount);
                        if (gaugeInner) gaugeInner.style.width = `${updated.progressPercent}%`;
                        startSe('se/1007_gageup_hca.hca').catch(() => {});
                        row.remove();
                        if (updated.receivedCount >= updated.totalLength) {
                            scrollInner.innerHTML = '<p class="noMission">There are no available Missions</p>';
                            playDoppelCompleteAnimation(root, signal);
                        }
                    },
                });
            }, { signal });
            row.appendChild(recBtn);
        } else if (c.pageLink) {
            const linkBtn = document.createElement('div');
            linkBtn.className = 'linkBtn btn b_white TE se_decide';
            linkBtn.innerHTML = '<span class="b_screen"></span>Challenge';
            linkBtn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isDragScrollActive()) return;
                window.location.hash = resolveMissionPageLink(c.pageLink);
            }, { signal });
            row.appendChild(linkBtn);
        }

        const textWrap = document.createElement('div');
        textWrap.className = 'textWrap ts_white';
        const p = document.createElement('p');
        p.innerHTML = convertDisplayNameHtml(c.displayName);
        textWrap.appendChild(p);
        row.appendChild(textWrap);

        const primaryReward = (c.rewardList || [])[0];
        if (primaryReward) {
            row.appendChild(buildMissionRewardIcon(primaryReward, { nativeBase: cachedNativeBase }));
        }

        frag.appendChild(row);
    }
    scrollInner.appendChild(frag);
}

export async function enterDoppelMissionTop({ charaId = 1001, onReadyChrome, onBeforeReveal } = {}) {
    const token = ++enterToken;
    claimBusy = false;
    currentCharaId = Number(charaId) || 1001;
    closeMissionPopup({ immediate: true });

    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    stopVoice();
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    if (typeof onReadyChrome === 'function') onReadyChrome();

    preloadCompleteAnimImages();

    const [catalog, nativeBase] = await Promise.all([
        loadMissionCatalog(),
        getImageNativeBase().catch(() => ''),
    ]);
    if (token !== enterToken || signal.aborted) return;

    cachedCatalog = catalog;
    cachedNativeBase = nativeBase;

    const homeBg = getCommittedHomeBg() || await resolveSavedHomeBackground().catch(() => null);
    if (homeBg && !getCommittedHomeBg()) setCommittedHomeBg(homeBg);
    const bgmFile = homeBg?.bgm || DEFAULT_HOME_BGM_FILE;

    startBgm(bgmFile).catch(() => {});

    // Character-specific Doppel Challenge BG: image_native/bg/web/doppelMission/bg_<charaId>_01.png
    const doppelBg = {
        id: `doppelBg:${currentCharaId}`,
        dir: 'web/doppelMission',
        file: `bg_${currentCharaId}_01.png`,
    };
    await changeBg(doppelBg, { visible: true, autoplay: true, crossfadeMs: 200, waitForCrossfade: true }).catch(() =>
        changeBg(MISSION_BG, { visible: true, autoplay: true, crossfadeMs: 200 }).catch(() => {})
    );
    if (token !== enterToken || signal.aborted) return;

    const root = document.getElementById('DoppelMissionTop');
    const scrollWrap = root?.querySelector('#scrollWrap');
    if (scrollWrap) {
        scrollWrap.scrollTop = 0;
        setupVerticalDragScroll(scrollWrap, signal);
    }
    renderDoppelList(signal);

    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveDoppelMissionTop() {
    enterToken++;
    claimBusy = false;
    closeMissionPopup({ immediate: true });
    const root = document.getElementById('DoppelMissionTop');
    root?.querySelectorAll('.doppelMissionAnimationDom').forEach((el) => el.remove());
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}
