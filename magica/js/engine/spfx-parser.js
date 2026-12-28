// magica/js/engine/spfx-parser.js — SparkGear (.vfxb & .mobile.vfxt) binary parser + ETC2/DDS decoder.
// Matches SPFXCore::Runtime binary loaders in libmadomagi_native.so (see .context/native-re/specs/06-sparkgear-vfx.md).

const textDecoder = new TextDecoder('ascii');

function readFourCC(bytes, offset) {
    let s = '';
    for (let i = 3; i >= 0; i--) {
        const b = bytes[offset + i];
        if (b !== 0) s += String.fromCharCode(b);
    }
    return s;
}

function isValidFourCC(bytes, offset) {
    let printable = 0;
    for (let i = 0; i < 4; i++) {
        const b = bytes[offset + i];
        if (b === 0) continue;
        if (b < 32 || b >= 127) return false;
        printable++;
    }
    return printable >= 1;
}

function readCString(bytes, start, end) {
    let stop = start;
    while (stop < end && bytes[stop] !== 0) stop++;
    return textDecoder.decode(bytes.subarray(start, stop));
}

function readU32(view, off) { return view.getUint32(off, true); }
function readI32(view, off) { return view.getInt32(off, true); }
function readF32(view, off) { return view.getFloat32(off, true); }
function readU16(view, off) { return view.getUint16(off, true); }
function readI16(view, off) { return view.getInt16(off, true); }
function readU8(bytes, off) { return bytes[off]; }
function readI8(bytes, off) { return (bytes[off] << 24) >> 24; }

function iterChunks(bytes, view, start, end, cb) {
    let pos = start;
    while (pos + 8 <= end) {
        if (!isValidFourCC(bytes, pos)) break;
        const tag = readFourCC(bytes, pos);
        const size = readU32(view, pos + 4);
        const payloadStart = pos + 8;
        const payloadEnd = payloadStart + size;
        if (payloadEnd > end) break;
        cb(tag, payloadStart, payloadEnd, size);
        pos = payloadStart + ((size + 3) & ~3);
    }
}

export function decompressLz4Block(src, uncompressedSize) {
    const out = new Uint8Array(uncompressedSize);
    let ip = 0;
    let op = 0;
    const n = src.length;
    while (ip < n) {
        const token = src[ip++];
        let litLen = token >>> 4;
        if (litLen === 15) {
            let b = 255;
            while (b === 255 && ip < n) {
                b = src[ip++];
                litLen += b;
            }
        }
        if (litLen > 0) {
            out.set(src.subarray(ip, ip + litLen), op);
            ip += litLen;
            op += litLen;
        }
        if (ip >= n) break;
        const offset = src[ip] | (src[ip + 1] << 8);
        ip += 2;
        let matchLen = (token & 0x0f) + 4;
        if (matchLen === 19) {
            let b = 255;
            while (b === 255 && ip < n) {
                b = src[ip++];
                matchLen += b;
            }
        }
        let mp = op - offset;
        for (let i = 0; i < matchLen; i++) {
            out[op++] = out[mp++];
        }
    }
    return out;
}

// --- Parameter Curves (PrVT = 0..3) ---

function parseValueParameter(bytes, view, start, end, defaultVal = 0) {
    let type = 0;
    let val = defaultVal;
    let randStart = 0;
    let randGoal = 0;
    let randType = 2; // None

    // Easing (PrVT = 1)
    let easCurve = 0, easPrev = 0, easPost = 0;
    let easTO = 0, easTL = 1, easVS = defaultVal, easVE = defaultVal;

    // FCurve (PrVT = 2)
    let keys = null;
    let randKeys = null;
    let bELP = false, bPre = 0, bPos = 0, rTyp = 0;

    // Loop (PrVT = 3)
    let lpBase = defaultVal, lpVel = 0, vMin = 0, vMax = 1;

    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'PrVT' && sz >= 4) {
            type = readU32(view, s);
        } else if (tag === 'Cons') {
            iterChunks(bytes, view, s, e, (ct, cs, ce, csz) => {
                if (csz < 4) return;
                if (ct === 'CoVl') val = readF32(view, cs);
                else if (ct === 'CoRS') randStart = readF32(view, cs);
                else if (ct === 'CoRG') randGoal = readF32(view, cs);
                else if (ct === 'CoRT') randType = readI32(view, cs);
            });
        } else if (tag === 'Easi') {
            iterChunks(bytes, view, s, e, (ct, cs, ce, csz) => {
                if (csz < 4) return;
                if (ct === 'EasC') easCurve = readU32(view, cs);
                else if (ct === 'EaPr') easPrev = readU32(view, cs);
                else if (ct === 'EaPo') easPost = readU32(view, cs);
                else if (ct === 'EaTO') easTO = readF32(view, cs);
                else if (ct === 'EaTL') easTL = readF32(view, cs);
                else if (ct === 'EaVS') easVS = readF32(view, cs);
                else if (ct === 'EaVE') easVE = readF32(view, cs);
                else if (ct === 'EaRS') randStart = readF32(view, cs);
                else if (ct === 'EaRE') randGoal = readF32(view, cs);
            });
        } else if (tag === 'FCuV' || tag === 'FCrv') {
            iterChunks(bytes, view, s, e, (ct, cs, ce, csz) => {
                if (ct === 'Key' && csz >= 20) {
                    const count = Math.floor(csz / 20);
                    const arr = new Array(count);
                    for (let i = 0; i < count; i++) {
                        const o = cs + i * 20;
                        arr[i] = {
                            interp: readI32(view, o),
                            frame: readF32(view, o + 4),
                            val: readF32(view, o + 8),
                            tanOut: readF32(view, o + 12),
                            tanIn: readF32(view, o + 16),
                        };
                    }
                    keys = arr;
                } else if (ct === 'RTyp' && csz >= 4) rTyp = readU32(view, cs);
                else if (ct === 'bELP' && csz >= 4) bELP = readU32(view, cs) !== 0;
                else if (ct === 'BPre' && csz >= 4) bPre = readU32(view, cs);
                else if (ct === 'BPos' && csz >= 4) bPos = readU32(view, cs);
            });
        } else if (tag === 'FCuR') {
            iterChunks(bytes, view, s, e, (ct, cs, ce, csz) => {
                if (ct === 'Key' && csz >= 20) {
                    const count = Math.floor(csz / 20);
                    randKeys = new Array(count);
                    for (let i = 0; i < count; i++) {
                        const o = cs + i * 20;
                        randKeys[i] = {
                            interp: readI32(view, o),
                            frame: readF32(view, o + 4),
                            val: readF32(view, o + 8),
                            tanOut: readF32(view, o + 12),
                            tanIn: readF32(view, o + 16),
                        };
                    }
                } else if (ct === 'RTyp' && csz >= 4) rTyp = readU32(view, cs);
            });
        } else if (tag === 'Loop') {
            iterChunks(bytes, view, s, e, (ct, cs, ce, csz) => {
                if (csz < 4) return;
                if (ct === 'LpVB') lpBase = readF32(view, cs);
                else if (ct === 'LpVV') lpVel = readF32(view, cs);
                else if (ct === 'VMin') vMin = readF32(view, cs);
                else if (ct === 'VMax') vMax = readF32(view, cs);
                else if (ct === 'LpRS') randStart = readF32(view, cs);
                else if (ct === 'LpRE') randGoal = readF32(view, cs);
            });
        }
    });

    if (type === 1) {
        return { type: 1, curve: easCurve, prev: easPrev, post: easPost, to: easTO, tl: easTL || 1, vs: easVS, ve: easVE, rs: randStart, rg: randGoal };
    }
    if (type === 2) {
        return { type: 2, keys: keys || [], randKeys, bELP, bPre, bPos, rTyp };
    }
    if (type === 3) {
        return { type: 3, base: lpBase, vel: lpVel, min: vMin, max: vMax, rs: randStart, rg: randGoal };
    }
    return { type: 0, val, rs: randStart, rg: randGoal, rt: randType };
}

function makeConstParam(val) {
    return { type: 0, val, rs: 0, rg: 0, rt: 2 };
}

function parseAxis2(bytes, view, start, end, defVal = 0) {
    let link = 0;
    let x = makeConstParam(defVal);
    let y = makeConstParam(defVal);
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Link' && sz >= 4) link = readU32(view, s);
        else if (tag === 'X') x = parseValueParameter(bytes, view, s, e, defVal);
        else if (tag === 'Y') y = parseValueParameter(bytes, view, s, e, defVal);
    });
    return { link, x, y };
}

