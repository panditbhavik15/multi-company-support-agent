// Simple in-memory fixed-window rate limiter for sensitive endpoints.
// This is intentionally per-process and is suitable for the single-instance
// SQLite deployment model. Use a shared store when running multiple instances.

export class RateLimiter {
  constructor({ max = 20, windowMs = 10 * 60 * 1000, now = () => Date.now() } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
    this.buckets = new Map();
  }

  check(key) {
    const time = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= time) {
      this.buckets.set(key, { count: 1, resetAt: time + this.windowMs });
      return { allowed: true, remaining: this.max - 1, retryAfterSeconds: 0 };
    }
    if (bucket.count >= this.max) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.resetAt - time) / 1000)),
      };
    }
    bucket.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.max - bucket.count),
      retryAfterSeconds: 0,
    };
  }

  reset() {
    this.buckets.clear();
  }
}

export function createAuthRateLimiter(config) {
  return new RateLimiter({
    max: config.authRateLimitMax,
    windowMs: config.authRateLimitWindowMs,
  });
}
