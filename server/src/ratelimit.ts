export interface RateLimitOptions {
  /** Max accepted events inside the window. */
  max: number;
  windowMs: number;
  /** Minimum gap between two accepts for the same key. 0 disables. */
  minIntervalMs: number;
}

export interface RateLimiter {
  check(key: string, nowMs: number): { ok: true } | { ok: false; retryAfterMs: number };
}

export const DEFAULT_REQUEST_LIMIT: RateLimitOptions = {
  max: 8,
  windowMs: 60 * 60 * 1000,
  minIntervalMs: 15_000,
};

/** Caps vote-spam from one IP. Unique votes are still one per wallet or browser/IP. */
export const DEFAULT_UPVOTE_LIMIT: RateLimitOptions = {
  max: 30,
  windowMs: 60 * 60 * 1000,
  minIntervalMs: 0,
};

const MAX_KEYS = 20_000;

export function createRateLimiter(opts: RateLimitOptions): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    check(key, nowMs) {
      const start = nowMs - opts.windowMs;
      if (hits.size > MAX_KEYS) {
        for (const [k, ts] of hits) {
          if (ts.every((t) => t <= start)) hits.delete(k);
        }
        if (hits.size > MAX_KEYS) {
          const first = hits.keys().next().value;
          if (first !== undefined) hits.delete(first);
        }
      }
      const times = (hits.get(key) ?? []).filter((t) => t > start);
      const last = times[times.length - 1];
      if (last !== undefined && opts.minIntervalMs > 0 && nowMs - last < opts.minIntervalMs) {
        hits.set(key, times);
        return { ok: false, retryAfterMs: opts.minIntervalMs - (nowMs - last) };
      }
      if (times.length >= opts.max) {
        hits.set(key, times);
        const first = times[0] ?? nowMs;
        return { ok: false, retryAfterMs: first + opts.windowMs - nowMs };
      }
      times.push(nowMs);
      hits.set(key, times);
      return { ok: true };
    },
  };
}
