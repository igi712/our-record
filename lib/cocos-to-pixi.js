/**
 * cocos-to-pixi.js
 * A lightweight CocosStudio v1.x ExportJson / Plist player in PixiJS.
 */

/**
 * Parses Apple XML Property Lists into a JavaScript object.
 * @param {string} xmlString 
 * @returns {object|null}
 */
export function parsePlist(xmlString) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(xmlString, 'text/xml');
    
    function parseValue(node) {
        if (!node) return null;
        const name = node.nodeName.toLowerCase();
        
        if (name === 'dict') {
            const obj = {};
            let currentKey = null;
            const children = Array.from(node.childNodes).filter(n => n.nodeType === 1);
            for (const child of children) {
                const childName = child.nodeName.toLowerCase();
                if (childName === 'key') {
                    currentKey = child.textContent.trim();
                } else if (currentKey) {
                    obj[currentKey] = parseValue(child);
                    currentKey = null;
                }
            }
            return obj;
        } else if (name === 'array') {
            const arr = [];
            const children = Array.from(node.childNodes).filter(n => n.nodeType === 1);
            for (const child of children) {
                arr.push(parseValue(child));
            }
            return arr;
        } else if (name === 'string') {
            return node.textContent;
        } else if (name === 'integer') {
            return parseInt(node.textContent.trim(), 10);
        } else if (name === 'real') {
            return parseFloat(node.textContent.trim());
        } else if (name === 'true') {
            return true;
        } else if (name === 'false') {
            return false;
        }
        return null;
    }
    
    const plist = xmlDoc.getElementsByTagName('plist')[0];
    if (!plist) return null;
    
    const rootDict = Array.from(plist.childNodes).find(n => n.nodeType === 1);
    return parseValue(rootDict);
}

/**
 * Decompresses base64 encoded gzipped data using the browser's native DecompressionStream.
 * @param {string} base64Str 
 * @returns {Promise<Blob>}
 */
async function decompressGzipBase64(base64Str) {
    const binaryString = atob(base64Str.trim());
    const bytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
    }
    const ds = new DecompressionStream('gzip');
    const decompressedStream = new Response(bytes).body.pipeThrough(ds);
    return await new Response(decompressedStream).blob();
}

/**
 * Decodes a simple uncompressed TIFF image from an ArrayBuffer to an HTML Canvas.
 * @param {ArrayBuffer} arrayBuffer 
 * @returns {HTMLCanvasElement}
 */
function decodeTiffToCanvas(arrayBuffer) {
    const view = new DataView(arrayBuffer);
    const isLittleEndian = view.getUint16(0, true) === 0x4949; // "II"
    const magic = view.getUint16(2, isLittleEndian);
    if (magic !== 42) {
        throw new Error("Invalid TIFF magic number: " + magic);
    }
    
    const firstIfdOffset = view.getUint32(4, isLittleEndian);
    const numEntries = view.getUint16(firstIfdOffset, isLittleEndian);
    
    let width = 0;
    let height = 0;
    let compression = 1;
    let stripOffsets = [];
    let stripByteCounts = [];
    let samplesPerPixel = 1;

    function readTagValues(type, count, valueFieldOffset) {
        if (type === 3) { // SHORT (2 bytes)
            const dataOffset = count <= 2 ? valueFieldOffset : view.getUint32(valueFieldOffset, isLittleEndian);
            const vals = [];
            for (let j = 0; j < count; j++) {
                vals.push(view.getUint16(dataOffset + j * 2, isLittleEndian));
            }
            return vals;
        }
        if (type === 4) { // LONG (4 bytes)
            const dataOffset = count === 1 ? valueFieldOffset : view.getUint32(valueFieldOffset, isLittleEndian);
            const vals = [];
            for (let j = 0; j < count; j++) {
                vals.push(view.getUint32(dataOffset + j * 4, isLittleEndian));
            }
            return vals;
        }
        return [];
    }
    
    let offset = firstIfdOffset + 2;
    for (let i = 0; i < numEntries; i++) {
        const tag = view.getUint16(offset, isLittleEndian);
        const type = view.getUint16(offset + 2, isLittleEndian);
        const count = view.getUint32(offset + 4, isLittleEndian);
        
        let value = 0;
        if (type === 3) { // SHORT
            value = view.getUint16(offset + 8, isLittleEndian);
        } else if (type === 4) { // LONG
            value = view.getUint32(offset + 8, isLittleEndian);
        }
        
        if (tag === 256) width = value;
        else if (tag === 257) height = value;
        else if (tag === 259) compression = value;
        else if (tag === 273) stripOffsets = readTagValues(type, count, offset + 8);
        else if (tag === 279) stripByteCounts = readTagValues(type, count, offset + 8);
        else if (tag === 277) samplesPerPixel = value;
        
        offset += 12;
    }
    
    if (compression !== 1) {
        throw new Error("Unsupported TIFF compression format: " + compression);
    }
    if (stripOffsets.length === 0 || stripOffsets.length !== stripByteCounts.length) {
        throw new Error("Invalid TIFF strip metadata");
    }

    // Extract raw pixels safely (supporting both single-strip and multi-strip TIFFs)
    let rawPixels;
    if (stripOffsets.length === 1) {
        rawPixels = new Uint8Array(arrayBuffer, stripOffsets[0], stripByteCounts[0]);
    } else {
        let totalStripBytes = 0;
        for (let i = 0; i < stripByteCounts.length; i++) {
            totalStripBytes += stripByteCounts[i];
        }
        rawPixels = new Uint8Array(totalStripBytes);
        let writePos = 0;
        for (let i = 0; i < stripOffsets.length; i++) {
            rawPixels.set(new Uint8Array(arrayBuffer, stripOffsets[i], stripByteCounts[i]), writePos);
            writePos += stripByteCounts[i];
        }
    }
    
    // Create canvas
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    const imageData = ctx.createImageData(width, height);
    
    if (samplesPerPixel === 4) {
        // Direct copy of RGBA
        const copyLen = Math.min(rawPixels.length, width * height * 4);
        imageData.data.set(rawPixels.subarray(0, copyLen));
    } else if (samplesPerPixel === 3) {
        // RGB -> RGBA
        const dst = imageData.data;
        let sIdx = 0;
        let dIdx = 0;
        const total = width * height;
        for (let i = 0; i < total; i++) {
            dst[dIdx] = rawPixels[sIdx];
            dst[dIdx + 1] = rawPixels[sIdx + 1];
            dst[dIdx + 2] = rawPixels[sIdx + 2];
            dst[dIdx + 3] = 255;
            sIdx += 3;
            dIdx += 4;
        }
    } else {
        throw new Error("Unsupported SamplesPerPixel count: " + samplesPerPixel);
    }
    
    ctx.putImageData(imageData, 0, 0);
    return canvas;
}

async function loadTextureFromObjectUrl(url) {
    const tex = PIXI.Texture.from(url);
    if (!tex.baseTexture.valid) {
        await new Promise((resolve) => {
            const done = () => {
                tex.baseTexture.off('loaded', done);
                tex.baseTexture.off('error', done);
                resolve();
            };
            tex.baseTexture.on('loaded', done);
            tex.baseTexture.on('error', done);
        });
    }
    return tex;
}

