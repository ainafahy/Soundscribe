"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import Masthead from "@/components/Masthead";
import Footer from "@/components/Footer";
import {
  chunkAudioUniform,
  compressLongSilences,
  renderAudioRowCanvas,
  trimAudioSilence,
} from "@/lib/audioWaveform";
import { concatFloat32 } from "@/lib/tts/pcm";
import { renderLetterPdfBlob, type LetterRow } from "@/lib/renderPdf";
import {
  ADDR_OFF,
  DEAR_OFF,
  PAGE_W,
  ROWS_OFF,
} from "@/lib/letterConsts";
import { ttsEngine } from "@/lib/tts";
import { fetchVoices, type VoiceOption } from "@/lib/tts/voices";
import styles from "./text.module.css";

interface Fields {
  address1: string;
  address2: string;
  address3: string;
  dear: string;
  text: string;
  conclusion: string;
  signature: string;
}

const SAMPLE_RATE = 24000; // Gradium pcm_24000
/** Silence between fields when playing the whole letter aloud. */
const GAP_SAMPLES = Math.round(0.25 * SAMPLE_RATE);

/** The voice every letter is spoken in. */
const VOICE_ID = "T9_3eOYcaBcVDFcH";
const VOICE_NAME_FALLBACK = "Aïna";

/** Gradium caps concurrent synthesis sessions; the REST fallback pool stays
 * under it. */
const SYNTH_CONCURRENCY = 2;

const DEFAULTS: Fields = {
  address1: "Aïna Fahy",
  address2: "22 Lovely Road",
  address3: "00420 Happy City",
  dear: "My dear lover,",
  text: "I hope this letter finds you well. It has been too long since we last spoke, and I wanted to send a small wave across the distance. The days here move slowly, mornings full of coffee and warm light, afternoons spent designing things and finding new hobbies, evenings that fold quietly into night, the days are lonely without you. I hope you remember me the way I do, not in bursts, but in the ordinary quiet of afternoons. Write back when you can. I miss you. (PS: I love you)",
  conclusion: "With Love,",
  signature: "Yours truly <3",
};

type FieldKey = keyof Fields;

interface RowSpec {
  key: FieldKey | string;
  text: string;
  offset: number;
  cut: boolean;
  isSpace?: boolean;
}

function buildRows(fields: Fields): RowSpec[] {
  const rows: RowSpec[] = [];
  const push = (key: string, text: string, offset: number, cut: boolean) =>
    rows.push({ key, text, offset, cut });
  const space = (key: string) =>
    rows.push({ key, text: "", offset: 0, cut: true, isSpace: true });

  if (fields.address1) push("address1", fields.address1, ADDR_OFF, true);
  if (fields.address2) push("address2", fields.address2, ADDR_OFF, true);
  if (fields.address3) push("address3", fields.address3, ADDR_OFF, true);
  if (fields.address1 || fields.address2 || fields.address3) space("space1");

  if (fields.dear) {
    push("dear", fields.dear, DEAR_OFF, true);
    space("space2");
  }
  if (fields.text) {
    push("text", fields.text, ROWS_OFF, false);
    space("space3");
  }
  if (fields.conclusion) push("conclusion", fields.conclusion, ROWS_OFF, true);
  if (fields.signature) push("signature", fields.signature, ROWS_OFF, true);

  return rows;
}

/**
 * Turn per-field audio into the PDF's waveform rows plus one concatenated
 * playback buffer. Pure — shared by the streaming and REST paths.
 */
