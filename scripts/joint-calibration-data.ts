import { applyModernKmNormalization } from '../src/services/modernKm';
import { DEFAULT_WEIGHTS, type NormalizationWeights } from '../src/services/modernKm/types';
import { calculateEarningsPerStartAdjustment } from '../src/services/modernKm/performanceCalculators';
import { START_POINTS_FINAL_CAP_S, EARNINGS_MAX_BONUS_S } from '../src/services/modernKm/normalizationConstants';
import { kmTimeToSeconds, secondsToKmTime } from '../src/services/utils/kmTimeUtils';
import type { V75HorseResult } from '../src/components/v75/types/raceResultTypes';
import { compareByRanking, rankingScoreSeconds, UNCERTAINTY_PENALTY_SECONDS } from '../src/components/v75/utils/raceRanking';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { WEIGHT_KEYS, ZERO_WEIGHTS, weightFeatures } from './weight-signal-data';

export const JOINT_KEYS = [
  'postPosition', 'shoeType', 'sulkyType', 'driverPerformance', 'driverForm', 'driverEmpirical',
  'trackFamiliarity', 'form', 'distanceAdjustment', 'raceDistanceAdjustment', 'volteStartDistancePenalty',
  'startPoints', 'placePercentage', 'horseWinPercentage', 'earningsPerStart', 'gallopRisk', 'layoffPenalty',
  'ageFactor', 'genderAdjustment', 'consistencyFactor', 'trainerPerformance', 'oddsHistorical',
  'oddsLive', 'betDistribution', 'shoeChange',
] as const;
if (JSON.stringify(JOINT_KEYS) !== JSON.stringify(WEIGHT_KEYS)) throw new Error('Cached scorer schema needs updating');
export const DEFAULT_VECTOR = JOINT_KEYS.map(key => DEFAULT_WEIGHTS[key] ?? 0);
export const toWeights = (values: number[]): NormalizationWeights => {
  if (values.length !== JOINT_KEYS.length || values.some(v => !Number.isFinite(v) || v < 0 || v > 7)) {
    throw new Error('Invalid joint weight vector');
  }
  return { ...DEFAULT_WEIGHTS, ...Object.fromEntries(JOINT_KEYS.map((key, i) => [key, values[i]])) };
};

export interface JointHorse {
  key: string;
  driver: string;
  startNumber: number;
  odds: number | null;
  components: number[];
  rawSeconds: number;
  uncertaintyPenalty: number;
  tieOrder: number;
}
export interface JointRace {
  raceId: string;
  date: string;
  winner: string;
  horses: JointHorse[];
}

/** Only weights/caps change during search; all source transforms are computed once. */
export function compileHorse(horse: V75HorseResult, driver: string, odds: number | null, tieOrder: number): JointHorse {
  const result = horse.modernNormalizedResult;
  const factors = result?.normalizationFactors;
  if (!result || !factors || (result as any).isFallback || factors.enableTripDependencyModifier) {
    throw new Error(`Unsupported cached-normalizer input: ${horseResultKey(horse)}`);
  }
  const components = weightFeatures(horse).map(v => -v);
  // Unit-weight exports are already capped for these two terms. Cache their
  // uncapped transforms so a jointly fitted weight preserves the real cap.
  components[11] = applyModernKmNormalization(result.rawTime, factors,
    { ...ZERO_WEIGHTS, startPoints: .25 }).adjustments.startPoints / .25;
  components[14] = calculateEarningsPerStartAdjustment(factors.earningsPerStart);
  if (components.some(v => !Number.isFinite(v))) throw new Error(`Nonfinite component: ${horseResultKey(horse)}`);
  const compiled = { key: horseResultKey(horse), driver, odds, startNumber: horse.startNumber ?? horse.postPosition,
    components, rawSeconds: kmTimeToSeconds(result.rawTime),
    uncertaintyPenalty: horse.uncertain ? UNCERTAINTY_PENALTY_SECONDS : 0, tieOrder };
  const minimumWeights: number[] = components.map(v => v < 0 ? 7 : 0);
  minimumWeights[9] = DEFAULT_VECTOR[9];
  if (!Number.isFinite(cachedScore(compiled, minimumWeights))) throw new Error(`Weight bounds allow invalid time: ${compiled.key}`);
  return compiled;
}

