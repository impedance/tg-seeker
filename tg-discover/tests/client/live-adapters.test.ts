import { describe, expect, it } from 'vitest';
import { guardNoPremium } from '../../src/client/live-adapters.js';

describe('live policy guards', () => {
  it('rejects Stars and Premium-required global results at zero cost', () => {
    const result = guardNoPremium({ queryIsFree: false, starsAmount: 3 });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe('PREMIUM_REQUIRED');
    expect(result.error?.context['costStars']).toBe(0);
  });

  it('accepts a free wrapper envelope without implying completeness', () => {
    expect(guardNoPremium({ queryIsFree: true, starsAmount: 0 }).ok).toBe(true);
  });
});
