"use client";

/**
 * VoicePreview — hear a line and watch its waveform draw in real time, with a
 * time-to-first-audio (TTFA) meter so engines can be compared live.
 *
 * - Gradium: streams over WebSocket. Audio chunks are scheduled into a Web
 *   Audio context for gapless playback as they arrive, the waveform is redrawn
 *   progressively, and TTFA is the request-sent → first-chunk time.
 * - Kokoro: synthesises the whole buffer locally (no streaming), then plays and
 *   draws it. TTFA equals the total generate time and is labelled as such.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { renderAudioRowCanvas } from "@/lib/audioWaveform";
import { concatFloat32 } from "@/lib/tts/pcm";
import {
  getEngine,
  type EngineId,
  type Lang,
  type StreamHandle,
} from "@/lib/tts";
import styles from "./VoicePreview.module.css";

interface VoicePreviewProps {
  text: string;
  engineId: EngineId;
  voiceId: string;
  language: Lang;
  /** External reason the preview can't run (e.g. Gradium unconfigured). */
  disabledReason?: string | null;
}

type Phase = "idle" | "connecting" | "streaming" | "done" | "error";

type AudioCtor = typeof AudioContext;

function getAudioContext(): AudioContext {
  const w = window as typeof window & { webkitAudioContext?: AudioCtor };
  const Ctor = w.AudioContext ?? w.webkitAudioContext;
  return new Ctor();
}

const INK = "#2C2B28";

