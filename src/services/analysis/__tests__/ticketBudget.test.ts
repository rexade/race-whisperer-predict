import { describe, expect, it } from 'vitest';
import { allocateBudget, calibrateWinProbabilities } from '../ticketBudget';

describe('calibrateWinProbabilities', () => {
  it('never reorders the field', () => {
    // The whole contract between the two layers: the prediction model owns the
    // order, the ticket engine only decides how deep to go. A calibration that
    // could move #2 above #1 would silently corrupt a model that already works.
    const seconds = [72.1, 72.4, 73.0, 75.6, 78.2];

    const probs = calibrateWinProbabilities(seconds, 1.5);

    for (let i = 1; i < probs.length; i++) {
      expect(probs[i]).toBeLessThan(probs[i - 1]);
    }
  });

  it('produces a distribution over the field', () => {
    const probs = calibrateWinProbabilities([72.1, 72.4, 73.0], 1.5);

    expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    probs.forEach(p => expect(p).toBeGreaterThan(0));
  });

  it('spreads probability as the temperature rises', () => {
    // Temperature is the one fitted parameter: it sets how much a one-second
    // gap is worth, which is exactly what separates a 62/14 leg from a 34/29.
    const seconds = [72.0, 73.0, 74.0];

    const sharp = calibrateWinProbabilities(seconds, 0.5);
    const flat = calibrateWinProbabilities(seconds, 4.0);

    expect(sharp[0]).toBeGreaterThan(flat[0]);
    expect(sharp[2]).toBeLessThan(flat[2]);
  });
});

describe('allocateBudget', () => {
  const probability = (legs: number[][], counts: number[]) =>
    counts.reduce((p, n, i) => p * legs[i].slice(0, n).reduce((a, b) => a + b, 0), 1);

  it('matches exhaustive search on 300 seeded fields, budgets and floors', () => {
    let seed = 20260916;
    const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
    for (let sample = 0; sample < 300; sample++) {
      const legs = Array.from({ length: 2 + Math.floor(random() * 4) }, () => {
        const weights = Array.from({ length: 2 + Math.floor(random() * 4) }, () => 0.01 + random());
        const sum = weights.reduce((a, b) => a + b, 0);
        return weights.sort((a, b) => b - a).map(w => w / sum);
      });
      const floors = legs.map(() => random() < 0.3 ? 2 : 1);
      const budget = 1 + Math.floor(random() * 150);
      let best = -1;
      const visit = (counts: number[], rows: number) => {
        if (rows > budget) return;
        if (counts.length === legs.length) { best = Math.max(best, probability(legs, counts)); return; }
        for (let n = floors[counts.length]; n <= legs[counts.length].length; n++) visit([...counts, n], rows * n);
      };
      visit([], 1);
      const actual = allocateBudget(legs, budget, floors);
      if (best < 0) expect(actual).toEqual([]);
      else {
        expect(actual.reduce((a, b) => a * b, 1)).toBeLessThanOrEqual(budget);
        expect(probability(legs, actual)).toBeCloseTo(best, 12);
      }
    }
  });

  it('returns no allocation when mandatory coverage exceeds the budget', () => {
    expect(allocateBudget([[0.7, 0.3], [0.8, 0.2]], 3, [2, 2])).toEqual([]);
    expect(allocateBudget([[1]], 0)).toEqual([]);
    expect(allocateBudget([[1]], 20, [2])).toEqual([]);
    expect(allocateBudget([], 20)).toEqual([]);
  });

  it('rejects invalid inputs instead of silently producing a coupon', () => {
    for (const legs of [[[]], [[NaN, 1]], [[-0.1, 1.1]], [[0, 0]], [[0.1, 0.2]]]) {
      expect(() => allocateBudget(legs, 500)).toThrow(RangeError);
    }
    for (const budget of [NaN, Infinity, -1]) expect(() => allocateBudget([[1]], budget)).toThrow(RangeError);
    expect(() => allocateBudget([[1]], 20, [0])).toThrow(RangeError);
    expect(() => allocateBudget([[1]], 20, [1.5])).toThrow(RangeError);
    expect(() => allocateBudget([[1]], 20, [1, 1])).toThrow(RangeError);
  });

  it('is deterministic, does not reorder inputs and avoids buying zero probability', () => {
    const legs = [[1, 0, 0], [0.2, 0.8, 0]];
    const copy = structuredClone(legs);
    expect(allocateBudget(legs, 100)).toEqual([1, 2]);
    expect(allocateBudget(legs, 2.9)).toEqual([1, 2]);
    expect(legs).toEqual(copy);
  });

  it('buys coverage where it is cheapest in probability, not evenly', () => {
    // A 62/14 leg is near-settled: the second horse adds little for double the
    // rows. A 34/29 leg is genuinely open. With room for one extra horse it
    // belongs in the open leg - this is the whole point of the ticket layer.
    const settled = [0.62, 0.14, 0.09, 0.08, 0.07];
    const open = [0.34, 0.29, 0.17, 0.12, 0.08];

    expect(allocateBudget([settled, open], 2)).toEqual([1, 2]);
  });

  it('never exceeds the row budget', () => {
    const legs = Array.from({ length: 8 }, () => [0.3, 0.25, 0.2, 0.15, 0.1]);

    const n = allocateBudget(legs, 500);

    expect(n.reduce((a, b) => a * b, 1)).toBeLessThanOrEqual(500);
    n.forEach(v => expect(v).toBeGreaterThanOrEqual(1));
  });

  it('spends the budget rather than leaving it unused', () => {
    // 500 rows over 8 legs is roughly 2.17 horses each; leaving it at 1 would
    // waste the coupon.
    const legs = Array.from({ length: 8 }, () => [0.3, 0.25, 0.2, 0.15, 0.1]);

    const rows = allocateBudget(legs, 500).reduce((a, b) => a * b, 1);

    expect(rows).toBeGreaterThan(250);
  });

  it('respects a per-leg floor so a leg can be barred from being singled', () => {
    // Optional caller constraints must be honored without changing the ranking.
    const settled = [0.62, 0.14, 0.09, 0.08, 0.07];
    const open = [0.34, 0.29, 0.17, 0.12, 0.08];

    const free = allocateBudget([settled, open], 4);
    const barred = allocateBudget([settled, open], 4, [2, 1]);

    expect(free[0]).toBe(1);
    expect(barred[0]).toBeGreaterThanOrEqual(2);
  });
});
