// magica/js/gacha/gacha-animation.js — Native-faithful Fate Weave animation engine
// Matches GachaSceneLayer + GachaState* state machine (states 1..8) in libmadomagi_native.so.

import { CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { loadCocosBackgroundAssets } from '../home-bg.js';
import { preloadModelToRam } from '../viewer/model-assets.js';
import { SPFXInstance, loadSpfxAsset } from '../engine/spfx-player.js';
import { getImageNativeBase } from '../engine/bg.js';
import { startBgm, stopBgm, startSe, stopSfx, resolveSoundNativeBase, getVoiceVolume, onVoiceVolumeChange, getHcaRuntime } from '../engine/audio.js';
import { setTapEffectSuppressed } from '../engine/common-events.js';
import { playUsmMovie, stopUsmMovie } from '../engine/usm-player.js';
import { showStoryLoading, hideStoryLoading } from '../story/story-loading.js';
import { spawnNativeTapEffect } from '../story/story-stage-dom.js';
import { magicaUrl } from '../paths.js';
import { getLastDrawSession } from './gacha-store.js';

const GACHA_BGM = 'bgm01_anime10_hca.hca';

// Verified in libmadomagi_native.so init_array @0x873938 / @0x873d78 (indexed by item.direction - 1, 0..7)
const SPFX_VFXJ_BY_DIR = Object.freeze([
    'Gacha_ef03.vfxj', // 0: Memoria Normal
    'Gacha_ef02.vfxj', // 1: Memoria Rare
    'Gacha_ef01.vfxj', // 2: Card Normal
    'Gacha_ef00.vfxj', // 3: Card Rare
    'Gacha_ef05.vfxj', // 4: Gem Normal
    'Gacha_ef04.vfxj', // 5: Gem Rare
    'Gacha_ef07.vfxj', // 6: Gift Normal
    'Gacha_ef06.vfxj', // 7: Gift Rare
]);

const CARD_EXPECT_MOV_BY_DIR = Object.freeze([
    'CardMemoria',
    'CardMemoriaRare',
    'CardIN',
    'CardIN',
    'CardGem',
    'CardGemRare',
    'CardGift',
    'CardGiftRare',
]);

// Verified in CardExpectation frmEvt @0x9c10b0: attributeId (1..6) -> vfx_02 trigger
const ATTR_TO_VFX02_TRIGGER = Object.freeze({
    1: 6,  // FIRE
    2: 7,  // WATER
    3: 8,  // TIMBER
    4: 9,  // LIGHT
    5: 10, // DARK
    6: 13, // VOID
});

// Verified in ExpectationDirectionState::initialize
const ATTR_MEMORIA_SUFFIX = Object.freeze(['', 'a', 'b', 'c', 'd', 'e', 'f']);

const vfxjCache = new Map();
let cachedGachaAssets = null;
let cachedGachaAssetsPromise = null;

/**
 * CocosStudioArmature with SparkGear (SPFX) frame-event support matching GachaStateBase::execute.
 */
class GachaArmature extends CocosStudioArmature {
    constructor(json, textures, particles) {
        super(json, textures, particles);
        this._vfxDir = null;
        this._vfxToken = 0;
        this._vfxDataMap = new Map();
        this._vfxTriggerOverride = null; // optional (parentBoneName, defaultTrigger) => trigger
    }

    attachVfxConfig(vfxj, vfxDir, triggerOverride = null) {
        this.clearVfx();
        this._vfxDir = vfxDir || null;
        this._vfxTriggerOverride = triggerOverride;
        if (!vfxj || !Array.isArray(vfxj.spark_gear_data)) return;
        for (const group of vfxj.spark_gear_data) {
            if (!group || !group.keyframe || !Array.isArray(group.ef_list)) continue;
            const list = [];
            for (const ef of group.ef_list) {
                if (!ef || !ef.name || !ef.parent_bone) continue;
                list.push({
                    trigger: Number(ef.trigger) || 1,
                    parentBoneName: ef.parent_bone,
                    vfxbName: ef.name,
                    instance: null,
                    loading: false,
                    wantPlay: false,
                    pendingTrigger: null,
                });
            }
            if (list.length) this._vfxDataMap.set(group.keyframe, list);
        }
    }

    handleVfxToken(tokens) {
        if (!tokens || tokens[0] !== 'vfx' || tokens.length < 2) return;
        const keyframe = tokens[1];
        const action = tokens[2] || '';
        const list = this._vfxDataMap.get(keyframe);
        if (!list) return;

        for (const entry of list) {
            if (action === 'stop') {
                entry.wantPlay = false;
                entry.pendingTrigger = null;
                if (entry.instance) entry.instance.stop();
            } else if (action.startsWith('finish')) {
                const kickIdx = parseInt(action.slice(6), 10);
                if (entry.instance && Number.isFinite(kickIdx)) {
                    entry.instance.kickTrigger(kickIdx);
                }
            } else {
                const trig = this._vfxTriggerOverride
                    ? this._vfxTriggerOverride(entry.parentBoneName, entry.trigger)
                    : entry.trigger;
                entry.wantPlay = true;
                entry.pendingTrigger = trig;
                if (entry.instance) {
                    entry.instance.play(trig);
                } else {
                    this._loadVfxEntry(entry);
                }
            }
        }
    }

    _loadVfxEntry(entry) {
        if (entry.loading || !this._vfxDir) return;
        entry.loading = true;
        const token = this._vfxToken;
        const url = `${this._vfxDir}/${entry.vfxbName}`;
        loadSpfxAsset(url).then(({ pkg, textures }) => {
            entry.loading = false;
            if (this.destroyed || token !== this._vfxToken) return;
            const inst = new SPFXInstance(pkg, textures);
            const parentBone = (this.bones && this.bones[entry.parentBoneName]) || null;
            inst.setRootFromBone(parentBone);
            inst.zOrder = (parentBone?.zOrder ?? 0) + 0.5;
            this.addChild(inst);
            this.children.sort((a, b) => (a.zOrder || 0) - (b.zOrder || 0));
            entry.instance = inst;
            if (entry.wantPlay) {
                inst.play(entry.pendingTrigger ?? entry.trigger);
            }
        }).catch(() => {
            entry.loading = false;
        });
    }

    update(dt) {
        super.update(dt);
        for (const list of this._vfxDataMap.values()) {
            for (const entry of list) {
                if (entry.instance) {
                    const parentBone = (this.bones && this.bones[entry.parentBoneName]) || null;
                    entry.instance.setRootFromBone(parentBone);
                    entry.instance.update(dt);
                }
            }
        }
    }

    clearVfx() {
        this._vfxToken++;
        for (const list of this._vfxDataMap.values()) {
            for (const entry of list) {
                if (entry.instance) {
                    if (entry.instance.parent) entry.instance.parent.removeChild(entry.instance);
                    entry.instance.destroy({ children: true });
                    entry.instance = null;
                }
            }
        }
        this._vfxDataMap.clear();
    }

    destroy(options) {
        this.clearVfx();
        super.destroy(options);
    }
}

const downPngCache = new Map();

async function fetchDownPngTexture(vfxDir, filename) {
    const url = `${vfxDir}/down_png/${filename}`;
    if (downPngCache.has(url)) return downPngCache.get(url);
    const tex = await loadPlainTexture(url);
    if (tex) downPngCache.set(url, tex);
    return tex;
}

function resolveHintFiles(payload) {
    const dir1 = Number(payload?.direction1) || 1;
    const dir2 = Number(payload?.direction2) || 1;
    const dir3 = Number(payload?.direction3) || 1;
    const attrName = payload?.direction2AttributeId || 'VOID';
    const attrMap = { FIRE: 1, WATER: 2, TIMBER: 3, LIGHT: 4, DARK: 5, VOID: 6 };
    const attrIdx = attrMap[attrName] || 0;
    const mem20File = dir1 >= 2 ? 'memoria0000a.png' : 'memoria0000.png';
    const mem16File = dir2 >= 2 ? `memoria0004${ATTR_MEMORIA_SUFFIX[attrIdx] || ''}.png` : 'memoria0004.png';
    const mem11Files = ['memoria0009.png', 'memoria0009a.png', 'memoria0009b.png'];
    const mem11File = mem11Files[Math.max(0, Math.min(2, dir3 - 1))];
    return { mem20File, mem16File, mem11File };
}

async function fetchVfxj(vfxDir, filename) {
    const url = `${vfxDir}/${filename}`;
    if (vfxjCache.has(url)) return vfxjCache.get(url);
    try {
        const resp = await fetch(url);
        if (!resp.ok) return null;
        const data = await resp.json();
        vfxjCache.set(url, data);
        return data;
    } catch {
        return null;
    }
}

async function ensureGachaAssets(vfxDir) {
    if (cachedGachaAssets) return cachedGachaAssets;
    if (!cachedGachaAssetsPromise) {
        cachedGachaAssetsPromise = (async () => {
            try {
                const assets = await loadCocosBackgroundAssets(`${vfxDir}/Gacha.ExportJson.gz`);
                cachedGachaAssets = assets;
                return assets;
            } catch {
                const assets = await loadCocosBackgroundAssets(`${vfxDir}/Gacha.ExportJson`);
                cachedGachaAssets = assets;
                return assets;
            }
        })().catch((err) => {
            cachedGachaAssetsPromise = null;
            throw err;
        });
    }
    return cachedGachaAssetsPromise;
}

function loadImage(url) {
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = url;
    });
}

