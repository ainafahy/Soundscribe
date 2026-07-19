# Soundscribe

A visual soundwave tool, turn text and images into waveform art, right in your browser.

Live at: https://soundscribe.ainafahy.com

## Lineage

Soundscribe stands on the shoulders of two wonderful humans:

- **Jen Cantwell** (who now goes by [Jen Frankwell](https://jenfrankwell.ink/)) — the Scottish artist whose 2011 piece *Letter Home* sparked everything. Her artwork imagined a migrated bird writing home, its voice rendered as visual waveforms on paper. The original artwork: [Flickr album](https://www.flickr.com/photos/jencantwell/albums/72157628722284255).

- **[@Amustache](https://github.com/Amustache)** — who, inspired by Jen's piece, built [Cantwell](https://github.com/Amustache/Cantwell): a Python CLI tool that converts text-to-speech audio into visual soundwave PDFs. Cantwell is the technical ancestor of Soundscribe.

Soundscribe extends that lineage in two ways:
1. It gives Cantwell's text-to-waveform idea a friendly UI, so anyone can use it without a terminal.
2. It adds a second mode: image-to-waveform, turning any photograph into a dense visual waveform texture.

## What it does

- **🖼️ Image → Waveform** — Upload a photograph, watch it get scanned row-by-row and rewritten as dense horizontal waveforms. Four styles (line / mirror / filled / bars), five presets, live preview as you tweak. Export as PNG, SVG, or PDF.
- **📝 Text → Waveform** — Write a letter and tap **Generate**. The voice and the waveforms begin at once — audio streams in and the waves draw live (first sound in ~1 s) — then the finished PDF appears. One tap does everything: voice, waves, and the letter you can play back and download.

The text tool is voiced by the **[Gradium](https://gradium.ai) voice API** through a small server proxy, so the API key is never exposed to the browser. There are no settings — just write and generate.

The image tool needs no account and never leaves your browser.

## Tech

Built with Next.js 16, TypeScript, and the Web Canvas API. Waveform rendering is a TypeScript port of [@Amustache](https://github.com/Amustache)'s [Cantwell](https://github.com/Amustache/Cantwell) Python CLI, rewritten to run client-side. PDF export uses [jsPDF](https://github.com/parallax/jsPDF). No tracking.

The only backend is a handful of thin Next.js route handlers under `app/api/gradium/*` that proxy Gradium — they exist solely to keep the API key server-side.

## Voice architecture

TTS lives behind a small `TTSEngine` interface (`lib/tts/`); Gradium is the sole implementation (`gradiumEngine`). Every letter is spoken in one fixed voice.

- **Generate streams** each line over a WebSocket (`lib/tts/gradiumStream.ts`). Audio chunks are scheduled into a Web Audio context for gapless playback as they arrive, and the waveform redraws live — so the voice and waves start in ~1 s instead of after a spinner. When a line finishes it becomes a waveform row; when all lines are done the PDF appears and the whole letter is playable/downloadable.
- The key never reaches the browser: a short-lived, single-use **token** (`GET /api/gradium/token`) lets the browser connect to `wss://…/speech/tts?token=…` directly.
- A **REST** path (`POST /api/gradium/tts`, in-memory cached) is the reliable fallback if streaming fails — a small pool respects Gradium's concurrent-session cap.
- If `GRADIUM_API_KEY` is missing or Gradium is unreachable, the text tool shows a clear notice.

Total time is bounded by how fast Gradium generates the audio (a long letter is many seconds of speech), but the streaming reveal means you see and hear it almost immediately rather than waiting for the whole thing.

The image → waveform pipeline is untouched by all of this.

## Local development

```bash
npm install
cp .env.example .env.local   # then add your Gradium key
npm run dev
# → http://localhost:3000
```

Set your key in `.env.local` (git-ignored):

```
GRADIUM_API_KEY=gsk_your_key_here
```

Get a key at [gradium.ai](https://gradium.ai). The text tool needs it to voice letters; the image tool works without it.

Build: `npm run build`. Lint: `npm run lint`.

## License

[MIT](./LICENSE). Use it, fork it, remix it, remake it. If you make something cool with it, I'd love to see — tag me on [Twitter/X](https://twitter.com/ainafahy) or open an issue.

## Credits

- Concept: Jen Cantwell
- Original code for text to soundwave : [@Amustache](https://github.com/Amustache)
- UI design & this implementation + image making : [Aïna Fahy](https://ainafahy.com)
- Streaming voice synthesis (optional engine): the [Gradium](https://gradium.ai) voice API
