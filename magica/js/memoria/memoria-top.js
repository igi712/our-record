// magica/js/memoria/memoria-top.js — Memoria hub (#/MemoriaTop) + native web_ef_memoria_bg floating cards.

import { magicaUrl } from '../paths.js';
import { loadCocosStudioAssets, CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { changeBg, preloadBg, setBgPortrait, setBgWebcamVideo, getImageNativeBase } from '../engine/bg.js';
import { startBgm } from '../engine/audio.js';
import { clearStageModels } from '../engine/l2d-stage.js';
import { hideMiniChara } from '../engine/mini-chara.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from '../story/story-loader.js';
import {
    STOCK_CAPACITY,
    VAULT_CAPACITY,
    loadMemoriaCatalogData,
    sampleOwnedPieceIds,
    getCatalogPiece,
    getVaultStorages,
    getStorageCount,
} from './memoria-store.js';
import { ensureMemoriaPopupArea, scaleMemoriaPopupInner } from './memoria-filter.js';

export const MEMORIA_BG = { id: 'home:web_0020', dir: 'web', file: 'web_0020.ExportJson' };
const FALLBACK_BGM = 'bgm01_anime07_hca.hca';
const TOP_EFFECT_URL = magicaUrl('resource/image_native/effect/web_ef_memoria_bg/web_ef_memoria_bg.ExportJson');
const CARD_TARGET_W = 652;
const CARD_TARGET_H = 990;
const FRONT_BONES = ['front_00', 'front_01', 'front_02', 'front_03', 'front_04'];

let topEffectAssetsPromise = null;
let activeController = null;
let memoriaTopActive = false;
let requestToken = 0;

let topEffectArmature = null;
let topEffectTick = null;
let topEffectCardTextures = [];

export function getSettingBgm() {
    try {
        const saved = localStorage.getItem('mrSelectedBgBgm');
        if (saved && saved.trim()) return saved.trim();
    } catch {}
    return FALLBACK_BGM;
}

function loadTopEffectAssets() {
    if (!topEffectAssetsPromise) {
        topEffectAssetsPromise = loadCocosStudioAssets(TOP_EFFECT_URL).catch((err) => {
            topEffectAssetsPromise = null;
            throw err;
        });
    }
    return topEffectAssetsPromise;
}

function loadCardTexture(pieceId, imgBase) {
    const piece = getCatalogPiece(pieceId);
    const primaryUrl = piece?.enCardImg
        ? `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/memoria/memoria_${pieceId}_c.png`
        : `${imgBase}/memoria/memoria_${pieceId}_c.png`;
    const fallbackUrl = `${imgBase}/memoria/memoria_${pieceId}_c.png`;

    return new Promise((resolve) => {
        const tryLoad = (url, allowFallback) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    const bt = new PIXI.BaseTexture(img);
                    resolve(new PIXI.Texture(bt));
                } catch {
                    resolve(null);
                }
            };
            img.onerror = () => {
                if (allowFallback && url !== fallbackUrl && fallbackUrl) {
                    tryLoad(fallbackUrl, false);
                } else {
                    resolve(null);
                }
            };
            img.src = url;
        };
        tryLoad(primaryUrl, true);
    });
}

function syncTopEffectPosition() {
    if (!topEffectArmature || topEffectArmature.destroyed) return;
    const viewH = window.VIEWPORT?.viewH || 576;
    topEffectArmature.x = 512;
    topEffectArmature.y = viewH / 2;
}

try {
    window.addEventListener('mrv2:viewportChange', syncTopEffectPosition);
} catch {}

export function stopMemoriaTopEffect() {
    if (topEffectTick) {
        try { window.app?.ticker?.remove(topEffectTick); } catch {}
        topEffectTick = null;
    }
    if (topEffectArmature) {
        try {
            if (topEffectArmature.parent) topEffectArmature.parent.removeChild(topEffectArmature);
            topEffectArmature.destroy({ children: true });
        } catch {}
        topEffectArmature = null;
    }
    for (const tex of topEffectCardTextures) {
        try { tex?.destroy(true); } catch {}
    }
    topEffectCardTextures = [];
}

