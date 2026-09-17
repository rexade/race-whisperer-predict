import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const root = path.resolve(process.argv[2] ?? 'reports/measurement-2026-09-15-repaired-verified');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const close = (a: number, b: number) => assert(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const input = read('input.json');
const summary = read('summary.json');
const datasetBytes = fs.readFileSync(input.manifest.input);
assert.equal(sha(datasetBytes), input.manifest.inputSha256);
assert.equal(sha(fs.readFileSync(path.join(root, 'input.json'))), summary.inputExportSha256);
const dataset = JSON.parse(datasetBytes.toString('utf8'));
const races = new Map<string, any>(dataset.flatMap((d: any) => d.races.map((r: any) => [r.raceId, { ...r, date: d.date }])));
const exported = new Map<string, any>(input.races.map((r: any) => [r.raceId, r]));
assert.equal(exported.size, races.size);
for (const [id, race] of races) {
  const exportRace = exported.get(id);
  const active = race.raceData.horses.filter((h: any) => h.scratched !== true);
  assert.deepEqual(exportRace.horses.map((h: any) => h.key).sort(), active.map((h: any) => h.horseKey).sort());
  for (const h of active) {
    const exportHorse = exportRace.horses.find((x: any) => x.key === h.horseKey);
    assert.equal(exportHorse.odds, h.liveOdds ?? null);
    assert.equal(exportHorse.bets, h.betDistribution ?? null);
  }
  assert.equal(exportRace.completeOdds, active.length >= 2 && active.every((h: any) => Number.isFinite(h.liveOdds) && h.liveOdds > 1));
  assert.deepEqual(Object.entries(race.actualResults).filter(([, r]: any) => r.position === 1).map(([k]) => k), [exportRace.winner]);
}
const predictionBytes = fs.readFileSync(path.join(root, 'predictions.jsonl'));
const predictions = predictionBytes.toString('utf8').trim().split(/\r?\n/).map(row => JSON.parse(row));
const unique = new Set<string>();
let probabilityRows = 0;
for (const row of predictions) {
  const id = `${row.label}/${row.partition}/${row.raceId}`;
  assert(!unique.has(id), `Repeated prediction: ${id}`);
  unique.add(id);
  const race = races.get(row.raceId);
  const exportRace = exported.get(row.raceId);
  assert(race);
  assert.equal(row.date, race.date);
  assert.equal(row.winner, exportRace.winner);
  const horses = race.raceData.horses.filter((h: any) => h.scratched !== true);
  assert(horses.some((h: any) => h.horseKey === row.pick));
  if (row.label === 'V43') assert.equal(row.pick, exportRace.v43.pick);
  if (row.probabilities) {
    probabilityRows++;
    assert.deepEqual(Object.keys(row.probabilities).sort(), horses.map((h: any) => h.horseKey).sort());
    const probabilities: number[] = Object.values(row.probabilities);
    assert(probabilities.every(p => Number.isFinite(p) && p > 0 && p <= 1));
    close(probabilities.reduce((a, b) => a + b, 0), 1);
    close(row.nll, -Math.log(row.probabilities[row.winner]));
    close(row.probabilities[row.pick], Math.max(...probabilities));
    if (['ODDS', 'BETS'].includes(row.label)) {
      const strengths = horses.map((h: any) => row.label === 'ODDS' ? 1 / h.liveOdds : h.betDistribution);
      const total = strengths.reduce((a: number, b: number) => a + b, 0);
      horses.forEach((h: any, i: number) => close(row.probabilities[h.horseKey], strengths[i] / total));
    }
  }
  if (row.partition === 'holdout') assert(row.date >= input.manifest.holdoutStart);
  else {
    const fold = summary.experiments[row.label].folds[row.fold - 1];
    assert(row.date >= fold.testFrom && row.date <= fold.testThrough && row.date > fold.trainThrough);
  }
}
for (const [name, comparison] of Object.entries(summary.holdoutComparisons) as Array<[string, any]>) {
  const [a, b] = name.split(' vs ');
  const rows = predictions.filter(r => r.partition === 'holdout' && r.label === a);
  const other = new Map(predictions.filter(r => r.partition === 'holdout' && r.label === b).map(r => [r.raceId, r]));
  const pairs = rows.filter(r => other.has(r.raceId));
  const different = pairs.filter(r => r.pick !== other.get(r.raceId).pick);
  const modelWins = pairs.filter(r => r.pick === r.winner).length;
  const referenceWins = pairs.filter(r => other.get(r.raceId).pick === r.winner).length;
  assert.equal(comparison.races, pairs.length);
  assert.equal(comparison.modelHits, modelWins);
  assert.equal(comparison.referenceHits, referenceWins);
  assert.equal(comparison.disagreements, different.length);
  assert.equal(comparison.modelOnlyWins, different.filter(r => r.pick === r.winner).length);
  assert.equal(comparison.referenceOnlyWins, different.filter(r => other.get(r.raceId).pick === r.winner).length);
  close(comparison.advantagePp, 100 * (modelWins - referenceWins) / pairs.length);
}
const report = { verifiedAt: new Date().toISOString(), datasetSha256: sha(datasetBytes), predictionsSha256: sha(predictionBytes),
  races: races.size, predictions: predictions.length, probabilityRows, holdoutComparisons: Object.keys(summary.holdoutComparisons).length,
  checks: 'Active fields, winners, unchanged source prices, probability normalization and NLL, baseline formulas, picks, unique rows, chronology and paired hit counts.' };
fs.writeFileSync(path.join(root, 'verification.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(report, null, 2));
