/** Frozen 2026-09-15 audit policy. Never import this module into the app. */
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';
import { rankingScoreSeconds, sortByPrediction } from '../src/components/v75/utils/raceRanking';
import type { V75RaceResult } from '../src/components/v75/types/raceResultTypes';

export const ROW_COST_KR = 0.5;
export const DEFAULT_BUDGET_KR = 250;
export const COUPON_TEMPERATURE = 2.869;
export const SPIK_MAX_ODDS = 2;

export function allocateCouponCoverage(legs: { probabilities: number[]; topOdds?: number }[], budgetKr = DEFAULT_BUDGET_KR) {
  const probabilities = legs.map(l => l.probabilities);
  const counts = legs.map(l => Math.min(typeof l.topOdds === 'number' && l.topOdds > SPIK_MAX_ODDS ? 2 : 1, l.probabilities.length));
  const covered = (leg: number[], n: number) => leg.slice(0, n).reduce((a, b) => a + b, 0);
  const maxRows = Math.floor(budgetKr / ROW_COST_KR);
  let rows = counts.reduce((a, b) => a * b, 1);
  for (;;) {
    let bestLeg = -1;
    let bestRatio = 0;
    for (let i = 0; i < probabilities.length; i++) {
      const leg = probabilities[i];
      const n = counts[i];
      if (n >= leg.length || (rows / n) * (n + 1) > maxRows) continue;
      const now = covered(leg, n);
      const next = covered(leg, n + 1);
      if (next <= now || now <= 0) continue;
      const ratio = Math.log(next / now) / Math.log((n + 1) / n);
      if (ratio > bestRatio) { bestRatio = ratio; bestLeg = i; }
    }
    if (bestLeg < 0) return counts;
    rows = (rows / counts[bestLeg]) * (counts[bestLeg] + 1);
    counts[bestLeg]++;
  }
}

export function coveragePlan(races: V75RaceResult[], budgetKr = DEFAULT_BUDGET_KR): Map<string, number> {
  const plan = new Map<string, number>();
  const usable = races.filter(r => {
    const ok = r.analysisComplete && sortByPrediction(r.horses ?? []).length >= 2;
    if (!ok) plan.set(r.raceId, 1);
    return ok;
  });
  const counts = allocateCouponCoverage(usable.map(r => {
    const sorted = sortByPrediction(r.horses);
    return { probabilities: calibrateWinProbabilities(sorted.map(rankingScoreSeconds), COUPON_TEMPERATURE), topOdds: sorted[0]?.liveOdds };
  }), budgetKr);
  usable.forEach((r, i) => plan.set(r.raceId, counts[i]));
  return plan;
}
