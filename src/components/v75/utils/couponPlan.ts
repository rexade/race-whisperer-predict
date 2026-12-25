import { sortByPrediction, rankingScoreSeconds } from './raceRanking';
import {
  calibrateWinProbabilities, allocateBudget, allocateWithHitFloor, legValues, normalizeShares, summarizeSelections,
  type ValueLeg,
} from '@/services/analysis/ticketBudget';
import { marketProbabilities } from '@/services/analysis/marketProbability';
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

/**
 * What the coupon is built to maximize.
 *
 * - hit: the chance that every leg is covered (the original planner).
 * - balanced: the highest expected payout keeping at least half that chance.
 * - value: the highest expected payout keeping at least a quarter of it.
 *
 * Hit chance always comes from the model. The payout is priced by comparing
 * a win chance with the public's streck: by default the win-pool odds,
 * corrected for the favourite-longshot bias, because the model's softmax
 * probabilities are flatter than the market for longshots and would invent
 * value there. The payout modes are untested against real settlements; see
 * docs/value-coupon-2026-09-26.md and scripts/evaluate-value-coupons.ts.
 */
export type CouponMode = 'hit' | 'balanced' | 'value';
export const COUPON_MODES: readonly CouponMode[] = ['hit', 'balanced', 'value'];
/** Share of the best achievable hit chance each goal must keep. */
export const COUPON_HIT_FLOOR: Record<CouponMode, number> = { hit: 1, balanced: 0.5, value: 0.25 };
/** Value from which a horse is shown as under-marked (and at which the row turns green). */
export const VALUE_HIGHLIGHT = 1.2;
/** Which win chance prices the payout: sharpened win-pool odds (app default) or the model. */
export type CouponValueSource = 'market' | 'model';

// ATG's row prices and V85 reduced-stake rules, checked 2026-09-16.
// Sources and scope: docs/coupon-optimizer-protocol-2026-09-16.md.
// V75 rose from 50 to 60 öre when it returned on 2026-11-28, checked 2026-12-25:
// https://www.mynewsdesk.com/se/atg/pressreleases/v75-r-tillbaka-paa-loerdagarna-premiaer-28-november-3467622
export const COUPON_RULES: Partial<Record<GameType, { legs: number; rowCostOre: number }>> = {
  V85: { legs: 8, rowCostOre: 50 }, V75: { legs: 7, rowCostOre: 60 },
  V86: { legs: 8, rowCostOre: 25 }, GS75: { legs: 7, rowCostOre: 100 },
  V64: { legs: 6, rowCostOre: 100 }, V65: { legs: 6, rowCostOre: 100 },
  V5: { legs: 5, rowCostOre: 100 }, V4: { legs: 4, rowCostOre: 200 },
  V3: { legs: 3, rowCostOre: 1000 }, dd: { legs: 2, rowCostOre: 500 },
  ld: { legs: 2, rowCostOre: 500 },
};
const V75_PRICE_CHANGE = '2026-11-28';
const OLD_V75_ROW_COST_ORE = 50;

export interface CouponOptions {
  budgetKr?: number;
  gameType?: GameType;
  stake?: CouponStake;
  restrictSingles?: boolean;
  mode?: CouponMode;
  /** Offline comparisons only; the app always prices value from the market. */
  valueSource?: CouponValueSource;
}

export interface CouponLegProbabilities {
  probabilities: number[];
  topOdds?: number;
}

/** Without dates the current price applies, so a coupon can never exceed its budget. */
function budgetLimits(options: CouponOptions, dates: Array<string | undefined> = []) {
  const { budgetKr = DEFAULT_BUDGET_KR, gameType = 'V85', stake = 1 } = options;
  const rules = COUPON_RULES[gameType];
  if (!rules) throw new RangeError('Unsupported coupon game');
  if (!V85_STAKES.includes(stake) || (gameType !== 'V85' && stake !== 1)) throw new RangeError('Unsupported stake');
  const budgetOre = Math.round(budgetKr * 100);
  if (!Number.isFinite(budgetKr) || budgetKr <= 0 || budgetKr > MAX_COUPON_BUDGET_KR
    || Math.abs(budgetKr * 100 - budgetOre) > 1e-7) throw new RangeError('Invalid budget');
  const oldV75 = gameType === 'V75' && dates.length > 0
    && dates.every(date => date && /^\d{4}-\d{2}-\d{2}$/.test(date) && date < V75_PRICE_CHANGE);
  const rowCostOre = Math.round((oldV75 ? OLD_V75_ROW_COST_ORE : rules.rowCostOre) * stake);
  const rowLimit = stake < 1 ? 4000 : Infinity;
  return { rowCostOre, rowLimit, maxRows: Math.min(Math.floor(budgetOre / rowCostOre), rowLimit) };
}

