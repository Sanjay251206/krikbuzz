/**
 * Sliding window rate limiter.
 * Records every attempt (including rejected ones when countRejected = true).
 */
export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly countRejected = true
  ) {}

  allow(key: string, now: number = Date.now()): { allowed: boolean; retryAfterMs: number } {
    const cutoff = now - this.windowMs;
    const prev = this.buckets.get(key) ?? [];
    const active = prev.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      if (this.countRejected) {
        active.push(now);
      }
      this.buckets.set(key, active);
      const oldest = active[0] ?? now;
      return {
        allowed: false,
        retryAfterMs: Math.max(250, oldest + this.windowMs - now),
      };
    }

    active.push(now);
    this.buckets.set(key, active);

    // Opportunistic cleanup so memory stays bounded on free tier
    if (this.buckets.size > 5000) {
      for (const [k, list] of this.buckets.entries()) {
        if (list.length === 0 || list[list.length - 1] <= cutoff) {
          this.buckets.delete(k);
        }
      }
    }

    return { allowed: true, retryAfterMs: 0 };
  }

  reset(key?: string): void {
    if (key) this.buckets.delete(key);
    else this.buckets.clear();
  }
}