async function populateParticleTexture(plistData, pngFile = null) {
    if (plistData.textureImageData) {
        try {
            const blob = await decompressGzipBase64(plistData.textureImageData);
            const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
            const isTiff = (head[0] === 0x4d && head[1] === 0x4d) || (head[0] === 0x49 && head[1] === 0x49);
            if (isTiff) {
                try {
                    const arrayBuffer = await blob.arrayBuffer();
                    const canvas = decodeTiffToCanvas(arrayBuffer);
                    plistData.particleTexture = PIXI.Texture.from(canvas);
                    plistData.isTiff = false;
                } catch (tiffErr) {
                    console.warn('[CocosStudioPlayer] Failed to decode TIFF natively:', tiffErr);
                    plistData.isTiff = true;
                }
            } else {
                const imgUrl = URL.createObjectURL(blob);
                plistData.particleTexture = await loadTextureFromObjectUrl(imgUrl);
                plistData.isTiff = false;
            }
        } catch (e) {
            console.error('[CocosStudioPlayer] Failed to load particle texture from base64:', e);
        }
    }
    if (pngFile) {
        const imgUrl = URL.createObjectURL(pngFile);
        plistData.particleTexture = await loadTextureFromObjectUrl(imgUrl);
        plistData.isTiff = false;
    }
}

/**
 * Loads a CocosStudio animation from a JSON url, including its plist spritesheets and particles.
 * @param {string} exportJsonUrl 
 * @returns {Promise<{json: object, textures: Object<string, PIXI.Texture>, particles: Object<string, object>}>}
 */
export async function loadCocosStudioAssets(exportJsonUrl) {
    const response = await fetch(exportJsonUrl);
    const json = await response.json();
    
    const textures = {};
    const particles = {};
    const frameMeta = {};
    const baseUrl = exportJsonUrl.substring(0, exportJsonUrl.lastIndexOf('/') + 1);
    
    const plistPaths = json.config_file_path || [];
    
    const loadPromises = plistPaths.map(async (plistPath) => {
        const plistUrl = baseUrl + plistPath;
        const plistResp = await fetch(plistUrl);
        const plistXml = await plistResp.text();
        const plistData = parsePlist(plistXml);
        
        if (!plistData) return;
        
        if (plistData.frames) {
            // Spritesheet plist
            const textureFileName = plistData.metadata?.textureFileName || plistPath.replace(/\.plist$/i, '.png');
            const pngUrl = baseUrl + textureFileName;
            
            await new Promise((resolve, reject) => {
                // Cocos2d-x atlases do not use mipmaps; POW2 mipmapping bleeds transparent
                // neighbor texels into thin stretched sprites (e.g. 500x4 connector lines).
                const baseTexture = PIXI.BaseTexture.from(pngUrl, { mipmap: PIXI.MIPMAP_MODES.OFF });
                const processAndResolve = () => {
                    try {
                        processBaseTexture(baseTexture, plistData.frames);
                        resolve();
                    } catch (err) {
                        reject(err);
                    }
                };

                if (baseTexture.valid) {
                    processAndResolve();
                } else {
                    baseTexture.on('loaded', processAndResolve);
                    baseTexture.on('error', () => reject(new Error(`Failed to load texture ${pngUrl}`)));
                }
            });
        } else if (plistData.maxParticles !== undefined) {
            // Particle plist
            await populateParticleTexture(plistData);
            particles[plistPath] = plistData;
        }
    });
    
    function parsePair(str) {
        if (typeof str !== 'string') return null;
        const m = str.match(/\{\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\}/);
        return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
    }
    function processBaseTexture(baseTexture, frames) {
        for (const frameName in frames) {
            const frame = frames[frameName];
            let x = frame.x;
            let y = frame.y;
            let w = frame.width;
            let h = frame.height;
            const rotated = frame.rotated === true || frame.textureRotated === true;
            const rectStr = frame.frame || frame.textureRect;

            // Fallback for format 2 (`frame`) or format 3 (`textureRect`) e.g. "{{0,0},{1024,400}}"
            if (x === undefined && typeof rectStr === 'string') {
                const matches = rectStr.match(/\{\{(\d+),\s*(\d+)\},\s*\{(\d+),\s*(\d+)\}\}/);
                if (matches) {
                    x = parseInt(matches[1], 10);
                    y = parseInt(matches[2], 10);
                    w = parseInt(matches[3], 10);
                    h = parseInt(matches[4], 10);
                    if (rotated && frame.textureRect) {
                        const tmp = w; w = h; h = tmp;
                    }
                }
            }

            if (x !== undefined && w !== undefined && h !== undefined) {
                const rect = new PIXI.Rectangle(x, y, w, h);
                const origW = rotated ? h : w;
                const origH = rotated ? w : h;
                const orig = new PIXI.Rectangle(0, 0, origW, origH);
                const trim = null;
                const rotate = rotated ? 6 : 0; // rotate 6 represents 90 degrees CCW in PixiJS v5/v6

                const texture = new PIXI.Texture(baseTexture, rect, orig, trim, rotate);
                textures[frameName] = texture;

                const srcPair = parsePair(frame.spriteSourceSize || frame.sourceSize);
                const offPair = parsePair(frame.spriteOffset || frame.offset);
                const meta = {
                    originalWidth: frame.originalWidth ?? (srcPair ? srcPair[0] : origW),
                    originalHeight: frame.originalHeight ?? (srcPair ? srcPair[1] : origH),
                    offsetX: frame.offsetX ?? (offPair ? offPair[0] : 0),
                    offsetY: frame.offsetY ?? (offPair ? offPair[1] : 0),
                };
                frameMeta[frameName] = meta;
                texture._cocosFrameMeta = meta;
            }
        }
    }

    await Promise.all(loadPromises);
    return { json, textures, particles, frameMeta };
}

/**
 * Lightweight additive / gravity particle system emulator for Cocos2d-style particles in PixiJS.
 */
export class CocosStudioParticleEmitter extends PIXI.Container {
    constructor(config) {
        super();
        this.config = {
            ...config,
            sourcePositionx: 0,
            sourcePositiony: 0
        };
        this.particlesList = [];
        this.maxParticles = config.maxParticles ?? 100;
        this.active = true;
        
        const lifespan = config.particleLifespan ?? 1.0;
        const explicitRate = Number(config.emissionRate);
        this.emissionRate = (Number.isFinite(explicitRate) && explicitRate > 0)
            ? explicitRate
            : (this.maxParticles / (lifespan <= 0 ? 1.0 : lifespan));
        this.emitCounter = 0;
        this.texture = config.particleTexture;
        
        // Additive blending setup: SRC_ALPHA (770) + ONE (1) or ONE (1) + ONE (1)
        if ((config.blendFuncSource === 770 || config.blendFuncSource === 1) && config.blendFuncDestination === 1) {
            this.blendMode = PIXI.BLEND_MODES.ADD;
        } else {
            this.blendMode = PIXI.BLEND_MODES.NORMAL;
        }
        
        this.loopDuration = false;
        this.elapsedDuration = 0;
        this._wasShown = false;
    }
    
    randomMinus1To1() {
        return Math.random() * 2 - 1;
    }

    clearParticles() {
        for (const p of this.particlesList) {
            if (p.sprite) {
                if (p.sprite.parent) p.sprite.parent.removeChild(p.sprite);
                p.sprite.destroy();
            }
        }
        this.particlesList = [];
    }

    resetSystem() {
        this.active = true;
        this.elapsedDuration = 0;
        this.emitCounter = 0;
        this.clearParticles();
    }

    stopSystem() {
        this.active = false;
        this.emitCounter = 0;
        const duration = this.config.duration ?? -1;
        if (duration > 0) {
            this.elapsedDuration = duration;
        }
    }
    
