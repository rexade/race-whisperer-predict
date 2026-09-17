import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadDataset } from './cli-common';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { assertParity, DEFAULT_VECTOR, freezeDrivers, pick, type JointRace } from './joint-calibration-data';

const index = process.argv.indexOf('--run');
const root = path.resolve(index < 0 ? 'reports/joint-calibration-2026-09-15' : process.argv[index + 1]);
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');

async function main() {
  for (const name of ['predictions.jsonl', 'verification.json']) {
    if (fs.existsSync(path.join(root, name))) throw new Error(`Output exists: ${name}`);
  }
  const trainingBytes = fs.readFileSync(path.join(root, 'training.json'));
  const auditBytes = fs.readFileSync(path.join(root, 'audit-set.json'));
  const frozenBytes = fs.readFileSync(path.join(root, 'frozen-candidates.json'));
  const training = JSON.parse(trainingBytes.toString('utf8'));
  const audit = JSON.parse(auditBytes.toString('utf8'));
  const frozen = JSON.parse(frozenBytes.toString('utf8'));
  assert.equal(frozen.trainingSha256, sha(trainingBytes));
  assert.deepEqual(audit.manifest, training.manifest);
  assert.deepEqual(frozen.manifest, training.manifest);
  assert.deepEqual(frozen.manifest.weights, DEFAULT_WEIGHTS);
  for (const [file, hash] of Object.entries(frozen.manifest.sourceSha256)) assert.equal(sha(fs.readFileSync(file)), hash, `Source changed: ${file}`);
  assert.equal(sha(fs.readFileSync(frozen.manifest.dataset)), frozen.manifest.datasetSha256);
  assert(training.races.every((r: JointRace) => r.date < frozen.manifest.holdoutStart));
  assert(audit.races.every((r: JointRace) => r.date >= frozen.manifest.holdoutStart));
  const dataset = loadDataset(frozen.manifest.dataset, { primeDriverRatings: false });
  const sources = new Map(dataset.flatMap(day => day.races.map(r => [r.raceId, { ...r, date: day.date }] as const)));
  const records: JointRace[] = [...training.races, ...audit.races];
  assert.equal(new Set(records.map(r => r.raceId)).size, records.length);
  for (const race of records) {
    const source = sources.get(race.raceId)!;
    assert.equal(race.date, source.date);
    const active = source.raceData.horses.filter(h => h.scratched !== true);
    assert.deepEqual(race.horses.map(h => h.key).sort(), active.map(h => h.horseKey).sort());
    assert.deepEqual([...source.actualResults.entries()].filter(([, v]) => v.position === 1).map(([key]) => key), [race.winner]);
    for (const h of race.horses) {
      assert(Number.isFinite(h.odds) && h.odds! > 1);
      assert.equal(h.odds, active.find(a => a.horseKey === h.key)!.liveOdds);
    }
  }
  const rows: any[] = [];
  let pipelineRuns = 0;
  let parityScores = 0;
  const unique = new Set<string>();
  for (const [label, model] of Object.entries(frozen.models) as Array<[string, any]>) {
    const boundary = model.boundary;
    assert(boundary.trainThrough < boundary.testFrom);
    const before = dataset.filter(d => d.date < boundary.testFrom);
    saveDriverRatings(computeDriverRatings(before));
    const races = freezeDrivers(records.filter(r => r.date >= boundary.testFrom && r.date <= boundary.testThrough),
      training.snapshots[boundary.testFrom]);
    const partition = label === 'final' ? 'holdout' : 'rolling';
    for (const race of races) {
      const source = sources.get(race.raceId)!;
      const common = { raceId: race.raceId, date: race.date, winner: race.winner, partition, fold: label };
      for (const [name, weights, vector] of [
        ['V43', DEFAULT_WEIGHTS, DEFAULT_VECTOR], ['JOINT', model.weights, model.vector],
      ] as const) {
        const result = await RaceResultProcessor.processRaceResult(source.raceData, source.rawKmTimes, weights);
        pipelineRuns++;
        assert(result.analysisComplete);
        assert.deepEqual(result.horses.map(horseResultKey).sort(), race.horses.map(h => h.key).sort());
        const predicted = horseResultKey(result.horses[0]);
        assert.equal(pick(race, vector), predicted, `Cached pick: ${label}/${race.raceId}/${name}`);
        for (const horse of result.horses) {
          assertParity(race.horses.find(h => h.key === horseResultKey(horse))!, horse, vector);
          parityScores++;
        }
        rows.push({ ...common, label: name, pick: predicted, nll: null, probabilities: null });
      }
      const horses = [...race.horses].sort((a, b) => a.odds! - b.odds! || a.startNumber - b.startNumber || a.key.localeCompare(b.key));
      const total = horses.reduce((s, h) => s + 1 / h.odds!, 0);
      const probabilities = Object.fromEntries(horses.map(h => [h.key, 1 / h.odds! / total]));
      rows.push({ ...common, label: 'ODDS', pick: horses[0].key, probabilities, nll: -Math.log(probabilities[race.winner]) });
    }
    console.log(`Verified ${label}: ${races.length} races, lambda=${model.lambda}`);
  }
  for (const row of rows) {
    const key = `${row.label}/${row.raceId}`;
    assert(!unique.has(key));
    unique.add(key);
  }
  assert.equal(sha(fs.readFileSync(path.join(root, 'frozen-candidates.json'))), sha(frozenBytes));
  const predictions = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(path.join(root, 'predictions.jsonl'), predictions, { flag: 'wx' });
  const verification = { verifiedAt: new Date().toISOString(), trainingSha256: sha(trainingBytes), auditSha256: sha(auditBytes),
    frozenCandidatesSha256: sha(frozenBytes), predictionsSha256: sha(Buffer.from(predictions)),
    predictionRows: rows.length, pipelineRuns, parityScores, races: records.length,
    checks: 'Frozen candidates precede evaluation; source/code hashes; exact active fields and odds; chronology; every selected and V43 horse score and pick checked against the full production pipeline.' };
  fs.writeFileSync(path.join(root, 'verification.json'), JSON.stringify(verification, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(verification, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
