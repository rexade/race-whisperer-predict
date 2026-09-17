import { describe, expect, it } from 'vitest';
import { allocateCouponCoverage, buildCouponPlan, COUPON_TEMPERATURE, coveragePlan, COUPON_RULES } from '../couponPlan';
import type { V75RaceResult } from '../../types/raceResultTypes';
import type { GameType } from '@/config/game';

const couponRaces = (length = 8): V75RaceResult[] => Array.from({ length }, (_, i) => ({
  raceId: `r${i}`, raceNumber: i + 1, analysisComplete: true, name: `Lopp ${i + 1}`,
  track: 'Solvalla', distance: 2140, startMethod: 'auto', prize: 100000,
  horses: Array.from({ length: 6 }, (_, n) => ({
    horseKey: `r${i}-h${n}`, horseName: `Horse ${n + 1}`, horseId: i * 10 + n,
    startNumber: n + 1, postPosition: n + 1, liveOdds: 4,
    modernNormalizedResult: { modernNormalizedTime: { minutes: 1, seconds: 12 + n, tenths: 0 } },
  })) as V75RaceResult['horses'],
}));

describe('coupon planner', () => {
  it('keeps calibration unchanged and defaults to free singles/full stake', () => {
    expect(COUPON_TEMPERATURE).toBe(2.869);
    const legs = [{ probabilities: [0.99, 0.01], topOdds: 4 }, { probabilities: [0.6, 0.4], topOdds: 4 }];
    expect(allocateCouponCoverage(legs, { budgetKr: 1 })).toEqual([1, 2]);
    expect(allocateCouponCoverage(legs, { budgetKr: 1, restrictSingles: true })).toEqual([]);
  });

  it('makes the odds restriction opt-in and fails closed on unknown odds', () => {
    for (const topOdds of [undefined, 0, 1, NaN, Infinity, 2.01]) {
      const legs = [{ topOdds, probabilities: [0.99, 0.01] }];
      expect(allocateCouponCoverage(legs, { budgetKr: 0.5 })).toEqual([1]);
      expect(allocateCouponCoverage(legs, { budgetKr: 0.5, restrictSingles: true })).toEqual([]);
    }
    expect(allocateCouponCoverage([{ topOdds: 2, probabilities: [0.99, 0.01] }], { budgetKr: 0.5, restrictSingles: true })).toEqual([1]);
  });

  it('computes both 250 kr modes from the same card within budget', () => {
    const races = couponRaces();
    const full = buildCouponPlan(races);
    const half = buildCouponPlan(races, { stake: 0.5 });
    if (full.status !== 'ready' || half.status !== 'ready') throw Error('No coupon');
    expect(full.rowCostKr).toBe(0.5);
    expect(half.rowCostKr).toBe(0.25);
    expect(full.rows).toBeLessThanOrEqual(500);
    expect(half.rows).toBeLessThanOrEqual(1000);
    expect(half.costKr).toBeLessThanOrEqual(250);
    expect(half.predictedAllCorrect).toBeGreaterThanOrEqual(full.predictedAllCorrect);
    expect(coveragePlan(races)).toEqual(full.coverage);
    for (const [i, selection] of half.selections.entries()) expect(selection.numbers).toEqual(Array.from({ length: half.counts[i] }, (_, n) => n + 1));
  });

  it('does money arithmetic in ore and observes the reduced-stake row cap', () => {
    const legs = Array.from({ length: 8 }, () => ({ probabilities: Array.from({ length: 10 }, () => 0.1) }));
    expect(allocateCouponCoverage([{ probabilities: [0.5, 0.5] }], { stake: 0.7, budgetKr: 0.7 })).toEqual([2]);
    expect(allocateCouponCoverage(legs, { stake: 0.3, budgetKr: 10000 }).reduce((a, b) => a * b, 1)).toBeLessThanOrEqual(4000);
  });

  it('does not invent singles for missing races, predictions or duplicate starters', () => {
    const variants = [couponRaces(7), couponRaces(), couponRaces(), couponRaces(), couponRaces()];
    variants[1][0].analysisComplete = false;
    variants[2][0].horses[0].modernNormalizedResult = undefined;
    variants[3][0].horses[0].startNumber = 2;
    variants[4][0].raceId = 'r1';
    for (const races of variants) {
      expect(buildCouponPlan(races).status).toBe('incomplete');
      expect(coveragePlan(races).size).toBe(0);
    }
  });

  it('accepts a one-horse field but not an infeasible restriction', () => {
    const races = couponRaces();
    races[0].horses = races[0].horses.slice(0, 1);
    expect(buildCouponPlan(races).status).toBe('ready');
    expect(buildCouponPlan(races, { restrictSingles: true }).status).toBe('infeasible');
    expect(buildCouponPlan(couponRaces(), { budgetKr: 100, restrictSingles: true }).status).toBe('infeasible');
  });

  it('rejects a complete-looking card containing a display-only fallback', () => {
    const races = couponRaces();
    races[0].horses[5].modernNormalizedResult.isEstimated = true;

    expect(buildCouponPlan(races).status).toBe('incomplete');
    expect(coveragePlan(races).size).toBe(0);
  });

  it('rejects unsupported games, reduced stakes outside V85, and invalid budgets', () => {
    expect(buildCouponPlan(couponRaces(), { gameType: 'vinnare' }).status).toBe('unsupported');
    expect(buildCouponPlan(couponRaces(), { gameType: 'V86', stake: 0.5 }).status).toBe('invalid-stake');
    for (const budgetKr of [0, -1, NaN, Infinity, 10001, 1.001]) expect(buildCouponPlan(couponRaces(), { budgetKr }).status).toBe('invalid-budget');
    expect(buildCouponPlan(couponRaces(), { budgetKr: 0.49 }).status).toBe('infeasible');
  });

  it('uses the actual product row price and required leg count', () => {
    for (const [gameType, rules] of Object.entries(COUPON_RULES)) {
      const plan = buildCouponPlan(couponRaces(rules.legs), { gameType: gameType as GameType });
      if (plan.status !== 'ready') throw Error('No coupon');
      expect(plan.rowCostKr).toBe(rules.rowCostOre / 100);
      expect(plan.costKr).toBe(plan.rows * rules.rowCostOre / 100);
      expect(plan.costKr).toBeLessThanOrEqual(250);
    }
  });
});