    emitParticle() {
        if (!this.texture) return;
        const c = this.config;
        
        const lifespan = Math.max(0.01, (c.particleLifespan ?? 1.0) + (c.particleLifespanVariance ?? 0) * this.randomMinus1To1());
        const startX = (c.sourcePositionx ?? 0) + (c.sourcePositionVariancex ?? 0) * this.randomMinus1To1();
        const startY = (c.sourcePositiony ?? 0) + (c.sourcePositionVariancey ?? 0) * this.randomMinus1To1();
        
        const angleDeg = (c.angle ?? 0) + (c.angleVariance ?? 0) * this.randomMinus1To1();
        const angleRad = angleDeg * Math.PI / 180;
        const speed = (c.speed ?? 0) + (c.speedVariance ?? 0) * this.randomMinus1To1();
        
        const vx = speed * Math.cos(angleRad);
        const vy = speed * Math.sin(angleRad);
        const radialAccel = (c.radialAcceleration ?? 0) + (c.radialAccelVariance ?? 0) * this.randomMinus1To1();
        const tangentialAccel = (c.tangentialAcceleration ?? 0) + (c.tangentialAccelVariance ?? 0) * this.randomMinus1To1();
        
        const startSize = Math.max(0, (c.startParticleSize ?? 10) + (c.startParticleSizeVariance ?? 0) * this.randomMinus1To1());
        const rawFinishSize = c.finishParticleSize ?? 0;
        const finishSize = rawFinishSize === -1
            ? startSize
            : Math.max(0, rawFinishSize + (c.finishParticleSizeVariance ?? 0) * this.randomMinus1To1());
        
        const startColor = {
            r: Math.max(0, Math.min(1, (c.startColorRed ?? 1) + (c.startColorVarianceRed ?? 0) * this.randomMinus1To1())),
            g: Math.max(0, Math.min(1, (c.startColorGreen ?? 1) + (c.startColorVarianceGreen ?? 0) * this.randomMinus1To1())),
            b: Math.max(0, Math.min(1, (c.startColorBlue ?? 1) + (c.startColorVarianceBlue ?? 0) * this.randomMinus1To1())),
            a: Math.max(0, Math.min(1, (c.startColorAlpha ?? 1) + (c.startColorVarianceAlpha ?? 0) * this.randomMinus1To1()))
        };
        
        const finishColor = {
            r: Math.max(0, Math.min(1, (c.finishColorRed ?? 1) + (c.finishColorVarianceRed ?? 0) * this.randomMinus1To1())),
            g: Math.max(0, Math.min(1, (c.finishColorGreen ?? 1) + (c.finishColorVarianceGreen ?? 0) * this.randomMinus1To1())),
            b: Math.max(0, Math.min(1, (c.finishColorBlue ?? 1) + (c.finishColorVarianceBlue ?? 0) * this.randomMinus1To1())),
            a: Math.max(0, Math.min(1, (c.finishColorAlpha ?? 1) + (c.finishColorVarianceAlpha ?? 0) * this.randomMinus1To1()))
        };
        
        const startRot = ((c.rotationStart ?? 0) + (c.rotationStartVariance ?? 0) * this.randomMinus1To1()) * Math.PI / 180;
        const finishRot = ((c.rotationEnd ?? 0) + (c.rotationEndVariance ?? 0) * this.randomMinus1To1()) * Math.PI / 180;
        
        const sprite = new PIXI.Sprite(this.texture);
        sprite.anchor.set(0.5, 0.5);
        sprite.blendMode = this.blendMode;
        
        sprite.x = startX;
        sprite.y = -startY;
        
        const texWidth = this.texture.width || 10;
        const texHeight = this.texture.height || texWidth;
        sprite.scale.set(startSize / texWidth, startSize / texHeight);
        
        sprite.alpha = startColor.a;
        // Cocos2d-x ParticleSystemQuad applies -degToRad(rotation) in Y-up, which is +rad CW in PIXI Y-down.
        // rotationIsDir stays negated because (vx, vy) is still in Y-up space.
        sprite.rotation = c.rotationIsDir ? -Math.atan2(vy, vx) : startRot;
        
        const r = Math.round(startColor.r * 255);
        const g = Math.round(startColor.g * 255);
        const b = Math.round(startColor.b * 255);
        sprite.tint = (r << 16) | (g << 8) | b;
        
        this.addChild(sprite);
        
        this.particlesList.push({
            sprite,
            time: 0,
            lifespan,
            x: startX,
            y: startY,
            vx,
            vy,
            radialAccel,
            tangentialAccel,
            startSize,
            finishSize,
            startColor,
            finishColor,
            startRot,
            finishRot
        });
    }
    
    update(dt) {
        const c = this.config;
        
        if (this.active && this.emissionRate > 0) {
            const rate = 1.0 / this.emissionRate;
            if (this.particlesList.length < this.maxParticles) {
                this.emitCounter = Math.max(0, this.emitCounter + dt);
                const avail = this.maxParticles - this.particlesList.length;
                const emitCount = Math.min(avail, Math.floor(this.emitCounter / rate));
                for (let k = 0; k < emitCount; k++) {
                    this.emitParticle();
                }
                this.emitCounter -= rate * emitCount;
            }

            const duration = c.duration ?? -1;
            if (duration !== -1) {
                this.elapsedDuration = Math.max(0, this.elapsedDuration + dt);
                if (duration < this.elapsedDuration) {
                    if (this.loopDuration) {
                        this.elapsedDuration = 0;
                    } else {
                        this.stopSystem();
                    }
                }
            }
        }
        
        const gravityX = c.gravityx ?? 0;
        const gravityY = c.gravityy ?? 0;
        const texWidth = this.texture?.width || 10;
        const texHeight = this.texture?.height || texWidth;
        const rotationIsDir = Boolean(c.rotationIsDir);
        
        for (let i = this.particlesList.length - 1; i >= 0; i--) {
            const p = this.particlesList[i];
            p.time += dt;
            
            if (p.time >= p.lifespan) {
                this.removeChild(p.sprite);
                p.sprite.destroy();
                this.particlesList.splice(i, 1);
                continue;
            }
            
            const ratio = p.time / p.lifespan;
            
            let radialX = 0;
            let radialY = 0;
            if (p.x !== 0 || p.y !== 0) {
                const len = Math.hypot(p.x, p.y);
                radialX = p.x / len;
                radialY = p.y / len;
            }
            const tangX = -radialY * p.tangentialAccel;
            const tangY = radialX * p.tangentialAccel;
            radialX *= p.radialAccel;
            radialY *= p.radialAccel;
            
            p.vx += (radialX + tangX + gravityX) * dt;
            p.vy += (radialY + tangY + gravityY) * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            
            p.sprite.x = p.x;
            p.sprite.y = -p.y;
            p.sprite.blendMode = this.blendMode;
            
            const sizeMultiplier = window.highVisibilityParticles ? 5.0 : 1.0;
            const currentSize = (p.startSize + ratio * (p.finishSize - p.startSize)) * sizeMultiplier;
            p.sprite.scale.set(currentSize / texWidth, currentSize / texHeight);
            
            const currR = p.startColor.r + ratio * (p.finishColor.r - p.startColor.r);
            const currG = p.startColor.g + ratio * (p.finishColor.g - p.startColor.g);
            const currB = p.startColor.b + ratio * (p.finishColor.b - p.startColor.b);
            const currA = window.highVisibilityParticles ? 1.0 : (p.startColor.a + ratio * (p.finishColor.a - p.startColor.a));
            
            p.sprite.alpha = currA;
            const r = Math.round(currR * 255);
            const g = Math.round(currG * 255);
            const b = Math.round(currB * 255);
            p.sprite.tint = (r << 16) | (g << 8) | b;
            
            if (rotationIsDir) {
                p.sprite.rotation = -Math.atan2(p.vy, p.vx);
            } else {
                const currRot = p.startRot + ratio * (p.finishRot - p.startRot);
                p.sprite.rotation = currRot;
            }
        }
    }
    
