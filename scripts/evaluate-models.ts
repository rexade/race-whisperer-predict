/**
 * Compare model presets against a named calibration dataset.
 *
 * Usage:
 *   npm run evaluate:models -- [holdout.json] --ratings-dataset training.json
 *   npm run evaluate:models -- [holdout.json] --no-driver-ratings
 */

import { loadEvaluationDataset, parseEvaluationArguments, type EvaluationArguments } from './cli-common';
import * as fs from 'fs';
import * as path from 'path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { CalibrationDataset } from '../src/services/calibration/historicalCalibrationService';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { DEFAULT_WEIGHTS, NormalizationWeights } from '../src/services/modernKm/types';
import { PostPositionCurves } from '../src/services/modernKm';
import { WEIGHT_PRESETS } from '../src/services/modernKm/presetWeights';
import { horseKeyFromRaceHorse } from '../src/services/horseIdentity';
import { sortByPrediction } from '../src/components/v75/utils/raceRanking';
import { V44_WEIGHTS } from '../src/services/modernKm/v44Model';
import { FIELD_TRAINING_THROUGH, FIELD_WEIGHTS } from '../src/services/modernKm/fieldModel';
import { MINIMUM_WIN_RATE, promotionCandidate, promotionDecision, type PromotionContext } from './model-promotion';

interface ModelCandidate {
  name: string;
  weights: NormalizationWeights;
  postPositionCurves?: PostPositionCurves;
}

export interface ModelMetrics {
  name: string;
  wins: number;
  raceIds: string[];
  exclusions: { raceId: string; reason: string }[];
  winRate: number;
  top3Rate: number;
  winnerTop3Rate: number;
  winnerTop5Rate: number;
  winnerMRR: number;
  rankMAE: number;
  roi: number | null;
  roiBets: number;
  races: number;
  horses: number;
}

function dateRange(dataset: CalibrationDataset): string {
  const dates = dataset.map(d => d.date).filter(Boolean).sort();
  if (dates.length === 0) return 'n/a';
  return dates[0] === dates[dates.length - 1] ? dates[0] : `${dates[0]} to ${dates[dates.length - 1]}`;
}

function uniqueModels(): ModelCandidate[] {
  const models: ModelCandidate[] = [
    { name: 'DEFAULT', weights: DEFAULT_WEIGHTS },
    ...WEIGHT_PRESETS.map(preset => ({
      name: preset.name,
      weights: preset.weights,
      postPositionCurves: preset.postPositionCurves,
    })),
  ];
  const seen = new Set<string>();
  return models.filter(model => {
    if (seen.has(model.name)) return false;
    seen.add(model.name);
    return true;
  });
}