function parseAxis3(bytes, view, start, end, defVal = 0) {
    let link = 0;
    let x = makeConstParam(defVal);
    let y = makeConstParam(defVal);
    let z = makeConstParam(defVal);
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Link' && sz >= 4) link = readU32(view, s);
        else if (tag === 'X') x = parseValueParameter(bytes, view, s, e, defVal);
        else if (tag === 'Y') y = parseValueParameter(bytes, view, s, e, defVal);
        else if (tag === 'Z') z = parseValueParameter(bytes, view, s, e, defVal);
    });
    return { link, x, y, z };
}

function parseRgbaCurve(bytes, view, start, end) {
    let keys = [];
    let bELP = false, bPre = 0, bPos = 0;
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Key' && sz >= 20) {
            const count = Math.floor(sz / 20);
            keys = new Array(count);
            for (let i = 0; i < count; i++) {
                const o = s + i * 20;
                keys[i] = {
                    frame: readI32(view, o),
                    r: readF32(view, o + 4),
                    g: readF32(view, o + 8),
                    b: readF32(view, o + 12),
                    a: readF32(view, o + 16),
                };
            }
        } else if (tag === 'bELP' && sz >= 4) bELP = readU32(view, s) !== 0;
        else if (tag === 'BPre' && sz >= 4) bPre = readU32(view, s);
        else if (tag === 'BPos' && sz >= 4) bPos = readU32(view, s);
    });
    return { keys, bELP, bPre, bPos };
}

function parseColorCurve(bytes, view, start, end) {
    let rgba = null;
    let brig = null, r = null, g = null, b = null, a = null;
    iterChunks(bytes, view, start, end, (tag, s, e) => {
        if (tag === 'Rgba') rgba = parseRgbaCurve(bytes, view, s, e);
        else if (tag === 'Brig') brig = parseValueParameter(bytes, view, s, e, 1);
        else if (tag === 'Red') r = parseValueParameter(bytes, view, s, e, 1);
        else if (tag === 'Gree') g = parseValueParameter(bytes, view, s, e, 1);
        else if (tag === 'Blue') b = parseValueParameter(bytes, view, s, e, 1);
        else if (tag === 'Alph') a = parseValueParameter(bytes, view, s, e, 1);
    });
    return { rgba, brig, r, g, b, a };
}

// --- Texture Properties & UV Sets ---

function parseTextureUvSet(bytes, view, start, end) {
    let uvCT = 0, uvOT = 1;
    let scl = { link: 0, x: makeConstParam(1), y: makeConstParam(1) };
    let scr = { link: 0, x: makeConstParam(0), y: makeConstParam(0) };
    let rot = makeConstParam(0);
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'UvCT' && sz >= 4) uvCT = readU32(view, s);
        else if (tag === 'UvOT' && sz >= 4) uvOT = readU32(view, s);
        else if (tag === 'Scl') scl = parseAxis2(bytes, view, s, e, 1);
        else if (tag === 'Scr') scr = parseAxis2(bytes, view, s, e, 0);
        else if (tag === 'Rot') rot = parseValueParameter(bytes, view, s, e, 0);
    });
    return { uvCT, uvOT, scl, scr, rot };
}

function parseTexTable(view, s, sz) {
    const count = sz >> 1;
    const arr = new Int16Array(count);
    for (let i = 0; i < count; i++) arr[i] = readI16(view, s + i * 2);
    return arr;
}

function parseTextureColor(bytes, view, start, end) {
    const tex = {
        enable: false, screen: false, punchThrough: false, l8: false,
        uvC: 0, uvA: 0, tcct: 0, tcat: 0, tbut: 0, tbvt: 0, tft: 1,
        tcst: 0, cscl: 0, tbl: new Int16Array(0), txNo: makeConstParam(0),
    };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Tbl') tex.tbl = parseTexTable(view, s, sz);
        else if (tag === 'TxNo') tex.txNo = parseValueParameter(bytes, view, s, e, 0);
        else if (sz >= 4) {
            const u = readU32(view, s);
            if (tag === 'bEbl') tex.enable = u !== 0;
            else if (tag === 'bScC') tex.screen = u !== 0;
            else if (tag === 'bPT') tex.punchThrough = u !== 0;
            else if (tag === 'bL8') tex.l8 = u !== 0;
            else if (tag === 'UvC') tex.uvC = u;
            else if (tag === 'UvA') tex.uvA = u;
            else if (tag === 'TCCT') tex.tcct = u;
            else if (tag === 'TCAT') tex.tcat = u;
            else if (tag === 'TBUT') tex.tbut = u;
            else if (tag === 'TBVT') tex.tbvt = u;
            else if (tag === 'TFT') tex.tft = u;
            else if (tag === 'TCST' || tag === 'CST') tex.tcst = u;
            else if (tag === 'CScl') tex.cscl = u;
        }
    });
    return tex;
}

function parseTexturePalette(bytes, view, start, end) {
    const pal = {
        enable: false, ebR: true, ebG: true, ebB: true, ebA: true,
        oeR: false, oeG: false, oeB: false, oeA: false,
        patt: 0, ppt: 0, plt: 0, tbt: 0, tft: 0,
        tbl: new Int16Array(0), txNo: makeConstParam(0), offs: makeConstParam(0),
    };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Tbl') pal.tbl = parseTexTable(view, s, sz);
        else if (tag === 'TxNo') pal.txNo = parseValueParameter(bytes, view, s, e, 0);
        else if (tag === 'Offs') pal.offs = parseValueParameter(bytes, view, s, e, 0);
        else if (sz >= 4) {
            const u = readU32(view, s);
            if (tag === 'bEbl') pal.enable = u !== 0;
            else if (tag === 'bEbR') pal.ebR = u !== 0;
            else if (tag === 'bEbG') pal.ebG = u !== 0;
            else if (tag === 'bEbB') pal.ebB = u !== 0;
            else if (tag === 'bEbA') pal.ebA = u !== 0;
            else if (tag === 'bOER') pal.oeR = u !== 0;
            else if (tag === 'bOEG') pal.oeG = u !== 0;
            else if (tag === 'bOEB') pal.oeB = u !== 0;
            else if (tag === 'bOEA') pal.oeA = u !== 0;
            else if (tag === 'PATT') pal.patt = u;
            else if (tag === 'PPT') pal.ppt = u;
            else if (tag === 'PLT') pal.plt = u;
            else if (tag === 'TBT') pal.tbt = u;
            else if (tag === 'TFT') pal.tft = u;
        }
    });
    return pal;
}

function parseTextureDistortion(bytes, view, start, end) {
    const dst = {
        enable: false, uvSt: 0, mask: false, uvSM: 0, l8: false,
        targets: [false, false, false, false, false, false],
        tbut: 0, tbvt: 0, tft: 1,
        tbl: new Int16Array(0), txNo: makeConstParam(0), pow: makeConstParam(0),
    };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Tbl') dst.tbl = parseTexTable(view, s, sz);
        else if (tag === 'TxNo') dst.txNo = parseValueParameter(bytes, view, s, e, 0);
        else if (tag === 'Pow') dst.pow = parseValueParameter(bytes, view, s, e, 0);
        else if (sz >= 4) {
            const u = readU32(view, s);
            if (tag === 'bEbl') dst.enable = u !== 0;
            else if (tag === 'UvSt') dst.uvSt = u;
            else if (tag === 'bMsk') dst.mask = u !== 0;
            else if (tag === 'UvSM') dst.uvSM = u;
            else if (tag === 'bL8') dst.l8 = u !== 0;
            else if (tag === 'TBUT') dst.tbut = u;
            else if (tag === 'TBVT') dst.tbvt = u;
            else if (tag === 'TFT') dst.tft = u;
            else if (tag === 'Tgt1') dst.targets[0] = u !== 0;
            else if (tag === 'Tgt2') dst.targets[1] = u !== 0;
            else if (tag === 'Tgt3') dst.targets[2] = u !== 0;
            else if (tag === 'Tgt4') dst.targets[3] = u !== 0;
            else if (tag === 'Tgt5') dst.targets[4] = u !== 0;
            else if (tag === 'Tgt6') dst.targets[5] = u !== 0;
        }
    });
    return dst;
}

// --- Particle DatP Parsers ---

