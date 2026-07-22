/**
 * Client-side voice catalogue. Fetches the slimmed list from the
 * `/api/gradium/voices` proxy once and caches it. Used to confirm Gradium is
 * configured and to resolve a voice's display name.
 */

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