async function startMemoriaTopEffect(pieceIds, imgBase, token) {
    stopMemoriaTopEffect();
    if (!window.cameraContainer || !window.app) return;

    const assets = await loadTopEffectAssets().catch((err) => {
        console.warn('[memoria-top] web_ef_memoria_bg load failed:', err);
        return null;
    });
    if (!assets || token !== requestToken || !memoriaTopActive) return;

    // Load up to 5 card textures in parallel (wrap if fewer than 5 owned)
    const rawChosen = (pieceIds || []).slice(0, 5);
    const chosen = rawChosen.length > 0
        ? Array.from({ length: 5 }, (_, i) => rawChosen[i % rawChosen.length])
        : [];
    const uniqueIds = Array.from(new Set(chosen));
    const texById = new Map();
    if (imgBase && uniqueIds.length > 0) {
        const loaded = await Promise.all(uniqueIds.map((pid) => loadCardTexture(pid, imgBase)));
        uniqueIds.forEach((pid, idx) => {
            if (loaded[idx]) texById.set(pid, loaded[idx]);
        });
    }
    if (token !== requestToken || !memoriaTopActive) {
        for (const t of texById.values()) {
            try { t?.destroy(true); } catch {}
        }
        return;
    }

    const arm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
    topEffectArmature = arm;

    for (const t of texById.values()) topEffectCardTextures.push(t);
    for (let i = 0; i < FRONT_BONES.length; i++) {
        const tex = texById.get(chosen[i]);
        if (!tex) continue;
        const boneName = FRONT_BONES[i];
        arm.setBoneDisplayTexture(boneName, tex, 0);
        const bone = arm.bones[boneName];
        const sprite = bone?.displays?.[0];
        if (sprite && tex.width > 0 && tex.height > 0) {
            const sx = (CARD_TARGET_W / tex.width) * 0.15;
            const sy = (CARD_TARGET_H / tex.height) * 0.15;
            sprite.scale.set(sx, sy);
        }
    }

    syncTopEffectPosition();
    const mask = window.cameraContainer.mask || window.cameraMask;
    const maskIdx = mask ? window.cameraContainer.children.indexOf(mask) : -1;
    if (maskIdx >= 0) {
        window.cameraContainer.addChildAt(arm, maskIdx);
    } else {
        window.cameraContainer.addChild(arm);
    }
    arm.play('action', true);

    const tick = (delta) => {
        if (token !== requestToken || !memoriaTopActive || !topEffectArmature || topEffectArmature.destroyed) {
            stopMemoriaTopEffect();
            return;
        }
        try { topEffectArmature.update(delta / 60); } catch {}
    };
    topEffectTick = tick;
    window.app.ticker.add(tick);
}

function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
    ));
}

function openStoragePickerPopup(type) {
    const { area, curtain } = ensureMemoriaPopupArea();
    const storages = getVaultStorages();
    const stockCount = getStorageCount(0);
    const vaultCounts = storages.map((s) => getStorageCount(s.setNum));

    const isSell = type === 'sell';
    const el = document.createElement('div');
    el.className = `popupContent open typeC ${isSell ? 'saleSelectPop' : 'archiveSelectPop'}`;

    const vaultCell = (idx) => {
        const st = storages[idx];
        const cnt = vaultCounts[idx];
        const href = isSell ? `#/MemoriaList/archiveSell${st.setNum}` : `#/MemoriaList/archiveList${st.setNum}`;
        const offCls = isSell && cnt <= 0 ? ' off' : '';
        return `<td><span class="TE toArchiveBtn linkBtn se_decide${offCls}" data-href="${href}">
          <span class="name">${escapeHtml(st.name)}</span>
          <span class="pieceNum">${cnt}/${VAULT_CAPACITY}</span>
        </span></td>`;
    };

    if (isSell) {
        el.innerHTML = `
          <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle common_title">Select Location to Sell From</p>
            <div class="normalTitle">Stock</div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
              <tr>
                <td colspan="2"><span class="TE toListBtn linkBtn se_decide${stockCount <= 0 ? ' off' : ''}" data-href="#/MemoriaList/sell">
                  <span class="name">Stock</span>
                  <span class="pieceNum">${stockCount}/${STOCK_CAPACITY}</span>
                </span></td>
              </tr>
            </table>
            <div class="archiveTitle">Vault</div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
              <tr>${vaultCell(0)}${vaultCell(1)}</tr>
              <tr>${vaultCell(2)}${vaultCell(3)}</tr>
            </table>
          </div>
        `;
    } else {
        el.innerHTML = `
          <div class="popupInner">
            <span class="closeDefault popupCloseBtn se_cancel TE"></span>
            <p class="popupTitle common_title">Select Vault to View</p>
            <div class="archiveTitle">Vault</div>
            <table class="popupBtnArea" border="0" cellspacing="0" cellpadding="0">
              <tr>${vaultCell(0)}${vaultCell(1)}</tr>
              <tr>${vaultCell(2)}${vaultCell(3)}</tr>
            </table>
          </div>
        `;
    }

    area.appendChild(el);
    scaleMemoriaPopupInner(el.querySelector('.popupInner'));

    const close = () => {
        el.remove();
        if (!area.querySelector('.popupContent.open') && curtain) curtain.classList.remove('show');
    };

    el.addEventListener('click', (e) => {
        if (e.target.closest('.popupCloseBtn')) {
            e.preventDefault();
            close();
            return;
        }
        const btn = e.target.closest('.linkBtn[data-href]:not(.off)');
        if (btn) {
            e.preventDefault();
            const href = btn.dataset.href;
            close();
            if (href) window.location.hash = href;
        }
    });
}

