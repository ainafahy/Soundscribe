/**
 * TTS entry point. Gradium is the only engine; `ttsEngine` is it. The
 * `TTSEngine` interface is retained so callers depend on the abstraction
 * (audio as Float32Array + sample rate) rather than the provider.
 */

import { gradiumEngine } from "./gradiumEngine";
import type { TTSEngine } from "./types";

export const ttsEngine: TTSEngine = gradiumEngine;

export * from "./types";
