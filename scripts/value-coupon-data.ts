/**
 * Pure helpers for the payout-aware coupon evaluation (evaluate-value-coupons.ts).
 *
 * Everything here prices a result by STRECK: in a pari-mutuel V-game a winning
 * row is paid the pool divided by the number of winning rows, and the public's
 * rows contain a horse in proportion to its streck. Relative to the crowd's
 * average row, a horse's leg therefore pays 1 / streck when it wins. These are
 * streck-implied returns before takeout and tier shares, not ATG settlements.
 */
import { VALUE_SHARE_FLOOR } from '../src/services/analysis/ticketBudget';

export interface MarketHorse {
  liveOdds?: number;
  betDistribution?: number;
}

/** Normalized win-pool probabilities (1 / odds) and streck, or undefined when any horse lacks one. */
export function normalizedMarket(horses: MarketHorse[]): { odds?: number[]; shares?: number[] } {
  const inverse = horses.map(h => typeof h.liveOdds === 'number' && Number.isFinite(h.liveOdds) && h.liveOdds > 1 ? 1 / h.liveOdds : NaN);
  const oddsTotal = inverse.reduce((a, b) => a + b, 0);
  const streck = horses.map(h => typeof h.betDistribution === 'number' && Number.isFinite(h.betDistribution) && h.betDistribution >= 0 ? h.betDistribution : NaN);
  const streckTotal = streck.reduce((a, b) => a + b, 0);
  return {
    odds: horses.length && Number.isFinite(oddsTotal) && oddsTotal > 0 ? inverse.map(v => v / oddsTotal) : undefined,
    shares: horses.length && Number.isFinite(streckTotal) && streckTotal > 0 ? streck.map(v => v / streckTotal) : undefined,
  };
}

/** Price used for a winning horse: its streck, floored as in the app's optimizer. */
export const pricedShare = (share: number) => Math.max(share, VALUE_SHARE_FLOOR);

/** Negative log of the probability given to the winner(s); dead heats use the winners' total. */
export function winnerLogLoss(probabilities: number[], winners: number[]): number {
  if (!winners.length || winners.some(i => !(i >= 0 && i < probabilities.length))) throw new RangeError('Invalid winners');
  const probability = winners.reduce((sum, i) => sum + probabilities[i], 0);
  if (!(probability > 0)) return Infinity;
  return -Math.log(Math.min(1, probability));
}

/** Small deterministic generator so reports reproduce byte for byte. */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Percentile interval from resampling whole dates with replacement.
 * Races on one date share conditions and bettors, so dates are the unit.
 * Returns undefined when a replicate cannot evaluate the statistic.
 */
export function bootstrapByDate<T>(
  items: T[], dateOf: (item: T) => string, statistic: (sample: T[]) => number,
  replicates = 2000, seed = 20260926,
): { low: number; high: number } | undefined {
  const byDate = new Map<string, T[]>();
  for (const item of items) {
    const date = dateOf(item);
    byDate.set(date, [...(byDate.get(date) ?? []), item]);
  }
  const dates = [...byDate.keys()].sort();
  if (dates.length < 2) return undefined;
  const random = mulberry32(seed);
  const values: number[] = [];
  for (let r = 0; r < replicates; r++) {
    const sample: T[] = [];
    for (let d = 0; d < dates.length; d++) sample.push(...byDate.get(dates[Math.floor(random() * dates.length)])!);
    const value = statistic(sample);
    if (!Number.isFinite(value)) return undefined;
    values.push(value);
  }
  values.sort((a, b) => a - b);
  const at = (q: number) => values[Math.min(values.length - 1, Math.max(0, Math.round(q * (values.length - 1))))];
  return { low: at(0.025), high: at(0.975) };
}

export const VALUE_BUCKETS: ReadonlyArray<{ label: string; below: number }> = [
  { label: '< 0.60', below: 0.6 },
  { label: '0.60-0.80', below: 0.8 },
  { label: '0.80-1.00', below: 1 },
  { label: '1.00-1.25', below: 1.25 },
  { label: '1.25-1.60', below: 1.6 },
  { label: '>= 1.60', below: Infinity },
];

export const valueBucket = (value: number) => VALUE_BUCKETS.find(bucket => value < bucket.below)!.label;

export interface HorseValueRow {
  date: string;
  /** Predicted value: probability / priced streck. */
  value: number;
  share: number;
  won: boolean;
}

