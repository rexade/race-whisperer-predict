import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';
import { allocateCouponCoverage, buildCouponPlan, COUPON_TEMPERATURE } from '../src/components/v75/utils/couponPlan';
import type { CouponLeg } from './coupon-audit-data';
import type { V75RaceResult } from '../src/components/v75/types/raceResultTypes';
import { completeCalibrationCards, fitTemperature, probabilityMetrics, probabilityRace, splitCalibrationCards } from './probability-calibration';
import { V44_COUPON_CALIBRATION } from '../src/services/analysis/couponCalibration';

const source = 'reports/coupon-audit-2026-09-15/final/predictions.jsonl';
const expectedSha256 = '0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c';
const trainingThrough = '2026-02-28';
const provenanceFile = 'reports/weight-signals-2026-09-15/input.json';
const provenanceSha256 = '0c67b13a52b322134cfeaad0efcd1a1be6d706a241e43eedf8f0c9f8a79be6f5';
interface Card { label: string; gameType: string; gameId: string; date: string; legs: CouponLeg[] }
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

function scoreCards(cards: Card[], temperature: number) {
  return cards.map(card => {
    const probabilities = card.legs.map(l => calibrateWinProbabilities(l.horses.map(h => h.scoreSeconds!), temperature));
    const counts = allocateCouponCoverage(probabilities.map(p => ({ probabilities: p })), { budgetKr: 250 });
    const covered = card.legs.map((leg, i) => leg.horses.slice(0, counts[i]).some(h => leg.settlementWinners.includes(h.key)));
    const coverage = probabilities.map((p, i) => p.slice(0, counts[i]).reduce((s, v) => s + v, 0));
    const singles = counts.flatMap((n, i) => n === 1 ? [{ hit: covered[i], probability: coverage[i] }] : []);
    const appRaces = card.legs.map((leg, i) => ({
      raceId: leg.raceId, raceNumber: i + 1, date: card.date, analysisComplete: true,
      horses: leg.horses.map((h, j) => ({ horseKey: h.key, startNumber: h.startNumber, postPosition: h.startNumber,
        confidence: leg.horses.length - j, liveOdds: h.odds,
        modernNormalizedResult: { isEstimated: false,
          modelId: temperature === COUPON_TEMPERATURE ? undefined : V44_COUPON_CALIBRATION.modelId,
          modernNormalizedTime: { minutes: Math.floor(h.scoreSeconds! / 60), seconds: h.scoreSeconds! % 60, tenths: 0 } },
      })),
    })) as V75RaceResult[];
    const plan = buildCouponPlan(appRaces);
    assert(plan.status === 'ready');
    assert.equal(plan.probabilityTemperature, temperature);
    assert.deepEqual(plan.counts, counts);
    assert.deepEqual(plan.selections.map(s => s.numbers), card.legs.map((leg, i) => leg.horses.slice(0, counts[i]).map(h => h.startNumber)));
    assert(Math.abs(plan.predictedAllCorrect - coverage.reduce((a, b) => a * b, 1)) < 1e-12);
    return { gameId: card.gameId, date: card.date, counts, costKr: counts.reduce((a, b) => a * b, 0.5),
      allCorrect: covered.every(Boolean), coveredLegs: covered.filter(Boolean).length,
      predictedAllCorrect: coverage.reduce((a, b) => a * b, 1), singles };
  });
}

function summarize(cards: ReturnType<typeof scoreCards>) {
  const singles = cards.flatMap(c => c.singles);
  return { cards: cards.length, fullHits: cards.filter(c => c.allCorrect).length,
    meanCostKr: cards.reduce((s, c) => s + c.costKr, 0) / cards.length,
    meanPredictedFull: cards.reduce((s, c) => s + c.predictedAllCorrect, 0) / cards.length,
    singles: singles.length, singleHits: singles.filter(s => s.hit).length,
    meanSingleProbability: singles.length ? singles.reduce((s, c) => s + c.probability, 0) / singles.length : null };
}

const output = process.argv[2];
assert(output && process.argv.length === 3 && !fs.existsSync(output), 'Supply a new output directory');
const bytes = fs.readFileSync(source);
assert.equal(hash(bytes), expectedSha256, 'Frozen scores changed');
const cards: Card[] = bytes.toString('utf8').trim().split(/\r?\n/).map(s => JSON.parse(s))
  .filter(c => c.label === 'V44' && c.gameType === 'V85');
const provenanceBytes = fs.readFileSync(provenanceFile);
assert.equal(hash(provenanceBytes), provenanceSha256, 'Frozen prediction provenance changed');
const { eligible, excluded } = completeCalibrationCards(cards, JSON.parse(provenanceBytes.toString('utf8')).races);
const { training, evaluation } = splitCalibrationCards(eligible, trainingThrough, '2025-08-26');
const trainRaces = training.flatMap(c => c.legs).map(probabilityRace).filter(r => r !== null);
const temperature = fitTemperature(trainRaces);
assert.equal(temperature, V44_COUPON_CALIBRATION.temperature, 'The eligibility correction must not refit the frozen temperature');
// Freeze the fitted value before reading any later outcomes into probability metrics.
const testRaces = evaluation.flatMap(c => c.legs).map(probabilityRace).filter(r => r !== null);
const legacy = probabilityMetrics(testRaces, COUPON_TEMPERATURE);
const candidate = probabilityMetrics(testRaces, temperature);
const enabled = candidate.logLoss < legacy.logLoss && candidate.brier < legacy.brier;
const legacyCards = scoreCards(evaluation, COUPON_TEMPERATURE);
const calibratedCards = scoreCards(evaluation, temperature);
const report = { source, sourceSha256: expectedSha256, trainingThrough, weightsTrainedThrough: '2025-08-26',
  provenanceFile, provenanceSha256, excluded,
  calibration: { temperature, minTemperature: 0.25, maxTemperature: 20, cards: training.length, races: trainRaces.length,
    deadHeatsExcluded: training.reduce((n, c) => n + c.legs.length, 0) - trainRaces.length },
  evaluation: { from: evaluation.map(c => c.date).sort()[0], through: evaluation.map(c => c.date).sort().at(-1),
    deadHeatsExcluded: evaluation.reduce((n, c) => n + c.legs.length, 0) - testRaces.length,
    legacy: { temperature: COUPON_TEMPERATURE, ...legacy, ...summarize(legacyCards) },
    candidate: { temperature, ...candidate, ...summarize(calibratedCards) } },
  enabled, criterion: 'Lower later mean log loss and Brier score; no coupon outcome tuning',
  appPlanChecks: evaluation.length * 2,
  caveat: 'Temporal split on reused historical closing-price cards; not untouched or prospective evidence.' };
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, 'summary.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
fs.writeFileSync(path.join(output, 'cards.json'), JSON.stringify({ legacy: legacyCards, candidate: calibratedCards }, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
