/**
 * Kyutai Pocket TTS engine — talks to a locally running `pocket-tts serve`
 * through the /api/pocket/tts proxy. Free, MIT-licensed, streams chunked WAV
 * with ~200ms time-to-first-audio. The WAV header's sample rate is
 * authoritative (currently 24 kHz mono PCM16).
 */

import { concatFloat32, int16LEToFloat32 } from "./pcm";
import type {
  StreamCallbacks,
  StreamHandle,
  SynthRequest,
  SynthResult,
  TTSEngine,
} from "./types";

/**
 * Incremental RIFF/WAV decoder. Feed it raw byte chunks; once the fmt chunk
 * has been parsed it converts every complete int16 sample pair to Float32,
 * carrying odd bytes between pushes.
 */
class WavStreamDecoder {
  private header = new Uint8Array(0);
  private headerParsed = false;
  private dataStarted = false;
  private carry: Uint8Array = new Uint8Array(0);
  sampleRate = 24000;

  push(bytes: Uint8Array): Float32Array | null {
    if (!this.dataStarted) {
      // accumulate until we can locate the fmt chunk and the data payload
      const merged = new Uint8Array(this.header.length + bytes.length);
      merged.set(this.header);
      merged.set(bytes, this.header.length);
      this.header = merged;

      if (!this.headerParsed && this.header.length >= 36) {
        const view = new DataView(this.header.buffer);
        // fmt chunk normally sits at byte 12: "fmt " + size + fields
        // scan for it to be safe with nonstandard chunk orders
        for (let i = 12; i < Math.min(this.header.length - 8, 128); i++) {
          if (
            this.header[i] === 0x66 && // f
            this.header[i + 1] === 0x6d && // m
            this.header[i + 2] === 0x74 && // t
            this.header[i + 3] === 0x20 // ' '
          ) {
            this.sampleRate = view.getUint32(i + 12, true);
            this.headerParsed = true;
            break;
          }
        }
      }
      // find the start of the data payload
      for (let i = 12; i < this.header.length - 8; i++) {
        if (
          this.header[i] === 0x64 && // d
          this.header[i + 1] === 0x61 && // a
          this.header[i + 2] === 0x74 && // t
          this.header[i + 3] === 0x61 // a
        ) {
          this.dataStarted = true;
          const payload = this.header.slice(i + 8);
          this.header = new Uint8Array(0);
          return this.decodePayload(payload);
        }
      }
      return null;
    }
    return this.decodePayload(bytes);
  }

  private decodePayload(bytes: Uint8Array): Float32Array | null {
    let merged: Uint8Array;
    if (this.carry.length > 0) {
      merged = new Uint8Array(this.carry.length + bytes.length);
      merged.set(this.carry);
      merged.set(bytes, this.carry.length);
    } else {
      merged = bytes;
    }
    const even = merged.length - (merged.length % 2);
    this.carry = merged.slice(even);
    if (even === 0) return null;
    const usable = new Uint8Array(merged.subarray(0, even)).buffer;
    return int16LEToFloat32(usable);
  }
}

function streamRequest(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
  const controller = new AbortController();
  const startedAt = performance.now();
  let firstAudio = false;
  const chunks: Float32Array[] = [];
  const decoder = new WavStreamDecoder();

  (async () => {
    const res = await fetch("/api/pocket/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: req.text, voice: req.voiceId }),
      signal: controller.signal,
    });
    if (!res.ok || !res.body) {
      const detail = await res.json().catch(() => ({}));
      throw new Error(
        (detail as { hint?: string }).hint ?? `pocket tts failed (${res.status})`,
      );
    }
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const samples = decoder.push(value);
      if (samples && samples.length > 0) {
        if (!firstAudio) {
          firstAudio = true;
          cb.onFirstAudio?.(performance.now() - startedAt);
        }
        chunks.push(samples);
        cb.onChunk?.(samples, decoder.sampleRate);
      }
    }
    cb.onDone?.(
      { audio: concatFloat32(chunks), sampleRate: decoder.sampleRate },
      performance.now() - startedAt,
    );
  })().catch((err: unknown) => {
    if (controller.signal.aborted) return;
    console.error("[pocket] stream failed:", err);
    cb.onError?.(err instanceof Error ? err : new Error(String(err)));
  });

  return {
    cancel() {
      controller.abort();
    },
  };
}

export const pocketEngine: TTSEngine = {
  id: "pocket",
  label: "Kyutai Pocket · local",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {},

  synthesize(req: SynthRequest): Promise<SynthResult> {
    return new Promise((resolve, reject) => {
      streamRequest(req, {
        onDone: (full) => resolve(full),
        onError: reject,
      });
    });
  },

  stream: streamRequest,
};
