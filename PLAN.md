# Soundscribe × Gradium — integration plan

Add [Gradium](https://gradium.ai) as a first-class TTS engine alongside the
existing in-browser **kokoro-js** engine. Kokoro stays the default, fully
offline engine and is never removed or degraded. Gradium is opt-in, runs
through a server-side proxy so the API key never reaches the client, and
adds real WebSocket streaming with a visible time-to-first-audio (TTFA)
meter.

The image → waveform pipeline is **not touched**.

---

## 1. What exists today (findings)

- **Stack**: Next.js 16.2.4 (App Router), React 19, TypeScript strict,
  Tailwind v4, deployed on Vercel (`.vercel` in `.gitignore`,
  `soundscribe.ainafahy.com`). No backend today.
- **TTS pipeline** (Kokoro, all client-side):
  - `lib/tts.worker.ts` — owns the `KokoroTTS` singleton in a Web Worker.
    Splits long text, generates per chunk, returns `Float32Array` @ 24 kHz.
  - `lib/ttsClient.ts` — main-thread wrapper: `ensureTtsReady()`,
    `ttsGenerate(text, voice)`, status pub/sub, `audioToWavBlob()`.
  - `app/text/page.tsx` — the letter composer. Calls `ttsGenerate` per
    field, processes audio (`lib/audioWaveform.ts`: trim/compress/chunk),
    renders each row to a canvas, composes a PDF (`lib/renderPdf.ts`).
    Hardcodes `sampleRate = 24000`.
  - `next.config.ts` keeps `kokoro-js` / transformers out of server bundles.
- **Design system**: neumorphic, tokens in `app/globals.css`
  (`--bg`, `--ink`, `--accent`, `--nm-raised*`, `--radius*`). Reusable
  `components/PillGroup.tsx` (radiogroup of pills), `.section`, `.nm-*`
  primitives, toast.

## 2. Gradium API surface (verified live against the docs + real key)

Base REST `https://api.gradium.ai/api`, WS `wss://api.gradium.ai/api`.
Auth header `x-api-key`. Languages: **en, fr, de, es, pt**.

| Need | Endpoint | Notes (verified) |
|------|----------|------------------|
| Credits / key health | `GET /usages/credits` | `{remaining_credits, allocated_credits, ...}` |
| Voice catalogue | `GET /voices/?include_catalog=true&limit=…` | array of `{uid, name, language, tags[], is_catalog}` |
| REST TTS | `POST /post/speech/tts` | body `{text, voice_id, output_format, only_audio}`. With `only_audio:true` + `output_format:"pcm_24000"` → **raw 16-bit LE mono PCM @ 24 kHz** (`application/octet-stream`). `wav` works too but its RIFF/data sizes are `0xFFFFFFFF` placeholders that break `decodeAudioData`, so we use raw PCM. |
| WS token | `GET /api-keys/token` (header auth) | → `{token, expires_at}`, single-use, short-lived. (Note: **GET**, not POST as one doc snippet implies.) |
| WS streaming TTS | `wss://api.gradium.ai/api/speech/tts?token=…` | setup → ready → text → audio* → end_of_stream. See §5. |

Errors: REST returns `{"detail": "..."}` with HTTP 400 (bad voice) /
401 (bad/expired key); WS sends `{type:"error", message, code}`
(1008 policy/auth, 1011 server) then closes.

## 3. Architecture

```
                        ┌─────────────────────── browser ───────────────────────┐
  UI (app/text/page)    │  engine toggle · language · voice · TTFA meter         │
        │               │                                                        │
        ▼               │   lib/tts/index.ts  getEngine(id)                      │
  TTSEngine interface ──┼──► KokoroEngine  ──► lib/ttsClient (worker, unchanged) │
                        │    GradiumEngine ──► REST: fetch /api/gradium/tts       │
                        │                  └─► WS:  token from /api/gradium/token │
                        └──────────┬──────────────────────────┬──────────────────┘
                                   │ (key-free)               │ (?token=…, key-free)
                     ┌─────────────▼───────────┐   direct WS  ▼
   Next route        │ /api/gradium/tts   POST │        wss://api.gradium.ai
   handlers (server, │ /api/gradium/voices GET │        /api/speech/tts
   hold the key)     │ /api/gradium/token  GET │◄── mints single-use token
                     │ /api/gradium/credits GET│
                     └─────────────┬───────────┘
                                   │ x-api-key: $GRADIUM_API_KEY
                                   ▼
                            Gradium REST API
```

The API key lives only in `process.env.GRADIUM_API_KEY`, read exclusively by
server route handlers (`lib/gradium/server.ts`, imported only by routes).

### TTSEngine interface (`lib/tts/types.ts`)

```ts
type EngineId = "kokoro" | "gradium";
type Lang = "en" | "fr" | "de" | "es" | "pt";
interface SynthResult { audio: Float32Array; sampleRate: number; }
interface SynthRequest { text: string; voiceId?: string; language?: Lang; }
interface StreamHandle { cancel(): void; }
interface StreamCallbacks {
  onFirstAudio(ttfaMs: number): void;         // request-sent → first chunk
  onChunk(chunk: Float32Array, sampleRate: number): void;
  onDone(full: SynthResult, totalMs: number): void;
  onError(err: Error): void;
}
interface TTSEngine {
  id: EngineId;
  label: string;
  ensureReady(): Promise<void>;
  synthesize(req: SynthRequest): Promise<SynthResult>;   // full buffer
  supportsStreaming: boolean;
  stream?(req: SynthRequest, cb: StreamCallbacks): StreamHandle;
}
```

- **KokoroEngine**: wraps `lib/ttsClient` verbatim. `voiceId`/`language`
  ignored (English `af_heart`). `supportsStreaming=false`. Behavior identical
  to today.
- **GradiumEngine**: `synthesize` → `/api/gradium/tts` (REST, cached);
  `stream` → token + browser WS. `supportsStreaming=true`.

Both return `{audio, sampleRate}` so the letter/PDF pipeline is engine-agnostic
(Gradium REST uses `pcm_24000` → 24 kHz, matching Kokoro).

## 4. File changes

**New — server**
- `lib/gradium/server.ts` — key access + `gradiumFetch` helper (server only).
- `app/api/gradium/tts/route.ts` — POST proxy → raw PCM passthrough.
- `app/api/gradium/voices/route.ts` — GET proxy, slimmed + cached in module memory.
- `app/api/gradium/token/route.ts` — GET, mints WS token.
- `app/api/gradium/credits/route.ts` — GET, key health (used for status/errors).

**New — client**
- `lib/tts/types.ts` — interface + shared types.
- `lib/tts/kokoroEngine.ts`, `lib/tts/gradiumEngine.ts`, `lib/tts/index.ts`.
- `lib/tts/gradiumRest.ts` — fetch + PCM→Float32 decode + in-memory cache.
- `lib/tts/gradiumStream.ts` — WS lifecycle, base64-PCM decode, TTFA timing.
- `lib/tts/pcm.ts` — shared PCM16↔Float32 + AudioBuffer playback helpers.
- `components/VoicePreview.tsx` — live streaming waveform + play + TTFA/total.

**Edited**
- `app/text/page.tsx` — engine toggle, language + voice selectors, route
  synth through selected engine, engine-aware audio cache key, error/fallback
  notice, mount `VoicePreview`.
- `app/text/text.module.css` — styles for selectors, TTFA badge, preview.
- `README.md`, `.env.example`, `.gitignore` (verify `.env*` covers `.env.local`).

## 5. WebSocket protocol (Phase 3)

1. `GET /api/gradium/token` → `{token}`.
2. `new WebSocket("wss://api.gradium.ai/api/speech/tts?token="+token)`.
3. on open → send `{type:"setup", voice_id, output_format:"pcm_24000",
   model_name:"default"}`.
4. on `{type:"ready", sample_rate}` → **start TTFA clock**, send
   `{type:"text", text}`, then `{type:"end_of_stream"}`.
5. on `{type:"audio", audio}` → base64 → Int16 → Float32; first one fires
   `onFirstAudio(now−clock)`; every chunk fires `onChunk` (draw + play).
6. on `{type:"end_of_stream"}` → `onDone(full, now−clock)`; close.
7. on `{type:"error"}` / socket error → `onError`.

TTFA is measured from the **text send** (the synthesis request) to the first
audio chunk, matching Gradium's "<300 ms" streaming claim. Total time runs to
`end_of_stream`. Kokoro has no streaming, so its TTFA badge shows total
generate time (honestly labelled "local, non-streaming").

## 6. Streaming through the proxy — decision

Vercel serverless route handlers cannot hold a long-lived duplex WebSocket to
Gradium and bridge it to the browser. Rather than proxy the socket, we use
Gradium's **documented browser pattern**: a server route mints a short-lived,
single-use token (`GET /api-keys/token`) and the browser connects to Gradium's
WS directly with `?token=…`. The API key never leaves the server; the token
expires and is single-use. This is the sanctioned alternative called for in
the brief and needs no special hosting.

## 7. Error handling & fallback

- Missing `GRADIUM_API_KEY` → routes return 503 `{error:"gradium_not_configured"}`;
  UI disables Gradium, keeps Kokoro, shows a quiet notice.
- 401 (bad key) / 402-ish / quota / network / unsupported language → surfaced
  as a toast + inline notice; on synth failure the letter path **falls back to
  Kokoro automatically** with a visible "fell back to local voice" notice.
- REST responses cached in memory by `engine|lang|voice|text` to avoid burning
  credits on identical requests.

## 8. Phases & commits

- **Phase 1** — engine interface + Kokoro/Gradium engines (Gradium REST stub),
  route text page through registry. Commit.
- **Phase 2** — server proxy routes, Gradium REST synth + cache, language/voice
  selectors, error states + Kokoro fallback. Commit.
- **Phase 3** — token route + browser WS streaming, progressive waveform +
  playback, TTFA + total meter, `VoicePreview`. Commit.
- **Phase 4** — engine toggle comparison, loading/empty states, mobile check,
  README + `.env.example` + Gradium credit. Commit.

## 9. Open questions / assumptions

- **Token endpoint is GET** (verified with the real key) despite one doc
  snippet showing `curl -X POST`. Using GET; if it ever 405s we retry POST.
- Credits/quota exhaustion error shape isn't documented; we map by HTTP status
  and surface `detail` text. Logged here as the one under-specified area.
- `model_name:"default"` used throughout (only documented value).
- Voice IDs are opaque per-account; we fetch the catalogue at runtime rather
  than hardcoding, filtered by the selected language.
