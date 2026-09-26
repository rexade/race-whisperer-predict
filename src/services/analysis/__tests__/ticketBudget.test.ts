import { describe, expect, it } from 'vitest';
import {
  allocateBudget, allocateValueCoupon, allocateWithHitFloor, calibrateWinProbabilities, legValues, normalizeShares,
  summarizeSelections, valueRatios, VALUE_SHARE_FLOOR, type ValueLeg,
} from '../ticketBudget';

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

describe('value-aware allocation', () => {
  const seeded = (seed: number) => () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2 ** 32);
  const randomLeg = (random: () => number, size: number): ValueLeg => {
    const weights = Array.from({ length: size }, () => 0.01 + random());
    const total = weights.reduce((a, b) => a + b, 0);
    const probabilities = weights.sort((a, b) => b - a).map(w => w / total);
    // Streck loosely follows the probabilities, as it does in real pools.
    const shares = probabilities.map(p => p * (0.4 + 1.2 * random()) + 0.002 * random());
    return { probabilities, shares };
  };
  const objective = (legs: ValueLeg[], selections: number[][], weight: number) => legs.reduce((total, leg, i) => {
    const values = valueRatios(leg.probabilities, leg.shares);
    const hit = selections[i].reduce((sum, n) => sum + leg.probabilities[n], 0);
    const value = selections[i].reduce((sum, n) => sum + values[n], 0);
    return total + (weight === 1 ? 0 : (1 - weight) * Math.log(hit)) + (weight === 0 ? 0 : weight * Math.log(value));
  }, 0);
  const subsets = (size: number) => Array.from({ length: 2 ** size - 1 }, (_, mask) =>
    Array.from({ length: size }, (_, i) => i).filter(i => (mask + 1) & (1 << i)));

  it('matches exhaustive search over every rectangular selection', () => {
    const random = seeded(20260926);
    for (let sample = 0; sample < 150; sample++) {
      const legs = Array.from({ length: 2 + Math.floor(random() * 2) }, () => randomLeg(random, 2 + Math.floor(random() * 4)));
      const weight = [0, 0.25, 0.5, 0.75, 1][sample % 5];
      const budget = 1 + Math.floor(random() * 40);
      let best = -Infinity;
      const visit = (chosen: number[][], rows: number) => {
        if (rows > budget) return;
        if (chosen.length === legs.length) { best = Math.max(best, objective(legs, chosen, weight)); return; }
        for (const subset of subsets(legs[chosen.length].probabilities.length)) visit([...chosen, subset], rows * subset.length);
      };
      visit([], 1);
      const actual = allocateValueCoupon(legs, budget, weight);
      expect(actual.counts.reduce((a, b) => a * b, 1)).toBeLessThanOrEqual(budget);
      expect(actual.selections.map(s => s.length)).toEqual(actual.counts);
      expect(objective(legs, actual.selections, weight)).toBeCloseTo(best, 10);
    }
  });

  it('reproduces the hit-chance prefixes when payout has no weight', () => {
    const random = seeded(7);
    for (let sample = 0; sample < 100; sample++) {
      const legs = Array.from({ length: 3 + Math.floor(random() * 5) }, () => randomLeg(random, 2 + Math.floor(random() * 8)));
      const budget = 1 + Math.floor(random() * 500);
      const floors = legs.map(() => random() < 0.3 ? 2 : 1);
      const prefix = allocateBudget(legs.map(l => l.probabilities), budget, floors);
      const value = allocateValueCoupon(legs, budget, 0, floors);
      expect(value.counts).toEqual(prefix);
      value.selections.forEach((s, i) => expect(s).toEqual(Array.from({ length: prefix[i] }, (_, n) => n)));
    }
  });

  it('swaps an over-marked favourite for an under-marked horse only as payout gains weight', () => {
    // Favourite wins 50 % but carries 75 % of the rows; the second wins 30 % on 10 %.
    const leg: ValueLeg = { probabilities: [0.5, 0.3, 0.2], shares: [75, 10, 15] };
    expect(allocateValueCoupon([leg], 1, 0).selections).toEqual([[0]]);
    expect(allocateValueCoupon([leg], 1, 1).selections).toEqual([[1]]);
    expect(allocateValueCoupon([leg], 2, 0.5).selections).toEqual([[0, 1]]);
  });

  it('only singles horses allowed to be singles', () => {
    const leg: ValueLeg = { probabilities: [0.5, 0.3, 0.2], shares: [75, 10, 15], singleEligible: [true, false, false] };
    expect(allocateValueCoupon([leg], 1, 1).selections).toEqual([[0]]);
    const none = { ...leg, singleEligible: [false, false, false] };
    expect(allocateValueCoupon([none], 1, 1).counts).toEqual([]);
    expect(allocateValueCoupon([none], 2, 1).counts).toEqual([2]);
  });

  it('handles realistic 15-horse fields and eight legs within a 4,000-row budget', () => {
    const random = seeded(85);
    const legs = Array.from({ length: 8 }, () => randomLeg(random, 15));
    const result = allocateValueCoupon(legs, 4000, 0.5);
    expect(result.counts).toHaveLength(8);
    expect(result.counts.reduce((a, b) => a * b, 1)).toBeLessThanOrEqual(4000);
    const summary = summarizeSelections(legs, result.selections);
    expect(summary.hitProbability).toBeGreaterThan(0);
    expect(summary.valueIndex).toBeGreaterThan(0);
  });

  it('keeps the promised share of the best hit chance and never loses payout as the floor drops', () => {
    const random = seeded(4242);
    for (let sample = 0; sample < 60; sample++) {
      const legs = Array.from({ length: 4 + Math.floor(random() * 5) }, () => randomLeg(random, 4 + Math.floor(random() * 8)));
      const budget = 20 + Math.floor(random() * 600);
      const best = summarizeSelections(legs, allocateValueCoupon(legs, budget, 0).selections);
      let previous = { hitProbability: Infinity, valueIndex: 0, rows: 0 };
      for (const floor of [1, 0.75, 0.5, 0.25, 0.1]) {
        const result = allocateWithHitFloor(legs, budget, floor);
        const summary = summarizeSelections(legs, result.selections);
        const rows = result.counts.reduce((a, b) => a * b, 1);
        expect(rows).toBeLessThanOrEqual(budget);
        expect(summary.hitProbability).toBeGreaterThanOrEqual(floor * best.hitProbability * (1 - 1e-9));
        expect(result.valueWeight).toBeGreaterThanOrEqual(0);
        expect(result.valueWeight).toBeLessThanOrEqual(1);
        // Expected payout of the whole coupon is valueIndex * rows.
        expect(summary.valueIndex * rows).toBeGreaterThanOrEqual(previous.valueIndex * previous.rows * (1 - 1e-9));
        expect(summary.hitProbability).toBeLessThanOrEqual(previous.hitProbability * (1 + 1e-9));
        previous = { ...summary, rows };
      }
    }
  });

  it('matches the best hit chance at a floor of 1 and rejects invalid floors', () => {
    const legs: ValueLeg[] = [{ probabilities: [0.5, 0.3, 0.2], shares: [75, 10, 15] }, { probabilities: [0.6, 0.4], shares: [50, 50] }];
    const result = allocateWithHitFloor(legs, 2, 1);
    expect(summarizeSelections(legs, result.selections).hitProbability)
      .toBeCloseTo(summarizeSelections(legs, allocateValueCoupon(legs, 2, 0).selections).hitProbability, 12);
    for (const floor of [0, -0.5, 1.5, NaN]) expect(() => allocateWithHitFloor(legs, 2, floor)).toThrow(RangeError);
    expect(allocateWithHitFloor(legs, 0.5, 0.5).counts).toEqual([]);
  });

  it('prices value from separate probabilities when given', () => {
    const leg: ValueLeg = { probabilities: [0.5, 0.5], valueProbabilities: [0.8, 0.2], shares: [50, 50] };
    expect(legValues(leg)).toEqual([1.6, 0.4]);
    expect(allocateValueCoupon([leg], 1, 1).selections).toEqual([[0]]);
    expect(() => legValues({ ...leg, valueProbabilities: [1] })).toThrow(RangeError);
    expect(() => legValues({ ...leg, valueProbabilities: [0.8, 0.8] })).toThrow(RangeError);
  });

  it('prices streck against the field and floors near-zero shares', () => {
    expect(normalizeShares([30, 10])).toEqual([0.75, 0.25]);
    expect(valueRatios([0.5, 0.5], [75, 25])).toEqual([0.5 / 0.75, 0.5 / 0.25]);
    expect(valueRatios([0.9, 0.1], [100, 0])[1]).toBeCloseTo(0.1 / VALUE_SHARE_FLOOR, 12);
    for (const shares of [[], [0, 0], [-1, 2], [NaN, 1]]) expect(() => normalizeShares(shares)).toThrow(RangeError);
    expect(() => valueRatios([0.5, 0.5], [1])).toThrow(RangeError);
  });

  it('summarizes an explicit selection and rejects malformed ones', () => {
    const legs: ValueLeg[] = [{ probabilities: [0.6, 0.4], shares: [50, 50] }, { probabilities: [0.5, 0.5], shares: [80, 20] }];
    const summary = summarizeSelections(legs, [[0], [0, 1]]);
    expect(summary.hitProbability).toBeCloseTo(0.6, 12);
    // Leg 1: 0.6/0.5 = 1.2. Leg 2: mean of 0.5/0.8 and 0.5/0.2 = 1.5625.
    expect(summary.valueIndex).toBeCloseTo(1.2 * 1.5625, 12);
    expect(() => summarizeSelections(legs, [[0]])).toThrow(RangeError);
    expect(() => summarizeSelections(legs, [[0], []])).toThrow(RangeError);
    expect(() => summarizeSelections(legs, [[0, 0], [1]])).toThrow(RangeError);
    expect(() => summarizeSelections(legs, [[2], [1]])).toThrow(RangeError);
  });

  it('rejects invalid weights, budgets and distributions', () => {
    const leg: ValueLeg = { probabilities: [0.6, 0.4], shares: [50, 50] };
    for (const weight of [-0.1, 1.1, NaN]) expect(() => allocateValueCoupon([leg], 10, weight)).toThrow(RangeError);
    expect(() => allocateValueCoupon([leg], NaN, 0.5)).toThrow(RangeError);
    expect(() => allocateValueCoupon([{ probabilities: [0.6, 0.3], shares: [1, 1] }], 10, 0.5)).toThrow(RangeError);
    expect(() => allocateValueCoupon([{ ...leg, singleEligible: [true] }], 10, 0.5)).toThrow(RangeError);
    expect(allocateValueCoupon([], 10, 0.5)).toEqual({ counts: [], selections: [] });
  });
});
