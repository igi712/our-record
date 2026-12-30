// magica/js/mission/mission-top.js — Missions (#/MissionTop) controller (NA EN + all JP features)

import { magicaUrl } from '../paths.js';
import { changeBg, getImageNativeBase, setBgPortrait, setBgWebcamVideo } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { clearStageModels, stopVoice } from '../engine/l2d-stage.js';
import { DEFAULT_HOME_BGM_FILE, resolveSavedHomeBackground } from '../home-bg.js';
import { getCommittedHomeBg, setCommittedHomeBg } from '../background-set.js';
import { isDragScrollActive } from '../engine/common-events.js';
import { playStory } from '../story/story-player.js';
import {
    loadMissionCatalog,
    getDailyMissionEntries,
    getTotalMissionEntries,
    getLimitedGroupViews,
    getDoppelGroupViews,
    getPanelGroupViews,
    claimMission,
    claimAllMissions,
    resolveMissionPageLink,
} from './mission-store.js';
import {
    MISSION_BG,
    buildMissionRewardIcon,
    setupVerticalDragScroll,
    openMissionNoticePopup,
    openMissionSetDetailPopup,
    closeMissionPopup,
} from './mission-item-img.js';

let activeController = null;
let enterToken = 0;
let currentTabKey = 'mission1';
let cachedNativeBase = '';
let cachedCatalog = null;
let claimBusy = false;
let timerInterval = null;

function formatDailyRemaining(now = new Date()) {
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
    const diffMin = Math.max(0, (tomorrow.getTime() - now.getTime()) / 60000);
    if (diffMin < 60) {
        const m = Math.max(1, Math.floor(diffMin));
        return `${m} Minute(s)`;
    }
    const h = Math.floor(diffMin / 60);
    return `${h} Hours`;
}

