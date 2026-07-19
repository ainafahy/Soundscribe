/**
 * Server-only Gradium helpers. This module reads `GRADIUM_API_KEY` and must
 * NEVER be imported from a Client Component or anything that ends up in the
 * browser bundle — it is imported exclusively by the `app/api/gradium/*` route
 * handlers, which run on the server.
 */

export const GRADIUM_REST_BASE = "https://api.gradium.ai/api";
export const GRADIUM_WS_URL = "wss://api.gradium.ai/api/speech/tts";

/** Thrown when the key isn't configured — surfaced to the client as 503. */
export class GradiumConfigError extends Error {
  constructor() {
    super("GRADIUM_API_KEY is not configured on the server");
    this.name = "GradiumConfigError";
  }
}

export function getApiKey(): string {
  const key = process.env.GRADIUM_API_KEY?.trim();
  if (!key) throw new GradiumConfigError();
  return key;
}

/** fetch against the Gradium REST API with the key injected. */
export function gradiumFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set("x-api-key", getApiKey());
  return fetch(`${GRADIUM_REST_BASE}${path}`, { ...init, headers });
}

/**
 * Map a Gradium `output_format` to its PCM sample rate (Hz). The letter
 * pipeline uses `pcm_24000` to match Kokoro's 24 kHz.
 */
export function sampleRateForFormat(format: string): number {
  switch (format) {
    case "pcm_8000":
    case "ulaw_8000":
    case "mulaw_8000":
    case "alaw_8000":
      return 8000;
    case "pcm_16000":
      return 16000;
    case "pcm_22050":
      return 22050;
    case "pcm_24000":
      return 24000;
    case "pcm_44100":
      return 44100;
    // wav / pcm / opus / pcm_48000 are 48 kHz
    default:
      return 48000;
  }
}

/**
 * Normalise an upstream error into a JSON body + HTTP status for the client.
 * We deliberately don't leak the key or full upstream internals.
 */
export function errorResponse(err: unknown): Response {
  if (err instanceof GradiumConfigError) {
    return Response.json({ error: "gradium_not_configured" }, { status: 503 });
  }
  const message = err instanceof Error ? err.message : String(err);
  return Response.json(
    { error: "proxy_error", detail: message.slice(0, 200) },
    { status: 502 },
  );
}

/**
 * Turn an upstream (non-ok) Gradium REST response into the JSON error we hand
 * back to the client, choosing a sensible HTTP status. 401 (bad/expired key)
 * is a server misconfiguration from the client's point of view → 502.
 */
export async function upstreamError(res: Response): Promise<Response> {
  let detail = "";
  try {
    detail = await res.text();
  } catch {
    /* ignore */
  }
  // Gradium returns {"detail": "..."} — pull the message if present.
  try {
    const parsed = JSON.parse(detail);
    if (parsed && typeof parsed.detail === "string") detail = parsed.detail;
  } catch {
    /* plain text, keep as-is */
  }
  const status = res.status === 401 ? 502 : res.status >= 500 ? 502 : res.status;
  return Response.json(
    { error: "gradium_error", upstreamStatus: res.status, detail: detail.slice(0, 300) },
    { status },
  );
}