/**
 * Matches GachaStateBase::createCardTexture / createItemTexture (652x990 RenderTexture).
 * CARD: card art bottom + frame top. ITEM/GIFT: frame bottom + item top.
 */
async function buildCompositeTexture(bottomUrl, topUrl) {
    const [botImg, topImg] = await Promise.all([
        bottomUrl ? loadImage(bottomUrl) : Promise.resolve(null),
        topUrl ? loadImage(topUrl) : Promise.resolve(null),
    ]);
    if (!botImg && !topImg) return null;

    const W = 652;
    const H = 990;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (botImg) {
        const x = Math.round((W - botImg.naturalWidth) / 2);
        const y = Math.round((H - botImg.naturalHeight) / 2);
        ctx.drawImage(botImg, x, y);
    }
    if (topImg) {
        const x = Math.round((W - topImg.naturalWidth) / 2);
        const y = Math.round((H - topImg.naturalHeight) / 2);
        ctx.drawImage(topImg, x, y);
    }
    return PIXI.Texture.from(canvas);
}

async function loadPlainTexture(url) {
    const img = await loadImage(url);
    if (!img) return null;
    return PIXI.Texture.from(img);
}

// --- Voice playback helper (uses HCA runtime + AnalyserNode for Live2D lip-sync, fails softly if missing) ---
let activeVoiceCtx = null;
let activeVoiceSource = null;
let activeVoiceAnalyser = null;
let activeVoiceGain = null;
let voiceToken = 0;
let unsubVoiceVol = null;

function stopGachaVoice() {
    voiceToken += 1;
    if (mitamaController) {
        try { mitamaController.setMic(false); } catch {}
    }
    if (activeVoiceSource) {
        try { activeVoiceSource.onended = null; } catch {}
        try { activeVoiceSource.stop(); } catch {}
        try { activeVoiceSource.disconnect(); } catch {}
        activeVoiceSource = null;
    }
    if (activeVoiceAnalyser) {
        try { activeVoiceAnalyser.disconnect(); } catch {}
        activeVoiceAnalyser = null;
    }
    if (activeVoiceGain) {
        try { activeVoiceGain.disconnect(); } catch {}
        activeVoiceGain = null;
    }
}