const canSingle = (odds?: number) => Number.isFinite(odds) && odds! > 1 && odds! <= SPIK_MAX_ODDS;

/** Probability-only interface for audits. No outcomes enter the allocation. */
export function allocateCouponCoverage(legs: CouponLegProbabilities[], options: CouponOptions = {}): number[] {
  return coverLegs(legs, options, budgetLimits(options).maxRows);
}

function coverLegs(legs: CouponLegProbabilities[], options: CouponOptions, maxRows: number): number[] {
  const minCover = legs.map(leg => options.restrictSingles && !canSingle(leg.topOdds) ? 2 : 1);
  return allocateBudget(legs.map(leg => leg.probabilities), maxRows, minCover);
}

export interface CouponHorseEstimate {
  startNumber: number;
  /** Calibrated model win probability within the leg. */
  probability: number;
  /** Sharpened win-pool probability, when every horse in the leg has odds. */
  marketProbability?: number;
  /** Streck normalized over the active field, when the whole leg has it. */
  share?: number;
  /** Pricing win chance / streck: 1 means the crowd marks the horse exactly as often as it wins. */
  value?: number;
  selected: boolean;
}

export interface CouponLegEstimate {
  raceId: string;
  /** Every ranked horse, in ranking order. */
  horses: CouponHorseEstimate[];
}

export type CouponPlan = {
  status: 'ready';
  mode: CouponMode;
  coverage: Map<string, number>;
  counts: number[];
  /** Selected start numbers per leg, in ranking order. */
  selections: { raceId: string; numbers: number[] }[];
  legs: CouponLegEstimate[];
  rows: number;
  costKr: number;
  rowCostKr: number;
  rowLimit: number;
  predictedAllCorrect: number;
  /** Mean row value against the crowd's average row (1 = the same); absent without complete market data. */
  valueIndex?: number;
  valueSource: CouponValueSource;
  /** Weight on expected payout the goal settled on (0 = pure hit chance). */
  payoutWeight: number;
  probabilityCalibration: string;
  probabilityTemperature: number;
} | {
  status: 'unsupported' | 'incomplete' | 'invalid-budget' | 'invalid-stake' | 'infeasible' | 'no-market';
  coverage: Map<string, number>;
};

/** Streck for a whole ranked leg, or undefined when any active horse lacks it. */
function legShares(horses: V75RaceResult['horses']): number[] | undefined {
  const shares = horses.map(h => h.betDistribution);
  if (shares.some(s => typeof s !== 'number' || !Number.isFinite(s) || s < 0)) return undefined;
  try { return normalizeShares(shares as number[]); } catch { return undefined; }
}

