/**
 * Compression-tolerant watermark for Soundscribe "sound letters".
 *
 * The LSB channel (lib/stego.ts) dies the moment a messaging app re-encodes
 * the image — WhatsApp converts photos to JPEG and downscales them, rewriting
 * every low bit. This module hides the same letter payload in a way that
 * survives that:
 *
 * - The sheet is divided into a proportional grid of blocks (COLS wide, ~16px
 *   at the native 2000px width). Because the grid is defined as *fractions* of
 *   the image, it can be re-derived at any scale as long as the aspect ratio
 *   is preserved (WhatsApp scales uniformly, no crop).
 * - Each block is split into a left/right half-pair; one bit is written as the
 *   SIGN of the luminance difference between the halves (±DELTA). Block means
 *   are essentially JPEG DC coefficients — they survive q≈50+ compression,
 *   chroma subsampling, and downscale averaging.
 * - Every bit is stored at K spatially scattered copies (a seeded permutation
 *   interleaves bits across the sheet so an ink stroke can't wipe a whole
 *   byte), and decoding soft-votes across copies with clamped confidences.
 * - A CRC32 gates validity; payload JSON is deflate-compressed when the
 *   browser supports CompressionStream.
 *
 * Order matters when combining with the LSB channel: watermark FIRST (it
 * shifts pixel values by a few luma units), LSB LAST (its ±1 tweaks are far
 * below the watermark's decode margin, but the reverse order would corrupt
 * the LSB frame).
 *
 * Survives: JPEG re-encode, uniform downscale (≥ ~0.5×), mild noise.
 * Does NOT survive: cropping, rotation, screenshots (grid alignment is lost).
 */

import {
  isLetterPayload,
  type LetterPayload,
  type StegoPixels,
} from "./stego";

/** Grid columns. Block size = width / COLS (16px at the native 2000px). */
export const WATERMARK_COLS = 125;
const COLS = WATERMARK_COLS;

/** Target |meanL − meanR| in luma units written by the encoder. */
const DELTA = 6;
/** Max per-half luma shift on quiet (paper) blocks — the visibility ceiling. */
const MAX_ADJ = 5;
/** Busy blocks get a stronger target + a far higher shift cap; without this,
 *  ink strokes leave the natural ±40 luma difference in place and every such
 *  copy decodes as a confident *random* bit. */
const DELTA_BUSY = 12;
const MAX_ADJ_BUSY = 26;
/** Decoder clamps each copy's confidence to the base signal so a single
 *  wrong high-contrast vote can never outweigh a correct clean one. */
const VOTE_CLAMP = DELTA;
/** Blocks whose measured |difference| exceeds this are content, not signal
 *  (written diffs are ±DELTA/±DELTA_BUSY; hopeless ink blocks are left at
 *  |d0| > 40) — the decoder makes them ABSTAIN rather than vote wrong. */
const OUTLIER_CUT = 2 * DELTA_BUSY;
/** Fixed redundancy for the header; payload K is adaptive (1..MAX_K). */
const HEADER_K = 7;
const MAX_K = 9;
/** Seed for the block permutation — must match between encode and decode. */
const PERM_SEED = 0x5353574d; // "SSWM"

const MAGIC = [0x53, 0x53, 0x57, 0x4d] as const; // "SSWM"
const VERSION = 1;
/** magic(4) + version(1) + flags(1) + len u16(2) + K(1) + crc32(4). */
const HEADER_BYTES = 13;
const HEADER_BITS = HEADER_BYTES * 8;
const HEADER_SLOTS = HEADER_BITS * HEADER_K;
const MAX_WM_PAYLOAD = 8192;
const FLAG_DEFLATE = 0x01;
/** Max all-copies-abstained bits recoverable via the CRC. CRC32 is linear
 *  over GF(2), so erasures are solved as a 32-equation linear system — the
 *  practical ceiling is the CRC's 32 bits of information (kept below it so
 *  the solution stays near-certainly unique). */
const MAX_ERASURES = 30;

/** Fraction of a half-block's width/height ignored when measuring means —
 *  tolerance for the sub-pixel grid misalignment a resize introduces. */
const INSET_FRAC = 0.08;

/** The watermark lives in PAPER luminance. Ink pixels (~20 luma) carry no
 *  signal, and resampling shifts their window coverage by fractions of a
 *  pixel — enough to swing a small window's raw mean by ±20 luma and flip
 *  bits. So pixels darker than this are excluded from every mean, at encode
 *  and decode alike. The paper texture never drops below ~210, so 200 keeps
 *  all real paper while excluding the whole unstable ink-blend zone. */