async function playGachaVoice(relPath, { lipSync = false } = {}) {
    stopGachaVoice();
    const myVoiceToken = voiceToken;
    const mySessionToken = sessionToken;
    const isStale = () => !running || myVoiceToken !== voiceToken || mySessionToken !== sessionToken;
    if (isStale()) return;

    try {
        const base = await resolveSoundNativeBase();
        if (isStale()) return;
        const resp = await fetch(`${base}/${relPath}`);
        if (!resp.ok || isStale()) return;
        const rawBytes = new Uint8Array(await resp.arrayBuffer());
        if (isStale()) return;
        const { worker, hcaModule } = await getHcaRuntime();
        if (!worker || !hcaModule || isStale()) return;
        const info = new hcaModule.HCAInfo(rawBytes.slice(0));
        const decrypted = info.cipher === 0
            ? rawBytes
            : await worker.decrypt(rawBytes.slice(0), 0x01395C51, 0);
        if (isStale()) return;
        const wav = await worker.decode(decrypted.slice(0), 16);
        if (!wav || isStale()) return;
        const wavBuffer = wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength);
        if (!activeVoiceCtx) {
            const Ctx = window.AudioContext || window.webkitAudioContext;
            activeVoiceCtx = new Ctx();
        }
        if (activeVoiceCtx.state === 'suspended') {
            await activeVoiceCtx.resume().catch(() => {});
            if (isStale()) return;
        }
        const audioBuf = await activeVoiceCtx.decodeAudioData(wavBuffer);
        if (isStale()) return;

        const src = activeVoiceCtx.createBufferSource();
        const analyser = activeVoiceCtx.createAnalyser();
        analyser.fftSize = 1024;
        const gain = activeVoiceCtx.createGain();
        gain.gain.value = getVoiceVolume();
        src.buffer = audioBuf;
        // Keep AnalyserNode upstream of gainNode so lip-sync works even at voice volume 0
        src.connect(analyser);
        analyser.connect(gain);
        gain.connect(activeVoiceCtx.destination);
        activeVoiceSource = src;
        activeVoiceAnalyser = analyser;
        activeVoiceGain = gain;
        if (lipSync && mitamaController && mitamaModel && !mitamaModel.destroyed) {
            mitamaController.setMic(true, analyser, new Uint8Array(analyser.fftSize), 1.8);
        }
        src.start(0);
        src.onended = () => {
            if (activeVoiceSource === src) {
                activeVoiceSource = null;
                activeVoiceAnalyser = null;
                activeVoiceGain = null;
                if (mitamaController) {
                    try { mitamaController.setMic(false); } catch {}
                }
            }
            try { src.disconnect(); } catch {}
            try { analyser.disconnect(); } catch {}
            try { gain.disconnect(); } catch {}
        };
    } catch {
        // Missing voice files fail softly per AGENTS.md
    }
}

// --- Controller state ---
let running = false;
let sessionToken = 0;
let stateToken = 0;
let gachaPixiRoot = null;
let overlayEl = null;
let skipBtnEl = null;
let skipImgEl = null;
let dialogEl = null;
let whiteCurtainEl = null;

let savedHiddenNodes = [];
let savedUiLayerDisplay = '';
let tickerFn = null;
let resizeHandler = null;

let currentStateId = 0; // 3=WaitStart, 4=Expect, 5=CardExpect, 6=CardResult, 7=Movie, 8=Finalize
let skipMode = 1; // 1=Skip Direction (b01), 2=Skip Result (b02)
let waitingTapReady = false;
let animPayload = null;
let itemQueue = [];
let activeItem = null;
let vfxDirUrl = '';
let gachaAssets = null;

let activeArmatures = [];
let mainArmature = null;
let touchArmature = null;
let mitamaModel = null;
let mitamaController = null;
let mitamaParams = null;
let cardArmature = null;
let cardTexturesToDispose = [];

function getViewH() {
    if (window.VIEWPORT && Number.isFinite(window.VIEWPORT.viewH) && window.VIEWPORT.viewH > 0) {
        return window.VIEWPORT.viewH;
    }
    return 576;
}

function syncOverlayBounds() {
    if (!overlayEl || !window.cameraContainer || !window.app) return;
    const scale = window.cameraContainer.scale.x || 1;
    const viewW = window.VIEWPORT?.viewW || 1024;
    const viewH = getViewH();
    const left = Math.floor(window.cameraContainer.x || 0);
    const top = Math.floor(window.cameraContainer.y || 0);

    overlayEl.style.left = `${left}px`;
    overlayEl.style.top = `${top}px`;
    overlayEl.style.width = `${viewW}px`;
    overlayEl.style.height = `${viewH}px`;
    overlayEl.style.transform = `scale(${scale})`;

    // Center active armatures in 1024 x viewH
    const cx = viewW / 2;
    const cy = viewH / 2;
    for (const arm of activeArmatures) {
        arm.position.set(cx, cy);
    }
    updateMitamaPlacement();
}

function suspendUnderlyingScene() {
    setTapEffectSuppressed(true);
    savedHiddenNodes = [];
    const uiLayer = document.getElementById('ui-layer');
    if (uiLayer) {
        savedUiLayerDisplay = uiLayer.style.display;
        uiLayer.style.display = 'none';
    }
    if (window.cameraContainer) {
        const mask = window.cameraContainer.mask || window.cameraMask;
        for (const child of window.cameraContainer.children) {
            if (child === gachaPixiRoot || child === mask || child === window.cameraMask) continue;
            if (child.visible) {
                child.visible = false;
                savedHiddenNodes.push(child);
            }
        }
    }
}

function restoreUnderlyingScene() {
    for (const node of savedHiddenNodes) {
        if (node && !node.destroyed) node.visible = true;
    }
    savedHiddenNodes = [];
    const uiLayer = document.getElementById('ui-layer');
    if (uiLayer) {
        uiLayer.style.display = savedUiLayerDisplay || '';
    }
    setTapEffectSuppressed(false);
}

function clearCardTextures() {
    for (const tex of cardTexturesToDispose) {
        try { tex.destroy(true); } catch {}
    }
    cardTexturesToDispose = [];
}

function removeArmature(arm) {
    if (!arm) return;
    const idx = activeArmatures.indexOf(arm);
    if (idx >= 0) activeArmatures.splice(idx, 1);
    if (arm.parent) arm.parent.removeChild(arm);
    try { arm.destroy({ children: true }); } catch {}
}

function removeMitama() {
    if (mitamaController) {
        try { mitamaController.setMic(false); } catch {}
        try { mitamaController.destroy(); } catch {}
        mitamaController = null;
    }
    mitamaParams = null;
    if (!mitamaModel) return;
    if (mitamaModel.parent) mitamaModel.parent.removeChild(mitamaModel);
    try { mitamaModel.destroy({ children: true }); } catch {}
    mitamaModel = null;
}