    destroy(options) {
        this.active = false;
        this.clearParticles();
        super.destroy(options);
    }
}

/**
 * CocosStudioArmature renders and plays the skeletal animation in PixiJS.
 */
export class CocosStudioArmature extends PIXI.Container {
    constructor(json, textures, particles = {}, options = {}) {
        super();
        this.json = json;
        this.textures = textures;
        this.particles = particles;
        this.flatBones = Boolean(options.flatBones);
        this.bones = {};
        this.boneOrder = [];
        this.currentMovement = null;
        this.currentFrame = 0;
        this.playing = false;
        this.loop = true;
        this.animationScale = 1;
        this.elapsedTime = 0;
        this.particleEmitters = [];
        this.nestedArmatures = [];
        
        this.buildHierarchy();
    }
    
    buildHierarchy() {
        const armatureData = this.json.armature_data?.[0];
        if (!armatureData) return;
        
        const textureData = this.json.texture_data || [];
        this.boneOrder = [];
        
        // 1. Create a PIXI.Container for each bone
        for (const bone of armatureData.bone_data) {
            const container = new PIXI.Container();
            container.name = bone.name;
            container.parentBoneName = bone.parent || '';
            
            // Keep original setup transforms
            container.setupX = bone.x ?? 0;
            container.setupY = bone.y ?? 0;
            container.setupScaleX = bone.cX ?? 1;
            container.setupScaleY = bone.cY ?? 1;
            container.setupSkewX = bone.kX ?? 0;
            container.setupSkewY = bone.kY ?? 0;
            container.setupZ = bone.z ?? 0;

            container.localX = container.setupX;
            container.localY = container.setupY;
            container.localScaleX = container.setupScaleX;
            container.localScaleY = container.setupScaleY;
            container.localSkewX = container.setupSkewX;
            container.localSkewY = container.setupSkewY;
            container.localAlpha = 1;
            container.localR = 255;
            container.localG = 255;
            container.localB = 255;
            
            // Apply setup transform with Y-flip. Native TransformHelp::nodeToMatrix uses c = +sin(kX),
            // so the flip must negate BOTH kX and kY; negating only kY turns rotations into shears.
            container.x = container.setupX;
            container.y = -container.setupY; // Y-flip translation
            container.scale.set(container.setupScaleX, container.setupScaleY);
            container.skew.set(-container.setupSkewX, -container.setupSkewY); // Y-flip skew (both kX & kY negate)
            container.zOrder = container.setupZ;
            
            this.bones[bone.name] = container;
            this.boneOrder.push(bone.name);
            
            // 2. Initialize Displays (Sprites, Armatures, Particles)
            if (bone.display_data) {
                container.displays = [];
                for (const disp of bone.display_data) {
                    if (disp.displayType === 0) { // Sprite
                        let tex = this.textures[disp.name];
                        if (!tex) {
                            const cleanName = disp.name.replace(/\.png$/i, '');
                            tex = this.textures[cleanName] || this.textures[cleanName + '.png'];
                        }
                        
                        if (tex) {
                            const sprite = new PIXI.Sprite(tex);
                            
                            // Lookup anchor / pivot
                            const baseName = disp.name.replace(/\.png$/i, '');
                            const texInfo = textureData.find(t => t.name === baseName);
                            const pX = texInfo ? (texInfo.pX ?? 0.5) : 0.5;
                            const pY = texInfo ? (texInfo.pY ?? 0.5) : 0.5;
                            const meta = tex._cocosFrameMeta;
                            if (meta && (meta.offsetX || meta.offsetY)) {
                                // Compensate for Cocos plist trimming (offsetX/Y are Y-up from original center).
                                const w = tex.orig?.width || tex.width || 1;
                                const h = tex.orig?.height || tex.height || 1;
                                const origW = meta.originalWidth ?? w;
                                const origH = meta.originalHeight ?? h;
                                const anchorX = 0.5 + (((pX - 0.5) * origW) - meta.offsetX) / w;
                                const anchorY = 0.5 + (((0.5 - pY) * origH) + meta.offsetY) / h;
                                sprite.anchor.set(anchorX, anchorY);
                            } else {
                                sprite.anchor.set(pX, 1 - pY);
                            }
                            
                            // Offset skin_data relative to parent bone
                            const skin = disp.skin_data?.[0] || { x: 0, y: 0, cX: 1, cY: 1, kX: 0, kY: 0 };
                            sprite.x = skin.x ?? 0;
                            sprite.y = -(skin.y ?? 0); // Y-flip offset
                            sprite.scale.set(skin.cX ?? 1, skin.cY ?? 1);
                            sprite.skew.set(-(skin.kX ?? 0), -(skin.kY ?? 0)); // Y-flip skew (both kX & kY negate)
                            
                            sprite.visible = false;
                            container.addChild(sprite);
                            container.displays.push(sprite);
                        } else {
                            container.displays.push(null);
                        }
                    } else if (disp.displayType === 1) { // Nested Armature
                        const childArmData = this.json.armature_data.find(a => a.name === disp.name);
                        if (childArmData) {
                            const childJson = {
                                ...this.json,
                                armature_data: [childArmData]
                            };
                            const subArm = new CocosStudioArmature(childJson, this.textures, this.particles, { flatBones: this.flatBones });
                            subArm.visible = false;
                            container.addChild(subArm);
                            container.displays.push(subArm);
                            this.nestedArmatures.push(subArm);
                        } else {
                            container.displays.push(null);
                        }
                    } else if (disp.displayType === 2) { // Particle System
                        const config = this.particles[disp.plist];
                        if (config) {
                            const emitter = new CocosStudioParticleEmitter(config);
                            emitter.visible = false;
                            emitter._ownerBone = container;
                            emitter._displayVisible = false;
                            emitter.zOrder = container.zOrder;
                            // Match cocostudio::DisplayFactory::createParticleDisplay: attach particle
                            // systems to the armature rather than the bone so bone rotation/skew do not
                            // rotate gravity or emission direction (only position and scale transfer).
                            this.addChild(emitter);
                            container.displays.push(emitter);
                            this.particleEmitters.push(emitter);
                        } else {
                            container.displays.push(null);
                        }
                    } else {
                        container.displays.push(null);
                    }
                }
            }
        }
        
        // 3. Chain parent and child bones (or mount flat for global Z-order interleaving)
        if (this.flatBones) {
            // Topologically order bones (parents before children) so applyWorldTransforms
            // always sees up-to-date parent matrices/alpha/color even if bone_data is unordered.
            const ordered = [];
            const visited = new Set();
            const visiting = new Set();
            const visit = (name) => {
                if (visited.has(name) || visiting.has(name)) return;
                const b = this.bones[name];
                if (!b) return;
                visiting.add(name);
                if (b.parentBoneName && this.bones[b.parentBoneName]) {
                    visit(b.parentBoneName);
                }
                visiting.delete(name);
                visited.add(name);
                ordered.push(name);
            };
            for (const name of this.boneOrder) visit(name);
            this.boneOrder = ordered;

            for (const bone of armatureData.bone_data) {
                this.addChild(this.bones[bone.name]);
            }
            this.applyWorldTransforms();
            this.sortAllChildren();
        } else {
            for (const bone of armatureData.bone_data) {
                const container = this.bones[bone.name];
                if (bone.parent && this.bones[bone.parent]) {
                    this.bones[bone.parent].addChild(container);
                } else {
                    this.addChild(container);
                }
            }
        }
    }

