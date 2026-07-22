/**
 * Gradium → Kokoro fallback engine.
 *
 * Uses the paid Gradium voice (Aïna's clone) as the primary. When Gradium runs
 * out of credits — detected proactively via /api/gradium/credits on ensureReady,
 * or reactively when a call fails with a quota/payment error — it switches to
 * the in-browser Kokoro model (kokoro-js, WASM/WebGPU) for the rest of the
 * session. Kokoro needs no server: the ~80MB model downloads to the browser the
 * first time the fallback fires, then is cached.
 *
 * It masquerades as `id: "gradium"` so the app keeps selecting the Gradium
 * (Aïna) voice; Kokoro is English-only and ignores the voice id (uses its own
 * default). Kokoro doesn't stream, so on the streaming path the whole clip is
 * synthesised and delivered as a single chunk.
 */

import { gradiumEngine } from "./gradiumEngine";
import { kokoroEngine } from "./kokoroEngine";
import { GradiumError } from "./gradiumRest";
import type {
  StreamCallbacks,
  StreamHandle,
  SynthRequest,
  SynthResult,
  TTSEngine,
} from "./types";

/** Sticky once Gradium is exhausted — route everything to Kokoro for the session. */
let fallbackActive = false;
let creditsChecked = false;

/** True when a Gradium failure looks like exhausted credits / quota. */
function isCreditsGone(err: unknown): boolean {
  if (!(err instanceof GradiumError)) return false;
  if (err.status === 402 || err.status === 403 || err.status === 429) return true;
  const msg = `${err.detail ?? ""} ${err.message}`.toLowerCase();
  return /credit|quota|insufficient|balance|payment|out of/.test(msg);
}

/** One-shot proactive check: if Gradium is already at zero, pre-switch to Kokoro. */
async function checkCredits(): Promise<void> {
  if (creditsChecked || fallbackActive) return;
  creditsChecked = true;
  try {
    const res = await fetch("/api/gradium/credits");
    if (!res.ok) return;
    const data: { remaining?: unknown } = await res.json();
    if (typeof data.remaining === "number" && data.remaining <= 0) {
      fallbackActive = true;
    }
  } catch {
    // Network hiccup — the reactive path below still covers exhaustion.
  }
}

/** Kokoro has no streaming — synthesise the whole clip, deliver as one chunk. */
function kokoroAsStream(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
  let cancelled = false;
  const started = performance.now();
  kokoroEngine
    .synthesize(req)
    .then((full) => {
      if (cancelled) return;
      cb.onFirstAudio?.(performance.now() - started);
      cb.onChunk?.(full.audio, full.sampleRate);
      cb.onDone?.(full, performance.now() - started);
    })
    .catch((err) => {
      if (cancelled) return;
      cb.onError?.(err instanceof Error ? err : new Error(String(err)));
    });
  return {
    cancel() {
      cancelled = true;
    },
  };
}

export const fallbackEngine: TTSEngine = {
  // Masquerade as gradium so the page selects the Gradium (Aïna) voice.
  id: "gradium",
  label: "Gradium → Kokoro",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {
    await checkCredits();
    // If already falling back, warm Kokoro so the model download starts early.
    await (fallbackActive ? kokoroEngine : gradiumEngine).ensureReady();
  },

  async synthesize(req: SynthRequest): Promise<SynthResult> {
    if (!fallbackActive) {
      try {
        return await gradiumEngine.synthesize(req);
      } catch (err) {
        if (isCreditsGone(err)) fallbackActive = true;
        console.warn("[tts] Gradium failed, falling back to Kokoro:", err);
        // fall through to Kokoro for this call
      }
    }
    return kokoroEngine.synthesize(req);
  },

  stream(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
    if (fallbackActive) return kokoroAsStream(req, cb);

    let active: StreamHandle | null = null;
    let gotAudio = false;
    let switched = false;
    let cancelled = false;

    active = gradiumEngine.stream!(req, {
      onFirstAudio: (ms) => {
        gotAudio = true;
        cb.onFirstAudio?.(ms);
      },
      onChunk: (chunk, sr) => {
        gotAudio = true;
        cb.onChunk?.(chunk, sr);
      },
      onDone: cb.onDone,
      onError: (err) => {
        if (isCreditsGone(err)) fallbackActive = true;
        // Only retry on Kokoro if Gradium failed before emitting any audio
        // (credit rejections fail up front) — never mid-stream.
        if (!gotAudio && !switched && !cancelled) {
          switched = true;
          console.warn("[tts] Gradium stream failed, falling back to Kokoro:", err);
          active = kokoroAsStream(req, cb);
        } else {
          cb.onError?.(err);
        }
      },
    });

    return {
      cancel() {
        cancelled = true;
        active?.cancel();
      },
    };
  },
};