export function canonicalTieOrder(horses: V75HorseResult[]): Map<string, number> {
  const equalTimes = horses.map(h => ({ ...h, uncertain: false, modernNormalizedResult: {
    ...h.modernNormalizedResult!, modernNormalizedTime: { minutes: 1, seconds: 0, tenths: 0 },
  } }));
  return new Map(equalTimes.sort(compareByRanking).map((h, i) => [horseResultKey(h), i]));
}

/** Keep the production summation groups/order: changing it can change rounding ties. */
export function cachedScore(horse: JointHorse, w: number[]): number {
  const c = horse.components;
  let sum = 0;
  sum += c[0] * w[0];
  sum += c[1] * w[1] + c[2] * w[2];
  let driver = c[3] * w[3];
  if (w[4] > 0) driver += c[4] * w[4];
  if (w[5] > 0) driver += c[5] * w[5];
  sum += driver;
  sum += c[6] * w[6];
  sum += c[7] * w[7];
  sum += c[8] * w[8];
  sum += c[9] * w[9];
  sum += c[10] * w[10];
  sum += Math.max(Math.min(c[11] * w[11], START_POINTS_FINAL_CAP_S), -START_POINTS_FINAL_CAP_S);
  sum += c[12] * w[12];
  sum += c[13] * w[13];
  sum += Math.max(c[14] * w[14], EARNINGS_MAX_BONUS_S);
  sum += c[15] * w[15];
  sum += c[16] * w[16];
  sum += c[17] * w[17];
  sum += c[18] * w[18];
  sum += c[19] * w[19];
  sum += c[20] * w[20];
  if (w[21] > 0) sum += c[21] * w[21];
  if (w[22] > 0) sum += c[22] * w[22];
  if (w[23] > 0) sum += c[23] * w[23];
  if (w[24] > 0) sum += c[24] * w[24];
  const value = horse.rawSeconds + sum;
  if (!Number.isFinite(value) || value <= 0) return Infinity;
  return kmTimeToSeconds(secondsToKmTime(value)) + horse.uncertaintyPenalty;
}

export function pick(race: JointRace, weights: number[]): string {
  let best: JointHorse | undefined;
  let score = Infinity;
  for (const horse of race.horses) {
    const value = cachedScore(horse, weights);
    if (!Number.isFinite(value)) throw new Error(`Invalid candidate time: ${race.raceId}/${horse.key}`);
    if (!best || value < score || (value === score && horse.tieOrder < best.tieOrder)) {
      best = horse;
      score = value;
    }
  }
  if (!best) throw new Error('Empty race');
  return best.key;
}

export function freezeDrivers(races: JointRace[], snapshot: Record<string, number>): JointRace[] {
  return races.map(r => ({ ...r, horses: r.horses.map(h => {
    const components = [...h.components];
    components[5] = snapshot[h.driver] ?? 0;
    return { ...h, components };
  }) }));
}

export function activeDimensions(races: JointRace[]): number[] {
  return JOINT_KEYS.flatMap((_, index) => index !== 9 && races.some(r => {
    const values = r.horses.map(h => h.components[index]);
    return Math.max(...values) - Math.min(...values) > 1e-12;
  }) ? [index] : []);
}

/** A failed winner comparison can stop early without changing top-1 accuracy. */
export function makeHitCounter(races: JointRace[]): (weights: number[]) => number {
  const prepared = races.map(race => {
    const winner = race.horses.find(h => h.key === race.winner);
    if (!winner) throw new Error(`Winner absent: ${race.raceId}`);
    const rivals = race.horses.filter(h => h !== winner).sort((a, b) =>
      cachedScore(a, DEFAULT_VECTOR) - cachedScore(b, DEFAULT_VECTOR) || a.tieOrder - b.tieOrder);
    return { winner, rivals };
  });
  return weights => {
    let hits = 0;
    for (const { winner, rivals } of prepared) {
      const score = cachedScore(winner, weights);
      if (!Number.isFinite(score)) throw new Error('Invalid winner time');
      let wins = true;
      for (const rival of rivals) {
        const other = cachedScore(rival, weights);
        if (!Number.isFinite(other)) throw new Error('Invalid rival time');
        if (other < score || (other === score && rival.tieOrder < winner.tieOrder)) { wins = false; break; }
      }
      if (wins) hits++;
    }
    return hits;
  };
}

export function assertParity(compiled: JointHorse, actual: V75HorseResult, weights: number[]): void {
  const score = cachedScore(compiled, weights);
  const expected = rankingScoreSeconds(actual);
  if (score !== expected) throw new Error(`Cached score mismatch: ${compiled.key}: ${score} != ${expected}`);
}