function bindMemoriaTopEvents() {
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    activeController = new AbortController();
    const { signal } = activeController;

    const root = document.getElementById('MemoriaTop');
    if (!root) return;

    root.addEventListener('pointerdown', (e) => {
        const li = e.target.closest('#MemoriaTop .btnList li');
        if (li) li.classList.add('touch');
    }, { signal });

    const clearTouch = () => {
        root.querySelectorAll('.touch').forEach((el) => el.classList.remove('touch'));
    };
    window.addEventListener('pointerup', clearTouch, { signal });
    window.addEventListener('pointercancel', clearTouch, { signal });

    root.addEventListener('click', (e) => {
        if (e.target.closest('#MemoriaTop .btnList li.archiveLinkBtn')) {
            e.preventDefault();
            openStoragePickerPopup('archive');
            return;
        }
        if (e.target.closest('#MemoriaTop .btnList li.saleLinkBtn')) {
            e.preventDefault();
            openStoragePickerPopup('sell');
            return;
        }
        const btn = e.target.closest('#MemoriaTop .btnList li [data-href]');
        if (!btn) return;
        e.preventDefault();
        const href = btn.dataset.href;
        if (href) window.location.hash = href;
    }, { signal });
}

export async function enterMemoriaTop({ onReadyChrome, onBeforeReveal } = {}) {
    memoriaTopActive = true;
    const token = ++requestToken;

    const stepStart = performance.now();
    const [, imgBase] = await Promise.all([
        loadMemoriaCatalogData().catch((err) => {
            console.warn('[memoria-top] catalog load failed:', err);
            return null;
        }),
        getImageNativeBase().catch(() => ''),
        preloadBg(MEMORIA_BG).catch((err) => console.warn('[memoria-top] BG preload failed:', err)),
        loadTopEffectAssets().catch(() => null),
        startBgm(getSettingBgm(), { autoplay: true }).catch(() => {}),
    ]);
    if (token !== requestToken || !memoriaTopActive) return;

    const elapsed = performance.now() - stepStart;
    if (elapsed < 160) {
        await new Promise((r) => setTimeout(r, 160 - elapsed));
    }
    if (token !== requestToken || !memoriaTopActive) return;

    document.getElementById('ui-layer')?.classList.remove('home-mode', 'menu-closed');
    setBgWebcamVideo(null);
    setBgPortrait(false);
    hideMiniChara();
    clearStageModels();

    document.body.classList.remove('connecting');
    if (typeof onReadyChrome === 'function') onReadyChrome();

    await changeBg(MEMORIA_BG, { visible: true, autoplay: true, crossfadeMs: 160, waitForCrossfade: true }).catch(() => {});
    if (token !== requestToken || !memoriaTopActive) return;

    const sampledIds = sampleOwnedPieceIds(5);
    startMemoriaTopEffect(sampledIds, imgBase, token);

    bindMemoriaTopEvents();
    if (typeof onBeforeReveal === 'function') onBeforeReveal();
}

export function leaveMemoriaTop() {
    memoriaTopActive = false;
    requestToken++;
    stopMemoriaTopEffect();
    if (activeController) {
        activeController.abort();
        activeController = null;
    }
    const el = document.getElementById('MemoriaTop');
    if (el) el.style.display = 'none';
}
