/**
 * Proxy to a locally running Kyutai Pocket TTS server (`pocket-tts serve`).
 * Streams the chunked WAV response straight through so the browser gets
 * ~200ms time-to-first-audio without CORS friction.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const POCKET_URL = process.env.POCKET_TTS_URL ?? "http://localhost:8000";

export async function POST(req: Request): Promise<Response> {
  let body: { text?: string; voice?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "invalid_json" }, { status: 400 });
  }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return Response.json({ error: "missing_text" }, { status: 400 });

  const form = new FormData();
  form.set("text", text);
  if (typeof body.voice === "string" && body.voice) form.set("voice_url", body.voice);

  let upstream: Response;
  try {
    upstream = await fetch(`${POCKET_URL}/tts`, { method: "POST", body: form });
  } catch {
    return Response.json(
      { error: "pocket_unreachable", hint: `Is \`pocket-tts serve\` running at ${POCKET_URL}?` },
      { status: 502 },
    );
  }
  if (!upstream.ok || !upstream.body) {
    return Response.json(
      { error: "pocket_error", status: upstream.status },
      { status: 502 },
    );
  }
  return new Response(upstream.body, {
    headers: { "content-type": "audio/wav", "cache-control": "no-store" },
  });
}
