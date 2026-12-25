import { V44_MODEL_ID } from '../modernKm/modelIdentity';
import { FIELD_MODEL_ID, FIELD_SCORE_SCALE } from '../modernKm/fieldModel';
import type { V75RaceResult } from '@/components/v75/types/raceResultTypes';
import type { GameType } from '@/config/game';

export const LEGACY_COUPON_TEMPERATURE = 2.869;
/** Frozen fit and later comparison: docs/v44-probability-calibration-2026-09-17.md. */
export const V44_COUPON_CALIBRATION = {
  id: 'v44-v85-temperature-2026-09-17',
  modelId: V44_MODEL_ID,
  temperature: 3.072985426598173,
  trainingThrough: '2026-02-28',
  sourceSha256: '0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c',
  provenanceSha256: '0c67b13a52b322134cfeaad0efcd1a1be6d706a241e43eedf8f0c9f8a79be6f5',
} as const;

export function couponCalibration(races: V75RaceResult[], gameType: GameType) {
  const profile = V44_COUPON_CALIBRATION;
  const eligible = gameType === 'V85' && races.length > 0 && races.every(race =>
    typeof race.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(race.date) && race.date > profile.trainingThrough
    && race.horses.length > 0 && race.horses.every(h => h.modernNormalizedResult?.modelId === profile.modelId));
  if (races.length && races.every(race => race.horses.length && race.horses.every(h =>
    h.modernNormalizedResult?.modelId === FIELD_MODEL_ID && !h.modernNormalizedResult.isEstimated
    && Number.isFinite(h.modernNormalizedResult.rankingScore)))) {
    return { id: FIELD_MODEL_ID, temperature: FIELD_SCORE_SCALE };
  }
  return eligible ? { id: profile.id, temperature: profile.temperature }
    : { id: 'legacy', temperature: LEGACY_COUPON_TEMPERATURE };
}