function formatEventExpire(group) {
    const raw = group?.closeAt || group?.endAt;
    if (!raw) return '';
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return '';
    const mm = d.getMonth() + 1;
    const dd = d.getDate();
    const hh = String(d.getHours()).padStart(2, '0');
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${mm}/${dd} ${hh}:${min}`;
}

function convertDisplayNameHtml(raw) {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/＠/g, '<br>');
}

function buildMissionRow(entry, scope, { limitedReceivedSet = null } = {}) {
    const c = entry.challenge;
    const wrap = document.createElement('div');
    wrap.className = 'wrap commonFrame4';
    wrap.dataset.challengeId = String(entry.challengeId);
    wrap.dataset.scope = scope;

    const beanWrap = document.createElement('div');
    beanWrap.className = `bean${c.bean || ''}`;

    if (c.isDetailView) {
        const detailHit = document.createElement('div');
        detailHit.className = 'itemDetailPopup se_decide';
        detailHit.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (isDragScrollActive()) return;
            openMissionSetDetailPopup({
                title: 'Set Contents',
                rewardList: c.rewardList || [],
                nativeBase: cachedNativeBase,
            });
        });
        const itemBg = document.createElement('div');
        itemBg.className = 'itemBg';
        beanWrap.appendChild(detailHit);
        beanWrap.appendChild(itemBg);
    }

    const titleWrap = document.createElement('div');
    titleWrap.className = 'missionTitleWrap';
    titleWrap.innerHTML = convertDisplayNameHtml(c.displayName);
    beanWrap.appendChild(titleWrap);

    const fixedSec = document.createElement('div');
    fixedSec.className = `fixedSec${c.rewardDescription ? ' rewardDescription' : ''}`;

    if (c.rewardDescription) {
        const descEl = document.createElement('span');
        descEl.className = 'missionDescription';
        descEl.textContent = c.rewardDescription;
        fixedSec.appendChild(descEl);
    }

    const countEl = document.createElement('span');
    countEl.className = 'missionCompleteNum c_gold';
    const shownCount = entry.isClear ? c.count : entry.clearedCount;
    countEl.textContent = `${shownCount}/${c.count}`;
    fixedSec.appendChild(countEl);

    const gaugeWrap = document.createElement('div');
    gaugeWrap.className = 'missionGuageWrap';
    const gaugeInner = document.createElement('div');
    gaugeInner.className = 'missionGuageInner';
    const gaugeFill = document.createElement('div');
    gaugeFill.className = 'missionGuage';
    const pct = entry.isClear ? 100 : Math.min(100, Math.floor((entry.clearedCount / Math.max(1, c.count)) * 100));
    gaugeFill.style.width = `${pct}%`;
    gaugeInner.appendChild(gaugeFill);
    gaugeWrap.appendChild(gaugeInner);
    fixedSec.appendChild(gaugeWrap);
    beanWrap.appendChild(fixedSec);

    const actionBtn = document.createElement('span');
    actionBtn.className = 'btn se_decide missionBtn TE';
    if (entry.isClear) {
        wrap.classList.add('clear');
        actionBtn.classList.add('b_pink', 'clear');
        if (c.story && c.rewardRequiredId && limitedReceivedSet && !limitedReceivedSet.has(c.rewardRequiredId)) {
            actionBtn.classList.add('inactive');
        }
    } else {
        actionBtn.classList.add('b_white');
    }

    const bScreen = document.createElement('span');
    bScreen.className = 'b_screen';
    const label = document.createElement('span');
    label.className = 'missionBtnLabel';
    label.textContent = entry.isClear ? 'Receive' : 'Challenge';
    actionBtn.appendChild(bScreen);
    actionBtn.appendChild(label);

    actionBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isDragScrollActive() || claimBusy) return;
        if (actionBtn.classList.contains('inactive')) return;
        onRowActionClick(entry, scope);
    });

    beanWrap.appendChild(actionBtn);
    wrap.appendChild(beanWrap);

    const primaryReward = (c.rewardList || [])[0];
    if (primaryReward) {
        const iconEl = buildMissionRewardIcon(primaryReward, {
            displayIconId: c.displayIconId || '',
            nativeBase: cachedNativeBase,
        });
        wrap.appendChild(iconEl);
    }

    return wrap;
}

function buildRewardPopupMessage(count, hasCard) {
    const line1 = count > 1
        ? `${count} Mission Reward(s) Received`
        : 'Mission Reward(s) Received';
    const notes = [];
    if (hasCard) notes.push('※Magical Girls can be claimed from your Present Box.');
    notes.push('※Item(s) can be found in your Inventory.');
    return `${line1}<br><br>${notes.join('<br>')}`;
}

async function onRowActionClick(entry, scope) {
    const c = entry.challenge;
    if (entry.isClear) {
        claimBusy = true;
        try {
            const res = claimMission(scope, entry.challengeId, cachedCatalog);
            if (!res.ok) {
                claimBusy = false;
                return;
            }
            const finishPopup = () => {
                openMissionNoticePopup({
                    html: buildRewardPopupMessage(1, res.hasCard),
                    onClose: () => {
                        claimBusy = false;
                        renderAllMissionTabs({ preserveTab: true });
                    },
                });
            };
            if (c.story) {
                const storyIds = String(c.story).split(',').map((s) => s.trim().split('_QS')[0]).filter(Boolean);
                for (const sid of storyIds) {
                    try { await playStory(sid); } catch {}
                }
            }
            finishPopup();
        } catch (err) {
            console.error('[mission-top] claim failed:', err);
            claimBusy = false;
        }
    } else {
        // Challenge navigation
        let targetHash = resolveMissionPageLink(c.pageLink);
        if (c.groupId === 230 && (!c.pageLink || c.pageLink === '#/MyPage')) {
            targetHash = '#/Scene0Top';
        }
        window.location.hash = targetHash;
    }
}

function renderEmptyMessage(container) {
    container.innerHTML = '<p class="noMission ts_white">There are no available Missions</p>';
}

function renderAllMissionTabs({ preserveTab = true, initialDispId = null } = {}) {
    const root = document.getElementById('MissionList');
    if (!root || !cachedCatalog) return;

    const tabUl = root.querySelector('#tabBtn .common_tab');
    const scrollWrap = root.querySelector('#missionScrollWrap');
    const dailyEl = root.querySelector('#mission1');
    const totalEl = root.querySelector('#mission2');
    const doppelEl = root.querySelector('#doppelMission');
    const panelEl = root.querySelector('#panelMission');
    if (!tabUl || !scrollWrap || !dailyEl || !totalEl || !doppelEl || !panelEl) return;

    // Remove dynamically generated tabs & limited wrappers before re-rendering
    tabUl.querySelectorAll('li.dynamicTab').forEach((el) => el.remove());
    scrollWrap.querySelectorAll('.limitedWrap').forEach((el) => el.remove());

    // 1. Daily
    const dailyEntries = getDailyMissionEntries(cachedCatalog);
    dailyEl.innerHTML = '';
    if (dailyEntries.length === 0) {
        renderEmptyMessage(dailyEl);
    } else {
        const frag = document.createDocumentFragment();
        for (const e of dailyEntries) frag.appendChild(buildMissionRow(e, 'daily'));
        dailyEl.appendChild(frag);
    }
    const dailyClaimable = dailyEntries.filter((e) => e.isClear).length;
    const dailyBatch = root.querySelector('#dailyBatch');
    if (dailyBatch) {
        dailyBatch.textContent = String(dailyClaimable);
        dailyBatch.classList.toggle('on', dailyClaimable > 0);
    }

    // 2. Lifetime (Total)
    const totalEntries = getTotalMissionEntries(cachedCatalog);
    totalEl.innerHTML = '';
    if (totalEntries.length === 0) {
        renderEmptyMessage(totalEl);
    } else {
        const frag = document.createDocumentFragment();
        for (const e of totalEntries) frag.appendChild(buildMissionRow(e, 'total'));
        totalEl.appendChild(frag);
    }
    const totalClaimable = totalEntries.filter((e) => e.isClear).length;
    const totalBatch = root.querySelector('#totalBatch');
    if (totalBatch) {
        totalBatch.textContent = String(totalClaimable);
        totalBatch.classList.toggle('on', totalClaimable > 0);
    }

    // 3. Limited / Support Event Tabs
    const limitedGroups = getLimitedGroupViews(cachedCatalog);
    for (const g of limitedGroups) {
        const li = document.createElement('li');
        li.className = `btn TE se_tabs dynamicTab ${g.checkId}`;
        li.dataset.wrap = g.checkId;
        li.dataset.type = g.viewType || 'EVENT';
        li.dataset.missionName = String(g.name || '').replace(/＠/g, '');

        const shortHtml = convertDisplayNameHtml(g.shortName || g.name || '');
        const span = document.createElement('span');
        if (shortHtml.length > 55) {
            span.style.fontSize = '15px';
            span.style.lineHeight = '15px';
        } else if (shortHtml.length > 36) {
            span.style.fontSize = '16px';
            span.style.lineHeight = '16px';
        }
        span.innerHTML = shortHtml;
        li.appendChild(span);

        const batch = document.createElement('div');
        batch.className = `batch ${g.checkId}_batch`;
        if (g.claimableCount > 0) {
            batch.textContent = String(g.claimableCount);
            batch.classList.add('on');
        }
        li.appendChild(batch);
        tabUl.appendChild(li);

        const wrapDiv = document.createElement('div');
        wrapDiv.id = g.checkId;
        wrapDiv.className = `limitedWrap ${g.checkId}`;
        if (g.entries.length === 0) {
            renderEmptyMessage(wrapDiv);
        } else {
            const frag = document.createDocumentFragment();
            for (const e of g.entries) frag.appendChild(buildMissionRow(e, g.checkId));
            wrapDiv.appendChild(frag);
        }
        scrollWrap.appendChild(wrapDiv);
    }

    // 4. Doppel Unleashing Challenge Tab
    const doppelGroups = getDoppelGroupViews(cachedCatalog);
    doppelEl.innerHTML = '';
    if (doppelGroups.length > 0) {
        const li = document.createElement('li');
        li.className = 'btn TE se_tabs dynamicTab doppelMissionTab';
        li.dataset.wrap = 'doppelMission';
        li.dataset.missionName = 'Doppel Unleashing Challenge';
        li.innerHTML = '<span>Unleash<br>Doppel Stage</span>';

        let anyDoppelBadge = false;
        const frag = document.createDocumentFragment();
        for (const dg of doppelGroups) {
            if (dg.claimableCount > 0) anyDoppelBadge = true;
            const banner = document.createElement('div');
            banner.className = 'banner TE se_decide linkBtn';
            if (dg.claimableCount > 0) banner.classList.add('badge');
            if (dg.isComplete) banner.classList.add('comp');
            banner.dataset.href = `#/DoppelMissionTop/${dg.charaNo}`;

            const imgDiv = document.createElement('div');
            imgDiv.className = 'img';
            imgDiv.style.backgroundImage = `url('${magicaUrl(`resource/image_web/page/mission/doppelMission/${dg.charaNo}01/banner.png`)}')`;
            banner.appendChild(imgDiv);

            const badgeSpan = document.createElement('span');
            badgeSpan.className = 'badge';
            badgeSpan.textContent = String(dg.claimableCount);
            banner.appendChild(badgeSpan);

            banner.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isDragScrollActive() || dg.isComplete) return;
                window.location.hash = `#/DoppelMissionTop/${dg.charaNo}`;
            });
            frag.appendChild(banner);
        }
        if (anyDoppelBadge) li.classList.add('badge');
        doppelEl.appendChild(frag);
        tabUl.appendChild(li);
    }

    // 5. Panel Mission (Stamp Card) Tab
    const panelGroups = getPanelGroupViews(cachedCatalog);
    panelEl.innerHTML = '';
    if (panelGroups.length > 0) {
        const li = document.createElement('li');
        li.className = 'btn TE se_tabs dynamicTab panelMissionTab';
        li.dataset.wrap = 'panelMission';
        li.dataset.missionName = 'Stamp Card';
        li.innerHTML = '<span>Stamp Card</span>';

        let anyPanelBadge = false;
        const frag = document.createDocumentFragment();
        for (const pg of panelGroups) {
            if (pg.claimableCount > 0) anyPanelBadge = true;
            const banner = document.createElement('div');
            banner.className = 'banner TE se_decide linkBtn';
            if (pg.claimableCount > 0) banner.classList.add('badge');
            if (pg.isComplete) banner.classList.add('comp');
            banner.dataset.href = `#/PanelMissionTop/${pg.id}`;

            const imgDiv = document.createElement('div');
            imgDiv.className = 'img';
            imgDiv.style.backgroundImage = `url('${magicaUrl(`resource/image_web/page/mission/panelMission/${pg.id}/banner.png`)}')`;
            banner.appendChild(imgDiv);

            const badgeSpan = document.createElement('span');
            badgeSpan.className = 'badge';
            badgeSpan.textContent = String(pg.claimableCount);
            banner.appendChild(badgeSpan);

            banner.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (isDragScrollActive() || pg.isComplete) return;
                window.location.hash = `#/PanelMissionTop/${pg.id}`;
            });
            frag.appendChild(banner);
        }
        if (anyPanelBadge) li.classList.add('badge');
        panelEl.appendChild(frag);
        tabUl.appendChild(li);
    }

    // Determine target tab
    let nextTab = preserveTab ? currentTabKey : 'mission1';
    if (initialDispId) {
        const disp = String(initialDispId);
        if (disp === 'DAILY') nextTab = 'mission1';
        else if (disp === 'TOTAL') nextTab = 'mission2';
        else if (disp === 'DOPPELMISSION') nextTab = 'doppelMission';
        else if (disp === 'PANELMISSION') nextTab = 'panelMission';
        else if (disp.startsWith('e_')) nextTab = disp;
        else {
            const num = Number(disp);
            const matched = limitedGroups.find(
                (g) => g.eventId === num || g.campaignId === num || g.regularEventId === num || g.id === num
            );
            if (matched) {
                nextTab = matched.checkId;
            } else {
                nextTab = 'mission1';
                openMissionNoticePopup({
                    title: 'Not in Session',
                    html: 'This Mission is not available',
                });
            }
        }
    }

    // Fallback to mission1 if current tab was removed (e.g. completed COMPOSE_SUPPORT tab)
    if (!tabUl.querySelector(`li[data-wrap="${nextTab}"]`)) {
        nextTab = 'mission1';
    }

    selectMissionTab(nextTab, { resetScroll: !preserveTab });
}

