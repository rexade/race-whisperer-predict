import { describe, expect, it } from 'vitest';
import { allocateCouponCoverage, buildCouponPlan, COUPON_MODES, COUPON_TEMPERATURE, coveragePlan, COUPON_RULES } from '../couponPlan';
import { summarizeSelections } from '@/services/analysis/ticketBudget';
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

  it('charges 60 öre per V75 row from 28 November 2026 and never exceeds the budget', () => {
    for (const [date, ore] of [['2025-10-18', 50], ['2026-11-27', 50], ['2026-11-28', 60], ['2026-12-26', 60], [undefined, 60]] as const) {
      const races = couponRaces(7).map(race => ({ ...race, date, horses: race.horses.map(horse => ({ ...horse, betDistribution: 100 / 6 })) }));
      for (const mode of COUPON_MODES) {
        const plan = buildCouponPlan(races, { gameType: 'V75', budgetKr: 250, mode });
        if (plan.status !== 'ready') throw Error(`${date} ${mode}: ${plan.status}`);
        expect(plan.rowCostKr).toBe(ore / 100);
        expect(plan.costKr).toBeCloseTo(plan.rows * ore / 100, 9);
        expect(plan.rows * ore).toBeLessThanOrEqual(25_000);
      }
    }
  });

  it('uses the older V75 price only when every leg is dated before the change', () => {
    const races = couponRaces(7).map((race, i) => ({ ...race, date: i === 6 ? '2026-11-28' : '2026-11-27' }));
    const plan = buildCouponPlan(races, { gameType: 'V75' });
    expect(plan.status === 'ready' && plan.rowCostKr).toBe(0.6);
    const v85 = buildCouponPlan(couponRaces().map(race => ({ ...race, date: '2026-12-26' })));
    expect(v85.status === 'ready' && v85.rowCostKr).toBe(0.5);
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

  describe('payout-aware modes', () => {
    // Every leg: the model's favourite carries far more streck than its chance.
    const marketRaces = (): V75RaceResult[] => couponRaces().map(race => ({ ...race, horses: race.horses.map((h, n) => ({
      ...h, betDistribution: [60, 10, 10, 8, 7, 5][n], liveOdds: [1.8, 5, 6, 8, 12, 20][n] })) }));

    it('keeps the original coupon as the default and reports its value against the crowd', () => {
      const races = marketRaces();
      const plain = buildCouponPlan(races);
      const hit = buildCouponPlan(races, { mode: 'hit' });
      if (plain.status !== 'ready' || hit.status !== 'ready') throw Error('No coupon');
      expect(plain.mode).toBe('hit');
      expect(hit.counts).toEqual(plain.counts);
      expect(hit.selections).toEqual(plain.selections);
      expect(plain.valueIndex).toBeGreaterThan(0);
      const withoutStreck = buildCouponPlan(couponRaces());
      if (withoutStreck.status !== 'ready') throw Error('No coupon');
      expect(withoutStreck.valueIndex).toBeUndefined();
    });

    it('trades hit chance for expected payout as the mode moves toward value', () => {
      const races = marketRaces();
      const plans = (['hit', 'balanced', 'value'] as const).map(mode => buildCouponPlan(races, { mode }));
      const ready = plans.map(plan => { if (plan.status !== 'ready') throw Error('No coupon'); return plan; });
      for (const plan of ready) {
        expect(plan.rows).toBeLessThanOrEqual(500);
        expect(plan.counts).toEqual(plan.selections.map(s => s.numbers.length));
        plan.legs.forEach((leg, i) => expect(leg.horses.filter(h => h.selected).map(h => h.startNumber)).toEqual(plan.selections[i].numbers));
      }
      expect(ready[0].predictedAllCorrect).toBeGreaterThanOrEqual(ready[1].predictedAllCorrect);
      expect(ready[1].predictedAllCorrect).toBeGreaterThanOrEqual(ready[2].predictedAllCorrect);
      // Each payout goal keeps its promised share of the best hit chance.
      expect(ready[1].predictedAllCorrect).toBeGreaterThanOrEqual(0.5 * ready[0].predictedAllCorrect * (1 - 1e-9));
      expect(ready[2].predictedAllCorrect).toBeGreaterThanOrEqual(0.25 * ready[0].predictedAllCorrect * (1 - 1e-9));
      expect(ready.map(plan => plan.payoutWeight)[0]).toBe(0);
      expect(ready[2].payoutWeight).toBeGreaterThanOrEqual(ready[1].payoutWeight);
      expect(ready[2].valueIndex! * ready[2].rows).toBeGreaterThanOrEqual(ready[1].valueIndex! * ready[1].rows);
      expect(ready[1].valueIndex! * ready[1].rows).toBeGreaterThanOrEqual(ready[0].valueIndex! * ready[0].rows);
      // The pure value coupon leaves out at least one over-marked favourite.
      expect(ready[2].legs.some(leg => !leg.horses[0].selected)).toBe(true);
    });

    it('reports probabilities and values consistent with the selection summary', () => {
      const plan = buildCouponPlan(marketRaces(), { mode: 'balanced' });
      if (plan.status !== 'ready') throw Error('No coupon');
      expect(plan.valueSource).toBe('market');
      const legs = plan.legs.map(leg => ({ probabilities: leg.horses.map(h => h.probability),
        valueProbabilities: leg.horses.map(h => h.marketProbability!), shares: leg.horses.map(h => h.share!) }));
      const selections = plan.legs.map(leg => leg.horses.flatMap((h, n) => h.selected ? [n] : []));
      const summary = summarizeSelections(legs, selections);
      expect(plan.predictedAllCorrect).toBeCloseTo(summary.hitProbability, 12);
      expect(plan.valueIndex).toBeCloseTo(summary.valueIndex, 12);
      for (const leg of plan.legs) {
        expect(leg.horses.reduce((a, h) => a + h.probability, 0)).toBeCloseTo(1, 12);
        expect(leg.horses.reduce((a, h) => a + h.marketProbability!, 0)).toBeCloseTo(1, 12);
        expect(leg.horses.reduce((a, h) => a + h.share!, 0)).toBeCloseTo(1, 12);
        leg.horses.forEach(h => expect(h.value).toBeCloseTo(h.marketProbability! / Math.max(h.share!, 0.01), 12));
      }
    });

    it('can price value from the model instead, for offline comparison', () => {
      const plan = buildCouponPlan(marketRaces(), { mode: 'balanced', valueSource: 'model' });
      if (plan.status !== 'ready') throw Error('No coupon');
      expect(plan.valueSource).toBe('model');
      plan.legs.forEach(leg => leg.horses.forEach(h => expect(h.value).toBeCloseTo(h.probability / Math.max(h.share!, 0.01), 12)));
    });

    it('needs win odds on every horse to price value from the market', () => {
      const races = marketRaces();
      races[2].horses[4].liveOdds = undefined;
      expect(buildCouponPlan(races, { mode: 'value' }).status).toBe('no-market');
      expect(buildCouponPlan(races, { mode: 'value', valueSource: 'model' }).status).toBe('ready');
      const hit = buildCouponPlan(races);
      if (hit.status !== 'ready') throw Error('No coupon');
      expect(hit.valueIndex).toBeUndefined();
      expect(hit.legs[2].horses.every(h => h.marketProbability === undefined)).toBe(true);
    });

    it('fails closed when any active horse lacks streck', () => {
      const races = marketRaces();
      delete races[3].horses[2].betDistribution;
      expect(buildCouponPlan(races, { mode: 'value' }).status).toBe('no-market');
      expect(buildCouponPlan(races, { mode: 'balanced' }).coverage.size).toBe(0);
      const hit = buildCouponPlan(races, { mode: 'hit' });
      expect(hit.status).toBe('ready');
      if (hit.status === 'ready') expect(hit.valueIndex).toBeUndefined();
    });

    it('lets only short-priced horses be singles under the restriction', () => {
      const plan = buildCouponPlan(marketRaces(), { mode: 'value', restrictSingles: true, budgetKr: 20 });
      if (plan.status !== 'ready') throw Error('No coupon');
      plan.legs.forEach((leg, i) => {
        if (plan.counts[i] === 1) expect(leg.horses.find(h => h.selected)!.startNumber).toBe(1);
      });
    });
  });
});
