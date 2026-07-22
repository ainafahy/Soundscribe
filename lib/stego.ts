/**
 * LSB pixel steganography for Soundscribe "sound letters".
 *
 * The exported letter PNG is a purely visual waveform — the message it depicts
 * cannot be recovered from the pixels. To make the letter *decodable*, we hide
 * the original text in the least-significant bit of each R,G,B channel of the
 * composed paper canvas. The random paper speckle makes the ±1 LSB change
 * invisible, and a lossless PNG (`canvas.toBlob("image/png")`) preserves it.
 *
 * Format is pixels-only (no PNG metadata chunks) so it survives any lossless
 * pixel copy. It does NOT survive resizing, screenshotting, or re-compression
 * (e.g. JPEG) — those rewrite pixel values and wipe the low bits.
 *
 * IMPORTANT: embedding must be the LAST operation on the canvas. Anything drawn
 * after `embedLetterPayload` overwrites pixels and destroys the hidden message.
 */

export interface StegoPixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface LetterPayload {
  v: 1;
  app: "soundscribe";
  /** ISO timestamp of when the letter was generated. */
  createdAt: string;
  fields: {
    address1: string;
    address2: string;
    address3: string;
    dear: string;
    body: string;
    conclusion: string;
    signature: string;
  };
}

export class StegoCapacityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StegoCapacityError";
  }
}

/** "SSCR" — Sound SCRibe. */
const MAGIC = [0x53, 0x53, 0x43, 0x52] as const;
const VERSION = 0x01;
const HEADER_BYTES = 4 + 1 + 4 + 4; // magic + version + uint32 length + uint32 crc32
/** Refuse payloads larger than this on decode (pre-allocation sanity guard). */
const MAX_PAYLOAD_BYTES = 1_000_000;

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

// ---------------------------------------------------------------- capacity
/** Usable payload bytes for an image of the given size (after the fixed header). */
export function capacityBytes(width: number, height: number): number {
  const totalBits = width * height * 3; // 1 bit per R,G,B channel; alpha skipped
  return Math.max(0, Math.floor(totalBits / 8) - HEADER_BYTES);
}

// ---------------------------------------------------------------- bit I/O
/**
 * Walk the RGB channels (skipping alpha) writing one bit each, MSB-first within
 * every byte. Guarantees alpha stays 255 on any pixel it touches so that a
 * later getImageData/putImageData round-trip can't premultiply-corrupt the RGB
 * low bits.
 */
function writeBits(data: Uint8ClampedArray, bytes: Uint8Array): void {
  let channel = 0; // index into data, advanced by 1 but skipping every 4th (alpha)
  const setBit = (bit: number) => {
    // move channel to next non-alpha slot
    while ((channel & 3) === 3) {
      data[channel] = 255; // force full alpha on skipped slot
      channel++;
    }
    data[channel] = (data[channel] & 0xfe) | bit;
    channel++;
  };
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    for (let b = 7; b >= 0; b--) {
      setBit((byte >> b) & 1);
    }
  }
}

function readBytes(data: Uint8ClampedArray, count: number): Uint8Array {
  const out = new Uint8Array(count);
  let channel = 0;
  const nextBit = (): number => {
    while ((channel & 3) === 3) channel++;
    const bit = data[channel] & 1;
    channel++;
    return bit;
  };
  for (let i = 0; i < count; i++) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | nextBit();
    out[i] = byte;
  }
  return out;
}

// ---------------------------------------------------------------- embed / extract bytes
/** Embed a raw payload into the image's pixel LSBs. Throws if it won't fit. */
export function embedBytes(img: StegoPixels, payload: Uint8Array): void {
  if (payload.length > capacityBytes(img.width, img.height)) {
    throw new StegoCapacityError(
      `payload ${payload.length}B exceeds capacity ${capacityBytes(img.width, img.height)}B`,
    );
  }
  const crc = crc32(payload);
  const frame = new Uint8Array(HEADER_BYTES + payload.length);
  frame.set(MAGIC, 0);
  frame[4] = VERSION;
  frame[5] = (payload.length >>> 24) & 0xff;
  frame[6] = (payload.length >>> 16) & 0xff;
  frame[7] = (payload.length >>> 8) & 0xff;
  frame[8] = payload.length & 0xff;
  frame[9] = (crc >>> 24) & 0xff;
  frame[10] = (crc >>> 16) & 0xff;
  frame[11] = (crc >>> 8) & 0xff;
  frame[12] = crc & 0xff;
  frame.set(payload, HEADER_BYTES);
  writeBits(img.data, frame);
}

/** Extract a raw payload, or null if no valid message is present. */
export function extractBytes(img: StegoPixels): Uint8Array | null {
  const capacity = capacityBytes(img.width, img.height);
  if (capacity <= 0) return null;

  const header = readBytes(img.data, HEADER_BYTES);
  for (let i = 0; i < MAGIC.length; i++) {
    if (header[i] !== MAGIC[i]) return null; // no message here
  }
  if (header[4] !== VERSION) return null;
  const length =
    (header[5] << 24) | (header[6] << 16) | (header[7] << 8) | header[8];
  const len = length >>> 0;
  const crc =
    ((header[9] << 24) | (header[10] << 16) | (header[11] << 8) | header[12]) >>> 0;
  if (len <= 0 || len > capacity || len > MAX_PAYLOAD_BYTES) return null;

  const all = readBytes(img.data, HEADER_BYTES + len);
  const payload = all.subarray(HEADER_BYTES);
  if (crc32(payload) !== crc) return null; // corrupt / truncated
  return payload;
}

// ---------------------------------------------------------------- letter payload helpers
type FieldsLike = {
  address1: string;
  address2: string;
  address3: string;
  dear: string;
  conclusion: string;
  signature: string;
};

/** Build the JSON payload from the machine's letter fields + body text. */
export function buildLetterPayload(
  fields: FieldsLike,
  body: string,
  createdAt: string,
): LetterPayload {
  return {
    v: 1,
    app: "soundscribe",
    createdAt,
    fields: {
      address1: fields.address1.trim(),
      address2: fields.address2.trim(),
      address3: fields.address3.trim(),
      dear: fields.dear.trim(),
      body: body.trim(),
      conclusion: fields.conclusion.trim(),
      signature: fields.signature.trim(),
    },
  };
}

/**
 * Embed a letter payload into a canvas. MUST be the last draw on the canvas.
 * Reads the pixels, writes the message into their LSBs, and puts them back.
 */
export function embedLetterPayload(
  canvas: HTMLCanvasElement,
  payload: LetterPayload,
): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("2d context unavailable");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  embedBytes({ data: image.data, width: image.width, height: image.height }, bytes);
  ctx.putImageData(image, 0, 0);
}

/** Shared with lib/watermark.ts — both channels carry the same payload shape. */
export function isLetterPayload(value: unknown): value is LetterPayload {
  if (!value || typeof value !== "object") return false;
  const p = value as Record<string, unknown>;
  if (p.v !== 1 || p.app !== "soundscribe") return false;
  const f = p.fields as Record<string, unknown> | undefined;
  if (!f || typeof f !== "object") return false;
  return [
    "address1",
    "address2",
    "address3",
    "dear",
    "body",
    "conclusion",
    "signature",
  ].every((k) => typeof f[k] === "string");
}

/** Extract + parse + validate a letter payload, or null if none is present. */
export function extractLetterPayload(img: StegoPixels): LetterPayload | null {
  const bytes = extractBytes(img);
  if (!bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    return isLetterPayload(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
