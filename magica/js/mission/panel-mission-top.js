// magica/js/mission/panel-mission-top.js — Coordinator's Stamp Card (#/PanelMissionTop/<panelId>) controller

import { state } from '../viewer/model.js';
import { magicaUrl } from '../paths.js';
import { changeBg, getImageNativeBase, setBgPortrait, setBgWebcamVideo } from '../engine/bg.js';
import { startBgm, startSe } from '../engine/audio.js';
import {
    setStageContext,
    setStageXOffset,
    applySubtitlePlacement,
    loadOutfitModels,
    destroyStageModels,
    clearStageModels,
    getActiveModelEntries,
    setModelFadeAlpha,
    fadeModelTo,
    cancelModelFades,
    stopVoice,
} from '../engine/l2d-stage.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import { isDragScrollActive } from '../engine/common-events.js';
import {
    loadMissionCatalog,
    getPanelGroupViews,
    claimMission,
    resolveMissionPageLink,
} from './mission-store.js';
import {
    MISSION_BG,
    buildCardIconElement,
    buildMissionRewardIcon,
    resolveItemImagePath,
    openMissionNoticePopup,
    closeMissionPopup,
} from './mission-item-img.js';

const PANEL_L2D_X_OFFSET = -352; // x: 160 in 1024px stage coords (512 - 352 = 160)

let activeController = null;
let enterToken = 0;
let panelActive = false;
let currentPanelId = 68;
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

function renderCompleteAnimReward(lastEntry) {
    const itemWrap = document.getElementById('panelAnimItemWrap');
    const itemBox = document.getElementById('panelAnimItemBox');
    if (!itemWrap || !itemBox) return;

    const reward = (lastEntry?.challenge?.rewardList || [])[0];
    itemBox.innerHTML = '';
    itemWrap.classList.toggle('card', reward?.presentType === 'CARD');
    if (!reward) return;

    if (reward.presentType === 'CARD') {
        itemBox.appendChild(buildCardIconElement(reward.card || { cardId: reward.cardId }));
    } else if (reward.presentType === 'GIFT') {
        const img = document.createElement('img');
        if (cachedNativeBase) img.src = `${cachedNativeBase}/gift/item_gift_${reward.genericId}.png`;
        img.alt = reward.displayName || '';
        itemBox.appendChild(img);
    } else if (reward.presentType === 'PIECE' || reward.presentType === 'MAXPIECE') {
        const img = document.createElement('img');
        if (cachedNativeBase) img.src = `${cachedNativeBase}/memoria/memoria_${reward.pieceId || reward.genericId}_s.png`;
        img.alt = reward.displayName || '';
        itemBox.appendChild(img);
    } else {
        const resolved = resolveItemImagePath(reward);
        const img = document.createElement('img');
        img.src = resolved.src;
        img.alt = reward.displayName || '';
        itemBox.appendChild(img);
    }

    const qty = document.createElement('span');
    qty.className = 'campaignQuantity ts_gold';
    qty.textContent = `×${Number(reward.quantity) || 1}`;
    itemBox.appendChild(qty);
}

function playPanelCompleteAnimation(root, lastEntry, hasCard, signal, onDone) {
    const animWrap = root.querySelector('#campaignAnimationWrap');
    if (!animWrap) {
        if (typeof onDone === 'function') onDone();
        return;
    }

    renderCompleteAnimReward(lastEntry);
    animWrap.classList.remove('anim', 'fadeOut');
    void animWrap.offsetWidth;

    const petal1 = animWrap.querySelector('.itemPetal1');
    const petal2 = animWrap.querySelector('.itemPetal2');

    let canDismiss = false;
    let dismissing = false;
    let sePlayed = false;

    const playWinSe = () => {
        if (sePlayed) return;
        sePlayed = true;
        startSe('se/1701_arena_win_hca.hca').catch(() => {});
    };

    petal1?.addEventListener('animationstart', playWinSe, { once: true, signal });
    const seTimer = setTimeout(playWinSe, 1220);
    signal?.addEventListener('abort', () => clearTimeout(seTimer), { once: true });

    const unlockDismiss = () => {
        canDismiss = true;
    };
    petal2?.addEventListener('animationend', unlockDismiss, { once: true, signal });
    const dismissTimer = setTimeout(unlockDismiss, 1950);
    signal?.addEventListener('abort', () => clearTimeout(dismissTimer), { once: true });

    const onTap = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!canDismiss || dismissing || isDragScrollActive()) return;
        dismissing = true;
        animWrap.removeEventListener('click', onTap);
        startSe(1002).catch(() => {});

        const finish = () => {
            animWrap.classList.remove('anim', 'fadeOut');
            const notes = [];
            if (hasCard) notes.push('※Magical Girls can be claimed from your Present Box.');
            notes.push('※Item(s) can be found in your Inventory.');
            openMissionNoticePopup({
                html: `Mission Reward(s) Received<br><br>${notes.join('<br>')}`,
                onClose: () => {
                    if (typeof onDone === 'function') onDone();
                },
            });
        };

        animWrap.addEventListener('animationend', finish, { once: true, signal });
        setTimeout(() => {
            if (animWrap.classList.contains('fadeOut')) finish();
        }, 260);
        animWrap.classList.add('fadeOut');
    };

    animWrap.addEventListener('click', onTap, { signal });
    animWrap.classList.add('anim');
}

