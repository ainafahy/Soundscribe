/**
 * GET /api/gradium/credits — proxy for Gradium's remaining-credit balance.
 * Used as a lightweight health/quota check for the UI (no key exposed).
 */

import { errorResponse, gradiumFetch, upstreamError } from "@/lib/gradium/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    const res = await gradiumFetch("/usages/credits");
    if (!res.ok) return upstreamError(res);
    const data = await res.json();
    return Response.json({
      remaining: data.remaining_credits ?? null,
      allocated: data.allocated_credits ?? null,
    });
  } catch (err) {
    return errorResponse(err);
  }
}