function createCenteredArmature() {
    const arm = new GachaArmature(gachaAssets.json, gachaAssets.textures, gachaAssets.particles);
    const viewH = getViewH();
    arm.position.set(512, viewH / 2);
    gachaPixiRoot.addChild(arm);
    activeArmatures.push(arm);
    return arm;
}

function flashWhiteIn(durationMs = 330) {
    if (!whiteCurtainEl) return;
    whiteCurtainEl.style.transition = 'none';
    whiteCurtainEl.style.opacity = '1';
    void whiteCurtainEl.offsetWidth;
    whiteCurtainEl.style.transition = `opacity ${durationMs}ms ease-out`;
    whiteCurtainEl.style.opacity = '0';
}

function playGachaSeOrJingle(kind, num) {
    if (kind === 'jingle' || num === 1302 || num === 1303 || num === 1304) {
        startSe(`jingle/${num}_gacha_animation_hca.hca`, { trackAsSfx: true }).catch(() => {});
    } else {
        startSe(`se/${num}_gacha_animation_hca.hca`, { trackAsSfx: true }).catch(() => {});
    }
}

function dispatchGachaFrameEvent(arm, evtStr, { item = null, isCardExpect = false, isCardResult = false } = {}) {
    if (!evtStr) return;
    const parts = String(evtStr).split(',');
    for (const rawPart of parts) {
        const part = rawPart.trim();
        if (!part) continue;

        if (part === 'whiteout') {
            waitingTapReady = true;
            if (dialogEl && animPayload && animPayload.message) {
                dialogEl.textContent = animPayload.message;
                dialogEl.classList.add('is-visible');
            }
            if (animPayload && animPayload.messageId) {
                const padded = String(animPayload.messageId).padStart(2, '0');
                playGachaVoice(`voice/vo_game_0003_${padded}_hca.hca`, { lipSync: true });
            }
            continue;
        }

        if (part === 'se_cardin' && isCardExpect && item) {
            if (item.type === 'CARD') playGachaSeOrJingle('jingle', 1303);
            else if (item.type === 'PIECE') playGachaSeOrJingle('jingle', 1304);
            continue;
        }

        if (part === 'se_cardout' && isCardResult && item) {
            const dirIdx = Math.max(0, Math.min(7, (Number(item.direction) || 1) - 1));
            const isNormalDir = ((1 << dirIdx) & 0x55) !== 0; // even directions 0,2,4,6 -> se_1305; odd 1,3,5,7 -> se_1306
            playGachaSeOrJingle('se', isNormalDir ? 1305 : 1306);
            continue;
        }

        const tokens = part.split('_');
        if (tokens[0] === 'vfx') {
            arm.handleVfxToken(tokens);
        } else if (tokens[0] === 'se' && tokens[1]) {
            const num = parseInt(tokens[1], 10);
            if (Number.isFinite(num)) playGachaSeOrJingle('se', num);
        } else if (tokens[0] === 'jingle' && tokens[1]) {
            const num = parseInt(tokens[1], 10);
            if (Number.isFinite(num)) playGachaSeOrJingle('jingle', num);
        }
    }
}

function computeMitamaBaseScale(model, live2dId, params) {
    const coreModel = model?.internalModel?.coreModel;
    const readNum = (v) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : null;
    };
    const tryGet = (fn) => {
        try { return fn(); } catch { return null; }
    };
    const canvasWidthUnits =
        readNum(coreModel?.canvasWidth) ??
        readNum(coreModel?.CanvasWidth) ??
        readNum(tryGet(() => coreModel?.getCanvasWidth?.())) ??
        readNum(tryGet(() => coreModel?.GetCanvasWidth?.())) ??
        1;
    const modelScaleParam = String(live2dId) === '160100' ? 1.3 : Number(params?.modelScale ?? 1.3);
    const origW = model?.internalModel?.originalWidth || 1024;
    return (((1024 / 2) * canvasWidthUnits) / origW) * modelScaleParam;
}

function updateMitamaPlacement() {
    if (!mitamaModel || mitamaModel.destroyed) return;
    const viewH = getViewH();
    const heightParam = Number(mitamaParams?.height ?? 0);
    const offsetY = -(heightParam - 0.5) * (1024 / viewH);
    const live2dBone = mainArmature?.bones?.Live2D;
    if (live2dBone && mitamaModel.parent === live2dBone) {
        mitamaModel.position.set(0, offsetY);
    } else {
        mitamaModel.position.set(512, viewH / 2 + 61 + offsetY);
    }
}

async function preloadMitamaLive2D(token) {
    if (!window.PIXI || !window.PIXI.live2d || !window.PIXI.live2d.Live2DModel) return null;
    const live2dId = String((animPayload && animPayload.live2dId) || 101700);
    try {
        const fileList = await preloadModelToRam(live2dId, { showConnecting: false });
        if (!running || token !== sessionToken) return null;
        const model = await window.PIXI.live2d.Live2DModel.from(fileList, { autoInteract: false });
        if (!running || token !== sessionToken) {
            model.destroy({ children: true });
            return null;
        }
        const paramsFile = fileList.find((f) => f.webkitRelativePath === 'params.json');
        const jsonFile = fileList.find((f) => f.webkitRelativePath === 'model.model3.json');
        const paramsJson = paramsFile ? JSON.parse(await paramsFile.text()) : {};
        const modelJson = jsonFile ? JSON.parse(await jsonFile.text()) : {};

        model.anchor.set(0.5, 0.5);
        try { model.autoInteract = false; model._autoInteract = false; } catch {}
        const baseScale = computeMitamaBaseScale(model, live2dId, paramsJson);
        model.scale.set(baseScale);

        let controller = null;
        if (typeof window.createMagirecoStyleControllerV2 === 'function') {
            try {
                // Native GachaWaitingForStartState::initialize does NOT call StartMotion —
                // Mitama holds her static base pose (blink + ParamBreath + voice lip-sync only)
                // until GachaWaitingForStartState::nextState triggers live2dDetail on tap.
                controller = window.createMagirecoStyleControllerV2(model, modelJson);
                const idleFace = paramsJson?.idleFace?.[0] || 'mtn_ex_010.exp3.json';
                if (idleFace) controller.setExpressionByName(idleFace);
                try { model.update(10); } catch {}
            } catch (err) {
                console.warn('[GachaAnimation] Mitama controller setup failed:', err);
                controller = null;
            }
        }
        if (!running || token !== sessionToken) {
            if (controller) try { controller.destroy(); } catch {}
            model.destroy({ children: true });
            return null;
        }
        return { model, paramsJson, modelJson, controller };
    } catch (err) {
        console.warn('[GachaAnimation] Mitama Live2D preload failed:', err);
        return null;
    }
}