function parseMassParticleData(bytes, view, start, end) {
    const mp = {
        crCt: 1, crIv: 1, life: 30, lifR: 0,
        tcdu: 1, tcdv: 1, tcai: 0,
        crPT: 0, crDT: 0, dTyp: 2, uvTp: 0, crMd: -1,
        bScL: false, bIfL: false, bORD: false, bTAO: false, bTRU: false, bTRV: false, bTAK: false, bTAR: false,
        bIPR: false, bIUR: false,
        bOPT: false, bFPL: false, bISV: true, bLSC: false, bPLS: false,
        coF: [0, 10, 20, 30],
        coR: [1, 1, 1, 1], coG: [1, 1, 1, 1], coB: [1, 1, 1, 1], coA: [1, 1, 1, 1],
        gssX: 1, gssY: 1, gssZ: 1,
        ggsX: 1, ggsY: 1, ggsZ: 1,
        lMin: 0, lMax: 0, ijA1: 0, ijA2: 0, crA1: 0, crA2: 0,
        siX1: 1, siY1: 1, siZ1: 1, siX2: 1, siY2: 1, siZ2: 1,
        ssX1: 0, ssY1: 0, ssZ1: 0, ssX2: 0, ssY2: 0, ssZ2: 0,
        srX: 1, srY: 1, srZ: 1,
        riX1: 0, riY1: 0, riZ1: 0, riX2: 0, riY2: 0, riZ2: 0,
        rsX1: 0, rsY1: 0, rsZ1: 0, rsX2: 0, rsY2: 0, rsZ2: 0,
        rrX: 1, rrY: 1, rrZ: 1,
        ogaX: 0, ogaY: 0, ogaZ: 0,
        msp1: 0, msp2: 0,
        mvAX: 0, mvAY: 0, mvAZ: 0,
        mvRX: 1, mvRY: 1, mvRZ: 1,
        bpoX: 0, bpoY: 0, bszX: 1, bszY: 1,
        fTyp: 0, fInf: 0, fNS: 12345,
        fArX: 1, fArY: 1, fArZ: 1,
        fFrX: 1, fFrY: 1, fFrZ: 1,
        poVB: 0, poBE: 0, poTB: 0, poTE: 0, poBC: 0,
    };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (sz < 1) return;
        const u8 = readU8(bytes, s);
        const i32 = sz >= 4 ? readI32(view, s) : u8;
        const u32 = sz >= 4 ? readU32(view, s) : u8;
        const f32 = sz >= 4 ? readF32(view, s) : 0;
        switch (tag) {
            case 'CrCt': mp.crCt = u32; break;
            case 'CrIv': mp.crIv = i32; break;
            case 'CrI2': mp.crIv = i32 * 0.1; break;
            case 'CrI3': mp.crIv = f32; break;
            case 'Life': mp.life = u32; break;
            case 'LifR': mp.lifR = u32; break;
            case 'TCDU': mp.tcdu = Math.max(1, u32); break;
            case 'TCDV': mp.tcdv = Math.max(1, u32); break;
            case 'TCAI': mp.tcai = u32; break;
            case 'CrPT': mp.crPT = u32; break;
            case 'CrDT': mp.crDT = u32; break;
            case 'DTyp': mp.dTyp = u32; break;
            case 'UVTp': mp.uvTp = u32; break;
            case 'CrMd': mp.crMd = i32; break;
            case 'bScL': mp.bScL = u32 !== 0; break;
            case 'bIfL': mp.bIfL = u32 !== 0; break;
            case 'bORD': mp.bORD = u32 !== 0; break;
            case 'bTAO': mp.bTAO = u32 !== 0; break;
            case 'bTRU': mp.bTRU = u32 !== 0; break;
            case 'bTRV': mp.bTRV = u32 !== 0; break;
            case 'bTAK': mp.bTAK = u32 !== 0; break;
            case 'bTAR': mp.bTAR = u32 !== 0; break;
            case 'bIPR': mp.bIPR = u32 !== 0; break;
            case 'bIUR': mp.bIUR = u32 !== 0; break;
            case 'bOPT': mp.bOPT = u32 !== 0; break;
            case 'bFPL': mp.bFPL = u32 !== 0; break;
            case 'bISV': mp.bISV = u32 !== 0; break;
            case 'bLSC': mp.bLSC = u32 !== 0; break;
            case 'bPLS': mp.bPLS = u32 !== 0; break;
            case 'CoF1': mp.coF[0] = i32; break;
            case 'CoF2': mp.coF[1] = i32; break;
            case 'CoF3': mp.coF[2] = i32; break;
            case 'CoF4': mp.coF[3] = i32; break;
            case 'CoR1': mp.coR[0] = f32; break;
            case 'CoR2': mp.coR[1] = f32; break;
            case 'CoR3': mp.coR[2] = f32; break;
            case 'CoR4': mp.coR[3] = f32; break;
            case 'CoG1': mp.coG[0] = f32; break;
            case 'CoG2': mp.coG[1] = f32; break;
            case 'CoG3': mp.coG[2] = f32; break;
            case 'CoG4': mp.coG[3] = f32; break;
            case 'CoB1': mp.coB[0] = f32; break;
            case 'CoB2': mp.coB[1] = f32; break;
            case 'CoB3': mp.coB[2] = f32; break;
            case 'CoB4': mp.coB[3] = f32; break;
            case 'CoA1': mp.coA[0] = f32; break;
            case 'CoA2': mp.coA[1] = f32; break;
            case 'CoA3': mp.coA[2] = f32; break;
            case 'CoA4': mp.coA[3] = f32; break;
            case 'GSSX': mp.gssX = f32; break;
            case 'GSSY': mp.gssY = f32; break;
            case 'GSSZ': mp.gssZ = f32; break;
            case 'GGSX': mp.ggsX = f32; break;
            case 'GGSY': mp.ggsY = f32; break;
            case 'GGSZ': mp.ggsZ = f32; break;
            case 'LMin': mp.lMin = f32; break;
            case 'LMax': mp.lMax = f32; break;
            case 'IjA1': mp.ijA1 = f32; break;
            case 'IjA2': mp.ijA2 = f32; break;
            case 'CrA1': mp.crA1 = f32; break;
            case 'CrA2': mp.crA2 = f32; break;
            case 'SIX1': mp.siX1 = f32; break;
            case 'SIY1': mp.siY1 = f32; break;
            case 'SIZ1': mp.siZ1 = f32; break;
            case 'SIX2': mp.siX2 = f32; break;
            case 'SIY2': mp.siY2 = f32; break;
            case 'SIZ2': mp.siZ2 = f32; break;
            case 'SSX1': mp.ssX1 = f32; break;
            case 'SSY1': mp.ssY1 = f32; break;
            case 'SSZ1': mp.ssZ1 = f32; break;
            case 'SSX2': mp.ssX2 = f32; break;
            case 'SSY2': mp.ssY2 = f32; break;
            case 'SSZ2': mp.ssZ2 = f32; break;
            case 'SRX': mp.srX = f32; break;
            case 'SRY': mp.srY = f32; break;
            case 'SRZ': mp.srZ = f32; break;
            case 'RIX1': mp.riX1 = f32; break;
            case 'RIY1': mp.riY1 = f32; break;
            case 'RIZ1': mp.riZ1 = f32; break;
            case 'RIX2': mp.riX2 = f32; break;
            case 'RIY2': mp.riY2 = f32; break;
            case 'RIZ2': mp.riZ2 = f32; break;
            case 'RSX1': mp.rsX1 = f32; break;
            case 'RSY1': mp.rsY1 = f32; break;
            case 'RSZ1': mp.rsZ1 = f32; break;
            case 'RSX2': mp.rsX2 = f32; break;
            case 'RSY2': mp.rsY2 = f32; break;
            case 'RSZ2': mp.rsZ2 = f32; break;
            case 'RRX': mp.rrX = f32; break;
            case 'RRY': mp.rrY = f32; break;
            case 'RRZ': mp.rrZ = f32; break;
            case 'OGAX': mp.ogaX = f32; break;
            case 'OGAY': mp.ogaY = f32; break;
            case 'OGAZ': mp.ogaZ = f32; break;
            case 'MSP1': mp.msp1 = f32; break;
            case 'MSP2': mp.msp2 = f32; break;
            case 'MvAX': mp.mvAX = f32; break;
            case 'MvAY': mp.mvAY = f32; break;
            case 'MvAZ': mp.mvAZ = f32; break;
            case 'MvRX': mp.mvRX = f32; break;
            case 'MvRY': mp.mvRY = f32; break;
            case 'MvRZ': mp.mvRZ = f32; break;
            case 'BPOX': mp.bpoX = f32; break;
            case 'BPOY': mp.bpoY = f32; break;
            case 'BSZX': mp.bszX = f32; break;
            case 'BSZY': mp.bszY = f32; break;
            case 'FTyp': mp.fTyp = u32; break;
            case 'FInf': mp.fInf = f32; break;
            case 'FNS':  mp.fNS = u32; break;
            case 'FArX': mp.fArX = f32; break;
            case 'FArY': mp.fArY = f32; break;
            case 'FArZ': mp.fArZ = f32; break;
            case 'FFrX': mp.fFrX = f32; break;
            case 'FFrY': mp.fFrY = f32; break;
            case 'FFrZ': mp.fFrZ = f32; break;
            case 'POVB': mp.poVB = f32; break;
            case 'POBE': mp.poBE = f32; break;
            case 'POTB': mp.poTB = i32; break;
            case 'POTE': mp.poTE = i32; break;
            case 'PObC': mp.poBC = u32; break;
        }
    });
    return mp;
}

