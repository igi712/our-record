// magica/js/engine/mpeg1-decoder.js — Streaming ISO/IEC 11172-2 MPEG-1 Video + CRI Sofdec.Prime decoder.
//
// Supports standard MPEG-1 (mpeg_dcprec = 8) and CRI Sofdec.Prime extended intra DC precision
// (mpeg_dcprec = 9..11, e.g. Iroha's movie_1001.usm with mpeg_dcprec = 11), outputting planar I420
// frames in display order (with I/P/B reordering) suitable for direct WebCodecs VideoFrame upload.

const ZIG_ZAG = new Uint8Array([
     0,  1,  8, 16,  9,  2,  3, 10,
    17, 24, 32, 25, 18, 11,  4,  5,
    12, 19, 26, 33, 40, 48, 41, 34,
    27, 20, 13,  6,  7, 14, 21, 28,
    35, 42, 49, 56, 57, 50, 43, 36,
    29, 22, 15, 23, 30, 37, 44, 51,
    58, 59, 52, 45, 38, 31, 39, 46,
    53, 60, 61, 54, 47, 55, 62, 63
]);

const DEFAULT_INTRA_QUANT_MATRIX = new Uint8Array([
     8, 16, 19, 22, 26, 27, 29, 34,
    16, 16, 22, 24, 27, 29, 34, 37,
    19, 22, 26, 27, 29, 34, 34, 38,
    22, 22, 26, 27, 29, 34, 37, 40,
    22, 26, 27, 29, 32, 35, 40, 48,
    26, 27, 29, 32, 35, 40, 48, 58,
    26, 27, 29, 34, 38, 46, 56, 69,
    27, 29, 35, 38, 46, 56, 69, 83
]);

const DEFAULT_NON_INTRA_QUANT_MATRIX = new Uint8Array(64).fill(16);

// Helper to build fast O(1) lookup tables from [bitString, value] pairs.
function buildVlcTable(entries, maxBits) {
    const size = 1 << maxBits;
    const values = new Int32Array(size).fill(-1);
    const lengths = new Uint8Array(size);
    for (const [bits, val] of entries) {
        const len = bits.length;
        const code = parseInt(bits, 2);
        const shift = maxBits - len;
        const base = code << shift;
        const count = 1 << shift;
        for (let i = 0; i < count; i++) {
            values[base + i] = val;
            lengths[base + i] = len;
        }
    }
    return { values, lengths, maxBits };
}

// ISO 11172-2 Table B.1: Macroblock Address Increment (max 11 bits)
// 34 = stuffing, 35 = escape (+33)
const VLC_MB_ADDR_INC = buildVlcTable([
    ['1', 1], ['011', 2], ['010', 3], ['0011', 4], ['0010', 5],
    ['00011', 6], ['00010', 7], ['0000111', 8], ['0000110', 9],
    ['00001011', 10], ['00001010', 11], ['00001001', 12], ['00001000', 13],
    ['00000111', 14], ['00000110', 15], ['0000010111', 16], ['0000010110', 17],
    ['0000010101', 18], ['0000010100', 19], ['0000010011', 20], ['0000010010', 21],
    ['00000100011', 22], ['00000100010', 23], ['00000100001', 24], ['00000100000', 25],
    ['00000011111', 26], ['00000011110', 27], ['00000011101', 28], ['00000011100', 29],
    ['00000011011', 30], ['00000011010', 31], ['00000011001', 32], ['00000011000', 33],
    ['00000001111', 34], // stuffing
    ['00000001000', 35], // escape
], 11);

// Macroblock type flags: bit0=quant, bit1=motionFwd, bit2=motionBwd, bit3=pattern, bit4=intra
const MB_QUANT = 1;
const MB_FWD = 2;
const MB_BWD = 4;
const MB_PATTERN = 8;
const MB_INTRA = 16;

// ISO 11172-2 Table B.2a/b/c: Macroblock Type
const VLC_MB_TYPE_I = buildVlcTable([
    ['1', MB_INTRA],
    ['01', MB_QUANT | MB_INTRA],
], 2);

const VLC_MB_TYPE_P = buildVlcTable([
    ['1', MB_FWD | MB_PATTERN],
    ['01', MB_PATTERN],
    ['001', MB_FWD],
    ['00011', MB_INTRA],
    ['00010', MB_QUANT | MB_FWD | MB_PATTERN],
    ['00001', MB_QUANT | MB_PATTERN],
    ['000001', MB_QUANT | MB_INTRA],
], 6);

const VLC_MB_TYPE_B = buildVlcTable([
    ['10', MB_FWD | MB_BWD],
    ['11', MB_FWD | MB_BWD | MB_PATTERN],
    ['010', MB_BWD],
    ['011', MB_BWD | MB_PATTERN],
    ['0010', MB_FWD],
    ['0011', MB_FWD | MB_PATTERN],
    ['00011', MB_INTRA],
    ['00010', MB_QUANT | MB_FWD | MB_BWD | MB_PATTERN],
    ['000011', MB_QUANT | MB_FWD | MB_PATTERN],
    ['000010', MB_QUANT | MB_BWD | MB_PATTERN],
    ['000001', MB_QUANT | MB_INTRA],
], 6);

// ISO 11172-2 Table B.4: Motion Vector Code (-16..+16, max 11 bits)
const VLC_MOTION = buildVlcTable([
    ['1', 0],
    ['010', 1], ['011', -1],
    ['0010', 2], ['0011', -2],
    ['00010', 3], ['00011', -3],
    ['0000110', 4], ['0000111', -4],
    ['00001010', 5], ['00001011', -5],
    ['00001000', 6], ['00001001', -6],
    ['00000110', 7], ['00000111', -7],
    ['0000010110', 8], ['0000010111', -8],
    ['0000010100', 9], ['0000010101', -9],
    ['0000010010', 10], ['0000010011', -10],
    ['00000100010', 11], ['00000100011', -11],
    ['00000100000', 12], ['00000100001', -12],
    ['00000011110', 13], ['00000011111', -13],
    ['00000011100', 14], ['00000011101', -14],
    ['00000011010', 15], ['00000011011', -15],
    ['00000011000', 16], ['00000011001', -16],
], 11);