function buildLetterRows(
  rows: RowSpec[],
  audioByRow: Map<RowSpec, Float32Array>,
): { letterRows: Array<LetterRow | null>; playback: Float32Array } {
  const PX_PER_SECOND = 450;
  const RIGHT_MARGIN_PX = 100;
  const rowHeightPx = 100;

  const letterRows: Array<LetterRow | null> = [];
  const speech: Float32Array[] = [];

  for (const row of rows) {
    const rawAudio = row.isSpace || !row.text ? undefined : audioByRow.get(row);
    if (!rawAudio) {
      letterRows.push(null);
      continue;
    }

    if (speech.length > 0) speech.push(new Float32Array(GAP_SAMPLES));
    speech.push(trimAudioSilence(rawAudio));

    const audio = compressLongSilences(trimAudioSilence(rawAudio), SAMPLE_RATE, 60);
    const maxPx = Math.max(100, PAGE_W - row.offset - RIGHT_MARGIN_PX);
    const maxSamplesPerRow = Math.floor((maxPx / PX_PER_SECOND) * SAMPLE_RATE);

    const chunks = row.cut
      ? [audio.length > maxSamplesPerRow ? audio.subarray(0, maxSamplesPerRow) : audio]
      : chunkAudioUniform(audio, maxSamplesPerRow, SAMPLE_RATE, 15);

    for (let ci = 0; ci < chunks.length; ci++) {
      const chunk = chunks[ci];
      const isLast = ci === chunks.length - 1;
      let widthPx: number;
      if (chunks.length > 1 && !isLast) {
        widthPx = maxPx;
      } else {
        const naturalPx = Math.round((chunk.length / SAMPLE_RATE) * PX_PER_SECOND);
        widthPx = Math.max(80, Math.min(naturalPx, maxPx));
      }
      const canvas = renderAudioRowCanvas({
        audio: chunk,
        widthPx,
        heightPx: rowHeightPx,
        fg: "#000000",
      });
      letterRows.push({ canvas, offsetPx: row.offset });
    }
  }

  const playback = concatFloat32(speech);
  return { letterRows, playback };
}

/** Map `items` through `fn` with at most `limit` in flight. */
async function mapPool<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type AudioCtor = typeof AudioContext;
function getAudioContext(): AudioContext {
  const w = window as typeof window & { webkitAudioContext?: AudioCtor };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  return new Ctor();
}

const INK = "#2C2B28";