function parseBuiltInModelMesh(bytes, view, start, end) {
    let vertices = null;     // Float32Array [x, y, z, u0, v0, r, g, b, a] per vertex
    let normals = null;      // Float32Array [nx, ny, nz] per vertex
    let uv1 = null;          // Float32Array [u1, v1] per vertex
    let uv2 = null;          // Float32Array [u2, v2] per vertex
    let uv3 = null;          // Float32Array [u3, v3] per vertex
    let uv4 = null;          // Float32Array [u4, v4] per vertex
    let uv5 = null;          // Float32Array [u5, v5] per vertex
    let indices = null;      // Uint16Array
    let emitterVerts = null; // Float32Array [x, y, z, nx, ny, nz] per vertex (VxER/VxEL, 16 bytes/vert)
    let freT = 0, frCB = null, frCE = null, frC = null, frO = null, frD = null;
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if ((tag === 'V2R' || tag === 'V2L' || tag === 'V2MR' || tag === 'V2ML') && sz >= 48) {
            const count = Math.floor(sz / 48);
            // JP OpenGL BuiltInModelParticle::LoadBinary (0x00f087d0) does NOT flip X on V2R.
            vertices = new Float32Array(count * 9);
            normals = new Float32Array(count * 3);
            uv1 = new Float32Array(count * 2);
            uv2 = new Float32Array(count * 2);
            uv3 = new Float32Array(count * 2);
            uv4 = new Float32Array(count * 2);
            uv5 = new Float32Array(count * 2);
            for (let i = 0; i < count; i++) {
                const o = s + i * 48;
                const x = readF32(view, o);
                const y = readF32(view, o + 4);
                const z = readF32(view, o + 8);
                // VertexModel (48 bytes): pos(12) + normal(4) + tangent(4) + color(4) + uv0..uv5(6*4)
                normals[i * 3]     = readI8(bytes, o + 12) / 127;
                normals[i * 3 + 1] = readI8(bytes, o + 13) / 127;
                normals[i * 3 + 2] = readI8(bytes, o + 14) / 127;
                const cr = bytes[o + 20] / 255;
                const cg = bytes[o + 21] / 255;
                const cb = bytes[o + 22] / 255;
                const ca = bytes[o + 23] / 255;
                const u0 = readI16(view, o + 24) / 8192;
                const v0 = readI16(view, o + 26) / 8192;
                const vi = i * 9;
                vertices[vi] = x;
                vertices[vi + 1] = y;
                vertices[vi + 2] = z;
                vertices[vi + 3] = u0;
                vertices[vi + 4] = v0;
                vertices[vi + 5] = cr;
                vertices[vi + 6] = cg;
                vertices[vi + 7] = cb;
                vertices[vi + 8] = ca;
                uv1[i * 2] = readI16(view, o + 28) / 8192;
                uv1[i * 2 + 1] = readI16(view, o + 30) / 8192;
                uv2[i * 2] = readI16(view, o + 32) / 8192;
                uv2[i * 2 + 1] = readI16(view, o + 34) / 8192;
                uv3[i * 2] = readI16(view, o + 36) / 8192;
                uv3[i * 2 + 1] = readI16(view, o + 38) / 8192;
                uv4[i * 2] = readI16(view, o + 40) / 8192;
                uv4[i * 2 + 1] = readI16(view, o + 42) / 8192;
                uv5[i * 2] = readI16(view, o + 44) / 8192;
                uv5[i * 2 + 1] = readI16(view, o + 46) / 8192;
            }
        } else if ((tag === 'Idx' || tag === 'IxD' || tag === 'IxMD') && sz >= 2) {
            const count = sz >> 1;
            indices = new Uint16Array(count);
            for (let i = 0; i < count; i++) indices[i] = readU16(view, s + i * 2);
        } else if ((tag === 'VxER' || tag === 'VxEL') && sz >= 16) {
            const count = Math.floor(sz / 16);
            emitterVerts = new Float32Array(count * 6);
            for (let i = 0; i < count; i++) {
                const o = s + i * 16;
                const vi = i * 6;
                emitterVerts[vi] = readF32(view, o);
                emitterVerts[vi + 1] = readF32(view, o + 4);
                emitterVerts[vi + 2] = readF32(view, o + 8);
                emitterVerts[vi + 3] = readI8(bytes, o + 12) / 127;
                emitterVerts[vi + 4] = readI8(bytes, o + 13) / 127;
                emitterVerts[vi + 5] = readI8(bytes, o + 14) / 127;
            }
        } else if (tag === 'FreT' && sz >= 4) {
            freT = readU32(view, s);
        } else if (tag === 'FrCB') {
            frCB = parseColorCurve(bytes, view, s, e);
        } else if (tag === 'FrCE') {
            frCE = parseColorCurve(bytes, view, s, e);
        } else if (tag === 'FrC') {
            frC = parseValueParameter(bytes, view, s, e, 1);
        } else if (tag === 'FrO') {
            frO = parseValueParameter(bytes, view, s, e, 0);
        } else if (tag === 'FrD') {
            frD = parseAxis3(bytes, view, s, e, 0);
        }
    });
    const falloff = freT > 0 ? { type: freT, colB: frCB, colE: frCE, coeff: frC, offset: frO, dir: frD } : null;
    return { vertices, normals, uv1, uv2, uv3, uv4, uv5, indices, emitterVerts, falloff };
}