// ISO 11172-2 Table B.9: Coded Block Pattern (max 9 bits)
const VLC_CBP = buildVlcTable([
    ['111', 60], ['1101', 4], ['1100', 8], ['1011', 16], ['1010', 32],
    ['10011', 12], ['10010', 48], ['10001', 20], ['10000', 40], ['01111', 28],
    ['01110', 44], ['01101', 52], ['01100', 56], ['01011', 1], ['01010', 61],
    ['01001', 2], ['01000', 62], ['001111', 24], ['001110', 36], ['001101', 3],
    ['001100', 63], ['0010111', 5], ['0010110', 9], ['0010101', 17], ['0010100', 33],
    ['0010011', 6], ['0010010', 10], ['0010001', 18], ['0010000', 34],
    ['00011111', 7], ['00011110', 11], ['00011101', 19], ['00011100', 35],
    ['00011011', 13], ['00011010', 49], ['00011001', 21], ['00011000', 41],
    ['00010111', 14], ['00010110', 50], ['00010101', 22], ['00010100', 42],
    ['00010011', 15], ['00010010', 51], ['00010001', 23], ['00010000', 43],
    ['00001111', 25], ['00001110', 37], ['00001101', 26], ['00001100', 38],
    ['00001011', 29], ['00001010', 45], ['00001001', 53], ['00001000', 57],
    ['00000111', 30], ['00000110', 46], ['00000101', 54], ['00000100', 58],
    ['000000111', 31], ['000000110', 47], ['000000101', 55], ['000000100', 59],
    ['000000011', 27], ['000000010', 39],
], 9);

// ISO 13818-2 Table B.12 (superset of ISO 11172-2 Table B.5a for 8..11-bit CRI Sofdec.Prime DC precision)
const VLC_DC_SIZE_LUM = buildVlcTable([
    ['100', 0], ['00', 1], ['01', 2], ['101', 3], ['110', 4],
    ['1110', 5], ['11110', 6], ['111110', 7], ['1111110', 8],
    ['11111110', 9], ['111111110', 10], ['111111111', 11],
], 9);

// ISO 13818-2 Table B.13 (superset of ISO 11172-2 Table B.5b for 8..11-bit CRI Sofdec.Prime DC precision)
const VLC_DC_SIZE_CHROM = buildVlcTable([
    ['00', 0], ['01', 1], ['10', 2], ['110', 3], ['1110', 4],
    ['11110', 5], ['111110', 6], ['1111110', 7], ['11111110', 8],
    ['111111110', 9], ['1111111110', 10], ['1111111111', 11],
], 10);

// ISO 11172-2 Table B.14: DCT Coefficients (packed as (run << 8) | level; -2 = EOB, -3 = ESCAPE)
// Max code length without sign bit is 16 bits, split into 2-stage lookup:
// Stage 1: 8-bit prefix table (handles lengths 2..8 directly, or signals stage 2 for 000000xx prefixes)
// Stage 2: 12-bit suffix table after 4 leading zeros (handles lengths 9..16 directly in O(1))
const DCT_COEFF_EOB = -2;
const DCT_COEFF_ESC = -3;

