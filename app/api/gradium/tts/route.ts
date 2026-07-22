/**
 * POST /api/gradium/tts — server-side proxy for Gradium REST TTS.
 *
 * The browser posts { text, voiceId, format? }. We inject the API key
 * server-side, request raw PCM (`only_audio: true`), and stream the audio
 * bytes straight back. The key never reaches the client.
 */

import {
  errorResponse,
  gradiumFetch,
  sampleRateForFormat,
  upstreamError,
} from "@/lib/gradium/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface Body {
  text?: unknown;
  voiceId?: unknown;
  format?: unknown;
}

const ALLOWED_FORMATS = new Set([
  "pcm_8000",
  "pcm_16000",
  "pcm_22050",
  "pcm_24000",
  "pcm_44100",
  "pcm_48000",
]);

export async function POST(req: Request): Promise<Response> {
  let body: Body;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }

  const text = typeof body.text === "string" ? body.text.trim() : "";
  const voiceId = typeof body.voiceId === "string" ? body.voiceId : "";
  const format =
    typeof body.format === "string" && ALLOWED_FORMATS.has(body.format)
      ? body.format
      : "pcm_24000";

  if (!text) return Response.json({ error: "missing_text" }, { status: 400 });
  if (!voiceId) return Response.json({ error: "missing_voice" }, { status: 400 });

  try {
    const upstream = await gradiumFetch("/post/speech/tts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        text,
        voice_id: voiceId,
        output_format: format,
        only_audio: true,
      }),
    });

    if (!upstream.ok) return upstreamError(upstream);

    const audio = await upstream.arrayBuffer();
    return new Response(audio, {
      status: 200,
      headers: {
        "content-type": "application/octet-stream",
        "x-sample-rate": String(sampleRateForFormat(format)),
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    return errorResponse(err);
  }
}
