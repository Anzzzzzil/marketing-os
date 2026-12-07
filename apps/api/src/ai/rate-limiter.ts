/**
 * Rate limiting behind a small interface so the in-memory version can be
 * replaced by a shared one (Redis or the database) without touching the
 * provider layer. The in-memory limiter only works for a single API server.
 */
export interface RateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export interface RateLimiter {
  consume(key: string, cost?: number): Promise<RateLimitResult>;
}

/** Sliding one-minute window per key. Single server only (see CLAUDE.md). */
export class InMemoryRateLimiter implements RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(private perMinute: number, private now: () => number = Date.now) {}

  async consume(key: string, cost = 1): Promise<RateLimitResult> {
    const t = this.now();
    const recent = (this.hits.get(key) ?? []).filter((x) => x > t - 60_000);
    if (recent.length + cost > this.perMinute) {
      this.hits.set(key, recent);
      return { allowed: false, retryAfterMs: Math.max(1000, recent[0]! + 60_000 - t) };
    }
    for (let i = 0; i < cost; i++) recent.push(t);
    this.hits.set(key, recent);
    return { allowed: true, retryAfterMs: 0 };
  }
}