export async function evaluateModel(dataset: CalibrationDataset, model: ModelCandidate): Promise<ModelMetrics> {
  let rankError = 0;
  let horses = 0;
  let races = 0;
  let wins = 0;
  let top3 = 0;
  let winnerTop3 = 0;
  let winnerTop5 = 0;
  let winnerMRRSum = 0;
  let winnerRaceCount = 0;
  let roiProfit = 0;
  let roiBets = 0;
  const raceIds: string[] = [];
  const exclusions: ModelMetrics['exclusions'] = [];

  for (const dateData of dataset) {
    for (const race of dateData.races) {
      try {
        const result = await RaceResultProcessor.processRaceResult(
          race.raceData,
          race.rawKmTimes,
          model.weights,
          undefined, // Offline scoring must not overwrite saved pre-race analyses.
          model.postPositionCurves
        );

        const realHorses = sortByPrediction(result.horses);
        const horseKey = (horse: (typeof realHorses)[number]) =>
          horseKeyFromRaceHorse(race.raceId, horse);
        const expectedKeys = race.raceData.horses.filter(horse => horse.scratched !== true)
          .map(horse => horseKeyFromRaceHorse(race.raceId, horse));
        const predictedKeys = new Set(realHorses.map(horseKey));
        // A missing contender must invalidate the whole race, never improve its denominator.
        if (!result.analysisComplete || !expectedKeys.length || realHorses.length !== result.horses.length
          || new Set(expectedKeys).size !== expectedKeys.length || predictedKeys.size !== realHorses.length
          || realHorses.length !== expectedKeys.length || expectedKeys.some(key => !predictedKeys.has(key))) {
          exclusions.push({ raceId: race.raceId, reason: 'incomplete-or-invalid-active-field' });
          continue;
        }
        const winners = [...race.actualResults].filter(([, actual]) => actual.position === 1);
        if (winners.length !== 1 || !predictedKeys.has(winners[0][0])) {
          exclusions.push({ raceId: race.raceId, reason: 'missing-or-nonunique-winner' });
          continue;
        }
        const predictedRankByKey = new Map<string, number>();
        realHorses.forEach((horse, index) => predictedRankByKey.set(horseKey(horse), index + 1));

        const realActualOrder = realHorses
          .map(horse => ({ key: horseKey(horse), actual: race.actualResults.get(horseKey(horse)) }))
          .filter(entry => entry.actual && Number.isFinite(entry.actual.position) && entry.actual.position > 0)
          .sort((a, b) => a.actual!.position - b.actual!.position);
        const actualRankByKey = new Map<string, number>();
        realActualOrder.forEach((entry, index) => actualRankByKey.set(entry.key, index + 1));

        for (const horse of realHorses) {
          const key = horseKey(horse);
          const predictedRank = predictedRankByKey.get(key);
          const actualRank = actualRankByKey.get(key);
          if (predictedRank === undefined || actualRank === undefined) continue;
          rankError += Math.abs(predictedRank - actualRank);
          horses++;
        }

        const topPick = realHorses[0];
        const topPickKey = horseKey(topPick);
        const topPickActual = race.actualResults.get(topPickKey);

        const predictedWinnerRank = predictedRankByKey.get(winners[0][0]);
        if (predictedWinnerRank !== undefined) {
          races++;
          raceIds.push(race.raceId);
          if (predictedWinnerRank === 1) wins++;
          if (topPickActual && Number.isFinite(topPickActual.position)
            && topPickActual.position > 0 && topPickActual.position <= 3) top3++;
          winnerRaceCount++;
          winnerMRRSum += 1 / predictedWinnerRank;
          if (predictedWinnerRank <= 3) winnerTop3++;
          if (predictedWinnerRank <= 5) winnerTop5++;
        }

        if (topPickActual?.finalOdds != null && Number.isFinite(topPickActual.finalOdds) && topPickActual.finalOdds > 0) {
          roiBets++;
          roiProfit += topPickActual.position === 1 ? topPickActual.finalOdds - 1 : -1;
        }
      } catch {
        exclusions.push({ raceId: race.raceId, reason: 'processing-error' });
      }
    }
  }

  return {
    name: model.name,
    wins,
    raceIds,
    exclusions,
    winRate: races > 0 ? wins / races : 0,
    top3Rate: races > 0 ? top3 / races : 0,
    winnerTop3Rate: winnerRaceCount > 0 ? winnerTop3 / winnerRaceCount : 0,
    winnerTop5Rate: winnerRaceCount > 0 ? winnerTop5 / winnerRaceCount : 0,
    winnerMRR: winnerRaceCount > 0 ? winnerMRRSum / winnerRaceCount : 0,
    rankMAE: horses > 0 ? rankError / horses : 999,
    roi: roiBets > 0 ? roiProfit / roiBets : null,
    roiBets,
    races,
    horses,
  };
}

