/**
 * Offline mock TTS engine. Produces deterministic speech-shaped audio —
 * per-word syllable bursts of a low fundamental plus harmonics and shaped
 * noise — so the waveform pipeline (trim / compress / render) behaves like it
 * does with real speech, without any network call or API cost.
 *
 * Amplitude contract (matches lib/audioWaveform.ts thresholds):
 * voiced peaks ≥ ~0.3, inter-word silence < 0.005.
 */

import { mulberry32, uniform } from "@/lib/rng";
import { concatFloat32 } from "./pcm";
import type {
  StreamCallbacks,
  StreamHandle,
  SynthRequest,
  SynthResult,
  TTSEngine,
} from "./types";

export const MOCK_SAMPLE_RATE = 24000;

/** FNV-1a over the text so the same message always speaks the same way. */
function seedFromText(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function synthesizeMockSpeech(
  text: string,
  sampleRate = MOCK_SAMPLE_RATE,
): Float32Array {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return new Float32Array(Math.round(sampleRate * 0.3));

  const rng = mulberry32(seedFromText(text));
  const parts: Float32Array[] = [];

  for (const word of words) {
    // 1 syllable per ~3 chars, clamped 1..4.
    const syllables = Math.max(1, Math.min(4, Math.round(word.length / 3)));
    for (let s = 0; s < syllables; s++) {
      const dur = uniform(rng, 0.09, 0.16); // seconds per syllable
      const n = Math.round(dur * sampleRate);
      const f0 = uniform(rng, 175, 235); // fundamental — feminine register
      const buf = new Float32Array(n);
      // ADSR: fast attack, sustained middle, decaying tail.
      const attack = Math.round(n * 0.12);
      const release = Math.round(n * 0.35);
      for (let i = 0; i < n; i++) {
        const t = i / sampleRate;
        // Fundamental + 2 harmonics with falling weights + shaped noise.
        const tone =
          Math.sin(2 * Math.PI * f0 * t) * 0.6 +
          Math.sin(2 * Math.PI * f0 * 2 * t) * 0.25 +
          Math.sin(2 * Math.PI * f0 * 3.1 * t) * 0.1;
        const noise = (rng() * 2 - 1) * 0.12;
        let env = 1;
        if (i < attack) env = i / attack;
        else if (i > n - release) env = (n - i) / release;
        // Slow intra-syllable tremor for realism.
        const tremor = 0.85 + 0.15 * Math.sin(2 * Math.PI * 5.5 * t);
        buf[i] = (tone + noise) * env * tremor * 0.32;
      }
      parts.push(buf);
      // Tiny intra-word gap between syllables.
      if (s < syllables - 1) {
        parts.push(new Float32Array(Math.round(sampleRate * 0.02)));
      }
    }
    // Word gap; longer pause after sentence punctuation.
    const sentenceEnd = /[.!?…]$/.test(word);
    const commaEnd = /[,;:]$/.test(word);
    const gapSec = sentenceEnd ? 0.3 : commaEnd ? 0.16 : uniform(rng, 0.06, 0.1);
    parts.push(new Float32Array(Math.round(sampleRate * gapSec)));
  }

  return concatFloat32(parts);
}

/** Chunk cadence for the fake stream (slightly faster than real time). */
const FAKE_TTFA_MS = 250;
const CHUNK_SECONDS = 0.12;
const CHUNK_INTERVAL_MS = 100;

export const mockEngine: TTSEngine = {
  id: "mock",
  label: "Mock · offline",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {},

  async synthesize(req: SynthRequest): Promise<SynthResult> {
    return { audio: synthesizeMockSpeech(req.text), sampleRate: MOCK_SAMPLE_RATE };
  },

  stream(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
    const audio = synthesizeMockSpeech(req.text);
    const chunkSamples = Math.round(CHUNK_SECONDS * MOCK_SAMPLE_RATE);
    const startedAt = performance.now();
    let offset = 0;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let firstChunkSent = false;

    const tick = () => {
      if (cancelled) return;
      const end = Math.min(offset + chunkSamples, audio.length);
      const chunk = audio.slice(offset, end);
      offset = end;
      if (!firstChunkSent) {
        firstChunkSent = true;
        cb.onFirstAudio?.(performance.now() - startedAt);
      }
      cb.onChunk?.(chunk, MOCK_SAMPLE_RATE);
      if (offset >= audio.length) {
        cb.onDone?.(
          { audio, sampleRate: MOCK_SAMPLE_RATE },
          performance.now() - startedAt,
        );
        return;
      }
      timer = setTimeout(tick, CHUNK_INTERVAL_MS);
    };

    timer = setTimeout(tick, FAKE_TTFA_MS);

    return {
      cancel() {
        cancelled = true;
        if (timer !== null) clearTimeout(timer);
      },
    };
  },
};