const PAPER_FLOOR = 200;
/** A half whose qualifying-paper share drops below this is unreliable —
 *  not just mostly-ink halves: even a moderately inked half has enough
 *  ink *perimeter* that resampling reshapes its paper mean by several luma
 *  (measured: sign flips cluster at fractions 0.3-0.9). Demand mostly paper. */
const MIN_PAPER_FRAC = 0.7;

export class WatermarkCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WatermarkCapacityError";
  }
}

// ---------------------------------------------------------------- crc32
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Syndrome of flipping a single bit in an N-byte message: because CRC32 is
 * affine over GF(2), crc(a) ⊕ crc(b) = crcRaw(a ⊕ b) for equal lengths, where
 * crcRaw is the same CRC with zero init and no final xor. The syndrome of one
 * bit is crcRaw of a message that's all zeros except that bit.
 */
function crcBitSyndrome(bitIdx: number, byteLen: number): number {
  let crc = CRC_TABLE[(0x80 >> (bitIdx & 7)) & 0xff] ^ 0; // the flipped byte
  // zero bytes after it keep evolving the register
  for (let i = (bitIdx >> 3) + 1; i < byteLen; i++) {
    crc = CRC_TABLE[crc & 0xff] ^ (crc >>> 8);
  }
  return crc >>> 0;
}

/**
 * Solve which subset of erased bits must flip so the payload matches the
 * stored CRC: Gaussian elimination over GF(2) with the erasures' syndromes.
 * Returns a bitmask over `erasures`, or null when the target is unreachable.
 */
function solveErasures(syndromes: number[], target: number): number | null {
  const basisSyn = new Array<number>(32).fill(0);
  const basisMask = new Array<number>(32).fill(0);
  for (let j = 0; j < syndromes.length; j++) {
    let syn = syndromes[j] >>> 0;
    let mask = 1 << j;
    while (syn !== 0) {
      const p = 31 - Math.clz32(syn);
      if (basisSyn[p] === 0) {
        basisSyn[p] = syn;
        basisMask[p] = mask;
        break;
      }
      syn = (syn ^ basisSyn[p]) >>> 0;
      mask ^= basisMask[p];
    }
  }
  let t = target >>> 0;
  let mask = 0;
  while (t !== 0) {
    const p = 31 - Math.clz32(t);
    if (basisSyn[p] === 0) return null;
    t = (t ^ basisSyn[p]) >>> 0;
    mask ^= basisMask[p];
  }
  return mask;
}

// ---------------------------------------------------------------- grid
/** Rows are derived from the aspect ratio so any uniform rescale of the image
 *  yields the same grid. (composeLetterCanvas pads the height to a multiple of
 *  the block size, keeping the ratio far from rounding boundaries.) */
function gridRows(width: number, height: number): number {
  return Math.max(1, Math.round((COLS * height) / width));
}

function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic shuffle of block indices — scatters each bit's copies. */
function blockPermutation(blocks: number): Uint32Array {
  const perm = new Uint32Array(blocks);
  for (let i = 0; i < blocks; i++) perm[i] = i;
  const rand = mulberry32(PERM_SEED);
  for (let i = blocks - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }
  return perm;
}

// ---------------------------------------------------------------- block means
interface BlockMeans {
  rows: number;
  blocks: number;
  /** Per block: inset-window PAPER luma mean of the left / right half
   *  (pixels below PAPER_FLOOR excluded). */
  meanL: Float64Array;
  meanR: Float64Array;
  /** Qualifying (paper) pixels per half. */
  countL: Uint32Array;
  countR: Uint32Array;
  /** All window pixels per half — countX/totalX gauges reliability. */
  totalL: Uint32Array;
  totalR: Uint32Array;
}

/**
 * One pass over the pixels: per-column and per-row lookup tables map every
 * pixel to (block, half) — or to "skip" inside the inset margins — then luma
 * is accumulated per half.
 */
