/**
 * Per-field synthesis cache + client-side serial queue.
 *
 * The pocket-tts server processes one request at a time on CPU, so the queue
 * serializes submissions client-side to keep ordering deterministic. Short
 * letter fields (address, greeting, signature) are prefetched while the user
 * types, so at Send time their audio resolves from cache within milliseconds
 * and the first sound lands exactly as the card-swallow animation ends.
 *
 * Cache keys are engine|voice|language|text — never field names — so an
 * edited field simply maps to a new key and stale audio can never leak.
 */

import { ttsEngine } from "./index";
import type { SynthRequest, SynthResult } from "./types";

export function synthKey(req: SynthRequest): string {
  return `${ttsEngine.id}|${req.voiceId ?? ""}|${req.language ?? ""}|${req.text.trim()}`;
}

/** Rejection sentinel for prefetch jobs replaced by a newer edit. */
export const SUPERSEDED = new Error("superseded");

const MAX_ENTRIES = 40;
const cache = new Map<string, Promise<SynthResult>>();

export function getCached(req: SynthRequest): Promise<SynthResult> | undefined {
  return cache.get(synthKey(req));
}

interface Job {
  key: string;
  req: SynthRequest;
  priority: number; // lower runs first; prefetch ≥ 100, send = row index
  coalesceKey?: string;
  resolve: (r: SynthResult) => void;
  reject: (e: Error) => void;
}

const pending: Job[] = [];
let running = false;

function touch(key: string, promise: Promise<SynthResult>) {
  // Map iteration order doubles as LRU: re-insert on touch, evict oldest.
  cache.delete(key);
  cache.set(key, promise);
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;
  while (pending.length > 0) {
    pending.sort((a, b) => a.priority - b.priority);
    const job = pending.shift()!;
    try {
      const result = await ttsEngine.synthesize(job.req);
      job.resolve(result);
    } catch (err) {
      cache.delete(job.key);
      job.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }
  running = false;
}

export const synthQueue = {
  /**
   * Enqueue a synthesis. Dedupes by cache key (returns the existing promise);
   * a newer job with the same `coalesceKey` replaces a *pending* one (the
   * superseded promise rejects with SUPERSEDED — prefetch callers swallow it).
   * Running jobs are never cancelled: a finished short row is free cache.
   */
  submit(
    req: SynthRequest,
    opts: { priority: number; coalesceKey?: string },
  ): Promise<SynthResult> {
    const key = synthKey(req);
    const existing = cache.get(key);
    if (existing) {
      touch(key, existing);
      return existing;
    }
    if (opts.coalesceKey) {
      const i = pending.findIndex((j) => j.coalesceKey === opts.coalesceKey);
      if (i >= 0) {
        const [old] = pending.splice(i, 1);
        cache.delete(old.key);
        old.reject(SUPERSEDED);
      }
    }
    const promise = new Promise<SynthResult>((resolve, reject) => {
      pending.push({
        key,
        req,
        priority: opts.priority,
        coalesceKey: opts.coalesceKey,
        resolve,
        reject,
      });
    });
    touch(key, promise);
    // Suppress unhandled-rejection noise for fire-and-forget prefetches; real
    // consumers still observe the rejection through their own await.
    promise.catch(() => {});
    void pump();
    return promise;
  },

  /**
   * Send-time: drop pending jobs not needed for the letter and order the rest
   * by letter row index.
   */
  reprioritize(neededKeys: string[]): void {
    const order = new Map(neededKeys.map((k, i) => [k, i]));
    for (let i = pending.length - 1; i >= 0; i--) {
      const job = pending[i];
      const rank = order.get(job.key);
      if (rank === undefined) {
        pending.splice(i, 1);
        cache.delete(job.key);
        job.reject(SUPERSEDED);
      } else {
        job.priority = rank;
      }
    }
  },
};
