import { applyModernKmNormalization } from '../src/services/modernKm';
import { DEFAULT_WEIGHTS, type NormalizationWeights } from '../src/services/modernKm/types';
import type { V75HorseResult } from '../src/components/v75/types/raceResultTypes';
import { compareByRanking, predictedSeconds } from '../src/components/v75/utils/raceRanking';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';

export const WEIGHT_KEYS = Object.keys(DEFAULT_WEIGHTS) as (keyof NormalizationWeights)[];
export const ZERO_WEIGHTS = WEIGHT_KEYS.reduce<NormalizationWeights>(
  (weights, key) => ({ ...weights, [key]: 0 }), { ...DEFAULT_WEIGHTS });
export const WEIGHT_GRID = [0, 0.25, 0.5, 1, 1.5, 2, 3, 5];
export const candidateWeights = (key: keyof NormalizationWeights) =>
  [...new Set([...WEIGHT_GRID, DEFAULT_WEIGHTS[key] ?? 0])].sort((a, b) => a - b);

export const hasCompletePredictions = (horses: V75HorseResult[]): boolean =>
  horses.length > 0 && horses.every(horse => Number.isFinite(predictedSeconds(horse)));

export function weightFeatures(horse: V75HorseResult): number[] {
  const result = horse.modernNormalizedResult;
  if (!result?.normalizationFactors || !result.rawTime || !Number.isFinite(predictedSeconds(horse))) {
    throw new Error(`Cannot extract production factors: ${horseResultKey(horse)}`);
  }
  return WEIGHT_KEYS.map(key => {
    const adjusted = applyModernKmNormalization(result.rawTime, result.normalizationFactors!,
      { ...ZERO_WEIGHTS, [key]: 1 });
    const feature = -adjusted.adjustments.total;
    if (!Number.isFinite(feature)) throw new Error(`Nonfinite feature: ${horseResultKey(horse)}/${key}`);
    return feature;
  });
}

/** Reuses the production engine, its rounding, and the canonical tie breakers. */
export function reweightHorses(horses: V75HorseResult[], weights: NormalizationWeights,
  driverRates?: Map<string, number>, driverNames?: Map<string, string>): V75HorseResult[] {
  return horses.map(horse => {
    const base = horse.modernNormalizedResult;
    if (!base?.normalizationFactors || !base.rawTime || base.isEstimated === true || (base as any).isFallback) {
      throw new Error(`Unsupported fallback: ${horseResultKey(horse)}`);
    }
    const factors = driverRates ? { ...base.normalizationFactors,
      driverEmpiricalWinRate: driverRates.get(driverNames!.get(horseResultKey(horse))!) } : base.normalizationFactors;
    const result = applyModernKmNormalization(base.rawTime, factors, weights);
    const updated = { ...horse, modernNormalizedResult: { ...base, ...result, normalizationFactors: factors } };
    if (!Number.isFinite(predictedSeconds(updated))) throw new Error(`Invalid reweighted time: ${horseResultKey(horse)}`);
    return updated;
  });
}

export const topKey = (horses: V75HorseResult[]) => horseResultKey([...horses].sort(compareByRanking)[0]);

export interface DateBlock { trainThrough: string; testFrom: string; testThrough: string }

/** Matches numpy.array_split: the earlier blocks receive the remainder dates. */
export function dateBlocks(input: string[], count = 5, initial = 0.45): DateBlock[] {
  const dates = [...new Set(input)].sort();
  if (dates.length < count + 4) throw new Error('Too few dates');
  let offset = Math.max(2, Math.floor(dates.length * initial));
  const remaining = dates.length - offset;
  return Array.from({ length: count }, (_, i) => {
    const size = Math.floor(remaining / count) + Number(i < remaining % count);
    const block = { trainThrough: dates[offset - 1], testFrom: dates[offset], testThrough: dates[offset + size - 1] };
    offset += size;
    return block;
  });
}

export function auditContexts(dates: string[], holdoutStart: string): Record<string, DateBlock> {
  const older = dates.filter(date => date < holdoutStart).sort();
  const contexts: Record<string, DateBlock> = {};
  const outer = [...dateBlocks(older), { trainThrough: older.at(-1)!, testFrom: holdoutStart, testThrough: [...dates].sort().at(-1)! }];
  outer.forEach((block, i) => {
    const label = i === 5 ? 'final' : `fold${i + 1}`;
    contexts[`${label}.test`] = block;
    dateBlocks(older.filter(date => date < block.testFrom), 2, 0.6).forEach((inner, j) => {
      contexts[`${label}.inner${j + 1}`] = inner;
    });
  });
  return contexts;
}
