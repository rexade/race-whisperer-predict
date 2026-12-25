// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RaceReanalysisService } from '../../services/raceReanalysisService';
import type { V75RaceResult } from '../../types/raceResultTypes';
import { RaceScoreCalculator } from '../../services/raceScoreCalculator';
import { processHorseResults } from '../horseResultProcessor';
import { predictedSeconds, rankingScoreSeconds, sortByPrediction } from '../raceRanking';
import { buildCouponPlan } from '../couponPlan';
import { FIELD_MODEL_ID, FIELD_SCORE_SCALE, FIELD_WEIGHTS, fieldContext } from '@/services/modernKm/fieldModel';
import { DEFAULT_WEIGHTS, type NormalizationWeights } from '@/services/modernKm/types';
import { parseNormalizationWeights } from '@/services/modernKm/weightConfig';
import { V44_MODEL_ID, V44_WEIGHTS } from '@/services/modernKm/v44Model';
import type { V75RaceData } from '@/services/v75CalendarApi';
import type { HorseRawKmTime } from '@/services/types/kmTimeTypes';
import { kmTimeToSeconds } from '@/services/utils/kmTimeUtils';

function runner(id: number, odds: number, shares: number): V75RaceData['horses'][number] {
  return {
    horseId: id, horseKey: String(id), name: 'H' + id, startNumber: id, postPosition: id,
    distance: 2140, age: 5, homeTrack: 'Solvalla', liveOdds: odds, betDistribution: shares,
    driver: { firstName: 'A', lastName: 'B', experience: 0, winPercentage: 0, winPercentage2025: 1200 },
    statistics: { startPoints: 1000, placePercentage: 4500, winPercentage: 1500, earningsPerStart: 900000 },
    shoes: { front: true, back: true }, sulky: { type: 'VA' },
  };
}

function raw(id: number, seconds: number): HorseRawKmTime {
  const time = { minutes: 1, seconds, tenths: 0 };
  return {
    horseId: id, horseName: 'H' + id, rawBestTime: time, bestTime: time, bestRecordTime: time,
    allTimes: [], validTimesCount: 2, lastRaceDate: '2026-09-01',
  };
}

const input = (): V75RaceData => ({
  raceId: 'race', raceNumber: 1, date: '2026-09-16', track: 'Solvalla', name: 'Test',
  distance: 2140, startMethod: 'auto', prize: 0,
  horses: [runner(1, 25, 4), runner(2, 1.8, 70), runner(3, 5, 26), { ...runner(4, 0, 0), scratched: true }],
});
const history = () => [raw(1, 12), raw(2, 15), raw(3, 14), raw(4, 21)];
async function analyze(weights = FIELD_WEIGHTS, race = input(), records = history()) {
  const horses = await processHorseResults(race, records, weights);
  return { ...race, analysisComplete: true, horses: RaceScoreCalculator.calculateScoresAndRanks(horses) };
}

