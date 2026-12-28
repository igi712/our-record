// magica/js/engine/mini-chara.js — Cocos2d-x MiniChara armature + unit marker renderer.

import { CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { loadCocosBackgroundAssets } from '../home-bg.js';
import { magicaUrl } from '../paths.js';
import { collectCocosBaseTextures, disposeCocosAssets, getImageNativeBase } from './bg.js';
import { SPFXInstance, loadSpfxAsset } from './spfx-player.js';

const CH_TOP_MARKER_URL = magicaUrl('resource/image_native/effect/web_ef_unit_marker/web_ef_unit_marker.ExportJson');
const MINI_CHARA_X = 400;
const MINI_CHARA_Y_OFFSET = 95; // 288 + 95 = 383 at 576h, 336 + 95 = 431 at 672h, 384 + 95 = 479 at 768h
const MINI_CACHE_LIMIT = 16;

let activeMiniX = MINI_CHARA_X;
let activeMiniYOffset = MINI_CHARA_Y_OFFSET;

function getMiniCharaY(offset = activeMiniYOffset) {
    return (window.VIEWPORT?.viewH || 576) / 2 + offset;
}

try {
    window.addEventListener('mrv2:viewportChange', () => {
        const y = getMiniCharaY();
        if (unitMarkerArmature && !unitMarkerArmature.destroyed) {
            unitMarkerArmature.x = activeMiniX;
            unitMarkerArmature.y = y;
        }
        if (miniCharaArmature && !miniCharaArmature.destroyed) {
            miniCharaArmature.x = activeMiniX;
            miniCharaArmature.y = y;
        }
    });
} catch {}

let miniStageActive = false;
let miniCharaLayer = null;
let unitMarkerArmature = null;
let unitMarkerTick = null;
let unitMarkerAssetsPromise = null;
let miniCharaArmature = null;
let miniCharaTick = null;
let activeMiniCharaNo = null;
let miniLoadToken = 0;
const miniAssetCache = new Map();

export class MiniCharArmature extends CocosStudioArmature {
    constructor(json, textures, particles) {
        super(json, textures, particles, { flatBones: true });
        this.selfTrigger = null;
        this.returnToMov = null;
        this._playingSelfUnique = false;
        this._vfxToken = 0;
        this._vfxDir = null;
        this._vfxDataMap = new Map(); // keyframe -> Array<{ trigger, parentBoneName, vfxbName, instance, loading, wantPlay, pendingTrigger }>
        this._spfxEntries = [];
        this._boneEventMap = new Map();

        // Parse boneEvent@<animeName>@<eventStr> bones (matches CommonAvatar::setup @ 0x008f1bf0)
        const bones = json?.armature_data?.[0]?.bone_data || [];
        for (const b of bones) {
            const name = b?.name;
            if (typeof name === 'string' && name.includes('boneEvent')) {
                const parts = name.split('@');
                if (parts.length >= 3 && parts[1] && parts[2]) {
                    this._boneEventMap.set(parts[1], parts[2]);
                }
            }
        }

        this.onFrameEvent = (evt) => this.handleVfxEvent(evt);
    }

    attachVfxConfig(vfxj, vfxDir) {
        this._vfxDir = vfxDir || null;
        this._vfxDataMap.clear();
        if (!vfxj || !Array.isArray(vfxj.spark_gear_data)) return;

        for (const group of vfxj.spark_gear_data) {
            if (!group || !group.keyframe || group.is_need_sd === false) continue;
            const list = [];
            for (const ef of group.ef_list || []) {
                if (!ef?.name) continue;
                list.push({
                    trigger: Number(ef.trigger) || 0,
                    parentBoneName: ef.parent_bone || '',
                    vfxbName: ef.name,
                    instance: null,
                    loading: false,
                    wantPlay: false,
                    finishing: false,
                    pendingFinishTrigger: 0,
                });
            }
            if (list.length > 0) {
                this._vfxDataMap.set(group.keyframe, list);
            }
        }
    }

    stopEffectExceptLoop() {
        for (const entry of this._spfxEntries) {
            const inst = entry.instance;
            if (!inst || inst.destroyed) continue;
            if (inst.playing && !inst.isLoopTrigger(entry.trigger)) {
                inst.stop();
                entry.wantPlay = false;
                entry.finishing = false;
            }
        }
    }

    handleVfxEvent(evtStr) {
        if (!evtStr || !this._vfxDataMap.size) return;
        const cmds = String(evtStr).split(',');
        for (const rawCmd of cmds) {
            const cmd = rawCmd.trim();
            if (!cmd) continue;
            const tokens = cmd.split('_');
            if (tokens[0] !== 'vfx' || tokens.length < 2) continue;

            // Keyframe name is tokens[1]; subcommand (if any) is tokens[2] ('stop' or 'finish<N>')
            const keyframe = tokens[1];
            const sub = tokens.length >= 3 ? tokens[2] : null;
            const list = this._vfxDataMap.get(keyframe);
            if (!list) continue;

            for (const entry of list) {
                if (!sub) {
                    this._startVfxEntry(entry);
                } else if (sub === 'stop') {
                    entry.wantPlay = false;
                    entry.finishing = false;
                    entry.pendingFinishTrigger = 0;
                    if (entry.instance && !entry.instance.destroyed && entry.instance.playing) {
                        entry.instance.stop();
                    }
                } else if (sub.startsWith('finish')) {
                    const trigId = parseInt(sub.slice(6), 10);
                    if (Number.isInteger(trigId) && trigId >= 1) {
                        if (entry.instance && !entry.instance.destroyed && entry.instance.playing) {
                            entry.finishing = true;
                            entry.instance.kickTrigger(trigId);
                        } else if (entry.loading) {
                            entry.pendingFinishTrigger = trigId;
                        }
                    }
                }
            }
        }
    }

    _startVfxEntry(entry) {
        entry.wantPlay = true;
        const wasFinishing = entry.finishing;
        entry.finishing = false;
        entry.pendingFinishTrigger = 0;
        if (entry.instance && !entry.instance.destroyed) {
            if (!entry.instance.playing || wasFinishing) {
                const parentBone = this.bones?.[entry.parentBoneName] || null;
                entry.instance.setRootFromBone(parentBone);
                entry.instance.zOrder = (parentBone?.zOrder ?? 0) + 0.5;
                entry.instance.play(entry.trigger);
            }
            return;
        }
        if (entry.loading || !this._vfxDir) return;
        entry.loading = true;
        const token = this._vfxToken;
        const url = `${this._vfxDir}/${entry.vfxbName}`;
        loadSpfxAsset(url).then(({ pkg, textures }) => {
            entry.loading = false;
            if (this.destroyed || token !== this._vfxToken) return;
            const inst = new SPFXInstance(pkg, textures);
            const parentBone = this.bones?.[entry.parentBoneName] || null;
            inst.setRootFromBone(parentBone);
            inst.zOrder = (parentBone?.zOrder ?? 0) + 0.5;
            this.addChild(inst);
            this.children.sort((a, b) => (a.zOrder || 0) - (b.zOrder || 0));
            entry.instance = inst;
            this._spfxEntries.push(entry);
            if (entry.wantPlay) {
                inst.play(entry.trigger);
                if (entry.pendingFinishTrigger >= 1) {
                    inst.kickTrigger(entry.pendingFinishTrigger);
                    entry.pendingFinishTrigger = 0;
                }
            }
        }).catch(() => {
            entry.loading = false;
        });
    }

    play(movementNameOrIndex, loop = true) {
        if (!this._playingSelfUnique) {
            this.returnToMov = null;
        }
        this.selfTrigger = null;

        this.stopEffectExceptLoop();
        super.play(movementNameOrIndex, loop);

        if (loop && this.currentMovement) {
            for (const timeline of this.currentMovement.mov_bone_data || []) {
                for (const f of timeline.frame_data || []) {
                    if (!f.evt) continue;
                    const m = String(f.evt).match(/^playSelf_([^_]+)_(\d+)_(\d+)$/i);
                    if (m) {
                        const minLoops = Math.max(1, parseInt(m[2], 10));
                        const maxLoops = Math.max(minLoops, parseInt(m[3], 10));
                        const remainingLoops = minLoops + Math.floor(Math.random() * (maxLoops - minLoops + 1));
                        this.selfTrigger = { targetMov: m[1], minLoops, maxLoops, remainingLoops };
                        break;
                    }
                }
                if (this.selfTrigger) break;
            }
        }

        // play() hides stale displays; apply frame 0 now so movement changes do not render a blank tick.
        if (this.currentMovement) {
            this.update(0);
            const boneEvt = this._boneEventMap.get(this.currentMovement.name);
            if (boneEvt) {
                this.handleVfxEvent(boneEvt);
            }
        }
    }

    update(dt) {
        if (!this.playing || !this.currentMovement) return;

        const duration = this.currentMovement.dr || 1;
        const willLoopComplete = this.loop && dt > 0 && ((this.elapsedTime + dt) * 60 * this.animationScale) >= duration;

        super.update(dt);

        if (this._spfxEntries.length > 0) {
            let needsSort = false;
            for (const entry of this._spfxEntries) {
                const inst = entry.instance;
                if (!inst || inst.destroyed || !inst.playing) continue;
                const parentBone = this.bones?.[entry.parentBoneName] || null;
                inst.setRootFromBone(parentBone);
                const targetZ = (parentBone?.zOrder ?? 0) + 0.5;
                if (inst.zOrder !== targetZ) {
                    inst.zOrder = targetZ;
                    needsSort = true;
                }
                inst.update(dt);
            }
            if (needsSort) {
                this.children.sort((a, b) => (a.zOrder || 0) - (b.zOrder || 0));
            }
        }

        if (this.loop && willLoopComplete && this.selfTrigger) {
            this.selfTrigger.remainingLoops--;
            if (this.selfTrigger.remainingLoops <= 0) {
                const movs = this.json.animation_data?.[0]?.mov_data || [];
                const targetName = this.selfTrigger.targetMov.toLowerCase();
                const matchedMov = movs.find((m) => String(m?.name || '').toLowerCase() === targetName);
                if (matchedMov) {
                    this.returnToMov = this.currentMovement.name;
                    this._playingSelfUnique = true;
                    this.play(matchedMov.name, false);
                    this._playingSelfUnique = false;
                }
            }
        } else if (!this.loop && !this.playing && this.returnToMov) {
            const backMov = this.returnToMov;
            this.returnToMov = null;
            this.play(backMov, true);
        }
    }

    destroy(options) {
        this._vfxToken++;
        for (const entry of this._spfxEntries) {
            if (entry.instance && !entry.instance.destroyed) {
                entry.instance.destroy();
            }
        }
        this._spfxEntries.length = 0;
        this._vfxDataMap.clear();
        super.destroy(options);
    }
}

function ensureMiniCharaLayer() {
    if (!window.cameraContainer) return null;
    if (!miniCharaLayer || miniCharaLayer.destroyed) {
        miniCharaLayer = new PIXI.Container();
        miniCharaLayer.name = 'miniCharaLayer';
        window.cameraContainer.addChild(miniCharaLayer);
    } else if (miniCharaLayer.parent !== window.cameraContainer) {
        window.cameraContainer.addChild(miniCharaLayer);
    }
    return miniCharaLayer;
}

async function ensureUnitMarker(layer, token, fade = true) {
    if (unitMarkerArmature && !unitMarkerArmature.destroyed) {
        unitMarkerArmature.x = activeMiniX;
        unitMarkerArmature.y = getMiniCharaY();
        if (unitMarkerArmature.parent !== layer) layer.addChildAt(unitMarkerArmature, 0);
        return;
    }
    try {
        if (!unitMarkerAssetsPromise) {
            unitMarkerAssetsPromise = loadCocosBackgroundAssets(CH_TOP_MARKER_URL).catch((err) => {
                unitMarkerAssetsPromise = null;
                throw err;
            });
        }
        const assets = await unitMarkerAssetsPromise;
        if (token !== miniLoadToken || !miniStageActive || !layer || layer.destroyed) return;

        const marker = new MiniCharArmature(assets.json, assets.textures, assets.particles);
        marker.x = activeMiniX;
        marker.y = getMiniCharaY();
        // Matches JP web_DisplayMiniChar.asm (0x00d336d0..0x00d336f4): scaleX=viewScale(1.0), scaleY=viewScale*0.25.
        marker.scale.set(1.0, 0.25);
        marker.alpha = fade ? 0 : 1;
        marker.play('player_marker_01', true);
        layer.addChildAt(marker, 0);
        unitMarkerArmature = marker;

        const tick = (delta) => {
            if (!marker || marker.destroyed || !miniStageActive) {
                if (unitMarkerTick) {
                    window.app?.ticker?.remove(unitMarkerTick);
                    unitMarkerTick = null;
                }
                return;
            }
            const dt = delta / 60;
            if (marker.alpha < 1) {
                marker.alpha = Math.min(1, marker.alpha + dt / 0.25);
            }
            if (marker.playing) {
                try { marker.update(dt); } catch {}
            }
        };
        unitMarkerTick = tick;
        window.app.ticker.add(tick);
    } catch (err) {
        console.warn('[mini-chara] Unit marker load failed:', err);
    }
}

function getMovementsSet(armature) {
    const movs = armature?.json?.animation_data?.[0]?.mov_data;
    if (!Array.isArray(movs)) return null;
    return new Set(movs.map((m) => m?.name).filter(Boolean));
}

function playMiniSequence(armature, animations, standPose = 'wait') {
    if (!armature || armature.destroyed) return;
    const available = getMovementsSet(armature);
    const fallbackPose = (available && !available.has(standPose))
        ? (available.has('wait') ? 'wait' : Array.from(available)[0])
        : standPose;

    const rawQueue = Array.isArray(animations) && animations.length > 0 ? animations : [fallbackPose];
    const queue = rawQueue.map((name) => (!available || available.has(name)) ? name : fallbackPose).filter(Boolean);
    if (queue.length === 0) return;

    let idx = 0;
    const playStep = () => {
        if (!armature || armature.destroyed) return;
        const isLast = idx >= queue.length - 1;
        const movName = queue[idx];
        armature.onMovementEvent = isLast
            ? null
            : (evtName) => {
                if (evtName === 'complete') {
                    idx++;
                    playStep();
                }
            };
        try {
            armature.play(movName, isLast);
        } catch (err) {
            console.warn('[mini-chara] animation play failed:', movName, err);
        }
    };
    playStep();
}

function destroyMiniCharacterOnly() {
    if (miniCharaTick) {
        window.app?.ticker?.remove(miniCharaTick);
        miniCharaTick = null;
    }
    if (miniCharaArmature) {
        miniCharaArmature.onMovementEvent = null;
        try {
            if (miniCharaArmature.parent) miniCharaArmature.parent.removeChild(miniCharaArmature);
            miniCharaArmature.destroy({ children: true });
        } catch {}
        miniCharaArmature = null;
    }
    activeMiniCharaNo = null;
}

export async function getMiniAssets(miniCharaNo) {
    const key = String(miniCharaNo);
    if (miniAssetCache.has(key)) {
        const cached = miniAssetCache.get(key);
        miniAssetCache.delete(key);
        miniAssetCache.set(key, cached);
        return cached;
    }
    const base = await getImageNativeBase();
    const v2Dir = `${base}/mini/anime_v2`;
    const v1Dir = `${base}/mini/anime`;
    let assets = null;
    let vfxDir = v2Dir;
    try {
        assets = await loadCocosBackgroundAssets(`${v2Dir}/mini_${key}_r.ExportJson.gz`);
    } catch {
        vfxDir = v1Dir;
        assets = await loadCocosBackgroundAssets(`${v1Dir}/mini_${key}_r.ExportJson`);
    }

    // Fetch optional SparkGear .vfxj manifest (fails softly for characters without VFX)
    let vfxj = null;
    try {
        const vfxResp = await fetch(`${vfxDir}/mini_${key}_r.vfxj`);
        if (vfxResp.ok) vfxj = await vfxResp.json();
    } catch {}
    assets.vfxj = vfxj;
    assets.vfxDir = vfxDir;

    if (miniAssetCache.size >= MINI_CACHE_LIMIT) {
        const oldestKey = miniAssetCache.keys().next().value;
        const oldest = miniAssetCache.get(oldestKey);
        miniAssetCache.delete(oldestKey);
        if (oldest) {
            disposeCocosAssets(oldest.textures, oldest.particles, collectCocosBaseTextures(miniCharaArmature));
        }
    }
    miniAssetCache.set(key, assets);
    return assets;
}

export async function loadMiniCharaAssets(miniCharaNo) {
    return getMiniAssets(miniCharaNo);
}

export async function showMiniChara(miniCharaNo, options = {}) {
    if (!miniCharaNo) return;
    miniStageActive = true;
    const key = String(miniCharaNo);
    const standPose = options.standPose === 'stance' ? 'stance' : 'wait';
    const animations = options.animation || [standPose];
    activeMiniX = typeof options.x === 'number' ? options.x : MINI_CHARA_X;
    activeMiniYOffset = typeof options.yOffset === 'number' ? options.yOffset : MINI_CHARA_Y_OFFSET;
    const showMarker = options.showUnitMarker !== false;

    const layer = ensureMiniCharaLayer();
    if (!layer) return;

    const token = ++miniLoadToken;
    const shouldFade = options.fade !== false;
    if (showMarker) {
        ensureUnitMarker(layer, token, shouldFade);
    } else if (unitMarkerArmature) {
        if (unitMarkerTick) {
            window.app?.ticker?.remove(unitMarkerTick);
            unitMarkerTick = null;
        }
        try {
            if (unitMarkerArmature.parent) unitMarkerArmature.parent.removeChild(unitMarkerArmature);
            unitMarkerArmature.destroy({ children: true });
        } catch {}
        unitMarkerArmature = null;
    }

    if (activeMiniCharaNo === key && miniCharaArmature && !miniCharaArmature.destroyed) {
        miniCharaArmature.x = activeMiniX;
        miniCharaArmature.y = getMiniCharaY();
        miniCharaArmature.alpha = 1;
        playMiniSequence(miniCharaArmature, animations, standPose);
        return;
    }

    destroyMiniCharacterOnly();

    try {
        const assets = await getMiniAssets(key);
        if (token !== miniLoadToken || !miniStageActive || !layer || layer.destroyed) return;

        destroyMiniCharacterOnly();

        const armature = new MiniCharArmature(assets.json, assets.textures, assets.particles);
        if (assets.vfxj) {
            armature.attachVfxConfig(assets.vfxj, assets.vfxDir);
        }
        armature.x = activeMiniX;
        armature.y = getMiniCharaY();
        armature.scale.set(typeof options.scale === 'number' ? options.scale : 1.0);
        armature.alpha = options.fade === false ? 1 : 0;
        layer.addChild(armature);
        miniCharaArmature = armature;
        activeMiniCharaNo = key;

        playMiniSequence(armature, animations, standPose);

        const tick = (delta) => {
            if (!armature || armature.destroyed || !miniStageActive) {
                if (miniCharaTick) {
                    window.app?.ticker?.remove(miniCharaTick);
                    miniCharaTick = null;
                }
                return;
            }
            const dt = delta / 60;
            if (armature.alpha < 1) {
                armature.alpha = Math.min(1, armature.alpha + dt / 0.25);
            }
            if (armature.playing) {
                try { armature.update(dt); } catch {}
            }
        };
        miniCharaTick = tick;
        window.app.ticker.add(tick);
    } catch (err) {
        console.warn(`[mini-chara] Failed to load mini character ${key}:`, err);
    }
}

export function hideMiniChara() {
    miniStageActive = false;
    miniLoadToken++;
    destroyMiniCharacterOnly();
    if (unitMarkerTick) {
        window.app?.ticker?.remove(unitMarkerTick);
        unitMarkerTick = null;
    }
    if (unitMarkerArmature) {
        try {
            if (unitMarkerArmature.parent) unitMarkerArmature.parent.removeChild(unitMarkerArmature);
            unitMarkerArmature.destroy({ children: true });
        } catch {}
        unitMarkerArmature = null;
    }
    if (miniCharaLayer) {
        try {
            if (miniCharaLayer.parent) miniCharaLayer.parent.removeChild(miniCharaLayer);
            miniCharaLayer.destroy({ children: true });
        } catch {}
        miniCharaLayer = null;
    }
}
