/**
 * KokoroEngine — thin adapter over the existing in-browser kokoro-js pipeline
 * (`lib/ttsClient` → `lib/tts.worker`). Behaviour is identical to before the
 * engine abstraction existed: English-only, offline, model downloaded once and
 * cached. `voiceId` / `language` are accepted for interface parity but ignored.
 */

import { ensureTtsReady, ttsGenerate } from "@/lib/ttsClient";
import type { SynthRequest, SynthResult, TTSEngine } from "./types";

export const kokoroEngine: TTSEngine = {
  id: "kokoro",
  label: "Kokoro · local",
  supportsStreaming: false,

  async ensureReady(): Promise<void> {
    await ensureTtsReady();
  },

  async synthesize(req: SynthRequest): Promise<SynthResult> {
    const { audio, sampleRate } = await ttsGenerate(req.text);
    return { audio, sampleRate };
  },
};
