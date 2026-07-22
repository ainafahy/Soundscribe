/**
 * TTS entry point. The active engine is selected at build time via
 * NEXT_PUBLIC_TTS_ENGINE (mock | pocket | gradium):
 * - dev default: "mock" — no network, no API cost
 * - production default: "gradium"
 * Callers depend on the abstraction (audio as Float32Array + sample rate)
 * rather than the provider.
 *
 * "gradium" resolves to the Gradium → Kokoro fallback engine: it uses the paid
 * Gradium voice until credits run out, then automatically switches to the free
 * in-browser Kokoro model (kokoro-js) for the rest of the session.
 */

import { fallbackEngine } from "./fallbackEngine";
import { kokoroEngine } from "./kokoroEngine";
import { mockEngine } from "./mockEngine";
import { pocketEngine } from "./pocketEngine";
import type { EngineId, TTSEngine } from "./types";

function resolveEngineId(): EngineId {
  const raw = process.env.NEXT_PUBLIC_TTS_ENGINE?.toLowerCase();
  if (raw === "gradium" || raw === "pocket" || raw === "mock" || raw === "kokoro") {
    return raw;
  }
  // Safest defaults: never call the paid API unless explicitly selected in dev.
  return process.env.NODE_ENV === "production" ? "gradium" : "mock";
}

function engineFor(id: EngineId): TTSEngine {
  switch (id) {
    case "gradium":
      // Gradium primary + automatic Kokoro fallback when credits are exhausted.
      return fallbackEngine;
    case "kokoro":
      return kokoroEngine;
    case "mock":
      return mockEngine;
    case "pocket":
      return pocketEngine;
  }
}

export const ttsEngine: TTSEngine = engineFor(resolveEngineId());

export * from "./types";
