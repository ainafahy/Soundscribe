/**
 * TTS engine registry. `getEngine(id)` returns the engine implementation;
 * the letter composer and voice preview talk to this interface, never to a
 * specific engine directly.
 */

import { kokoroEngine } from "./kokoroEngine";
import { gradiumEngine } from "./gradiumEngine";
import type { EngineId, TTSEngine } from "./types";

export const DEFAULT_ENGINE: EngineId = "kokoro";

const ENGINES: Record<EngineId, TTSEngine> = {
  kokoro: kokoroEngine,
  gradium: gradiumEngine,
};

export function getEngine(id: EngineId): TTSEngine {
  return ENGINES[id];
}

export const ENGINE_LIST: TTSEngine[] = [kokoroEngine, gradiumEngine];

export * from "./types";
