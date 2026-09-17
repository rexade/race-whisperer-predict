import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadDataset } from './cli-common';
import { measurementRace } from './measurement-data';
import { auditContexts, hasCompletePredictions, reweightHorses } from './weight-signal-data';
import { chronologicalHoldout } from '../src/services/calibration/datasetSplits';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { calculateDriverAdjustment } from '../src/services/modernKm/driverCalculators';
import { processHorseResults } from '../src/components/v75/utils/horseResultProcessor';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { assertParity, canonicalTieOrder, compileHorse, DEFAULT_VECTOR, toWeights, type JointRace } from './joint-calibration-data';
import { seededRandom } from './joint-calibration-search';

const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const index = process.argv.indexOf('--out');
const out = index < 0 ? 'reports/joint-calibration-2026-09-15' : process.argv[index + 1];
const SOURCE = 'calibration-dataset-5y-repaired-v2.json';

async function main() {
  if (fs.existsSync(out)) throw new Error(`Use a fresh directory: ${out}`);
  const datasetSha = sha(fs.readFileSync(SOURCE));
  if (datasetSha !== 'f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30') throw new Error('Wrong dataset');
  const dataset = loadDataset(SOURCE, { primeDriverRatings: false }).sort((a, b) => a.date.localeCompare(b.date));
  const holdoutStart = chronologicalHoldout(dataset, .2, 6).holdout[0].date;
  const contexts = auditContexts(dataset.map(d => d.date), holdoutStart);
  const cutoffs = new Set(Object.values(contexts).map(c => c.testFrom));
  const snapshots: Record<string, Record<string, number>> = {};
  const races: JointRace[] = [];
  const excluded: Array<{ raceId: string; reason: string }> = [];
  const ids = new Set<string>();
  const random = seededRandom(20260915);
  const parityVectors = [DEFAULT_VECTOR, DEFAULT_VECTOR.map((_, i) => i === 9 ? DEFAULT_VECTOR[9] : 0),
    DEFAULT_VECTOR.map((_, i) => i === 9 ? DEFAULT_VECTOR[9] : 7),
    ...Array.from({ length: 5 }, () => DEFAULT_VECTOR.map((_, i) => i === 9 ? DEFAULT_VECTOR[9] : random() * 7))];
  let parityScores = 0;
  let activeHorses = 0;
  for (let dayIndex = 0; dayIndex < dataset.length; dayIndex++) {
    const day = dataset[dayIndex];
    const ratings = computeDriverRatings(dataset.slice(0, dayIndex));
    saveDriverRatings(ratings);
    if (cutoffs.has(day.date)) snapshots[day.date] = Object.fromEntries([...ratings].map(([driver, rate]) => [driver, calculateDriverAdjustment(rate)]));
    for (const race of day.races) {
      if (ids.has(race.raceId)) throw new Error(`Duplicate race: ${race.raceId}`);
      ids.add(race.raceId);
      if ((race as any).repairSchema !== 2) throw new Error('Unrepaired race');
      const record = measurementRace(race, day.date);
      activeHorses += record.horses.length;
      if (record.exclusion || !record.completeOdds) {
        excluded.push({ raceId: race.raceId, reason: record.exclusion ?? 'incomplete_odds' });
        continue;
      }
      const actual = await processHorseResults(race.raceData, race.rawKmTimes, DEFAULT_WEIGHTS);
      if (!hasCompletePredictions(actual)) {
        excluded.push({ raceId: race.raceId, reason: 'incomplete_prediction' });
        continue;
      }
      const byKey = new Map(actual.map(h => [horseResultKey(h), h]));
      const tieOrder = canonicalTieOrder(actual);
      const source = new Map(race.raceData.horses.map(h => [h.horseKey, h]));
      if (byKey.size !== record.horses.length || record.horses.some(h => !byKey.has(h.key))) throw new Error('Field changed');
      const horses = record.horses.map(h => {
        const driver = source.get(h.key)!.driver;
        const name = `${(driver?.firstName ?? '').trim()} ${(driver?.lastName ?? '').trim()}`.trim().toLowerCase();
        return compileHorse(byKey.get(h.key)!, name, h.odds, tieOrder.get(h.key)!);
      }).sort((a, b) => a.startNumber - b.startNumber || a.key.localeCompare(b.key));
      const compiled = new Map(horses.map(h => [h.key, h]));
      for (const vector of parityVectors) {
        for (const h of reweightHorses(actual, toWeights(vector))) {
          assertParity(compiled.get(horseResultKey(h))!, h, vector);
          parityScores++;
        }
      }
      races.push({ raceId: race.raceId, date: day.date, winner: record.winner!, horses });
    }
    if ((dayIndex + 1) % 50 === 0) console.log(`Compiled/verified ${dayIndex + 1}/${dataset.length} dates`);
  }
  const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'scripts', 'package-lock.json', 'tsconfig*.json'], { encoding: 'utf8' })
    .trim().split(/\r?\n/).filter(Boolean);
  const sourceFiles = [...new Set([...tracked, 'scripts/measurement-data.ts', 'scripts/weight-signal-data.ts',
    'scripts/measure-residual.py', 'scripts/analyze-weight-signals.py', 'scripts/joint-calibration-data.ts',
    'scripts/joint-calibration-search.ts', 'scripts/prepare-joint-calibration.ts', 'scripts/fit-joint-calibration.ts',
    'scripts/evaluate-joint-calibration.ts', 'scripts/analyze-joint-calibration.py',
    'scripts/__tests__/joint-calibration.test.ts', 'scripts/test_joint_calibration.py', 'scripts/tsconfig.joint.json',
    'docs/joint-calibration-protocol-2026-09-15.md'])];
  const manifest = { schema: 2, predictionEligibility: 'complete_non_estimated_fields', createdAt: new Date().toISOString(), dataset: path.resolve(SOURCE), datasetSha256: datasetSha,
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), node: process.version,
    sourceSha256: Object.fromEntries(sourceFiles.map(file => [file, sha(fs.readFileSync(file))])),
    holdoutStart, contexts, weights: DEFAULT_WEIGHTS, sourceRaces: ids.size, activeHorses,
    excluded, parityScores, parityVectors,
    interpretation: 'Reused historical closing-price data, not prospective performance or proof of point-in-time aggregate availability.' };
  const training = races.filter(r => r.date < holdoutStart);
  const holdout = races.filter(r => r.date >= holdoutStart);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'training.json'), JSON.stringify({ manifest, snapshots, races: training }), { flag: 'wx' });
  fs.writeFileSync(path.join(out, 'audit-set.json'), JSON.stringify({ manifest, races: holdout }), { flag: 'wx' });
  console.log(JSON.stringify({ out, trainingRaces: training.length, auditRaces: holdout.length, activeHorses, parityScores, excluded }));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