const DCT_TABLE_ZERO_ENTRIES = [
    ['10', DCT_COEFF_EOB],
    ['000001', DCT_COEFF_ESC],
    ['11', (0 << 8) | 1],
    ['011', (1 << 8) | 1],
    ['0100', (0 << 8) | 2],
    ['0101', (2 << 8) | 1],
    ['00101', (0 << 8) | 3],
    ['00111', (3 << 8) | 1],
    ['00110', (4 << 8) | 1],
    ['000110', (1 << 8) | 2],
    ['000111', (5 << 8) | 1],
    ['000101', (6 << 8) | 1],
    ['000100', (7 << 8) | 1],
    ['0000110', (0 << 8) | 4],
    ['0000100', (2 << 8) | 2],
    ['0000111', (8 << 8) | 1],
    ['0000101', (9 << 8) | 1],
    ['00100110', (0 << 8) | 5],
    ['00100001', (0 << 8) | 6],
    ['00100101', (1 << 8) | 3],
    ['00100100', (3 << 8) | 2],
    ['00100111', (10 << 8) | 1],
    ['00100011', (11 << 8) | 1],
    ['00100010', (12 << 8) | 1],
    ['00100000', (13 << 8) | 1],
    ['0000001010', (0 << 8) | 7],
    ['0000001100', (1 << 8) | 4],
    ['0000001011', (2 << 8) | 3],
    ['0000001111', (4 << 8) | 2],
    ['0000001001', (5 << 8) | 2],
    ['0000001110', (14 << 8) | 1],
    ['0000001101', (15 << 8) | 1],
    ['0000001000', (16 << 8) | 1],
    ['000000011101', (0 << 8) | 8],
    ['000000011000', (0 << 8) | 9],
    ['000000010011', (0 << 8) | 10],
    ['000000010000', (0 << 8) | 11],
    ['000000011011', (1 << 8) | 5],
    ['000000010100', (2 << 8) | 4],
    ['000000011100', (3 << 8) | 3],
    ['000000010010', (4 << 8) | 3],
    ['000000011110', (6 << 8) | 2],
    ['000000010101', (7 << 8) | 2],
    ['000000010001', (8 << 8) | 2],
    ['000000011111', (17 << 8) | 1],
    ['000000011010', (18 << 8) | 1],
    ['000000011001', (19 << 8) | 1],
    ['000000010111', (20 << 8) | 1],
    ['000000010110', (21 << 8) | 1],
    ['0000000011010', (0 << 8) | 12],
    ['0000000011001', (0 << 8) | 13],
    ['0000000011000', (0 << 8) | 14],
    ['0000000010111', (0 << 8) | 15],
    ['0000000010110', (1 << 8) | 6],
    ['0000000010101', (1 << 8) | 7],
    ['0000000010100', (2 << 8) | 5],
    ['0000000010011', (3 << 8) | 4],
    ['0000000010010', (5 << 8) | 3],
    ['0000000010001', (9 << 8) | 2],
    ['0000000010000', (10 << 8) | 2],
    ['0000000011111', (22 << 8) | 1],
    ['0000000011110', (23 << 8) | 1],
    ['0000000011101', (24 << 8) | 1],
    ['0000000011100', (25 << 8) | 1],
    ['0000000011011', (26 << 8) | 1],
    ['00000000011111', (0 << 8) | 16],
    ['00000000011110', (0 << 8) | 17],
    ['00000000011101', (0 << 8) | 18],
    ['00000000011100', (0 << 8) | 19],
    ['00000000011011', (0 << 8) | 20],
    ['00000000011010', (0 << 8) | 21],
    ['00000000011001', (0 << 8) | 22],
    ['00000000011000', (0 << 8) | 23],
    ['00000000010111', (0 << 8) | 24],
    ['00000000010110', (0 << 8) | 25],
    ['00000000010101', (0 << 8) | 26],
    ['00000000010100', (0 << 8) | 27],
    ['00000000010011', (0 << 8) | 28],
    ['00000000010010', (0 << 8) | 29],
    ['00000000010001', (0 << 8) | 30],
    ['00000000010000', (0 << 8) | 31],
    ['000000000011111', (1 << 8) | 8],
    ['000000000011110', (1 << 8) | 9],
    ['000000000011101', (1 << 8) | 10],
    ['000000000011100', (1 << 8) | 11],
    ['000000000011011', (1 << 8) | 12],
    ['000000000011010', (1 << 8) | 13],
    ['000000000011001', (1 << 8) | 14],
    ['000000000011000', (0 << 8) | 32],
    ['000000000010111', (0 << 8) | 33],
    ['000000000010110', (0 << 8) | 34],
    ['000000000010101', (0 << 8) | 35],
    ['000000000010100', (0 << 8) | 36],
    ['000000000010011', (0 << 8) | 37],
    ['000000000010010', (0 << 8) | 38],
    ['000000000010001', (0 << 8) | 39],
    ['000000000010000', (0 << 8) | 40],
    ['0000000000011111', (27 << 8) | 1],
    ['0000000000011110', (28 << 8) | 1],
    ['0000000000011101', (29 << 8) | 1],
    ['0000000000011100', (30 << 8) | 1],
    ['0000000000011011', (31 << 8) | 1],
    ['0000000000011010', (11 << 8) | 2],
    ['0000000000011001', (12 << 8) | 2],
    ['0000000000011000', (13 << 8) | 2],
    ['0000000000010111', (14 << 8) | 2],
    ['0000000000010110', (15 << 8) | 2],
    ['0000000000010101', (16 << 8) | 2],
    ['0000000000010100', (6 << 8) | 3],
    ['0000000000010011', (1 << 8) | 15],
    ['0000000000010010', (1 << 8) | 16],
    ['0000000000010001', (1 << 8) | 17],
    ['0000000000010000', (1 << 8) | 18],
];

const DCT_SHORT_ZERO = buildVlcTable(
    DCT_TABLE_ZERO_ENTRIES.filter(([b]) => b.length <= 8),
    8
);
const DCT_LONG_ZERO = buildVlcTable(
    DCT_TABLE_ZERO_ENTRIES.filter(([b]) => b.length > 8).map(([b, v]) => [b.slice(4), v]),
    12
);

// Fast Chen-Wang integer IDCT constants (same precision as libmpeg2 / jsmpeg)
const W1 = 2841; // 2048 * sqrt(2) * cos(1*pi/16)
const W2 = 2676; // 2048 * sqrt(2) * cos(2*pi/16)
const W3 = 2408; // 2048 * sqrt(2) * cos(3*pi/16)
const W5 = 1609; // 2048 * sqrt(2) * cos(5*pi/16)
const W6 = 1108; // 2048 * sqrt(2) * cos(6*pi/16)
const W7 = 565;  // 2048 * sqrt(2) * cos(7*pi/16)

