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
- **📝 Text → Waveform** — Write a letter. Each field (address, greeting, body, sign-off, signature) becomes its own handwritten-looking row. Vowels swell, consonants snap, punctuation breathes. Export the whole composition as a PDF.

Two voice engines power the text tool: **Kokoro**, a small neural voice that runs entirely in your browser (default, offline, free), and the **[Gradium](https://gradium.ai) voice API** (opt-in), which adds five languages, a large voice catalogue, and low-latency WebSocket streaming with a live time-to-first-audio readout.

The image tool needs no account and never leaves your browser. The text tool is the same by default (Kokoro); choosing Gradium routes synthesis through a small server proxy so the API key is never exposed.

## Tech

Built with Next.js 16, TypeScript, and the Web Canvas API. Waveform rendering is a TypeScript port of [@Amustache](https://github.com/Amustache)'s [Cantwell](https://github.com/Amustache/Cantwell) Python CLI, rewritten to run client-side. PDF export uses [jsPDF](https://github.com/parallax/jsPDF). No tracking.

The only backend is a handful of thin Next.js route handlers under `app/api/gradium/*` that proxy the optional Gradium voice engine — they exist solely to keep the API key server-side. With Kokoro selected (the default), everything still runs in the browser with no external requests except loading fonts.

## Voice engine architecture

TTS lives behind a single `TTSEngine` interface (`lib/tts/`):

| | **Kokoro** (`kokoroEngine`) | **Gradium** (`gradiumEngine`) |
|---|---|---|
| Runs | in-browser Web Worker (`kokoro-js`) | Gradium API via server proxy |
| Cost / network | free, fully offline | metered, needs `GRADIUM_API_KEY` |
| Languages | English | EN · FR · DE · ES · PT |
| Streaming | no (synth-then-draw) | yes (WebSocket, progressive) |

- The letter composer and the live `VoicePreview` talk only to `getEngine(id)`, never to a specific engine — so Kokoro stays a first-class, unchanged default.
- **REST** (`POST /api/gradium/tts`) injects the key server-side and streams raw PCM back; identical requests are cached in memory to save credits.
- **Streaming** uses Gradium's browser pattern: `GET /api/gradium/token` mints a short-lived, single-use WebSocket token, and the browser connects to `wss://api.gradium.ai/api/speech/tts?token=…` directly. The key never reaches the client. `VoicePreview` draws the waveform as chunks arrive and shows time-to-first-audio in ms.
- Any Gradium failure (unconfigured key, quota, network, unsupported input) **falls back to the local Kokoro voice** with a visible notice.

The image → waveform pipeline is untouched by all of this.

## Local development

```bash
npm install
cp .env.example .env.local   # optional — only needed for the Gradium engine
npm run dev
# → http://localhost:3000
```

To enable the Gradium engine, set your key in `.env.local` (git-ignored):

```
GRADIUM_API_KEY=gsk_your_key_here
```

Get a key at [gradium.ai](https://gradium.ai). Without it, the app runs exactly as before on the local Kokoro voice (the Gradium option shows a "not configured" notice).

Build: `npm run build`. Lint: `npm run lint`.

## License

[MIT](./LICENSE). Use it, fork it, remix it, remake it. If you make something cool with it, I'd love to see — tag me on [Twitter/X](https://twitter.com/ainafahy) or open an issue.

## Credits

- Concept: Jen Cantwell
- Original code for text to soundwave : [@Amustache](https://github.com/Amustache)
- UI design & this implementation + image making : [Aïna Fahy](https://ainafahy.com)
- Streaming voice synthesis (optional engine): the [Gradium](https://gradium.ai) voice API
