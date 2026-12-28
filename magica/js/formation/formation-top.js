// magica/js/formation/formation-top.js — Team hub (#/FormationTop) controller.

import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { loadFormationData, getActiveLeaderCard } from './formation-store.js';

const FORMATION_BG = { id: 'home:web_0013', dir: 'web', file: 'web_0013.ExportJson' };
const FALLBACK_BGM = 'bgm01_anime07_hca.hca';

let activeController = null;
let formationTopActive = false;
let requestToken = 0;

function getSettingBgm() {
    try {
        const saved = localStorage.getItem('mrSelectedBgBgm');
        if (saved && saved.trim()) return saved.trim();
    } catch {}
    return FALLBACK_BGM;
}

function bindFormationTopEvents() {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('FormationTop');
    if (!root) return;

    root.addEventListener('pointerdown', (e) => {
        const btn = e.target.closest('#FormationTop .formationBtn');
        if (btn) btn.classList.add('touch');
    }, { signal });

    const clearTouch = () => {
        root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    root.addEventListener('click', (e) => {
        const btn = e.target.closest('#FormationTop .formationBtn');
        if (!btn) return;
        e.preventDefault();
        const href = btn.dataset.href;
        if (href) window.location.hash = href;
    }, { signal });
}

export async function enterFormationTop({ onReadyChrome, onBeforeReveal } = {}) {
    formationTopActive = true;
    const token = ++requestToken;

    const stepStart = performance.now();
    const [data, imgBase] = await Promise.all([
        loadFormationData().catch((err) => {
            console.warn('[formation-top] data load failed:', err);
            return null;
        }),
        getImageNativeBase().catch(() => ''),
        preloadBg(FORMATION_BG).catch((err) => console.warn('[formation-top] BG preload failed:', err)),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !formationTopActive) return;

    // Update leader card_l image (matches official FormationTop.js: active Quest team leader)
    const leaderImg = document.getElementById('formationTopLeaderImg');
    if (leaderImg && data && imgBase) {
        const leader = getActiveLeaderCard(data);
        if (leader?.displayCardId) {
            leaderImg.src = `${imgBase}/card/image/card_${leader.displayCardId}_l.png`;
            leaderImg.style.display = '';
        } else {
            leaderImg.removeAttribute('src');
            leaderImg.style.display = 'none';
        }
    }

    const elapsed = performance.now() - stepStart;
    if (elapsed < 160) {
        await new Promise((r) => setTimeout(r, 160 - elapsed));
    }
    if (token !== requestToken || !formationTopActive) return;

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(FORMATION_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !formationTopActive) return;

    bindFormationTopEvents();
    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveFormationTop() {
    formationTopActive = false;
    requestToken++;
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
}