export interface BucketSummary {
  bucket: string;
  horses: number;
  wins: number;
  winRate: number;
  meanShare: number;
  /** Mean predicted value of the horses in the bucket. */
  predictedValue: number;
  /** Realized mean of won / priced streck: what one unit on each horse returns against the crowd. */
  realizedReturn: number;
  interval?: { low: number; high: number };
}

const realizedReturn = (rows: HorseValueRow[]) =>
  rows.reduce((sum, row) => sum + (row.won ? 1 / pricedShare(row.share) : 0), 0) / rows.length;

/**
 * Does a higher predicted value actually return more? If the value signal is
 * real, realized return rises with the bucket and passes 1 above it.
 */
export function summarizeValueBuckets(rows: HorseValueRow[], replicates = 2000, seed = 20260926): BucketSummary[] {
  return VALUE_BUCKETS.map(({ label }) => {
    const bucket = rows.filter(row => valueBucket(row.value) === label);
    if (!bucket.length) {
      return { bucket: label, horses: 0, wins: 0, winRate: 0, meanShare: 0, predictedValue: 0, realizedReturn: 0 };
    }
    const wins = bucket.filter(row => row.won).length;
    return {
      bucket: label, horses: bucket.length, wins, winRate: wins / bucket.length,
      meanShare: bucket.reduce((sum, row) => sum + row.share, 0) / bucket.length,
      predictedValue: bucket.reduce((sum, row) => sum + row.value, 0) / bucket.length,
      realizedReturn: realizedReturn(bucket),
      interval: bootstrapByDate(bucket, row => row.date, realizedReturn, replicates, seed),
    };
  });
}

export interface LegOutcome {
  covered: boolean;
  /** Streck-priced return of the leg's selections, bet evenly: 1 = the crowd's average. */
  legReturn: number;
  /** The leg's multiplier in a winning row's payout, times our winning rows in the leg. */
  payoutFactor: number;
}

/**
 * Score one leg. With a dead heat every row holding either winner wins, so the
 * crowd's winning rows scale with the winners' combined streck.
 */
export function scoreLeg(selected: number[], winners: number[], shareByNumber: Map<number, number>): LegOutcome {
  if (!selected.length || !winners.length) throw new RangeError('Empty leg');
  const shares = winners.map(n => shareByNumber.get(n));
  if (shares.some(s => s === undefined || !Number.isFinite(s))) throw new RangeError('Winner without streck');
  const hits = selected.filter(n => winners.includes(n)).length;
  const payoutFactor = hits / pricedShare(shares.reduce((a, b) => a! + b!, 0)!);
  return { covered: hits > 0, payoutFactor, legReturn: payoutFactor / selected.length };
}

/** Streck-implied top-tier return of a whole coupon, per krona, against the crowd's average row. */
export function scoreCard(legs: LegOutcome[], rows: number): { correctLegs: number; allCorrect: boolean; streckReturn: number } {
  if (!legs.length || !(rows >= 1)) throw new RangeError('Invalid coupon');
  const correctLegs = legs.filter(leg => leg.covered).length;
  const allCorrect = correctLegs === legs.length;
  return { correctLegs, allCorrect, streckReturn: allCorrect ? legs.reduce((p, leg) => p * leg.payoutFactor, 1) / rows : 0 };
}

export const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : NaN;

/** Normalized q^gamma for already-normalized win-pool probabilities. */
export function sharpen(probabilities: number[], gamma: number): number[] {
  const weights = probabilities.map(p => Math.pow(p, gamma));
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map(w => w / total);
}

/**
 * Exponent on the win-pool probabilities that maximizes winner log likelihood,
 * by golden-section search on [0.5, 2]. Above 1 means favourites win more
 * often than their prices say (the favourite-longshot bias).
 */
export function fitSharpness(races: Array<{ probabilities: number[]; winners: number[] }>): number {
  if (!races.length) throw new RangeError('No races to fit');
  const loss = (gamma: number) => mean(races.map(race => winnerLogLoss(sharpen(race.probabilities, gamma), race.winners)));
  let low = 0.5, high = 2;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let a = high - ratio * (high - low), b = low + ratio * (high - low);
  let fa = loss(a), fb = loss(b);
  for (let i = 0; i < 80; i++) {
    if (fa <= fb) { high = b; b = a; fb = fa; a = high - ratio * (high - low); fa = loss(a); }
    else { low = a; a = b; fa = fb; b = low + ratio * (high - low); fb = loss(b); }
  }
  return (low + high) / 2;
}
