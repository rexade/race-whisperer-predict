import { describe, expect, it } from 'vitest';
import {
  bootstrapByDate, fitSharpness, mulberry32, normalizedMarket, pricedShare, scoreCard, scoreLeg, sharpen, summarizeValueBuckets,
  valueBucket, winnerLogLoss, type HorseValueRow,
} from '../value-coupon-data';

describe('market normalization', () => {
  it('normalizes win odds and streck over the field and refuses partial fields', () => {
    const market = normalizedMarket([{ liveOdds: 2, betDistribution: 60 }, { liveOdds: 4, betDistribution: 40 }]);
    expect(market.odds![0]).toBeCloseTo(2 / 3, 12);
    expect(market.shares).toEqual([0.6, 0.4]);
    expect(normalizedMarket([{ liveOdds: 1, betDistribution: 60 }, { liveOdds: 4 }])).toEqual({ odds: undefined, shares: undefined });
    expect(normalizedMarket([])).toEqual({ odds: undefined, shares: undefined });
    expect(normalizedMarket([{ liveOdds: 3, betDistribution: 0 }, { liveOdds: 3, betDistribution: 0 }]).shares).toBeUndefined();
  });

  it('floors streck when pricing a winner', () => {
    expect(pricedShare(0.2)).toBe(0.2);
    expect(pricedShare(0.001)).toBe(0.01);
  });
});

describe('winner log loss', () => {
  it('scores the winner, sums dead heats and rejects missing winners', () => {
    expect(winnerLogLoss([0.5, 0.3, 0.2], [1])).toBeCloseTo(-Math.log(0.3), 12);
    expect(winnerLogLoss([0.5, 0.3, 0.2], [1, 2])).toBeCloseTo(-Math.log(0.5), 12);
    expect(winnerLogLoss([1, 0], [1])).toBe(Infinity);
    expect(() => winnerLogLoss([0.5, 0.5], [])).toThrow(RangeError);
    expect(() => winnerLogLoss([0.5, 0.5], [2])).toThrow(RangeError);
  });
});

describe('date bootstrap', () => {
  it('is deterministic, resamples whole dates and brackets the estimate', () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ date: `d${i % 10}`, value: i % 10 }));
    const stat = (sample: typeof items) => sample.reduce((a, b) => a + b.value, 0) / sample.length;
    const first = bootstrapByDate(items, item => item.date, stat, 500, 1);
    expect(first).toEqual(bootstrapByDate(items, item => item.date, stat, 500, 1));
    expect(first!.low).toBeLessThanOrEqual(4.5);
    expect(first!.high).toBeGreaterThanOrEqual(4.5);
    expect(bootstrapByDate([{ date: 'one', value: 1 }], item => item.date, stat)).toBeUndefined();
    const random = mulberry32(3);
    expect(Array.from({ length: 5 }, random).every(v => v >= 0 && v < 1)).toBe(true);
  });
});

describe('value buckets', () => {
  it('assigns bucket boundaries to the upper bucket', () => {
    expect(valueBucket(0.59)).toBe('< 0.60');
    expect(valueBucket(1)).toBe('1.00-1.25');
    expect(valueBucket(1.6)).toBe('>= 1.60');
  });

  it('reports realized streck-priced return per bucket', () => {
    const rows: HorseValueRow[] = [
      { date: 'a', value: 1.3, share: 0.1, won: true },
      { date: 'b', value: 1.3, share: 0.1, won: false },
      { date: 'a', value: 0.5, share: 0.5, won: false },
      { date: 'b', value: 0.5, share: 0.5, won: true },
    ];
    const buckets = summarizeValueBuckets(rows, 200, 1);
    const high = buckets.find(b => b.bucket === '1.25-1.60')!;
    const low = buckets.find(b => b.bucket === '< 0.60')!;
    expect(high).toMatchObject({ horses: 2, wins: 1, winRate: 0.5, realizedReturn: 5 });
    expect(low).toMatchObject({ horses: 2, wins: 1, realizedReturn: 1 });
    expect(buckets.find(b => b.bucket === '0.80-1.00')!.horses).toBe(0);
  });
});

describe('coupon scoring', () => {
  const shares = new Map([[1, 0.5], [2, 0.3], [3, 0.2]]);

  it('prices a covered winner by its streck and spreads the leg return over the selection', () => {
    expect(scoreLeg([1, 2], [2], shares)).toEqual({ covered: true, payoutFactor: 1 / 0.3, legReturn: 1 / 0.6 });
    expect(scoreLeg([1], [3], shares)).toEqual({ covered: false, payoutFactor: 0, legReturn: 0 });
  });

  it('counts both winning rows and the shared crowd rows in a dead heat', () => {
    const leg = scoreLeg([2, 3], [2, 3], shares);
    expect(leg.payoutFactor).toBeCloseTo(2 / 0.5, 12);
    expect(() => scoreLeg([1], [4], shares)).toThrow(RangeError);
    expect(() => scoreLeg([], [1], shares)).toThrow(RangeError);
  });

  it('pays a card only when every leg is covered, per krona of rows', () => {
    const legs = [scoreLeg([1, 2], [2], shares), scoreLeg([1], [1], shares)];
    expect(scoreCard(legs, 2)).toEqual({ correctLegs: 2, allCorrect: true, streckReturn: (1 / 0.3) * (1 / 0.5) / 2 });
    expect(scoreCard([legs[0], scoreLeg([1], [3], shares)], 2)).toEqual({ correctLegs: 1, allCorrect: false, streckReturn: 0 });
    expect(() => scoreCard([], 1)).toThrow(RangeError);
  });

  it('returns exactly 1 on average when the crowd\'s streck is the true win chance', () => {
    // Cover the whole field; each horse wins as often as it is marked.
    const expected = [...shares].reduce((sum, [winner, share]) => sum + share * scoreLeg([1, 2, 3], [winner], shares).legReturn, 0);
    expect(expected).toBeCloseTo(1, 12);
  });
});

describe('win-pool sharpening', () => {
  it('normalizes q to a power and leaves gamma = 1 unchanged', () => {
    expect(sharpen([0.5, 0.3, 0.2], 1).map(v => +v.toFixed(12))).toEqual([0.5, 0.3, 0.2]);
    const sharp = sharpen([0.5, 0.3, 0.2], 1.5);
    expect(sharp.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(sharp[0]).toBeGreaterThan(0.5);
  });

  it('recovers a planted favourite-longshot exponent from simulated winners', () => {
    const random = mulberry32(11);
    const races = Array.from({ length: 4000 }, () => {
      const raw = Array.from({ length: 10 }, () => Math.exp(1.2 * (random() - 0.5) * 3));
      const total = raw.reduce((a, b) => a + b, 0);
      const probabilities = raw.map(v => v / total);
      const truth = sharpen(probabilities, 1.3);
      let draw = random(), winner = 0;
      while (winner < truth.length - 1 && (draw -= truth[winner]) > 0) winner++;
      return { probabilities, winners: [winner] };
    });
    expect(fitSharpness(races)).toBeGreaterThan(1.2);
    expect(fitSharpness(races)).toBeLessThan(1.4);
    expect(() => fitSharpness([])).toThrow(RangeError);
  });
});
