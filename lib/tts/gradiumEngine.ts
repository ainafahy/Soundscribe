/**
 * GradiumEngine — the Gradium voice API as a TTS engine.
 *
 * - `synthesize` — REST through the `/api/gradium/tts` proxy, in-memory cached.
 * - `stream`     — token-authed browser WebSocket for progressive audio + TTFA.
 *
 * The key stays server-side in both paths (REST via the proxy, WS via a
 * single-use token minted at `/api/gradium/token`).
 */

import { gradiumSynthesizeRest } from "./gradiumRest";
import { gradiumStream } from "./gradiumStream";
import type {
  Lang,
  StreamCallbacks,
  StreamHandle,
  SynthRequest,
  SynthResult,
  TTSEngine,
} from "./types";

export const gradiumEngine: TTSEngine = {
  id: "gradium",
  label: "Gradium · API",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {
    // No local model to warm; the server proxy holds the key.
  },

  async synthesize(req: SynthRequest): Promise<SynthResult> {
    return gradiumSynthesizeRest({
      text: req.text,
      voiceId: req.voiceId ?? "",
      language: (req.language ?? "en") as Lang,
    });
  },

  stream(req: SynthRequest, cb: StreamCallbacks): StreamHandle {
    return gradiumStream(
      {
        text: req.text,
        voiceId: req.voiceId ?? "",
        language: (req.language ?? "en") as Lang,
      },
      cb,
    );
  },
};