/** Fail closed: a partial field/card must never masquerade as a valid coupon. */
export function buildCouponPlan(races: V75RaceResult[], options: CouponOptions = {}): CouponPlan {
  const { gameType = 'V85', stake = 1, mode = 'hit', valueSource = 'market' } = options;
  const rules = COUPON_RULES[gameType];
  const unavailable = (status: Exclude<CouponPlan['status'], 'ready'>): CouponPlan => ({ status, coverage: new Map() });
  if (!rules) return unavailable('unsupported');
  if (!V85_STAKES.includes(stake) || (gameType !== 'V85' && stake !== 1)) return unavailable('invalid-stake');
  let limits: ReturnType<typeof budgetLimits>;
  try { limits = budgetLimits(options, races.map(race => race.date)); } catch { return unavailable('invalid-budget'); }
  if (races.length !== rules.legs || new Set(races.map(r => r.raceId)).size !== races.length) return unavailable('incomplete');
  const ranked = races.map(r => sortByPrediction(r.horses ?? []));
  if (races.some((race, i) => !race.analysisComplete || !ranked[i].length || ranked[i].length !== race.horses.length
    || new Set(ranked[i].map(h => h.startNumber ?? h.postPosition)).size !== ranked[i].length
    || ranked[i].some(h => !Number.isSafeInteger(h.startNumber ?? h.postPosition) || (h.startNumber ?? h.postPosition) < 1))) {
    return unavailable('incomplete');
  }
  const calibration = couponCalibration(races, gameType);
  const probabilities = ranked.map(horses => calibrateWinProbabilities(horses.map(rankingScoreSeconds), calibration.temperature));
  const shares = ranked.map(legShares);
  const market = ranked.map(horses => marketProbabilities(horses.map(h => h.liveOdds)));
  const pricing = valueSource === 'market' ? market : probabilities;
  const marketComplete = shares.every(Boolean) && pricing.every(Boolean);
  if (mode !== 'hit' && !marketComplete) return unavailable('no-market');
  const valueLegs: ValueLeg[] | undefined = marketComplete
    ? ranked.map((_, i) => ({ probabilities: probabilities[i], valueProbabilities: pricing[i]!, shares: shares[i]! }))
    : undefined;

  let selectedIndices: number[][];
  let payoutWeight = 0;
  if (mode === 'hit') {
    const counts = coverLegs(ranked.map((horses, i) => ({ probabilities: probabilities[i], topOdds: horses[0].liveOdds })), options, limits.maxRows);
    if (counts.length !== races.length) return unavailable('infeasible');
    selectedIndices = counts.map(n => Array.from({ length: n }, (_, i) => i));
  } else {
    // A single must be a short-priced horse under the restriction, whichever horse it is.
    const legs: ValueLeg[] = ranked.map((horses, i) => ({ ...valueLegs![i],
      singleEligible: options.restrictSingles ? horses.map(h => canSingle(h.liveOdds)) : undefined }));
    const allocation = allocateWithHitFloor(legs, limits.maxRows, COUPON_HIT_FLOOR[mode]);
    if (allocation.counts.length !== races.length) return unavailable('infeasible');
    selectedIndices = allocation.selections;
    payoutWeight = allocation.valueWeight;
  }

  const counts = selectedIndices.map(s => s.length);
  const rows = counts.reduce((a, b) => a * b, 1);
  const legs: CouponLegEstimate[] = races.map((race, i) => {
    const chosen = new Set(selectedIndices[i]);
    const values = valueLegs ? legValues(valueLegs[i]) : undefined;
    return { raceId: race.raceId, horses: ranked[i].map((horse, n) => ({
      startNumber: horse.startNumber ?? horse.postPosition, probability: probabilities[i][n],
      marketProbability: market[i]?.[n], share: shares[i]?.[n], value: values?.[n], selected: chosen.has(n),
    })) };
  });
  return {
    status: 'ready', mode, valueSource, payoutWeight, counts, rows, legs,
    probabilityCalibration: calibration.id, probabilityTemperature: calibration.temperature,
    coverage: new Map(races.map((race, i) => [race.raceId, counts[i]])),
    selections: legs.map(leg => ({ raceId: leg.raceId, numbers: leg.horses.filter(h => h.selected).map(h => h.startNumber) })),
    costKr: rows * limits.rowCostOre / 100, rowCostKr: limits.rowCostOre / 100, rowLimit: limits.rowLimit,
    predictedAllCorrect: selectedIndices.reduce((p, chosen, i) => p * chosen.reduce((sum, n) => sum + probabilities[i][n], 0), 1),
    valueIndex: valueLegs ? summarizeSelections(valueLegs, selectedIndices).valueIndex : undefined,
  };
}

export function coveragePlan(races: V75RaceResult[], options: CouponOptions = {}): Map<string, number> {
  return buildCouponPlan(races, options).coverage;
}
