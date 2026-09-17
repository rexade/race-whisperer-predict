import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { cachedScore, freezeDrivers, JOINT_KEYS, pick, type JointRace } from './joint-calibration-data';
import { latestWinningStart, winningMarginFeature } from './margin-experiment-data';
import { marginPick, selectMarginBeta, summarizeMargin, type ScoredMarginRace } from './margin-experiment-eval';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const source = 'reports/margin-form-2026-09-16/experiment-source';
const out = process.argv[2] ?? 'reports/margin-form-2026-09-16/experiment';
if (fs.existsSync(out)) throw new Error('Use a new output directory');
const datasetFile = 'calibration-dataset-5y-repaired-v2.json';
const trainFile = 'reports/joint-calibration-2026-09-15/training.json';
const auditFile = 'reports/joint-calibration-2026-09-15/audit-set.json';
const training = read(trainFile), audit = read(auditFile), dataset = read(datasetFile);
const sourceManifest = read(path.join(source, 'manifest.json'));
const datasetSha = sha(fs.readFileSync(datasetFile));
if ([sourceManifest.datasetSha256, training.manifest.datasetSha256, audit.manifest.datasetSha256].some(s => s !== datasetSha)) throw new Error('Dataset mismatch');
if (sourceManifest.featureSourceSha256 !== sha(fs.readFileSync('scripts/margin-experiment-data.ts'))) throw new Error('Feature protocol changed during collection');
const weights = JOINT_KEYS.map(k => training.manifest.weights[k]);
const races: JointRace[] = [...training.races, ...audit.races];
if (new Set(races.map(r => r.raceId)).size !== races.length) throw new Error('Duplicate target race');
const rawRaces = new Map<string, any>(dataset.flatMap((d: any) => d.races.map((r: any) => [r.raceId, r])));
const sources = new Map<string, any>();
const hashes: Record<string, string> = {};
for (const id of sourceManifest.ids) {
  const file = path.join(source, 'races', `${id}.json`);
  if (!fs.existsSync(file)) continue;
  const bytes = fs.readFileSync(file);
  const record = JSON.parse(bytes.toString());
  if (record.race.id !== id || sha(JSON.stringify(record.race)) !== record.sha256) throw new Error(`Bad source ${id}`);
  sources.set(id, record.race); hashes[id] = sha(bytes);
}
const features = new Map<string, Map<string, number | null>>();
const featureRows: any[] = [];
for (const race of races) {
  const raw = rawRaces.get(race.raceId);
  const values = new Map<string, number | null>();
  for (const horse of race.horses) {
    const horseId = /^\d+$/.test(horse.key) ? Number(horse.key) : 0;
    const history = horseId > 0 ? raw.rawKmTimes.find((h: any) => h.horseId === horseId) : undefined;
    const latest = latestWinningStart(history, race.date);
    const result = latest ? winningMarginFeature(sources.get(latest.raceId), horseId) : { value: null, reason: 'noQualifyingLatestWin' };
    values.set(horse.key, result.value);
    featureRows.push({ raceId: race.raceId, date: race.date, horse: horse.key,
      priorRaceId: latest?.raceId ?? null, ...result });
  }
  features.set(race.raceId, values);
}
const contextRaces = new Map<string, ScoredMarginRace[]>();
let parityRaces = 0;
for (const [label, block] of Object.entries(training.manifest.contexts) as [string, any][]) {
  const snapshot = training.snapshots[block.testFrom];
  if (!snapshot || block.trainThrough >= block.testFrom) throw new Error('Missing earlier driver snapshot');
  const subset = freezeDrivers(races.filter(r => r.date >= block.testFrom && r.date <= block.testThrough), snapshot);
  const scored = subset.map(r => ({ raceId: r.raceId, date: r.date, winner: r.winner, horses: r.horses.map(h => ({
    key: h.key, score: cachedScore(h, weights), tieOrder: h.tieOrder, feature: features.get(r.raceId)!.get(h.key)! })) }));
  scored.forEach((r, i) => {
    if (marginPick(r, 0) !== pick(subset[i], weights)) throw new Error('Baseline parity failure');
    parityRaces++;
  });
  contextRaces.set(label, scored);
}
const predictions: any[] = [], models: any[] = [];
for (const label of ['fold1', 'fold2', 'fold3', 'fold4', 'fold5', 'final']) {
  const test = contextRaces.get(`${label}.test`)!;
  const validation = [...contextRaces.get(`${label}.inner1`)!, ...contextRaces.get(`${label}.inner2`)!];
  if (new Set(validation.map(r => r.raceId)).size !== validation.length) throw new Error('Overlapping validation');
  const fitted = selectMarginBeta(validation, test[0].date);
  models.push({ label, ...fitted });
  for (const race of test) predictions.push({ label, raceId: race.raceId, date: race.date, winner: race.winner,
    beta: fitted.beta, baseline: marginPick(race, 0), candidate: marginPick(race, fitted.beta),
    fixedPositive: marginPick(race, .1), coveredHorses: race.horses.filter(h => h.feature !== null).length });
}
const reasons: Record<string, number> = {};
for (const row of featureRows) reasons[row.reason] = (reasons[row.reason] ?? 0) + 1;
const older = predictions.filter(r => r.label !== 'final');
const final = predictions.filter(r => r.label === 'final');
const summary = {
  coverage: { sourceNeeded: sourceManifest.ids.length, sourceAvailable: sources.size, targetRaces: races.length,
    horseStarts: featureRows.length, qualifyingLatestWins: featureRows.filter(r => r.priorRaceId).length,
    verifiedMargins: featureRows.filter(r => r.value !== null).length, reasons },
  models, olderRolling: summarizeMargin(older), reusedHoldout: summarizeMargin(final),
  fixedPositiveSensitivity: { olderRolling: summarizeMargin(older.map(r => ({ ...r, candidate: r.fixedPositive }))),
    reusedHoldout: summarizeMargin(final.map(r => ({ ...r, candidate: r.fixedPositive }))) },
  folds: Object.fromEntries(models.map(m => [m.label, summarizeMargin(predictions.filter(r => r.label === m.label))])),
  parityRaces,
  limitations: ['Reused historical data, not prospective confirmation.', 'Latest available start history remains filtered, not reconstructed from all starts.',
    'V43 baseline; this does not test V44 or coupon optimization.', 'Missing/unverified margins get no adjustment.', 'Bootstrap holds fitted fold models fixed.'],
};
fs.mkdirSync(out, { recursive: true });
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2), { flag: 'wx' });
write('manifest.json', { createdAt: new Date().toISOString(), datasetSha256: datasetSha,
  inputSha256: Object.fromEntries([trainFile, auditFile, 'scripts/margin-experiment-data.ts', 'scripts/margin-experiment-eval.ts',
    'scripts/evaluate-margin-experiment.ts', 'docs/margin-experiment-protocol-2026-09-16.md', 'scripts/joint-calibration-data.ts'].map(f => [f, sha(fs.readFileSync(f))])), weights, sources: hashes });
write('summary.json', summary);
fs.writeFileSync(path.join(out, 'features.jsonl'), featureRows.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
fs.writeFileSync(path.join(out, 'predictions.jsonl'), predictions.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
console.log(JSON.stringify(summary, null, 2));