export default function TextPage() {
  const [fields, setFields] = useState<Fields>(DEFAULTS);
  const [toast, setToast] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [justRevealed, setJustRevealed] = useState(false);

  const [voiceName, setVoiceName] = useState(VOICE_NAME_FALLBACK);
  const [voiceStatus, setVoiceStatus] = useState<
    "loading" | "ready" | "unconfigured" | "error"
  >("loading");

  const audioCache = useRef<Map<string, Float32Array>>(new Map());
  const pdfUrlRef = useRef<string | null>(null);
  const playbackRef = useRef<Float32Array | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  // Sources scheduled while streaming (played gaplessly as chunks arrive).
  const liveSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const playCursorRef = useRef<number>(0);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchVoices()
      .then((list: VoiceOption[]) => {
        if (cancelled) return;
        const v = list.find((x) => x.uid === VOICE_ID);
        if (v) setVoiceName(v.name);
        setVoiceStatus("ready");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const code =
          err && typeof err === "object" && "code" in err
            ? (err as { code: string }).code
            : "error";
        setVoiceStatus(code === "gradium_not_configured" ? "unconfigured" : "error");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 2000);
    return () => window.clearTimeout(t);
  }, [toast]);

  const update = useCallback(<K extends keyof Fields>(key: K, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  }, []);

  const rows = useMemo(() => buildRows(fields), [fields]);
  const hasAny = rows.some((r) => !r.isSpace && r.text);

  const stopPlayback = useCallback(() => {
    for (const s of liveSourcesRef.current) {
      try {
        s.onended = null;
        s.stop();
      } catch {
        /* already stopped */
      }
    }
    liveSourcesRef.current = [];
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
      } catch {
        /* already stopped */
      }
      sourceRef.current = null;
    }
    setIsPlaying(false);
  }, []);

  /** Draw the letter's audio-so-far into the live canvas (progressive waves). */
  const drawLive = useCallback((audio: Float32Array) => {
    const canvas = liveCanvasRef.current;
    if (!canvas || audio.length === 0) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const row = renderAudioRowCanvas({
      audio,
      widthPx: w,
      heightPx: h,
      fg: INK,
      compression: 0.5,
    });
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(row, 0, 0);
  }, []);

  /** Schedule one streamed chunk for gapless playback. */
  const scheduleChunk = useCallback((chunk: Float32Array, sr: number) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") return;
    const buffer = ctx.createBuffer(1, chunk.length, sr);
    buffer.getChannelData(0).set(chunk);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.02, playCursorRef.current);
    src.start(startAt);
    playCursorRef.current = startAt + chunk.length / sr;
    liveSourcesRef.current.push(src);
    src.onended = () => {
      liveSourcesRef.current = liveSourcesRef.current.filter((s) => s !== src);
      if (liveSourcesRef.current.length === 0 && !sourceRef.current) {
        setIsPlaying(false);
      }
    };
  }, []);

  /** Play a finished buffer as a single source (post-reveal replay). */
  const startPlayback = useCallback((audio: Float32Array) => {
    if (audio.length === 0) return;
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") {
      ctx = getAudioContext();
      audioCtxRef.current = ctx;
    }
    void ctx.resume();
    const buffer = ctx.createBuffer(1, audio.length, SAMPLE_RATE);
    buffer.getChannelData(0).set(audio);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    src.onended = () => {
      if (sourceRef.current === src) {
        sourceRef.current = null;
        setIsPlaying(false);
      }
    };
    src.start();
    sourceRef.current = src;
    setIsPlaying(true);
  }, []);

  /** REST fallback: pooled synthesis of every field. */
  const synthesizeRest = useCallback(async (text: string): Promise<Float32Array> => {
    const key = `${VOICE_ID}:${text}`;
    const cached = audioCache.current.get(key);
    if (cached) return cached;
    const { audio } = await ttsEngine.synthesize({ text, voiceId: VOICE_ID });
    audioCache.current.set(key, audio);
    return audio;
  }, []);

  const generate = useCallback(async () => {
    if (!hasAny) {
      setToast("fill in at least one field");
      return;
    }
    if (voiceStatus === "loading") {
      setToast("warming up — one moment");
      return;
    }
    if (voiceStatus !== "ready") {
      setToast("Gradium isn’t configured");
      return;
    }

    // Unlock the audio context inside the click gesture so the voice can start
    // the instant the first chunk arrives.
    let ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") {
      ctx = getAudioContext();
      audioCtxRef.current = ctx;
    }
    void ctx.resume();

    stopPlayback();
    playbackRef.current = null;
    setJustRevealed(false);
    setIsGenerating(true);
    setIsPlaying(true);
    playCursorRef.current = ctx.currentTime + 0.08;

    const workRows = rows.filter((r) => !r.isSpace && r.text);
    const audioByRow = new Map<RowSpec, Float32Array>();
    const letterChunks: Float32Array[] = [];

    try {
      if (ttsEngine.stream) {
        // Magic path: stream each line in order. The first chunk (~300 ms)
        // starts the voice and the waves; both grow as audio arrives.
        for (const row of workRows) {
          const fieldChunks: Float32Array[] = [];
          await new Promise<void>((resolve, reject) => {
            ttsEngine.stream!(
              { text: row.text, voiceId: VOICE_ID },
              {
                onChunk: (chunk, sr) => {
                  fieldChunks.push(chunk);
                  letterChunks.push(chunk);
                  scheduleChunk(chunk, sr);
                  drawLive(concatFloat32(letterChunks));
                },
                onDone: () => {
                  audioByRow.set(row, concatFloat32(fieldChunks));
                  resolve();
                },
                onError: (err) => reject(err),
              },
            );
          });
          // Gap between fields (visual + audible).
          letterChunks.push(new Float32Array(GAP_SAMPLES));
          playCursorRef.current += GAP_SAMPLES / SAMPLE_RATE;
        }
      } else {
        throw new Error("streaming unavailable");
      }
    } catch (streamErr) {
      // Reliable fallback: pooled REST synthesis (no live playback).
      console.warn("[gradium] streaming failed, falling back to REST:", streamErr);
      try {
        stopPlayback();
        const uniqueTexts = Array.from(new Set(workRows.map((r) => r.text)));
        const audios = await mapPool(uniqueTexts, SYNTH_CONCURRENCY, synthesizeRest);
        const byText = new Map(uniqueTexts.map((t, i) => [t, audios[i]]));
        for (const row of workRows) audioByRow.set(row, byText.get(row.text)!);
      } catch (restErr) {
        console.error(restErr);
        stopPlayback();
        setIsGenerating(false);
        const msg = restErr instanceof Error ? restErr.message : "unknown";
        setToast(`couldn’t generate: ${msg}`);
        return;
      }
    }

    try {
      const { letterRows, playback } = buildLetterRows(rows, audioByRow);
      const blob = renderLetterPdfBlob(letterRows, { title: "Soundscribe letter" });
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      const url = URL.createObjectURL(blob);
      pdfUrlRef.current = url;
      playbackRef.current = playback;

      // Boom: the final letter appears (the voice has been playing already).
      setPdfUrl(url);
      setIsGenerating(false);
      setJustRevealed(true);
      // If nothing is queued to play (e.g. REST path), start playback now.
      if (liveSourcesRef.current.length === 0 && !sourceRef.current) {
        startPlayback(playback);
      }
      setToast("✦ your letter, alive");
    } catch (err) {
      console.error(err);
      stopPlayback();
      setIsGenerating(false);
      const msg = err instanceof Error ? err.message : "unknown";
      setToast(`couldn’t render: ${msg}`);
    }
  }, [
    hasAny,
    voiceStatus,
    rows,
    stopPlayback,
    scheduleChunk,
    drawLive,
    startPlayback,
    synthesizeRest,
  ]);

  const togglePlay = useCallback(() => {
    if (isPlaying) {
      stopPlayback();
      return;
    }
    const audio = playbackRef.current;
    if (audio && audio.length > 0) startPlayback(audio);
  }, [isPlaying, stopPlayback, startPlayback]);

  const downloadCurrentPdf = useCallback(() => {
    if (!pdfUrl) return;
    const a = document.createElement("a");
    a.href = pdfUrl;
    a.download = "letter.pdf";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [pdfUrl]);

  useEffect(() => {
    return () => {
      if (pdfUrlRef.current) {
        URL.revokeObjectURL(pdfUrlRef.current);
        pdfUrlRef.current = null;
      }
      for (const s of liveSourcesRef.current) {
        try {
          s.stop();
        } catch {
          /* ignore */
        }
      }
      if (sourceRef.current) {
        try {
          sourceRef.current.stop();
        } catch {
          /* ignore */
        }
      }
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state !== "closed") ctx.close().catch(() => {});
    };
  }, []);

  const primaryDisabled = isGenerating || !hasAny || voiceStatus !== "ready";

  return (
    <div className="wrap">
      <Masthead />

      <div className={styles.layout}>
        <aside className={styles.panel}>
          <div className="section">
            <div className="section-head">
              <span className="section-num">0</span>
              <span className="section-title">Recipient</span>
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="address1">
                address line 1
              </label>
              <input
                className="nm-input"
                id="address1"
                value={fields.address1}
                onChange={(e) => update("address1", e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="address2">
                address line 2
              </label>
              <input
                className="nm-input"
                id="address2"
                value={fields.address2}
                onChange={(e) => update("address2", e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="address3">
                address line 3
              </label>
              <input
                className="nm-input"
                id="address3"
                value={fields.address3}
                onChange={(e) => update("address3", e.target.value)}
              />
            </div>
          </div>

          <div className="section">
            <div className="section-head">
              <span className="section-num">1</span>
              <span className="section-title">Sign-off</span>
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="conclusion">
                conclusion
              </label>
              <input
                className="nm-input"
                id="conclusion"
                value={fields.conclusion}
                onChange={(e) => update("conclusion", e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="signature">
                signature
              </label>
              <input
                className="nm-input"
                id="signature"
                value={fields.signature}
                onChange={(e) => update("signature", e.target.value)}
              />
            </div>
          </div>

          <p className={styles.note}>
            Each line is spoken in {voiceName}&rsquo;s voice by the Gradium API
            (via a server proxy — the key never reaches your browser). Tap
            generate and the voice and waves begin at once, streaming in live.
          </p>
        </aside>

        <section className={styles.panel}>
          <div className="section">
            <div className="section-head">
              <span className="section-num">2</span>
              <span className="section-title">Letter</span>
            </div>
            <p className={styles.intro}>
              Write a letter. Each row of the PDF is the real acoustic waveform of
              that line, read aloud by{" "}
              <a
                href="https://gradium.ai"
                target="_blank"
                rel="noopener noreferrer"
                className={styles.introLink}
              >
                the Gradium voice API
              </a>
              . One tap — waves and voice, live.
            </p>
          </div>

          <div className="section">
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="dear">
                greeting
              </label>
              <input
                className="nm-input"
                id="dear"
                value={fields.dear}
                onChange={(e) => update("dear", e.target.value)}
              />
            </div>
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor="body">
                body
              </label>
              <textarea
                className="nm-textarea"
                id="body"
                value={fields.text}
                onChange={(e) => update("text", e.target.value)}
              />
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={`nm-btn primary ${styles.magicBtn}`}
                onClick={generate}
                disabled={primaryDisabled}
                aria-label={isGenerating ? "conjuring letter" : "generate"}
              >
                {isGenerating ? (
                  <span className={styles.btnSpinner} aria-hidden="true" />
                ) : (
                  <>
                    <span className={styles.magicSpark} aria-hidden="true">
                      ✦
                    </span>
                    generate
                  </>
                )}
              </button>
            </div>

            {voiceStatus === "unconfigured" && (
              <div className={styles.errorBox} role="alert">
                Gradium isn&rsquo;t configured on this server — set{" "}
                <code>GRADIUM_API_KEY</code> to enable the voice.
              </div>
            )}
            {voiceStatus === "error" && (
              <div className={styles.errorBox} role="alert">
                couldn&rsquo;t reach Gradium — check your connection and refresh.
              </div>
            )}
          </div>

          <div
            className={`${styles.previewFrame}${pdfUrl && !isGenerating ? ` ${styles.previewFrameReady}` : ""}${justRevealed ? ` ${styles.previewPop}` : ""}`}
            aria-label="letter preview"
          >
            {isGenerating ? (
              <div className={styles.live} aria-live="polite">
                <canvas ref={liveCanvasRef} className={styles.liveCanvas} aria-hidden="true" />
                <div className={styles.liveHeadline}>your letter, out loud</div>
                <small>voice and waves, streaming in…</small>
              </div>
            ) : pdfUrl ? (
              <iframe
                key={pdfUrl}
                src={pdfUrl}
                className={styles.previewIframe}
                title="generated letter"
              />
            ) : (
              <div className={styles.placeholder}>
                awaiting letter
                <small>write your message and tap generate</small>
              </div>
            )}
          </div>

          {pdfUrl && !isGenerating && (
            <div className={`${styles.resultBar}${justRevealed ? ` ${styles.resultPop}` : ""}`}>
              <button
                type="button"
                className={`nm-btn primary ${styles.playBtn}`}
                onClick={togglePlay}
                aria-label={isPlaying ? "pause voice" : "play voice"}
              >
                <span
                  className={isPlaying ? styles.pauseIcon : styles.playIcon}
                  aria-hidden="true"
                />
                {isPlaying ? "pause" : "play voice"}
              </button>
              <button
                type="button"
                className="nm-btn"
                onClick={downloadCurrentPdf}
              >
                download pdf
              </button>
              <span className={styles.voicedCaption}>voiced by {voiceName}</span>
            </div>
          )}
        </section>
      </div>

      <div className="explore">
        <span className="explore-label">explore more</span>
        <a className="explore-link" href="/image">
          Image tool <span className="arr">→</span>
        </a>
      </div>

      <Footer />

      <div className={`toast${toast ? " show" : ""}`}>{toast ?? ""}</div>
    </div>
  );
}
