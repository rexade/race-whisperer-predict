import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadDataset } from './cli-common';
import { measurementRace } from './measurement-data';
import { chronologicalHoldout } from '../src/services/calibration/datasetSplits';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { calculateDriverAdjustment } from '../src/services/modernKm/driverCalculators';
import { processHorseResults } from '../src/components/v75/utils/horseResultProcessor';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { predictedSeconds, rankingScoreSeconds } from '../src/components/v75/utils/raceRanking';
import { DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { auditContexts, candidateWeights, hasCompletePredictions, reweightHorses, topKey, WEIGHT_KEYS, weightFeatures } from './weight-signal-data';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const INPUT_SHA = 'f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30';

async function main() {
  const source = arg('--dataset', 'calibration-dataset-5y-repaired-v2.json');
  const out = arg('--out', 'reports/weight-signals-2026-09-15');
  if (fs.existsSync(out)) throw new Error(`Choose a new run directory: ${out}`);
  const sourceSha = sha(fs.readFileSync(source));
  if (sourceSha !== INPUT_SHA) throw new Error('Input does not match the frozen repaired-data protocol');
  const dataset = loadDataset(source, { primeDriverRatings: false }).sort((a, b) => a.date.localeCompare(b.date));
  const dates = dataset.map(d => d.date);
  if (new Set(dates).size !== dates.length) throw new Error('Duplicate date groups');
  if (dataset.some(d => d.races.some(r => (r as any).repairSchema !== 2))) throw new Error('Unrepaired input');
  const holdoutStart = chronologicalHoldout(dataset, 0.2, 6).holdout[0].date;
  const contexts = auditContexts(dates, holdoutStart);
  const cutoffs = new Set(Object.values(contexts).map(c => c.testFrom));
  const ratesByCutoff = new Map<string, Map<string, number>>();
  const driverStrengthByCutoff: Record<string, Record<string, number>> = {};
  const processed = new Map<string, Awaited<ReturnType<typeof processHorseResults>>>();
  const driverNamesByRace = new Map<string, Map<string, string>>();
  const records = [];
  let parityHorses = 0;
  for (let i = 0; i < dataset.length; i++) {
    const day = dataset[i];
    const rates = computeDriverRatings(dataset.slice(0, i));
    saveDriverRatings(rates);
    if (cutoffs.has(day.date)) {
      ratesByCutoff.set(day.date, rates);
      driverStrengthByCutoff[day.date] = Object.fromEntries([...rates].map(([name, rate]) => [name, -calculateDriverAdjustment(rate)]));
    }
    for (const race of day.races) {
      if (processed.has(race.raceId)) throw new Error(`Duplicate race: ${race.raceId}`);
      const record = measurementRace(race, day.date);
      const results = await processHorseResults(race.raceData, race.rawKmTimes, DEFAULT_WEIGHTS);
      const byKey = new Map(results.map(h => [horseResultKey(h), h]));
      if (byKey.size !== record.horses.length || record.horses.some(h => !byKey.has(h.key))) throw new Error(`Field changed: ${race.raceId}`);
      const completePredictions = hasCompletePredictions(results);
      if (!completePredictions) record.exclusion = record.exclusion ?? 'incomplete_prediction';
      const sourceHorses = new Map(race.raceData.horses.map(h => [h.horseKey, h]));
      // A horse ID can recur with a different driver in another race.
      const driverNames = new Map<string, string>();
      const horses = record.horses.map(({ features: _oldFeatures, ...h }) => {
        const driver = sourceHorses.get(h.key)?.driver;
        const name = `${(driver?.firstName ?? '').trim()} ${(driver?.lastName ?? '').trim()}`.trim().toLowerCase();
        driverNames.set(h.key, name);
        const result = byKey.get(h.key)!;
        return { ...h, driver: name, weightFeatures: Number.isFinite(predictedSeconds(result)) ? weightFeatures(result) : null,
          estimated: Boolean(result.modernNormalizedResult?.isEstimated) };
      }).sort((a, b) => a.startNumber - b.startNumber || a.key.localeCompare(b.key));
      if (completePredictions) {
        const recomputed = reweightHorses(results, DEFAULT_WEIGHTS);
        for (let j = 0; j < results.length; j++) {
          if (rankingScoreSeconds(results[j]) !== rankingScoreSeconds(recomputed[j])) throw new Error(`Default parity failed: ${race.raceId}`);
          parityHorses++;
        }
      }
      records.push({ ...record, horses });
      processed.set(race.raceId, results);
      driverNamesByRace.set(race.raceId, driverNames);
    }
    if ((i + 1) % 50 === 0) console.log(`Production features: ${i + 1}/${dataset.length} dates`);
  }
  const grids = Object.fromEntries(WEIGHT_KEYS.map(key => [key, candidateWeights(key)]));
  fs.mkdirSync(out, { recursive: true });
  const candidateFile = path.join(out, 'candidates.jsonl');
  const fd = fs.openSync(candidateFile, 'wx');
  let candidateRaces = 0;
  try {
    for (const [label, block] of Object.entries(contexts)) {
      const rates = ratesByCutoff.get(block.testFrom);
      if (!rates) throw new Error(`Missing earlier driver snapshot: ${label}`);
      const races = records.filter(r => !r.exclusion && r.completeOdds && r.date >= block.testFrom && r.date <= block.testThrough);
      for (const race of races) {
        const base = reweightHorses(processed.get(race.raceId)!, DEFAULT_WEIGHTS, rates, driverNamesByRace.get(race.raceId)!);
        const baseline = topKey(base);
        const picks = Object.fromEntries(WEIGHT_KEYS.map(key => [key, grids[key].map(value => {
          if (value === DEFAULT_WEIGHTS[key]) return baseline;
          return topKey(reweightHorses(base, { ...DEFAULT_WEIGHTS, [key]: value }));
        })]));
        fs.writeSync(fd, JSON.stringify({ context: label, raceId: race.raceId, baseline, picks }) + '\n');
        candidateRaces++;
      }
      console.log(`Production candidate grid: ${label}, ${races.length} races, driver snapshot < ${block.testFrom}`);
    }
  } finally { fs.closeSync(fd); }
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'scripts', 'package-lock.json', 'tsconfig*.json'], { encoding: 'utf8' })
    .trim().split(/\r?\n/).filter(Boolean);
  const sources = [...new Set([...tracked, 'scripts/measurement-data.ts', 'scripts/measure-residual.py',
    'scripts/prepare-weight-signals.ts', 'scripts/weight-signal-data.ts', 'scripts/analyze-weight-signals.py',
    'scripts/verify-weight-signals.ts', 'scripts/test_weight_signals.py', 'scripts/__tests__/weight-signal-data.test.ts',
    'scripts/tsconfig.measurement.json', 'docs/weight-signal-protocol-2026-09-15.md'])];
  const manifest = {
    schema: 2, predictionEligibility: 'complete_non_estimated_fields', createdAt: new Date().toISOString(), dataset: path.resolve(source), datasetSha256: sourceSha,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), node: process.version,
    sourceSha256: Object.fromEntries(sources.map(file => [file, sha(fs.readFileSync(file))])),
    weights: DEFAULT_WEIGHTS, featureNames: WEIGHT_KEYS, grids, holdoutStart, contexts,
    defaultParityHorses: parityHorses, candidateRaceContexts: candidateRaces,
    candidateSha256: sha(fs.readFileSync(candidateFile)),
    interpretation: 'Previously inspected historical closing-price audit, not a prospective test or proof of point-in-time aggregate availability.',
  };
  fs.writeFileSync(path.join(out, 'input.json'), JSON.stringify({ manifest, races: records, driverStrengthByCutoff }), { flag: 'wx' });
  console.log(JSON.stringify({ out, races: records.length, candidateRaces, parityHorses, holdoutStart }));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
