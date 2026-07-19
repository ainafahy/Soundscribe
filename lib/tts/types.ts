/**
 * TTS engine abstraction.
 *
 * Two implementations live behind this interface:
 *   - KokoroEngine  — the existing in-browser kokoro-js voice (default, offline)
 *   - GradiumEngine — the Gradium voice API (opt-in, server-proxied)
 *
 * Both return audio as a Float32Array plus its sample rate, so the letter /
 * waveform / PDF pipeline stays engine-agnostic.
 */

export type EngineId = "kokoro" | "gradium";

/** Languages Gradium supports. Kokoro is English-only and ignores this. */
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
  /** Gradium voice uid. Ignored by Kokoro. */
  voiceId?: string;
  /** Ignored by Kokoro (always English). */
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
