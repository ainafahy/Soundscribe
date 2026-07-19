/**
 * GET /api/gradium/token — mint a short-lived, single-use WebSocket token.
 *
 * Browsers can't set the `x-api-key` header on a WebSocket handshake, so the
 * documented pattern is: the server exchanges its API key for a temporary
 * token, and the browser connects to `wss://…/speech/tts?token=…` with it.
 * The key never leaves the server; the token is single-use and expires.
 */

import { errorResponse, gradiumFetch, upstreamError } from "@/lib/gradium/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const res = await gradiumFetch("/api-keys/token");
    if (!res.ok) return upstreamError(res);
    const data = await res.json();
    return Response.json(
      { token: data.token, expiresAt: data.expires_at ?? null },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (err) {
    return errorResponse(err);
  }
}