function attachMitamaToMainArmature(bundle) {
    if (!bundle || !bundle.model || bundle.model.destroyed || !mainArmature || mainArmature.destroyed) return;
    const { model, paramsJson, controller } = bundle;
    mitamaModel = model;
    mitamaParams = paramsJson || {};
    mitamaController = controller || null;

    const live2dBone = mainArmature.bones && mainArmature.bones.Live2D;
    if (live2dBone) {
        if (live2dBone.displays && live2dBone.displays[0]) {
            live2dBone.displays[0].renderable = false;
        }
        live2dBone.addChild(model);
    } else {
        gachaPixiRoot.addChild(model);
    }
    updateMitamaPlacement();
}

function syncMitamaVisibility() {
    if (!mitamaModel || mitamaModel.destroyed || !mainArmature || mainArmature.destroyed) return;
    const live2dBone = mainArmature.bones && mainArmature.bones.Live2D;
    if (live2dBone && live2dBone.displays && live2dBone.displays[0]) {
        mitamaModel.visible = Boolean(live2dBone.displays[0].visible);
    }
}

function triggerMitamaDetailMotion() {
    if (!mitamaModel || mitamaModel.destroyed || !animPayload || !animPayload.live2dDetail) return;
    const detail = String(animPayload.live2dDetail);
    // Native GachaWaitingForStartState::nextState (0x009d04ac):
    // 7 or 8 digits -> motionNum(2|3) + expCode(3) + cheek(1) + tear(1)
    const motionNum = detail.length >= 7 ? parseInt(detail.slice(0, detail.length - 5), 10) : 0;
    const expCode = detail.length >= 7 ? detail.slice(detail.length - 5, detail.length - 2) : null;
    const cheek = detail.length >= 7 ? parseInt(detail.slice(detail.length - 2, detail.length - 1), 10) : 0;
    const tear = detail.length >= 7 ? parseInt(detail.slice(detail.length - 1), 10) : 0;

    if (mitamaController) {
        const idx = mitamaController.motionIndexByNumber?.get(motionNum) ?? 0;
        try { mitamaController.startMotion(mitamaController.defaultMotionGroup, idx); } catch {}
        if (expCode) {
            try { mitamaController.setExpressionByName(`mtn_ex_${expCode}.exp3.json`); } catch {}
        }
        if (Number.isFinite(cheek) && cheek > 0) {
            try { mitamaController.setCheek(cheek, true); } catch {}
        }
        if (Number.isFinite(tear) && tear > 0) {
            try { mitamaController.setTear(tear, true); } catch {}
        }
    } else {
        if (expCode) {
            try { mitamaModel.expression(`mtn_ex_${expCode}.exp3.json`); } catch {}
        }
        try { mitamaModel.motion('Motion', 0, 3); } catch {}
    }
}

// --- State 3: WaitingForStart ---
async function enterWaitingForStart(token, preloadedMitama = null) {
    currentStateId = 3;
    const st = ++stateToken;
    waitingTapReady = false;
    startBgm(GACHA_BGM, { autoplay: true, crossfadeMs: 400 }).catch(() => {});

    mainArmature = createCenteredArmature();
    if (preloadedMitama) {
        attachMitamaToMainArmature(preloadedMitama);
    }

    mainArmature.onFrameEvent = (evt) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        dispatchGachaFrameEvent(mainArmature, evt);
    };
    mainArmature.onMovementEvent = (type, movName) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        if (type === 'complete' && movName === 'GachaIN') {
            waitingTapReady = true;
            mainArmature.play('GachaINLoop', true);
            mainArmature.update(0);
            if (!touchArmature) {
                touchArmature = createCenteredArmature();
                touchArmature.play('touchScreen', true);
                touchArmature.update(0);
            }
        }
    };
    mainArmature.play('GachaIN', false);
    mainArmature.update(0);
    syncMitamaVisibility();
}

// --- State 4: ExpectationDirection ---
async function enterExpectationDirection(token) {
    currentStateId = 4;
    const st = ++stateToken;
    stopGachaVoice();
    triggerMitamaDetailMotion();
    if (dialogEl) dialogEl.classList.remove('is-visible');
    if (touchArmature) {
        removeArmature(touchArmature);
        touchArmature = null;
    }

    if (!mainArmature) {
        mainArmature = createCenteredArmature();
    }

    // Apply direction1..3 bone skin swaps from gacha_v2/down_png/ (verified in ExpectationDirectionState::initialize)
    const { mem20File, mem16File, mem11File } = resolveHintFiles(animPayload);
    const [tex20, tex16, tex11, vfx10] = await Promise.all([
        fetchDownPngTexture(vfxDirUrl, mem20File),
        fetchDownPngTexture(vfxDirUrl, mem16File),
        fetchDownPngTexture(vfxDirUrl, mem11File),
        fetchVfxj(vfxDirUrl, 'Gacha_ef10.vfxj'),
    ]);
    if (!running || token !== sessionToken || st !== stateToken) return;

    if (tex20) mainArmature.setBoneDisplayTexture('memory20', tex20, 1);
    if (tex16) mainArmature.setBoneDisplayTexture('memory16', tex16, 1);
    if (tex11) mainArmature.setBoneDisplayTexture('memory11', tex11, 1);
    if (vfx10) mainArmature.attachVfxConfig(vfx10, vfxDirUrl);

    mainArmature.onFrameEvent = (evt) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        dispatchGachaFrameEvent(mainArmature, evt);
    };
    mainArmature.onMovementEvent = (type, movName) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        if (type === 'complete' && movName === 'Gacha') {
            enterCardExpectation(token);
        }
    };
    mainArmature.play('Gacha', false);
    mainArmature.update(0);
}