function computeBlockMeans(img: StegoPixels): BlockMeans {
  const { data, width, height } = img;
  const rows = gridRows(width, height);
  const blocks = rows * COLS;

  const blockW = width / COLS;
  const blockH = height / rows;
  const insetX = blockW * INSET_FRAC;
  const insetY = blockH * INSET_FRAC;

  // column → block col (or -1) and half (0 left / 1 right)
  const colBlock = new Int32Array(width).fill(-1);
  const colHalf = new Uint8Array(width);
  for (let x = 0; x < width; x++) {
    const cx = x + 0.5;
    const c = Math.min(COLS - 1, Math.floor((cx * COLS) / width));
    const x0 = c * blockW;
    const xm = x0 + blockW / 2;
    const x1 = x0 + blockW;
    if (cx >= x0 + insetX && cx < xm - insetX) {
      colBlock[x] = c;
      colHalf[x] = 0;
    } else if (cx >= xm + insetX && cx < x1 - insetX) {
      colBlock[x] = c;
      colHalf[x] = 1;
    }
  }
  // row → block row (or -1)
  const rowBlock = new Int32Array(height).fill(-1);
  for (let y = 0; y < height; y++) {
    const cy = y + 0.5;
    const r = Math.min(rows - 1, Math.floor((cy * rows) / height));
    const y0 = r * blockH;
    const y1 = y0 + blockH;
    if (cy >= y0 + insetY && cy < y1 - insetY) rowBlock[y] = r;
  }

  const sumL = new Float64Array(blocks);
  const sumR = new Float64Array(blocks);
  const countL = new Uint32Array(blocks);
  const countR = new Uint32Array(blocks);
  const totalL = new Uint32Array(blocks);
  const totalR = new Uint32Array(blocks);

  for (let y = 0; y < height; y++) {
    const r = rowBlock[y];
    if (r < 0) continue;
    const rowBase = y * width;
    const blockBase = r * COLS;
    for (let x = 0; x < width; x++) {
      const c = colBlock[x];
      if (c < 0) continue;
      const p = (rowBase + x) * 4;
      const luma = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      const b = blockBase + c;
      if (colHalf[x] === 0) {
        totalL[b]++;
        if (luma >= PAPER_FLOOR) {
          sumL[b] += luma;
          countL[b]++;
        }
      } else {
        totalR[b]++;
        if (luma >= PAPER_FLOOR) {
          sumR[b] += luma;
          countR[b]++;
        }
      }
    }
  }

  const meanL = new Float64Array(blocks);
  const meanR = new Float64Array(blocks);
  for (let b = 0; b < blocks; b++) {
    meanL[b] = countL[b] > 0 ? sumL[b] / countL[b] : 0;
    meanR[b] = countR[b] > 0 ? sumR[b] / countR[b] : 0;
  }
  return { rows, blocks, meanL, meanR, countL, countR, totalL, totalR };
}

/** True when both halves have enough qualifying paper to trust their means. */
function blockReliable(means: BlockMeans, block: number): boolean {
  return (
    means.totalL[block] > 0 &&
    means.totalR[block] > 0 &&
    means.countL[block] >= MIN_PAPER_FRAC * means.totalL[block] &&
    means.countR[block] >= MIN_PAPER_FRAC * means.totalR[block]
  );
}

// ---------------------------------------------------------------- embed
/** Add `adj` to every RGB channel of one half of a block (full half, no inset;
 *  Uint8ClampedArray clamps to 0..255). Alpha untouched. */
function shiftHalf(
  img: StegoPixels,
  rows: number,
  block: number,
  half: 0 | 1,
  adj: number,
): void {
  if (adj === 0) return;
  const { data, width, height } = img;
  const blockW = width / COLS;
  const blockH = height / rows;
  const r = Math.floor(block / COLS);
  const c = block % COLS;
  const x0 = c * blockW;
  const xm = x0 + blockW / 2;
  const x1 = x0 + blockW;
  const xStart = Math.ceil(half === 0 ? x0 : xm);
  const xEnd = Math.min(width, Math.ceil(half === 0 ? xm : x1));
  const yStart = Math.ceil(r * blockH);
  const yEnd = Math.min(height, Math.ceil((r + 1) * blockH));
  for (let y = yStart; y < yEnd; y++) {
    let p = (y * width + xStart) * 4;
    for (let x = xStart; x < xEnd; x++, p += 4) {
      data[p] += adj;
      data[p + 1] += adj;
      data[p + 2] += adj;
    }
  }
}

function buildHeader(len: number, flags: number, k: number, crc: number): Uint8Array {
  const header = new Uint8Array(HEADER_BYTES);
  header.set(MAGIC, 0);
  header[4] = VERSION;
  header[5] = flags & 0xff;
  header[6] = (len >>> 8) & 0xff;
  header[7] = len & 0xff;
  header[8] = k & 0xff;
  header[9] = (crc >>> 24) & 0xff;
  header[10] = (crc >>> 16) & 0xff;
  header[11] = (crc >>> 8) & 0xff;
  header[12] = crc & 0xff;
  return header;
}

/**
 * Embed a raw payload as a resize/JPEG-tolerant watermark.
 * Throws WatermarkCapacityError if the image can't hold it at K ≥ 1.
 */
