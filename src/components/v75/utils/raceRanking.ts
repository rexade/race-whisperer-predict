/**
 * Shared ranking helpers for the results views (race table, kupong, race strip).
 *
 * Views and coupons share the same ranking score. For the field model this
 * represents relative win strength, separate from the displayed km-time.
 * The legacy thresholds on this scale are:
 *   margin ≥ 0.8 s  → spik candidate (single)
 *   margin ≥ 0.3 s  → clear favorite
 *   otherwise       → open leg, spread
 */

import type { V75HorseResult } from '../types/raceResultTypes';
import { horseResultKey } from './horseResultIdentity';
import { FIELD_MODEL_ID } from '@/services/modernKm/fieldModel';

export const UNCERTAINTY_PENALTY_SECONDS = 0.2;

export const predictedSeconds = (h: V75HorseResult): number => {
  if (h.modernNormalizedResult?.isEstimated === true) return Number.POSITIVE_INFINITY;
  const t = h.modernNormalizedResult?.modernNormalizedTime;
  if (!t) return Number.POSITIVE_INFINITY;

  const seconds = t.minutes * 60 + t.seconds + t.tenths / 10;
  return Number.isFinite(seconds) && seconds > 0 ? seconds : Number.POSITIVE_INFINITY;
};

/** The score used everywhere a predicted order is presented or persisted. */
export const rankingScoreSeconds = (horse: V75HorseResult): number => {
  const seconds = predictedSeconds(horse);
  if (horse.modernNormalizedResult?.modelId === FIELD_MODEL_ID) {
    const score = horse.modernNormalizedResult.rankingScore;
    return Number.isFinite(seconds) && Number.isFinite(score) ? score : Number.POSITIVE_INFINITY;
  }
  return Number.isFinite(seconds)
    ? seconds + (horse.uncertain ? UNCERTAINTY_PENALTY_SECONDS : 0)
    : Number.POSITIVE_INFINITY;
};

/** Canonical race order, including deterministic tie-breakers. */
export function compareByRanking(a: V75HorseResult, b: V75HorseResult): number {
  const scoreA = rankingScoreSeconds(a);
  const scoreB = rankingScoreSeconds(b);
  if (scoreA !== scoreB) return scoreA - scoreB;

  const confidenceDifference = (b.confidence ?? 0) - (a.confidence ?? 0);
  if (confidenceDifference !== 0) return confidenceDifference;

  const startNumberDifference = (a.startNumber ?? a.postPosition) - (b.startNumber ?? b.postPosition);
  if (startNumberDifference !== 0) return startNumberDifference;

  const postPositionDifference = a.postPosition - b.postPosition;
  if (postPositionDifference !== 0) return postPositionDifference;

  return horseResultKey(a).localeCompare(horseResultKey(b));
}

/** Horses with a prediction, in canonical display order. */
export function sortByPrediction(horses: V75HorseResult[]): V75HorseResult[] {
  return horses
    .filter(h => Number.isFinite(rankingScoreSeconds(h)))
    .sort(compareByRanking);
}

/** Score gap between the first two choices, undefined for fewer than two. */
export function winnerMargin(sorted: V75HorseResult[]): number | undefined {
  return sorted.length >= 2
    ? rankingScoreSeconds(sorted[1]) - rankingScoreSeconds(sorted[0])
    : undefined;
}

export type LegConfidence = 'spik' | 'favorit' | 'oppet';

export function legConfidence(margin: number | undefined): LegConfidence {
  if (margin === undefined) return 'oppet';
  if (margin >= 0.8) return 'spik';
  if (margin >= 0.3) return 'favorit';
  return 'oppet';
}

export interface SpreadSuggestion {
  type: LegConfidence;
  /** Horses to cover, in rank order (1 for spik). */
  horses: V75HorseResult[];
}

/**
 * Suggested ticket coverage for a leg: the leader plus every horse within
 * COVER_WINDOW_S of the leader's predicted time, capped at MAX_COVER.
 */
const COVER_WINDOW_S = 0.6;
const MAX_COVER = 5;

export function spreadSuggestion(sorted: V75HorseResult[]): SpreadSuggestion {
  const margin = winnerMargin(sorted);
  const type = legConfidence(margin);
  if (sorted.length === 0) return { type: 'oppet', horses: [] };
  if (type === 'spik') return { type, horses: [sorted[0]] };

  const leader = rankingScoreSeconds(sorted[0]);
  const covered = sorted.filter(h => rankingScoreSeconds(h) - leader <= COVER_WINDOW_S).slice(0, MAX_COVER);
  // An open leg always deserves at least a 3-horse spread when the field allows
  const minCover = type === 'oppet' ? 3 : 2;
  const horses = covered.length >= minCover ? covered : sorted.slice(0, Math.min(minCover, sorted.length));
  return { type, horses };
}

/**
 * Value picks: horses the model ranks markedly higher than the betting market.
 * Market rank comes from betDistribution (spelprocent, descending). A horse is
 * a value pick when the model has it top-4 and at least 3 ranks above market.
 */
export function valuePickKeys(sorted: V75HorseResult[]): Set<string> {
  const withMarket = sorted.filter(h => h.betDistribution !== undefined && h.betDistribution > 0);
  if (withMarket.length < 4) return new Set();

  const marketOrder = [...withMarket].sort((a, b) => (b.betDistribution ?? 0) - (a.betDistribution ?? 0));
  const marketRank = new Map<string, number>();
  marketOrder.forEach((h, i) => marketRank.set(horseResultKey(h), i + 1));

  const value = new Set<string>();
  sorted.forEach((h, i) => {
    const modelRank = i + 1;
    const key = horseResultKey(h);
    const mkt = marketRank.get(key);
    if (mkt !== undefined && modelRank <= 4 && mkt - modelRank >= 3) value.add(key);
  });
  return value;
}

/** Shortest bar drawn, so the slowest horse still reads as present rather than absent. */
const STRENGTH_FLOOR = 0.08;

/**
 * A horse's predicted time as a 0-1 bar, scaled within its own race.
 *
 * Ranking is a within-race problem. Scaling against absolute km-times would
 * make every bar in a 1640m sprint look full and every bar in a 3140m stayer
 * look empty, which carries no information about who wins. Fastest fills the
 * bar, slowest gets the floor, the rest interpolate.
 */
export function fieldStrength(seconds: number, fieldSeconds: number[]): number {
  if (!Number.isFinite(seconds)) return 0;
  const valid = fieldSeconds.filter(Number.isFinite);
  if (valid.length === 0) return 0;

  const fastest = Math.min(...valid);
  const slowest = Math.max(...valid);
  if (slowest === fastest) return 1;

  const position = (seconds - fastest) / (slowest - fastest);
  const strength = 1 - position * (1 - STRENGTH_FLOOR);
  return Math.max(STRENGTH_FLOOR, Math.min(1, strength));
}