export default function VoicePreview({
  text,
  engineId,
  voiceId,
  language,
  disabledReason,
}: VoicePreviewProps) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [ttfa, setTtfa] = useState<number | null>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Last measured TTFA per engine, kept across toggles for live comparison.
  const [results, setResults] = useState<
    Partial<Record<EngineId, { ttfa: number; total: number }>>
  >({});

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<StreamHandle | null>(null);
  const chunksRef = useRef<Float32Array[]>([]);
  const playCursorRef = useRef<number>(0);
  const runIdRef = useRef<number>(0);
  const ttfaRef = useRef<number | null>(null);

  const trimmed = text.trim();
  const streaming = engineId === "gradium";

  const cleanup = useCallback(() => {
    streamRef.current?.cancel();
    streamRef.current = null;
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== "closed") {
      ctx.close().catch(() => {});
    }
  }, []);

  useEffect(() => cleanup, [cleanup]);

  /** Draw the accumulated audio into the visible canvas (progressive). */
  const draw = useCallback((audio: Float32Array) => {
    const canvas = canvasRef.current;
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

  /** Schedule a chunk for gapless playback. */
  const schedule = useCallback((chunk: Float32Array, sampleRate: number) => {
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state === "closed") return;
    const buffer = ctx.createBuffer(1, chunk.length, sampleRate);
    buffer.getChannelData(0).set(chunk);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(ctx.destination);
    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.02, playCursorRef.current);
    src.start(startAt);
    playCursorRef.current = startAt + chunk.length / sampleRate;
  }, []);

  const preview = useCallback(async () => {
    if (!trimmed) return;
    cleanup();
    const runId = ++runIdRef.current;
    setPhase("connecting");
    setTtfa(null);
    setTotal(null);
    setError(null);
    ttfaRef.current = null;
    chunksRef.current = [];

    const engine = getEngine(engineId);
    try {
      await engine.ensureReady();
    } catch (err) {
      if (runId !== runIdRef.current) return;
      setError(err instanceof Error ? err.message : "engine unavailable");
      setPhase("error");
      return;
    }
    if (runId !== runIdRef.current) return;

    const ctx = getAudioContext();
    audioCtxRef.current = ctx;
    await ctx.resume().catch(() => {});
    playCursorRef.current = ctx.currentTime + 0.06;

    if (streaming && engine.supportsStreaming && engine.stream) {
      setPhase("streaming");
      streamRef.current = engine.stream(
        { text: trimmed, voiceId, language },
        {
          onFirstAudio: (ms) => {
            if (runId !== runIdRef.current) return;
            ttfaRef.current = Math.round(ms);
            setTtfa(ttfaRef.current);
          },
          onChunk: (chunk, sampleRate) => {
            if (runId !== runIdRef.current) return;
            chunksRef.current.push(chunk);
            schedule(chunk, sampleRate);
            draw(concatFloat32(chunksRef.current));
          },
          onDone: (full, ms) => {
            if (runId !== runIdRef.current) return;
            const totalMs = Math.round(ms);
            setTotal(totalMs);
            setPhase("done");
            draw(full.audio);
            if (ttfaRef.current !== null) {
              setResults((r) => ({
                ...r,
                [engineId]: { ttfa: ttfaRef.current as number, total: totalMs },
              }));
            }
          },
          onError: (err) => {
            if (runId !== runIdRef.current) return;
            setError(err.message);
            setPhase("error");
          },
        },
      );
      return;
    }

    // Non-streaming (Kokoro): synth the whole buffer, then play + draw.
    setPhase("streaming");
    const t0 = performance.now();
    try {
      const { audio, sampleRate } = await engine.synthesize({
        text: trimmed,
        voiceId,
        language,
      });
      if (runId !== runIdRef.current) return;
      const elapsed = Math.round(performance.now() - t0);
      setTtfa(elapsed);
      setTotal(elapsed);
      schedule(audio, sampleRate);
      draw(audio);
      setPhase("done");
      setResults((r) => ({ ...r, [engineId]: { ttfa: elapsed, total: elapsed } }));
    } catch (err) {
      if (runId !== runIdRef.current) return;
      setError(err instanceof Error ? err.message : "synthesis failed");
      setPhase("error");
    }
  }, [
    trimmed,
    engineId,
    voiceId,
    language,
    streaming,
    cleanup,
    draw,
    schedule,
  ]);

  const busy = phase === "connecting" || phase === "streaming";
  const disabled = busy || !trimmed || Boolean(disabledReason);

  const statusLabel = (() => {
    if (disabledReason) return disabledReason;
    if (phase === "connecting") return streaming ? "opening stream…" : "preparing…";
    if (phase === "streaming") return streaming ? "streaming audio" : "synthesising";
    if (phase === "error") return error ?? "preview failed";
    if (phase === "done") return streaming ? "streamed" : "generated";
    return streaming ? "streams over WebSocket" : "local · non-streaming";
  })();

  return (
    <div className={styles.preview}>
      <div className={styles.head}>
        <button
          type="button"
          className={`nm-btn ${styles.playBtn}`}
          onClick={preview}
          disabled={disabled}
          aria-label="preview voice"
        >
          {busy ? (
            <span className={styles.spinner} aria-hidden="true" />
          ) : (
            <span className={styles.triangle} aria-hidden="true" />
          )}
          <span>preview voice</span>
        </button>

        <div className={styles.meters} aria-live="polite">
          <div className={styles.meter}>
            <span className={styles.meterLabel}>
              {streaming ? "first audio" : "generate"}
            </span>
            <span
              className={`${styles.meterValue}${ttfa !== null ? ` ${styles.meterValueOn}` : ""}`}
            >
              {ttfa !== null ? `${ttfa} ms` : "—"}
            </span>
          </div>
          <div className={styles.meter}>
            <span className={styles.meterLabel}>total</span>
            <span
              className={`${styles.meterValue}${total !== null ? ` ${styles.meterValueOn}` : ""}`}
            >
              {total !== null ? `${total} ms` : "—"}
            </span>
          </div>
        </div>
      </div>

      <div className={styles.stage}>
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
        {phase === "idle" && !disabledReason && (
          <span className={styles.stageHint}>
            waveform draws here as the voice speaks
          </span>
        )}
      </div>

      <div className={styles.footer}>
        <div
          className={`${styles.status}${phase === "error" ? ` ${styles.statusError}` : ""}`}
        >
          {statusLabel}
        </div>

        <div className={styles.compare} aria-label="time-to-first-audio comparison">
          <span className={styles.compareLabel}>first audio</span>
          {(["kokoro", "gradium"] as EngineId[]).map((id) => (
            <span
              key={id}
              className={`${styles.compareItem}${id === engineId ? ` ${styles.compareItemActive}` : ""}`}
            >
              {id === "kokoro" ? "Kokoro" : "Gradium"}
              <b>{results[id] ? `${results[id]!.ttfa} ms` : "—"}</b>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
