export const MINIMUM_WIN_RATE = 0.39;

export interface PromotionMetrics {
  name: string;
  wins: number;
  races: number;
  raceIds: string[];
  winRate: number;
  winnerMRR: number;
  winnerTop3Rate: number;
  winnerTop5Rate: number;
  top3Rate: number;
}

export interface PromotionContext {
  expectedRaceIds: string[];
  baselineNames: string[];
  driverRatingsEnabled: boolean;
}

function uniqueNames(values: string[]): boolean {
  return values.length > 0 && values.every(value => typeof value === 'string' && value.trim().length > 0)
    && new Set(values).size === values.length;
}

function validMetrics(model: PromotionMetrics): boolean {
  return Number.isSafeInteger(model.wins) && Number.isSafeInteger(model.races)
    && model.races > 0 && model.wins >= 0 && model.wins <= model.races
    && model.winRate === model.wins / model.races
    && [model.winRate, model.winnerMRR, model.winnerTop3Rate, model.winnerTop5Rate, model.top3Rate]
      .every(value => Number.isFinite(value) && value >= 0 && value <= 1);
}

/** Historical screening only: passing never changes weights or authorizes deployment. */
export function promotionDecision(
  candidate: PromotionMetrics,
  results: PromotionMetrics[],
  context: PromotionContext,
): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (!context.driverRatingsEnabled) reasons.push('driver-ratings-disabled');
  if (!uniqueNames(context.expectedRaceIds)) reasons.push('invalid-evaluation-races');
  if (!uniqueNames(context.baselineNames)) reasons.push('invalid-baselines');
  if (!uniqueNames(results.map(result => result.name))) reasons.push('invalid-model-names');
  if (context.baselineNames.includes(candidate.name)) reasons.push('reference-model');

  const expected = new Set(context.expectedRaceIds);
  const check = (model: PromotionMetrics) => {
    if (!validMetrics(model)) reasons.push(`invalid-metrics:${model.name}`);
    if (!uniqueNames(model.raceIds) || model.races !== expected.size
      || model.raceIds.length !== expected.size || model.raceIds.some(id => !expected.has(id))) {
      reasons.push(`incomplete-or-different-races:${model.name}`);
    }
  };
  check(candidate);
  if (candidate.wins / candidate.races < MINIMUM_WIN_RATE) reasons.push('below-39-percent');

  for (const name of context.baselineNames) {
    const baseline = results.find(result => result.name === name);
    if (!baseline) {
      reasons.push(`missing-baseline:${name}`);
      continue;
    }
    check(baseline);
    if (candidate.wins <= baseline.wins) reasons.push(`not-strictly-better:${name}`);
    if (candidate.winnerMRR < baseline.winnerMRR) reasons.push(`winner-mrr-regression:${name}`);
    if (candidate.winnerTop3Rate < baseline.winnerTop3Rate - 0.01) reasons.push(`winner-top3-regression:${name}`);
    if (candidate.winnerTop5Rate < baseline.winnerTop5Rate - 0.03) reasons.push(`winner-top5-regression:${name}`);
    if (candidate.top3Rate < baseline.top3Rate - 0.03) reasons.push(`pick-top3-regression:${name}`);
  }
  return { eligible: reasons.length === 0, reasons };
}

export function promotionCandidate<T extends PromotionMetrics>(results: T[], context: PromotionContext): T | undefined {
  return results.filter(result => promotionDecision(result, results, context).eligible)
    .sort((a, b) => b.winRate - a.winRate || b.winnerMRR - a.winnerMRR || b.winnerTop5Rate - a.winnerTop5Rate)[0];
}