function idct8x8(block) {
    // 1D IDCT on rows
    for (let i = 0; i < 64; i += 8) {
        let x1 = block[i + 4] << 11;
        let x2 = block[i + 6];
        let x3 = block[i + 2];
        let x4 = block[i + 1];
        let x5 = block[i + 7];
        let x6 = block[i + 5];
        let x7 = block[i + 3];

        if ((x1 | x2 | x3 | x4 | x5 | x6 | x7) === 0) {
            const v = block[i] << 3;
            block[i] = v; block[i + 1] = v; block[i + 2] = v; block[i + 3] = v;
            block[i + 4] = v; block[i + 5] = v; block[i + 6] = v; block[i + 7] = v;
            continue;
        }

        let x0 = (block[i] << 11) + 128;

        // First stage
        let x8 = W7 * (x4 + x5);
        x4 = x8 + (W1 - W7) * x4;
        x5 = x8 - (W1 + W7) * x5;
        x8 = W3 * (x6 + x7);
        x6 = x8 - (W3 - W5) * x6;
        x7 = x8 - (W3 + W5) * x7;

        // Second stage
        x8 = x0 + x1;
        x0 -= x1;
        x1 = W6 * (x3 + x2);
        x2 = x1 - (W2 + W6) * x2;
        x3 = x1 + (W2 - W6) * x3;
        x1 = x4 + x6;
        x4 -= x6;
        x6 = x5 + x7;
        x5 -= x7;

        // Third stage
        x7 = x8 + x3;
        x8 -= x3;
        x3 = x0 + x2;
        x0 -= x2;
        x2 = (181 * (x4 + x5) + 128) >> 8;
        x4 = (181 * (x4 - x5) + 128) >> 8;

        // Fourth stage
        block[i]     = (x7 + x1) >> 8;
        block[i + 1] = (x3 + x2) >> 8;
        block[i + 2] = (x0 + x4) >> 8;
        block[i + 3] = (x8 + x6) >> 8;
        block[i + 4] = (x8 - x6) >> 8;
        block[i + 5] = (x0 - x4) >> 8;
        block[i + 6] = (x3 - x2) >> 8;
        block[i + 7] = (x7 - x1) >> 8;
    }

    // 1D IDCT on columns
    for (let i = 0; i < 8; i++) {
        let x1 = block[i + 32] << 8;
        let x2 = block[i + 48];
        let x3 = block[i + 16];
        let x4 = block[i + 8];
        let x5 = block[i + 56];
        let x6 = block[i + 40];
        let x7 = block[i + 24];

        if ((x1 | x2 | x3 | x4 | x5 | x6 | x7) === 0) {
            const v = (block[i] + 32) >> 6;
            block[i] = v; block[i + 8] = v; block[i + 16] = v; block[i + 24] = v;
            block[i + 32] = v; block[i + 40] = v; block[i + 48] = v; block[i + 56] = v;
            continue;
        }

        let x0 = (block[i] << 8) + 8192;

        // First stage
        let x8 = W7 * (x4 + x5) + 4;
        x4 = (x8 + (W1 - W7) * x4) >> 3;
        x5 = (x8 - (W1 + W7) * x5) >> 3;
        x8 = W3 * (x6 + x7) + 4;
        x6 = (x8 - (W3 - W5) * x6) >> 3;
        x7 = (x8 - (W3 + W5) * x7) >> 3;

        // Second stage
        x8 = x0 + x1;
        x0 -= x1;
        x1 = W6 * (x3 + x2) + 4;
        x2 = (x1 - (W2 + W6) * x2) >> 3;
        x3 = (x1 + (W2 - W6) * x3) >> 3;
        x1 = x4 + x6;
        x4 -= x6;
        x6 = x5 + x7;
        x5 -= x7;

        // Third stage
        x7 = x8 + x3;
        x8 -= x3;
        x3 = x0 + x2;
        x0 -= x2;
        x2 = (181 * (x4 + x5) + 128) >> 8;
        x4 = (181 * (x4 - x5) + 128) >> 8;

        // Fourth stage
        block[i]      = (x7 + x1) >> 14;
        block[i + 8]  = (x3 + x2) >> 14;
        block[i + 16] = (x0 + x4) >> 14;
        block[i + 24] = (x8 + x6) >> 14;
        block[i + 32] = (x8 - x6) >> 14;
        block[i + 40] = (x0 - x4) >> 14;
        block[i + 48] = (x3 - x2) >> 14;
        block[i + 56] = (x7 - x1) >> 14;
    }
}

class BitReader {
    constructor(bytes) {
        this.bytes = bytes;
        this.byteLength = bytes.byteLength;
        this.bitLength = bytes.byteLength * 8;
        this.index = 0; // bit index
    }

    hasBits(n) {
        return this.index + n <= this.bitLength;
    }

    peekBits(n) {
        const idx = this.index;
        let byteOff = idx >> 3;
        const bitOff = idx & 7;
        if (byteOff + 4 <= this.byteLength) {
            const b = this.bytes;
            const w = ((b[byteOff] << 24) | (b[byteOff + 1] << 16) | (b[byteOff + 2] << 8) | b[byteOff + 3]) >>> 0;
            const shifted = (w << bitOff) >>> (32 - n);
            if (bitOff + n <= 32) return shifted;
            const extra = (bitOff + n) - 32;
            const nextByte = byteOff + 4 < this.byteLength ? b[byteOff + 4] : 0;
            return ((shifted | (nextByte >>> (8 - extra))) >>> 0);
        }
        let val = 0;
        let rem = n;
        let curBit = bitOff;
        while (rem > 0) {
            const byte = byteOff < this.byteLength ? this.bytes[byteOff] : 0;
            const take = Math.min(rem, 8 - curBit);
            val = (val << take) | ((byte >>> (8 - curBit - take)) & ((1 << take) - 1));
            rem -= take;
            curBit += take;
            if (curBit >= 8) {
                curBit = 0;
                byteOff++;
            }
        }
        return val >>> 0;
    }

    readBits(n) {
        const v = this.peekBits(n);
        this.index += n;
        return v;
    }

    readBit() {
        const idx = this.index++;
        const byteOff = idx >> 3;
        if (byteOff >= this.byteLength) return 0;
        return (this.bytes[byteOff] >>> (7 - (idx & 7))) & 1;
    }

    skip(n) {
        this.index += n;
    }

    readVlc(table) {
        const peek = this.peekBits(table.maxBits);
        const len = table.lengths[peek];
        if (len === 0) return -1;
        this.index += len;
        return table.values[peek];
    }

    findNextStartCode() {
        let i = (this.index + 7) >> 3;
        const b = this.bytes;
        const end = this.byteLength - 3;
        while (i <= end) {
            if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) {
                this.index = (i + 4) * 8;
                return b[i + 3];
            }
            i++;
        }
        this.index = this.bitLength;
        return -1;
    }
}

export class Mpeg1SofdecDecoder {
    constructor(videoInfo, onFrame) {
        this.videoInfo = videoInfo || {};
        this.onFrame = onFrame;

        this.width = videoInfo?.width || 0;
        this.height = videoInfo?.height || 0;
        this.codedWidth = 0;
        this.codedHeight = 0;
        this.mbWidth = 0;
        this.mbHeight = 0;
        this.chromaWidth = 0;
        this.chromaHeight = 0;

        this.rate = videoInfo?.framerate_n || 30000;
        this.scale = videoInfo?.framerate_d || 1000;
        this.dcPrecision = Math.max(8, Math.min(11, Number(videoInfo?.mpeg_dcprec) || 8));

        this.intraQuantMatrix = new Uint8Array(DEFAULT_INTRA_QUANT_MATRIX);
        this.nonIntraQuantMatrix = new Uint8Array(DEFAULT_NON_INTRA_QUANT_MATRIX);

        this.forwardRef = null;
        this.backwardRef = null;
        this.bFrame = null;
        this.hasBackwardRef = false;
        this.displayFrameIndex = 0;

        this.blockData = new Int32Array(64);
    }

