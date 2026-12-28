// magica/js/engine/spfx-player.js — SparkGear (SPFX) runtime simulation & PIXI WebGL renderer.
// Matches SPFXCore + SPFXManager + SPFXNode in libmadomagi_native.so (.context/native-re/specs/06-sparkgear-vfx.md).

import { parseVfxb, parseVfxt } from './spfx-parser.js';

const PX_PER_UNIT = 100.0; // SPFXEngine_Viewport2D.param = 100.0f
const SPFX_FPS = 30.0;     // SPFXManager::draw steps SPFXEngine_Update(dt * 30.0f)
const TWO_PI = Math.PI * 2;
const MAX_ACTIVE_UNITS = 256;
const VFX_CACHE_LIMIT = 48;

// --- Deterministic-style fast RNG ---

function rand01() {
    return Math.random();
}

function randRange(a, b) {
    return a + (b - a) * rand01();
}

// --- Parameter Curve Evaluation (PrVT = 0..3) ---

function evalEasingFn(curveType, u, clamp = true) {
    const t = clamp ? Math.max(0, Math.min(1, u)) : u;
    switch (curveType) {
        case 0: return t; // Linear
        case 1: return t * t; // QuadIn
        case 2: return t * (2 - t); // QuadOut
        case 3: return t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t; // QuadInOut
        case 4: return t * t * t; // CubicIn
        case 5: { const f = t - 1; return f * f * f + 1; } // CubicOut
        case 6: return t < 0.5 ? 4 * t * t * t : (t - 1) * (2 * t - 2) * (2 * t - 2) + 1; // CubicInOut
        case 7: return t * t * t * t; // QuartIn
        case 8: { const f = t - 1; return 1 - f * f * f * f; } // QuartOut
        case 9: return t < 0.5 ? 8 * t * t * t * t : 1 - 8 * Math.pow(t - 1, 4); // QuartInOut
        case 10: return Math.pow(t, 5); // QuintIn
        case 11: return 1 + Math.pow(t - 1, 5); // QuintOut
        case 12: return t < 0.5 ? 16 * Math.pow(t, 5) : 1 + 16 * Math.pow(t - 1, 5); // QuintInOut
        case 13: return 1 - Math.cos(t * Math.PI * 0.5); // SineIn
        case 14: return Math.sin(t * Math.PI * 0.5); // SineOut
        case 15: return -0.5 * (Math.cos(Math.PI * t) - 1); // SineInOut
        case 16: return t === 0 ? 0 : Math.pow(2, 10 * (t - 1)); // ExpoIn
        case 17: return t === 1 ? 1 : 1 - Math.pow(2, -10 * t); // ExpoOut
        case 18: return t === 0 || t === 1 ? t : (t < 0.5 ? 0.5 * Math.pow(2, 20 * t - 10) : 1 - 0.5 * Math.pow(2, -20 * t + 10));
        case 19: return 1 - Math.sqrt(1 - t * t); // CircIn
        case 20: return Math.sqrt(1 - (t - 1) * (t - 1)); // CircOut
        case 21: return t < 0.5 ? 0.5 * (1 - Math.sqrt(1 - 4 * t * t)) : 0.5 * (Math.sqrt(1 - Math.pow(-2 * t + 2, 2)) + 1); // CircInOut
        case 22: return 0.5 * Math.sin(t * TWO_PI) + 0.5; // Sin (GetValue_Sin @ 0x01107708)
        default: return t;
    }
}

function initParamRand(param) {
    if (!param) return 0;
    if (param.type === 0) return randRange(param.rs, param.rg);
    if (param.type === 1) return randRange(param.rs, param.rg);
    if (param.type === 2) {
        if (param.rTyp === 2 || param.rTyp === 5) return rand01() * 2 - 1;
        if (param.rTyp === 3 || param.rTyp === 6) return rand01() - 1;
        return rand01();
    }
    if (param.type === 3) return randRange(param.rs, param.rg);
    return 0;
}

function evalFCurveKeys(keys, t, bPre, bPos) {
    const n = keys.length;
    if (n === 0) return 0;
    if (n === 1) return keys[0].val;
    const k0 = keys[0];
    const kN = keys[n - 1];
    const span = kN.frame - k0.frame;

    let evalT = t;
    let addOffset = 0;
    if (evalT < k0.frame) {
        if (bPre === 0 || span <= 1e-5) return k0.val;
        const loops = Math.floor((k0.frame - evalT) / span) + 1;
        evalT += span * loops;
        if (bPre === 2) addOffset = (k0.val - kN.val) * loops;
    } else if (evalT > kN.frame) {
        if (bPos === 0 || span <= 1e-5) return kN.val;
        const loops = Math.floor((evalT - kN.frame) / span) + 1;
        evalT -= span * loops;
        if (bPos === 2) addOffset = (kN.val - k0.val) * loops;
    }

    let i = 0;
    while (i < n - 2 && keys[i + 1].frame < evalT) i++;
    const a = keys[i];
    const b = keys[i + 1];
    const dt = b.frame - a.frame;
    if (dt <= 1e-6) return a.val + addOffset;
    const u = Math.max(0, Math.min(1, (evalT - a.frame) / dt));

    let res;
    if (b.interp === 1) {
        res = a.val + (b.val - a.val) * u; // Linear
    } else if (b.interp === 2) {
        res = evalT >= b.frame ? b.val : a.val; // Step
    } else {
        // Hermite / Spline
        const u2 = u * u;
        const u3 = u2 * u;
        const h00 = 2 * u3 - 3 * u2 + 1;
        const h01 = -2 * u3 + 3 * u2;
        const h10 = u3 - 2 * u2 + u;
        const h11 = u3 - u2;
        res = h00 * a.val + h01 * b.val + h10 * a.tanOut + h11 * a.tanIn;
    }
    return res + addOffset;
}

function evalParam(param, frame, normTime, initRand) {
    if (!param) return 0;
    switch (param.type) {
        case 0: // Constant
            if (param.rt === 0) return param.val + initRand;
            if (param.rt === 1) return param.val + randRange(param.rs, param.rg);
            return param.val;
        case 1: { // Easing (timeOffset/timeLength are in 30 FPS frames)
            const dt = frame - param.to;
            const tl = param.tl > 1e-5 ? param.tl : 1;
            const dv = param.ve - param.vs;
            if (dt < 0) {
                if (param.prev === 0) return param.vs + initRand;
                if (param.prev === 1) {
                    const q = dt / tl;
                    return param.vs + dv * evalEasingFn(param.curve, (q + 1) - Math.trunc(q)) + initRand;
                }
                if (param.prev === 2) {
                    return param.vs + dv * evalEasingFn(param.curve, dt / tl, false) + initRand;
                }
                if (param.prev === 3) {
                    const q = dt / tl;
                    const n = Math.trunc(q);
                    return param.vs + dv * evalEasingFn(param.curve, (q + 1) - n) - (n + 1) * dv + initRand;
                }
                return param.vs + initRand;
            }
            if (dt > tl) {
                if (param.post === 0) return param.ve + initRand;
                if (param.post === 1) {
                    const q = dt / tl;
                    return param.vs + dv * evalEasingFn(param.curve, q - Math.trunc(q)) + initRand;
                }
                if (param.post === 2) {
                    return param.vs + dv * evalEasingFn(param.curve, dt / tl, false) + initRand;
                }
                if (param.post === 3) {
                    const q = dt / tl;
                    const n = Math.trunc(q);
                    return param.vs + dv * evalEasingFn(param.curve, q - n) + n * dv + initRand;
                }
                return param.ve + initRand;
            }
            return param.vs + dv * evalEasingFn(param.curve, dt / tl) + initRand;
        }
        case 2: { // FCurve (both bELP=1 unit-elapsed and bELP=0 timeline frames are in 30 FPS frames)
            const t = frame;
            let v = evalFCurveKeys(param.keys, t, param.bPre, param.bPos);
            if (param.randKeys && param.randKeys.length > 0) {
                const rv = evalFCurveKeys(param.randKeys, t, param.bPre, param.bPos);
                // rTyp 1/3: per-frame random jitter (e.g. Ayaka Mariko's glittering sparks)
                const r = (param.rTyp === 1 || param.rTyp === 3) ? randRange(-1, 1) : initRand;
                v += rv * r;
            }
            return v;
        }
        case 3: { // Loop
            const span = param.max - param.min;
            if (span < 1e-5) return param.min;
            const raw = param.base + param.vel * frame + initRand;
            if (Math.abs(param.vel) <= 1e-5) return raw;
            const wrapped = ((raw - param.min) % span + span) % span;
            return param.min + wrapped;
        }
        default:
            return 0;
    }
}

function initAxis3Rand(axis3) {
    if (!axis3) return [0, 0, 0];
    return [initParamRand(axis3.x), initParamRand(axis3.y), initParamRand(axis3.z)];
}

function evalAxis3(axis3, frame, normTime, rands, out, defVal = 0) {
    if (!axis3) {
        out[0] = defVal; out[1] = defVal; out[2] = defVal;
        return;
    }
    const lk = axis3.link & 0xf;
    if (lk === 1) { // X -> YZ
        const x = evalParam(axis3.x, frame, normTime, rands[0]);
        out[0] = x; out[1] = x; out[2] = x;
    } else if (lk === 2) { // Y -> ZX
        const y = evalParam(axis3.y, frame, normTime, rands[1]);
        out[0] = y; out[1] = y; out[2] = y;
    } else if (lk === 3) { // Z -> XY
        const z = evalParam(axis3.z, frame, normTime, rands[2]);
        out[0] = z; out[1] = z; out[2] = z;
    } else {
        const x = evalParam(axis3.x, frame, normTime, rands[0]);
        const y = evalParam(axis3.y, frame, normTime, rands[1]);
        const z = evalParam(axis3.z, frame, normTime, rands[2]);
        out[0] = x; out[1] = y; out[2] = z;
        if (lk === 4) out[1] = x;
        else if (lk === 5) out[2] = x;
        else if (lk === 6) out[0] = y;
        else if (lk === 7) out[2] = y;
        else if (lk === 8) out[0] = z;
        else if (lk === 9) out[1] = z;
    }
}

function initAxis2Rand(axis2) {
    if (!axis2) return [0, 0];
    return [initParamRand(axis2.x), initParamRand(axis2.y)];
}

function evalAxis2(axis2, frame, normTime, rands, out, defVal = 0) {
    if (!axis2) {
        out[0] = defVal; out[1] = defVal;
        return;
    }
    const x = evalParam(axis2.x, frame, normTime, rands[0]);
    const y = (axis2.link & 0xf) === 1 ? x : evalParam(axis2.y, frame, normTime, rands[1]);
    out[0] = x; out[1] = y;
}

function initColorRand(col) {
    if (!col) return [0, 0, 0, 0, 0];
    return [
        initParamRand(col.brig),
        initParamRand(col.r),
        initParamRand(col.g),
        initParamRand(col.b),
        initParamRand(col.a),
    ];
}

function evalColorCurve(col, frame, normTime, rands, out) {
    out[0] = 1; out[1] = 1; out[2] = 1; out[3] = 1;
    if (!col) return;
    if (col.rgba && col.rgba.keys.length > 0) {
        const keys = col.rgba.keys;
        if (keys.length === 1) {
            out[0] = keys[0].r; out[1] = keys[0].g; out[2] = keys[0].b; out[3] = keys[0].a;
        } else {
            const t = frame;
            const k0 = keys[0];
            const kN = keys[keys.length - 1];
            const span = kN.frame - k0.frame;
            let et = t;
            if (et < k0.frame) et = (col.rgba.bPre === 1 && span > 0) ? k0.frame + (((et - k0.frame) % span) + span) % span : k0.frame;
            else if (et > kN.frame) et = (col.rgba.bPos === 1 && span > 0) ? k0.frame + ((et - k0.frame) % span) : kN.frame;
            let i = 0;
            while (i < keys.length - 2 && keys[i + 1].frame < et) i++;
            const a = keys[i];
            const b = keys[i + 1];
            const dt = b.frame - a.frame;
            const u = dt > 1e-5 ? Math.max(0, Math.min(1, (et - a.frame) / dt)) : 0;
            out[0] = a.r + (b.r - a.r) * u;
            out[1] = a.g + (b.g - a.g) * u;
            out[2] = a.b + (b.b - a.b) * u;
            out[3] = a.a + (b.a - a.a) * u;
        }
    }
    if (col.r) out[0] *= evalParam(col.r, frame, normTime, rands[1]);
    if (col.g) out[1] *= evalParam(col.g, frame, normTime, rands[2]);
    if (col.b) out[2] *= evalParam(col.b, frame, normTime, rands[3]);
    if (col.a) out[3] *= evalParam(col.a, frame, normTime, rands[4]);
    // Do not clamp alpha per-curve: artists use dwCl.a > 1 (e.g. 2..10) to boost soft texture alpha
    // or compensate for Unit.col.a < 1; final fragment Color.a is clamped to [0, 1] in GLSL.
    if (col.brig) {
        const br = evalParam(col.brig, frame, normTime, rands[0]);
        out[0] *= br; out[1] *= br; out[2] *= br;
    }
}

// --- 3D Matrix Math (Row-Vector 4x4 matching SPFXCore::Matrix4x4) ---

function mat4Identity(m) {
    m[0] = 1; m[1] = 0; m[2] = 0; m[3] = 0;
    m[4] = 0; m[5] = 1; m[6] = 0; m[7] = 0;
    m[8] = 0; m[9] = 0; m[10] = 1; m[11] = 0;
    m[12] = 0; m[13] = 0; m[14] = 0; m[15] = 1;
    return m;
}

function mat4Mul(a, b, out) {
    for (let r = 0; r < 4; r++) {
        const r4 = r * 4;
        const a0 = a[r4], a1 = a[r4 + 1], a2 = a[r4 + 2], a3 = a[r4 + 3];
        out[r4]     = a0 * b[0] + a1 * b[4] + a2 * b[8]  + a3 * b[12];
        out[r4 + 1] = a0 * b[1] + a1 * b[5] + a2 * b[9]  + a3 * b[13];
        out[r4 + 2] = a0 * b[2] + a1 * b[6] + a2 * b[10] + a3 * b[14];
        out[r4 + 3] = a0 * b[3] + a1 * b[7] + a2 * b[11] + a3 * b[15];
    }
    return out;
}

const _tmpRx = new Float32Array(16);
const _tmpRy = new Float32Array(16);
const _tmpRz = new Float32Array(16);
const _tmpR1 = new Float32Array(16);
const _tmpS = new Float32Array(16);
const _tmpT = new Float32Array(16);
const _tmpM1 = new Float32Array(16);

function buildRotMat(rx, ry, rz, rotOrder, out) {
    const cx = Math.cos(rx), sx = Math.sin(rx);
    const cy = Math.cos(ry), sy = Math.sin(ry);
    const cz = Math.cos(rz), sz = Math.sin(rz);

    mat4Identity(_tmpRx); _tmpRx[5] = cx; _tmpRx[6] = sx; _tmpRx[9] = -sx; _tmpRx[10] = cx;
    mat4Identity(_tmpRy); _tmpRy[0] = cy; _tmpRy[2] = -sy; _tmpRy[8] = sy; _tmpRy[10] = cy;
    mat4Identity(_tmpRz); _tmpRz[0] = cz; _tmpRz[1] = sz; _tmpRz[4] = -sz; _tmpRz[5] = cz;

    switch (rotOrder) {
        case 0: mat4Mul(_tmpRx, _tmpRy, _tmpR1); mat4Mul(_tmpR1, _tmpRz, out); break; // XYZ
        case 1: mat4Mul(_tmpRx, _tmpRz, _tmpR1); mat4Mul(_tmpR1, _tmpRy, out); break; // XZY
        case 2: mat4Mul(_tmpRy, _tmpRz, _tmpR1); mat4Mul(_tmpR1, _tmpRx, out); break; // YZX
        case 3: mat4Mul(_tmpRy, _tmpRx, _tmpR1); mat4Mul(_tmpR1, _tmpRz, out); break; // YXZ
        case 5: mat4Mul(_tmpRz, _tmpRy, _tmpR1); mat4Mul(_tmpR1, _tmpRx, out); break; // ZYX
        case 4:
        default: mat4Mul(_tmpRz, _tmpRx, _tmpR1); mat4Mul(_tmpR1, _tmpRy, out); break; // ZXY
    }
    return out;
}

