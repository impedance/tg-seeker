import { describe, it, expect } from 'vitest';
import { tierFromScore } from '../../src/models/score.js';

describe('tierFromScore', () => {
  it('returns A for >= 80', () => {
    expect(tierFromScore(87)).toBe('A');
  });
  it('returns B for >= 60', () => {
    expect(tierFromScore(72)).toBe('B');
  });
  it('returns C for >= 40', () => {
    expect(tierFromScore(55)).toBe('C');
  });
  it('returns D for < 40', () => {
    expect(tierFromScore(20)).toBe('D');
  });
  it('handles boundary 80', () => {
    expect(tierFromScore(80)).toBe('A');
  });
  it('handles boundary 0', () => {
    expect(tierFromScore(0)).toBe('D');
  });
  it('handles boundary 100', () => {
    expect(tierFromScore(100)).toBe('A');
  });
});
