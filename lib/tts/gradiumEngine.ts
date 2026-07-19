/**
 * GradiumEngine — the Gradium voice API as a TTS engine.
 *
 * Phase 2: REST synthesis through the `/api/gradium/tts` server proxy (key
 * stays server-side), with in-memory caching. Streaming (`stream`) lands in
 * Phase 3.
 */

import { gradiumSynthesizeRest } from "./gradiumRest";
import type { Lang, SynthRequest, SynthResult, TTSEngine } from "./types";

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
};
