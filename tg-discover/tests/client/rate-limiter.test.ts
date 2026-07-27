import { describe, it, expect } from 'vitest';
import { RateLimiter } from '../../src/client/rate-limiter.js';

describe('RateLimiter', () => {
  it('allows burst within limit instantly', async () => {
    const rl = new RateLimiter(1, 5);
    const start = Date.now();
    for (let i = 0; i < 5; i++) await rl.acquire();
    expect(Date.now() - start).toBeLessThan(200);
  });

  it('throttles beyond burst', async () => {
    const rl = new RateLimiter(0.5, 1);
    const start = Date.now();
    await rl.acquire();
    await rl.acquire(); // should wait ~2s
    expect(Date.now() - start).toBeGreaterThanOrEqual(1800);
  });
});
