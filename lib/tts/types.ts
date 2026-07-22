/**
 * TTS engine abstraction. The letter / waveform / PDF pipeline talks to audio
 * as a Float32Array + sample rate rather than to a specific provider. Engines:
 * - "gradium": paid Gradium API (production default)
 * - "pocket":  local Kyutai Pocket TTS server (free, dev)
 * - "mock":    offline synthetic speech-shaped audio (free, dev default)
 */

export type EngineId = "gradium" | "mock" | "pocket" | "kokoro";

/** Languages Gradium supports (auto-detected from the letter text). */
export type Lang = "en" | "fr" | "de" | "es" | "pt";

export const LANGUAGES: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
  { value: "de", label: "Deutsch" },
  { value: "es", label: "Español" },
  { value: "pt", label: "Português" },
];

export interface SynthRequest {
  text: string;
  /** Gradium voice uid. */
  voiceId?: string;
  language?: Lang;
}

export interface SynthResult {
  audio: Float32Array;
  sampleRate: number;
}

export interface StreamHandle {
  /** Abort the stream (closes the socket, stops playback timing). */
  cancel(): void;
}

export interface StreamCallbacks {
  /** Fired once, when the first audible chunk arrives. ms since request sent. */
  onFirstAudio?: (ttfaMs: number) => void;
  /** Fired for every decoded audio chunk as it streams in. */
  onChunk?: (chunk: Float32Array, sampleRate: number) => void;
  /** Fired once when the stream completes, with the full concatenated buffer. */
  onDone?: (full: SynthResult, totalMs: number) => void;
  onError?: (err: Error) => void;
}

export interface TTSEngine {
  id: EngineId;
  /** Human label for the engine toggle. */
  label: string;
  /** True if this engine can stream audio progressively via `stream()`. */
  supportsStreaming: boolean;
  /** Prepare the engine (download model / warm connection). Idempotent. */
  ensureReady(): Promise<void>;
  /** Synthesise the whole utterance and resolve with one buffer. */
  synthesize(req: SynthRequest): Promise<SynthResult>;
  /** Progressive synthesis. Only present when `supportsStreaming` is true. */
  stream?(req: SynthRequest, cb: StreamCallbacks): StreamHandle;
}