function buildLocalMat(sx, sy, sz, rx, ry, rz, px, py, pz, rotOrder, trsOrder, out) {
    mat4Identity(_tmpS); _tmpS[0] = sx; _tmpS[5] = sy; _tmpS[10] = sz;
    const R = new Float32Array(16);
    buildRotMat(rx, ry, rz, rotOrder, R);
    mat4Identity(_tmpT); _tmpT[12] = px; _tmpT[13] = py; _tmpT[14] = pz;

    switch (trsOrder) {
        case 1: mat4Mul(_tmpS, _tmpT, _tmpM1); mat4Mul(_tmpM1, R, out); break; // STR
        case 2: mat4Mul(R, _tmpT, _tmpM1); mat4Mul(_tmpM1, _tmpS, out); break; // RTS
        case 3: mat4Mul(R, _tmpS, _tmpM1); mat4Mul(_tmpM1, _tmpT, out); break; // RST
        case 4: mat4Mul(_tmpT, _tmpS, _tmpM1); mat4Mul(_tmpM1, R, out); break; // TSR
        case 5: mat4Mul(_tmpT, R, _tmpM1); mat4Mul(_tmpM1, _tmpS, out); break; // TRS
        case 0:
        default: mat4Mul(_tmpS, R, _tmpM1); mat4Mul(_tmpM1, _tmpT, out); break; // SRT
    }
    return out;
}

// --- Custom PIXI GLSL Shader Factory (matches SPFXShaderFactory::OpenGL::Pixel) ---

const VERT_SRC = `
attribute vec2 aVertexPosition;
attribute vec2 aTextureCoord;
attribute vec4 aUv12;
attribute vec4 aUv34;
attribute vec2 aUv5;
attribute vec4 aColor;

uniform mat3 translationMatrix;
uniform mat3 projectionMatrix;

varying vec2 vUv;
varying vec4 vUv12;
varying vec4 vUv34;
varying vec2 vUv5;
varying vec4 vColor;

void main(void) {
    vUv = aTextureCoord;
    vUv12 = aUv12;
    vUv34 = aUv34;
    vUv5 = aUv5;
    vColor = aColor;
    vec3 pos = projectionMatrix * translationMatrix * vec3(aVertexPosition, 1.0);
    gl_Position = vec4(pos.xy, 0.0, 1.0);
}
`;

function glslChannelShift(tcst, varName) {
    switch (tcst) {
        case 1:  return `${varName}=vec4(${varName}.rrr,1.0);\n`;
        case 2:  return `${varName}=vec4(${varName}.ggg,1.0);\n`;
        case 3:  return `${varName}=vec4(${varName}.bbb,1.0);\n`;
        case 4:  return `${varName}=vec4(${varName}.aaa,1.0);\n`;
        case 5:  return `${varName}=vec4(1.0,1.0,1.0,${varName}.r);\n`;
        case 6:  return `${varName}=vec4(1.0,1.0,1.0,${varName}.g);\n`;
        case 7:  return `${varName}=vec4(1.0,1.0,1.0,${varName}.b);\n`;
        case 8:  return `${varName}=vec4(1.0,1.0,1.0,${varName}.a);\n`;
        case 9:  return `${varName}.a=1.0;\n`;
        case 10: return `${varName}.a=dot(${varName}.rgb,vec3(0.3,0.59,0.11));\n`;
        case 11: return `${varName}=${varName}.rrrr;\n`;
        case 12: return `${varName}=${varName}.gggg;\n`;
        case 13: return `${varName}=${varName}.bbbb;\n`;
        case 14: return `${varName}=${varName}.aaaa;\n`;
        case 15: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}.rgb=vec3(L,L,L); }\n`;
        case 16: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}=vec4(L,L,L,1.0); }\n`;
        case 17: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}=vec4(L,L,L,${varName}.r); }\n`;
        case 18: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}=vec4(L,L,L,${varName}.g); }\n`;
        case 19: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}=vec4(L,L,L,${varName}.b); }\n`;
        case 20: return `{ float L=dot(${varName}.rgb,vec3(0.30,0.59,0.11)); ${varName}=vec4(L,L,L,L); }\n`;
        case 21: return `${varName}=vec4(1.0,1.0,1.0,1.0);\n`;
        default: return '';
    }
}

function glslColorScale(cscl, varName) {
    switch (cscl) {
        case 1: return `${varName}.rgb*=2.0;\n`;
        case 2: return `${varName}.rgb*=4.0;\n`;
        case 3: return `${varName}.rgb*=0.5;\n`;
        case 4: return `${varName}.a*=2.0;\n`;
        default: return '';
    }
}

function glslBlendColor(tcct, tcat, srcVar) {
    let s = '';
    switch (tcct) {
        case 0: s += `Color.rgb*=${srcVar}.rgb;\n`; break;
        case 1: s += `Color.rgb+=${srcVar}.rgb;\n`; break;
        case 2: s += `Color.rgb-=${srcVar}.rgb;\n`; break;
        case 3: s += `Color.rgb=min(Color.rgb,${srcVar}.rgb);\n`; break;
        case 4: s += `Color.rgb=max(Color.rgb,${srcVar}.rgb);\n`; break;
        case 6: s += `Color.rgb=mix(Color.rgb,${srcVar}.rgb,clamp(${srcVar}.a,0.0,1.0));\n`; break;
        default: break;
    }
    switch (tcat) {
        case 0: s += `Color.a*=${srcVar}.a;\n`; break;
        case 1: s += `Color.a=min(Color.a,${srcVar}.a);\n`; break;
        case 2: s += `Color.a=max(Color.a,${srcVar}.a);\n`; break;
        case 4: s += `Color.a+=${srcVar}.a;\n`; break;
        case 5: s += `Color.a-=${srcVar}.a;\n`; break;
        default: break;
    }
    return s;
}

const programCache = new Map();

function getSpfxProgram(ptcl) {
    const c1 = ptcl.tCo1 && ptcl.tCo1.enable ? ptcl.tCo1 : null;
    const c2 = ptcl.tCo2 && ptcl.tCo2.enable ? ptcl.tCo2 : null;
    const c3 = ptcl.tCo3 && ptcl.tCo3.enable ? ptcl.tCo3 : null;
    const pal = ptcl.tPlt && ptcl.tPlt.enable ? ptcl.tPlt : null;
    const dst = ptcl.tDs1 && ptcl.tDs1.enable ? ptcl.tDs1 : null;

    const key = [
        c1 ? `${c1.tcst}_${c1.cscl}_${c1.uvC}_${c1.tbut}_${c1.tbvt}` : 'n',
        c2 ? `${c2.tcst}_${c2.cscl}_${c2.tcct}_${c2.tcat}_${c2.uvC}_${c2.tbut}_${c2.tbvt}` : 'n',
        c3 ? `${c3.tcst}_${c3.cscl}_${c3.tcct}_${c3.tcat}_${c3.uvC}_${c3.tbut}_${c3.tbvt}` : 'n',
        pal ? `${pal.patt}_${pal.ppt}_${pal.ebR?1:0}${pal.ebG?1:0}${pal.ebB?1:0}${pal.ebA?1:0}_${pal.oeR?1:0}${pal.oeG?1:0}${pal.oeB?1:0}${pal.oeA?1:0}` : 'n',
        dst ? `${dst.l8?1:0}_${dst.mask?1:0}_${dst.uvSt}_${dst.uvSM}_${dst.tbut}_${dst.tbvt}_${dst.targets.map(t => t ? 1 : 0).join('')}` : 'n',
        ptcl.type === 12 ? 'mp' : 'n',
        ptcl.dMod,
    ].join('|');

    if (programCache.has(key)) return programCache.get(key);

    const uvVar = (idx) => (
        idx === 0 ? 'baseUv0'
            : (idx === 1 ? 'vUv12.xy'
                : (idx === 2 ? 'vUv12.zw'
                    : (idx === 3 ? 'vUv34.xy'
                        : (idx === 4 ? 'vUv34.zw' : 'vUv5'))))
    );
    const wrapExpr = (v, mode) => (mode === 1 ? `fract(${v})` : (mode === 2 ? `(1.0 - abs(mod(${v}, 2.0) - 1.0))` : `clamp(${v}, 0.0, 1.0)`));
    const wrapVec2 = (uv, slot) => {
        const wu = slot ? (slot.tbut | 0) : 0;
        const wv = slot ? (slot.tbvt | 0) : 0;
        return `vec2(${wrapExpr(`${uv}.x`, wu)}, ${wrapExpr(`${uv}.y`, wv)})`;
    };

    let frag = `
precision mediump float;
varying vec2 vUv;
varying vec4 vUv12;
varying vec4 vUv34;
varying vec2 vUv5;
varying vec4 vColor;

uniform sampler2D uTex1;
uniform sampler2D uTex2;
uniform sampler2D uTex3;
uniform sampler2D uTexPal;
uniform sampler2D uTexDist;

uniform vec4 uUv1; // (scaleX, scaleY, scrollX, scrollY)
uniform vec4 uUv2;
uniform vec4 uUv3;
uniform vec4 uUvDist;
uniform vec4 uUvDistMask;
uniform vec4 uUvRot; // (rot1, rot2, rot3, rotDist)
uniform float uUvDistMaskRot;
uniform vec4 uAtlas0; // (u0, v0, uSpan, vSpan) for UV set 0 flipbook/atlas
uniform float uPalOffset;
uniform float uDistPow;
uniform vec4 uModColor;

// Matches SPFXCore::GenerateUV_SRTP_ (0x00f98dec): center at (0.5, 0.5), scale, rotate, +0.5 + scroll.
vec2 applyUv(vec2 uv, vec4 p, float rot) {
    vec2 c = (uv - vec2(0.5)) * p.xy;
    if (rot != 0.0) {
        float cr = cos(rot), sr = sin(rot);
        c = vec2(c.x * cr - c.y * sr, c.x * sr + c.y * cr);
    }
    return c + vec2(0.5) + p.zw;
}

