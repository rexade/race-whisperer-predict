import { describe, expect, it } from 'vitest';
import { applyModernKmNormalization, type ModernNormalizationFactors } from '@/services/modernKm';
import { WEIGHT_PRESETS } from '@/services/modernKm/presetWeights';
import { DEFAULT_WEIGHTS } from '@/services/modernKm/types';
import { predictionModelId, V44_MODEL_ID } from '@/services/modernKm/modelIdentity';
import { buildCouponPlan } from '@/components/v75/utils/couponPlan';
import { RaceReanalysisService } from '@/components/v75/services/raceReanalysisService';
import type { V75HorseResult, V75RaceResult } from '@/components/v75/types/raceResultTypes';
import { couponCalibration, LEGACY_COUPON_TEMPERATURE, V44_COUPON_CALIBRATION } from '../couponCalibration';

const v44 = WEIGHT_PRESETS.find(p => p.name.startsWith('V44 '))!;
const factors: ModernNormalizationFactors = {
  postPosition: 1, distance: 2140, raceDistance: 2140, startMethod: 'auto',
  shoesFront: 'unknown', shoesBack: 'unknown', sulkyType: 'unknown',
  homeTrack: 'Solvalla', raceTrack: 'Solvalla', driverExperience: 0, driverWinPercentage: 0,
  horseWinPercentage: 0, startPoints: 0, placePercentage: 0, earningsPerStart: 0,
  horseBirthYear: 2021, raceYear: 2026,
};

function card(): V75RaceResult[] {
  return Array.from({ length: 8 }, (_, i) => ({
    raceId: `r${i}`, raceNumber: i + 1, date: '2026-09-19', analysisComplete: true,
    track: 'Solvalla', distance: 2140, startMethod: 'auto', name: 'Race', prize: 0,
    horses: Array.from({ length: 6 }, (_, j): V75HorseResult => {
      const rawKmTime = { minutes: 1, seconds: 12 + j, tenths: 0 };
      const normalized = applyModernKmNormalization(rawKmTime, factors, v44.weights, v44.postPositionCurves);
      normalized.normalizationFactors = factors;
      return { raceId: `r${i}`, raceNumber: i + 1, horseKey: `${i}-${j}`, horseId: i * 10 + j,
        horseName: `Horse ${j}`, startNumber: j + 1, postPosition: j + 1, driverName: 'Driver',
        track: 'Solvalla', distance: 2140, startMethod: 'auto', rawKmTime,
        modernNormalizedResult: normalized };
    }),
  }));
}

describe('V44 coupon calibration identity', () => {
  it('recognizes the complete frozen model including implicit flat curves', () => {
    expect(predictionModelId(v44.weights, v44.postPositionCurves)).toBe(V44_MODEL_ID);
    expect(predictionModelId({ ...v44.weights })).toBe(V44_MODEL_ID);
    expect(predictionModelId({ ...v44.weights, form: v44.weights.form + 0.01 }, v44.postPositionCurves)).toBeUndefined();
    expect(predictionModelId(v44.weights, { ...v44.postPositionCurves!, auto: { ...v44.postPositionCurves!.auto, 1: 0 } })).toBeUndefined();
    expect(predictionModelId(v44.weights, WEIGHT_PRESETS.find(p => p.name.startsWith('V39 '))!.postPositionCurves)).toBeUndefined();
    expect(predictionModelId(DEFAULT_WEIGHTS)).toBeUndefined();
  });

  it('uses the fitted profile through actual normalization and coupon allocation', () => {
    const races = card();
    const plan = buildCouponPlan(races);
    expect(plan.status).toBe('ready');
    if (plan.status !== 'ready') throw new Error('Expected coupon');
    expect(plan.probabilityCalibration).toBe(V44_COUPON_CALIBRATION.id);
    expect(plan.probabilityTemperature).toBe(V44_COUPON_CALIBRATION.temperature);
    expect(plan.costKr).toBeLessThanOrEqual(250);
    const legacy = structuredClone(races);
    legacy.forEach(r => r.horses.forEach(h => { delete h.modernNormalizedResult.modelId; }));
    const oldPlan = buildCouponPlan(legacy);
    if (oldPlan.status !== 'ready') throw new Error('Expected legacy coupon');
    expect(oldPlan.probabilityTemperature).toBe(LEGACY_COUPON_TEMPERATURE);
    expect(plan.predictedAllCorrect).toBeLessThan(oldPlan.predictedAllCorrect);
  });

  it('does not apply the profile to other games, mixed models or calibration dates', () => {
    const races = card();
    expect(couponCalibration(races, 'V75').id).toBe('legacy');
    races[0].date = V44_COUPON_CALIBRATION.trainingThrough;
    expect(couponCalibration(races, 'V85').id).toBe('legacy');
    races[0].date = undefined;
    expect(couponCalibration(races, 'V85').id).toBe('legacy');
    races[0].date = '2026-09-19';
    races[0].horses[0].modernNormalizedResult.modelId = undefined;
    expect(couponCalibration(races, 'V85').id).toBe('legacy');
  });

  it('replaces model identity during reanalysis and rejects extra scoring modifiers', () => {
    const original = card();
    const custom = RaceReanalysisService.reanalyzeWithNewWeights(original, { ...v44.weights, form: 0 }, v44.postPositionCurves);
    expect(couponCalibration(custom, 'V85').id).toBe('legacy');
    const restored = RaceReanalysisService.reanalyzeWithNewWeights(custom, v44.weights, v44.postPositionCurves);
    expect(couponCalibration(restored, 'V85').id).toBe(V44_COUPON_CALIBRATION.id);
    expect(applyModernKmNormalization({ minutes: 1, seconds: 12, tenths: 0 },
      { ...factors, enableTripDependencyModifier: true }, v44.weights, v44.postPositionCurves).modelId).toBeUndefined();
  });
});