function parseParticle(bytes, view, start, end) {
    const ptcl = {
        type: 4, // PrV2
        dMod: 1, // Blend mode
        dFac: 2, // Face culling: 0=CullBack(Front), 1=CullFront(Back), 2=Both
        bill: 0, // 0=local, 1=billboard
        dPri: 0,
        uvSets: [],
        dwSz: null, dwPs: null, dwRt: null, dwCl: null,
        tCo1: null, tCo2: null, tCo3: null, tPlt: null, tDs1: null,
        quad: null, simple: null, mass: null, builtInModel: null, polyline: null, ring: null,
    };

    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'PrV2' && sz >= 4) ptcl.type = readU32(view, s);
        else if (tag === 'DMod' && sz >= 4) ptcl.dMod = readU32(view, s);
        else if (tag === 'DFac' && sz >= 4) ptcl.dFac = readU32(view, s);
        else if (tag === 'Bill' && sz >= 4) ptcl.bill = readU32(view, s);
        else if (tag === 'DPri' && sz >= 4) ptcl.dPri = readI32(view, s);
        else if (tag === 'TUvS') ptcl.uvSets.push(parseTextureUvSet(bytes, view, s, e));
        else if (tag === 'DwSz') ptcl.dwSz = parseAxis3(bytes, view, s, e, 1);
        else if (tag === 'DwPs') ptcl.dwPs = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'DwRt') ptcl.dwRt = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'DwCl') ptcl.dwCl = parseColorCurve(bytes, view, s, e);
        else if (tag === 'TCo1') ptcl.tCo1 = parseTextureColor(bytes, view, s, e);
        else if (tag === 'TCo2') ptcl.tCo2 = parseTextureColor(bytes, view, s, e);
        else if (tag === 'TCo3') ptcl.tCo3 = parseTextureColor(bytes, view, s, e);
        else if (tag === 'TPlt') ptcl.tPlt = parseTexturePalette(bytes, view, s, e);
        else if (tag === 'TDs1') ptcl.tDs1 = parseTextureDistortion(bytes, view, s, e);
        else if (tag === 'DatP') {
            if (ptcl.type === 4) {
                const q = { sizX: 0.5, sizY: 0.5, pvtX: 0, pvtY: 0, pvtZ: 0, bAt1: false, atU1: 1, atV1: 1, atI1: 1, atE1: 1, atLO: false, atRS: false };
                iterChunks(bytes, view, s, e, (dt, ds, de, dsz) => {
                    if (dsz < 4) return;
                    if (dt === 'SizX') q.sizX = readF32(view, ds);
                    else if (dt === 'SizY') q.sizY = readF32(view, ds);
                    else if (dt === 'PvtX') q.pvtX = readF32(view, ds);
                    else if (dt === 'PvtY') q.pvtY = readF32(view, ds);
                    else if (dt === 'PvtZ') q.pvtZ = readF32(view, ds);
                    else if (dt === 'bAt1') q.bAt1 = readU32(view, ds) !== 0;
                    else if (dt === 'AtU1') q.atU1 = Math.max(1, readU32(view, ds));
                    else if (dt === 'AtV1') q.atV1 = Math.max(1, readU32(view, ds));
                    else if (dt === 'AtI1') q.atI1 = Math.max(1, readU32(view, ds));
                    else if (dt === 'AtE1') q.atE1 = Math.max(1, readU32(view, ds));
                    else if (dt === 'AtLO') q.atLO = readU32(view, ds) !== 0;
                    else if (dt === 'AtRS') q.atRS = readU32(view, ds) !== 0;
                });
                ptcl.quad = q;
            } else if (ptcl.type === 11) {
                const sp = { uvT: 0, divU: 1, divV: 1, anmI: 1, sizX: 1, sizY: 1, pivX: 0, pivY: 0, bRXY: false, bRZ: true, bIPR: false };
                iterChunks(bytes, view, s, e, (dt, ds, de, dsz) => {
                    if (dsz < 4) return;
                    if (dt === 'UvT') sp.uvT = readU32(view, ds);
                    else if (dt === 'DivU') sp.divU = Math.max(1, readU32(view, ds));
                    else if (dt === 'DivV') sp.divV = Math.max(1, readU32(view, ds));
                    else if (dt === 'AnmI') sp.anmI = Math.max(1, readU32(view, ds));
                    else if (dt === 'SizX') sp.sizX = readF32(view, ds);
                    else if (dt === 'SizY') sp.sizY = readF32(view, ds);
                    else if (dt === 'PivX') sp.pivX = readF32(view, ds);
                    else if (dt === 'PivY') sp.pivY = readF32(view, ds);
                    else if (dt === 'bRXY') sp.bRXY = readU32(view, ds) !== 0;
                    else if (dt === 'bRZ') sp.bRZ = readU32(view, ds) !== 0;
                    else if (dt === 'bIPR') sp.bIPR = readU32(view, ds) !== 0;
                });
                ptcl.simple = sp;
            } else if (ptcl.type === 12) {
                iterChunks(bytes, view, s, e, (dt, ds, de) => {
                    if (dt === 'MPDt') ptcl.mass = parseMassParticleData(bytes, view, ds, de);
                });
            } else if (ptcl.type === 13) {
                ptcl.builtInModel = parseBuiltInModelMesh(bytes, view, s, e);
            } else if (ptcl.type === 2) {
                ptcl.modelIdx = 0;
                iterChunks(bytes, view, s, e, (dt, ds, de, dsz) => {
                    if (dt === 'List' && dsz >= 2) ptcl.modelIdx = readU16(view, ds);
                });
            } else if (ptcl.type === 6) {
                const rg = {
                    ptCn: 16, bECE: false, bTcR: false, bCV1: false,
                    colC: null, colI: null, colO: null,
                    rad: makeConstParam(1), wid: makeConstParam(0.5), widI: makeConstParam(0), widO: makeConstParam(0),
                    hei: makeConstParam(0), heiI: makeConstParam(0), heiO: makeConstParam(0),
                };
                iterChunks(bytes, view, s, e, (dt, ds, de, dsz) => {
                    if (dt === 'ColC') rg.colC = parseColorCurve(bytes, view, ds, de);
                    else if (dt === 'ColI') rg.colI = parseColorCurve(bytes, view, ds, de);
                    else if (dt === 'ColO') rg.colO = parseColorCurve(bytes, view, ds, de);
                    else if (dt === 'Rad') rg.rad = parseValueParameter(bytes, view, ds, de, 1);
                    else if (dt === 'Wid') rg.wid = parseValueParameter(bytes, view, ds, de, 0.5);
                    else if (dt === 'WidI') rg.widI = parseValueParameter(bytes, view, ds, de, 0);
                    else if (dt === 'WidO') rg.widO = parseValueParameter(bytes, view, ds, de, 0);
                    else if (dt === 'Hei') rg.hei = parseValueParameter(bytes, view, ds, de, 0);
                    else if (dt === 'HeiI') rg.heiI = parseValueParameter(bytes, view, ds, de, 0);
                    else if (dt === 'HeiO') rg.heiO = parseValueParameter(bytes, view, ds, de, 0);
                    else if (dsz >= 4) {
                        if (dt === 'PtCn') rg.ptCn = Math.max(3, readU32(view, ds));
                        else if (dt === 'bECE') rg.bECE = readU32(view, ds) !== 0;
                        else if (dt === 'bTcR') rg.bTcR = readU32(view, ds) !== 0;
                        else if (dt === 'bCV1') rg.bCV1 = readU32(view, ds) !== 0;
                    }
                });
                ptcl.ring = rg;
            } else if (ptcl.type === 7 || ptcl.type === 8) {
                const pl = {
                    polyType: 0, axis: 0, ptCn: 8,
                    wid: makeConstParam(0.3), len: makeConstParam(1.0),
                    colH: null, colC: null, colT: null,
                    tsXA: 0, tsXB: 0, tsYA: 0, tsYB: 0, tsZA: 0, tsZB: 0,
                    tcXA: 0, tcXB: 0, tcYA: 0, tcYB: 0, tcZA: 0, tcZB: 0,
                    tgXA: 0, tgXB: 0, tgYA: 0, tgYB: 0, tgZA: 0, tgZB: 0,
                    tcBP: 0.5,
                };
                iterChunks(bytes, view, s, e, (dt, ds, de, dsz) => {
                    if (dt === 'Wid') pl.wid = parseValueParameter(bytes, view, ds, de, 0.3);
                    else if (dt === 'Len') pl.len = parseValueParameter(bytes, view, ds, de, 1.0);
                    else if (dt === 'ColH') pl.colH = parseColorCurve(bytes, view, ds, de);
                    else if (dt === 'ColC') pl.colC = parseColorCurve(bytes, view, ds, de);
                    else if (dt === 'ColT') pl.colT = parseColorCurve(bytes, view, ds, de);
                    else if (dsz >= 4) {
                        if (dt === 'Type') pl.polyType = readU32(view, ds);
                        else if (dt === 'Axis') pl.axis = readU32(view, ds);
                        else if (dt === 'PtCn') pl.ptCn = Math.max(2, readU32(view, ds));
                        else if (dt === 'TSXA') pl.tsXA = readF32(view, ds);
                        else if (dt === 'TSXB') pl.tsXB = readF32(view, ds);
                        else if (dt === 'TSYA') pl.tsYA = readF32(view, ds);
                        else if (dt === 'TSYB') pl.tsYB = readF32(view, ds);
                        else if (dt === 'TSZA') pl.tsZA = readF32(view, ds);
                        else if (dt === 'TSZB') pl.tsZB = readF32(view, ds);
                        else if (dt === 'TCXA') pl.tcXA = readF32(view, ds);
                        else if (dt === 'TCXB') pl.tcXB = readF32(view, ds);
                        else if (dt === 'TCYA') pl.tcYA = readF32(view, ds);
                        else if (dt === 'TCYB') pl.tcYB = readF32(view, ds);
                        else if (dt === 'TCZA') pl.tcZA = readF32(view, ds);
                        else if (dt === 'TCZB') pl.tcZB = readF32(view, ds);
                        else if (dt === 'TGXA') pl.tgXA = readF32(view, ds);
                        else if (dt === 'TGXB') pl.tgXB = readF32(view, ds);
                        else if (dt === 'TGYA') pl.tgYA = readF32(view, ds);
                        else if (dt === 'TGYB') pl.tgYB = readF32(view, ds);
                        else if (dt === 'TGZA') pl.tgZA = readF32(view, ds);
                        else if (dt === 'TGZB') pl.tgZB = readF32(view, ds);
                        else if (dt === 'TCBP') pl.tcBP = readF32(view, ds);
                    }
                });
                ptcl.polyline = pl;
            }
        }
    });
    return ptcl;
}

// --- Emitter Parser ---

