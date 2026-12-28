// magica/js/formation/formation-preview.js — Native web::DisplayFormation (cmd 600/601) PIXI renderer.
// Matches libmadomagi_native.so (JP web::DisplayFormation::play @ 0x00d2ee6c):
//   - Gradient scrim from rgba(0,0,0,0) top to rgba(0,0,0,200/255) bottom
//   - magicsqbase_preview.png (568x234) at convertFullScreenPosition(Vec2(630, 253))
//   - magicsqunit_preview.png (172x56) per occupied tile at exact 9 Vec2 offsets in z-order 0..8
//   - CommonAvatar (MiniCharArmature) at (78, 28) inside tile, scale 0.7, looping "stance"
//   - tag_leader.png / tag_support.png at (70, 190) inside tile (anchor 0.5, 0 Cocos Y-up)
//   - mini_unknown.png at (78, 28) when isUnknown is true

import { magicaUrl } from '../paths.js';
import { MiniCharArmature, getMiniAssets } from '../engine/mini-chara.js';

const ATLAS_URL = magicaUrl('resource/image_web/page/formation/magicsq_preview.png');

// Exact textureRects from package/web/formation/magicsq_preview.plist (866x252)
const ATLAS_RECTS = {
    base:    { x: 1,   y: 1,   w: 568, h: 234 },
    unit:    { x: 649, y: 1,   w: 172, h: 56  },
    unknown: { x: 573, y: 1,   w: 68,  h: 176 },
    leader:  { x: 645, y: 137, w: 72,  h: 29  },
    support: { x: 721, y: 135, w: 78,  h: 16  },
};

// DeckFormation.js pos (1..9) -> native positionId (0..8)
export const DECK_POS_TO_NATIVE = {
    1: 8, 2: 5, 3: 2,
    4: 7, 5: 4, 6: 1,
    7: 6, 8: 3, 9: 0,
};

// Exact 9 Vec2 tile coordinates inside magicsqbase_preview.png (568x234, Cocos bottom-left origin)
// Extracted from _GLOBAL__sub_I_DisplayFormation @ 0x008b8264..0x008b8298
const TILE_POS = [
    { x: 392, y: 172 }, // 0: back-right (pos 9)
    { x: 246, y: 172 }, // 1: back-center (pos 6)
    { x: 100, y: 172 }, // 2: back-left (pos 3)
    { x: 435, y: 118 }, // 3: mid-right (pos 8)
    { x: 289, y: 118 }, // 4: mid-center (pos 5)
    { x: 143, y: 118 }, // 5: mid-left (pos 2)
    { x: 478, y: 64  }, // 6: front-right (pos 7)
    { x: 332, y: 64  }, // 7: front-center (pos 4)
    { x: 186, y: 64  }, // 8: front-left (pos 1)
];

const BASE_X = 630;
const BASE_Y_OFFSET = 288 - 253; // +35px below stage center (Cocos y=253 in 576h)
const MINI_SCALE = 0.7;

let previewLayer = null;
let scrimSprite = null;
let baseSprite = null;
let previewTick = null;
let previewToken = 0;
let activeArmatures = [];
let atlasBaseTexPromise = null;

function getStageBaseY() {
    return (window.VIEWPORT?.viewH || 576) / 2 + BASE_Y_OFFSET;
}

function createGradientScrimTexture(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = Math.max(2, Math.round(height));
    const ctx = canvas.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.784)'); // 200 / 255
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return PIXI.Texture.from(canvas);
}

function loadAtlasBaseTexture() {
    if (!atlasBaseTexPromise) {
        atlasBaseTexPromise = new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                const bt = new PIXI.BaseTexture(img);
                resolve(bt);
            };
            img.onerror = (err) => {
                atlasBaseTexPromise = null;
                reject(err);
            };
            img.src = ATLAS_URL;
        });
    }
    return atlasBaseTexPromise;
}

function sliceTexture(baseTexture, rect) {
    return new PIXI.Texture(baseTexture, new PIXI.Rectangle(rect.x, rect.y, rect.w, rect.h));
}

function syncPreviewViewport() {
    const viewH = window.VIEWPORT?.viewH || 576;
    if (scrimSprite && !scrimSprite.destroyed) {
        scrimSprite.width = 1024;
        scrimSprite.height = viewH;
    }
    if (baseSprite && !baseSprite.destroyed) {
        baseSprite.x = BASE_X;
        baseSprite.y = getStageBaseY();
    }
}

try {
    window.addEventListener('mrv2:viewportChange', syncPreviewViewport);
} catch {}