    /**
     * Evaluates parent-to-child world transforms, opacity, and color for flatBones mode,
     * matching cocostudio::Bone::applyParentTransform, updateDisplayedOpacity, and
     * updateDisplayedColor.
     */
    applyWorldTransforms() {
        const order = this.boneOrder || Object.keys(this.bones);
        for (const name of order) {
            const bone = this.bones[name];
            if (!bone) continue;
            const parent = bone.parentBoneName ? this.bones[bone.parentBoneName] : null;
            if (parent) {
                const x = bone.localX;
                const y = bone.localY;
                bone.worldX = x * parent.matA + y * parent.matC + parent.worldX;
                bone.worldY = x * parent.matB + y * parent.matD + parent.worldY;
                bone.worldScaleX = bone.localScaleX * parent.worldScaleX;
                bone.worldScaleY = bone.localScaleY * parent.worldScaleY;
                bone.worldSkewX = bone.localSkewX + parent.worldSkewX;
                bone.worldSkewY = bone.localSkewY + parent.worldSkewY;
                bone.worldAlpha = bone.localAlpha * parent.worldAlpha;
                bone.worldR = (bone.localR * parent.worldR) / 255;
                bone.worldG = (bone.localG * parent.worldG) / 255;
                bone.worldB = (bone.localB * parent.worldB) / 255;
            } else {
                bone.worldX = bone.localX;
                bone.worldY = bone.localY;
                bone.worldScaleX = bone.localScaleX;
                bone.worldScaleY = bone.localScaleY;
                bone.worldSkewX = bone.localSkewX;
                bone.worldSkewY = bone.localSkewY;
                bone.worldAlpha = bone.localAlpha;
                bone.worldR = bone.localR;
                bone.worldG = bone.localG;
                bone.worldB = bone.localB;
            }

            bone.matA = bone.worldScaleX * Math.cos(bone.worldSkewY);
            bone.matB = bone.worldScaleX * Math.sin(bone.worldSkewY);
            bone.matC = bone.worldScaleY * Math.sin(bone.worldSkewX);
            bone.matD = bone.worldScaleY * Math.cos(bone.worldSkewX);

            bone.x = bone.worldX;
            bone.y = -bone.worldY;
            bone.scale.set(bone.worldScaleX, bone.worldScaleY);
            bone.skew.set(-bone.worldSkewX, -bone.worldSkewY);
            bone.alpha = bone.worldAlpha;

            const tintHex = (Math.round(bone.worldR) << 16) | (Math.round(bone.worldG) << 8) | Math.round(bone.worldB);
            if (bone.displays) {
                for (const dispNode of bone.displays) {
                    if (dispNode instanceof PIXI.Sprite) {
                        dispNode.tint = tintHex;
                    }
                }
            }
        }
    }
    
    play(movementNameOrIndex, loop = true) {
        const animationData = this.json.animation_data?.[0];
        if (!animationData) return;
        
        let movement = null;
        if (typeof movementNameOrIndex === 'number') {
            movement = animationData.mov_data[movementNameOrIndex];
        } else {
            movement = animationData.mov_data.find(m => m.name === movementNameOrIndex);
        }
        
        if (!movement) {
            console.warn('[CocosStudioPlayer] Movement not found:', movementNameOrIndex);
            return;
        }
        
        const sc = Number(movement.sc);
        this.animationScale = (Number.isFinite(sc) && sc > 0) ? sc : 1;

        this.currentMovement = movement;
        this.currentFrame = 0;
        this.elapsedTime = 0;
        this.playing = true;
        this.loop = loop;
        
        // Reset transforms to base pose
        for (const name in this.bones) {
            const bone = this.bones[name];
            bone.localX = bone.setupX;
            bone.localY = bone.setupY;
            bone.localScaleX = bone.setupScaleX;
            bone.localScaleY = bone.setupScaleY;
            bone.localSkewX = bone.setupSkewX;
            bone.localSkewY = bone.setupSkewY;
            bone.localAlpha = 1;
            bone.localR = 255;
            bone.localG = 255;
            bone.localB = 255;
            if (!this.flatBones) {
                bone.x = bone.setupX;
                bone.y = -bone.setupY;
                bone.scale.set(bone.setupScaleX, bone.setupScaleY);
                bone.skew.set(-bone.setupSkewX, -bone.setupSkewY);
            }
            bone.zOrder = bone.setupZ;
            bone.alpha = 1;
            if (bone.displays) {
                for (const disp of bone.displays) {
                    if (!disp) continue;
                    if (disp instanceof CocosStudioParticleEmitter) {
                        disp.stopSystem();
                        disp.clearParticles();
                        disp._wasShown = false;
                        disp._displayVisible = false;
                    }
                    disp.visible = false;
                }
            }
        }
        
        for (const subArm of this.nestedArmatures) {
            subArm.play(movementNameOrIndex, loop);
        }
        
        // Immediately apply frame 0 pose (matches native ArmatureAnimation::play -> gotoAndPlay(0))
        // so movement transitions never render a blank/black 1-frame flash before the next update(dt).
        this.update(0);
        
        if (this.onMovementEvent) {
            try {
                this.onMovementEvent('start', this.currentMovement.name);
            } catch (e) {
                console.error('[CocosStudioPlayer] Error in onMovementEvent:', e);
            }
        }
    }
    
    stop() {
        this.playing = false;
        for (const subArm of this.nestedArmatures) {
            subArm.stop();
        }
    }

    /**
     * Swap or populate a bone's display texture at runtime (e.g. Soul Gem skins,
     * Another Story Part 2 notebook pages, Puella Historia mirror logos/stills).
     */
    setBoneDisplayTexture(boneName, texture, displayIndex = 0) {
        const bone = this.bones[boneName];
        if (!bone || !texture) return false;
        if (!bone.displays) bone.displays = [];
        const existing = bone.displays[displayIndex];
        if (existing && existing instanceof PIXI.Sprite) {
            existing.texture = texture;
            return true;
        }
        const sprite = new PIXI.Sprite(texture);
        const boneData = this.json.armature_data?.[0]?.bone_data?.find((b) => b.name === boneName);
        const dispData = boneData?.display_data?.[displayIndex];
        const baseName = dispData?.name ? dispData.name.replace(/\.png$/i, '') : '';
        const texInfo = baseName ? (this.json.texture_data || []).find((t) => t.name === baseName) : null;
        sprite.anchor.set(texInfo ? (texInfo.pX ?? 0.5) : 0.5, texInfo ? (texInfo.pY ?? 0.5) : 0.5);
        const skin = dispData?.skin_data?.[0] || { x: 0, y: 0, cX: 1, cY: 1, kX: 0, kY: 0 };
        sprite.x = skin.x ?? 0;
        sprite.y = -(skin.y ?? 0);
        sprite.scale.set(skin.cX ?? 1, skin.cY ?? 1);
        sprite.skew.set(-(skin.kX ?? 0), -(skin.kY ?? 0));
        sprite.visible = Boolean(existing?.visible);
        bone.addChild(sprite);
        bone.displays[displayIndex] = sprite;
        return true;
    }
    