// --- State 5: CardExpectationDirection ---
async function enterCardExpectation(token) {
    currentStateId = 5;
    const st = ++stateToken;
    stopSfx();
    stopGachaVoice();
    if (dialogEl) dialogEl.classList.remove('is-visible');
    if (touchArmature) {
        removeArmature(touchArmature);
        touchArmature = null;
    }

    if (!itemQueue.length) {
        removeMitama();
        if (mainArmature) { removeArmature(mainArmature); mainArmature = null; }
        if (cardArmature) { removeArmature(cardArmature); cardArmature = null; }
        clearCardTextures();
        enterFinalize();
        return;
    }

    const item = itemQueue[0]; // peeked here, popped in State 6
    activeItem = item;
    startBgm(GACHA_BGM, { autoplay: true, crossfadeMs: 300 }).catch(() => {});

    // Pre-build this item's 652x990 result card texture while CardExpectation plays
    if (!item._cardTexPromise) {
        item._cardTexPromise = buildCardDammyTexture(item);
    }

    const dirIdx = Math.max(0, Math.min(7, (Number(item.direction) || 1) - 1));
    const vfxFile = SPFX_VFXJ_BY_DIR[dirIdx] || 'Gacha_ef03.vfxj';
    const movName = CARD_EXPECT_MOV_BY_DIR[dirIdx] || 'CardMemoria';

    // Keep outgoing armature visible until vfxj is ready to avoid dark flashes
    const vfxj = await fetchVfxj(vfxDirUrl, vfxFile);
    if (!running || token !== sessionToken || st !== stateToken) return;

    const prevMain = mainArmature;
    const prevCard = cardArmature;
    mainArmature = null;
    cardArmature = null;

    const nextArm = createCenteredArmature();
    if (vfxj) {
        const triggerOverride = item.type === 'CARD'
            ? (parentBone, defTrig) => {
                if (parentBone === 'vfx_02') {
                    return ATTR_TO_VFX02_TRIGGER[item.attributeNum] || defTrig;
                }
                return defTrig;
            }
            : null;
        nextArm.attachVfxConfig(vfxj, vfxDirUrl, triggerOverride);
    }

    nextArm.onFrameEvent = (evt) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        dispatchGachaFrameEvent(nextArm, evt, { item, isCardExpect: true });
    };
    nextArm.onMovementEvent = (type) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        if (type === 'complete') {
            advanceFromCardExpectation(token);
        }
    };
    nextArm.play(movName, false);
    nextArm.update(0);
    cardArmature = nextArm;

    // Swap out previous state's armatures synchronously after nextArm's frame 0 is posed
    removeMitama();
    if (prevMain) removeArmature(prevMain);
    if (prevCard) removeArmature(prevCard);
    clearCardTextures();
}

function advanceFromCardExpectation(token) {
    stopSfx();
    stopGachaVoice();
    const item = itemQueue[0];
    if (!item) {
        enterFinalize();
        return;
    }
    // Verified in CardExpectation::nextState: CARD && charaId!=0 && isNew -> State 7 (MovieDirection), else State 6
    if (item.type === 'CARD' && item.charaId && item.isNew) {
        enterMovieDirection(token, item);
    } else {
        enterCardResult(token);
    }
}

// --- State 7: MovieDirection ---
async function enterMovieDirection(token, item) {
    currentStateId = 7;
    const st = ++stateToken;
    stopGachaVoice();
    if (cardArmature) {
        removeArmature(cardArmature);
        cardArmature = null;
    }
    await stopBgm({ fadeMs: 200 }).catch(() => {});
    if (!running || token !== sessionToken || st !== stateToken) return;

    flashWhiteIn(330);
    const movieRel = `char/movie_${item.charaId}.usm`;
    try {
        await playUsmMovie(movieRel, {
            allowSkip: true,
            fadeInMs: 0,
            fadeOutMs: 150,
        });
    } catch {
        // Missing .usm fails softly and proceeds directly to CardResult
    }
    if (!running || token !== sessionToken || st !== stateToken) return;
    startBgm(GACHA_BGM, { autoplay: true, crossfadeMs: 300 }).catch(() => {});
    enterCardResult(token);
}