function selectMissionTab(wrapKey, { resetScroll = true } = {}) {
    const root = document.getElementById('MissionList');
    if (!root) return;

    const tabUl = root.querySelector('#tabBtn .common_tab');
    const targetLi = tabUl?.querySelector(`li[data-wrap="${wrapKey}"]`);
    if (!targetLi) return;

    tabUl.querySelectorAll('li.current').forEach((el) => el.classList.remove('current'));
    targetLi.classList.add('current');

    root.classList.remove('mission1', 'mission2', 'doppelMission', 'panelMission');
    root.querySelectorAll('.limitedWrap.on').forEach((el) => el.classList.remove('on'));

    const listTitle = root.querySelector('#listTitle');
    const eventTime = root.querySelector('#eventTime');
    const eventTimeNum = root.querySelector('#eventTimeNum');
    const allReserveBtn = root.querySelector('#allReserve');

    if (wrapKey === 'mission1' || wrapKey === 'mission2' || wrapKey === 'doppelMission' || wrapKey === 'panelMission') {
        root.classList.add(wrapKey);
        if (eventTime) eventTime.classList.remove('on');
        if (listTitle) listTitle.textContent = targetLi.dataset.missionName || '';
    } else {
        const panel = root.querySelector(`#${wrapKey}`);
        if (panel) panel.classList.add('on');
        const limitedGroups = getLimitedGroupViews(cachedCatalog);
        const group = limitedGroups.find((g) => g.checkId === wrapKey);
        if (listTitle) listTitle.textContent = String(group?.name || targetLi.dataset.missionName || '').replace(/＠/g, '');
        if (eventTime) {
            if (group && group.viewType !== 'COMPOSE_SUPPORT') {
                if (eventTimeNum) eventTimeNum.textContent = formatEventExpire(group);
                eventTime.classList.add('on');
            } else {
                eventTime.classList.remove('on');
            }
        }
    }

    currentTabKey = wrapKey;

    if (resetScroll) {
        const scrollWrap = root.querySelector('#missionScrollWrap');
        if (scrollWrap) scrollWrap.scrollTop = 0;
    }

    // Update #allReserve visibility & enabled state
    if (allReserveBtn) {
        allReserveBtn.classList.remove('hide', 'off');
        if (wrapKey === 'doppelMission' || wrapKey === 'panelMission') {
            allReserveBtn.classList.add('hide');
        } else if (wrapKey === 'mission1') {
            const cnt = getDailyMissionEntries(cachedCatalog).filter((e) => e.isClear).length;
            if (cnt === 0) allReserveBtn.classList.add('off');
        } else if (wrapKey === 'mission2') {
            const cnt = getTotalMissionEntries(cachedCatalog).filter((e) => e.isClear).length;
            if (cnt === 0) allReserveBtn.classList.add('off');
        } else {
            const group = getLimitedGroupViews(cachedCatalog).find((g) => g.checkId === wrapKey);
            if (group?.viewType === 'STORY') {
                allReserveBtn.classList.add('hide');
            } else if (!group || group.claimableCount === 0) {
                allReserveBtn.classList.add('off');
            }
        }
    }
}