    ensureBuffers(width, height) {
        const mbW = (width + 15) >> 4;
        const mbH = (height + 15) >> 4;
        const codedW = mbW << 4;
        const codedH = mbH << 4;
        if (this.forwardRef && this.codedWidth === codedW && this.codedHeight === codedH) {
            this.width = width;
            this.height = height;
            return;
        }
        this.width = width;
        this.height = height;
        this.mbWidth = mbW;
        this.mbHeight = mbH;
        this.codedWidth = codedW;
        this.codedHeight = codedH;
        this.chromaWidth = codedW >> 1;
        this.chromaHeight = codedH >> 1;

        const allocPlaneSet = () => ({
            y: new Uint8Array(codedW * codedH),
            cb: new Uint8Array(this.chromaWidth * this.chromaHeight),
            cr: new Uint8Array(this.chromaWidth * this.chromaHeight),
        });
        this.forwardRef = allocPlaneSet();
        this.backwardRef = allocPlaneSet();
        this.bFrame = allocPlaneSet();
        this.hasBackwardRef = false;
    }

    packI420(frame) {
        const w = this.width;
        const h = this.height;
        const cw = (w + 1) >> 1;
        const ch = (h + 1) >> 1;
        const ySize = w * h;
        const cSize = cw * ch;
        const out = new Uint8Array(ySize + cSize * 2);

        if (w === this.codedWidth && h === this.codedHeight) {
            out.set(frame.y, 0);
            out.set(frame.cb, ySize);
            out.set(frame.cr, ySize + cSize);
        } else {
            const srcStrideY = this.codedWidth;
            for (let row = 0; row < h; row++) {
                out.set(frame.y.subarray(row * srcStrideY, row * srcStrideY + w), row * w);
            }
            const srcStrideC = this.chromaWidth;
            let uOff = ySize;
            let vOff = ySize + cSize;
            for (let row = 0; row < ch; row++) {
                out.set(frame.cb.subarray(row * srcStrideC, row * srcStrideC + cw), uOff);
                out.set(frame.cr.subarray(row * srcStrideC, row * srcStrideC + cw), vOff);
                uOff += cw;
                vOff += cw;
            }
        }
        return out;
    }

    emitDisplayFrame(frame) {
        if (!frame || !this.onFrame) return;
        const timestampUs = Math.round(((this.displayFrameIndex * this.scale) / this.rate) * 1e6);
        const durationUs = Math.round((this.scale / this.rate) * 1e6);
        this.displayFrameIndex++;
        this.onFrame({
            i420: this.packI420(frame),
            width: this.width,
            height: this.height,
            timestampUs,
            durationUs,
        });
    }

    decodeChunk(payload) {
        if (!payload || payload.byteLength < 4) return;
        const br = new BitReader(payload);
        let code = br.findNextStartCode();
        while (code !== -1) {
            if (code === 0xB3) {
                this.parseSequenceHeader(br);
                code = br.findNextStartCode();
            } else if (code === 0xB2) {
                this.parseUserData(br);
                code = br.findNextStartCode();
            } else if (code === 0x00) {
                code = this.decodePicture(br);
            } else {
                code = br.findNextStartCode();
            }
        }
    }

    flush() {
        if (this.hasBackwardRef && this.backwardRef) {
            this.emitDisplayFrame(this.backwardRef);
            this.hasBackwardRef = false;
        }
    }

    parseSequenceHeader(br) {
        const w = br.readBits(12);
        const h = br.readBits(12);
        br.skip(4 + 4 + 18 + 1 + 10 + 1); // aspect, rate, bitrate, marker, vbv, constrained
        if (br.readBit()) {
            for (let i = 0; i < 64; i++) {
                this.intraQuantMatrix[ZIG_ZAG[i]] = br.readBits(8);
            }
        } else {
            this.intraQuantMatrix.set(DEFAULT_INTRA_QUANT_MATRIX);
        }
        if (br.readBit()) {
            for (let i = 0; i < 64; i++) {
                this.nonIntraQuantMatrix[ZIG_ZAG[i]] = br.readBits(8);
            }
        } else {
            this.nonIntraQuantMatrix.fill(16);
        }
        if (w > 0 && h > 0) {
            this.ensureBuffers(w, h);
        }
    }

    parseUserData(br) {
        // Optional TMPGEXS/IDCPREC metadata (e.g. "IDCPREC\00000000800000003" -> 8 + 3 = 11-bit DC)
        const startByte = br.index >> 3;
        const bytes = br.bytes;
        const limit = Math.min(bytes.byteLength, startByte + 96);
        let ascii = '';
        for (let i = startByte; i < limit; i++) {
            if (i + 2 < limit && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) break;
            const c = bytes[i];
            ascii += (c >= 32 && c < 127) ? String.fromCharCode(c) : ' ';
        }
        const m = /IDCPREC\s+00000008([0-9A-Fa-f]{8})/.exec(ascii);
        if (m) {
            const extra = parseInt(m[1], 16);
            if (extra >= 0 && extra <= 3) {
                this.dcPrecision = 8 + extra;
            }
        }
    }