describe('field model', () => {
  it('round-trips the preset without changing legacy weight vectors', () => {
    expect(parseNormalizationWeights(JSON.parse(JSON.stringify(FIELD_WEIGHTS)))).toEqual(FIELD_WEIGHTS);
    expect(parseNormalizationWeights(DEFAULT_WEIGHTS)).toEqual(DEFAULT_WEIGHTS);
    expect(parseNormalizationWeights({ ...DEFAULT_WEIGHTS, fieldModel: 2 })).toBeNull();
    expect(DEFAULT_WEIGHTS.fieldModel).toBeUndefined();
  });

  it('uses the active field and separates time from rank, including persisted results', async () => {
    const { horses } = await analyze();
    const [favorite, , outsider] = horses;
    expect(favorite.horseId).toBe(2);
    expect(outsider.horseId).toBe(1);
    expect(predictedSeconds(favorite)).toBeGreaterThan(predictedSeconds(outsider));
    expect(rankingScoreSeconds(favorite)).toBeLessThan(rankingScoreSeconds(outsider));
    const result = favorite.modernNormalizedResult;
    expect(result.normalizationFactors.fieldContext).toEqual({ medianSeconds: 74, month: 9, market: 'both' });
    expect(result.modelId).toBe(FIELD_MODEL_ID);
    expect(Math.abs(kmTimeToSeconds(result.rawTime) + result.adjustments.total - predictedSeconds(favorite))).toBeLessThanOrEqual(0.05);
    const saved = RaceScoreCalculator.prepareAnalysisData(horses);
    expect(saved[0]).toMatchObject({ horseId: 2, rank: 1, predictedTime: favorite.predictedTime, finalScore: rankingScoreSeconds(favorite) });
    const race = input();
    race.horses[1].liveOdds = 100;
    race.horses[1].betDistribution = 0.1;
    const updated = (await analyze(FIELD_WEIGHTS, race)).horses.find(h => h.horseId === 2)!;
    expect(predictedSeconds(updated)).toBe(predictedSeconds(favorite));
    expect(updated.rank).toBe(3);
  });

  it('distinguishes scores smaller than the display precision and calibrates the coupon once', async () => {
    const inputRace = input();
    inputRace.horses = [runner(1, 3.01, 50), runner(2, 3, 50)];
    const race = await analyze(FIELD_WEIGHTS, inputRace, [raw(1, 14), raw(2, 14)]);
    const [first, second] = race.horses;
    expect(first.horseId).toBe(2);
    expect(predictedSeconds(first)).toBe(predictedSeconds(second));
    const plan = buildCouponPlan(Array.from({ length: 8 }, (_, i) => ({ ...race, raceId: 'race' + i })));
    if (plan.status !== 'ready') throw new Error(plan.status);
    expect(plan.probabilityCalibration).toBe(FIELD_MODEL_ID);
    expect(plan.probabilityTemperature).toBe(FIELD_SCORE_SCALE);
    const estimates = plan.legs[0].horses;
    expect(estimates[0].startNumber).toBe(2);
    expect(estimates[0].probability).toBeCloseTo(1 / (1 + (3 / 3.01) ** 0.7696), 10);
    expect(estimates[0].probability + estimates[1].probability).toBeCloseTo(1, 12);
  });

  it('uses the same complete markets for every contender and handles sparse history', () => {
    const a = { rawKmTime: raw(1, 11).bestTime, liveOdds: 2, betDistribution: 50 };
    const b = { rawKmTime: raw(2, 14).bestTime, liveOdds: 4, betDistribution: 25 };
    expect(fieldContext([a, b])?.medianSeconds).toBe(72.5);
    expect(fieldContext([a, { ...b, liveOdds: NaN }])?.market).toBe('shares');
    expect(fieldContext([a, { ...b, betDistribution: 0 }])?.market).toBe('odds');
    expect(fieldContext([a, {}])?.market).toBe('none');
    expect(fieldContext([{}])).toBeUndefined();
  });

  it('recomputes the same scores on preset changes, including legacy analyses', async () => {
    const original = await analyze(DEFAULT_WEIGHTS);
    const switchTo = (race: V75RaceResult, weights: NormalizationWeights) =>
      RaceReanalysisService.reanalyzeWithNewWeights([race], weights)[0];
    const field = switchTo(original, FIELD_WEIGHTS);
    expect(field.horses).toEqual((await analyze()).horses);
    const v44 = switchTo(field, V44_WEIGHTS);
    expect(v44.horses[0].modernNormalizedResult.modelId).toBe(V44_MODEL_ID);
    expect(v44.horses[0].modernNormalizedResult.rankingScore).toBeUndefined();
    expect(switchTo(v44, DEFAULT_WEIGHTS).horses).toEqual(original.horses);
  });

  it('keeps damaged cached times out of ranks and coupons', async () => {
    const records = history();
    records[0].rawBestTime = { minutes: 11, seconds: 30, tenths: 0 };
    records[2].usedInvalidTimeFallback = true;
    const race = await analyze(FIELD_WEIGHTS, input(), records);
    expect(sortByPrediction(race.horses).map(h => h.horseId)).toEqual([2, 3]);
    expect(race.horses[0].modernNormalizedResult.normalizationFactors.fieldContext.medianSeconds).toBe(75);
    expect(RaceScoreCalculator.prepareAnalysisData(race.horses).filter(h => h.predictedTime)).toHaveLength(2);
    const card = Array.from({ length: 8 }, (_, i) => ({ ...race, raceId: String(i) }));
    expect(buildCouponPlan(card).status).toBe('incomplete');
    const legacy = await analyze(DEFAULT_WEIGHTS, input(), records);
    const [converted] = RaceReanalysisService.reanalyzeWithNewWeights([legacy], FIELD_WEIGHTS);
    expect(sortByPrediction(converted.horses)).toEqual(sortByPrediction(race.horses));
    const [restored] = RaceReanalysisService.reanalyzeWithNewWeights([converted], DEFAULT_WEIGHTS);
    expect(sortByPrediction(restored.horses)).toHaveLength(2);
  });

  it('scores a horse with only an invalid-start time as average pace', async () => {
    const flagged = (seconds: number) => {
      const records = history();
      records[2] = { ...raw(3, seconds), usedInvalidTimeFallback: true };
      return analyze(FIELD_WEIGHTS, input(), records);
    };
    const [fast, slow] = [await flagged(10), await flagged(20)];
    const horse = (race: typeof fast, id: number) => race.horses.find(h => h.horseId === id)!;
    expect(sortByPrediction(fast.horses)).toHaveLength(3);
    // The doubtful time moves neither the horse, the field median nor the other horses.
    for (const id of [1, 2, 3]) {
      expect(rankingScoreSeconds(horse(fast, id))).toBe(rankingScoreSeconds(horse(slow, id)));
      expect(predictedSeconds(horse(fast, id))).toBe(predictedSeconds(horse(slow, id)));
    }
    const trusted = await analyze(FIELD_WEIGHTS, input(), [raw(1, 12), raw(2, 15), raw(3, 13)]);
    expect(horse(fast, 3).modernNormalizedResult.normalizationFactors.fieldContext.medianSeconds).toBe(73.5);
    expect(horse(trusted, 3).modernNormalizedResult.normalizationFactors.fieldContext.medianSeconds).toBe(73);
  });

  it('can rank a field where every time is from an invalid start', async () => {
    const records = history().map(record => ({ ...record, usedInvalidTimeFallback: true }));
    const race = await analyze(FIELD_WEIGHTS, input(), records);
    expect(sortByPrediction(race.horses).map(h => h.horseId)).toEqual([2, 3, 1]);
    const legacy = await analyze(DEFAULT_WEIGHTS, input(), records);
    expect(RaceReanalysisService.reanalyzeWithNewWeights([legacy], FIELD_WEIGHTS)[0].horses).toEqual(race.horses);
  });
});