export function embedWatermarkBytes(
  img: StegoPixels,
  payload: Uint8Array,
  flags = 0,
): void {
  if (payload.length === 0 || payload.length > MAX_WM_PAYLOAD) {
    throw new WatermarkCapacityError(`payload must be 1..${MAX_WM_PAYLOAD} bytes`);
  }
  const means = computeBlockMeans(img);
  const { rows, blocks } = means;
  const payloadBits = payload.length * 8;
  const k = Math.min(MAX_K, Math.floor((blocks - HEADER_SLOTS) / payloadBits));
  if (k < 1) {
    throw new WatermarkCapacityError(
      `payload ${payload.length}B needs ${HEADER_SLOTS + payloadBits} blocks, image has ${blocks}`,
    );
  }

  const perm = blockPermutation(blocks);
  const writeBit = (slot: number, bit: number) => {
    const block = perm[slot];
    // Mostly-ink halves are skipped: their paper means are meaningless and
    // the decoder abstains on them symmetrically (blockReliable is computed
    // from the same statistic on both sides).
    if (!blockReliable(means, block)) return;
    // Pre-compensate the block's existing paper-mean difference so the written
    // difference lands on ±target EXACTLY (never a partial, wrong-sign push).
    // With ink excluded from the means, d0 is small on almost every block;
    // the stronger busy treatment covers the residual textured cases, and
    // anything beyond even that is left as an outlier the decoder ignores.
    const d0 = means.meanL[block] - means.meanR[block];
    const sign = bit ? 1 : -1;
    if (Math.abs(sign * DELTA - d0) <= 2 * MAX_ADJ) {
      const adj = (sign * DELTA - d0) / 2;
      shiftHalf(img, rows, block, 0, adj);
      shiftHalf(img, rows, block, 1, -adj);
    } else if (Math.abs(sign * DELTA_BUSY - d0) <= 2 * MAX_ADJ_BUSY) {
      const adj = (sign * DELTA_BUSY - d0) / 2;
      shiftHalf(img, rows, block, 0, adj);
      shiftHalf(img, rows, block, 1, -adj);
    }
  };

  const header = buildHeader(payload.length, flags, k, crc32(payload));
  for (let i = 0; i < HEADER_BITS; i++) {
    const bit = (header[i >> 3] >> (7 - (i & 7))) & 1;
    for (let cpy = 0; cpy < HEADER_K; cpy++) writeBit(i * HEADER_K + cpy, bit);
  }
  for (let i = 0; i < payloadBits; i++) {
    const bit = (payload[i >> 3] >> (7 - (i & 7))) & 1;
    for (let cpy = 0; cpy < k; cpy++) writeBit(HEADER_SLOTS + i * k + cpy, bit);
  }
  // Leftover blocks (capacity not divisible by k) become one extra copy for
  // the first bits — free redundancy, derived identically by the decoder.
  const extrasBase = HEADER_SLOTS + payloadBits * k;
  const extras = Math.min(blocks - extrasBase, payloadBits);
  for (let i = 0; i < extras; i++) {
    const bit = (payload[i >> 3] >> (7 - (i & 7))) & 1;
    writeBit(extrasBase + i, bit);
  }
}