    decodePicture(br) {
        if (!this.forwardRef) {
            if (this.width > 0 && this.height > 0) {
                this.ensureBuffers(this.width, this.height);
            } else {
                return br.findNextStartCode();
            }
        }

        br.skip(10); // temporal_reference
        const pictureType = br.readBits(3);
        br.skip(16); // vbv_delay

        let fullPelFwd = 0;
        let fwdRSize = 0;
        let fwdF = 1;
        let fullPelBwd = 0;
        let bwdRSize = 0;
        let bwdF = 1;

        if (pictureType === 2 || pictureType === 3) {
            fullPelFwd = br.readBit();
            const fCode = br.readBits(3);
            fwdRSize = Math.max(0, fCode - 1);
            fwdF = 1 << fwdRSize;
        }
        if (pictureType === 3) {
            fullPelBwd = br.readBit();
            const bCode = br.readBits(3);
            bwdRSize = Math.max(0, bCode - 1);
            bwdF = 1 << bwdRSize;
        }
        while (br.readBit()) {
            br.skip(8);
        }

        let targetFrame;
        if (pictureType === 1 || pictureType === 2) {
            if (this.hasBackwardRef) {
                this.emitDisplayFrame(this.backwardRef);
            }
            const tmp = this.forwardRef;
            this.forwardRef = this.backwardRef;
            this.backwardRef = tmp;
            this.hasBackwardRef = true;
            targetFrame = this.backwardRef;
        } else if (pictureType === 3) {
            targetFrame = this.bFrame;
        } else {
            return br.findNextStartCode();
        }

        const dcReset = 1 << (this.dcPrecision - 1);
        const intraDcMult = 8 >> (this.dcPrecision - 8);
        const mbW = this.mbWidth;
        const mbTotal = mbW * this.mbHeight;

        let code = br.findNextStartCode();
        while (code >= 0x01 && code <= 0xAF) {
            const sliceRow = code - 1;
            let quantScale = br.readBits(5);
            while (br.readBit()) {
                br.skip(8);
            }

            let dcPredY = dcReset;
            let dcPredCb = dcReset;
            let dcPredCr = dcReset;
            let mvFwdH = 0;
            let mvFwdV = 0;
            let mvBwdH = 0;
            let mvBwdV = 0;
            let prevBFlags = 0;

            let mbAddr = sliceRow * mbW - 1;

            while (br.hasBits(23) && br.peekBits(23) !== 0) {
                let inc = 0;
                while (true) {
                    const v = br.readVlc(VLC_MB_ADDR_INC);
                    if (v < 0) {
                        inc = -1;
                        break;
                    }
                    if (v === 34) continue; // stuffing
                    if (v === 35) {
                        inc += 33;
                        continue;
                    }
                    inc += v;
                    break;
                }
                if (inc <= 0) break;

                // Handle skipped macroblocks
                if (inc > 1) {
                    dcPredY = dcPredCb = dcPredCr = dcReset;
                    if (pictureType === 2) {
                        mvFwdH = 0;
                        mvFwdV = 0;
                        for (let s = 1; s < inc; s++) {
                            const skipAddr = mbAddr + s;
                            if (skipAddr >= 0 && skipAddr < mbTotal) {
                                const sx = skipAddr % mbW;
                                const sy = (skipAddr / mbW) | 0;
                                this.copyMacroblock(targetFrame, this.forwardRef, sx, sy, 0, 0, false);
                            }
                        }
                    } else if (pictureType === 3) {
                        const doFwd = (prevBFlags & MB_FWD) !== 0;
                        const doBwd = (prevBFlags & MB_BWD) !== 0;
                        for (let s = 1; s < inc; s++) {
                            const skipAddr = mbAddr + s;
                            if (skipAddr >= 0 && skipAddr < mbTotal) {
                                const sx = skipAddr % mbW;
                                const sy = (skipAddr / mbW) | 0;
                                if (doFwd && doBwd) {
                                    this.copyMacroblock(targetFrame, this.forwardRef, sx, sy, mvFwdH, mvFwdV, false);
                                    this.copyMacroblock(targetFrame, this.backwardRef, sx, sy, mvBwdH, mvBwdV, true);
                                } else if (doFwd) {
                                    this.copyMacroblock(targetFrame, this.forwardRef, sx, sy, mvFwdH, mvFwdV, false);
                                } else if (doBwd) {
                                    this.copyMacroblock(targetFrame, this.backwardRef, sx, sy, mvBwdH, mvBwdV, false);
                                }
                            }
                        }
                    }
                }

                mbAddr += inc;
                if (mbAddr < 0 || mbAddr >= mbTotal) break;
                const mbX = mbAddr % mbW;
                const mbY = (mbAddr / mbW) | 0;

                const mbType = pictureType === 1
                    ? br.readVlc(VLC_MB_TYPE_I)
                    : (pictureType === 2 ? br.readVlc(VLC_MB_TYPE_P) : br.readVlc(VLC_MB_TYPE_B));
                if (mbType < 0) break;

                const isIntra = (mbType & MB_INTRA) !== 0;
                const hasFwd = (mbType & MB_FWD) !== 0;
                const hasBwd = (mbType & MB_BWD) !== 0;
                const hasPattern = (mbType & MB_PATTERN) !== 0;

                if (mbType & MB_QUANT) {
                    quantScale = br.readBits(5);
                }

                if (hasFwd) {
                    mvFwdH = this.decodeMotionComponent(br, mvFwdH, fwdRSize, fwdF, fullPelFwd);
                    mvFwdV = this.decodeMotionComponent(br, mvFwdV, fwdRSize, fwdF, fullPelFwd);
                } else if (pictureType === 2 && !isIntra) {
                    mvFwdH = 0;
                    mvFwdV = 0;
                }

                if (hasBwd) {
                    mvBwdH = this.decodeMotionComponent(br, mvBwdH, bwdRSize, bwdF, fullPelBwd);
                    mvBwdV = this.decodeMotionComponent(br, mvBwdV, bwdRSize, bwdF, fullPelBwd);
                }

                if (isIntra) {
                    mvFwdH = mvFwdV = mvBwdH = mvBwdV = 0;
                    prevBFlags = 0;
                } else {
                    dcPredY = dcPredCb = dcPredCr = dcReset;
                    if (pictureType === 3) {
                        prevBFlags = mbType & (MB_FWD | MB_BWD);
                    }
                    if (hasFwd && hasBwd) {
                        this.copyMacroblock(targetFrame, this.forwardRef, mbX, mbY, mvFwdH, mvFwdV, false);
                        this.copyMacroblock(targetFrame, this.backwardRef, mbX, mbY, mvBwdH, mvBwdV, true);
                    } else if (hasFwd) {
                        this.copyMacroblock(targetFrame, this.forwardRef, mbX, mbY, mvFwdH, mvFwdV, false);
                    } else if (hasBwd) {
                        this.copyMacroblock(targetFrame, this.backwardRef, mbX, mbY, mvBwdH, mvBwdV, false);
                    } else if (pictureType === 2) {
                        this.copyMacroblock(targetFrame, this.forwardRef, mbX, mbY, 0, 0, false);
                    }
                }

                let cbp = isIntra ? 63 : 0;
                if (!isIntra && hasPattern) {
                    cbp = br.readVlc(VLC_CBP);
                    if (cbp < 0) break;
                }

                if (cbp !== 0) {
                    for (let b = 0; b < 6; b++) {
                        if ((cbp & (32 >> b)) === 0) continue;
                        if (isIntra) {
                            if (b < 4) {
                                dcPredY = this.decodeIntraBlock(br, dcPredY, VLC_DC_SIZE_LUM, intraDcMult, quantScale);
                            } else if (b === 4) {
                                dcPredCb = this.decodeIntraBlock(br, dcPredCb, VLC_DC_SIZE_CHROM, intraDcMult, quantScale);
                            } else {
                                dcPredCr = this.decodeIntraBlock(br, dcPredCr, VLC_DC_SIZE_CHROM, intraDcMult, quantScale);
                            }
                            this.storeIntraBlock(targetFrame, mbX, mbY, b);
                        } else {
                            this.decodeInterBlock(br, quantScale);
                            this.addInterBlock(targetFrame, mbX, mbY, b);
                        }
                    }
                }
            }

            code = br.findNextStartCode();
        }

        if (pictureType === 3) {
            this.emitDisplayFrame(targetFrame);
        }

        return code;
    }