    update(dt) {
        if (!this.playing || !this.currentMovement) return;
        
        const prevFrame = this.currentFrame;
        
        this.elapsedTime += dt;
        const fps = 60;
        let frame = this.elapsedTime * fps * this.animationScale;
        const duration = this.currentMovement.dr || 1;
        
        let loopCompleted = false;
        let completed = false;
        
        if (this.loop) {
            if (dt > 0 && frame >= duration) {
                loopCompleted = true;
                frame = frame % duration;
                this.elapsedTime = frame / (fps * this.animationScale);
            }
        } else {
            if (frame >= duration - 1) {
                frame = duration - 1;

                if (dt > 0) {
                    // Only wait for finite-duration particle emitters to finish fading out;
                    // continuous emitters (duration === -1) never drain and must not block completion.
                    let hasLiveParticles = false;
                    for (const emitter of this.particleEmitters) {
                        const emitterDur = emitter.config?.duration ?? -1;
                        if (emitter.visible && emitterDur !== -1 && emitter.particlesList && emitter.particlesList.length > 0) {
                            hasLiveParticles = true;
                            break;
                        }
                    }

                    if (!hasLiveParticles) {
                        completed = true;
                        this.playing = false;
                    }
                }
            }
        }
        
        this.currentFrame = frame;
        const activeMovement = this.currentMovement;
        const movBoneDataList = activeMovement.mov_bone_data || [];
        for (const timeline of movBoneDataList) {
            const bone = this.bones[timeline.name];
            if (!bone) continue;
            
            const frames = timeline.frame_data || [];
            if (frames.length === 0) continue;
            
            let prevKey = frames[0];
            let nextKey = frames[0];
            
            if (frame < frames[0].fi) {
                prevKey = frames[0];
                nextKey = frames[0];
            } else if (frame >= frames[frames.length - 1].fi) {
                prevKey = frames[frames.length - 1];
                nextKey = frames[frames.length - 1];
            } else {
                for (let i = 0; i < frames.length - 1; i++) {
                    if (frame >= frames[i].fi && frame < frames[i + 1].fi) {
                        prevKey = frames[i];
                        nextKey = frames[i + 1];
                        break;
                    }
                }
            }
            
            let ratio = 0;
            if (nextKey.fi !== prevKey.fi) {
                ratio = (frame - prevKey.fi) / (nextKey.fi - prevKey.fi);
            }
            
            const twE = prevKey.twE ?? 0;
            // Match cocostudio::Tween::setBetween: only disable tweening across a visible/hidden
            // displayIndex transition (one < 0, one >= 0), NOT when both are < 0 (empty parent bones).
            const prevDI = prevKey.dI ?? 0;
            const nextDI = nextKey.dI ?? 0;
            const displayMismatch = (prevDI < 0) !== (nextDI < 0);
            const tween = prevKey.tweenFrame !== false && twE !== -2 && !displayMismatch;
            const t = tween ? this.getTweenPercent(ratio, twE) : 0;
            
            // Interpolate values
            const dx = prevKey.x + t * (nextKey.x - prevKey.x);
            const dy = prevKey.y + t * (nextKey.y - prevKey.y);
            const dScaleX = prevKey.cX + t * (nextKey.cX - prevKey.cX);
            const dScaleY = prevKey.cY + t * (nextKey.cY - prevKey.cY);
            const dSkewX = prevKey.kX + t * (nextKey.kX - prevKey.kX);
            const dSkewY = prevKey.kY + t * (nextKey.kY - prevKey.kY);
            
            const prevColor = prevKey.color || { r: 255, g: 255, b: 255, a: 255 };
            const nextColor = nextKey.color || { r: 255, g: 255, b: 255, a: 255 };
            const currR = prevColor.r + t * (nextColor.r - prevColor.r);
            const currG = prevColor.g + t * (nextColor.g - prevColor.g);
            const currB = prevColor.b + t * (nextColor.b - prevColor.b);
            const currA = prevColor.a + t * (nextColor.a - prevColor.a);
            
            // Apply transformations with Y-flip logic.
            // CocosStudio (dataVersion >= 0.30, CCBone::update / TransformHelp::nodeConcat) combines
            // setup and keyframe scale additively around 1: scale = setupScale + dScale - 1
            // (e.g. setupScale = -1, keyframe cX = 3 -> +1, NOT -3).
            if (this.flatBones) {
                bone.localX = bone.setupX + dx;
                bone.localY = bone.setupY + dy;
                bone.localScaleX = bone.setupScaleX + dScaleX - 1;
                bone.localScaleY = bone.setupScaleY + dScaleY - 1;
                bone.localSkewX = bone.setupSkewX + dSkewX;
                bone.localSkewY = bone.setupSkewY + dSkewY;
                bone.localAlpha = currA / 255;
                bone.localR = currR;
                bone.localG = currG;
                bone.localB = currB;
            } else {
                bone.x = bone.setupX + dx;
                bone.y = -(bone.setupY + dy);
                bone.scale.set(
                    bone.setupScaleX + dScaleX - 1,
                    bone.setupScaleY + dScaleY - 1
                );
                bone.skew.set(
                    -(bone.setupSkewX + dSkewX),
                    -(bone.setupSkewY + dSkewY)
                );
                bone.alpha = currA / 255;
            }
            
            // Match cocostudio::Tween::arriveKeyFrame: zOrder snaps at keyframe arrival (never tweened).
            bone.zOrder = bone.setupZ + (prevKey.z ?? 0);
            
            // Resolve active displayIndex
            const displayIndex = prevKey.dI;
            
            // Determine active blend mode from keyframe bd_src / bd_dst
            let blendMode = PIXI.BLEND_MODES.NORMAL;
            if ((prevKey.bd_src === 770 && prevKey.bd_dst === 1)
                || (prevKey.bd_src === 1 && prevKey.bd_dst === 1)
                || (prevKey.bd_src === 774 && prevKey.bd_dst === 1)
                || (prevKey.bd_src === 772 && prevKey.bd_dst === 1)) {
                blendMode = PIXI.BLEND_MODES.ADD;
            } else if ((prevKey.bd_src === 774 && prevKey.bd_dst === 771) || (prevKey.bd_src === 774 && prevKey.bd_dst === 0)) {
                blendMode = PIXI.BLEND_MODES.MULTIPLY;
            } else if ((prevKey.bd_src === 1 && prevKey.bd_dst === 769) || (prevKey.bd_src === 775 && prevKey.bd_dst === 1)) {
                blendMode = PIXI.BLEND_MODES.SCREEN;
            }
            
            const tintHex = (Math.round(currR) << 16) | (Math.round(currG) << 8) | Math.round(currB);
            
            if (bone.displays) {
                for (let j = 0; j < bone.displays.length; j++) {
                    const dispNode = bone.displays[j];
                    if (dispNode) {
                        const show = (j === displayIndex);
                        
                        if (dispNode instanceof CocosStudioParticleEmitter) {
                            // Match cocostudio::DisplayManager::changeDisplayWithIndex / setCurrentDecorativeDisplay:
                            // detaching (dI < 0) hides & unschedules immediately; attaching (dI >= 0) calls resetSystem().
                            if (show && !dispNode._wasShown) {
                                dispNode.resetSystem();
                            } else if (!show && dispNode._wasShown) {
                                dispNode.stopSystem();
                                dispNode.clearParticles();
                            }
                            dispNode._wasShown = show;
                            dispNode._displayVisible = show;
                            dispNode.visible = show;
                        } else {
                            dispNode.visible = show;
                            dispNode.blendMode = blendMode;
                            if (!this.flatBones && dispNode instanceof PIXI.Sprite) {
                                dispNode.tint = tintHex;
                            }
                        }
                    }
                }
            }
        }
        
        if (this.flatBones) {
            this.applyWorldTransforms();
        }

        // Sync particle emitter transforms (position + scale magnitudes only, no rotation/skew)
        // and update visible emitters (detached emitters have update unscheduled in native).
        for (const emitter of this.particleEmitters) {
            this.syncParticleEmitterTransform(emitter);
            if (emitter.visible) {
                emitter.update(dt);
            }
        }
        
        // Update nested armatures
        for (const subArm of this.nestedArmatures) {
            subArm.update(dt);
        }
        
        this.sortAllChildren();

        // Trigger frame & movement events after applying this frame's pose so callbacks
        // that synchronously call play() transition cleanly without a stale-frame overwrite.
        if (this.onFrameEvent) {
            for (const timeline of movBoneDataList) {
                const frames = timeline.frame_data || [];
                for (const f of frames) {
                    if (f.evt) {
                        let crossed = false;
                        if (loopCompleted) {
                            crossed = (f.fi >= prevFrame && f.fi < duration) || (f.fi >= 0 && f.fi <= frame);
                        } else if (prevFrame <= frame) {
                            crossed = (f.fi > prevFrame && f.fi <= frame);
                        }
                        if (crossed) {
                            try {
                                this.onFrameEvent(f.evt);
                            } catch (e) {
                                console.error('[CocosStudioPlayer] Error in onFrameEvent:', e);
                            }
                        }
                    }
                }
            }
        }

        if (loopCompleted && this.onMovementEvent) {
            try {
                this.onMovementEvent('loopComplete', activeMovement.name);
            } catch (e) {
                console.error('[CocosStudioPlayer] Error in onMovementEvent:', e);
            }
        }
        if (completed && this.onMovementEvent) {
            try {
                this.onMovementEvent('complete', activeMovement.name);
            } catch (e) {
                console.error('[CocosStudioPlayer] Error in onMovementEvent:', e);
            }
        }
    }
    
