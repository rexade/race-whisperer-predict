import { describe, expect, it } from 'vitest';
import { marketProbabilities, WIN_POOL_SHARPNESS } from '../marketProbability';

describe('marketProbabilities', () => {
  it('is normalized 1 / odds without sharpening', () => {
    const probabilities = marketProbabilities([2, 4, 4], 1)!;
    expect(probabilities[0]).toBeCloseTo(0.5, 12);
    expect(probabilities[1]).toBeCloseTo(0.25, 12);
  });

  it('shifts chance from longshots to favourites and keeps the order', () => {
    const plain = marketProbabilities([1.8, 5, 20, 60], 1)!;
    const sharp = marketProbabilities([1.8, 5, 20, 60])!;
    expect(WIN_POOL_SHARPNESS).toBeGreaterThan(1);
    expect(sharp.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(sharp[0]).toBeGreaterThan(plain[0]);
    expect(sharp[3]).toBeLessThan(plain[3]);
    for (let i = 1; i < sharp.length; i++) expect(sharp[i]).toBeLessThan(sharp[i - 1]);
  });

  it('refuses a field with any missing or invalid price', () => {
    for (const odds of [[], [2, undefined], [2, 1], [2, NaN], [2, Infinity], [2, -3]]) {
      expect(marketProbabilities(odds)).toBeUndefined();
    }
    expect(marketProbabilities([2, 3], 0)).toBeUndefined();
  });
});