    decodeMotionComponent(br, prevMv, rSize, f, fullPel) {
        const mCode = br.readVlc(VLC_MOTION);
        if (mCode === 0) return prevMv;

        // Convert stored half-pel prevMv back to predictor units if fullPel is set.
        let prev = fullPel ? (prevMv >> 1) : prevMv;
        let delta;
        if (f === 1) {
            delta = mCode;
        } else {
            const r = br.readBits(rSize);
            const absDelta = ((Math.abs(mCode) - 1) << rSize) + r + 1;
            delta = mCode > 0 ? absDelta : -absDelta;
        }

        let mv = prev + delta;
        const max = (16 * f) - 1;
        const min = -16 * f;
        const range = 32 * f;
        if (mv > max) mv -= range;
        else if (mv < min) mv += range;

        return fullPel ? (mv << 1) : mv;
    }

    decodeIntraBlock(br, dcPred, dcTable, intraDcMult, quantScale) {
        const block = this.blockData;
        block.fill(0);

        const size = br.readVlc(dcTable);
        if (size > 0) {
            let diff = br.readBits(size);
            if ((diff & (1 << (size - 1))) === 0) {
                diff -= (1 << size) - 1;
            }
            dcPred += diff;
        }
        block[0] = dcPred * intraDcMult;

        const qMatrix = this.intraQuantMatrix;
        let n = 0;
        while (true) {
            const p8 = br.peekBits(8);
            let packed = DCT_SHORT_ZERO.values[p8];
            if (packed !== -1) {
                br.skip(DCT_SHORT_ZERO.lengths[p8]);
            } else {
                br.skip(4); // 4 leading zeros
                const p12 = br.peekBits(12);
                packed = DCT_LONG_ZERO.values[p12];
                if (packed === -1) break;
                br.skip(DCT_LONG_ZERO.lengths[p12]);
            }

            if (packed === DCT_COEFF_EOB) break;

            let run;
            let level;
            if (packed === DCT_COEFF_ESC) {
                run = br.readBits(6);
                level = br.readBits(8);
                if (level === 0) {
                    level = br.readBits(8);
                } else if (level === 128) {
                    level = br.readBits(8) - 256;
                } else if (level > 128) {
                    level -= 256;
                }
            } else {
                run = packed >> 8;
                level = packed & 0xff;
                if (br.readBit()) level = -level;
            }

            n += run + 1;
            if (n >= 64) break;

            const idx = ZIG_ZAG[n];
            let val = ((2 * level * quantScale * qMatrix[idx]) / 16) | 0;
            if ((val & 1) === 0) {
                if (val > 0) val--;
                else if (val < 0) val++;
            }
            if (val > 2047) val = 2047;
            else if (val < -2048) val = -2048;
            block[idx] = val;
        }

        idct8x8(block);
        return dcPred;
    }

    decodeInterBlock(br, quantScale) {
        const block = this.blockData;
        block.fill(0);

        const qMatrix = this.nonIntraQuantMatrix;
        let n = -1;
        let isFirst = true;

        while (true) {
            let run;
            let level;

            if (isFirst && br.peekBits(1) === 1) {
                br.skip(1);
                run = 0;
                level = br.readBit() ? -1 : 1;
            } else {
                const p8 = br.peekBits(8);
                let packed = DCT_SHORT_ZERO.values[p8];
                if (packed !== -1) {
                    br.skip(DCT_SHORT_ZERO.lengths[p8]);
                } else {
                    br.skip(4);
                    const p12 = br.peekBits(12);
                    packed = DCT_LONG_ZERO.values[p12];
                    if (packed === -1) break;
                    br.skip(DCT_LONG_ZERO.lengths[p12]);
                }

                if (packed === DCT_COEFF_EOB) break;

                if (packed === DCT_COEFF_ESC) {
                    run = br.readBits(6);
                    level = br.readBits(8);
                    if (level === 0) {
                        level = br.readBits(8);
                    } else if (level === 128) {
                        level = br.readBits(8) - 256;
                    } else if (level > 128) {
                        level -= 256;
                    }
                } else {
                    run = packed >> 8;
                    level = packed & 0xff;
                    if (br.readBit()) level = -level;
                }
            }
            isFirst = false;

            n += run + 1;
            if (n >= 64) break;

            const idx = ZIG_ZAG[n];
            const sign = level > 0 ? 1 : -1;
            let val = (((2 * level + sign) * quantScale * qMatrix[idx]) / 16) | 0;
            if ((val & 1) === 0) {
                if (val > 0) val--;
                else if (val < 0) val++;
            }
            if (val > 2047) val = 2047;
            else if (val < -2048) val = -2048;
            block[idx] = val;
        }

        idct8x8(block);
    }

