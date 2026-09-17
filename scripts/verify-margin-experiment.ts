import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { summarizeMargin } from './margin-experiment-eval';

const dir = process.argv[2] ?? 'reports/margin-form-2026-09-16/experiment';
const sha = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const lines = (file: string) => fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
const manifest = read('manifest.json'), summary = read('summary.json');
for (const [file, hash] of Object.entries(manifest.inputSha256)) assert.equal(sha(fs.readFileSync(file)), hash);
const predictions = lines(path.join(dir, 'predictions.jsonl'));
const previous = new Map(lines('reports/joint-calibration-2026-09-15/predictions.jsonl')
  .filter(r => r.label === 'V43').map(r => [r.raceId, r]));
assert.equal(new Set(predictions.map(r => r.raceId)).size, predictions.length);
for (const p of predictions) {
  const old = previous.get(p.raceId);
  assert(old, `Missing prior independent V43 verification: ${p.raceId}`);
  assert.equal(p.baseline, old.pick);
  assert.equal(p.winner, old.winner);
  assert.equal(p.date, old.date);
}
const features = lines(path.join(dir, 'features.jsonl'));
for (const f of features) {
  if (f.priorRaceId) assert(f.priorRaceId.slice(0, 10) < f.date);
  if (f.value !== null) assert(f.priorRaceId && ['-1', '0', '1'].includes(String(f.value)));
}
assert.deepEqual(summarizeMargin(predictions.filter(r => r.label !== 'final')), summary.olderRolling);
assert.deepEqual(summarizeMargin(predictions.filter(r => r.label === 'final')), summary.reusedHoldout);
const result = { predictions: predictions.length, baselineMatchesPreviousIndependentProductionReplay: predictions.length,
  featureRows: features.length, predictionsSha256: sha(fs.readFileSync(path.join(dir, 'predictions.jsonl'))),
  summarySha256: sha(fs.readFileSync(path.join(dir, 'summary.json'))) };
fs.writeFileSync(path.join(dir, 'verification.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify(result, null, 2));
