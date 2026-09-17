/** Export complete race records and the production V43 picks for an audit. */
import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadDataset, primeDriverRatings } from './cli-common';
import { chronologicalHoldout } from '../src/services/calibration/datasetSplits';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { measurementRace } from './measurement-data';

const arg = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i < 0 ? fallback : process.argv[i + 1];
};
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const readJsonl = (file: string) => fs.existsSync(file)
  ? fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(row => JSON.parse(row)) : [];

async function main() {
  const input = arg('--dataset', 'calibration-dataset-5y.json');
  const out = arg('--out', 'reports/measurement-2026-09-15/input.json');
  if (fs.existsSync(out)) throw new Error(`Output already exists: ${out}. Choose a new run directory.`);
  const dataset = loadDataset(input, { primeDriverRatings: false });
  const dates = dataset.map(d => d.date);
  if (new Set(dates).size !== dates.length) throw new Error('Duplicate date groups');
  const { train, holdout } = chronologicalHoldout(dataset, 0.2, 6);
  const holdoutStart = holdout[0].date;
  primeDriverRatings(train);
  const records = [];
  const ids = new Set<string>();
  for (const day of [...dataset].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const race of day.races) {
      if (ids.has(race.raceId)) throw new Error(`Duplicate race: ${race.raceId}`);
      ids.add(race.raceId);
      const record = measurementRace(race, day.date);
      if (day.date >= holdoutStart && !record.exclusion) {
        const result = await RaceResultProcessor.processRaceResult(
          race.raceData, race.rawKmTimes, DEFAULT_WEIGHTS,
        );
        if (!result.analysisComplete) throw new Error(`V43 failed: ${race.raceId}`);
        const rank = result.horses.map(h => h.horseKey ?? String(h.horseId));
        if (rank.length !== record.horses.length || record.horses.some(h => !rank.includes(h.key))) {
          throw new Error(`V43 changed field: ${race.raceId}`);
        }
        record.v43 = { pick: rank[0], rank, estimated: result.horses.filter(h => h.modernNormalizedResult?.isEstimated).length };
      }
      records.push(record);
    }
  }
  const tracked = execFileSync('git', ['ls-files', 'src', 'scripts', 'package-lock.json', 'tsconfig*.json'], { encoding: 'utf8' })
    .trim().split(/\r?\n/).filter(Boolean);
  const sources = [...new Set([...tracked, 'scripts/measurement-data.ts', 'scripts/prepare-measurement.ts',
    'scripts/measure-residual.py', 'scripts/test_measure_residual.py',
    'scripts/__tests__/measurement-data.test.ts', 'scripts/verify-measurement.ts',
    'scripts/repair-dataset-data.ts', 'scripts/repair-dataset.ts', 'scripts/verify-repaired-samples.ts',
    'scripts/tsconfig.measurement.json', 'docs/measurement-protocol.md'])].filter(file => fs.existsSync(file));
  const snapshots = readJsonl('data/odds-snapshots.jsonl');
  const forward = readJsonl('data/forward-test.jsonl');
  const pairs = records.flatMap(r => r.horses).filter(h => h.odds !== null && h.finalOdds !== null);
  const manifest = {
    schema: 1, createdAt: new Date().toISOString(), input: path.resolve(input), inputSha256: sha(fs.readFileSync(input)),
    gitHead: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
    sourceSha256: Object.fromEntries(sources.map(file => [file, sha(fs.readFileSync(file))])),
    node: process.version, weights: DEFAULT_WEIGHTS, holdoutStart,
    trainDates: train.length, holdoutDates: holdout.length,
    fieldPolicy: 'Exclude only explicit scratched=true; retain every other horse regardless of price, result or history.',
    repairSchemas: [...new Set(dataset.flatMap(d => d.races.map(r => (r as any).repairSchema ?? null)))],
    scratchedEntriesExcluded: dataset.reduce((n, d) => n + d.races.reduce((s, r) => s + r.raceData.horses.filter(h => h.scratched === true).length, 0), 0),
    interpretation: 'Historical closing-odds audit on previously inspected data; not a prospective live test.',
    marketAudit: { pairedHorses: pairs.length, equalToFinal: pairs.filter(h => h.odds === h.finalOdds).length },
    forwardEvidence: {
      oddsSnapshotRows: snapshots.length, oddsSnapshotRaces: new Set(snapshots.map(r => r.raceId)).size,
      forwardLogRows: forward.length,
      logRowsWithPredictionTimestamp: forward.filter(r => typeof r.predictedAt === 'string').length,
      limitation: 'Existing odds snapshots omit V43 inputs and predictions. score-card regenerates picks after results.',
    },
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify({ manifest, races: records }), { flag: 'wx' });
  console.log(JSON.stringify({ output: out, races: records.length, horses: records.reduce((s, r) => s + r.horses.length, 0),
    holdoutStart, completeOdds: records.filter(r => r.completeOdds && !r.exclusion).length,
    holdoutRaces: records.filter(r => r.v43).length, forwardEvidence: manifest.forwardEvidence }, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