function parseEmitter(bytes, view, start, end) {
    const emit = {
        type: 2, // EmV1: 1=Model, 2=Point, 3=Cone, 4=Disk, 5=Sphere, 6=Cyl, 7=ConeMdl, 9=Plane
        geUIs: [],
        geTIs: [],
        lRot: null,
        mdlN: 0,
        gnCT: 0, // 0=CenterToPoint, 1=PointAlongNormal, 2=PointAlongAnyAxis
        gnPT: 0, // 0=Random, 1=Sequence
        pnts: null,
        ijSp: makeConstParam(0),
        radI: makeConstParam(0),
        radO: makeConstParam(0),
        len: makeConstParam(1),
        ijAI: makeConstParam(0),
        ijAO: makeConstParam(0),
        size: { link: 0, x: makeConstParam(1), y: makeConstParam(1), z: makeConstParam(1) },
    };

    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'EmV1' && sz >= 4) emit.type = readU32(view, s);
        else if (tag === 'LRot') emit.lRot = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'GeUI') {
            const g = {
                enable: true, tgUI: -1, apCl: 2, apCd: 2,
                apbS: true, apbR: true, apbT: true,
                bLSF: false, bLfS: false, geIT: 0, geIC: 1, geIP: 100, geSD: 0, ust: 0,
                ovLf: 0, lif: 30, lifR: 0,
            };
            iterChunks(bytes, view, s, e, (gt, gs, ge, gsz) => {
                if (gsz < 4) return;
                const u = readU32(view, gs);
                const i = readI32(view, gs);
                if (gt === 'bEbl') g.enable = u !== 0;
                else if (gt === 'TgUI') g.tgUI = i;
                else if (gt === 'ApCl') g.apCl = u;
                else if (gt === 'ApCd') g.apCd = u;
                else if (gt === 'ApbS') g.apbS = u !== 0;
                else if (gt === 'ApbR') g.apbR = u !== 0;
                else if (gt === 'ApbT') g.apbT = u !== 0;
                else if (gt === 'bLSF') g.bLSF = u !== 0;
                else if (gt === 'bLfS') g.bLfS = u !== 0;
                else if (gt === 'GeIT') g.geIT = u;
                else if (gt === 'GeIC') g.geIC = u;
                else if (gt === 'GeIP') g.geIP = u;
                else if (gt === 'GeSD') g.geSD = u;
                else if (gt === 'UST') g.ust = u;
                else if (gt === 'OvLf') g.ovLf = u;
                else if (gt === 'Lif') g.lif = u;
                else if (gt === 'LifR') g.lifR = u;
            });
            emit.geUIs.push(g);
        } else if (tag === 'GeTI') {
            const gt = { enable: true, tgtI: 0, stFr: 0, edFr: 60, bLpP: false, gnIv: 0, gnDI: 0, vlSc: 1, gCnt: makeConstParam(1) };
            iterChunks(bytes, view, s, e, (tk, ts, te, tsz) => {
                if (tk === 'GCnt') gt.gCnt = parseValueParameter(bytes, view, ts, te, 1);
                else if (tsz >= 4) {
                    if (tk === 'Enbl') gt.enable = readU32(view, ts) !== 0;
                    else if (tk === 'TgtI') gt.tgtI = readI32(view, ts);
                    else if (tk === 'StFr') gt.stFr = readI32(view, ts);
                    else if (tk === 'EdFr') gt.edFr = readI32(view, ts);
                    else if (tk === 'bLpP') gt.bLpP = readU32(view, ts) !== 0;
                    else if (tk === 'GnIv') gt.gnIv = readU32(view, ts);
                    else if (tk === 'GnDI') gt.gnDI = readU32(view, ts);
                    else if (tk === 'VlSc') gt.vlSc = readF32(view, ts);
                }
            });
            emit.geTIs.push(gt);
        } else if (tag === 'DatE') {
            iterChunks(bytes, view, s, e, (dk, ds, de, dsz) => {
                if (dk === 'IjSp') emit.ijSp = parseValueParameter(bytes, view, ds, de, 0);
                else if (dk === 'RadI') emit.radI = parseValueParameter(bytes, view, ds, de, 0);
                else if (dk === 'RadO' || dk === 'Rad') emit.radO = parseValueParameter(bytes, view, ds, de, 0);
                else if (dk === 'Len') emit.len = parseValueParameter(bytes, view, ds, de, 1);
                else if (dk === 'IjAI') emit.ijAI = parseValueParameter(bytes, view, ds, de, 0);
                else if (dk === 'IjAO' || dk === 'IjA') emit.ijAO = parseValueParameter(bytes, view, ds, de, 0);
                else if (dk === 'Size') emit.size = parseAxis3(bytes, view, ds, de, 1);
                else if (dk === 'MdlN' && dsz >= 4) emit.mdlN = readI32(view, ds);
                else if (dk === 'GnCT' && dsz >= 4) emit.gnCT = readU32(view, ds);
                else if (dk === 'GnPT' && dsz >= 4) emit.gnPT = readU32(view, ds);
                else if (dk === 'Pnts' && dsz >= 16) {
                    const count = Math.floor(dsz / 16);
                    const arr = new Float32Array(count * 6);
                    for (let i = 0; i < count; i++) {
                        const o = ds + i * 16;
                        const vi = i * 6;
                        arr[vi]     = readF32(view, o);
                        arr[vi + 1] = readF32(view, o + 4);
                        arr[vi + 2] = readF32(view, o + 8);
                        arr[vi + 3] = readI8(bytes, o + 12) / 127;
                        arr[vi + 4] = readI8(bytes, o + 13) / 127;
                        arr[vi + 5] = readI8(bytes, o + 14) / 127;
                    }
                    emit.pnts = arr;
                }
            });
        }
    });
    return emit;
}

// --- Unit & Timeline Parsers ---

function parseUnit(bytes, view, start, end) {
    const unit = {
        name: '',
        life: 60,
        lpSt: 0,
        lpEd: 0,
        rotO: 4, // ZXY default
        trsO: 0, // SRT default
        bPCo: false, bPSc: true, bPRo: false, bPPo: true,
        scl: null, rot: null, pos: null, col: null,
        graG: null, graL: null, res: null,
        emitters: [],
        particles: [],
    };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Name') unit.name = readCString(bytes, s, e);
        else if (tag === 'Life' && sz >= 4) unit.life = readI32(view, s);
        else if (tag === 'LpSt' && sz >= 4) unit.lpSt = readI32(view, s);
        else if (tag === 'LpEd' && sz >= 4) unit.lpEd = readI32(view, s);
        else if (tag === 'RotO' && sz >= 4) unit.rotO = readU32(view, s);
        else if (tag === 'TrsO' && sz >= 4) unit.trsO = readU32(view, s);
        else if (tag === 'bPCo' && sz >= 4) unit.bPCo = readU32(view, s) !== 0;
        else if (tag === 'bPSc' && sz >= 4) unit.bPSc = readU32(view, s) !== 0;
        else if (tag === 'bPRo' && sz >= 4) unit.bPRo = readU32(view, s) !== 0;
        else if (tag === 'bPPo' && sz >= 4) unit.bPPo = readU32(view, s) !== 0;
        else if (tag === 'Scl') unit.scl = parseAxis3(bytes, view, s, e, 1);
        else if (tag === 'Rot') unit.rot = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'Pos') unit.pos = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'Col') unit.col = parseColorCurve(bytes, view, s, e);
        else if (tag === 'GraG') unit.graG = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'GraL') unit.graL = parseAxis3(bytes, view, s, e, 0);
        else if (tag === 'Res') unit.res = parseAxis3(bytes, view, s, e, 1);
        else if (tag === 'Emit') unit.emitters.push(parseEmitter(bytes, view, s, e));
        else if (tag === 'Ptcl') unit.particles.push(parseParticle(bytes, view, s, e));
    });
    return unit;
}

function parseTimeline(bytes, view, start, end) {
    const tmln = { len: -1, lpSt: 0, lpEd: 0, items: [] };
    iterChunks(bytes, view, start, end, (tag, s, e, sz) => {
        if (tag === 'Len' && sz >= 4) tmln.len = readI32(view, s);
        else if (tag === 'LpSt' && sz >= 4) tmln.lpSt = readI32(view, s);
        else if (tag === 'LpEd' && sz >= 4) tmln.lpEd = readI32(view, s);
        else if (tag === 'TmlI') {
            const item = { enable: true, type: 0, lct: 0, tgtI: -1, stFr: 0, edFr: 60, hasClip: false };
            iterChunks(bytes, view, s, e, (it, is, ie, isz) => {
                if (it === 'Clip') item.hasClip = true;
                else if (isz >= 4) {
                    if (it === 'bEna') item.enable = readU32(view, is) !== 0;
                    else if (it === 'Type') item.type = readU32(view, is);
                    else if (it === 'LCT') item.lct = readU32(view, is);
                    else if (it === 'TgtI') item.tgtI = readI32(view, is);
                    else if (it === 'StFr') item.stFr = readU32(view, is);
                    else if (it === 'EdFr') item.edFr = readU32(view, is);
                }
            });
            tmln.items.push(item);
        }
    });
    return tmln;
}

