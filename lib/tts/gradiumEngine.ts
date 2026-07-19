/**
 * GradiumEngine — the Gradium voice API as a TTS engine.
 *
 * Phase 1: placeholder so the registry and UI can reference it. The REST
 * synthesis path (via the server proxy) lands in Phase 2 and streaming in
 * Phase 3 — both replace the bodies below.
 */

import type { SynthResult, TTSEngine } from "./types";

const NOT_READY = "Gradium engine is not available yet (lands in Phase 2).";

export const gradiumEngine: TTSEngine = {
  id: "gradium",
  label: "Gradium · API",
  supportsStreaming: true,

  async ensureReady(): Promise<void> {
    // No local model to warm; the server proxy holds the key.
  },

  async synthesize(): Promise<SynthResult> {
    throw new Error(NOT_READY);
  },
};
