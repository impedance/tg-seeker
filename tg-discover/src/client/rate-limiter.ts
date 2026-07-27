export class RateLimiter {
  private tokens: number;
  private lastRefill: number;

  constructor(
    private readonly ratePerSecond: number,
    private readonly maxBurst: number,
  ) {
    this.tokens = maxBurst;
    this.lastRefill = Date.now();
  }

  async acquire(): Promise<void> {
    for (;;) {
      const now = Date.now();
      const elapsed = (now - this.lastRefill) / 1000;
      this.tokens = Math.min(this.maxBurst, this.tokens + elapsed * this.ratePerSecond);
      this.lastRefill = now;
      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      await sleep(100);
    }
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export const RATE_LIMITS = {
  searchPublicChats: new RateLimiter(0.5, 3),
  searchPublicPosts: new RateLimiter(0.1, 1),
  getChat: new RateLimiter(1.0, 10),
  getChatHistory: new RateLimiter(1.0, 5),
  getChannelRecommendations: new RateLimiter(0.2, 1),
  getChatSimilar: new RateLimiter(0.2, 1),
} as const;
