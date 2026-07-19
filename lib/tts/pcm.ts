/**
 * PCM helpers shared by the Gradium REST and WebSocket paths.
 *
 * Gradium emits 16-bit little-endian signed PCM (mono). REST returns it as raw
 * bytes; the WebSocket returns it base64-encoded inside JSON frames. Both are
 * converted to the Float32Array [-1, 1] representation the waveform renderer
 * and Web Audio API expect.
 */

/** Decode raw 16-bit LE mono PCM bytes to Float32 [-1, 1]. */
export function int16LEToFloat32(buffer: ArrayBuffer): Float32Array {
  const view = new DataView(buffer);
  const n = Math.floor(buffer.byteLength / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

/** Decode a base64 string to an ArrayBuffer (browser `atob`). */
export function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

/** Decode a base64-encoded PCM16 chunk straight to Float32. */
export function base64PcmToFloat32(b64: string): Float32Array {
  return int16LEToFloat32(base64ToArrayBuffer(b64));
}

/** Concatenate Float32 chunks into one contiguous buffer. */
export function concatFloat32(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}