function renderPanelBoard(signal) {
    const root = document.getElementById('panelMissionTop');
    if (!root || !cachedCatalog) return;

    const groups = getPanelGroupViews(cachedCatalog);
    const group = groups.find((g) => g.id === currentPanelId);
    if (!group) {
        window.location.hash = '#/MissionTop/PANELMISSION';
        return;
    }

    // Apply per-card background & title images
    const panelWrap = root.querySelector('#panelWrap');
    if (panelWrap) {
        const t = magicaUrl(`resource/image_web/page/mission/panelMission/${group.id}/panelmission_bg_t.png`);
        const b = magicaUrl(`resource/image_web/page/mission/panelMission/${group.id}/panelmission_bg_b.png`);
        const m = magicaUrl(`resource/image_web/page/mission/panelMission/${group.id}/panelmission_bg_m.png`);
        panelWrap.style.backgroundImage = `url('${t}'), url('${b}'), url('${m}')`;
        panelWrap.style.backgroundPosition = 'left top, left bottom, left center';
    }

    const titleImg = root.querySelector('#panelTitleImg');
    if (titleImg) titleImg.src = magicaUrl(`resource/image_web/page/mission/panelMission/${group.id}/title_panelmission.png`);
    const titleInfoImg = root.querySelector('#panelTitleInfoImg');
    if (titleInfoImg) titleInfoImg.src = magicaUrl(`resource/image_web/page/mission/panelMission/${group.id}/title_panelmission_info.png`);

    const inner = root.querySelector('#panelWrapInner');
    const lastWrap = root.querySelector('#lastMision');
    const titleInfo = root.querySelector('#titleInfo');
    if (!inner || !lastWrap) return;

    inner.innerHTML = '';
    for (const entry of group.tileEntries) {
        const c = entry.challenge;
        const tile = document.createElement('div');
        tile.className = 'missionWrap';
        if (entry.receivedAt) tile.classList.add('complete');

        const textSpan = document.createElement('span');
        textSpan.className = 'missionText';
        textSpan.innerHTML = convertDisplayNameHtml(c.displayName);
        tile.appendChild(textSpan);

        const btn = document.createElement('div');
        btn.className = 'missionBtn se_decide TE';
        btn.innerHTML = '<span class="b_screen"></span>';
        if (group.isLocked) {
            btn.classList.add('disable');
        } else if (entry.receivedAt) {
            btn.classList.add('received');
        } else if (entry.isClear) {
            btn.classList.add('clear');
        }

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive() || claimBusy) return;
            if (btn.classList.contains('disable') || btn.classList.contains('received')) return;
            if (btn.classList.contains('clear')) {
                claimBusy = true;
                const res = claimMission('panel', entry.challengeId, cachedCatalog);
                if (!res.ok) {
                    claimBusy = false;
                    return;
                }
                const notes = [];
                if (res.hasCard) notes.push('※Magical Girls can be claimed from your Present Box.');
                notes.push('※Item(s) can be found in your Inventory.');
                openMissionNoticePopup({
                    html: `Mission Reward(s) Received<br><br>${notes.join('<br>')}`,
                    onClose: () => {
                        claimBusy = false;
                        renderPanelBoard(signal);
                    },
                });
            } else if (c.pageLink) {
                window.location.hash = resolveMissionPageLink(c.pageLink);
            }
        }, { signal });

        tile.appendChild(btn);

        const primaryReward = (c.rewardList || [])[0];
        if (primaryReward) {
            tile.appendChild(buildMissionRewardIcon(primaryReward, { nativeBase: cachedNativeBase }));
        }
        inner.appendChild(tile);
    }

    // 10th Complete Reward button (#lastMision)
    lastWrap.innerHTML = '';
    lastWrap.classList.remove('clear');
    if (titleInfo) titleInfo.classList.remove('hide');

    if (group.lastEntry) {
        const le = group.lastEntry;
        const wrap = document.createElement('div');
        wrap.className = 'missionWrap';
        const btn = document.createElement('div');
        btn.className = 'missionBtn se_decide TE';
        btn.innerHTML = '<span class="b_screen"></span>Claim Complete Reward';

        if (group.isLocked) {
            btn.classList.add('disable');
        } else if (le.receivedAt) {
            btn.classList.add('received');
            lastWrap.classList.add('clear');
            if (titleInfo) titleInfo.classList.add('hide');
        } else if (le.isClear) {
            btn.classList.add('clear');
            lastWrap.classList.add('clear');
            if (titleInfo) titleInfo.classList.add('hide');
        }

        btn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive() || claimBusy) return;
            if (!btn.classList.contains('clear') || btn.classList.contains('disable') || btn.classList.contains('received')) return;
            claimBusy = true;
            const res = claimMission('panel', le.challengeId, cachedCatalog);
            if (!res.ok) {
                claimBusy = false;
                return;
            }
            playPanelCompleteAnimation(root, le, res.hasCard, signal, () => {
                claimBusy = false;
                renderPanelBoard(signal);
            });
        }, { signal });

        wrap.appendChild(btn);
        lastWrap.appendChild(wrap);
    }
}

