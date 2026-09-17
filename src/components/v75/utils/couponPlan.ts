import { sortByPrediction, rankingScoreSeconds } from './raceRanking';
import { calibrateWinProbabilities, allocateBudget } from '@/services/analysis/ticketBudget';
import { couponCalibration, LEGACY_COUPON_TEMPERATURE } from '@/services/analysis/couponCalibration';
import type { V75RaceResult } from '../types/raceResultTypes';
import type { GameType } from '@/config/game';

export const DEFAULT_BUDGET_KR = 250;
export const MAX_COUPON_BUDGET_KR = 10_000;
/** Retained for legacy callers and frozen audit reproductions. */
export const COUPON_TEMPERATURE = LEGACY_COUPON_TEMPERATURE;
export const SPIK_MAX_ODDS = 2;
export const V85_STAKES = [1, 0.7, 0.5, 0.3] as const;
export type CouponStake = typeof V85_STAKES[number];

// ATG's row prices and V85 reduced-stake rules, checked 2026-09-16.
// Sources and scope: docs/coupon-optimizer-protocol-2026-09-16.md.
export const COUPON_RULES: Partial<Record<GameType, { legs: number; rowCostOre: number }>> = {
  V85: { legs: 8, rowCostOre: 50 }, V75: { legs: 7, rowCostOre: 50 },
  V86: { legs: 8, rowCostOre: 25 }, GS75: { legs: 7, rowCostOre: 100 },
  V64: { legs: 6, rowCostOre: 100 }, V65: { legs: 6, rowCostOre: 100 },
  V5: { legs: 5, rowCostOre: 100 }, V4: { legs: 4, rowCostOre: 200 },
  V3: { legs: 3, rowCostOre: 1000 }, dd: { legs: 2, rowCostOre: 500 },
  ld: { legs: 2, rowCostOre: 500 },
};

export interface CouponOptions {
  budgetKr?: number;
  gameType?: GameType;
  stake?: CouponStake;
  restrictSingles?: boolean;
}

export interface CouponLegProbabilities {
  probabilities: number[];
  topOdds?: number;
}

function budgetLimits(options: CouponOptions) {
  const { budgetKr = DEFAULT_BUDGET_KR, gameType = 'V85', stake = 1 } = options;
  const rules = COUPON_RULES[gameType];
  if (!rules) throw new RangeError('Unsupported coupon game');
  if (!V85_STAKES.includes(stake) || (gameType !== 'V85' && stake !== 1)) throw new RangeError('Unsupported stake');
  const budgetOre = Math.round(budgetKr * 100);
  if (!Number.isFinite(budgetKr) || budgetKr <= 0 || budgetKr > MAX_COUPON_BUDGET_KR
    || Math.abs(budgetKr * 100 - budgetOre) > 1e-7) throw new RangeError('Invalid budget');
  const rowCostOre = Math.round(rules.rowCostOre * stake);
  const rowLimit = stake < 1 ? 4000 : Infinity;
  return { rowCostOre, rowLimit, maxRows: Math.min(Math.floor(budgetOre / rowCostOre), rowLimit) };
}

/** Probability-only interface for audits. No outcomes enter the allocation. */
export function allocateCouponCoverage(legs: CouponLegProbabilities[], options: CouponOptions = {}): number[] {
  const { maxRows } = budgetLimits(options);
  const minCover = legs.map(leg => options.restrictSingles
    && !(Number.isFinite(leg.topOdds) && leg.topOdds! > 1 && leg.topOdds! <= SPIK_MAX_ODDS) ? 2 : 1);
  return allocateBudget(legs.map(leg => leg.probabilities), maxRows, minCover);
}

export type CouponPlan = {
  status: 'ready';
  coverage: Map<string, number>;
  counts: number[];
  selections: { raceId: string; numbers: number[] }[];
  rows: number;
  costKr: number;
  rowCostKr: number;
  rowLimit: number;
  predictedAllCorrect: number;
  probabilityCalibration: string;
  probabilityTemperature: number;
} | {
  status: 'unsupported' | 'incomplete' | 'invalid-budget' | 'invalid-stake' | 'infeasible';
  coverage: Map<string, number>;
};

/** Fail closed: a partial field/card must never masquerade as a valid coupon. */
export function buildCouponPlan(races: V75RaceResult[], options: CouponOptions = {}): CouponPlan {
  const { gameType = 'V85', stake = 1 } = options;
  const rules = COUPON_RULES[gameType];
  const unavailable = (status: Exclude<CouponPlan['status'], 'ready'>): CouponPlan => ({ status, coverage: new Map() });
  if (!rules) return unavailable('unsupported');
  if (!V85_STAKES.includes(stake) || (gameType !== 'V85' && stake !== 1)) return unavailable('invalid-stake');
  let limits: ReturnType<typeof budgetLimits>;
  try { limits = budgetLimits(options); } catch { return unavailable('invalid-budget'); }
  if (races.length !== rules.legs || new Set(races.map(r => r.raceId)).size !== races.length) return unavailable('incomplete');
  const ranked = races.map(r => sortByPrediction(r.horses ?? []));
  if (races.some((race, i) => !race.analysisComplete || !ranked[i].length || ranked[i].length !== race.horses.length
    || new Set(ranked[i].map(h => h.startNumber ?? h.postPosition)).size !== ranked[i].length
    || ranked[i].some(h => !Number.isSafeInteger(h.startNumber ?? h.postPosition) || (h.startNumber ?? h.postPosition) < 1))) {
    return unavailable('incomplete');
  }
  const calibration = couponCalibration(races, gameType);
  const legs = ranked.map(horses => ({
    probabilities: calibrateWinProbabilities(horses.map(rankingScoreSeconds), calibration.temperature),
    topOdds: horses[0].liveOdds,
  }));
  const counts = allocateCouponCoverage(legs, options);
  if (counts.length !== races.length) return unavailable('infeasible');
  const rows = counts.reduce((a, b) => a * b, 1);
  return {
    status: 'ready', counts, rows,
    probabilityCalibration: calibration.id, probabilityTemperature: calibration.temperature,
    coverage: new Map(races.map((race, i) => [race.raceId, counts[i]])),
    selections: races.map((race, i) => ({ raceId: race.raceId,
      numbers: ranked[i].slice(0, counts[i]).map(h => h.startNumber ?? h.postPosition) })),
    costKr: rows * limits.rowCostOre / 100, rowCostKr: limits.rowCostOre / 100, rowLimit: limits.rowLimit,
    predictedAllCorrect: legs.reduce((p, leg, i) => p * leg.probabilities.slice(0, counts[i]).reduce((a, b) => a + b, 0), 1),
  };
}

export function coveragePlan(races: V75RaceResult[], options: CouponOptions = {}): Map<string, number> {
  return buildCouponPlan(races, options).coverage;
}