    storeIntraBlock(frame, mbX, mbY, blockIdx) {
        const block = this.blockData;
        let plane;
        let stride;
        let x;
        let y;
        if (blockIdx < 4) {
            plane = frame.y;
            stride = this.codedWidth;
            x = (mbX << 4) + ((blockIdx & 1) << 3);
            y = (mbY << 4) + ((blockIdx & 2) << 2);
        } else {
            plane = blockIdx === 4 ? frame.cb : frame.cr;
            stride = this.chromaWidth;
            x = mbX << 3;
            y = mbY << 3;
        }

        let dstOff = y * stride + x;
        let srcOff = 0;
        for (let row = 0; row < 8; row++) {
            for (let col = 0; col < 8; col++) {
                let v = block[srcOff++];
                if (v < 0) v = 0;
                else if (v > 255) v = 255;
                plane[dstOff + col] = v;
            }
            dstOff += stride;
        }
    }

    addInterBlock(frame, mbX, mbY, blockIdx) {
        const block = this.blockData;
        let plane;
        let stride;
        let x;
        let y;
        if (blockIdx < 4) {
            plane = frame.y;
            stride = this.codedWidth;
            x = (mbX << 4) + ((blockIdx & 1) << 3);
            y = (mbY << 4) + ((blockIdx & 2) << 2);
        } else {
            plane = blockIdx === 4 ? frame.cb : frame.cr;
            stride = this.chromaWidth;
            x = mbX << 3;
            y = mbY << 3;
        }

        let dstOff = y * stride + x;
        let srcOff = 0;
        for (let row = 0; row < 8; row++) {
            for (let col = 0; col < 8; col++) {
                let v = plane[dstOff + col] + block[srcOff++];
                if (v < 0) v = 0;
                else if (v > 255) v = 255;
                plane[dstOff + col] = v;
            }
            dstOff += stride;
        }
    }

    copyPlaneBlock(dst, src, width, height, dstX, dstY, mvH, mvV, size, average) {
        const fullX = mvH >> 1;
        const fullY = mvV >> 1;
        const halfX = mvH & 1;
        const halfY = mvV & 1;

        let srcX = dstX + fullX;
        let srcY = dstY + fullY;
        const maxX = width - size - halfX;
        const maxY = height - size - halfY;
        if (srcX < 0) srcX = 0;
        else if (srcX > maxX) srcX = maxX;
        if (srcY < 0) srcY = 0;
        else if (srcY > maxY) srcY = maxY;

        let dOff = dstY * width + dstX;
        let sOff = srcY * width + srcX;

        if (!average) {
            if (!halfX && !halfY) {
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) {
                        dst[dOff + c] = src[sOff + c];
                    }
                    dOff += width;
                    sOff += width;
                }
            } else if (halfX && !halfY) {
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) {
                        dst[dOff + c] = (src[sOff + c] + src[sOff + c + 1] + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            } else if (!halfX && halfY) {
                for (let r = 0; r < size; r++) {
                    const sNext = sOff + width;
                    for (let c = 0; c < size; c++) {
                        dst[dOff + c] = (src[sOff + c] + src[sNext + c] + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            } else {
                for (let r = 0; r < size; r++) {
                    const sNext = sOff + width;
                    for (let c = 0; c < size; c++) {
                        dst[dOff + c] = (src[sOff + c] + src[sOff + c + 1] + src[sNext + c] + src[sNext + c + 1] + 2) >> 2;
                    }
                    dOff += width;
                    sOff += width;
                }
            }
        } else {
            if (!halfX && !halfY) {
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) {
                        dst[dOff + c] = (dst[dOff + c] + src[sOff + c] + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            } else if (halfX && !halfY) {
                for (let r = 0; r < size; r++) {
                    for (let c = 0; c < size; c++) {
                        const p = (src[sOff + c] + src[sOff + c + 1] + 1) >> 1;
                        dst[dOff + c] = (dst[dOff + c] + p + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            } else if (!halfX && halfY) {
                for (let r = 0; r < size; r++) {
                    const sNext = sOff + width;
                    for (let c = 0; c < size; c++) {
                        const p = (src[sOff + c] + src[sNext + c] + 1) >> 1;
                        dst[dOff + c] = (dst[dOff + c] + p + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            } else {
                for (let r = 0; r < size; r++) {
                    const sNext = sOff + width;
                    for (let c = 0; c < size; c++) {
                        const p = (src[sOff + c] + src[sOff + c + 1] + src[sNext + c] + src[sNext + c + 1] + 2) >> 2;
                        dst[dOff + c] = (dst[dOff + c] + p + 1) >> 1;
                    }
                    dOff += width;
                    sOff += width;
                }
            }
        }
    }

    copyMacroblock(dst, src, mbX, mbY, mvH, mvV, average) {
        this.copyPlaneBlock(dst.y, src.y, this.codedWidth, this.codedHeight, mbX << 4, mbY << 4, mvH, mvV, 16, average);
        // ISO 11172-2 §2.4.4.2: chroma half-pel MV is luma half-pel MV divided by 2 truncated toward zero.
        const cMvH = (mvH / 2) | 0;
        const cMvV = (mvV / 2) | 0;
        this.copyPlaneBlock(dst.cb, src.cb, this.chromaWidth, this.chromaHeight, mbX << 3, mbY << 3, cMvH, cMvV, 8, average);
        this.copyPlaneBlock(dst.cr, src.cr, this.chromaWidth, this.chromaHeight, mbX << 3, mbY << 3, cMvH, cMvV, 8, average);
    }
}
