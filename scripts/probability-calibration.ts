import type { CouponLeg } from './coupon-audit-data';
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';

export interface ProbabilityRace {
  scores: number[];
  winner: number;
}

export interface PredictionProvenance {
  raceId: string;
  horses: { key: string; estimated: boolean }[];
}

/** Match the app's whole-card eligibility; never drop an unknown horse from its field. */
export function completeCalibrationCards<T extends { gameId: string; legs: CouponLeg[] }>(cards: T[], provenance: PredictionProvenance[]) {
  const races = new Map(provenance.map(r => [r.raceId, r]));
  if (races.size !== provenance.length) throw new Error('Duplicate provenance race');
  const excluded: { gameId: string; raceIds: string[]; reason: string }[] = [];
  const eligible = cards.filter(card => {
    const incomplete = card.legs.filter(leg => {
      const source = races.get(leg.raceId);
      if (!source || source.horses.length !== leg.horses.length
        || new Set(source.horses.map(h => h.key)).size !== source.horses.length
        || leg.horses.some(h => !source.horses.some(s => s.key === h.key))
        || source.horses.some(h => typeof h.estimated !== 'boolean')) throw new Error(`Missing or conflicting provenance: ${leg.raceId}`);
      return source.horses.some(h => h.estimated);
    });
    if (incomplete.length) excluded.push({ gameId: card.gameId, raceIds: incomplete.map(l => l.raceId), reason: 'display-only-estimate' });
    return incomplete.length === 0;
  });
  return { eligible, excluded };
}

export function probabilityRace(leg: CouponLeg): ProbabilityRace | null {
  if (leg.settlementWinners.length !== 1) return null;
  const race = { scores: leg.horses.map(h => h.scoreSeconds!),
    winner: leg.horses.findIndex(h => h.key === leg.settlementWinners[0]) };
  validateRace(race);
  return race;
}

function validateRace(race: ProbabilityRace): void {
  if (race.scores.length < 2 || race.scores.some(s => !Number.isFinite(s))
    || !Number.isInteger(race.winner) || race.winner < 0 || race.winner >= race.scores.length) {
    throw new Error('Invalid probability calibration race');
  }
}

export function probabilityMetrics(races: ProbabilityRace[], temperature: number) {
  if (!races.length || !Number.isFinite(temperature) || temperature <= 0) throw new Error('Invalid calibration sample');
  let logLoss = 0;
  let brier = 0;
  let topOneHits = 0;
  for (const race of races) {
    validateRace(race);
    const best = Math.min(...race.scores);
    const gaps = race.scores.map(s => s - best);
    const p = calibrateWinProbabilities(race.scores, temperature);
    logLoss += gaps[race.winner] / temperature + Math.log(gaps.reduce((s, g) => s + Math.exp(-g / temperature), 0));
    brier += p.reduce((s, v, i) => s + (v - Number(i === race.winner)) ** 2, 0);
    topOneHits += Number(race.scores.indexOf(best) === race.winner);
  }
  return { races: races.length, logLoss: logLoss / races.length, brier: brier / races.length, topOneHits };
}

/** Winner log loss is convex in inverse temperature; its derivative is monotone. */
export function fitTemperature(races: ProbabilityRace[], min = 0.25, max = 20): number {
  if (!races.length || !Number.isFinite(min) || !Number.isFinite(max) || min <= 0 || max <= min) {
    throw new Error('Invalid temperature fitting inputs');
  }
  races.forEach(validateRace);
  const gaps = races.map(r => ({ winner: r.winner, values: r.scores.map(s => s - Math.min(...r.scores)) }));
  let low = 1 / max;
  let high = 1 / min;
  for (let iteration = 0; iteration < 80; iteration++) {
    const beta = (low + high) / 2;
    let derivative = 0;
    for (const r of gaps) {
      let sum = 0;
      let expected = 0;
      for (const gap of r.values) {
        const e = Math.exp(-beta * gap);
        sum += e;
        expected += e * gap;
      }
      derivative += r.values[r.winner] - expected / sum;
    }
    if (derivative > 0) high = beta;
    else low = beta;
  }
  return 1 / ((low + high) / 2);
}

export function splitCalibrationCards<T extends { date: string; gameId: string; legs: CouponLeg[] }>(
  cards: T[], trainingThrough: string, weightsTrainedThrough: string,
): { training: T[]; evaluation: T[] } {
  if (!cards.length || weightsTrainedThrough >= trainingThrough
    || new Set(cards.map(c => c.gameId)).size !== cards.length
    || cards.some(c => !/^\d{4}-\d{2}-\d{2}$/.test(c.date) || c.date <= weightsTrainedThrough)) {
    throw new Error('Invalid temporal calibration data');
  }
  const raceIds = cards.flatMap(c => c.legs.map(l => l.raceId));
  if (new Set(raceIds).size !== raceIds.length) throw new Error('Overlapping calibration races');
  const training = cards.filter(c => c.date <= trainingThrough);
  const evaluation = cards.filter(c => c.date > trainingThrough);
  if (!training.length || !evaluation.length) throw new Error('Both temporal partitions are required');
  return { training, evaluation };
}
