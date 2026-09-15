// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { marketRankByKey } from '../historicalCalibrationService';
import type { V75RaceData } from '@/services/v75CalendarApi';

const race = (horses: Array<{ horseKey: string; liveOdds?: number; betDistribution?: number }>) =>
  ({ horses }) as unknown as V75RaceData;

describe('marketRankByKey', () => {
  it('treats the shortest odds as the favourite', () => {
    const ranks = marketRankByKey(
      race([
        { horseKey: 'a', liveOdds: 8.5 },
        { horseKey: 'b', liveOdds: 2.1 },
        { horseKey: 'c', liveOdds: 4.0 },
      ]),
      ['a', 'b', 'c']
    );
    expect(ranks!.get('b')).toBe(1);
    expect(ranks!.get('c')).toBe(2);
    expect(ranks!.get('a')).toBe(3);
  });

  it('falls back to bet distribution, where higher is more favoured', () => {
    const ranks = marketRankByKey(
      race([
        { horseKey: 'a', betDistribution: 0.10 },
        { horseKey: 'b', betDistribution: 0.42 },
      ]),
      ['a', 'b']
    );
    expect(ranks!.get('b')).toBe(1);
  });

  it('never mixes odds and bet distribution within one race', () => {
    // 'a' has odds only, 'b' has spelprocent only. Ranking across the two scales
    // would be meaningless, so the race is excluded rather than half-ranked.
    const ranks = marketRankByKey(
      race([
        { horseKey: 'a', liveOdds: 2.0 },
        { horseKey: 'b', betDistribution: 0.5 },
      ]),
      ['a', 'b']
    );
    expect(ranks).toBeNull();
  });

  it('excludes a race when any evaluated horse lacks market data', () => {
    // The horse without data could be the actual favourite, which would make
    // "market rank 1" a claim about a different horse than it appears to be.
    const ranks = marketRankByKey(
      race([
        { horseKey: 'a', liveOdds: 2.0 },
        { horseKey: 'b', liveOdds: 3.0 },
        { horseKey: 'c' },
      ]),
      ['a', 'b', 'c']
    );
    expect(ranks).toBeNull();
  });

  it('ignores non-positive and non-finite odds rather than ranking them first', () => {
    expect(marketRankByKey(race([
      { horseKey: 'a', liveOdds: 0 }, { horseKey: 'b', liveOdds: 3 },
    ]), ['a', 'b'])).toBeNull();
    expect(marketRankByKey(race([
      { horseKey: 'a', liveOdds: Number.NaN }, { horseKey: 'b', liveOdds: 3 },
    ]), ['a', 'b'])).toBeNull();
  });

  it('declines to rank a single-horse field', () => {
    expect(marketRankByKey(race([{ horseKey: 'a', liveOdds: 2 }]), ['a'])).toBeNull();
  });
});

describe('marketRankByKey source modes', () => {
  // The default blends two markets: it uses odds only when EVERY horse has
  // them, and silently switches the whole race to bet distribution otherwise.
  // That fallback fires in 45% of holdout races and the streck favourite wins
  // less often, so the blend reported 36.9% where the odds favourite alone
  // scores 38.1% - and the model's edge was being measured against it.
  const mixed = race([
    { horseKey: 'a', liveOdds: 3.0, betDistribution: 40 },
    { horseKey: 'b', betDistribution: 45 },
    { horseKey: 'c', liveOdds: 2.0, betDistribution: 15 },
  ]);

  it('falls back to bet distribution by default when a price is missing', () => {
    expect(marketRankByKey(mixed, ['a', 'b', 'c'])!.get('b')).toBe(1);
  });

  it('returns null for odds when any horse is unpriced, rather than substituting', () => {
    expect(marketRankByKey(mixed, ['a', 'b', 'c'], 'odds')).toBeNull();
  });

  it('ranks by price alone when every horse is priced', () => {
    const priced = race([
      { horseKey: 'a', liveOdds: 3.0, betDistribution: 60 },
      { horseKey: 'b', liveOdds: 2.0, betDistribution: 10 },
    ]);
    expect(marketRankByKey(priced, ['a', 'b'], 'odds')!.get('b')).toBe(1);
    expect(marketRankByKey(priced, ['a', 'b'], 'bets')!.get('a')).toBe(1);
  });
});
