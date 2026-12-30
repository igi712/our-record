// magica/js/memoria/memoria-compose-animation.js — Native Cocos web_ef_memoria.ExportJson player for Enhance & Ascend.

import { magicaUrl } from '../paths.js';
import { loadCocosStudioAssets, CocosStudioArmature } from '../../../lib/cocos-to-pixi.js';
import { startSe } from '../engine/audio.js';
import { setTapEffectSuppressed } from '../engine/common-events.js';
import { EN_DOWNLOAD_RESOURCE_BASE } from '../story/story-loader.js';
import { getGaugePercent, getNextExp } from './memoria-store.js';

const EFFECT_URL = magicaUrl('resource/image_native/effect/web_ef_memoria/web_ef_memoria.ExportJson');
const CARD_TARGET_W = 652;
const CARD_TARGET_H = 990;
const ITEM_TARGET_W = 132;
const ITEM_TARGET_H = 132;

const SE_BY_EVENT = Object.freeze({
    se_1201: 'se/1201_memoria_compose_hca.hca',
    se_1202: 'se/1202_memoria_compose_hca.hca',
    se_1203: 'se/1203_memoria_compose_hca.hca',
    se_1204: 'se/1204_memoria_compose_hca.hca',
    se_1205: 'se/1205_memoria_compose_hca.hca',
    se_1206: 'se/1206_memoria_compose_hca.hca',
});

let effectAssetsPromise = null;
let activeSession = null;

export function preloadMemoriaComposeAnimation() {
    if (!effectAssetsPromise) {
        effectAssetsPromise = loadCocosStudioAssets(EFFECT_URL).catch((err) => {
            effectAssetsPromise = null;
            throw err;
        });
    }
    return effectAssetsPromise;
}

function loadImageTexture(primaryUrl, fallbackUrl = '') {
    return new Promise((resolve) => {
        const tryUrl = (url, canFallback) => {
            if (!url) {
                resolve(null);
                return;
            }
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
                if (canFallback && fallbackUrl && fallbackUrl !== url) {
                    tryUrl(fallbackUrl, false);
                } else {
                    resolve(null);
                }
            };
            img.src = url;
        };
        tryUrl(primaryUrl, true);
    });
}

function attachStatText(arm, boneName, text, {
    fontSize = 22,
    fill = 0x5b5b5b,
    align = 'left',
    anchorX = 0,
    anchorY = 0.5,
} = {}) {
    const bone = arm.bones[boneName];
    if (!bone) return null;
    // Replace dummy.png at bone.displays[0] (matches native cocostudio::Bone::addDisplay(label, 0))
    // so cocos-to-pixi.js hides the label whenever dI === -1 and reveals it at dI === 0.
    const prevDisp = bone.displays?.[0];
    if (prevDisp) {
        if (prevDisp.parent === bone) bone.removeChild(prevDisp);
        try { prevDisp.destroy(); } catch {}
    }
    const label = new PIXI.Text(String(text ?? ''), {
        fontFamily: "'Open Sans', 'Hiragino Sans', 'Yu Gothic UI', sans-serif",
        fontSize,
        fontWeight: '600',
        fill,
        align,
    });
    label.anchor.set(anchorX, anchorY);
    label.visible = false;
    bone.addChild(label);
    if (!Array.isArray(bone.displays)) bone.displays = [];
    bone.displays[0] = label;
    return label;
}

function triggerSuccessSe(successType) {
    if (successType === 3) startSe('se/1106_chara_lvup_result_hca.hca').catch(() => {});
    else if (successType === 2) startSe('se/1105_chara_lvup_result_hca.hca').catch(() => {});
    else startSe('se/1104_chara_lvup_result_hca.hca').catch(() => {});
}

function resolveAtlasTex(assets, name) {
    return assets?.textures?.[name] || assets?.textures?.[name.replace(/\.png$/i, '')] || null;
}

function createTouchOverlay(onTap) {
    const div = document.createElement('div');
    div.id = 'memoriaComposeAnimOverlay';
    div.style.cssText = 'position:fixed;inset:0;z-index:99999;background:transparent;cursor:pointer;pointer-events:auto;';
    div.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        onTap?.();
    });
    document.body.appendChild(div);
    return div;
}

