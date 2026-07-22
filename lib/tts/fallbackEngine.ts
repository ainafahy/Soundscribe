/**
 * Gradium → Pocket fallback engine.
 *
 * Uses the paid Gradium voice (Aïna's clone) as the primary. When Gradium runs
 * out of credits — detected proactively via /api/gradium/credits on ensureReady,
 * or reactively when a call fails with a quota/payment error — it switches to
 * the free Kyutai Pocket TTS server for the rest of the session.
 *
 * It masquerades as `id: "gradium"` so the app keeps selecting the Gradium
 * (Aïna) voice; when a call actually routes to Pocket, the voice id is remapped
 * to the configured Pocket voice (Gradium voice ids don't exist on Pocket).
 *
 * Requires a reachable Pocket server (POCKET_TTS_URL, proxied via
 * /api/pocket/tts) for the fallback to produce audio.
 */

import { gradiumEngine } from "./gradiumEngine";
import { pocketEngine } from "./pocketEngine";
import { GradiumError } from "./gradiumRest";
import type {
  StreamCallbacks,
  StreamHandle,
  SynthRequest,
  SynthResult,
  TTSEngine,
} from "./types";

/** Pocket has its own built-in voices; Gradium voice uids won't resolve there. */
const POCKET_VOICE = process.env.NEXT_PUBLIC_TTS_VOICE || "fantine";

/** Sticky once Gradium is exhausted — route everything to Pocket for the session. */
let pocketOnly = false;
let creditsChecked = false;

function pocketReq(req: SynthRequest): SynthRequest {
  return { ...req, voiceId: POCKET_VOICE };
}

/** True when a Gradium failure looks like exhausted credits / quota. */
function isCreditsGone(err: unknown): boolean {
  if (!(err instanceof GradiumError)) return false;
  if (err.status === 402 || err.status === 403 || err.status === 429) return true;
  const msg = `${err.detail ?? ""} ${err.message}`.toLowerCase();
  return /credit|quota|insufficient|balance|payment|out of/.test(msg);
}

/** One-shot proactive check: if Gradium is already at zero, pre-switch to Pocket. */
async function checkCredits(): Promise<void> {
  if (creditsChecked || pocketOnly) return;
  creditsChecked = true;
  try {
    const res = await fetch("/api/gradium/credits");
    if (!res.ok) return;
    const data: { remaining?: unknown } = await res.json();
    if (typeof data.remaining === "number" && data.remaining <= 0) {
      pocketOnly = true;
    }
  } catch {
    // Network hiccup — the reactive path below still covers exhaustion.
  }
}

export const fallbackEngine: TTSEngine = {
  // Masquerade as gradium so the page selects the Gradium (Aïna) voice.
  id: "gradium",
  label: "Gradium → Pocket",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {
    await checkCredits();
    await (pocketOnly ? pocketEngine : gradiumEngine).ensureReady();
  },

  async synthesize(req: SynthRequest): Promise<SynthResult> {
    if (!pocketOnly) {
      try {
        return await gradiumEngine.synthesize(req);
      } catch (err) {
        if (isCreditsGone(err)) pocketOnly = true;
        console.warn("[tts] Gradium failed, falling back to Pocket:", err);
        // fall through to Pocket for this call
      }
    }
    return pocketEngine.synthesize(pocketReq(req));
  },

  stream(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
    if (pocketOnly) return pocketEngine.stream!(pocketReq(req), cb);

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
        if (isCreditsGone(err)) pocketOnly = true;
        // Only retry on Pocket if Gradium failed before emitting any audio
        // (credit rejections fail up front) — never mid-stream.
        if (!gotAudio && !switched && !cancelled) {
          switched = true;
          console.warn("[tts] Gradium stream failed, falling back to Pocket:", err);
          active = pocketEngine.stream!(pocketReq(req), cb);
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
