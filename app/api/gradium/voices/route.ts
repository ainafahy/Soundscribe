/**
 * GET /api/gradium/voices — server-side proxy for the Gradium voice catalogue.
 *
 * Returns a slimmed list ({ uid, name, language, gender, accent }) suitable for
 * the language/voice selectors. The full catalogue is cached in module memory
 * for a few minutes so repeated selector opens don't re-hit Gradium.
 */

import { errorResponse, gradiumFetch, upstreamError } from "@/lib/gradium/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Tag {
  category: string;
  value: string;
}

interface UpstreamVoice {
  uid: string;
  name: string;
  language?: string | null;
  is_catalog?: boolean;
  tags?: Tag[];
}

export interface SlimVoice {
  uid: string;
  name: string;
  language: string;
  gender?: string;
  accent?: string;
}

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache: { at: number; voices: SlimVoice[] } | null = null;

function tag(v: UpstreamVoice, category: string): string | undefined {
  return v.tags?.find((t) => t.category === category)?.value;
}

async function loadVoices(): Promise<SlimVoice[]> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.voices;

  const res = await gradiumFetch("/voices/?include_catalog=true&limit=1000");
  if (!res.ok) throw res;

  const raw: UpstreamVoice[] = await res.json();
  const voices: SlimVoice[] = raw
    .filter((v) => v.uid && v.name && v.language)
    .map((v) => ({
      uid: v.uid,
      name: v.name,
      language: (v.language as string).toLowerCase(),
      gender: tag(v, "gender"),
      accent: tag(v, "accent"),
    }));
  cache = { at: Date.now(), voices };
  return voices;
}

export async function GET(): Promise<Response> {
  try {
    const voices = await loadVoices();
    return Response.json({ voices });
  } catch (err) {
    // A non-ok upstream Response bubbles up as the thrown value.
    if (err instanceof Response) return upstreamError(err);
    return errorResponse(err);
  }
}