function pct(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function fmtRoi(value: number | null, bets: number): string {
  if (value == null) return 'n/a';
  return `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%/${bets}`;
}

function bestByWin(results: ModelMetrics[]): ModelMetrics | undefined {
  return [...results].sort((a, b) => b.winRate - a.winRate || a.rankMAE - b.rankMAE)[0];
}

function bestByMae(results: ModelMetrics[]): ModelMetrics | undefined {
  return [...results].sort((a, b) => a.rankMAE - b.rankMAE || b.winRate - a.winRate)[0];
}

function bestByRoi(results: ModelMetrics[]): ModelMetrics | undefined {
  return [...results]
    .filter(r => r.roi != null)
    .sort((a, b) => (b.roi ?? -Infinity) - (a.roi ?? -Infinity) || b.winRate - a.winRate)[0];
}

function bestByWinnerTop5(results: ModelMetrics[]): ModelMetrics | undefined {
  return [...results].sort((a, b) =>
    b.winnerTop5Rate - a.winnerTop5Rate
    || b.winnerMRR - a.winnerMRR
    || b.winRate - a.winRate
  )[0];
}

function bestByPickTop3(results: ModelMetrics[]): ModelMetrics | undefined {
  return [...results].sort((a, b) =>
    b.top3Rate - a.top3Rate
    || b.winRate - a.winRate
    || b.winnerMRR - a.winnerMRR
  )[0];
}

export function evaluationSourceHashes(inputs: EvaluationArguments) {
  const sha = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return { datasetSha256: sha(inputs.datasetPath),
    ratingsDatasetSha256: inputs.ratingsDatasetPath ? sha(inputs.ratingsDatasetPath) : null };
}

export function writeReport(inputs: EvaluationArguments, range: string, results: ModelMetrics[], context: PromotionContext,
  candidates: ModelCandidate[], sourceHashes: ReturnType<typeof evaluationSourceHashes>): string {
  const currentHashes = evaluationSourceHashes(inputs);
  if (currentHashes.datasetSha256 !== sourceHashes.datasetSha256
    || currentHashes.ratingsDatasetSha256 !== sourceHashes.ratingsDatasetSha256) {
    throw new Error('Evaluation input changed during the run; no report was written.');
  }
  const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
  const report = {
    evaluatedAt: new Date().toISOString(),
    dataset: inputs.datasetPath,
    ratingsDataset: inputs.ratingsDatasetPath,
    driverRatingsEnabled: inputs.ratingsDatasetPath !== null,
    ...sourceHashes,
    models: candidates.map(candidate => ({ ...candidate, sha256: sha(JSON.stringify(candidate)) })),
    dateRange: range,
    modelCount: results.length,
    rule: 'At least 39% unrounded first-choice wins and strictly more wins than V43 (DEFAULT), V44 and the field model on every declared evaluation race.',
    promotionScreening: {
      ...context, minimumWinRate: MINIMUM_WIN_RATE, automaticPromotion: false,
      caveat: 'Historical screening only. Independent validation, chronology, model freeze and uncertainty review are required before replacement; future accuracy is not guaranteed.',
      decisions: results.map(result => ({ name: result.name, ...promotionDecision(result, results, context) })),
    },
    best: {
      byWinPick: bestByWin(results),
      byPromotionGates: promotionCandidate(results, context) ?? null,
      byWinnerTop5: bestByWinnerTop5(results),
      byPickTop3: bestByPickTop3(results),
      byRankMAE: bestByMae(results),
      byROI: bestByRoi(results),
    },
    results,
  };
  const outPath = path.join('reports', `model-evaluation-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), { flag: 'wx' });
  return outPath;
}

export async function main(args = process.argv.slice(2)) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: npm run evaluate:models -- [holdout.json] --ratings-dataset training.json');
    console.log('');
    console.log('Compares DEFAULT and every configured weight preset on a named holdout dataset.');
    console.log('Training dates must precede the evaluation period. Use --no-driver-ratings for an explicit driver-disabled comparison.');
    console.log('Outputs win-pick %, top-pick top-3 %, winner top-3/top-5 %, MRR, rank MAE, ROI when final odds are available, race count, and date range.');
    console.log('Screening requires >=39% unrounded wins and strict improvement over V43 (DEFAULT), V44 and the field model on identical complete races. No automatic promotion.');
    return;
  }

  const inputs = parseEvaluationArguments(args);
  const datasetPath = inputs.datasetPath;
  const sourceHashes = evaluationSourceHashes(inputs);
  const dataset = loadEvaluationDataset(inputs);
  const range = dateRange(dataset);
  const candidates = uniqueModels().filter(candidate => candidate.weights.fieldModel !== 1
    || dataset.every(day => day.date > FIELD_TRAINING_THROUGH));
  const v44 = candidates.find(candidate => candidate.weights === V44_WEIGHTS);
  if (!v44) throw new Error('Missing protected V44 reference');
  const context: PromotionContext = {
    expectedRaceIds: dataset.flatMap(day => day.races.map(race => race.raceId)),
    // Without races after its training period the incumbent is missing, which blocks screening.
    baselineNames: ['DEFAULT', v44.name, WEIGHT_PRESETS.find(preset => preset.weights === FIELD_WEIGHTS)!.name],
    driverRatingsEnabled: inputs.ratingsDatasetPath !== null,
  };
  const results: ModelMetrics[] = [];

  console.log(`Model holdout comparison`);
  console.log(`Dataset: ${datasetPath}`);
  console.log(`Date range: ${range}`);
  console.log(`Models: ${candidates.length}`);
  console.log('');

  for (const candidate of candidates) {
    results.push(await evaluateModel(dataset, candidate));
  }

  results.sort((a, b) => {
    if (a.name === 'DEFAULT') return -1;
    if (b.name === 'DEFAULT') return 1;
    return b.winRate - a.winRate || a.rankMAE - b.rankMAE;
  });

  console.log(
    `${'Model'.padEnd(42)} ${'Win'.padStart(7)} ${'PickT3'.padStart(7)} ${'WinT3'.padStart(7)} ${'WinT5'.padStart(7)} ${'MRR'.padStart(7)} ${'MAE'.padStart(7)} ${'ROI/bets'.padStart(12)} ${'Races'.padStart(7)}`
  );
  console.log('-'.repeat(118));
  for (const r of results) {
    const name = r.name.length > 41 ? `${r.name.slice(0, 38)}...` : r.name;
    console.log(
      `${name.padEnd(42)} ${pct(r.winRate).padStart(7)} ${pct(r.top3Rate).padStart(7)} ${pct(r.winnerTop3Rate).padStart(7)} ${pct(r.winnerTop5Rate).padStart(7)} ${r.winnerMRR.toFixed(3).padStart(7)} ${r.rankMAE.toFixed(3).padStart(7)} ${fmtRoi(r.roi, r.roiBets).padStart(12)} ${String(r.races).padStart(7)}`
    );
  }

  const gated = promotionCandidate(results, context);
  const coverage = bestByWinnerTop5(results);
  const place = bestByPickTop3(results);
  console.log('');
  console.log(`39% regression screening (not release approval): ${gated ? gated.name : 'none passed'}`);
  console.log(`Protected references: ${context.baselineNames.join('; ')}`);
  console.log(`Excluded races block screening: ${results.reduce((sum, result) => sum + result.exclusions.length, 0)} model/race exclusions.`);
  if (coverage) {
    console.log(`Coverage leader: ${coverage.name}  WinT5=${pct(coverage.winnerTop5Rate)}  Win=${pct(coverage.winRate)}  MRR=${coverage.winnerMRR.toFixed(3)}`);
  }
  if (place) {
    console.log(`Place leader: ${place.name}  PickT3=${pct(place.top3Rate)}  Win=${pct(place.winRate)}`);
  }

  const reportPath = writeReport(inputs, range, results, context, candidates, sourceHashes);

  console.log('');
  console.log(`Saved report: ${reportPath}`);
  console.log('Rule: >=39% first-choice wins AND strictly better than V43 (DEFAULT), V44 and the field model on the same declared races. Independent validation is still required; no weights are changed.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(err => {
    console.error(err);
    process.exitCode = 1;
  });
}