    getTweenPercent(ratio, twE) {
        const t = Math.max(0, Math.min(1, ratio));
        switch (twE) {
            case 0: return t; // Linear
            // Sine (verified in libmadomagi_native.so cocos2d::tweenfunc::tweenTo @ 0x012cf44c)
            case 1: return 1 - Math.cos((t * Math.PI) / 2); // SINE_EASEIN
            case 2: return Math.sin((t * Math.PI) / 2); // SINE_EASEOUT
            case 3: return -0.5 * (Math.cos(Math.PI * t) - 1); // SINE_EASEINOUT
            // Quad
            case 4: return t * t; // QUAD_EASEIN
            case 5: return -t * (t - 2); // QUAD_EASEOUT
            case 6: return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // QUAD_EASEINOUT
            // Cubic
            case 7: return t * t * t; // CUBIC_EASEIN
            case 8: { const u = t - 1; return u * u * u + 1; } // CUBIC_EASEOUT
            case 9: return t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1; // CUBIC_EASEINOUT
            // Quart
            case 10: return t * t * t * t; // QUART_EASEIN
            case 11: { const u = t - 1; return 1 - u * u * u * u; } // QUART_EASEOUT
            case 12: { if (t < 0.5) return 8 * t * t * t * t; const u = t - 1; return 1 - 8 * u * u * u * u; } // QUART_EASEINOUT
            // Quint
            case 13: return t * t * t * t * t; // QUINT_EASEIN
            case 14: { const u = t - 1; return 1 + u * u * u * u * u; } // QUINT_EASEOUT
            case 15: { if (t < 0.5) return 16 * t * t * t * t * t; const u = t - 1; return 1 + 16 * u * u * u * u * u; } // QUINT_EASEINOUT
            // Expo
            case 16: return t <= 0 ? 0 : Math.pow(2, 10 * (t - 1)) - 0.001; // EXPO_EASEIN
            case 17: return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); // EXPO_EASEOUT
            case 18: {
                if (t <= 0) return 0;
                if (t >= 1) return 1;
                return t < 0.5
                    ? 0.5 * Math.pow(2, 10 * (2 * t - 1))
                    : 0.5 * (2 - Math.pow(2, -10 * (2 * t - 1)));
            } // EXPO_EASEINOUT
            // Circ
            case 19: return 1 - Math.sqrt(Math.max(0, 1 - t * t)); // CIRC_EASEIN
            case 20: return Math.sqrt(Math.max(0, 1 - (t - 1) * (t - 1))); // CIRC_EASEOUT
            case 21: return t < 0.5
                ? 0.5 * (1 - Math.sqrt(Math.max(0, 1 - 4 * t * t)))
                : 0.5 * (Math.sqrt(Math.max(0, 1 - (2 * t - 2) * (2 * t - 2))) + 1); // CIRC_EASEINOUT
            // Elastic (period = 0.3 / 0.45)
            case 22: {
                if (t <= 0) return 0;
                if (t >= 1) return 1;
                const p = 0.3;
                const u = t - 1;
                return -(Math.pow(2, 10 * u) * Math.sin(((u - p / 4) * (2 * Math.PI)) / p));
            } // ELASTIC_EASEIN
            case 23: {
                if (t <= 0) return 0;
                if (t >= 1) return 1;
                const p = 0.3;
                return Math.pow(2, -10 * t) * Math.sin(((t - p / 4) * (2 * Math.PI)) / p) + 1;
            } // ELASTIC_EASEOUT
            case 24: {
                if (t <= 0) return 0;
                if (t >= 1) return 1;
                const p = 0.45;
                const u = t * 2 - 1;
                if (u < 0) return -0.5 * Math.pow(2, 10 * u) * Math.sin(((u - p / 4) * (2 * Math.PI)) / p);
                return 0.5 * Math.pow(2, -10 * u) * Math.sin(((u - p / 4) * (2 * Math.PI)) / p) + 1;
            } // ELASTIC_EASEINOUT
            // Back
            case 25: { const s = 1.70158; return t * t * ((s + 1) * t - s); } // BACK_EASEIN
            case 26: { const s = 1.70158; const u = t - 1; return u * u * ((s + 1) * u + s) + 1; } // BACK_EASEOUT
            case 27: {
                const s = 1.70158 * 1.525;
                const u = t * 2;
                if (u < 1) return 0.5 * (u * u * ((s + 1) * u - s));
                const v = u - 2;
                return 0.5 * (v * v * ((s + 1) * v + s) + 2);
            } // BACK_EASEINOUT
            // Bounce
            case 28: return 1 - this.getTweenPercent(1 - t, 29); // BOUNCE_EASEIN
            case 29: {
                if (t < 1 / 2.75) return 7.5625 * t * t;
                if (t < 2 / 2.75) { const u = t - 1.5 / 2.75; return 7.5625 * u * u + 0.75; }
                if (t < 2.5 / 2.75) { const u = t - 2.25 / 2.75; return 7.5625 * u * u + 0.9375; }
                const u = t - 2.625 / 2.75;
                return 7.5625 * u * u + 0.984375;
            } // BOUNCE_EASEOUT
            case 30: return t < 0.5
                ? 0.5 * this.getTweenPercent(t * 2, 28)
                : 0.5 * this.getTweenPercent(t * 2 - 1, 29) + 0.5; // BOUNCE_EASEINOUT
            default: return t;
        }
    }
    
    /**
     * Copies armature-space position, scale magnitudes, alpha, visibility, and zOrder from the
     * emitter's owner bone without inheriting rotation/skew (matches CocosStudio
     * DisplayFactory::updateParticleDisplay + TransformHelp::matrixToNode).
     */
    syncParticleEmitterTransform(emitter) {
        const bone = emitter._ownerBone;
        if (!bone) return;
        if (!emitter._displayVisible) {
            emitter.visible = false;
            return;
        }

        const chain = [];
        let cur = bone;
        while (cur && cur !== this) {
            chain.push(cur);
            cur = cur.parent;
        }

        let a = 1, b = 0, c = 0, d = 1, tx = 0, ty = 0;
        let alpha = 1;
        let visible = true;
        for (let i = chain.length - 1; i >= 0; i--) {
            const node = chain[i];
            if (!node.visible) visible = false;
            alpha *= node.alpha;

            // PIXI v6 Transform.updateSkew() with rotation === 0:
            // cx = cos(skew.y), sx = sin(skew.y), cy = -sin(-skew.x) = sin(skew.x), sy = cos(skew.x).
            const sX = node.scale.x;
            const sY = node.scale.y;
            const la = Math.cos(node.skew.y) * sX;
            const lb = Math.sin(node.skew.y) * sX;
            const lc = Math.sin(node.skew.x) * sY;
            const ld = Math.cos(node.skew.x) * sY;
            const nx = node.x;
            const ny = node.y;

            const na = a * la + c * lb;
            const nb = b * la + d * lb;
            const nc = a * lc + c * ld;
            const nd = b * lc + d * ld;
            const ntx = a * nx + c * ny + tx;
            const nty = b * nx + d * ny + ty;
            a = na;
            b = nb;
            c = nc;
            d = nd;
            tx = ntx;
            ty = nty;
        }

        emitter.visible = visible;
        emitter.alpha = alpha;
        emitter.x = tx;
        emitter.y = ty;
        emitter.scale.set(Math.hypot(a, b), Math.hypot(c, d));
        emitter.zOrder = bone.zOrder;
    }

    sortAllChildren() {
        const sortFunc = (a, b) => (a.zOrder || 0) - (b.zOrder || 0);
        const sortChildren = (container) => {
            if (container.children && container.children.length > 1) {
                container.children.sort(sortFunc);
            }
            for (const child of container.children) {
                if (child instanceof PIXI.Container) {
                    sortChildren(child);
                }
            }
        };
        sortChildren(this);
    }
}

