/**
 * Gradium WebSocket streaming (browser side).
 *
 * Flow (verified against the docs + live API):
 *   1. GET /api/gradium/token  → short-lived single-use token (key stays server-side)
 *   2. connect wss://…/speech/tts?token=…
 *   3. send {type:"setup", voice_id, output_format:"pcm_24000"}
 *   4. on {type:"ready"} → start the TTFA clock, send the text + end_of_stream
 *   5. on each {type:"audio", audio:<base64 pcm16>} → decode → onChunk (draw + play)
 *   6. on {type:"end_of_stream"} → onDone(full buffer, totalMs); close
 *
 * TTFA is measured from the moment the synthesis request is sent (right after
 * "ready") to the first audible chunk — matching Gradium's "<300 ms" claim.
 */

import { GradiumError } from "./gradiumRest";
import { base64PcmToFloat32, concatFloat32 } from "./pcm";
import type { Lang, StreamCallbacks, StreamHandle, SynthResult } from "./types";

const WS_URL = "wss://api.gradium.ai/api/speech/tts";

export interface GradiumStreamRequest {
  text: string;
  voiceId: string;
  language: Lang;
}

export function gradiumStream(
  req: GradiumStreamRequest,
  cb: StreamCallbacks,
): StreamHandle {
  let ws: WebSocket | null = null;
  let cancelled = false;
  let settled = false;
  const chunks: Float32Array[] = [];
  let sampleRate = 24000;
  let requestSentAt = 0;
  let firstAudioFired = false;

  const fail = (err: Error) => {
    if (settled || cancelled) return;
    settled = true;
    cb.onError?.(err);
    try {
      ws?.close();
    } catch {
      /* ignore */
    }
  };

  (async () => {
    if (!req.voiceId) {
      fail(new GradiumError("No Gradium voice selected", "missing_voice", 400));
      return;
    }

    // 1. token
    let token: string;
    try {
      const res = await fetch("/api/gradium/token");
      if (!res.ok) {
        let payload: { error?: string; detail?: string } = {};
        try {
          payload = await res.json();
        } catch {
          /* ignore */
        }
        throw new GradiumError(
          payload.detail || payload.error || `Token request failed (${res.status})`,
          payload.error || "token_error",
          res.status,
        );
      }
      token = (await res.json()).token;
    } catch (err) {
      fail(
        err instanceof GradiumError
          ? err
          : new GradiumError("Couldn’t reach the token endpoint", "network", 0),
      );
      return;
    }
    if (cancelled) return;

    // 2. connect
    ws = new WebSocket(`${WS_URL}?token=${encodeURIComponent(token)}`);

    ws.onopen = () => {
      ws?.send(
        JSON.stringify({
          type: "setup",
          voice_id: req.voiceId,
          output_format: "pcm_24000",
          model_name: "default",
        }),
      );
    };

    ws.onmessage = (ev) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(ev.data as string);
      } catch {
        return; // ignore non-JSON frames
      }

      switch (msg.type) {
        case "ready": {
          if (typeof msg.sample_rate === "number") sampleRate = msg.sample_rate;
          requestSentAt = performance.now();
          ws?.send(JSON.stringify({ type: "text", text: req.text }));
          ws?.send(JSON.stringify({ type: "end_of_stream" }));
          break;
        }
        case "audio": {
          if (typeof msg.audio !== "string") break;
          const chunk = base64PcmToFloat32(msg.audio);
          if (chunk.length === 0) break;
          chunks.push(chunk);
          if (!firstAudioFired) {
            firstAudioFired = true;
            cb.onFirstAudio?.(performance.now() - requestSentAt);
          }
          cb.onChunk?.(chunk, sampleRate);
          break;
        }
        case "end_of_stream": {
          if (settled) break;
          settled = true;
          const full: SynthResult = { audio: concatFloat32(chunks), sampleRate };
          cb.onDone?.(full, performance.now() - requestSentAt);
          try {
            ws?.close(1000);
          } catch {
            /* ignore */
          }
          break;
        }
        case "error": {
          fail(
            new GradiumError(
              (msg.message as string) || "Streaming error",
              "ws_error",
              (msg.code as number) || 0,
            ),
          );
          break;
        }
      }
    };

    ws.onerror = () => fail(new GradiumError("WebSocket error", "ws_error", 0));

    ws.onclose = (ev) => {
      if (!settled && !cancelled) {
        fail(
          new GradiumError(
            `WebSocket closed before completion (${ev.code})`,
            "ws_closed",
            ev.code,
          ),
        );
      }
    };
  })();

  return {
    cancel() {
      cancelled = true;
      settled = true;
      try {
        ws?.close();
      } catch {
        /* ignore */
      }
    },
  };
}