export async function playFormationPreview(entries) {
    stopFormationPreview();
    if (!window.cameraContainer || !window.app) return;

    const token = ++previewToken;
    const baseTex = await loadAtlasBaseTexture().catch((err) => {
        console.warn('[formation-preview] Atlas load failed:', err);
        return null;
    });
    if (!baseTex || token !== previewToken) return;

    const viewH = window.VIEWPORT?.viewH || 576;
    previewLayer = new PIXI.Container();
    previewLayer.name = 'formationPreviewLayer';

    // 1. Gradient scrim (rgba(0,0,0,0) -> rgba(0,0,0,200))
    const scrimTex = createGradientScrimTexture(1024, viewH);
    scrimSprite = new PIXI.Sprite(scrimTex);
    scrimSprite.width = 1024;
    scrimSprite.height = viewH;
    previewLayer.addChild(scrimSprite);

    // 2. Base formation floor (568x234) centered at (630, viewH/2 + 35)
    baseSprite = new PIXI.Sprite(sliceTexture(baseTex, ATLAS_RECTS.base));
    baseSprite.anchor.set(0.5, 0.5);
    baseSprite.x = BASE_X;
    baseSprite.y = getStageBaseY();
    baseSprite.sortableChildren = true;
    previewLayer.addChild(baseSprite);

    window.cameraContainer.addChild(previewLayer);

    // 3. Populate tiles in z-order = positionId (0..8)
    const unitTex = sliceTexture(baseTex, ATLAS_RECTS.unit);
    const unknownTex = sliceTexture(baseTex, ATLAS_RECTS.unknown);
    const leaderTex = sliceTexture(baseTex, ATLAS_RECTS.leader);
    const supportTex = sliceTexture(baseTex, ATLAS_RECTS.support);

    const sorted = [...(entries || [])]
        .filter((e) => e && e.positionId >= 0 && e.positionId < TILE_POS.length)
        .sort((a, b) => a.positionId - b.positionId);

    for (const item of sorted) {
        const tilePos = TILE_POS[item.positionId];
        const tile = new PIXI.Sprite(unitTex);
        tile.anchor.set(0.5, 0.5);
        // Convert Cocos bottom-left inside 568x234 to PIXI center-origin
        tile.x = tilePos.x - ATLAS_RECTS.base.w / 2;
        tile.y = ATLAS_RECTS.base.h / 2 - tilePos.y;
        tile.zIndex = item.positionId;
        baseSprite.addChild(tile);

        // Inside 172x56 tile, Cocos (78, 28) -> PIXI (-8, 0) from center
        const miniX = 78 - ATLAS_RECTS.unit.w / 2;
        const miniY = ATLAS_RECTS.unit.h / 2 - 28;

        if (item.isUnknown) {
            const unk = new PIXI.Sprite(unknownTex);
            unk.anchor.set(0.5, 1); // Cocos (0.5, 0)
            unk.x = miniX;
            unk.y = miniY;
            tile.addChild(unk);
        } else if (item.miniCharId) {
            // Load mini-chara asynchronously into this tile
            const placeholder = new PIXI.Container();
            placeholder.x = miniX;
            placeholder.y = miniY;
            tile.addChild(placeholder);

            getMiniAssets(item.miniCharId).then((assets) => {
                if (token !== previewToken || placeholder.destroyed || !previewLayer) return;
                const armature = new MiniCharArmature(assets.json, assets.textures, assets.particles);
                armature.scale.set(MINI_SCALE, MINI_SCALE);
                if (assets.vfxj) armature.attachVfxConfig(assets.vfxj, assets.vfxDir);
                const movs = armature.json?.animation_data?.[0]?.mov_data;
                const hasStance = Array.isArray(movs) && movs.some((m) => m?.name === 'stance');
                armature.play(hasStance ? 'stance' : 'wait', true);
                placeholder.addChild(armature);
                activeArmatures.push(armature);
            }).catch((err) => {
                console.warn('[formation-preview] MiniChara load failed:', item.miniCharId, err);
            });
        }

        // Leader / Support tag at Cocos (70, 190) -> PIXI (-16, -162) from tile center, anchor (0.5, 1)
        const tagX = 70 - ATLAS_RECTS.unit.w / 2;
        const tagY = ATLAS_RECTS.unit.h / 2 - 190;
        if (item.isLeader) {
            const tag = new PIXI.Sprite(leaderTex);
            tag.anchor.set(0.5, 1);
            tag.x = tagX;
            tag.y = tagY;
            tile.addChild(tag);
        }
        if (item.isSupport) {
            const tag = new PIXI.Sprite(supportTex);
            tag.anchor.set(0.5, 1);
            tag.x = tagX;
            tag.y = tagY;
            tile.addChild(tag);
        }
    }

    // 4. Ticker to advance all mini-chara armatures
    const tick = (delta) => {
        if (token !== previewToken || !previewLayer || previewLayer.destroyed) {
            if (previewTick) {
                window.app?.ticker?.remove(previewTick);
                previewTick = null;
            }
            return;
        }
        const dt = delta / 60;
        for (const arm of activeArmatures) {
            if (arm && !arm.destroyed && arm.playing) {
                try { arm.update(dt); } catch {}
            }
        }
    };
    previewTick = tick;
    window.app.ticker.add(tick);
}

export function stopFormationPreview() {
    previewToken++;
    if (previewTick) {
        window.app?.ticker?.remove(previewTick);
        previewTick = null;
    }
    for (const arm of activeArmatures) {
        try {
            if (arm && !arm.destroyed) arm.destroy({ children: true });
        } catch {}
    }
    activeArmatures = [];
    if (scrimSprite) {
        try { scrimSprite.texture?.destroy(true); } catch {}
        scrimSprite = null;
    }
    baseSprite = null;
    if (previewLayer) {
        try {
            if (previewLayer.parent) previewLayer.parent.removeChild(previewLayer);
            previewLayer.destroy({ children: true });
        } catch {}
        previewLayer = null;
    }
}