/**
 * Loads a CocosStudio animation or particle config from a list of local File objects.
 * Useful for debugging and loading files directly from the user's disk.
 * @param {FileList|File[]} fileList 
 * @returns {Promise<{type: 'armature', json: object, textures: Object<string, PIXI.Texture>, particles: Object<string, object>} | {type: 'particle', config: object}>}
 */
export async function loadCocosStudioFromLocalFiles(fileList) {
    const files = Array.from(fileList);
    
    // Find json (case-insensitive)
    const jsonFile = files.find(f => {
        const lower = f.name.toLowerCase();
        return lower.endsWith('.exportjson') || lower.endsWith('.json');
    });
    
    // Find plists (case-insensitive)
    const plistFiles = files.filter(f => f.name.toLowerCase().endsWith('.plist'));
    
    // If no ExportJson but there's a particle plist, load it as particle preview
    if (!jsonFile && plistFiles.length === 1) {
        const plistFile = plistFiles[0];
        const plistXml = await plistFile.text();
        const plistData = parsePlist(plistXml);
        
        if (plistData && plistData.maxParticles !== undefined) {
            const texName = plistData.textureFileName;
            const pngFile = files.find(f => f.name === texName);
            await populateParticleTexture(plistData, pngFile || null);
            return { type: 'particle', config: plistData };
        }
    }
    
    if (!jsonFile) {
        throw new Error('No .ExportJson or particle .plist file found in selection.');
    }
    
    const jsonText = await jsonFile.text();
    const json = JSON.parse(jsonText);
    
    const textures = {};
    const particles = {};
    const frameMeta = {};
    
    for (const plistFile of plistFiles) {
        const plistXml = await plistFile.text();
        const plistData = parsePlist(plistXml);
        if (!plistData) continue;
        
        if (plistData.frames) {
            const textureFileName = plistData.metadata?.textureFileName || plistFile.name.replace(/\.plist$/i, '.png');
            const pngFile = files.find(f => f.name.toLowerCase() === textureFileName.toLowerCase());
            if (!pngFile) {
                console.warn(`[CocosStudioPlayer] Spritesheet PNG not found for ${plistFile.name}: ${textureFileName}`);
                continue;
            }
            
            const pngUrl = URL.createObjectURL(pngFile);
            await new Promise((resolve, reject) => {
                // Cocos2d-x atlases do not use mipmaps; POW2 mipmapping bleeds transparent
                // neighbor texels into thin stretched sprites (e.g. 500x4 connector lines).
                const baseTexture = PIXI.BaseTexture.from(pngUrl, { mipmap: PIXI.MIPMAP_MODES.OFF });
                const parsePair = (str) => {
                    if (typeof str !== 'string') return null;
                    const m = str.match(/\{\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*\}/);
                    return m ? [parseFloat(m[1]), parseFloat(m[2])] : null;
                };
                const process = () => {
                    for (const frameName in plistData.frames) {
                        const frame = plistData.frames[frameName];
                        let x = frame.x;
                        let y = frame.y;
                        let w = frame.width;
                        let h = frame.height;
                        const rotated = frame.rotated === true || frame.textureRotated === true;
                        const rectStr = frame.frame || frame.textureRect;

                        if (x === undefined && typeof rectStr === 'string') {
                            const matches = rectStr.match(/\{\{(\d+),\s*(\d+)\},\s*\{(\d+),\s*(\d+)\}\}/);
                            if (matches) {
                                x = parseInt(matches[1], 10);
                                y = parseInt(matches[2], 10);
                                w = parseInt(matches[3], 10);
                                h = parseInt(matches[4], 10);
                                if (rotated && frame.textureRect) {
                                    const tmp = w; w = h; h = tmp;
                                }
                            }
                        }

                        if (x !== undefined && w !== undefined && h !== undefined) {
                            const rect = new PIXI.Rectangle(x, y, w, h);
                            const origW = rotated ? h : w;
                            const origH = rotated ? w : h;
                            const orig = new PIXI.Rectangle(0, 0, origW, origH);
                            const trim = null;
                            const rotate = rotated ? 6 : 0;
                            const texture = new PIXI.Texture(baseTexture, rect, orig, trim, rotate);
                            textures[frameName] = texture;

                            const srcPair = parsePair(frame.spriteSourceSize || frame.sourceSize);
                            const offPair = parsePair(frame.spriteOffset || frame.offset);
                            const meta = {
                                originalWidth: frame.originalWidth ?? (srcPair ? srcPair[0] : origW),
                                originalHeight: frame.originalHeight ?? (srcPair ? srcPair[1] : origH),
                                offsetX: frame.offsetX ?? (offPair ? offPair[0] : 0),
                                offsetY: frame.offsetY ?? (offPair ? offPair[1] : 0),
                            };
                            frameMeta[frameName] = meta;
                            texture._cocosFrameMeta = meta;
                        }
                    }
                    resolve();
                };
                
                if (baseTexture.valid) {
                    process();
                } else {
                    baseTexture.on('loaded', process);
                    baseTexture.on('error', () => reject(new Error(`Failed to load local spritesheet texture`)));
                }
            });
        } else if (plistData.maxParticles !== undefined) {
            const texName = plistData.textureFileName;
            const pngFile = files.find(f => f.name === texName);
            await populateParticleTexture(plistData, pngFile || null);
            particles[plistFile.name] = plistData;
        }
    }
    
    return { type: 'armature', json, textures, particles, frameMeta };
}