async function buildCardDammyTexture(item) {
    const nativeBase = await getImageNativeBase();
    if (item.type === 'CARD') {
        const cardUrl = `${nativeBase}/card/image/card_${item.cardId}_c.png`;
        const attrLower = String(item.attributeId || 'void').toLowerCase();
        const rankN = Math.max(1, Math.min(5, Number(item.rankNum) || 2));
        const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_${attrLower}_rank_${rankN}.png`);
        return buildCompositeTexture(cardUrl, frameUrl);
    }
    if (item.type === 'PIECE') {
        const memUrl = `${nativeBase}/memoria/memoria_${item.pieceId}_c.png`;
        return loadPlainTexture(memUrl);
    }
    // ITEM / GIFT: frame bottom, item top
    const rankN = Math.max(1, Math.min(5, Number(item.rankNum) || 2));
    const frameUrl = magicaUrl(`resource/image_native/card/frame/frame_rank_${rankN}.png`);
    const itemUrl = `${nativeBase}/item/${item.itemId}_b.png`;
    return buildCompositeTexture(frameUrl, itemUrl);
}

// --- State 6: CardResultDirection ---
async function enterCardResult(token) {
    currentStateId = 6;
    const st = ++stateToken;
    stopSfx();
    stopGachaVoice();

    if (!itemQueue.length) {
        if (cardArmature) { removeArmature(cardArmature); cardArmature = null; }
        clearCardTextures();
        enterFinalize();
        return;
    }
    const item = itemQueue.shift();
    activeItem = item;

    const dirIdx = Math.max(0, Math.min(7, (Number(item.direction) || 1) - 1));
    const vfxFile = SPFX_VFXJ_BY_DIR[dirIdx] || 'Gacha_ef03.vfxj';

    // Keep outgoing armature visible while awaiting vfxj + cardTex to avoid dark flashes
    const texPromise = item._cardTexPromise || buildCardDammyTexture(item);
    item._cardTexPromise = null;
    const [vfxj, cardTex] = await Promise.all([
        fetchVfxj(vfxDirUrl, vfxFile),
        texPromise,
    ]);
    if (!running || token !== sessionToken || st !== stateToken) {
        if (cardTex) try { cardTex.destroy(true); } catch {}
        return;
    }

    const prevCard = cardArmature;
    cardArmature = null;
    const prevTextures = cardTexturesToDispose.slice();
    cardTexturesToDispose = [];

    const nextArm = createCenteredArmature();
    if (vfxj) nextArm.attachVfxConfig(vfxj, vfxDirUrl);
    if (cardTex) {
        cardTexturesToDispose.push(cardTex);
        nextArm.setBoneDisplayTexture('CardDammy00', cardTex, 0);
    }

    // Verified in CardResult::setAnimetion: play vo_char_<charaId>_00_02 for NEW Magical Girls
    if (item.charaId && item.isNew) {
        playGachaVoice(`voice/vo_char_${item.charaId}_00_02_hca.hca`);
    }

    let inDestiny = false;

    nextArm.onFrameEvent = (evt) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        dispatchGachaFrameEvent(nextArm, evt, { item, isCardResult: true });
    };

    nextArm.onMovementEvent = async (type, movName) => {
        if (!running || token !== sessionToken || st !== stateToken) return;
        if (type === 'complete' && movName === 'CardOUT') {
            // Transition to CardLoop; hide NEW bone if !isNew
            nextArm.play('CardLoop', true);
            nextArm.update(0);
            if (!item.isNew && nextArm.bones && nextArm.bones.NEW) {
                nextArm.bones.NEW.visible = false;
            }
        } else if (type === 'loopComplete' && movName === 'CardLoop') {
            // Verified in CardResult::setLoopAnimation movEvt: !isNew && type == CARD -> DestinyGem
            if (!inDestiny && !item.isNew && item.type === 'CARD' && item.charaId) {
                inDestiny = true;
                const nativeBase = await getImageNativeBase();
                const gemTex = await loadPlainTexture(`${nativeBase}/chara/chara_${item.charaId}_h.png`);
                if (!running || token !== sessionToken || st !== stateToken || cardArmature !== nextArm) {
                    if (gemTex) try { gemTex.destroy(true); } catch {}
                    return;
                }
                if (gemTex) {
                    cardTexturesToDispose.push(gemTex);
                    nextArm.setBoneDisplayTexture('ITEM', gemTex, 0);
                }
                nextArm.play('DestinyGem', false);
                nextArm.update(0);
            }
        } else if (type === 'complete' && movName === 'DestinyGem') {
            advanceFromCardResult(token);
        }
    };

    nextArm.play('CardOUT', false);
    if (!item.isNew && nextArm.bones && nextArm.bones.NEW) {
        nextArm.bones.NEW.visible = false;
    }
    nextArm.update(0);
    cardArmature = nextArm;

    if (prevCard) removeArmature(prevCard);
    for (const t of prevTextures) {
        try { t.destroy(true); } catch {}
    }
}

function advanceFromCardResult(token) {
    stopGachaVoice();
    stopSfx();
    if (itemQueue.length > 0) {
        enterCardExpectation(token);
    } else {
        enterFinalize();
    }
}

// --- State 8: Finalize ---
function enterFinalize() {
    currentStateId = 8;
    stateToken += 1;
    stopGachaVoice();
    stopSfx();
    window.location.hash = '#/GachaResult';
}

// --- User Interaction (Tap & Skip) ---
function onOverlayPointerDown(e) {
    if (!running || !overlayEl) return;
    spawnNativeTapEffect(overlayEl, e);
}

function onOverlayTap(e) {
    if (!running) return;
    if (e.target && e.target.closest && e.target.closest('.gachaSkipBtn')) return;
    const token = sessionToken;

    if (currentStateId === 3) {
        if (!waitingTapReady) return;
        enterExpectationDirection(token);
    } else if (currentStateId === 4) {
        enterCardExpectation(token);
    } else if (currentStateId === 5) {
        advanceFromCardExpectation(token);
    } else if (currentStateId === 6) {
        advanceFromCardResult(token);
    }
}

function onSkipClick(e) {
    e.stopPropagation();
    if (!running) return;
    const token = sessionToken;

    if (skipMode === 1) {
        // Verified in GachaStateBase::onSkipBase (@0x009cdb7c):
        // Swap to skipResultButton (gacha_skip_b02.png), prune !isNew && rarity <= RANK_2, switch to mode 2.
        // WaitingForStart & CardResult onSkip are no-ops (keep Mitama / current card on screen until tap or mode-2 skip).
        skipMode = 2;
        if (skipImgEl) skipImgEl.src = `${vfxDirUrl}/gacha_skip_b02.png`;
        itemQueue = itemQueue.filter((it) => it.isNew || (it.rankNum || 2) >= 3);
        if (currentStateId === 4 || currentStateId === 5) {
            stopSfx();
            stopGachaVoice();
            if (itemQueue.length > 0) {
                enterCardExpectation(token);
            } else {
                enterFinalize();
            }
        }
    } else {
        // Mode 2: jump straight to Finalize -> GachaResult unconditionally
        enterFinalize();
    }
}

function mountOverlay() {
    if (overlayEl) return;
    overlayEl = document.createElement('div');
    overlayEl.id = 'gachaAnimOverlay';
    overlayEl.innerHTML = `
        <div class="gachaDialogBox"></div>
        <div class="gachaWhiteCurtain"></div>
        <button type="button" class="gachaSkipBtn se_decide" aria-label="Skip">
            <img src="" alt="Skip">
        </button>
    `;
    dialogEl = overlayEl.querySelector('.gachaDialogBox');
    whiteCurtainEl = overlayEl.querySelector('.gachaWhiteCurtain');
    skipBtnEl = overlayEl.querySelector('.gachaSkipBtn');
    skipImgEl = skipBtnEl.querySelector('img');

    overlayEl.addEventListener('pointerdown', onOverlayPointerDown);
    overlayEl.addEventListener('pointerup', onOverlayTap);
    skipBtnEl.addEventListener('click', onSkipClick);
    document.body.appendChild(overlayEl);
}

function unmountOverlay() {
    if (!overlayEl) return;
    overlayEl.removeEventListener('pointerdown', onOverlayPointerDown);
    overlayEl.removeEventListener('pointerup', onOverlayTap);
    if (skipBtnEl) skipBtnEl.removeEventListener('click', onSkipClick);
    overlayEl.remove();
    overlayEl = null;
    skipBtnEl = null;
    skipImgEl = null;
    dialogEl = null;
    whiteCurtainEl = null;
}

export async function enterGachaAnimation() {
    const session = getLastDrawSession();
    if (!session || !session.gachaAnimation || !session.gachaAnimation.gachaResultList?.length) {
        window.location.hash = '#/GachaTop';
        return;
    }

    leaveGachaAnimation();
    running = true;
    sessionToken += 1;
    stateToken += 1;
    const token = sessionToken;
    unsubVoiceVol = onVoiceVolumeChange((vol) => {
        if (activeVoiceGain && activeVoiceCtx && activeVoiceCtx.state !== 'closed') {
            activeVoiceGain.gain.setValueAtTime(vol, activeVoiceCtx.currentTime);
        }
    });

    animPayload = session.gachaAnimation;
    itemQueue = animPayload.gachaResultList.slice();
    activeItem = null;
    skipMode = 1;
    currentStateId = 1;

    // Show authentic native Loading screen (running Kyubey + "Loading..." bubbles)
    const loadingShown = showStoryLoading({ fadeBackdrop: true, fadeMs: 250 });

    const nativeBase = await getImageNativeBase();
    if (!running || token !== sessionToken) return;
    vfxDirUrl = `${nativeBase}/scene/gacha_v2`;

    // Mount PIXI root before cameraMask inside cameraContainer
    gachaPixiRoot = new PIXI.Container();
    if (window.cameraContainer) {
        const mask = window.cameraContainer.mask || window.cameraMask;
        const maskIdx = mask ? window.cameraContainer.children.indexOf(mask) : -1;
        if (maskIdx >= 0) window.cameraContainer.addChildAt(gachaPixiRoot, maskIdx);
        else window.cameraContainer.addChild(gachaPixiRoot);
    }

    suspendUnderlyingScene();
    mountOverlay();
    if (skipImgEl) skipImgEl.src = `${vfxDirUrl}/gacha_skip_b01.png`;
    if (dialogEl) dialogEl.style.borderImageSource = `url('${vfxDirUrl}/Txt_Back.png')`;
    syncOverlayBounds();

    resizeHandler = () => syncOverlayBounds();
    window.addEventListener('mrv2:viewportChange', resizeHandler);
    window.addEventListener('resize', resizeHandler);

    // 60fps ticker driving CocosStudioArmatures + SPFX + Mitama Live2D bone visibility
    tickerFn = () => {
        if (!running) return;
        const dt = window.app ? window.app.ticker.deltaMS / 1000 : 1 / 60;
        for (let i = 0; i < activeArmatures.length; i++) {
            activeArmatures[i].update(dt);
        }
        syncMitamaVisibility();
    };
    if (window.app && window.app.ticker) {
        window.app.ticker.add(tickerFn);
    }

    // Preload Gacha.ExportJson, Mitama Live2D (RAM), Scene 1-3 down_png hints, and all needed .vfxj + .vfxb configs
    const { mem20File, mem16File, mem11File } = resolveHintFiles(animPayload);
    const neededVfxFiles = new Set(['Gacha_ef10.vfxj']);
    for (const it of itemQueue) {
        const dirIdx = Math.max(0, Math.min(7, (Number(it.direction) || 1) - 1));
        neededVfxFiles.add(SPFX_VFXJ_BY_DIR[dirIdx] || 'Gacha_ef03.vfxj');
    }
    const neededVfxbUrls = Array.from(neededVfxFiles).map((f) => `${vfxDirUrl}/${f.replace(/\.vfxj$/i, '.vfxb')}`);

    let preloadedMitama = null;
    try {
        const [assets, mitama] = await Promise.all([
            ensureGachaAssets(vfxDirUrl),
            preloadMitamaLive2D(token),
            fetchDownPngTexture(vfxDirUrl, mem20File),
            fetchDownPngTexture(vfxDirUrl, mem16File),
            fetchDownPngTexture(vfxDirUrl, mem11File),
            ...Array.from(neededVfxFiles).map((f) => fetchVfxj(vfxDirUrl, f)),
            ...neededVfxbUrls.map((u) => loadSpfxAsset(u).catch(() => null)),
            loadingShown,
        ]);
        gachaAssets = assets;
        preloadedMitama = mitama;
    } catch (err) {
        console.error('[GachaAnimation] Failed to load Gacha.ExportJson:', err);
        await hideStoryLoading({ instant: true });
        if (running && token === sessionToken) enterFinalize();
        return;
    }
    if (!running || token !== sessionToken) {
        if (preloadedMitama?.controller) try { preloadedMitama.controller.destroy(); } catch {}
        if (preloadedMitama?.model && !preloadedMitama.model.destroyed) {
            preloadedMitama.model.destroy({ children: true });
        }
        return;
    }

    enterWaitingForStart(token, preloadedMitama);
    await hideStoryLoading();
}

export function leaveGachaAnimation() {
    running = false;
    sessionToken += 1;
    stateToken += 1;
    currentStateId = 0;
    if (unsubVoiceVol) {
        unsubVoiceVol();
        unsubVoiceVol = null;
    }
    hideStoryLoading({ instant: true });
    stopGachaVoice();
    stopSfx();
    stopUsmMovie({ fadeMs: 0 }).catch(() => {});

    if (tickerFn && window.app && window.app.ticker) {
        window.app.ticker.remove(tickerFn);
    }
    tickerFn = null;

    if (resizeHandler) {
        window.removeEventListener('mrv2:viewportChange', resizeHandler);
        window.removeEventListener('resize', resizeHandler);
        resizeHandler = null;
    }

    for (const arm of activeArmatures.slice()) {
        removeArmature(arm);
    }
    activeArmatures = [];
    mainArmature = null;
    touchArmature = null;
    cardArmature = null;
    removeMitama();
    clearCardTextures();

    if (gachaPixiRoot) {
        if (gachaPixiRoot.parent) gachaPixiRoot.parent.removeChild(gachaPixiRoot);
        try { gachaPixiRoot.destroy({ children: true }); } catch {}
        gachaPixiRoot = null;
    }

    unmountOverlay();
    restoreUnderlyingScene();
}