void main(void) {
    vec2 baseUv0 = vUv * uAtlas0.zw + uAtlas0.xy;
    vec2 uv1 = applyUv(${uvVar(c1 ? c1.uvC : 0)}, uUv1, uUvRot.x);
    vec2 uv2 = applyUv(${uvVar(c2 ? c2.uvC : 0)}, uUv2, uUvRot.y);
    vec2 uv3 = applyUv(${uvVar(c3 ? c3.uvC : 0)}, uUv3, uUvRot.z);
`;

    if (dst) {
        frag += `
    vec2 uvD = applyUv(${uvVar(dst.uvSt)}, uUvDist, uUvRot.w);
    vec3 td = texture2D(uTexDist, ${wrapVec2('uvD', dst)}).rgb;
    ${dst.l8 ? 'td.gb = td.rr;' : ''}
    vec2 dVal = (td.rg - vec2(127.0 / 255.0)) * uDistPow;
`;
        if (dst.mask) {
            frag += `
    vec2 uvDM = applyUv(${uvVar(dst.uvSM)}, uUvDistMask, uUvDistMaskRot);
    dVal *= texture2D(uTexDist, ${wrapVec2('uvDM', dst)}).b;
`;
        }
        if (c1 && dst.targets[c1.uvC]) frag += `    uv1 -= dVal;\n`;
        if (c2 && dst.targets[c2.uvC]) frag += `    uv2 -= dVal;\n`;
        if (c3 && dst.targets[c3.uvC]) frag += `    uv3 -= dVal;\n`;
    }

    // Build Palette snippet once; SPFXShaderFactory::OpenGL::Factory::GetPixelShaderCode
    // (0x0110a5c8..0x0110a630) inserts it after Color1 (patt=0), Color2 (patt=1), or Color3 (patt=2).
    let palSnippet = '';
    if (pal) {
        const palOffExpr = ptcl.type === 12 ? '(uPalOffset + vUv5.x)' : 'uPalOffset';
        if (pal.ppt === 9 || pal.ppt === 10) {
            palSnippet += `    { float pL = dot(Color.rgb, vec3(0.3, 0.59, 0.11)); Color.rgb = vec3(pL, pL, pL); }\n`;
        }
        if (pal.oeR) palSnippet += `    Color.r += ${palOffExpr};\n`;
        if (pal.oeG) palSnippet += `    Color.g += ${palOffExpr};\n`;
        if (pal.oeB) palSnippet += `    Color.b += ${palOffExpr};\n`;
        if (pal.oeA) palSnippet += `    Color.a += ${palOffExpr};\n`;

        if (pal.ppt === 0) {
            if (pal.ebR) palSnippet += `    Color.r = texture2D(uTexPal, vec2(clamp(Color.r, 0.0, 1.0), 0.5)).r;\n`;
            if (pal.ebG) palSnippet += `    Color.g = texture2D(uTexPal, vec2(clamp(Color.g, 0.0, 1.0), 0.5)).g;\n`;
            if (pal.ebB) palSnippet += `    Color.b = texture2D(uTexPal, vec2(clamp(Color.b, 0.0, 1.0), 0.5)).b;\n`;
            if (pal.ebA) palSnippet += `    Color.a = texture2D(uTexPal, vec2(clamp(Color.a, 0.0, 1.0), 0.5)).a;\n`;
        } else {
            // Single-channel-to-RGB palette lookup (PPT 1..4/9 = RGB only; PPT 5..8/10 = RGB + Alpha)
            const ch = (pal.ppt === 2 || pal.ppt === 6) ? 'g' : ((pal.ppt === 3 || pal.ppt === 7) ? 'b' : ((pal.ppt === 4 || pal.ppt === 8) ? 'a' : 'r'));
            palSnippet += `    vec4 palSample = texture2D(uTexPal, vec2(clamp(Color.${ch}, 0.0, 1.0), 0.5));\n`;
            palSnippet += `    Color.rgb = palSample.rgb;\n`;
            if ((pal.ppt >= 5 && pal.ppt <= 8) || pal.ppt === 10) {
                palSnippet += `    Color.a = texture2D(uTexPal, vec2(clamp(Color.a, 0.0, 1.0), 0.5)).a;\n`;
            }
        }
    }

    if (c1) {
        frag += `
    vec4 Color = texture2D(uTex1, ${wrapVec2('uv1', c1)});
    ${glslChannelShift(c1.tcst, 'Color')}
    ${glslColorScale(c1.cscl, 'Color')}
`;
    } else {
        frag += `    vec4 Color = vec4(1.0, 1.0, 1.0, 1.0);\n`;
    }
    if (pal && pal.patt === 0) frag += palSnippet;

    if (c2) {
        frag += `
    vec4 Src2 = texture2D(uTex2, ${wrapVec2('uv2', c2)});
    ${glslChannelShift(c2.tcst, 'Src2')}
    ${glslColorScale(c2.cscl, 'Src2')}
    ${glslBlendColor(c2.tcct, c2.tcat, 'Src2')}
`;
    }
    if (pal && pal.patt === 1) frag += palSnippet;

    if (c3) {
        frag += `
    vec4 Src3 = texture2D(uTex3, ${wrapVec2('uv3', c3)});
    ${glslChannelShift(c3.tcst, 'Src3')}
    ${glslColorScale(c3.cscl, 'Src3')}
    ${glslBlendColor(c3.tcct, c3.tcat, 'Src3')}
`;
    }
    if (pal && pal.patt >= 2) frag += palSnippet;

    frag += `
    Color *= vColor * uModColor;
    Color.a = clamp(Color.a, 0.0, 1.0);
    if (Color.a <= 0.002) discard;
`;
    if (ptcl.dMod === 0) {
        frag += `    gl_FragColor = vec4(clamp(Color.rgb, 0.0, 1.0), 1.0);\n}\n`;
    } else {
        // Clamp RGB to [0,1] before premultiplying by alpha so HDR brig/cscl > 1 matches OpenGL ES pre-blend clamping.
        frag += `    gl_FragColor = vec4(clamp(Color.rgb, 0.0, 1.0) * Color.a, Color.a);\n}\n`;
    }

    const prog = PIXI.Program.from(VERT_SRC, frag);
    programCache.set(key, prog);
    return prog;
}

function getPixiState(dMod, dFac = 2, is3DMesh = false) {
    const state = new PIXI.State();
    state.depthTest = false;
    if (is3DMesh && (dFac === 0 || dFac === 1)) {
        // DFac: 0=CullBack (show front), 1=CullFront (show back), 2=Both
        state.culling = true;
        state.clockwiseFrontFace = (dFac === 1);
    } else {
        state.culling = false;
    }
    if (dMod === 0) {
        state.blend = false;
    } else if (dMod === 2) {
        state.blend = true;
        state.blendMode = PIXI.BLEND_MODES.ADD;
    } else if (dMod === 4) {
        state.blend = true;
        state.blendMode = PIXI.BLEND_MODES.MULTIPLY;
    } else if (dMod === 5) {
        state.blend = true;
        state.blendMode = PIXI.BLEND_MODES.SCREEN;
    } else {
        state.blend = true;
        state.blendMode = PIXI.BLEND_MODES.NORMAL;
    }
    return state;
}

// --- Texture Upload & Wrap Mode Helper ---

function createPixiTextures(decodedList) {
    const out = new Array(decodedList.length);
    for (let i = 0; i < decodedList.length; i++) {
        const d = decodedList[i];
        if (!d || !d.rgba || !d.width || !d.height) {
            out[i] = PIXI.Texture.WHITE;
            continue;
        }
        const tex = PIXI.Texture.fromBuffer(d.rgba, d.width, d.height, {
            scaleMode: PIXI.SCALE_MODES.LINEAR,
            wrapMode: PIXI.WRAP_MODES.CLAMP,
            mipmap: PIXI.MIPMAP_MODES.OFF,
            alphaMode: PIXI.ALPHA_MODES.NO_PREMULTIPLIED_ALPHA,
        });
        out[i] = tex;
    }
    return out;
}

function pickTexFromSlot(slot, textures, frame, normTime, initRand) {
    if (!slot || !slot.enable || !slot.tbl || slot.tbl.length === 0) return PIXI.Texture.WHITE;
    let idx = slot.tbl[0];
    if (slot.tbl.length > 1) {
        const v = Math.round(evalParam(slot.txNo, frame, normTime, initRand));
        const mod = ((v % slot.tbl.length) + slot.tbl.length) % slot.tbl.length;
        idx = slot.tbl[mod];
    }
    if (idx < 0 || idx >= textures.length) return PIXI.Texture.WHITE;
    return textures[idx] || PIXI.Texture.WHITE;
}

// --- 3D Perlin Noise (matches SPFXCore::PerlinNoise::Noise for MassItemControl::Update_VectorField<1/2>) ---

const PERLIN_P = new Uint8Array(512);
(() => {
    // Standard Ken Perlin 256-entry permutation table
    const p = [
        151,160,137,91,90,15,131,13,201,95,96,53,194,233,7,225,140,36,103,30,69,142,8,99,37,240,21,10,23,
        190,6,148,247,120,234,75,0,26,197,62,94,252,219,203,117,35,11,32,57,177,33,88,237,149,56,87,174,20,
        125,136,171,168,68,175,74,165,71,134,139,48,27,166,77,146,158,231,83,111,229,122,60,211,133,230,220,
        105,92,41,55,46,245,40,244,102,143,54,65,25,63,161,1,216,80,73,209,76,132,187,208,89,18,169,200,196,
        135,130,116,188,159,86,164,100,109,198,173,186,3,64,52,217,226,250,124,123,5,202,38,147,118,126,255,
        82,85,212,207,206,59,227,47,16,58,17,182,189,28,42,223,183,170,213,119,248,152,2,44,154,163,70,221,
        153,101,155,167,43,172,9,129,22,39,253,19,98,108,110,79,113,224,232,178,185,112,104,218,246,97,228,
        251,34,242,193,238,210,144,12,191,179,162,241,81,51,145,235,249,14,239,107,49,192,214,31,181,199,
        106,157,184,84,204,176,115,121,50,45,127,4,150,254,138,236,205,93,222,114,67,29,24,72,243,141,128,
        195,78,66,215,61,156,180,
    ];
    for (let i = 0; i < 256; i++) { PERLIN_P[i] = p[i]; PERLIN_P[i + 256] = p[i]; }
})();

function perlinGrad(hash, x, y, z) {
    const h = hash & 15;
    const u = h < 8 ? x : y;
    const v = h < 4 ? y : (h === 12 || h === 14 ? x : z);
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
}

function perlinNoise3(x, y, z) {
    const fx = Math.floor(x), fy = Math.floor(y), fz = Math.floor(z);
    const X = fx & 255, Y = fy & 255, Z = fz & 255;
    const dx = x - fx, dy = y - fy, dz = z - fz;
    const u = dx * dx * dx * (dx * (dx * 6 - 15) + 10);
    const v = dy * dy * dy * (dy * (dy * 6 - 15) + 10);
    const w = dz * dz * dz * (dz * (dz * 6 - 15) + 10);
    const A = PERLIN_P[X] + Y, AA = PERLIN_P[A] + Z, AB = PERLIN_P[A + 1] + Z;
    const B = PERLIN_P[X + 1] + Y, BA = PERLIN_P[B] + Z, BB = PERLIN_P[B + 1] + Z;
    const g000 = perlinGrad(PERLIN_P[AA], dx, dy, dz);
    const g100 = perlinGrad(PERLIN_P[BA], dx - 1, dy, dz);
    const g010 = perlinGrad(PERLIN_P[AB], dx, dy - 1, dz);
    const g110 = perlinGrad(PERLIN_P[BB], dx - 1, dy - 1, dz);
    const g001 = perlinGrad(PERLIN_P[AA + 1], dx, dy, dz - 1);
    const g101 = perlinGrad(PERLIN_P[BA + 1], dx - 1, dy, dz - 1);
    const g011 = perlinGrad(PERLIN_P[AB + 1], dx, dy - 1, dz - 1);
    const g111 = perlinGrad(PERLIN_P[BB + 1], dx - 1, dy - 1, dz - 1);
    const x00 = g000 + u * (g100 - g000);
    const x10 = g010 + u * (g110 - g010);
    const x01 = g001 + u * (g101 - g001);
    const x11 = g011 + u * (g111 - g011);
    const y0 = x00 + v * (x10 - x00);
    const y1 = x01 + v * (x11 - x01);
    return y0 + w * (y1 - y0);
}

// --- MassParticle Simulation (PrV2 = 12, MPDt) ---

class MassParticleSim {
    constructor(mp, pkgModels) {
        this.mp = mp;
        this.pkgModels = pkgModels || null;
        this.count = Math.max(1, Math.min(mp.crCt || 1, 256));
        this.items = new Array(this.count);
        // Deterministic phase offset from FNS seed for vector field noise
        let seed = (mp.fNS || 12345) >>> 0;
        const nextSeed = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed & 0xfffff) / 1048575; };
        this.noiseOffX = nextSeed() * 256;
        this.noiseOffY = nextSeed() * 256;
        this.noiseOffZ = nextSeed() * 256;
        const iv = mp.crIv > 0 ? mp.crIv : 0;
        for (let i = 0; i < this.count; i++) {
            this.items[i] = {
                idx: i,
                state: 0, // 0=Sleep, 2=Run, 3=Dead
                time: -i * iv,
                age: 0,
                life: mp.life + (mp.lifR > 0 ? Math.floor(rand01() * (mp.lifR + 1)) : 0),
                x: 0, y: 0, z: 0,
                vx: 0, vy: 0, vz: 0,
                sx: 1, sy: 1, sz: 1,
                vsx: 0, vsy: 0, vsz: 0,
                rz: 0, vrz: 0,
                uvCell: 0,
                uvTimer: 0,
                flipU: mp.bTRU && rand01() < 0.5,
                flipV: mp.bTRV && rand01() < 0.5,
            };
        }
    }

    initItem(it, worldMat) {
        const mp = this.mp;
        it.state = 2;
        it.age = 0;
        it.life = Math.max(1, mp.life + (mp.lifR > 0 ? Math.floor(rand01() * (mp.lifR + 1)) : 0));

        // Local spawn position based on CrPT (SPFXCore::Engine::InitializeMassParameter @ 0x00f0ce6c)
        let lx = 0, ly = 0, lz = 0;
        let nx = 0, ny = 1, nz = 0;
        const maxA = Math.max(mp.crA1, mp.crA2);
        const crPT = mp.crPT;
        if (crPT === 0) {
            // 0: Sphere shell [CrA1, CrA2]
            const theta = Math.acos(1 - 2 * rand01());
            const phi = rand01() * TWO_PI;
            const st = Math.sin(theta);
            nx = st * Math.sin(phi); ny = Math.cos(theta); nz = st * Math.cos(phi);
            const r = mp.crA1 + (mp.crA2 - mp.crA1) * Math.cbrt(rand01());
            lx = r * nx; ly = r * ny; lz = r * nz;
        } else if (crPT === 1 || crPT === 2) {
            // 1: Model Vertex, 2: Model Surface (SPFXCore::Engine::InitializeMassParameter @ 0x00f0d038)
            const mdl = this.pkgModels && mp.crMd >= 0 ? this.pkgModels[mp.crMd] : null;
            if (mdl?.emitterVerts && mdl.emitterVerts.length >= 6) {
                const vCount = mdl.emitterVerts.length / 6;
                const vi = (Math.floor(rand01() * vCount)) * 6;
                lx = mdl.emitterVerts[vi]; ly = mdl.emitterVerts[vi + 1]; lz = mdl.emitterVerts[vi + 2];
                nx = mdl.emitterVerts[vi + 3]; ny = mdl.emitterVerts[vi + 4]; nz = mdl.emitterVerts[vi + 5];
            } else if (mdl?.vertices && mdl.vertices.length >= 9) {
                const vCount = mdl.vertices.length / 9;
                const vi = (Math.floor(rand01() * vCount)) * 9;
                lx = mdl.vertices[vi]; ly = mdl.vertices[vi + 1]; lz = mdl.vertices[vi + 2];
                const len = Math.hypot(lx, ly, lz) || 1;
                nx = lx / len; ny = ly / len; nz = lz / len;
            }
        } else if (crPT === 3 || crPT === 4 || crPT === 5) {
            // 3: Rect XY, 4: Rect YZ, 5: Rect XZ
            const sgn = rand01() < 0.5 ? -1 : 1;
            const a = sgn * (mp.crA1 + (mp.crA2 - mp.crA1) * rand01());
            const b = randRange(-maxA, maxA);
            const swap = rand01() < 0.5;
            const u = swap ? b : a;
            const v = swap ? a : b;
            if (crPT === 3) { lx = u; ly = v; lz = 0; nx = 0; ny = 0; nz = 1; }
            else if (crPT === 4) { lx = 0; ly = u; lz = v; nx = 1; ny = 0; nz = 0; }
            else { lx = u; ly = 0; lz = v; nx = 0; ny = 1; nz = 0; }
        } else if (crPT === 6) {
            // 6: Hollow Box 3D
            const sgn = rand01() < 0.5 ? -1 : 1;
            const a = sgn * (mp.crA1 + (mp.crA2 - mp.crA1) * rand01());
            const b = randRange(-maxA, maxA);
            const c = randRange(-maxA, maxA);
            const ax = Math.floor(rand01() * 3);
            if (ax === 0) { lx = a; ly = b; lz = c; nx = sgn; ny = 0; nz = 0; }
            else if (ax === 1) { lx = b; ly = a; lz = c; nx = 0; ny = sgn; nz = 0; }
            else { lx = b; ly = c; lz = a; nx = 0; ny = 0; nz = sgn; }
        } else if (crPT === 7 || crPT === 8 || crPT === 9) {
            // 7: Disk XY, 8: Disk YZ, 9: Disk XZ
            const phi = -Math.PI + rand01() * TWO_PI;
            const r = mp.crA1 + (mp.crA2 - mp.crA1) * Math.sqrt(rand01());
            const cp = Math.cos(phi), sp = Math.sin(phi);
            if (crPT === 7) { lx = r * cp; ly = r * sp; lz = 0; nx = cp; ny = sp; nz = 0; }
            else if (crPT === 8) { lx = 0; ly = r * sp; lz = r * cp; nx = 0; ny = sp; nz = cp; }
            else { lx = r * cp; ly = 0; lz = r * sp; nx = cp; ny = 0; nz = sp; }
        } else if (crPT === 10 || crPT === 11 || crPT === 12) {
            // 10/11/12: Cone Cap +X / +Y / +Z
            const c1 = Math.cos(mp.ijA1), c2 = Math.cos(mp.ijA2);
            const theta = Math.acos(Math.max(-1, Math.min(1, c1 + (c2 - c1) * rand01())));
            const phi = rand01() * TWO_PI;
            const st = Math.sin(theta), ct = Math.cos(theta);
            const r = mp.crA1 + (mp.crA2 - mp.crA1) * Math.sqrt(rand01());
            if (crPT === 10) { nx = ct; ny = st * Math.sin(phi); nz = st * Math.cos(phi); }
            else if (crPT === 11) { nx = st * Math.sin(phi); ny = ct; nz = st * Math.cos(phi); }
            else { nx = st * Math.cos(phi); ny = st * Math.sin(phi); nz = ct; }
            lx = r * nx; ly = r * ny; lz = r * nz;
        }
        lx *= mp.gssX * mp.ggsX;
        ly *= mp.gssY * mp.ggsY;
        lz *= mp.gssZ * mp.ggsZ;

        // Direction (CrDT @ 0x00f0dee4):
        // 0=Cone+X/None, 1=Cone+Y, 2=Cone+Z, 3=SphereRandom/Outward, 4=Fixed+Y, 5=Fixed+Z, 6/7=ShapeNormal
        let dx = nx, dy = ny, dz = nz;
        if (mp.crDT === 0 || mp.crDT === 1 || mp.crDT === 2) {
            const c1 = Math.cos(mp.ijA1), c2 = Math.cos(mp.ijA2);
            const theta = Math.acos(Math.max(-1, Math.min(1, c1 + (c2 - c1) * rand01())));
            const phi = rand01() * TWO_PI;
            const st = Math.sin(theta), ct = Math.cos(theta);
            if (mp.crDT === 0) { dx = ct; dy = st * Math.sin(phi); dz = st * Math.cos(phi); }
            else if (mp.crDT === 1) { dx = st * Math.sin(phi); dy = ct; dz = st * Math.cos(phi); }
            else { dx = st * Math.cos(phi); dy = st * Math.sin(phi); dz = ct; }
        } else if (mp.crDT === 3) {
            const theta = Math.acos(1 - 2 * rand01());
            const phi = rand01() * TWO_PI;
            const st = Math.sin(theta);
            dx = st * Math.sin(phi); dy = Math.cos(theta); dz = st * Math.cos(phi);
        } else if (mp.crDT === 4) { dx = 0; dy = 1; dz = 0; }
        else if (mp.crDT === 5) { dx = 0; dy = 0; dz = 1; }

        const spd = randRange(mp.msp1, mp.msp2);
        const vx = dx * spd;
        const vy = dy * spd;
        const vz = dz * spd;

        const isLocal = mp.bOPT || mp.bFPL;
        if (isLocal) {
            // SPFXCore::MassItemControl::Initialize @ 0x011035b0: simulate in local space, transform by worldMat at render
            it.x = lx; it.y = ly; it.z = lz;
            it.vx = vx; it.vy = vy; it.vz = vz;
        } else {
            // Transform position and velocity by unit worldMat
            it.x = lx * worldMat[0] + ly * worldMat[4] + lz * worldMat[8] + worldMat[12];
            it.y = lx * worldMat[1] + ly * worldMat[5] + lz * worldMat[9] + worldMat[13];
            it.z = lx * worldMat[2] + ly * worldMat[6] + lz * worldMat[10] + worldMat[14];

            it.vx = vx * worldMat[0] + vy * worldMat[4] + vz * worldMat[8];
            it.vy = vx * worldMat[1] + vy * worldMat[5] + vz * worldMat[9];
            it.vz = vx * worldMat[2] + vy * worldMat[6] + vz * worldMat[10];
        }

        const useParentScl = !isLocal && mp.bLSC;
        const wsX = useParentScl ? (Math.hypot(worldMat[0], worldMat[1], worldMat[2]) || 1) : 1;
        const wsY = useParentScl ? (Math.hypot(worldMat[4], worldMat[5], worldMat[6]) || 1) : 1;
        const wsZ = useParentScl ? (Math.hypot(worldMat[8], worldMat[9], worldMat[10]) || 1) : 1;

        const sx = randRange(mp.siX1, mp.siX2);
        it.sx = sx * wsX;
        it.sy = (mp.bScL ? sx : randRange(mp.siY1, mp.siY2)) * wsY;
        it.sz = (mp.bScL ? sx : randRange(mp.siZ1, mp.siZ2)) * wsZ;

        const vsScaleX = (useParentScl && !mp.bISV) ? wsX : 1;
        const vsScaleY = (useParentScl && !mp.bISV) ? wsY : 1;
        const vsScaleZ = (useParentScl && !mp.bISV) ? wsZ : 1;
        const vsx = randRange(mp.ssX1, mp.ssX2);
        it.vsx = vsx * vsScaleX;
        it.vsy = (mp.bScL ? vsx : randRange(mp.ssY1, mp.ssY2)) * vsScaleY;
        it.vsz = (mp.bScL ? vsx : randRange(mp.ssZ1, mp.ssZ2)) * vsScaleZ;

        it.rz = randRange(mp.riZ1, mp.riZ2);
        it.vrz = randRange(mp.rsZ1, mp.rsZ2);

        const totalCells = mp.tcdu * mp.tcdv;
        it.uvCell = mp.bTAR && totalCells > 1 ? Math.floor(rand01() * totalCells) : 0;
        it.uvTimer = 0;
    }

    update(df, worldMat, killEmission) {
        const mp = this.mp;
        const totalCells = mp.tcdu * mp.tcdv;
        const resistX = Math.pow(mp.mvRX || 1, df);
        const resistY = Math.pow(mp.mvRY || 1, df);
        const resistZ = Math.pow(mp.mvRZ || 1, df);
        const sResX = Math.pow(mp.srX || 1, df);
        const sResY = Math.pow(mp.srY || 1, df);
        const rResZ = Math.pow(mp.rrZ || 1, df);

        const isLocal = mp.bOPT || mp.bFPL;
        const wsX = isLocal ? 1 : (Math.hypot(worldMat[0], worldMat[1], worldMat[2]) || 1);
        const wsY = isLocal ? 1 : (Math.hypot(worldMat[4], worldMat[5], worldMat[6]) || 1);
        const wsZ = isLocal ? 1 : (Math.hypot(worldMat[8], worldMat[9], worldMat[10]) || 1);
        const freqX = (mp.fFrX * 256) / (mp.fArX || 1);
        const freqY = (mp.fFrY * 256) / (mp.fArY || 1);
        const freqZ = (mp.fFrZ * 256) / (mp.fArZ || 1);

        for (let i = 0; i < this.count; i++) {
            const it = this.items[i];
            it.time += df;
            if (it.state === 0) {
                if (!killEmission && it.time >= 0) {
                    this.initItem(it, worldMat);
                }
                continue;
            }
            if (it.state !== 2) continue;

            it.age += df;
            // Matches SPFXCore::MassItemControl::Update_RunImpl<bIfL, bTAK, bORD> (0x01103640..0x01103868):
            // bIfL = infinite particle life (never expires); bORD = respawn particle when age >= life.
            if (!mp.bIfL && it.age >= it.life) {
                if (!killEmission && mp.bORD) {
                    this.initItem(it, worldMat);
                } else {
                    it.state = 3;
                }
                continue;
            }

            it.vx = (it.vx + (mp.mvAX * wsX + mp.ogaX) * df) * resistX;
            it.vy = (it.vy + (mp.mvAY * wsY + mp.ogaY) * df) * resistY;
            it.vz = (it.vz + (mp.mvAZ * wsZ + mp.ogaZ) * df) * resistZ;

            // Exact JP MassItemControl::Update_VectorField<1/2> (0x01103924 / 0x01103ab8)
            if (mp.fTyp === 1 && mp.fInf !== 0) {
                const nx = (freqX * it.x) / wsX + this.noiseOffX;
                const ny = (freqY * it.y) / wsY + this.noiseOffY;
                const nz = (freqZ * it.z) / wsZ + this.noiseOffZ;
                const fx = perlinNoise3(nx, ny + 1, nz + 1);
                const fy = perlinNoise3(nx + 1, ny, nz + 1);
                const fz = perlinNoise3(nx + 1, ny + 1, nz);
                const lenSq = fx * fx + fy * fy + fz * fz;
                if (lenSq > 1e-5) {
                    const k = (mp.fInf / 60) * df / Math.sqrt(lenSq);
                    it.vx += fx * wsX * k;
                    it.vy += fy * wsY * k;
                    it.vz += fz * wsZ * k;
                }
            } else if (mp.fTyp === 2 && mp.fInf !== 0) {
                const s150 = 1 / 150;
                const nx = (it.x * freqX * s150) / wsX + this.noiseOffX;
                const ny = (it.y * freqY * s150) / wsY + this.noiseOffY;
                const nz = (it.z * freqZ * s150) / wsZ + this.noiseOffZ;
                const gx = perlinNoise3(nx + 0.5, ny, nz) - perlinNoise3(nx - 0.5, ny, nz);
                const gy = perlinNoise3(nx, ny + 0.5, nz) - perlinNoise3(nx, ny - 0.5, nz);
                const gz = perlinNoise3(nx, ny, nz + 0.5) - perlinNoise3(nx, ny, nz - 0.5);
                const lenSq = gx * gx + gy * gy + gz * gz;
                if (lenSq > 1e-5) {
                    const k = (mp.fInf / 6000) * df / Math.sqrt(lenSq);
                    it.vx += gx * wsX * k;
                    it.vy += gy * wsY * k;
                    it.vz += gz * wsZ * k;
                }
            }

            it.x += it.vx * df;
            it.y += it.vy * df;
            it.z += it.vz * df;

            it.vsx *= sResX;
            it.vsy *= sResY;
            it.sx = Math.max(0, it.sx + it.vsx * df);
            it.sy = Math.max(0, it.sy + it.vsy * df);

            it.vrz *= rResZ;
            it.rz += it.vrz * df;

            if (mp.tcai > 0 && totalCells > 1) {
                it.uvTimer += df;
                const adv = Math.floor(it.uvTimer / mp.tcai);
                if (adv > 0) {
                    it.uvTimer -= adv * mp.tcai;
                    if (mp.bTAO) it.uvCell = Math.min(totalCells - 1, it.uvCell + adv);
                    else it.uvCell = (it.uvCell + adv) % totalCells;
                }
            }
        }
    }

    evalColor(age, life, out) {
        const mp = this.mp;
        const effAge = (life > 0 && mp.life > 0) ? age * (mp.life / life) : age;
        const f = mp.coF;
        let i = 0;
        if (effAge <= f[0]) {
            out[0] = mp.coR[0]; out[1] = mp.coG[0]; out[2] = mp.coB[0]; out[3] = mp.coA[0];
            return;
        }
        if (effAge >= f[3]) {
            out[0] = mp.coR[3]; out[1] = mp.coG[3]; out[2] = mp.coB[3]; out[3] = mp.coA[3];
            return;
        }
        if (effAge >= f[2]) i = 2;
        else if (effAge >= f[1]) i = 1;
        const span = f[i + 1] - f[i];
        const u = span > 1e-5 ? (effAge - f[i]) / span : 0;
        out[0] = mp.coR[i] + (mp.coR[i + 1] - mp.coR[i]) * u;
        out[1] = mp.coG[i] + (mp.coG[i + 1] - mp.coG[i]) * u;
        out[2] = mp.coB[i] + (mp.coB[i + 1] - mp.coB[i]) * u;
        out[3] = mp.coA[i] + (mp.coA[i + 1] - mp.coA[i]) * u;
    }

    evalPalOffset(age) {
        const mp = this.mp;
        if (mp.poTE <= mp.poTB) return mp.poVB;
        const u = Math.max(0, Math.min(1, (age - mp.poTB) / (mp.poTE - mp.poTB)));
        return mp.poVB + (mp.poBE - mp.poVB) * u;
    }
}

// --- Particle Render Batch (PIXI.Mesh per Particle definition on a UnitInstance) ---

class ParticleRenderBatch {
    constructor(ptcl, textures, pkgModels) {
        this.ptcl = ptcl;
        this.textures = textures;
        this.meshData = ptcl.type === 13
            ? ptcl.builtInModel
            : (ptcl.type === 2 && pkgModels ? (pkgModels[ptcl.modelIdx || 0] || null) : null);
        const isModelMesh = (ptcl.type === 13 || ptcl.type === 2) && this.meshData?.vertices && this.meshData?.indices;
        const isSimple4Quad = ptcl.type === 11 && ptcl.simple && (ptcl.simple.uvT === 1 || ptcl.simple.uvT === 2);
        const isRing = ptcl.type === 6 && ptcl.ring;
        const ringSegs = isRing ? Math.max(3, ptcl.ring.ptCn || 16) : 0;
        const ringRows = isRing ? (ptcl.ring.bECE ? 3 : 2) : 0;
        this.maxVerts = ptcl.type === 12
            ? Math.max(4, (ptcl.mass?.crCt || 1) * 4)
            : (isModelMesh
                ? this.meshData.vertices.length / 9
                : (isRing
                    ? (ringSegs + 1) * ringRows
                    : (ptcl.type === 7 || ptcl.type === 8
                        ? Math.max(4, (ptcl.polyline?.ptCn || 8) * 2)
                        : (isSimple4Quad ? 16 : 4))));
        this.maxIndices = ptcl.type === 12
            ? Math.max(6, (ptcl.mass?.crCt || 1) * 6)
            : (isModelMesh
                ? this.meshData.indices.length
                : (isRing
                    ? ringSegs * (ringRows - 1) * 6
                    : (ptcl.type === 7 || ptcl.type === 8
                        ? Math.max(6, ((ptcl.polyline?.ptCn || 8) - 1) * 6)
                        : (isSimple4Quad ? 24 : 6))));

        this.posArr = new Float32Array(this.maxVerts * 2);
        this.uvArr = new Float32Array(this.maxVerts * 2);
        this.uv12Arr = new Float32Array(this.maxVerts * 4);
        this.uv34Arr = new Float32Array(this.maxVerts * 4);
        this.uv5Arr = new Float32Array(this.maxVerts * 2);
        this.colArr = new Float32Array(this.maxVerts * 4);
        this.idxArr = new Uint16Array(this.maxIndices);

        // Pre-populate quad indices for Quad / Simple / Mass
        if (isModelMesh) {
            this.idxArr.set(this.meshData.indices);
        } else if (isRing) {
            let ii = 0;
            for (let s = 0; s < ringSegs; s++) {
                for (let r = 0; r < ringRows - 1; r++) {
                    const v0 = s * ringRows + r;
                    const v1 = v0 + 1;
                    const v2 = (s + 1) * ringRows + r;
                    const v3 = v2 + 1;
                    this.idxArr[ii++] = v0; this.idxArr[ii++] = v1; this.idxArr[ii++] = v2;
                    this.idxArr[ii++] = v1; this.idxArr[ii++] = v3; this.idxArr[ii++] = v2;
                }
            }
        } else if (ptcl.type === 7 || ptcl.type === 8) {
            const segs = (this.maxVerts >> 1) - 1;
            for (let i = 0; i < segs; i++) {
                const v = i * 2;
                const ii = i * 6;
                this.idxArr[ii] = v; this.idxArr[ii + 1] = v + 1; this.idxArr[ii + 2] = v + 2;
                this.idxArr[ii + 3] = v + 1; this.idxArr[ii + 4] = v + 3; this.idxArr[ii + 5] = v + 2;
            }
        } else {
            const quads = this.maxVerts >> 2;
            for (let q = 0; q < quads; q++) {
                const v = q * 4;
                const ii = q * 6;
                this.idxArr[ii] = v; this.idxArr[ii + 1] = v + 1; this.idxArr[ii + 2] = v + 2;
                this.idxArr[ii + 3] = v + 1; this.idxArr[ii + 4] = v + 3; this.idxArr[ii + 5] = v + 2;
            }
        }

        this.geometry = new PIXI.Geometry()
            .addAttribute('aVertexPosition', this.posArr, 2)
            .addAttribute('aTextureCoord', this.uvArr, 2)
            .addAttribute('aUv12', this.uv12Arr, 4)
            .addAttribute('aUv34', this.uv34Arr, 4)
            .addAttribute('aUv5', this.uv5Arr, 2)
            .addAttribute('aColor', this.colArr, 4)
            .addIndex(this.idxArr);

        this.uniforms = {
            uTex1: PIXI.Texture.WHITE,
            uTex2: PIXI.Texture.WHITE,
            uTex3: PIXI.Texture.WHITE,
            uTexPal: PIXI.Texture.WHITE,
            uTexDist: PIXI.Texture.WHITE,
            uUv1: new Float32Array([1, 1, 0, 0]),
            uUv2: new Float32Array([1, 1, 0, 0]),
            uUv3: new Float32Array([1, 1, 0, 0]),
            uUvDist: new Float32Array([1, 1, 0, 0]),
            uUvDistMask: new Float32Array([1, 1, 0, 0]),
            uUvRot: new Float32Array([0, 0, 0, 0]),
            uUvDistMaskRot: 0,
            uAtlas0: new Float32Array([0, 0, 1, 1]),
            uPalOffset: 0,
            uDistPow: 0,
            uModColor: new Float32Array([1, 1, 1, 1]),
        };

        const program = getSpfxProgram(ptcl);
        this.shader = new PIXI.Shader(program, this.uniforms);
        this.state = getPixiState(ptcl.dMod, ptcl.dFac, isModelMesh);
        this.mesh = new PIXI.Mesh(this.geometry, this.shader, this.state);
        this.mesh.zIndex = ptcl.dPri || 0;
        this.mesh.visible = false;

        // Per-instance curve randoms
        this.dwSzRand = initAxis3Rand(ptcl.dwSz);
        this.dwPsRand = initAxis3Rand(ptcl.dwPs);
        this.dwRtRand = initAxis3Rand(ptcl.dwRt);
        this.dwClRand = initColorRand(ptcl.dwCl);
        this.c1Rand = initParamRand(ptcl.tCo1?.txNo);
        this.c2Rand = initParamRand(ptcl.tCo2?.txNo);
        this.c3Rand = initParamRand(ptcl.tCo3?.txNo);
        this.palTxRand = initParamRand(ptcl.tPlt?.txNo);
        this.palOffRand = initParamRand(ptcl.tPlt?.offs);
        this.dstTxRand = initParamRand(ptcl.tDs1?.txNo);
        this.dstPowRand = initParamRand(ptcl.tDs1?.pow);
        this.uvRands = ptcl.uvSets.map((u) => ({
            scl: initAxis2Rand(u.scl),
            scr: initAxis2Rand(u.scr),
            rot: initParamRand(u.rot),
        }));

        this.massSim = ptcl.type === 12 && ptcl.mass ? new MassParticleSim(ptcl.mass, pkgModels) : null;
        if (isRing) {
            const rg = ptcl.ring;
            this.ringRands = {
                rad: initParamRand(rg.rad), wid: initParamRand(rg.wid), widI: initParamRand(rg.widI), widO: initParamRand(rg.widO),
                hei: initParamRand(rg.hei), heiI: initParamRand(rg.heiI), heiO: initParamRand(rg.heiO),
                colC: initColorRand(rg.colC), colI: initColorRand(rg.colI), colO: initColorRand(rg.colO),
            };
        }
        if (this.meshData?.falloff) {
            const fo = this.meshData.falloff;
            this.foRands = {
                colB: initColorRand(fo.colB), colE: initColorRand(fo.colE),
                coeff: initParamRand(fo.coeff), offset: initParamRand(fo.offset),
                dir: initAxis3Rand(fo.dir),
            };
        }
        this.atlasStartOffset = (ptcl.quad?.bAt1 && ptcl.quad?.atRS) ? Math.floor(rand01() * (ptcl.quad.atE1 || 1)) : 0;
        this.trailHistory = (ptcl.type === 7 || ptcl.type === 8) ? [] : null;
        if (ptcl.polyline) {
            const pl = ptcl.polyline;
            this.polyS = [randRange(pl.tsXA, pl.tsXB), randRange(pl.tsYA, pl.tsYB), randRange(pl.tsZA, pl.tsZB)];
            this.polyC = [randRange(pl.tcXA, pl.tcXB), randRange(pl.tcYA, pl.tcYB), randRange(pl.tcZA, pl.tcZB)];
            this.polyG = [randRange(pl.tgXA, pl.tgXB), randRange(pl.tgYA, pl.tgYB), randRange(pl.tgZA, pl.tgZB)];
        }
    }

    syncUniforms(frame, normTime, modRgba) {
        const ptcl = this.ptcl;
        const u = this.uniforms;
        u.uTex1 = pickTexFromSlot(ptcl.tCo1, this.textures, frame, normTime, this.c1Rand);
        u.uTex2 = pickTexFromSlot(ptcl.tCo2, this.textures, frame, normTime, this.c2Rand);
        u.uTex3 = pickTexFromSlot(ptcl.tCo3, this.textures, frame, normTime, this.c3Rand);
        u.uTexPal = pickTexFromSlot(ptcl.tPlt, this.textures, frame, normTime, this.palTxRand);
        u.uTexDist = pickTexFromSlot(ptcl.tDs1, this.textures, frame, normTime, this.dstTxRand);

        const tmpS = [1, 1];
        const tmpT = [0, 0];
        const fillUv = (uvIdx, target, rotIdx) => {
            const set = ptcl.uvSets[uvIdx];
            if (!set) { target[0] = 1; target[1] = 1; target[2] = 0; target[3] = 0; u.uUvRot[rotIdx] = 0; return; }
            const r = this.uvRands[uvIdx];
            evalAxis2(set.scl, frame, normTime, r.scl, tmpS, 1);
            evalAxis2(set.scr, frame, normTime, r.scr, tmpT, 0);
            target[0] = tmpS[0] || 1;
            target[1] = tmpS[1] || 1;
            target[2] = tmpT[0];
            target[3] = tmpT[1];
            u.uUvRot[rotIdx] = evalParam(set.rot, frame, normTime, r.rot);
        };
        if (ptcl.tCo1?.enable) fillUv(ptcl.tCo1.uvC, u.uUv1, 0);
        if (ptcl.tCo2?.enable) fillUv(ptcl.tCo2.uvC, u.uUv2, 1);
        if (ptcl.tCo3?.enable) fillUv(ptcl.tCo3.uvC, u.uUv3, 2);
        if (ptcl.tDs1?.enable) {
            fillUv(ptcl.tDs1.uvSt, u.uUvDist, 3);
            if (ptcl.tDs1.mask) {
                const set = ptcl.uvSets[ptcl.tDs1.uvSM];
                if (set) {
                    const r = this.uvRands[ptcl.tDs1.uvSM];
                    evalAxis2(set.scl, frame, normTime, r.scl, tmpS, 1);
                    evalAxis2(set.scr, frame, normTime, r.scr, tmpT, 0);
                    u.uUvDistMask[0] = tmpS[0] || 1;
                    u.uUvDistMask[1] = tmpS[1] || 1;
                    u.uUvDistMask[2] = tmpT[0];
                    u.uUvDistMask[3] = tmpT[1];
                    u.uUvDistMaskRot = evalParam(set.rot, frame, normTime, r.rot);
                } else {
                    u.uUvDistMask[0] = 1; u.uUvDistMask[1] = 1; u.uUvDistMask[2] = 0; u.uUvDistMask[3] = 0;
                    u.uUvDistMaskRot = 0;
                }
            }
            u.uDistPow = evalParam(ptcl.tDs1.pow, frame, normTime, this.dstPowRand);
        }
        if (ptcl.tPlt?.enable) {
            u.uPalOffset = evalParam(ptcl.tPlt.offs, frame, normTime, this.palOffRand);
        }
        u.uModColor[0] = modRgba[0];
        u.uModColor[1] = modRgba[1];
        u.uModColor[2] = modRgba[2];
        u.uModColor[3] = modRgba[3];
    }

    updateAndBuild(df, frame, normTime, worldMat, unitColor, modRgba, killEmission) {
        const ptcl = this.ptcl;
        this.syncUniforms(frame, normTime, modRgba);

        const dwSz = [1, 1, 1];
        const dwPs = [0, 0, 0];
        const dwRt = [0, 0, 0];
        const dwCl = [1, 1, 1, 1];
        if (ptcl.dwSz) evalAxis3(ptcl.dwSz, frame, normTime, this.dwSzRand, dwSz, 1);
        if (ptcl.dwPs) evalAxis3(ptcl.dwPs, frame, normTime, this.dwPsRand, dwPs, 0);
        if (ptcl.dwRt) evalAxis3(ptcl.dwRt, frame, normTime, this.dwRtRand, dwRt, 0);
        if (ptcl.dwCl) evalColorCurve(ptcl.dwCl, frame, normTime, this.dwClRand, dwCl);

        const cr = unitColor[0] * dwCl[0];
        const cg = unitColor[1] * dwCl[1];
        const cb = unitColor[2] * dwCl[2];
        const ca = unitColor[3] * dwCl[3];

        let activeIndices = 0;

        if (ptcl.type === 12 && this.massSim) {
            this.massSim.update(df, worldMat, killEmission);
            const mp = ptcl.mass;
            const isLocal = mp.bOPT || mp.bFPL;
            const localSclX = isLocal ? (Math.hypot(worldMat[0], worldMat[1], worldMat[2]) || 1) : 1;
            const localSclY = isLocal ? (Math.hypot(worldMat[4], worldMat[5], worldMat[6]) || 1) : 1;
            const pCol = [1, 1, 1, 1];
            const invU = 1 / mp.tcdu;
            const invV = 1 / mp.tcdv;
            let qIdx = 0;
            for (let i = 0; i < this.massSim.count; i++) {
                const it = this.massSim.items[i];
                if (it.state !== 2) continue;
                this.massSim.evalColor(it.age, it.life, pCol);
                const r = cr * pCol[0], g = cg * pCol[1], b = cb * pCol[2], a = ca * pCol[3];
                if (a <= 0.002) continue;

                const palOff = this.massSim.evalPalOffset(it.age);
                const hw = mp.bszX * 0.5 * it.sx * localSclX * dwSz[0] * PX_PER_UNIT;
                const hh = mp.bszY * 0.5 * it.sy * localSclY * dwSz[1] * PX_PER_UNIT;
                if (hw <= 0.01 && hh <= 0.01) continue;

                let pxW, pyW;
                if (isLocal) {
                    const lx = it.x * dwSz[0] + dwPs[0], ly = it.y * dwSz[1] + dwPs[1], lz = it.z * dwSz[2] + dwPs[2];
                    pxW = lx * worldMat[0] + ly * worldMat[4] + lz * worldMat[8] + worldMat[12];
                    pyW = lx * worldMat[1] + ly * worldMat[5] + lz * worldMat[9] + worldMat[13];
                } else {
                    pxW = it.x + dwPs[0];
                    pyW = it.y + dwPs[1];
                }
                const cx = pxW * PX_PER_UNIT;
                const cy = -pyW * PX_PER_UNIT;
                const cosR = Math.cos(-it.rz), sinR = Math.sin(-it.rz);
                const ox = mp.bpoX * hw * 2;
                const oy = -mp.bpoY * hh * 2;

                const lx0 = ox - hw, lx1 = ox + hw;
                const ly0 = oy - hh, ly1 = oy + hh;

                const col = it.uvCell % mp.tcdu;
                const row = Math.floor(it.uvCell / mp.tcdu) % mp.tcdv;
                let u0 = col * invU, u1 = (col + 1) * invU;
                let v0 = row * invV, v1 = (row + 1) * invV;
                if (it.flipU) { const t = u0; u0 = u1; u1 = t; }
                if (it.flipV) { const t = v0; v0 = v1; v1 = t; }

                const vi = qIdx * 4;
                const p2 = vi * 2;
                const c4 = vi * 4;
                this.posArr[p2]     = cx + lx0 * cosR - ly0 * sinR;
                this.posArr[p2 + 1] = cy + lx0 * sinR + ly0 * cosR;
                this.posArr[p2 + 2] = cx + lx1 * cosR - ly0 * sinR;
                this.posArr[p2 + 3] = cy + lx1 * sinR + ly0 * cosR;
                this.posArr[p2 + 4] = cx + lx0 * cosR - ly1 * sinR;
                this.posArr[p2 + 5] = cy + lx0 * sinR + ly1 * cosR;
                this.posArr[p2 + 6] = cx + lx1 * cosR - ly1 * sinR;
                this.posArr[p2 + 7] = cy + lx1 * sinR + ly1 * cosR;

                this.uvArr[p2] = u0; this.uvArr[p2 + 1] = v0;
                this.uvArr[p2 + 2] = u1; this.uvArr[p2 + 3] = v0;
                this.uvArr[p2 + 4] = u0; this.uvArr[p2 + 5] = v1;
                this.uvArr[p2 + 6] = u1; this.uvArr[p2 + 7] = v1;

                for (let k = 0; k < 4; k++) {
                    this.uv5Arr[(vi + k) * 2]     = palOff;
                    this.uv5Arr[(vi + k) * 2 + 1] = 0;
                    this.colArr[c4 + k * 4]     = r;
                    this.colArr[c4 + k * 4 + 1] = g;
                    this.colArr[c4 + k * 4 + 2] = b;
                    this.colArr[c4 + k * 4 + 3] = a;
                }
                qIdx++;
            }
            activeIndices = qIdx * 6;
        } else if (ptcl.type === 4 && ptcl.quad) {
            const q = ptcl.quad;
            if (ca > 0.002) {
                const hw = q.sizX * dwSz[0];
                const hh = q.sizY * dwSz[1];
                const px = -2.0 * q.sizX * q.pvtX * dwSz[0] + dwPs[0];
                const py = 2.0 * q.sizY * q.pvtY * dwSz[1] + dwPs[1];
                const pz = q.pvtZ + dwPs[2];

                let u0 = 0, u1 = 1, v0 = 0, v1 = 1;
                if (q.bAt1 && (q.atU1 > 1 || q.atV1 > 1)) {
                    const total = Math.max(1, q.atE1 || (q.atU1 * q.atV1));
                    let cell = Math.floor(frame / q.atI1) + this.atlasStartOffset;
                    cell = q.atLO ? Math.min(total - 1, cell) : (cell % total);
                    const col = cell % q.atU1;
                    const row = Math.floor(cell / q.atU1) % q.atV1;
                    u0 = col / q.atU1; u1 = (col + 1) / q.atU1;
                    v0 = row / q.atV1; v1 = (row + 1) / q.atV1;
                }
                this.uniforms.uAtlas0[0] = u0;
                this.uniforms.uAtlas0[1] = v0;
                this.uniforms.uAtlas0[2] = u1 - u0;
                this.uniforms.uAtlas0[3] = v1 - v0;

                // Local corners (in SparkGear Y-up units)
                const corners = [
                    [px - hw, py + hh, pz],
                    [px + hw, py + hh, pz],
                    [px - hw, py - hh, pz],
                    [px + hw, py - hh, pz],
                ];
                // Apply optional DwRt
                let m = worldMat;
                if (dwRt[0] !== 0 || dwRt[1] !== 0 || dwRt[2] !== 0) {
                    const rMat = new Float32Array(16);
                    buildRotMat(dwRt[0], dwRt[1], dwRt[2], 4, rMat);
                    m = new Float32Array(16);
                    mat4Mul(rMat, worldMat, m);
                }

                for (let k = 0; k < 4; k++) {
                    const lx = corners[k][0], ly = corners[k][1], lz = corners[k][2];
                    let wx, wy;
                    if (ptcl.bill === 1) {
                        // Camera billboard: extract scale magnitudes + world position
                        const sx = Math.hypot(m[0], m[1], m[2]);
                        const sy = Math.hypot(m[4], m[5], m[6]);
                        wx = m[12] + lx * sx;
                        wy = m[13] + ly * sy;
                    } else {
                        wx = lx * m[0] + ly * m[4] + lz * m[8] + m[12];
                        wy = lx * m[1] + ly * m[5] + lz * m[9] + m[13];
                    }
                    this.posArr[k * 2]     = wx * PX_PER_UNIT;
                    this.posArr[k * 2 + 1] = -wy * PX_PER_UNIT;
                    this.colArr[k * 4] = cr; this.colArr[k * 4 + 1] = cg;
                    this.colArr[k * 4 + 2] = cb; this.colArr[k * 4 + 3] = ca;
                }
                // DFac face culling for non-billboard 3D-rotated quads (0=show front, 1=show back, 2=both)
                // Cross product of (v1 - v0) x (v2 - v0) in PIXI Y-down space: >0 = front face, <0 = back face
                let culled = false;
                if (ptcl.bill !== 1 && (ptcl.dFac === 0 || ptcl.dFac === 1)) {
                    const e1x = this.posArr[2] - this.posArr[0];
                    const e1y = this.posArr[3] - this.posArr[1];
                    const e2x = this.posArr[4] - this.posArr[0];
                    const e2y = this.posArr[5] - this.posArr[1];
                    const cross = e1x * e2y - e1y * e2x;
                    if ((ptcl.dFac === 0 && cross <= 0) || (ptcl.dFac === 1 && cross >= 0)) {
                        culled = true;
                    }
                }
                if (!culled) {
                    this.uvArr[0] = 0; this.uvArr[1] = 0;
                    this.uvArr[2] = 1; this.uvArr[3] = 0;
                    this.uvArr[4] = 0; this.uvArr[5] = 1;
                    this.uvArr[6] = 1; this.uvArr[7] = 1;
                    activeIndices = 6;
                }
            }
        } else if (ptcl.type === 11 && ptcl.simple) {
            const sp = ptcl.simple;
            if (ca > 0.002) {
                const hw = sp.sizX * 0.5 * dwSz[0];
                const hh = sp.sizY * 0.5 * dwSz[1];
                const px = sp.pivX * sp.sizX * dwSz[0] + dwPs[0];
                const py = sp.pivY * sp.sizY * dwSz[1] + dwPs[1];
                const total = sp.divU * sp.divV;
                const cell = total > 1 ? (Math.floor(frame / sp.anmI) % total) : 0;
                const col = cell % sp.divU;
                const row = Math.floor(cell / sp.divU);
                const u0 = col / sp.divU, u1 = (col + 1) / sp.divU;
                const v0 = row / sp.divV, v1 = (row + 1) / sp.divV;
                this.uniforms.uAtlas0[0] = u0;
                this.uniforms.uAtlas0[1] = v0;
                this.uniforms.uAtlas0[2] = u1 - u0;
                this.uniforms.uAtlas0[3] = v1 - v0;

                const xL = px - hw, xC = px, xR = px + hw;
                const yT = py + hh, yC = py, yB = py - hh;
                // SPFXCore::SimpleParticleUnit CreateVertex_Plane/Windmill/Mirror (0x0110181c / 0x01101ab8 / 0x01102384)
                let vtx;
                if (sp.uvT === 1) {
                    // Windmill: 4 quads rotated 90 deg CW around center (xC, yC) where UV=(1,1)
                    vtx = [
                        xL, yT, 0, 0,  xC, yT, 1, 0,  xL, yC, 0, 1,  xC, yC, 1, 1,
                        xC, yT, 0, 1,  xR, yT, 0, 0,  xC, yC, 1, 1,  xR, yC, 1, 0,
                        xC, yC, 1, 1,  xR, yC, 0, 1,  xC, yB, 1, 0,  xR, yB, 0, 0,
                        xL, yC, 1, 0,  xC, yC, 1, 1,  xL, yB, 0, 0,  xC, yB, 0, 1,
                    ];
                } else if (sp.uvT === 2) {
                    // Mirror: 4 quadrants mirrored across xC and yC; outer corners=(0,0), center=(1,1)
                    vtx = [
                        xL, yT, 0, 0,  xC, yT, 1, 0,  xL, yC, 0, 1,  xC, yC, 1, 1,
                        xC, yT, 1, 0,  xR, yT, 0, 0,  xC, yC, 1, 1,  xR, yC, 0, 1,
                        xL, yC, 0, 1,  xC, yC, 1, 1,  xL, yB, 0, 0,  xC, yB, 1, 0,
                        xC, yC, 1, 1,  xR, yC, 0, 1,  xC, yB, 1, 0,  xR, yB, 0, 0,
                    ];
                } else {
                    vtx = [
                        xL, yT, 0, 0,  xR, yT, 1, 0,  xL, yB, 0, 1,  xR, yB, 1, 1,
                    ];
                }
                const vCount = vtx.length >> 2;
                let m = worldMat;
                if (dwRt[0] !== 0 || dwRt[1] !== 0 || dwRt[2] !== 0) {
                    const rMat = new Float32Array(16);
                    buildRotMat(dwRt[0], dwRt[1], dwRt[2], 4, rMat);
                    m = new Float32Array(16);
                    mat4Mul(rMat, worldMat, m);
                }
                for (let k = 0; k < vCount; k++) {
                    const lx = vtx[k * 4], ly = vtx[k * 4 + 1];
                    const wx = lx * m[0] + ly * m[4] + m[12];
                    const wy = lx * m[1] + ly * m[5] + m[13];
                    this.posArr[k * 2]     = wx * PX_PER_UNIT;
                    this.posArr[k * 2 + 1] = -wy * PX_PER_UNIT;
                    this.uvArr[k * 2]      = vtx[k * 4 + 2];
                    this.uvArr[k * 2 + 1]  = vtx[k * 4 + 3];
                    this.colArr[k * 4] = cr; this.colArr[k * 4 + 1] = cg;
                    this.colArr[k * 4 + 2] = cb; this.colArr[k * 4 + 3] = ca;
                }
                activeIndices = (vCount >> 2) * 6;
            }
        } else if (ptcl.type === 6 && ptcl.ring && this.ringRands) {
            // RingParticle (PrV2 = 6, e.g. Tsukasa Amane)
            const rg = ptcl.ring;
            const rr = this.ringRands;
            if (ca > 0.002) {
                const segs = Math.max(3, rg.ptCn || 16);
                const rad = evalParam(rg.rad, frame, normTime, rr.rad);
                const wid = evalParam(rg.wid, frame, normTime, rr.wid);
                const hei = evalParam(rg.hei, frame, normTime, rr.hei);
                const colC = [1, 1, 1, 1], colI = [1, 1, 1, 1], colO = [1, 1, 1, 1];
                if (rg.colC) evalColorCurve(rg.colC, frame, normTime, rr.colC, colC);
                if (rg.colI) evalColorCurve(rg.colI, frame, normTime, rr.colI, colI);
                if (rg.colO) evalColorCurve(rg.colO, frame, normTime, rr.colO, colO);

                let m = worldMat;
                if (dwRt[0] !== 0 || dwRt[1] !== 0 || dwRt[2] !== 0) {
                    const rMat = new Float32Array(16);
                    buildRotMat(dwRt[0], dwRt[1], dwRt[2], 4, rMat);
                    m = new Float32Array(16);
                    mat4Mul(rMat, worldMat, m);
                }

                const rows = rg.bECE ? 3 : 2;
                let rVals, zVals, cVals, vVals;
                if (rg.bECE) {
                    const widI = evalParam(rg.widI, frame, normTime, rr.widI);
                    const widO = evalParam(rg.widO, frame, normTime, rr.widO);
                    const heiI = evalParam(rg.heiI, frame, normTime, rr.heiI);
                    const heiO = evalParam(rg.heiO, frame, normTime, rr.heiO);
                    rVals = [Math.max(0, rad - wid * 0.5 - widI), rad, rad + wid * 0.5 + widO];
                    zVals = [heiI, hei, heiO];
                    cVals = [colI, colC, colO];
                    vVals = [0, 0.5, 1];
                } else {
                    rVals = [Math.max(0, rad - wid * 0.5), rad + wid * 0.5];
                    zVals = [-hei * 0.5, hei * 0.5];
                    cVals = [colI, colO];
                    vVals = [0, 1];
                }

                // RingParticle lies in local XY plane (radius in XY, height along Z) before dwRt/worldMat
                let vi = 0;
                for (let s = 0; s <= segs; s++) {
                    const u = s / segs;
                    const ang = u * TWO_PI;
                    const caA = Math.cos(ang), saA = Math.sin(ang);
                    for (let r = 0; r < rows; r++) {
                        const lx = (caA * rVals[r]) * dwSz[0] + dwPs[0];
                        const ly = (saA * rVals[r]) * dwSz[1] + dwPs[1];
                        const lz = zVals[r] * dwSz[2] + dwPs[2];
                        const wx = lx * m[0] + ly * m[4] + lz * m[8] + m[12];
                        const wy = lx * m[1] + ly * m[5] + lz * m[9] + m[13];
                        this.posArr[vi * 2]     = wx * PX_PER_UNIT;
                        this.posArr[vi * 2 + 1] = -wy * PX_PER_UNIT;
                        this.uvArr[vi * 2]      = rg.bTcR ? vVals[r] : u;
                        this.uvArr[vi * 2 + 1]  = rg.bTcR ? u : vVals[r];
                        const rc = cVals[r];
                        this.colArr[vi * 4]     = cr * rc[0];
                        this.colArr[vi * 4 + 1] = cg * rc[1];
                        this.colArr[vi * 4 + 2] = cb * rc[2];
                        this.colArr[vi * 4 + 3] = ca * rc[3];
                        vi++;
                    }
                }
                activeIndices = segs * (rows - 1) * 6;
            }
        } else if ((ptcl.type === 13 || ptcl.type === 2) && this.meshData?.vertices && this.meshData?.indices) {
            if (ca > 0.002) {
                const verts = this.meshData.vertices;
                const norms = this.meshData.normals;
                const fo = this.meshData.falloff;
                const bUv1 = this.meshData.uv1;
                const bUv2 = this.meshData.uv2;
                const bUv3 = this.meshData.uv3;
                const bUv4 = this.meshData.uv4;
                const bUv5 = this.meshData.uv5;
                const vCount = verts.length / 9;
                let m = worldMat;
                if (dwRt[0] !== 0 || dwRt[1] !== 0 || dwRt[2] !== 0) {
                    const rMat = new Float32Array(16);
                    buildRotMat(dwRt[0], dwRt[1], dwRt[2], 4, rMat);
                    m = new Float32Array(16);
                    mat4Mul(rMat, worldMat, m);
                }
                // Precompute Fresnel/Falloff parameters (BuiltInModelParticleUnit::ExecuteDraw @ 0x00faedbc)
                let foActive = false;
                let foCB, foCE, foCoeff = 1, foOff = 0, foDirX = 0, foDirY = 0, foDirZ = 1, foInvert = false;
                if (fo && norms && this.foRands) {
                    foActive = true;
                    foCB = [1, 1, 1, 1]; foCE = [1, 1, 1, 1];
                    if (fo.colB) evalColorCurve(fo.colB, frame, normTime, this.foRands.colB, foCB);
                    if (fo.colE) evalColorCurve(fo.colE, frame, normTime, this.foRands.colE, foCE);
                    if (fo.coeff) foCoeff = evalParam(fo.coeff, frame, normTime, this.foRands.coeff);
                    if (fo.offset) foOff = evalParam(fo.offset, frame, normTime, this.foRands.offset);
                    foInvert = (fo.type === 2 || fo.type === 4);
                    if ((fo.type === 3 || fo.type === 4) && fo.dir) {
                        const fd = [0, 0, 0];
                        evalAxis3(fo.dir, frame, normTime, this.foRands.dir, fd, 0);
                        const sx = Math.sin(fd[0]), cx = Math.cos(fd[0]);
                        const sy = Math.sin(fd[1]), cy = Math.cos(fd[1]);
                        const sz = Math.sin(fd[2]), cz = Math.cos(fd[2]);
                        const vx = -(sz * sx + cz * cx * sy);
                        const vy = cz * sx - sz * cx * sy;
                        const vz = -cx * cy;
                        const tx = vx * m[0] + vy * m[4] + vz * m[8];
                        const ty = vx * m[1] + vy * m[5] + vz * m[9];
                        const tz = vx * m[2] + vy * m[6] + vz * m[10];
                        const tl = Math.hypot(tx, ty, tz) || 1;
                        foDirX = tx / tl; foDirY = ty / tl; foDirZ = tz / tl;
                    }
                }
                for (let i = 0; i < vCount; i++) {
                    const vi = i * 9;
                    const lx = verts[vi] * dwSz[0] + dwPs[0];
                    const ly = verts[vi + 1] * dwSz[1] + dwPs[1];
                    const lz = verts[vi + 2] * dwSz[2] + dwPs[2];
                    const wx = lx * m[0] + ly * m[4] + lz * m[8] + m[12];
                    const wy = lx * m[1] + ly * m[5] + lz * m[9] + m[13];
                    const u0 = verts[vi + 3], v0 = verts[vi + 4];
                    this.posArr[i * 2]     = wx * PX_PER_UNIT;
                    this.posArr[i * 2 + 1] = -wy * PX_PER_UNIT;
                    this.uvArr[i * 2]      = u0;
                    this.uvArr[i * 2 + 1]  = v0;
                    this.uv12Arr[i * 4]     = bUv1 ? bUv1[i * 2] : u0;
                    this.uv12Arr[i * 4 + 1] = bUv1 ? bUv1[i * 2 + 1] : v0;
                    this.uv12Arr[i * 4 + 2] = bUv2 ? bUv2[i * 2] : u0;
                    this.uv12Arr[i * 4 + 3] = bUv2 ? bUv2[i * 2 + 1] : v0;
                    this.uv34Arr[i * 4]     = bUv3 ? bUv3[i * 2] : u0;
                    this.uv34Arr[i * 4 + 1] = bUv3 ? bUv3[i * 2 + 1] : v0;
                    this.uv34Arr[i * 4 + 2] = bUv4 ? bUv4[i * 2] : u0;
                    this.uv34Arr[i * 4 + 3] = bUv4 ? bUv4[i * 2 + 1] : v0;
                    this.uv5Arr[i * 2]      = bUv5 ? bUv5[i * 2] : u0;
                    this.uv5Arr[i * 2 + 1]  = bUv5 ? bUv5[i * 2 + 1] : v0;
                    let fr = 1, fg = 1, fb = 1, fa = 1;
                    if (foActive) {
                        const nx = norms[i * 3], ny = norms[i * 3 + 1], nz = norms[i * 3 + 2];
                        const wnx = nx * m[0] + ny * m[4] + nz * m[8];
                        const wny = nx * m[1] + ny * m[5] + nz * m[9];
                        const wnz = nx * m[2] + ny * m[6] + nz * m[10];
                        const nl = Math.hypot(wnx, wny, wnz) || 1;
                        let dotVal = Math.abs((wnx * foDirX + wny * foDirY + wnz * foDirZ) / nl);
                        if (foInvert) dotVal = 1 - dotVal;
                        const rate = Math.max(0, Math.min(1, Math.pow(dotVal, foCoeff) + foOff));
                        fr = foCB[0] + (foCE[0] - foCB[0]) * rate;
                        fg = foCB[1] + (foCE[1] - foCB[1]) * rate;
                        fb = foCB[2] + (foCE[2] - foCB[2]) * rate;
                        fa = foCB[3] + (foCE[3] - foCB[3]) * rate;
                    }
                    this.colArr[i * 4]     = cr * verts[vi + 5] * fr;
                    this.colArr[i * 4 + 1] = cg * verts[vi + 6] * fg;
                    this.colArr[i * 4 + 2] = cb * verts[vi + 7] * fb;
                    this.colArr[i * 4 + 3] = ca * verts[vi + 8] * fa;
                }
                activeIndices = this.meshData.indices.length;
            }
        } else if ((ptcl.type === 7 || ptcl.type === 8) && ptcl.polyline && this.trailHistory) {
            const pl = ptcl.polyline;
            const maxPts = pl.ptCn || 8;
            let pts = null;
            if (ptcl.type === 7 && (pl.polyType === 5 || pl.polyType === 0)) {
                // OnThunder (polyType=5) / OnAxis (polyType=0): local-space Bezier/arc ribbon transformed by worldMat
                const len = evalParam(pl.len, frame, normTime, 0) || 1.0;
                const halfL = len * 0.5;
                const ax = pl.axis === 1 ? [0, halfL, 0] : (pl.axis === 2 ? [0, 0, halfL] : [halfL, 0, 0]);
                const p0 = [-ax[0] + this.polyS[0], -ax[1] + this.polyS[1], -ax[2] + this.polyS[2]];
                const p1 = [this.polyC[0], this.polyC[1], this.polyC[2]];
                const p2 = [ax[0] + this.polyG[0], ax[1] + this.polyG[1], ax[2] + this.polyG[2]];
                pts = new Array(maxPts);
                for (let i = 0; i < maxPts; i++) {
                    const t = i / (maxPts - 1);
                    const omt = 1 - t;
                    const lx = omt * omt * p0[0] + 2 * omt * t * p1[0] + t * t * p2[0];
                    const ly = omt * omt * p0[1] + 2 * omt * t * p1[1] + t * t * p2[1];
                    const lz = omt * omt * p0[2] + 2 * omt * t * p1[2] + t * t * p2[2];
                    const wx = lx * worldMat[0] + ly * worldMat[4] + lz * worldMat[8] + worldMat[12];
                    const wy = lx * worldMat[1] + ly * worldMat[5] + lz * worldMat[9] + worldMat[13];
                    pts[i] = [wx, wy];
                }
            } else {
                this.trailHistory.unshift([worldMat[12], worldMat[13]]);
                if (this.trailHistory.length > maxPts) this.trailHistory.length = maxPts;
                pts = this.trailHistory;
            }
            if (ca > 0.002 && pts && pts.length >= 2) {
                const sclMag = Math.hypot(worldMat[0], worldMat[1], worldMat[2]) || 1;
                const halfW = (evalParam(pl.wid, frame, normTime, 0) || 0.25) * 0.5 * sclMag * PX_PER_UNIT;
                const n = pts.length;
                for (let i = 0; i < n; i++) {
                    const p = pts[i];
                    const prev = pts[Math.max(0, i - 1)];
                    const next = pts[Math.min(n - 1, i + 1)];
                    const tx = next[0] - prev[0];
                    const ty = -(next[1] - prev[1]);
                    const segLen = Math.hypot(tx, ty) || 1;
                    const nx = -ty / segLen;
                    const ny = tx / segLen;
                    const cx = p[0] * PX_PER_UNIT;
                    const cy = -p[1] * PX_PER_UNIT;
                    const uCoord = i / (n - 1);
                    const vi = i * 2;
                    this.posArr[vi * 2]     = cx + nx * halfW;
                    this.posArr[vi * 2 + 1] = cy + ny * halfW;
                    this.posArr[(vi + 1) * 2]     = cx - nx * halfW;
                    this.posArr[(vi + 1) * 2 + 1] = cy - ny * halfW;
                    this.uvArr[vi * 2] = uCoord; this.uvArr[vi * 2 + 1] = 0;
                    this.uvArr[(vi + 1) * 2] = uCoord; this.uvArr[(vi + 1) * 2 + 1] = 1;
                    for (let k = 0; k < 2; k++) {
                        const c4 = (vi + k) * 4;
                        this.colArr[c4] = cr; this.colArr[c4 + 1] = cg;
                        this.colArr[c4 + 2] = cb; this.colArr[c4 + 3] = ca;
                    }
                }
                activeIndices = (n - 1) * 6;
            }
        }

        if (activeIndices > 0) {
            if (ptcl.type !== 13 && ptcl.type !== 2) {
                const vCount = this.maxVerts;
                for (let i = 0; i < vCount; i++) {
                    const u0 = this.uvArr[i * 2], v0 = this.uvArr[i * 2 + 1];
                    const i4 = i * 4;
                    this.uv12Arr[i4] = u0; this.uv12Arr[i4 + 1] = v0;
                    this.uv12Arr[i4 + 2] = u0; this.uv12Arr[i4 + 3] = v0;
                    this.uv34Arr[i4] = u0; this.uv34Arr[i4 + 1] = v0;
                    this.uv34Arr[i4 + 2] = u0; this.uv34Arr[i4 + 3] = v0;
                    if (ptcl.type !== 12) {
                        this.uv5Arr[i * 2] = u0; this.uv5Arr[i * 2 + 1] = v0;
                    }
                }
            }
            this.geometry.getBuffer('aVertexPosition').update();
            this.geometry.getBuffer('aTextureCoord').update();
            this.geometry.getBuffer('aUv12').update();
            this.geometry.getBuffer('aUv34').update();
            this.geometry.getBuffer('aUv5').update();
            this.geometry.getBuffer('aColor').update();
            this.mesh.size = activeIndices;
            this.mesh.visible = true;
        } else {
            this.mesh.visible = false;
        }
    }

    destroy() {
        try {
            if (this.mesh.parent) this.mesh.parent.removeChild(this.mesh);
            this.mesh.destroy();
            this.geometry.destroy();
        } catch {}
    }
}

// --- UnitInstance & TimelineInstance ---

class UnitInstance {
    constructor(spfxInst, unitDef, parentUnit, life, speed, apCd, apCl, initTime, apbS = true, apbR = true, apbT = true) {
        this.spfxInst = spfxInst;
        this.def = unitDef;
        this.parent = parentUnit;
        this.life = life; // <= 0 means infinite
        this.speed = speed || 1;
        // Native JP UnitInstance (0x00f2b690..0x00f4d754): 0=None, 1=CreateTime, 2=Always, 3=EachParameter
        this.apCd = apCd;
        this.apCl = apCl;
        this.apbS = apbS;
        this.apbR = apbR;
        this.apbT = apbT;
        this.frame = initTime || 0;
        this.alive = true;
        this.killEmission = false;

        this.sclRand = initAxis3Rand(unitDef.scl);
        this.rotRand = initAxis3Rand(unitDef.rot);
        this.posRand = initAxis3Rand(unitDef.pos);
        this.colRand = initColorRand(unitDef.col);
        this.graGRand = initAxis3Rand(unitDef.graG);
        this.graLRand = initAxis3Rand(unitDef.graL);
        this.resRand = initAxis3Rand(unitDef.res);

        this.localMat = mat4Identity(new Float32Array(16));
        this.worldMat = mat4Identity(new Float32Array(16));
        this.snapParentMat = new Float32Array(parentUnit ? parentUnit.worldMat : spfxInst.rootMat);
        this.snapParentCol = new Float32Array(parentUnit ? parentUnit.color : [1, 1, 1, 1]);
        this.color = new Float32Array([1, 1, 1, 1]);

        // Initial spawn offset/velocity & integrated physics (UnitInstance::UpdateTransform @ 0x00eeb80c)
        this.spawnOffset = [0, 0, 0];
        this.spawnVel = [0, 0, 0];
        this.vGravG = [0, 0, 0];
        this.pGravG = [0, 0, 0];
        this.vGravL = [0, 0, 0];
        this.pVel = [0, 0, 0];

        // Emitter state (delayed on-create spawns + continuous GeTI timers)
        this.pendingSpawns = [];
        this.geTIMem = [];
        for (const em of unitDef.emitters) {
            for (const g of em.geUIs) {
                if (!g.enable || g.geIT !== 1 || g.tgUI < 0 || g.geIC <= 0) continue;
                if (g.geIP < 100 && rand01() * 100 >= g.geIP) continue;
                this.pendingSpawns.push({ em, g, delay: g.geSD || 0, fired: false });
            }
            for (const gt of em.geTIs) {
                if (!gt.enable) continue;
                this.geTIMem.push({ em, gt, nextFrame: gt.stFr, done: false, cntRand: initParamRand(gt.gCnt) });
            }
        }

        // Particle render batches
        this.batches = [];
        this.emitSeqIdx = 0;
        for (const ptcl of unitDef.particles) {
            const batch = new ParticleRenderBatch(ptcl, spfxInst.textures, spfxInst.pkg.models);
            spfxInst.addChild(batch.mesh);
            this.batches.push(batch);
        }
    }

    update(df) {
        if (!this.alive) return;
        const step = df * this.speed;
        const prevFrame = this.frame;
        this.frame += step;
        let looped = false;

        if (!this.killEmission && this.def.lpEd > this.def.lpSt && this.frame >= this.def.lpEd) {
            const span = this.def.lpEd - this.def.lpSt;
            this.frame = this.def.lpSt + ((this.frame - this.def.lpSt) % span);
            looped = true;
            for (const tm of this.geTIMem) {
                tm.nextFrame = tm.gt.stFr;
            }
        } else if (this.life > 0 && this.frame >= this.life) {
            this.alive = false;
            return;
        }

        const normTime = this.life > 0 ? Math.max(0, Math.min(1, this.frame / this.life)) : 0;

        // Evaluate GraG, GraL, Res (UnitInstance::UpdateTransform @ 0x00eeb80c)
        if (this.def.graG) {
            const g = [0, 0, 0];
            evalAxis3(this.def.graG, this.frame, normTime, this.graGRand, g, 0);
            this.vGravG[0] += g[0] * step;
            this.vGravG[1] += g[1] * step;
            this.vGravG[2] += g[2] * step;
            this.pGravG[0] += this.vGravG[0] * step;
            this.pGravG[1] += this.vGravG[1] * step;
            this.pGravG[2] += this.vGravG[2] * step;
        }
        if (this.def.graL) {
            const gl = [0, 0, 0];
            evalAxis3(this.def.graL, this.frame, normTime, this.graLRand, gl, 0);
            this.vGravL[0] += gl[0] * step;
            this.vGravL[1] += gl[1] * step;
            this.vGravL[2] += gl[2] * step;
        }
        const res = [1, 1, 1];
        if (this.def.res) evalAxis3(this.def.res, this.frame, normTime, this.resRand, res, 1);
        this.pVel[0] += (this.vGravL[0] + this.spawnVel[0]) * step * res[0];
        this.pVel[1] += (this.vGravL[1] + this.spawnVel[1]) * step * res[1];
        this.pVel[2] += (this.vGravL[2] + this.spawnVel[2]) * step * res[2];

        // Evaluate Pos, Rot, Scl, Col
        const scl = [1, 1, 1];
        const rot = [0, 0, 0];
        const pos = [0, 0, 0];
        evalAxis3(this.def.scl, this.frame, normTime, this.sclRand, scl, 1);
        evalAxis3(this.def.rot, this.frame, normTime, this.rotRand, rot, 0);
        evalAxis3(this.def.pos, this.frame, normTime, this.posRand, pos, 0);

        // Apply spawn offset + integrated velocity/local gravity
        pos[0] += this.spawnOffset[0] + this.pVel[0];
        pos[1] += this.spawnOffset[1] + this.pVel[1];
        pos[2] += this.spawnOffset[2] + this.pVel[2];

        buildLocalMat(scl[0], scl[1], scl[2], rot[0], rot[1], rot[2], pos[0], pos[1], pos[2], this.def.rotO, this.def.trsO, this.localMat);

        // ApCd: 0=None, 1=CreateTime, 2=Always, 3=EachParameter (UnitInstance @ 0x00f4b904..0x00f4d754)
        let parentMat;
        if (this.apCd === 0) {
            parentMat = this.spfxInst.rootMat;
        } else if (this.apCd === 2) {
            if (this.parent) {
                if (this.parent.alive) this.snapParentMat.set(this.parent.worldMat);
                parentMat = this.snapParentMat;
            } else {
                parentMat = this.spfxInst.rootMat;
            }
        } else if (this.apCd === 3) {
            const liveP = (this.parent && this.parent.alive) ? this.parent.worldMat : this.snapParentMat;
            const snapP = this.snapParentMat;
            const pm = new Float32Array(this.apbR || this.apbS ? liveP : snapP);
            if (!this.apbT) {
                pm[12] = snapP[12]; pm[13] = snapP[13]; pm[14] = snapP[14];
            } else {
                pm[12] = liveP[12]; pm[13] = liveP[13]; pm[14] = liveP[14];
            }
            parentMat = pm;
        } else {
            parentMat = this.snapParentMat;
        }
        mat4Mul(this.localMat, parentMat, this.worldMat);
        // Global gravity is added in world space after parent matrix multiplication
        this.worldMat[12] += this.pGravG[0];
        this.worldMat[13] += this.pGravG[1];
        this.worldMat[14] += this.pGravG[2];

        evalColorCurve(this.def.col, this.frame, normTime, this.colRand, this.color);
        // Native JP apCl matches apCd: 0=None, 1=CreateTime (snapshot), 2=Always (live parent)
        if (this.apCl === 2) {
            const pc = (this.parent && this.parent.alive) ? this.parent.color : this.snapParentCol;
            this.color[0] *= pc[0]; this.color[1] *= pc[1]; this.color[2] *= pc[2]; this.color[3] *= pc[3];
        } else if (this.apCl === 1) {
            this.color[0] *= this.snapParentCol[0]; this.color[1] *= this.snapParentCol[1];
            this.color[2] *= this.snapParentCol[2]; this.color[3] *= this.snapParentCol[3];
        }

        // Emitters: OnCreate / delayed spawns
        if (!this.killEmission) {
            for (const ps of this.pendingSpawns) {
                if (!ps.fired && this.frame >= ps.delay) {
                    ps.fired = true;
                    this.emitFromGeUI(ps.em, ps.g, ps.g.geIC || 1, normTime);
                }
            }
            // Emitters: GeTI spawns (GnIv === 0 fires once at stFr; GnIv > 0 repeats every gnIv frames)
            for (const tm of this.geTIMem) {
                const gt = tm.gt;
                const g = tm.em.geUIs[gt.tgtI];
                if (!g || !g.enable || g.tgUI < 0) continue;
                if (looped) {
                    tm.done = false;
                    tm.nextFrame = gt.stFr;
                }
                if (tm.done) continue;
                const inRange = this.frame >= gt.stFr && (gt.edFr < 0 || gt.bLpP || this.frame <= gt.edFr);
                if (inRange) {
                    const effFrame = gt.bLpP && gt.edFr > gt.stFr
                        ? gt.stFr + ((this.frame - gt.stFr) % (gt.edFr - gt.stFr))
                        : this.frame;
                    if (looped && this.frame >= tm.nextFrame || (prevFrame < tm.nextFrame && this.frame >= tm.nextFrame) || (tm.nextFrame === 0 && prevFrame === 0)) {
                        const cnt = Math.max(1, Math.round(evalParam(gt.gCnt, effFrame, normTime, tm.cntRand)));
                        if (g.geIP >= 100 || rand01() * 100 < g.geIP) {
                            this.emitFromGeUI(tm.em, g, cnt, normTime);
                        }
                        if (gt.gnIv > 0) {
                            tm.nextFrame = this.frame + gt.gnIv;
                        } else {
                            tm.done = true;
                        }
                    }
                }
            }
        }

        // Update particle batches
        for (const b of this.batches) {
            b.updateAndBuild(step, this.frame, normTime, this.worldMat, this.color, this.spfxInst.modColor, this.killEmission);
        }
    }

    emitFromGeUI(em, g, count, normTime) {
        const targetDef = this.spfxInst.pkg.units[g.tgUI];
        if (!targetDef) return;
        for (let i = 0; i < count; i++) {
            if (this.spfxInst.activeUnits.length >= MAX_ACTIVE_UNITS) return;
            let childLife = targetDef.life;
            let childSpeed = 1;
            if (g.ovLf === 1 && this.life > 0) {
                childLife = Math.max(1, this.life - this.frame);
                if (g.bLfS && targetDef.life > 0) {
                    childSpeed = targetDef.life / childLife;
                    childLife = targetDef.life;
                }
            } else if (g.ovLf === 2) {
                childLife = g.lif + (g.lifR > 0 ? Math.floor(rand01() * (g.lifR + 1)) : 0);
                if (g.bLfS && targetDef.life > 0 && childLife > 0) {
                    childSpeed = targetDef.life / childLife;
                    childLife = targetDef.life;
                }
            } else if (g.ovLf === 3) {
                childLife = -1; // Bound to parent / infinite until killed
            }

            const child = new UnitInstance(this.spfxInst, targetDef, this, childLife, childSpeed, g.apCd, g.apCl, g.ust, g.apbS, g.apbR, g.apbT);

            // Compute emitter shape spawn offset & injection velocity
            const spd = evalParam(em.ijSp, this.frame, normTime, initParamRand(em.ijSp));
            if (em.type === 1) {
                // ModelEmitter (SPFXCore::ModelEmitterUnit::GetVertexPosition @ 0x00efa9b4)
                const mdl = this.spfxInst.pkg.models?.[em.mdlN];
                if (mdl?.emitterVerts && mdl.emitterVerts.length >= 6) {
                    const vCount = mdl.emitterVerts.length / 6;
                    const idx = em.gnPT === 1
                        ? (this.emitSeqIdx++ % vCount)
                        : Math.floor(rand01() * vCount);
                    const vi = idx * 6;
                    const vx = mdl.emitterVerts[vi];
                    const vy = mdl.emitterVerts[vi + 1];
                    const vz = mdl.emitterVerts[vi + 2];
                    child.spawnOffset[0] = vx;
                    child.spawnOffset[1] = vy;
                    child.spawnOffset[2] = vz;
                    if (spd !== 0) {
                        if (em.gnCT === 1) {
                            child.spawnVel[0] = mdl.emitterVerts[vi + 3] * spd;
                            child.spawnVel[1] = mdl.emitterVerts[vi + 4] * spd;
                            child.spawnVel[2] = mdl.emitterVerts[vi + 5] * spd;
                        } else if (em.gnCT === 0) {
                            const len = Math.hypot(vx, vy, vz) || 1;
                            child.spawnVel[0] = (vx / len) * spd;
                            child.spawnVel[1] = (vy / len) * spd;
                            child.spawnVel[2] = (vz / len) * spd;
                        } else {
                            child.spawnVel[1] = spd;
                        }
                    }
                } else if (mdl?.vertices && mdl.vertices.length >= 9) {
                    const vCount = mdl.vertices.length / 9;
                    const idx = em.gnPT === 1
                        ? (this.emitSeqIdx++ % vCount)
                        : Math.floor(rand01() * vCount);
                    const vi = idx * 9;
                    child.spawnOffset[0] = mdl.vertices[vi];
                    child.spawnOffset[1] = mdl.vertices[vi + 1];
                    child.spawnOffset[2] = mdl.vertices[vi + 2];
                    if (spd !== 0) child.spawnVel[1] = spd;
                }
            } else if (em.type === 3 || em.type === 4) {
                // Cone / Disk emitter (area-uniform radius in [rI, rO])
                const rI = evalParam(em.radI, this.frame, normTime, initParamRand(em.radI));
                const rO = evalParam(em.radO, this.frame, normTime, initParamRand(em.radO));
                const r = Math.sqrt(Math.max(0, rI * rI + (rO * rO - rI * rI) * rand01()));
                const theta = rand01() * TWO_PI;
                child.spawnOffset[0] = Math.cos(theta) * r;
                child.spawnOffset[2] = Math.sin(theta) * r;
                if (spd !== 0) {
                    const ang = randRange(
                        evalParam(em.ijAI, this.frame, normTime, 0),
                        evalParam(em.ijAO, this.frame, normTime, 0)
                    );
                    child.spawnVel[0] = Math.cos(theta) * Math.sin(ang) * spd;
                    child.spawnVel[1] = Math.cos(ang) * spd;
                    child.spawnVel[2] = Math.sin(theta) * Math.sin(ang) * spd;
                }
            } else if (em.type === 6) {
                // CylinderModelEmitter (uses Pnts if present, else parametric cylinder)
                const r = evalParam(em.radO, this.frame, normTime, initParamRand(em.radO));
                const h = evalParam(em.len, this.frame, normTime, initParamRand(em.len));
                if (em.pnts && em.pnts.length >= 6) {
                    const vCount = em.pnts.length / 6;
                    const idx = em.gnPT === 1 ? (this.emitSeqIdx++ % vCount) : Math.floor(rand01() * vCount);
                    const vi = idx * 6;
                    const vx = em.pnts[vi] * r, vy = em.pnts[vi + 1] * h, vz = em.pnts[vi + 2] * r;
                    if (em.gnCT !== 0) {
                        child.spawnOffset[0] = vx; child.spawnOffset[1] = vy; child.spawnOffset[2] = vz;
                    }
                    if (spd !== 0) {
                        if (em.gnCT === 1) {
                            child.spawnVel[0] = em.pnts[vi + 3] * spd;
                            child.spawnVel[1] = em.pnts[vi + 4] * spd;
                            child.spawnVel[2] = em.pnts[vi + 5] * spd;
                        } else {
                            const len = Math.hypot(vx, vy, vz) || 1;
                            child.spawnVel[0] = (vx / len) * spd;
                            child.spawnVel[1] = (vy / len) * spd;
                            child.spawnVel[2] = (vz / len) * spd;
                        }
                    }
                } else {
                    const theta = rand01() * TWO_PI;
                    child.spawnOffset[0] = Math.cos(theta) * r;
                    child.spawnOffset[1] = (rand01() - 0.5) * h;
                    child.spawnOffset[2] = Math.sin(theta) * r;
                    if (spd !== 0) {
                        child.spawnVel[0] = Math.cos(theta) * spd;
                        child.spawnVel[2] = Math.sin(theta) * spd;
                    }
                }
            } else if (em.type === 9) {
                // PlaneModelEmitter: lies on XZ plane (y=0) before LRot (e.g. Ryo's LRot.x=90 deg tilts XZ->XY)
                const sz = [1, 1, 1];
                evalAxis3(em.size, this.frame, normTime, [0, 0, 0], sz, 1);
                if (em.pnts && em.pnts.length >= 6) {
                    const vCount = em.pnts.length / 6;
                    const idx = em.gnPT === 1 ? (this.emitSeqIdx++ % vCount) : Math.floor(rand01() * vCount);
                    const vi = idx * 6;
                    const vx = em.pnts[vi] * sz[0], vy = em.pnts[vi + 1] * sz[2], vz = em.pnts[vi + 2] * sz[1];
                    if (em.gnCT !== 0) {
                        child.spawnOffset[0] = vx; child.spawnOffset[1] = vy; child.spawnOffset[2] = vz;
                    }
                    if (spd !== 0) {
                        child.spawnVel[0] = em.pnts[vi + 3] * spd;
                        child.spawnVel[1] = em.pnts[vi + 4] * spd;
                        child.spawnVel[2] = em.pnts[vi + 5] * spd;
                    }
                } else {
                    child.spawnOffset[0] = (rand01() - 0.5) * sz[0];
                    child.spawnOffset[1] = 0;
                    child.spawnOffset[2] = (rand01() - 0.5) * sz[1];
                    child.spawnVel[1] = spd;
                }
            } else if (spd !== 0) {
                child.spawnVel[1] = spd;
            }

            // Apply emitter local rotation (LRot, SPFXCore::ModelEmitterUnit::OnSetupUpdate @ 0x00efa840)
            if (em.lRot) {
                const lr = [0, 0, 0];
                evalAxis3(em.lRot, this.frame, normTime, [0, 0, 0], lr, 0);
                if (lr[0] !== 0 || lr[1] !== 0 || lr[2] !== 0) {
                    const rm = new Float32Array(16);
                    buildRotMat(lr[0], lr[1], lr[2], this.def.rotO, rm);
                    const ox = child.spawnOffset[0], oy = child.spawnOffset[1], oz = child.spawnOffset[2];
                    child.spawnOffset[0] = ox * rm[0] + oy * rm[4] + oz * rm[8];
                    child.spawnOffset[1] = ox * rm[1] + oy * rm[5] + oz * rm[9];
                    child.spawnOffset[2] = ox * rm[2] + oy * rm[6] + oz * rm[10];
                    const vx = child.spawnVel[0], vy = child.spawnVel[1], vz = child.spawnVel[2];
                    child.spawnVel[0] = vx * rm[0] + vy * rm[4] + vz * rm[8];
                    child.spawnVel[1] = vx * rm[1] + vy * rm[5] + vz * rm[9];
                    child.spawnVel[2] = vx * rm[2] + vy * rm[6] + vz * rm[10];
                }
            }

            this.spfxInst.activeUnits.push(child);
            // Pre-warm if UST > 0 (e.g. Iroha's aura starts 30 frames in!)
            if (g.ust > 0) {
                const warmSteps = Math.min(Math.ceil(g.ust / 2), 20);
                const dtStep = g.ust / warmSteps;
                child.frame = 0;
                for (let w = 0; w < warmSteps; w++) {
                    child.update(dtStep);
                }
            }
        }
    }

    destroy() {
        for (const b of this.batches) b.destroy();
        this.batches.length = 0;
    }
}

// --- SPFXInstance (PIXI.Container representing one SPFXNode) ---

const _tmpBoneMat = new Float32Array(16);

export class SPFXInstance extends PIXI.Container {
    constructor(pkg, textures) {
        super();
        this.sortableChildren = true;
        this.pkg = pkg;
        this.textures = textures;
        this.playing = false;
        this.activeTrigger = 0;
        const pv = pkg?.pivot;
        this.pivotMat = mat4Identity(new Float32Array(16));
        this.hasPivotMat = Boolean(
            pv && (
                pv.sx !== 1 || pv.sy !== 1 || pv.sz !== 1 ||
                pv.rx !== 0 || pv.ry !== 0 || pv.rz !== 0 ||
                pv.px !== 0 || pv.py !== 0 || pv.pz !== 0
            )
        );
        if (this.hasPivotMat) {
            // Matches SPFXCore::Runtime::Package::DataConstruction (0x00f18b30..0x00f18d04)
            buildLocalMat(pv.sx, pv.sy, pv.sz, pv.rx, pv.ry, pv.rz, pv.px, pv.py, pv.pz, 4, 0, this.pivotMat);
        }
        this.rootMat = new Float32Array(this.pivotMat);
        this.modColor = new Float32Array(pv ? [pv.cr, pv.cg, pv.cb, pv.ca] : [1, 1, 1, 1]);
        this.activeUnits = [];
        this.activeTimelines = [];
    }

    isLoopTrigger(trigger) {
        if (trigger < 1 || trigger > 32) return false;
        return this.pkg.triggerLives[trigger - 1] === -1;
    }

    setRootFromBone(bone) {
        if (!bone) {
            this.rootMat.set(this.pivotMat);
            return;
        }
        // CocosStudioArmature flatBones computes bone.matA..matD and bone.worldX/worldY
        // directly in Cocos Y-up armature space — exact match for SparkGear row-vector Mat4
        // after scaling translation by 1 / PX_PER_UNIT (SPFXEngine_Viewport2D.param = 100.0f).
        const m = this.hasPivotMat ? _tmpBoneMat : this.rootMat;
        m[0] = bone.matA ?? 1;  m[1] = bone.matB ?? 0;  m[2] = 0; m[3] = 0;
        m[4] = bone.matC ?? 0;  m[5] = bone.matD ?? 1;  m[6] = 0; m[7] = 0;
        m[8] = 0;               m[9] = 0;               m[10] = 1; m[11] = 0;
        m[12] = (bone.worldX ?? 0) / PX_PER_UNIT;
        m[13] = (bone.worldY ?? 0) / PX_PER_UNIT;
        m[14] = 0;
        m[15] = 1;
        if (this.hasPivotMat) {
            mat4Mul(this.pivotMat, _tmpBoneMat, this.rootMat);
        }
    }

    play(trigger) {
        this.stop();
        this.playing = true;
        this.visible = true;
        this.activeTrigger = trigger || 0;
        if (trigger >= 1) {
            this.kickTrigger(trigger);
        }
    }

    kickTrigger(trigger) {
        const tIdx = this.pkg.triggerToTimeline.get(trigger);
        if (tIdx === undefined) return;
        const tmln = this.pkg.timelines[tIdx];
        if (!tmln) return;

        // Check if this trigger is a KillAndFadeout clip (e.g. trigger 32 '32_end')
        const hasKillClip = tmln.items.some((it) => it.enable && it.type === 1 && it.hasClip);
        if (hasKillClip && tmln.items.every((it) => it.type === 1)) {
            for (const u of this.activeUnits) {
                u.killEmission = true;
                if (u.life <= 0) u.life = u.frame + 30;
            }
            return;
        }

        this.activeTimelines.push({
            def: tmln,
            frame: 0,
            fired: new Uint8Array(tmln.items.length),
        });
    }

    stop() {
        this.playing = false;
        this.visible = false;
        this.activeTimelines.length = 0;
        for (const u of this.activeUnits) u.destroy();
        this.activeUnits.length = 0;
    }

    update(dtSeconds) {
        if (!this.playing) return;
        const df = Math.min(dtSeconds, 0.1) * SPFX_FPS;
        if (df <= 0) return;

        // Advance active timelines
        for (let ti = this.activeTimelines.length - 1; ti >= 0; ti--) {
            const tl = this.activeTimelines[ti];
            const def = tl.def;
            for (let i = 0; i < def.items.length; i++) {
                const it = def.items[i];
                if (!it.enable || tl.fired[i]) continue;
                if (tl.frame >= it.stFr) {
                    tl.fired[i] = 1;
                    if (it.type === 0 && it.tgtI >= 0 && it.tgtI < this.pkg.units.length) {
                        const uDef = this.pkg.units[it.tgtI];
                        // LCT 3 = infinite / bound to timeline; otherwise use EdFr - StFr or uDef.life
                        const uLife = (it.lct === 3 || def.len < 0) ? -1 : (uDef.life > 0 ? uDef.life : (it.edFr - it.stFr));
                        const unit = new UnitInstance(this, uDef, null, uLife, 1, 2, 1, 0);
                        this.activeUnits.push(unit);
                    }
                }
            }
            tl.frame += df;
            if (def.len >= 0 && tl.frame > def.len) {
                if (def.lpEd > def.lpSt) {
                    tl.frame = def.lpSt;
                    tl.fired.fill(0);
                } else {
                    this.activeTimelines.splice(ti, 1);
                }
            }
        }

        // Update active units
        for (let i = 0; i < this.activeUnits.length; i++) {
            this.activeUnits[i].update(df);
        }

        // Prune dead units
        for (let i = this.activeUnits.length - 1; i >= 0; i--) {
            if (!this.activeUnits[i].alive) {
                this.activeUnits[i].destroy();
                this.activeUnits.splice(i, 1);
            }
        }

        if (this.activeTimelines.length === 0 && this.activeUnits.length === 0) {
            this.playing = false;
            this.visible = false;
        }
    }

    destroy(options) {
        this.stop();
        super.destroy(options);
    }
}

// --- Asset Loader & LRU Cache ---

const vfxAssetCache = new Map(); // vfxbUrl -> Promise<{ pkg, textures }>

export function loadSpfxAsset(vfxbUrl) {
    if (vfxAssetCache.has(vfxbUrl)) {
        const entry = vfxAssetCache.get(vfxbUrl);
        vfxAssetCache.delete(vfxbUrl);
        vfxAssetCache.set(vfxbUrl, entry);
        return entry;
    }

    const vfxtUrl = vfxbUrl.replace(/\.vfxb$/i, '.mobile.vfxt');
    const promise = (async () => {
        const [bResp, tResp] = await Promise.all([
            fetch(vfxbUrl),
            fetch(vfxtUrl).catch(() => null),
        ]);
        if (!bResp.ok) throw new Error(`HTTP ${bResp.status} for ${vfxbUrl}`);
        const bBuf = await bResp.arrayBuffer();
        const pkg = parseVfxb(bBuf);

        let textures = [];
        if (tResp && tResp.ok) {
            const tBuf = await tResp.arrayBuffer();
            const decoded = parseVfxt(tBuf);
            textures = createPixiTextures(decoded);
        }
        return { pkg, textures };
    })().catch((err) => {
        vfxAssetCache.delete(vfxbUrl);
        throw err;
    });

    if (vfxAssetCache.size >= VFX_CACHE_LIMIT) {
        const oldestKey = vfxAssetCache.keys().next().value;
        vfxAssetCache.delete(oldestKey);
    }
    vfxAssetCache.set(vfxbUrl, promise);
    return promise;
}