function updateDailyTimer() {
    const el = document.querySelector('#MissionList #dailyTimeNum');
    if (el) el.textContent = formatDailyRemaining(new Date());
}

function bindEvents(signal) {
    const root = document.getElementById('MissionList');
    if (!root) return;

    const tabScroll = root.querySelector('#tabScroll');
    const missionScrollWrap = root.querySelector('#missionScrollWrap');
    setupVerticalDragScroll(tabScroll, signal);
    setupVerticalDragScroll(missionScrollWrap, signal);

    const tabBtn = root.querySelector('#tabBtn');
    tabBtn?.addEventListener('click', (e) => {
        const li = e.target.closest('li.btn[data-wrap]');
        if (!li || isDragScrollActive()) return;
        e.preventDefault();
        e.stopPropagation();
        if (li.dataset.wrap === currentTabKey) return;
        selectMissionTab(li.dataset.wrap, { resetScroll: true });
    }, { signal });

    const allReserve = root.querySelector('#allReserve');
    allReserve?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (isDragScrollActive() || claimBusy) return;
        if (allReserve.classList.contains('off') || allReserve.classList.contains('hide')) return;

        const scope = currentTabKey === 'mission1'
            ? 'daily'
            : currentTabKey === 'mission2'
                ? 'total'
                : currentTabKey;

        claimBusy = true;
        allReserve.classList.add('off');
        const res = claimAllMissions(scope, cachedCatalog);
        if (!res.ok) {
            claimBusy = false;
            return;
        }
        openMissionNoticePopup({
            html: buildRewardPopupMessage(res.count, res.hasCard),
            onClose: () => {
                claimBusy = false;
                renderAllMissionTabs({ preserveTab: true });
            },
        });
    }, { signal });
}

export async function enterMissionTop({ dispId = null, onReadyChrome, onBeforeReveal } = {}) {
    const token = ++enterToken;
    claimBusy = false;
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
    await changeBg(MISSION_BG, { visible: true, autoplay: true, crossfadeMs: 200, waitForCrossfade: true }).catch(() =>
        changeBg('bg/web/web_0015.ExportJson', { visible: true, autoplay: true, crossfadeMs: 200 }).catch(() => {})
    );
    if (token !== enterToken || signal.aborted) return;

    renderAllMissionTabs({ preserveTab: !dispId && Boolean(currentTabKey), initialDispId: dispId });
    updateDailyTimer();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(updateDailyTimer, 30000);
    bindEvents(signal);

    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveMissionTop() {
    enterToken++;
    claimBusy = false;
    closeMissionPopup({ immediate: true });
    if (timerInterval) {
        clearInterval(timerInterval);
        timerInterval = null;
    }
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}
