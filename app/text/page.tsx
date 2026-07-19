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
import { renderLetterPdfBlob, type LetterRow } from "@/lib/renderPdf";
import {
  ADDR_OFF,
  DEAR_OFF,
  PAGE_W,
  ROWS_OFF,
} from "@/lib/letterConsts";
import { ttsEngine, LANGUAGES, type Lang } from "@/lib/tts";
import { detectLanguage } from "@/lib/tts/detectLanguage";
import {
  fetchVoices,
  pickDefaultVoice,
  type VoiceOption,
} from "@/lib/tts/voices";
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
/** Silence inserted between fields when playing the whole letter aloud. */
const GAP_SAMPLES = Math.round(0.25 * SAMPLE_RATE);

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

const LANG_LABEL: Record<Lang, string> = LANGUAGES.reduce(
  (acc, l) => {
    acc[l.value] = l.label;
    return acc;
  },
  {} as Record<Lang, string>,
);

type AudioCtor = typeof AudioContext;
function getAudioContext(): AudioContext {
  const w = window as typeof window & { webkitAudioContext?: AudioCtor };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  return new Ctor();
}

export default function TextPage() {
  const [fields, setFields] = useState<Fields>(DEFAULTS);
  const [toast, setToast] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  /** Detected language + chosen voice, shown once a letter is composed. */
  const [voicedAs, setVoicedAs] = useState<{ lang: Lang; voice: string } | null>(
    null,
  );
  /** Compose progress. `stage: "rendering"` = synthesis done, drawing the PDF. */
  const [compose, setCompose] = useState<
    | { stage: "synth"; current: number; total: number; label: string }
    | { stage: "rendering" }
    | null
  >(null);

  // Gradium voice catalogue (loaded once on mount, used to auto-pick a voice).
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceStatus, setVoiceStatus] = useState<
    "loading" | "ready" | "unconfigured" | "error"
  >("loading");

  // Cache of raw audio buffers keyed by lang:voice:text.
  const audioCache = useRef<Map<string, Float32Array>>(new Map());
  const pdfUrlRef = useRef<string | null>(null);
  // Concatenated letter audio for playback + its Web Audio plumbing.
  const playbackRef = useRef<Float32Array | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);

  // Load the Gradium voice catalogue once. setState only runs inside the async
  // callbacks (never synchronously in the effect body), so no cascading render.
  useEffect(() => {
    let cancelled = false;
    fetchVoices()
      .then((list) => {
        if (cancelled) return;
        setVoices(list);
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
    const t = window.setTimeout(() => setToast(null), 1800);
    return () => window.clearTimeout(t);
  }, [toast]);

  const update = useCallback(<K extends keyof Fields>(key: K, value: string) => {
    setFields((prev) => ({ ...prev, [key]: value }));
  }, []);

  const rows = useMemo(() => buildRows(fields), [fields]);
  const hasAny = rows.some((r) => !r.isSpace && r.text);

  const stopPlayback = useCallback(() => {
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

  /** Synthesise (or fetch from cache) one field via Gradium. */
  const synthesize = useCallback(
    async (text: string, lang: Lang, voiceId: string): Promise<Float32Array> => {
      const key = `${lang}:${voiceId}:${text}`;
      const cached = audioCache.current.get(key);
      if (cached) return cached;
      const { audio } = await ttsEngine.synthesize({ text, voiceId, language: lang });
      audioCache.current.set(key, audio);
      return audio;
    },
    [],
  );

  /**
   * Synthesise every field, compose the waveform rows for the PDF, and
   * accumulate the raw audio (with small gaps) into one buffer for playback.
   */
  const composeLetter = useCallback(
    async (
      lang: Lang,
      voiceId: string,
    ): Promise<{ letterRows: Array<LetterRow | null>; playback: Float32Array }> => {
      // Duration-proportional row widths (matches the Python reference:
      // ~450 px/s at 300 DPI).
      const PX_PER_SECOND = 450;
      const RIGHT_MARGIN_PX = 100;
      // Canvas height matches the PDF line-step so rows pack edge-to-edge.
      const rowHeightPx = 100;

      const workRows = rows.filter((r) => !r.isSpace && r.text);
      const total = workRows.length;

      const letterRows: Array<LetterRow | null> = [];
      const speech: Float32Array[] = [];
      let workIdx = 0;

      for (const row of rows) {
        if (row.isSpace || !row.text) {
          letterRows.push(null);
          continue;
        }
        workIdx += 1;
        setCompose({ stage: "synth", current: workIdx, total, label: String(row.key) });
        // Yield so the progress repaints before the next round-trip.
        await new Promise((r) => requestAnimationFrame(() => r(null)));

        const rawAudio = await synthesize(row.text, lang, voiceId);
        // Keep the raw audio (edge-trimmed) for playback, with a gap between
        // fields so the letter reads naturally aloud.
        if (speech.length > 0) speech.push(new Float32Array(GAP_SAMPLES));
        speech.push(trimAudioSilence(rawAudio));

        // For the waveform: trim + collapse long mid-utterance pauses.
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

      // Flatten the per-field speech into one playback buffer.
      let len = 0;
      for (const s of speech) len += s.length;
      const playback = new Float32Array(len);
      let off = 0;
      for (const s of speech) {
        playback.set(s, off);
        off += s.length;
      }

      return { letterRows, playback };
    },
    [rows, synthesize],
  );

  const generate = useCallback(async () => {
    if (!hasAny) {
      setToast("fill in at least one field");
      return;
    }
    if (voiceStatus === "loading") {
      setToast("loading voices — one moment");
      return;
    }
    if (voiceStatus !== "ready") {
      setToast("Gradium isn’t configured");
      return;
    }

    // Detect the language from the letter body/greeting, then auto-pick a voice.
    const detectText =
      [fields.dear, fields.text, fields.conclusion, fields.signature]
        .filter(Boolean)
        .join(" ") || rows.map((r) => r.text).join(" ");
    const lang = detectLanguage(detectText);
    const voice = pickDefaultVoice(voices, lang);
    if (!voice) {
      setToast("no Gradium voice available");
      return;
    }

    stopPlayback();
    playbackRef.current = null;
    setIsGenerating(true);
    try {
      const { letterRows, playback } = await composeLetter(lang, voice.uid);

      // Surface the "rendering pdf" stage — jsPDF's encode can take a while.
      setCompose({ stage: "rendering" });
      await new Promise((r) => requestAnimationFrame(() => r(null)));

      const blob = renderLetterPdfBlob(letterRows, { title: "Soundscribe letter" });
      if (pdfUrlRef.current) URL.revokeObjectURL(pdfUrlRef.current);
      const url = URL.createObjectURL(blob);
      pdfUrlRef.current = url;
      playbackRef.current = playback;
      setPdfUrl(url);
      setVoicedAs({ lang, voice: voice.name });
      setToast("letter ready");
    } catch (err) {
      console.error(err);
      const msg = err instanceof Error ? err.message : "unknown";
      setToast(`couldn’t generate: ${msg}`);
    } finally {
      setIsGenerating(false);
      setCompose(null);
    }
  }, [hasAny, voiceStatus, voices, fields, rows, composeLetter, stopPlayback]);

  const togglePlay = useCallback(() => {
    const audio = playbackRef.current;
    if (!audio || audio.length === 0) return;
    if (isPlaying) {
      stopPlayback();
      return;
    }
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
  }, [isPlaying, stopPlayback]);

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

  const busyLabel = (() => {
    if (compose?.stage === "synth") return "composing letter";
    if (compose?.stage === "rendering") return "rendering pdf";
    if (isGenerating) return "composing letter";
    return null;
  })();

  const composingHeadline =
    compose?.stage === "rendering" ? "rendering your letter" : "writing your letter";
  const composingSubline = (() => {
    if (compose?.stage === "synth") {
      return `voicing line ${compose.current} of ${compose.total}`;
    }
    if (compose?.stage === "rendering") return "drawing the pdf — almost there";
    return "listening to each line";
  })();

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
            Each line is spoken by the Gradium voice API (via a server proxy — the
            key never reaches your browser), then drawn as a waveform. The
            language is detected from your text automatically.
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
              . Hit generate to make the PDF and play it back.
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
                className="nm-btn primary"
                onClick={generate}
                disabled={primaryDisabled}
                aria-label={busyLabel ?? "generate"}
              >
                {isGenerating ? (
                  <span className={styles.btnSpinner} aria-hidden="true" />
                ) : (
                  "generate"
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
            className={`${styles.previewFrame}${pdfUrl && !isGenerating ? ` ${styles.previewFrameReady}` : ""}`}
            aria-label="letter preview"
          >
            {isGenerating ? (
              <div className={styles.composing} aria-live="polite">
                <div className={styles.composingWave} aria-hidden="true">
                  {Array.from({ length: 36 }).map((_, i) => (
                    <span
                      key={i}
                      style={{ animationDelay: `${(i * 53) % 1100}ms` }}
                    />
                  ))}
                </div>
                <div className={styles.composingHeadline}>{composingHeadline}</div>
                <small>{composingSubline}</small>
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
                <small>write your message and click generate</small>
              </div>
            )}
          </div>

          {pdfUrl && !isGenerating && (
            <div className={styles.resultBar}>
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
              {voicedAs && (
                <span className={styles.voicedCaption}>
                  voiced in {LANG_LABEL[voicedAs.lang]} · {voicedAs.voice}
                </span>
              )}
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
