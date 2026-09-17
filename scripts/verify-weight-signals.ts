import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as readline from 'node:readline';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { loadDataset } from './cli-common';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { DEFAULT_WEIGHTS, type NormalizationWeights } from '../src/services/modernKm/types';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { weightFeatures, WEIGHT_KEYS } from './weight-signal-data';

const arg = process.argv.indexOf('--run');
const root = path.resolve(arg < 0 ? 'reports/weight-signals-2026-09-15' : process.argv[arg + 1]);
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const close = (a: number, b: number) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

async function main() {
  if (fs.existsSync(path.join(root, 'verification.json'))) throw new Error('Verification already exists');
  const inputBytes = fs.readFileSync(path.join(root, 'input.json'));
  const input = JSON.parse(inputBytes.toString('utf8'));
  const summary = JSON.parse(fs.readFileSync(path.join(root, 'summary.json'), 'utf8'));
  assert.equal(sha(inputBytes), summary.inputSha256);
  assert.equal(sha(fs.readFileSync(input.manifest.dataset)), input.manifest.datasetSha256);
  assert.equal(sha(fs.readFileSync(path.join(root, 'candidates.jsonl'))), input.manifest.candidateSha256);
  const predictionSha = sha(fs.readFileSync(path.join(root, 'predictions.jsonl')));
  assert.equal(predictionSha, summary.predictionsSha256);
  for (const [file, hash] of Object.entries(input.manifest.sourceSha256)) {
    assert.equal(sha(fs.readFileSync(file)), hash, `Source changed: ${file}`);
  }
  assert.deepEqual(input.manifest.weights, DEFAULT_WEIGHTS);
  assert.deepEqual(input.manifest.featureNames, WEIGHT_KEYS);
  const dataset = loadDataset(input.manifest.dataset, { primeDriverRatings: false });
  const sources = new Map<string, any>(dataset.flatMap(d => d.races.map(r => [r.raceId, { ...r, date: d.date }] as const)));
  const exported = new Map<string, any>(input.races.map((r: any) => [r.raceId, r]));
  assert.equal(sources.size, exported.size);
  for (const [id, race] of sources) {
    const record = exported.get(id);
    const active = race.raceData.horses.filter((h: any) => h.scratched !== true);
    assert.deepEqual(record.horses.map((h: any) => h.key).sort(), active.map((h: any) => h.horseKey).sort());
    assert.deepEqual([...race.actualResults.entries()].filter(([, r]: any) => r.position === 1).map(([k]: any) => k), [record.winner]);
    for (const h of active) {
      const row = record.horses.find((x: any) => x.key === h.horseKey);
      assert.equal(row.odds, h.liveOdds ?? null);
      assert.equal(row.bets, h.betDistribution ?? null);
    }
  }
  const seen = new Set<string>();
  const byRace = new Map<string, any[]>();
  const references = new Map<string, Record<string, any>>();
  const aggregates = new Map<string, any>();
  let probabilityRows = 0;
  const lines = readline.createInterface({ input: fs.createReadStream(path.join(root, 'predictions.jsonl')), crlfDelay: Infinity });
  for await (const line of lines) {
    const row = JSON.parse(line);
    const race = exported.get(row.raceId);
    const id = `${row.partition}/${row.kind}/${row.weight}/${row.raceId}`;
    assert(!seen.has(id));
    seen.add(id);
    assert.equal(row.date, race.date);
    assert.equal(row.winner, race.winner);
    assert(race.horses.some((h: any) => h.key === row.pick));
    const label = row.partition === 'holdout' ? 'final' : `fold${row.fold}`;
    const boundary = input.manifest.contexts[`${label}.test`];
    assert(row.date > boundary.trainThrough && row.date >= boundary.testFrom && row.date <= boundary.testThrough);
    if (row.probabilities) {
      probabilityRows++;
      assert.deepEqual(Object.keys(row.probabilities).sort(), race.horses.map((h: any) => h.key).sort());
      const ps = Object.values(row.probabilities) as number[];
      assert(ps.every(p => Number.isFinite(p) && p > 0 && p <= 1));
      close(ps.reduce((a, b) => a + b, 0), 1);
      close(-Math.log(row.probabilities[row.winner]), row.nll);
      close(row.probabilities[row.pick], Math.max(...ps));
    }
    const rows = byRace.get(row.raceId) ?? [];
    rows.push(row);
    byRace.set(row.raceId, rows);
    const refKey = `${row.partition}/${row.raceId}`;
    if (['odds', 'v43'].includes(row.kind)) {
      const refs = references.get(refKey) ?? {};
      refs[row.kind] = row;
      references.set(refKey, refs);
      if (row.kind === 'odds') {
        const total = race.horses.reduce((s: number, h: any) => s + 1 / h.odds, 0);
        for (const h of race.horses) close(row.probabilities[h.key], 1 / h.odds / total);
      }
    } else {
      const ref = references.get(refKey)![row.kind === 'market' ? 'odds' : 'v43'];
      const key = `${row.partition}/${row.weight}/${row.kind}`;
      const tally = aggregates.get(key) ?? { races: 0, modelHits: 0, referenceHits: 0,
        disagreements: 0, modelOnlyWins: 0, referenceOnlyWins: 0, neitherWinsInDisagreements: 0, nllGain: 0 };
      tally.races++;
      const a = row.pick === row.winner;
      const b = ref.pick === row.winner;
      tally.modelHits += Number(a);
      tally.referenceHits += Number(b);
      if (row.pick !== ref.pick) {
        tally.disagreements++;
        tally.modelOnlyWins += Number(a);
        tally.referenceOnlyWins += Number(b);
        tally.neitherWinsInDisagreements += Number(!a && !b);
      }
      if (row.kind === 'market') tally.nllGain += ref.nll - row.nll;
      aggregates.set(key, tally);
    }
  }
  assert.equal(aggregates.size, 25 * 3 * 2);
  for (const [key, tally] of aggregates) {
    const [partition, weight, kind] = key.split('/');
    const reported = summary.weights[weight][partition][kind];
    for (const field of Object.keys(tally).filter(k => k !== 'nllGain')) assert.equal(tally[field], reported[field], `${key}/${field}`);
    close(reported.advantagePp, 100 * (tally.modelHits - tally.referenceHits) / tally.races);
    if (kind === 'market') close(reported.winnerNllGain, tally.nllGain / tally.races);
  }
  let pipelineRuns = 0;
  let checkedPicks = 0;
  let checkedResiduals = 0;
  for (const [label, block] of Object.entries(input.manifest.contexts) as Array<[string, any]>) {
    if (!label.endsWith('.test')) continue;
    saveDriverRatings(computeDriverRatings(dataset.filter(d => d.date < block.testFrom)));
    const records = [...exported.values()].filter(r => byRace.has(r.raceId) && r.date >= block.testFrom && r.date <= block.testThrough);
    for (const record of records) {
      const race = sources.get(record.raceId);
      const predictions = byRace.get(record.raceId)!;
      assert.equal(predictions.length, 25 * 3 + 2);
      const base = await RaceResultProcessor.processRaceResult(race.raceData, race.rawKmTimes, DEFAULT_WEIGHTS);
      pipelineRuns++;
      assert(base.analysisComplete);
      const expectedBase = predictions.find(r => r.kind === 'v43');
      assert.equal(horseResultKey(base.horses[0]), expectedBase.pick, `V43 ${record.raceId}`);
      checkedPicks++;
      const features = new Map(base.horses.map(h => [horseResultKey(h), weightFeatures(h)]));
      const cache = new Map<string, string>();
      for (const row of predictions) {
        if (['odds', 'v43'].includes(row.kind)) continue;
        const name = row.weight as keyof NormalizationWeights;
        const weightReport = summary.weights[name];
        const fit = row.partition === 'holdout' ? weightReport.finalFit : weightReport.folds[row.fold - 1];
        if (row.kind === 'market') {
          const index = WEIGHT_KEYS.indexOf(name);
          const raw: number[] = record.horses.map((h: any) => features.get(h.key)![index]);
          const mean = raw.reduce((a, b) => a + b, 0) / raw.length;
          const varied = Math.max(...raw) - Math.min(...raw) > 1e-12;
          const beta = fit.market.beta[0] ?? 0;
          const scores = record.horses.map((h: any, j: number) => -Math.log(h.odds) +
            (fit.market.scaler.active && varied ? beta * (raw[j] - mean) / fit.market.scaler.scale : 0));
          const maximum = Math.max(...scores);
          const exp = scores.map((s: number) => Math.exp(s - maximum));
          const total = exp.reduce((a: number, b: number) => a + b, 0);
          record.horses.forEach((h: any, j: number) => close(row.probabilities[h.key], exp[j] / total));
          assert.equal(row.pick, record.horses[scores.indexOf(maximum)].key, `A ${record.raceId}/${name}`);
          checkedResiduals++;
        } else {
          const value = row.kind === 'ablation' ? 0 : fit.retuned.weight;
          const key = `${name}:${value}`;
          let pick = value === DEFAULT_WEIGHTS[name] ? expectedBase.pick : cache.get(key);
          if (!pick) {
            const result = await RaceResultProcessor.processRaceResult(race.raceData, race.rawKmTimes, { ...DEFAULT_WEIGHTS, [name]: value });
            pipelineRuns++;
            assert(result.analysisComplete);
            assert.deepEqual(result.horses.map(horseResultKey).sort(), record.horses.map((h: any) => h.key).sort());
            pick = horseResultKey(result.horses[0]);
            cache.set(key, pick);
          }
          assert.equal(row.pick, pick, `${row.kind} ${record.raceId}/${name}`);
          checkedPicks++;
        }
      }
    }
    console.log(`Verified full production pipeline: ${label}, ${records.length} races`);
  }
  const report = { verifiedAt: new Date().toISOString(), predictionsSha256: predictionSha,
    races: sources.size, predictionRows: seen.size, probabilityRows, pipelineRuns, checkedPicks, checkedResiduals,
    pairedComparisons: aggregates.size,
    checks: 'Source/code hashes; exact fields and prices; dates; unique predictions; every selected and ablated V43 pick through full production; every A probability recomputed from production transforms and frozen driver ratings; all paired summary counts.' };
  fs.writeFileSync(path.join(root, 'verification.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(report, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