export function stopMemoriaComposeAnimation() {
    if (!activeSession) return;
    const sess = activeSession;
    activeSession = null;

    if (sess.tick) {
        try { window.app?.ticker?.remove(sess.tick); } catch {}
    }
    if (sess.viewportListener) {
        try { window.removeEventListener('mrv2:viewportChange', sess.viewportListener); } catch {}
    }
    if (sess.overlay) {
        try { sess.overlay.remove(); } catch {}
    }
    if (sess.root) {
        try {
            if (sess.root.parent) sess.root.parent.removeChild(sess.root);
            sess.root.destroy({ children: true });
        } catch {}
    }
    for (const tex of sess.ownedTextures || []) {
        try { tex?.destroy(true); } catch {}
    }

    for (const node of sess.hiddenCameraNodes || []) {
        if (node && !node.destroyed) node.visible = true;
    }

    const uiLayer = document.getElementById('ui-layer');
    if (uiLayer) uiLayer.style.display = sess.prevUiDisplay ?? '';
    setTapEffectSuppressed(false);

    if (typeof sess.resolve === 'function') {
        sess.resolve();
    }
}

/**
 * Plays the native Cocos `web_ef_memoria` Enhance / Ascend animation over PIXI cameraContainer.
 * Resolves when the animation completes and the user taps to dismiss.
 */