export async function enterPanelMissionTop({ panelId = 68, onReadyChrome, onBeforeReveal } = {}) {
    const token = ++enterToken;
    panelActive = true;
    claimBusy = false;
    currentPanelId = Number(panelId) || 68;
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

    const [catalog, nativeBase] = await Promise.all([
        loadMissionCatalog(),
        getImageNativeBase().catch(() => ''),
    ]);
    if (token !== enterToken || !panelActive || signal.aborted) return;

    cachedCatalog = catalog;
    cachedNativeBase = nativeBase;

    const homeBg = getCommittedHomeBg() || await resolveSavedHomeBackground().catch(() => null);
    if (homeBg && !getCommittedHomeBg()) setCommittedHomeBg(homeBg);
    const bgmFile = homeBg?.bgm || DEFAULT_HOME_BGM_FILE;
    startBgm(bgmFile).catch(() => {});

    await changeBg(MISSION_BG, { visible: true, autoplay: true, crossfadeMs: 180, waitForCrossfade: true }).catch(() =>
        changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 180 }).catch(() => {})
    );
    if (token !== enterToken || !panelActive || signal.aborted) return;

    // Position Coordinator Mitama (101799) at x=160 matching original PanelMissionTop.js
    setStageContext({ mode: 'shop', menuClosed: false, portrait: false, detailFullscreen: false });
    setStageXOffset(PANEL_L2D_X_OFFSET);
    if (typeof window.updateViewerViewport === 'function') {
        window.updateViewerViewport();
    }
    applySubtitlePlacement();

    renderPanelBoard(signal);

    state.currentCharacterId = 1017;
    state.currentLive2dId = '99';

    let modelLoaded = false;
    try {
        const ok = await loadOutfitModels(1017, '99', undefined, null, null, null, {
            startHidden: true,
            showConnecting: false,
        });
        if (token !== enterToken || !panelActive || signal.aborted) {
            if (!panelActive) destroyStageModels();
            return;
        }
        modelLoaded = Boolean(ok);
    } catch (e) {
        console.warn('[panel-mission] Coordinator Live2D load failed:', e);
    }
    if (token !== enterToken || !panelActive || signal.aborted) return;

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    if (modelLoaded) {
        cancelModelFades();
        getActiveModelEntries().forEach((m) => {
            if (!m || m.destroyed) return;
            setModelFadeAlpha(m, 0);
            m.visible = true;
            fadeModelTo(m, 220, 1);
        });
    }

    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leavePanelMissionTop() {
    panelActive = false;
    enterToken++;
    claimBusy = false;
    closeMissionPopup({ immediate: true });
    const animWrap = document.querySelector('#panelMissionTop #campaignAnimationWrap');
    if (animWrap) animWrap.classList.remove('anim', 'fadeOut');
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    stopVoice();
    destroyStageModels();
}