export function parseVfxb(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer, bytes.byteOffset, bytes.byteLength);

    let name = '';
    let life = -1;
    let trigMask = 0;
    const triggerLives = new Int32Array(32);
    let cmpsPayload = null;

    iterChunks(bytes, view, 0, bytes.length, (tag, s, e, sz) => {
        if (tag === 'Name') name = readCString(bytes, s, e);
        else if (tag === 'Life' && sz >= 4) life = readI32(view, s);
        else if (tag === 'Trig' && sz >= 4) trigMask = readU32(view, s);
        else if (tag.length === 4 && tag.startsWith('TL') && sz >= 4) {
            const idx = parseInt(tag.slice(2), 10) - 1;
            if (idx >= 0 && idx < 32) triggerLives[idx] = readI32(view, s);
        } else if (tag === 'CMPS' && sz >= 16) {
            const ctype = readU32(view, s + 4);
            const usize = readU32(view, s + 8);
            const csize = readU32(view, s + 12);
            if (ctype === 1) {
                cmpsPayload = decompressLz4Block(bytes.subarray(s + 16, s + 16 + csize), usize);
            }
        }
    });

    const innerBytes = cmpsPayload || bytes;
    const innerView = new DataView(innerBytes.buffer, innerBytes.byteOffset, innerBytes.byteLength);

    const units = [];
    const timelines = [];
    const models = [];
    // Package-level pivot transform & color (SPFXCore::Runtime::Package::DataConstruction @ 0x00f18b30)
    const pivot = { sx: 1, sy: 1, sz: 1, rx: 0, ry: 0, rz: 0, px: 0, py: 0, pz: 0, cr: 1, cg: 1, cb: 1, ca: 1 };
    // SchT chunks (0..31) explicitly map each 1-based trigger to its timeline index (TlNo),
    // which is NOT guaranteed to match sequential trigMask bit order (SPFXCore::Runtime::Package::LoadVfxbBinary @ 0x00f15ef0).
    const schTMap = new Map();
    let schTIdx = 0;
    iterChunks(innerBytes, innerView, 0, innerBytes.length, (tag, s, e, sz) => {
        if (tag === 'Unit') units.push(parseUnit(innerBytes, innerView, s, e));
        else if (tag === 'Tmln') timelines.push(parseTimeline(innerBytes, innerView, s, e));
        else if (tag === 'Mdl') models.push(parseBuiltInModelMesh(innerBytes, innerView, s, e));
        else if (tag === 'SchT') {
            let tlNo = -1;
            iterChunks(innerBytes, innerView, s, e, (st, ss, se, ssz) => {
                if (st === 'TlNo' && ssz >= 1) tlNo = innerView.getInt8(ss);
            });
            if (tlNo >= 0) schTMap.set(schTIdx + 1, tlNo);
            schTIdx++;
        } else if (sz >= 4 && tag.length === 4 && tag.startsWith('Pv')) {
            const v = readF32(innerView, s);
            switch (tag) {
                case 'PvSx': pivot.sx = v; break;
                case 'PvSy': pivot.sy = v; break;
                case 'PvSz': pivot.sz = v; break;
                case 'PvRx': pivot.rx = v; break;
                case 'PvRy': pivot.ry = v; break;
                case 'PvRz': pivot.rz = v; break;
                case 'PvPx': pivot.px = v; break;
                case 'PvPy': pivot.py = v; break;
                case 'PvPz': pivot.pz = v; break;
                case 'PvCr': pivot.cr = v; break;
                case 'PvCg': pivot.cg = v; break;
                case 'PvCb': pivot.cb = v; break;
                case 'PvCa': pivot.ca = v; break;
            }
        }
    });

    const triggerToTimeline = new Map();
    if (schTMap.size > 0) {
        for (const [trig, tlNo] of schTMap) {
            if (tlNo < timelines.length) triggerToTimeline.set(trig, tlNo);
        }
    } else {
        // Fallback if no SchT chunks exist: map active trigMask bits sequentially to timelines[].
        let tIdx = 0;
        for (let bit = 0; bit < 32; bit++) {
            if ((trigMask & (1 << bit)) !== 0) {
                if (tIdx < timelines.length) {
                    triggerToTimeline.set(bit + 1, tIdx);
                }
                tIdx++;
            }
        }
    }

    return { name, life, trigMask, triggerLives, triggerToTimeline, units, timelines, models, pivot };
}

// --- .mobile.vfxt Texture Decoder (DDS L8/BGRA32 + KTX RGBA8_ETC2_EAC) ---

function clampByte(v) {
    return v < 0 ? 0 : (v > 255 ? 255 : v);
}

// ETC2/EAC tables (Khronos OpenGL ES 3.0 spec, Appendix C)
const ETC1_MOD_TABLE = [
    [2, 8, -2, -8],
    [5, 17, -5, -17],
    [9, 29, -9, -29],
    [13, 42, -13, -42],
    [18, 60, -18, -60],
    [24, 80, -24, -80],
    [33, 106, -33, -106],
    [47, 183, -47, -183],
];
const ETC2_DIST_TABLE = [3, 6, 11, 16, 23, 32, 41, 64];
const EAC_MOD_TABLE = [
    [-3, -6, -9, -15, 2, 5, 8, 14],
    [-3, -7, -10, -13, 2, 6, 9, 12],
    [-2, -5, -8, -13, 1, 4, 7, 12],
    [-2, -4, -6, -13, 1, 3, 5, 12],
    [-3, -6, -8, -12, 2, 5, 7, 11],
    [-3, -7, -9, -11, 2, 6, 8, 10],
    [-4, -7, -8, -11, 3, 6, 7, 10],
    [-3, -5, -8, -11, 2, 4, 7, 10],
    [-2, -6, -8, -10, 1, 5, 7, 9],
    [-2, -5, -8, -10, 1, 4, 7, 9],
    [-2, -4, -8, -10, 1, 3, 7, 9],
    [-2, -5, -7, -10, 1, 4, 6, 9],
    [-3, -4, -7, -10, 2, 3, 6, 9],
    [-1, -2, -3, -10, 0, 1, 2, 9],
    [-4, -6, -8, -9, 3, 5, 7, 8],
    [-3, -5, -7, -9, 2, 4, 6, 8],
];

function extend4to8(v) { return (v << 4) | v; }
function extend5to8(v) { return (v << 3) | (v >>> 2); }
function extend6to8(v) { return (v << 2) | (v >>> 4); }
function extend7to8(v) { return (v << 1) | (v >>> 6); }