export async function playMemoriaComposeAnimation(result, imgBase) {
    stopMemoriaComposeAnimation();
    if (!result || !window.cameraContainer || !window.app) return;

    const assets = await preloadMemoriaComposeAnimation().catch((err) => {
        console.warn('[memoria-compose-anim] Failed to load web_ef_memoria:', err);
        return null;
    });
    if (!assets) return;

    const {
        piece,
        before,
        after,
        materialPieceIds = [],
        materialItemIds = [],
        isItem = false,
        isLimitBreak = false,
        successType = 1,
    } = result;
    const ownedTextures = [];

    // Load base card texture and unique material icon textures in parallel
    const basePrimary = piece?.enCardImg
        ? `${EN_DOWNLOAD_RESOURCE_BASE}/image_native/memoria/memoria_${before.pieceId}_c.png`
        : `${imgBase}/memoria/memoria_${before.pieceId}_c.png`;
    const baseFallback = `${imgBase}/memoria/memoria_${before.pieceId}_c.png`;

    const matEntries = isItem ? materialItemIds.slice(0, 10) : materialPieceIds.slice(0, 10);
    const uniqueMatKeys = Array.from(new Set(matEntries));
    const matTexUrls = uniqueMatKeys.map((key) => (
        isItem
            ? magicaUrl(`resource/image_web/page/memoria/item/${String(key).toLowerCase()}.png`)
            : `${imgBase}/memoria/memoria_${key}_s.png`
    ));

    const [baseTex, ...matTexList] = await Promise.all([
        loadImageTexture(basePrimary, baseFallback),
        ...matTexUrls.map((url) => loadImageTexture(url)),
    ]);

    if (baseTex) ownedTextures.push(baseTex);
    const matTexMap = new Map();
    uniqueMatKeys.forEach((key, idx) => {
        if (matTexList[idx]) {
            matTexMap.set(key, matTexList[idx]);
            ownedTextures.push(matTexList[idx]);
        }
    });

    // Suspend underlying DOM (#ui-layer, including #globalMenuContainer which sets inline
    // visibility: visible) and underlying PIXI layers (matches gacha-animation.js / story-player.js).
    const uiLayer = document.getElementById('ui-layer');
    const prevUiDisplay = uiLayer ? uiLayer.style.display : '';
    if (uiLayer) uiLayer.style.display = 'none';
    setTapEffectSuppressed(true);

    return new Promise((resolve) => {
        const root = new PIXI.Container();
        root.name = 'memoriaComposeAnimRoot';
        const syncPos = () => {
            const viewH = window.VIEWPORT?.viewH || 576;
            root.x = 512;
            root.y = viewH / 2;
        };
        syncPos();
        window.addEventListener('mrv2:viewportChange', syncPos);

        const hiddenCameraNodes = [];
        const mask = window.cameraContainer.mask || window.cameraMask;
        for (const child of window.cameraContainer.children) {
            if (child === mask || child === window.cameraMask) continue;
            if (child.visible) {
                child.visible = false;
                hiddenCameraNodes.push(child);
            }
        }
        const maskIdx = mask ? window.cameraContainer.children.indexOf(mask) : -1;
        if (maskIdx >= 0) {
            window.cameraContainer.addChildAt(root, maskIdx);
        } else {
            window.cameraContainer.addChild(root);
        }

        // Create disjoint layered Cocos armatures (all bones start dI=-1 so no overlap)
        const bgArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const mainArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const titleArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const matArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const lvupArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const resultArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);
        const touchArm = new CocosStudioArmature(assets.json, assets.textures, assets.particles);

        root.addChild(bgArm, mainArm, titleArm, matArm, lvupArm, resultArm, touchArm);
        const allArms = [bgArm, mainArm, titleArm, matArm, lvupArm, resultArm, touchArm];

        // Swap base card texture into mainArm's "card" bone
        if (baseTex) {
            mainArm.setBoneDisplayTexture('card', baseTex, 0);
            const cardSprite = mainArm.bones.card?.displays?.[0];
            if (cardSprite && baseTex.width > 0 && baseTex.height > 0) {
                cardSprite.scale.set(CARD_TARGET_W / baseTex.width, CARD_TARGET_H / baseTex.height);
            }
        }

        // Configure material icons on matArm (use material_type_B for odd counts <= 9, material_type_A for even)
        const matCount = Math.min(10, matEntries.length);
        const useMatTypeB = matCount % 2 === 1 && matCount <= 9;
        const maxSlots = useMatTypeB ? 9 : 10;
        for (let i = 0; i < 10; i++) {
            const pad = String(i).padStart(2, '0');
            const itemBone = matArm.bones[`item_${pad}`];
            const effBone = matArm.bones[`item_effect_${pad}`];
            if (i < matCount && i < maxSlots) {
                const tex = matTexMap.get(matEntries[i]);
                if (tex && itemBone) {
                    matArm.setBoneDisplayTexture(`item_${pad}`, tex, 0);
                    const sp = itemBone.displays?.[0];
                    if (sp && tex.width > 0 && tex.height > 0) {
                        sp.scale.set(ITEM_TARGET_W / tex.width, ITEM_TARGET_H / tex.height);
                    }
                }
            } else {
                // Use bone.visible = false (keyframes overwrite bone.alpha)
                if (itemBone) itemBone.visible = false;
                if (effBone) effBone.visible = false;
            }
        }

        // Configure success / limit-break banners & LB icons
        const bigBannerName = successType === 3
            ? 'memoria_success_super_b.png'
            : successType === 2
                ? 'memoria_success_great_b.png'
                : 'memoria_success_b.png';
        const resBannerName = isLimitBreak
            ? 'memoria_limit_break.png'
            : successType === 3
                ? 'memoria_success_super.png'
                : successType === 2
                    ? 'memoria_success_great.png'
                    : 'memoria_success.png';
        const bigTex = resolveAtlasTex(assets, bigBannerName);
        const resTex = resolveAtlasTex(assets, resBannerName);
        if (bigTex) resultArm.setBoneDisplayTexture('success_type', bigTex, 0);
        if (resTex) mainArm.setBoneDisplayTexture('success_type_result', resTex, 0);

        // Native MemoriaSceneLayer::initAction removes glitter_01/glitter_02 by successType
        if (!isLimitBreak) {
            if (successType <= 1 && resultArm.bones.glitter_01) resultArm.bones.glitter_01.visible = false;
            if (successType <= 2 && resultArm.bones.glitter_02) resultArm.bones.glitter_02.visible = false;
        }

        const bLbTex = resolveAtlasTex(assets, `limit_break_icon_0${Math.min(4, before.lbCount || 0)}.png`);
        const aLbTex = resolveAtlasTex(assets, `limit_break_icon_0${Math.min(4, after.lbCount || 0)}.png`);
        if (bLbTex) mainArm.setBoneDisplayTexture('b_limit_break_icon', bLbTex, 0);
        if (aLbTex) mainArm.setBoneDisplayTexture('a_limit_break_icon', aLbTex, 0);

        const leveledUp = after.level > before.level;
        if (!leveledUp && mainArm.bones.lvup_icon) {
            // Native removes lvup_icon bone when level did not increase (bone.alpha gets overwritten by keyframes)
            mainArm.bones.lvup_icon.visible = false;
        }

        // Before & after EXP percentages & gauges
        const bPct = getGaugePercent(before.experience, before.level, before.maxLevel);
        const aPct = getGaugePercent(after.experience, after.level, after.maxLevel);
        const bNext = before.level >= before.maxLevel ? 0 : getNextExp(before.experience, before.level, before.maxLevel);
        const aNext = after.level >= after.maxLevel ? 0 : getNextExp(after.experience, after.level, after.maxLevel);

        const RED = 0xff403b;
        const PURPLE = 0x5b3072;
        const GRAY = 0x5b5b5b;
        const GOLD = 0xa47122;

        // Exact native MemoriaSceneLayer::initAction label specs (memoria_status.png already bakes "Lvl.", "/", "%", "NEXT", "HP", "ATK", "DEF")
        const bLabels = [
            attachStatText(mainArm, 'b_lv', before.level, { fontSize: 38, fill: PURPLE, anchorX: 1 }),
            attachStatText(mainArm, 'b_max_lv', before.maxLevel, { fontSize: 24, fill: GRAY, anchorX: 1 }),
            attachStatText(mainArm, 'b_exp_percent', Math.floor(bPct), { fontSize: 16, fill: GOLD, anchorX: 1 }),
            attachStatText(mainArm, 'b_exp', bNext, { fontSize: 22, fill: GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'b_hp', before.hp, { fontSize: 22, fill: GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'b_atk', before.attack, { fontSize: 22, fill: GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'b_def', before.defense, { fontSize: 22, fill: GRAY, anchorX: 0 }),
        ].filter(Boolean);

        const aLabels = [
            attachStatText(mainArm, 'a_lv', after.level, { fontSize: 38, fill: leveledUp ? RED : GRAY, anchorX: 1 }),
            attachStatText(mainArm, 'a_max_lv', after.maxLevel, { fontSize: 24, fill: after.maxLevel > before.maxLevel ? RED : GRAY, anchorX: 1 }),
            attachStatText(mainArm, 'a_exp_percent', Math.floor(aPct), { fontSize: 16, fill: GOLD, anchorX: 1 }),
            attachStatText(mainArm, 'a_exp', aNext, { fontSize: 22, fill: GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'a_hp', after.hp, { fontSize: 22, fill: after.hp > before.hp ? RED : GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'a_atk', after.attack, { fontSize: 22, fill: after.attack > before.attack ? RED : GRAY, anchorX: 0 }),
            attachStatText(mainArm, 'a_def', after.defense, { fontSize: 22, fill: after.defense > before.defense ? RED : GRAY, anchorX: 0 }),
        ].filter(Boolean);

        const applyGaugeScale = (bone, pct) => {
            if (!bone) return;
            const ratio = Math.max(0.001, Math.min(1, pct / 100));
            bone.scale.x = ratio;
        };

        let phase = 'main'; // 'main' -> 'stay' -> 'out' -> 'done'
        let stayElapsed = 0;
        let stayLvupPlayed = false;
        let successSePlayed = false;
        const levelDiff = Math.max(0, after.level - before.level);
        const stayDuration = leveledUp ? 0.95 : (isLimitBreak ? 0.35 : 0.6);
        let currentGaugePct = bPct;

        const playSuccessSeOnce = () => {
            if (isLimitBreak || successSePlayed) return;
            successSePlayed = true;
            triggerSuccessSe(successType);
        };

        const bgLoopName = isLimitBreak ? 'bg_blue_loop' : 'bg_orange_loop';

        const enterOutPhase = () => {
            if (phase === 'out' || phase === 'done') return;
            phase = 'out';
            // Clear any mid-sequence overlays
            titleArm.visible = false;
            matArm.visible = false;
            lvupArm.visible = false;
            // Ensure BG is looping cleanly without restarting if already in loop
            if (bgArm.currentMovement?.name !== bgLoopName || !bgArm.loop) {
                bgArm.play(bgLoopName, true);
            }
            mainArm.play('out', false);
            applyGaugeScale(mainArm.bones.gauge_b, aPct);
        };

        // Wire frame events on mainArm, matArm, lvupArm, resultArm
        mainArm.onFrameEvent = (evt) => {
            if (SE_BY_EVENT[evt]) {
                startSe(SE_BY_EVENT[evt]).catch(() => {});
            } else if (evt === 'play_title_orange,play_title_blue') {
                titleArm.play(isLimitBreak ? 'title_blue' : 'title_orange', false);
            } else if (evt === 'play_material_type_A,play_material_type_B') {
                matArm.play(useMatTypeB ? 'material_type_B' : 'material_type_A', false);
            } else if (evt === 'play_result_strengthening,play_result_limit_break') {
                resultArm.play(isLimitBreak ? 'result_limit_break' : 'result_strengthening', false);
            } else if (evt === 'se_success') {
                playSuccessSeOnce();
            } else if (evt === 'play_touch_screen_loop') {
                phase = 'done';
                touchArm.play('touch_screen_loop', true);
            }
        };

        matArm.onFrameEvent = (evt) => {
            if (SE_BY_EVENT[evt]) startSe(SE_BY_EVENT[evt]).catch(() => {});
        };
        lvupArm.onFrameEvent = (evt) => {
            if (SE_BY_EVENT[evt]) startSe(SE_BY_EVENT[evt]).catch(() => {});
        };
        resultArm.onFrameEvent = (evt) => {
            if (SE_BY_EVENT[evt]) startSe(SE_BY_EVENT[evt]).catch(() => {});
            else if (evt === 'se_success') playSuccessSeOnce();
        };

        // CocosStudioArmature reports movement completion via onMovementEvent('complete', name)
        bgArm.onMovementEvent = (type, name) => {
            if (type === 'complete' && (name === 'bg_orange' || name === 'bg_blue')) {
                bgArm.play(bgLoopName, true);
            }
        };

        mainArm.onMovementEvent = (type, name) => {
            if (type !== 'complete') return;
            if (name === 'main' && phase === 'main') {
                phase = 'stay';
                stayElapsed = 0;
                if (bgArm.currentMovement?.name !== bgLoopName || !bgArm.loop) {
                    bgArm.play(bgLoopName, true);
                }
                mainArm.play('stay', false);
                applyGaugeScale(mainArm.bones.gauge_b, bPct);
            } else if (name === 'out' && phase === 'out') {
                phase = 'done';
                touchArm.play('touch_screen_loop', true);
            }
        };

        // Start playback
        bgArm.play(isLimitBreak ? 'bg_blue' : 'bg_orange', false);
        mainArm.play('main', false);

        // Tap-to-skip during intro/stay, tap-to-close once result is revealed
        const overlay = createTouchOverlay(() => {
            if (phase === 'main' || phase === 'stay') {
                enterOutPhase();
            } else if (phase === 'done') {
                stopMemoriaComposeAnimation();
            }
        });

        const tick = (delta) => {
            if (!activeSession || activeSession.root !== root) return;
            const dt = Math.min(0.05, delta / 60);

            for (const arm of allArms) {
                if (arm && !arm.destroyed && arm.playing) {
                    try { arm.update(dt); } catch {}
                }
            }

            // Drive live gauge bar widths after armature update so animation doesn't overwrite them
            if (phase === 'main') {
                applyGaugeScale(mainArm.bones.gauge_b, bPct);
            } else if (phase === 'stay') {
                stayElapsed += dt;
                const t = Math.min(1, stayElapsed / stayDuration);
                if (leveledUp) {
                    // Fill to 100%, flash lvup_effect, then settle at aPct (hold at 100% if a single level-up hit MAX)
                    if (t < 0.5) {
                        currentGaugePct = bPct + (100 - bPct) * (t / 0.5);
                    } else {
                        if (!stayLvupPlayed) {
                            stayLvupPlayed = true;
                            lvupArm.play('lvup_effect', false);
                        }
                        if (levelDiff === 1 && after.level >= after.maxLevel) {
                            currentGaugePct = 100;
                        } else {
                            currentGaugePct = aPct * ((t - 0.5) / 0.5);
                        }
                    }
                } else {
                    currentGaugePct = bPct + (aPct - bPct) * t;
                }
                applyGaugeScale(mainArm.bones.gauge_b, currentGaugePct);
                if (t >= 1) {
                    enterOutPhase();
                }
            } else {
                // Out & Done: keep before/after gauges at exact before/after % and sync label fade-in with status panels
                applyGaugeScale(mainArm.bones.b_exp_gauge, bPct);
                applyGaugeScale(mainArm.bones.a_exp_gauge, aPct);
                applyGaugeScale(mainArm.bones.gauge_b, aPct);
                const bAlpha = mainArm.bones.b_status ? mainArm.bones.b_status.alpha : 1;
                const aAlpha = mainArm.bones.a_status ? mainArm.bones.a_status.alpha : 1;
                for (const lbl of bLabels) lbl.alpha = bAlpha;
                for (const lbl of aLabels) lbl.alpha = aAlpha;
            }
        };

        activeSession = {
            root,
            tick,
            overlay,
            ownedTextures,
            hiddenCameraNodes,
            viewportListener: syncPos,
            prevUiDisplay,
            resolve,
        };
        window.app.ticker.add(tick);
    });
}
