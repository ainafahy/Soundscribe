/**
 * Client-side voice catalogue. Fetches the slimmed list from the
 * `/api/gradium/voices` proxy once and caches it; the language selector filters
 * this list client-side.
 */

import type { Lang } from "./types";

export interface VoiceOption {
  uid: string;
  name: string;
  language: string;
  gender?: string;
  accent?: string;
}

export class VoicesUnavailableError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = "VoicesUnavailableError";
  }
}

let cache: VoiceOption[] | null = null;
let inflight: Promise<VoiceOption[]> | null = null;

export async function fetchVoices(): Promise<VoiceOption[]> {
  if (cache) return cache;
  if (inflight) return inflight;

  inflight = (async () => {
    const res = await fetch("/api/gradium/voices");
    if (!res.ok) {
      let code = "gradium_error";
      try {
        code = (await res.json()).error ?? code;
      } catch {
        /* ignore */
      }
      inflight = null;
      throw new VoicesUnavailableError(
        code === "gradium_not_configured"
          ? "Gradium isn’t configured on this server."
          : "Couldn’t load Gradium voices.",
        code,
      );
    }
    const data: { voices: VoiceOption[] } = await res.json();
    cache = data.voices;
    inflight = null;
    return cache;
  })();

  return inflight;
}

export function voicesForLanguage(
  voices: VoiceOption[],
  language: Lang,
): VoiceOption[] {
  return voices.filter((v) => v.language === language);
}

/**
 * Auto-pick a voice for a detected language: a female voice for a warm letter
 * reading if available, else the first in that language, falling back to
 * English, then anything. Returns null only if the catalogue is empty.
 */
export function pickDefaultVoice(
  voices: VoiceOption[],
  language: Lang,
): VoiceOption | null {
  const inLang = voicesForLanguage(voices, language);
  if (inLang.length > 0) {
    return inLang.find((v) => v.gender === "female") ?? inLang[0];
  }
  const english = voicesForLanguage(voices, "en");
  return english[0] ?? voices[0] ?? null;
}

export function voiceLabel(v: VoiceOption): string {
  const parts = [v.name];
  if (v.accent) parts.push(v.accent);
  else if (v.gender) parts.push(v.gender);
  return parts.join(" · ");
}