// ---------------------------------------------------------------- extract
/** Extract a raw watermark payload, or null if none / corrupt. */
export function extractWatermarkBytes(
  img: StegoPixels,
): { bytes: Uint8Array; flags: number } | null {
  if (img.width < 64 || img.height < 64) return null;
  const means = computeBlockMeans(img);
  const { blocks } = means;
  if (blocks < HEADER_SLOTS + 8) return null;

  const perm = blockPermutation(blocks);
  // Soft vote: each copy contributes its (clamped) luma difference; the sign
  // of the sum wins. Halves emptied by the inset (degenerate sizes) vote 0.
  const vote = (slot: number): number => {
    const block = perm[slot];
    if (!blockReliable(means, block)) return 0; // mostly ink: abstain
    const d = means.meanL[block] - means.meanR[block];
    if (Math.abs(d) > OUTLIER_CUT) return 0; // content-dominated: abstain
    return Math.max(-VOTE_CLAMP, Math.min(VOTE_CLAMP, d));
  };
  /** Sum of copy votes; sum === 0 means every copy abstained (an ERASURE —
   *  the value is unknown but its position is). */
  const readSum = (base: number, copies: number): number => {
    let sum = 0;
    for (let cpy = 0; cpy < copies; cpy++) sum += vote(base + cpy);
    return sum;
  };
  const readBytes = (bitBase: number, count: number, copies: number): Uint8Array => {
    const out = new Uint8Array(count);
    for (let i = 0; i < count * 8; i++) {
      const sum = readSum(bitBase + i * copies, copies);
      out[i >> 3] = (out[i >> 3] << 1) | (sum > 0 ? 1 : 0);
    }
    return out;
  };

  const header = readBytes(0, HEADER_BYTES, HEADER_K);
  for (let i = 0; i < MAGIC.length; i++) {
    if (header[i] !== MAGIC[i]) return null;
  }
  if (header[4] !== VERSION) return null;
  const flags = header[5];
  const len = (header[6] << 8) | header[7];
  const k = header[8];
  const crc =
    ((header[9] << 24) | (header[10] << 16) | (header[11] << 8) | header[12]) >>> 0;
  if (len < 1 || len > MAX_WM_PAYLOAD || k < 1 || k > MAX_K) return null;
  if (HEADER_SLOTS + len * 8 * k > blocks) return null;

  const payloadBits = len * 8;
  const extrasBase = HEADER_SLOTS + payloadBits * k;
  const extras = Math.min(blocks - extrasBase, payloadBits);
  const erasures: number[] = [];
  const payload = new Uint8Array(len);
  for (let i = 0; i < payloadBits; i++) {
    let sum = readSum(HEADER_SLOTS + i * k, k);
    if (i < extras) sum += vote(extrasBase + i); // the leftover extra copy
    if (sum === 0) erasures.push(i);
    payload[i >> 3] = (payload[i >> 3] << 1) | (sum > 0 ? 1 : 0);
  }
  if (crc32(payload) === crc) return { bytes: payload, flags };

  // Erasure recovery: bits whose every copy abstained are unknowns at KNOWN
  // positions. CRC32 is linear over GF(2), so the stored CRC pins them down:
  // solve target = Σ syndrome(bit) for the subset of erased bits to flip.
  if (erasures.length === 0 || erasures.length > MAX_ERASURES) return null;
  const target = (crc32(payload) ^ crc) >>> 0;
  const syndromes = erasures.map((bitIdx) => crcBitSyndrome(bitIdx, len));
  const mask = solveErasures(syndromes, target);
  if (mask === null) return null;
  const repaired = payload.slice();
  for (let j = 0; j < erasures.length; j++) {
    if (mask & (1 << j)) {
      const bitIdx = erasures[j];
      repaired[bitIdx >> 3] ^= 0x80 >> (bitIdx & 7);
    }
  }
  if (crc32(repaired) !== crc) return null; // belt & suspenders
  return { bytes: repaired, flags };
}

// ---------------------------------------------------------------- deflate
/** CompressionStream/DecompressionStream shape (writable side is BufferSource). */
interface ByteTransform {
  readable: ReadableStream<Uint8Array>;
  writable: WritableStream<BufferSource>;
}

async function pipeBytes(
  bytes: Uint8Array,
  transform: ByteTransform,
): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes as BlobPart])
    .stream()
    .pipeThrough(
      transform as unknown as ReadableWritablePair<
        Uint8Array<ArrayBuffer>,
        Uint8Array<ArrayBuffer>
      >,
    );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// ---------------------------------------------------------------- letter payload
/**
 * Watermark a letter canvas with its payload. Apply BEFORE embedLetterPayload
 * (the LSB layer must stay the last write on the canvas).
 */
export async function embedLetterWatermark(
  canvas: HTMLCanvasElement,
  payload: LetterPayload,
): Promise<void> {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d context unavailable");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);

  const json = new TextEncoder().encode(JSON.stringify(payload));
  let bytes = json;
  let flags = 0;
  if (typeof CompressionStream !== "undefined") {
    try {
      bytes = await pipeBytes(json, new CompressionStream("deflate-raw"));
      flags = FLAG_DEFLATE;
    } catch {
      bytes = json; // compression is an optimisation, never a requirement
      flags = 0;
    }
  }

  embedWatermarkBytes(
    { data: image.data, width: image.width, height: image.height },
    bytes,
    flags,
  );
  ctx.putImageData(image, 0, 0);
}

/** Extract + parse + validate a watermarked letter payload, or null. */
export async function extractLetterWatermark(
  img: StegoPixels,
): Promise<LetterPayload | null> {
  const found = extractWatermarkBytes(img);
  if (!found) return null;
  try {
    let bytes = found.bytes;
    if (found.flags & FLAG_DEFLATE) {
      if (typeof DecompressionStream === "undefined") return null;
      bytes = await pipeBytes(bytes, new DecompressionStream("deflate-raw"));
    }
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return isLetterPayload(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
