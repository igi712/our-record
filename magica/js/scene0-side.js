// magica/js/scene0-side.js — Scene0 Side Story Archive (#/Scene0SideStorySelect).

import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo } from './engine/bg.js';
import { prepareBgm, startBgm } from './engine/audio.js';
import { clearStageModels } from './engine/l2d-stage.js';
import { isDragScrollActive } from './engine/common-events.js';
import { playStory, stopStoryPlayer, isStoryPlaying } from './story/story-player.js';
import {
    SCENE0_BGM,
    SCENE0_STORY_BG_AFTER,
    loadScene0Catalog,
    loadScene0Progress,
    getUnlockedSideStoryGroups,
    isScene0SideStoryCleared,
    markScene0SideStoryCleared,
} from './scene0-state.js';

let activeToken = 0;
let cachedCatalog = null;
let boundRoot = null;
let openGroupIds = new Set([1]);
let isAnimatingRecall = false;

function getUnclearSideStories(catalog, progress) {
    const list = [];
    for (const group of getUnlockedSideStoryGroups(catalog, progress)) {
        for (const st of group.stories || []) {
            if (!isScene0SideStoryCleared(group.id, st.id, progress)) {
                list.push({ group, story: st });
            }
        }
    }
    return list;
}

function renderSideStoryList(root, catalog) {
    const listEl = root.querySelector('#scene0SideStoryList');
    const playBtn = root.querySelector('#scene0SidePlayBtn');
    if (!listEl || !catalog) return;

    const progress = loadScene0Progress();
    const visibleGroups = getUnlockedSideStoryGroups(catalog, progress);
    const uncleared = getUnclearSideStories(catalog, progress);

    if (playBtn) {
        playBtn.classList.toggle('off', uncleared.length === 0);
    }

    listEl.innerHTML = '';
    for (const group of visibleGroups) {
        const isOpen = openGroupIds.has(group.id);
        const wrap = document.createElement('div');
        wrap.className = 'listWrapSec';
        wrap.dataset.groupId = String(group.id);

        const titleEl = document.createElement('div');
        titleEl.className = 'title';
        titleEl.textContent = group.title;

        const cover = document.createElement('div');
        cover.className = 'titleCover se_tabs';
        cover.innerHTML = `<div class="toggleBtn${isOpen ? ' up' : ''}"></div>`;

        const grid = document.createElement('div');
        grid.className = `listSec${isOpen ? ' open' : ''}`;
        grid.id = `SideStoryFilm${group.id}`;

        cover.addEventListener('click', () => {
            if (isDragScrollActive()) return;
            if (openGroupIds.has(group.id)) {
                openGroupIds.delete(group.id);
                grid.classList.remove('open');
                cover.querySelector('.toggleBtn')?.classList.remove('up');
            } else {
                openGroupIds.add(group.id);
                grid.classList.add('open');
                cover.querySelector('.toggleBtn')?.classList.add('up');
            }
        });

        for (const st of group.stories || []) {
            const cleared = isScene0SideStoryCleared(group.id, st.id, progress);
            const btnWrap = document.createElement('div');
            btnWrap.className = 'storyBtnWrap';

            const btn = document.createElement('div');
            btn.id = `SideStoryBtn_${group.id}_${st.id}`;
            btn.className = `storyBtn chara_${st.charaId || 1}${cleared ? ' finish TE se_decide' : ''}`;
            btn.innerHTML = cleared
                ? String(st.id)
                : '？？<div class="effectWrap"><div class="effect"></div><div class="effect2"></div></div>';

            btn.addEventListener('click', async () => {
                if (isDragScrollActive() || isStoryPlaying() || isAnimatingRecall) return;
                if (!isScene0SideStoryCleared(group.id, st.id)) return;
                const token = activeToken;
                try {
                    await playStory(st.storyIds, {
                        title: `Scene0 Side Story ${group.title} #${st.id}`,
                        allowSave: false,
                    });
                } catch (err) {
                    console.warn('[scene0] side story playback error:', err);
                }
                if (token !== activeToken) return;
                startBgm(SCENE0_BGM);
            });

            btnWrap.appendChild(btn);
            grid.appendChild(btnWrap);
        }

        wrap.append(titleEl, cover, grid);
        listEl.appendChild(wrap);
    }
}

async function handleRecallRandomSideStory(root) {
    if (!cachedCatalog || isStoryPlaying() || isAnimatingRecall) return;
    const progress = loadScene0Progress();
    const uncleared = getUnclearSideStories(cachedCatalog, progress);
    if (uncleared.length === 0) return;

    const pick = uncleared[Math.floor(Math.random() * uncleared.length)];
    const { group, story } = pick;
    const token = activeToken;
    isAnimatingRecall = true;

    try {
        // Expand accordion & scroll into view
        openGroupIds.add(group.id);
        const grid = root.querySelector(`#SideStoryFilm${group.id}`);
        if (grid && !grid.classList.contains('open')) {
            grid.classList.add('open');
            grid.parentElement?.querySelector('.toggleBtn')?.classList.add('up');
        }

        const btn = root.querySelector(`#SideStoryBtn_${group.id}_${story.id}`);
        if (btn) {
            const scrollWrap = root.querySelector('#scene0SideScrollWrap');
            if (scrollWrap) {
                const wrapRect = scrollWrap.getBoundingClientRect();
                const btnRect = btn.getBoundingClientRect();
                const scale = window.cameraContainer?.scale?.x || 1;
                const targetTop = scrollWrap.scrollTop
                    + (btnRect.top - wrapRect.top) / scale
                    - (scrollWrap.clientHeight - btn.offsetHeight) / 2;
                scrollWrap.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
            }
            await new Promise((r) => setTimeout(r, 220));
            if (token !== activeToken) return;

            btn.classList.add('on');
            btn.querySelector('.effect')?.classList.add('on');
            btn.querySelector('.effect2')?.classList.add('on');

            await new Promise((r) => setTimeout(r, 1050));
            if (token !== activeToken) return;

            btn.classList.remove('on');
            btn.classList.add('finish', 'TE', 'se_decide');
            btn.textContent = String(story.id);
            markScene0SideStoryCleared(group.id, story.id);

            await new Promise((r) => setTimeout(r, 450));
            if (token !== activeToken) return;
        } else {
            markScene0SideStoryCleared(group.id, story.id);
        }

        try {
            await playStory(story.storyIds, {
                title: `Scene0 Side Story ${group.title} #${story.id}`,
                allowSave: false,
            });
        } catch (err) {
            console.warn('[scene0] side story playback error:', err);
        }
        if (token !== activeToken) return;
        startBgm(SCENE0_BGM);
        renderSideStoryList(root, cachedCatalog);
    } finally {
        isAnimatingRecall = false;
    }
}

function bindSideEvents(root) {
    if (boundRoot === root) return;
    boundRoot = root;

    root.querySelector('#scene0SidePlayBtn')?.addEventListener('click', (e) => {
        e.preventDefault();
        if (isDragScrollActive()) return;
        handleRecallRandomSideStory(root);
    });
}

export async function enterScene0SideStory({ onReveal } = {}) {
    const token = ++activeToken;
    clearStageModels();
    setBgPortrait(false);
    setBgWebcamVideo(null);

    const root = document.getElementById('Scene0SideStorySelect');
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

    bindSideEvents(root);
    renderSideStoryList(root, catalog);
    await onReveal?.();
}

export function leaveScene0SideStory() {
    activeToken++;
    isAnimatingRecall = false;
    if (isStoryPlaying()) stopStoryPlayer();
}