function decodeEtc2RgbBlock(src, off, dst, bx, by, w, h) {
    const b0 = src[off], b1 = src[off + 1], b2 = src[off + 2], b3 = src[off + 3];
    const diff = (b3 & 2) !== 0;
    const flip = (b3 & 1) !== 0;
    const hi = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    const lo = ((src[off + 4] << 24) | (src[off + 5] << 16) | (src[off + 6] << 8) | src[off + 7]) >>> 0;

    let mode = 0; // 0=ETC1, 1=T, 2=H, 3=Planar
    let r1, g1, b1c, r2, g2, b2c;
    if (diff) {
        r1 = (b0 >>> 3) & 31;
        let dr = b0 & 7; if (dr >= 4) dr -= 8;
        g1 = (b1 >>> 3) & 31;
        let dg = b1 & 7; if (dg >= 4) dg -= 8;
        b1c = (b2 >>> 3) & 31;
        let db = b2 & 7; if (db >= 4) db -= 8;
        r2 = r1 + dr;
        g2 = g1 + dg;
        b2c = b1c + db;
        if (r2 < 0 || r2 > 31) mode = 1;
        else if (g2 < 0 || g2 > 31) mode = 2;
        else if (b2c < 0 || b2c > 31) mode = 3;
    }

    if (mode === 3) {
        // Planar mode (Khronos OpenGL ES 3.0 spec Table C.14, bits 63..0 = hi[31..0] : lo[31..0])
        const ro = extend6to8((hi >>> 25) & 63);
        const go = extend7to8(((hi >>> 18) & 64) | ((hi >>> 17) & 63));
        const bo = extend6to8(((hi >>> 11) & 32) | ((hi >>> 8) & 24) | ((hi >>> 7) & 7));
        const rh = extend6to8(((hi >>> 1) & 62) | (hi & 1));
        const gh = extend7to8((lo >>> 25) & 127);
        const bh = extend6to8((lo >>> 19) & 63);
        const rv = extend6to8((lo >>> 13) & 63);
        const gv = extend7to8((lo >>> 6) & 127);
        const bv = extend6to8(lo & 63);
        for (let py = 0; py < 4; py++) {
            const yy = by + py;
            if (yy >= h) continue;
            for (let px = 0; px < 4; px++) {
                const xx = bx + px;
                if (xx >= w) continue;
                const di = (yy * w + xx) * 4;
                dst[di] = clampByte((px * (rh - ro) + py * (rv - ro) + 4 * ro + 2) >> 2);
                dst[di + 1] = clampByte((px * (gh - go) + py * (gv - go) + 4 * go + 2) >> 2);
                dst[di + 2] = clampByte((px * (bh - bo) + py * (bv - bo) + 4 * bo + 2) >> 2);
            }
        }
        return;
    }

    if (mode === 1) {
        // T mode
        const cr1 = extend4to8(((b0 >>> 1) & 12) | (b0 & 3));
        const cg1 = extend4to8((b1 >>> 4) & 15);
        const cb1 = extend4to8(b1 & 15);
        const cr2 = extend4to8((b2 >>> 4) & 15);
        const cg2 = extend4to8(b2 & 15);
        const cb2 = extend4to8((b3 >>> 4) & 15);
        const dist = ETC2_DIST_TABLE[((b3 >>> 1) & 6) | (b3 & 1)];
        const pal = [
            [cr1, cg1, cb1],
            [clampByte(cr2 + dist), clampByte(cg2 + dist), clampByte(cb2 + dist)],
            [cr2, cg2, cb2],
            [clampByte(cr2 - dist), clampByte(cg2 - dist), clampByte(cb2 - dist)],
        ];
        for (let px = 0; px < 4; px++) {
            const xx = bx + px;
            if (xx >= w) continue;
            for (let py = 0; py < 4; py++) {
                const yy = by + py;
                if (yy >= h) continue;
                const bit = px * 4 + py;
                const idx = (((lo >>> (bit + 16)) & 1) << 1) | ((lo >>> bit) & 1);
                const c = pal[idx];
                const di = (yy * w + xx) * 4;
                dst[di] = c[0]; dst[di + 1] = c[1]; dst[di + 2] = c[2];
            }
        }
        return;
    }

    if (mode === 2) {
        // H mode
        const cr1 = extend4to8((b0 >>> 3) & 15);
        const cg1 = extend4to8(((b0 & 7) << 1) | ((b1 >>> 4) & 1));
        const cb1 = extend4to8((b1 & 8) | ((b1 & 3) << 1) | ((b2 >>> 7) & 1));
        const cr2 = extend4to8((b2 >>> 3) & 15);
        const cg2 = extend4to8(((b2 & 7) << 1) | ((b3 >>> 7) & 1));
        const cb2 = extend4to8((b3 >>> 3) & 15);
        const c1val = (cr1 << 16) | (cg1 << 8) | cb1;
        const c2val = (cr2 << 16) | (cg2 << 8) | cb2;
        const dist = ETC2_DIST_TABLE[(b3 & 4) | ((b3 & 1) << 1) | (c1val >= c2val ? 1 : 0)];
        const pal = [
            [clampByte(cr1 + dist), clampByte(cg1 + dist), clampByte(cb1 + dist)],
            [clampByte(cr1 - dist), clampByte(cg1 - dist), clampByte(cb1 - dist)],
            [clampByte(cr2 + dist), clampByte(cg2 + dist), clampByte(cb2 + dist)],
            [clampByte(cr2 - dist), clampByte(cg2 - dist), clampByte(cb2 - dist)],
        ];
        for (let px = 0; px < 4; px++) {
            const xx = bx + px;
            if (xx >= w) continue;
            for (let py = 0; py < 4; py++) {
                const yy = by + py;
                if (yy >= h) continue;
                const bit = px * 4 + py;
                const idx = (((lo >>> (bit + 16)) & 1) << 1) | ((lo >>> bit) & 1);
                const c = pal[idx];
                const di = (yy * w + xx) * 4;
                dst[di] = c[0]; dst[di + 1] = c[1]; dst[di + 2] = c[2];
            }
        }
        return;
    }

    // ETC1 Individual / Differential mode
    let c0r, c0g, c0b, c1r, c1g, c1b;
    if (diff) {
        c0r = extend5to8(r1); c0g = extend5to8(g1); c0b = extend5to8(b1c);
        c1r = extend5to8(r2); c1g = extend5to8(g2); c1b = extend5to8(b2c);
    } else {
        c0r = extend4to8(b0 >>> 4); c0g = extend4to8(b1 >>> 4); c0b = extend4to8(b2 >>> 4);
        c1r = extend4to8(b0 & 15);  c1g = extend4to8(b1 & 15);  c1b = extend4to8(b2 & 15);
    }
    const t0 = ETC1_MOD_TABLE[(b3 >>> 5) & 7];
    const t1 = ETC1_MOD_TABLE[(b3 >>> 2) & 7];
    for (let px = 0; px < 4; px++) {
        const xx = bx + px;
        if (xx >= w) continue;
        for (let py = 0; py < 4; py++) {
            const yy = by + py;
            if (yy >= h) continue;
            const bit = px * 4 + py;
            const idx = (((lo >>> (bit + 16)) & 1) << 1) | ((lo >>> bit) & 1);
            const sub = flip ? (py >= 2) : (px >= 2);
            const mod = sub ? t1[idx] : t0[idx];
            const di = (yy * w + xx) * 4;
            dst[di] = clampByte((sub ? c1r : c0r) + mod);
            dst[di + 1] = clampByte((sub ? c1g : c0g) + mod);
            dst[di + 2] = clampByte((sub ? c1b : c0b) + mod);
        }
    }
}

function decodeEacAlphaBlock(src, off, dst, bx, by, w, h) {
    const base = src[off];
    const mult = src[off + 1] >>> 4;
    const tbl = EAC_MOD_TABLE[src[off + 1] & 15];
    // 48-bit index stream in src[off+2..off+7], MSB first, 3 bits per pixel in column-major order
    const hi24 = (src[off + 2] << 16) | (src[off + 3] << 8) | src[off + 4];
    const lo24 = (src[off + 5] << 16) | (src[off + 6] << 8) | src[off + 7];
    for (let px = 0; px < 4; px++) {
        const xx = bx + px;
        if (xx >= w) continue;
        for (let py = 0; py < 4; py++) {
            const yy = by + py;
            if (yy >= h) continue;
            const pIdx = px * 4 + py;
            const shift = 45 - pIdx * 3;
            const idx = shift >= 24
                ? ((hi24 >>> (shift - 24)) & 7)
                : (shift <= 21 ? ((lo24 >>> shift) & 7) : (((hi24 & 1) << 2) | (lo24 >>> 22)));
            const a = clampByte(base + tbl[idx] * mult);
            dst[(yy * w + xx) * 4 + 3] = a;
        }
    }
}

function decodeKtxEtc2Rgba(bytes, start, end) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
    const w = view.getUint32(36, true);
    const h = view.getUint32(40, true);
    const kvBytes = view.getUint32(60, true);
    const dataOff = start + 64 + kvBytes + 4; // skip imageSize u32
    const rgba = new Uint8Array(w * h * 4);
    const bw = Math.ceil(w / 4);
    const bh = Math.ceil(h / 4);
    let p = dataOff;
    for (let ty = 0; ty < bh; ty++) {
        for (let tx = 0; tx < bw; tx++) {
            if (p + 16 > end) break;
            decodeEacAlphaBlock(bytes, p, rgba, tx * 4, ty * 4, w, h);
            decodeEtc2RgbBlock(bytes, p + 8, rgba, tx * 4, ty * 4, w, h);
            p += 16;
        }
    }
    return { width: w, height: h, rgba };
}

function decodeDds(bytes, start, end) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, end - start);
    const h = view.getUint32(12, true);
    const w = view.getUint32(16, true);
    const pfFlags = view.getUint32(80, true);
    const bpp = view.getUint32(88, true);
    const dataStart = start + 128;
    const rgba = new Uint8Array(w * h * 4);

    if ((pfFlags & 0x20000) && bpp === 8) {
        // 8-bit Luminance -> store as (L, L, L, 255) matching GL_LUMINANCE
        const count = Math.min(w * h, end - dataStart);
        for (let i = 0; i < count; i++) {
            const lum = bytes[dataStart + i];
            const o = i * 4;
            rgba[o] = lum;
            rgba[o + 1] = lum;
            rgba[o + 2] = lum;
            rgba[o + 3] = 255;
        }
        return { width: w, height: h, rgba };
    }
    if (bpp === 32) {
        const rMask = view.getUint32(92, true);
        const isBgra = (rMask === 0x00ff0000);
        const count = Math.min(w * h, (end - dataStart) >> 2);
        for (let i = 0; i < count; i++) {
            const s = dataStart + i * 4;
            const o = i * 4;
            if (isBgra) {
                rgba[o] = bytes[s + 2];
                rgba[o + 1] = bytes[s + 1];
                rgba[o + 2] = bytes[s];
                rgba[o + 3] = bytes[s + 3];
            } else {
                rgba[o] = bytes[s];
                rgba[o + 1] = bytes[s + 1];
                rgba[o + 2] = bytes[s + 2];
                rgba[o + 3] = bytes[s + 3];
            }
        }
        return { width: w, height: h, rgba };
    }
    return null;
}

export function parseVfxt(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer, bytes.byteOffset, bytes.byteLength);
    const textures = [];

    iterChunks(bytes, view, 0, bytes.length, (tag, s, e) => {
        if (tag !== 'Tex') return;
        let decoded = null;
        let etcSlice = null;
        iterChunks(bytes, view, s, e, (ct, cs, ce) => {
            if (ct === 'RGBA' && ce - cs >= 128 && bytes[cs] === 0x44 && bytes[cs + 1] === 0x44 && bytes[cs + 2] === 0x53) {
                decoded = decodeDds(bytes, cs, ce);
            } else if (ct === 'ETC' && ce - cs >= 68 && bytes[cs] === 0xab && bytes[cs + 1] === 0x4b) {
                etcSlice = [cs, ce];
            }
        });
        if (!decoded && etcSlice) {
            decoded = decodeKtxEtc2Rgba(bytes, etcSlice[0], etcSlice[1]);
        }
        textures.push(decoded);
    });

    return textures;
}
