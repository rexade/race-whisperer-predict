import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { DEFAULT_VECTOR, freezeDrivers, makeHitCounter, toWeights, type JointRace } from './joint-calibration-data';
import { fitJoint, JOINT_LAMBDAS, SEARCH_OPTIONS, SEARCH_SEEDS, selectTrial, type ValidationTrial } from './joint-calibration-search';

const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const index = process.argv.indexOf('--training');
const inputFile = index < 0 ? 'reports/joint-calibration-2026-09-15/training.json' : process.argv[index + 1];
const outIndex = process.argv.indexOf('--out');
const output = outIndex < 0 ? path.join(path.dirname(inputFile), 'frozen-candidates.json') : process.argv[outIndex + 1];

function main() {
  if (fs.existsSync(output)) throw new Error(`Frozen candidates already exist: ${output}`);
  // This process intentionally never opens audit-set.json or the full dataset.
  const bytes = fs.readFileSync(inputFile);
  const bundle = JSON.parse(bytes.toString('utf8'));
  const races: JointRace[] = bundle.races;
  if (races.some(r => r.date >= bundle.manifest.holdoutStart)) throw new Error('Audit races leaked into the training file');
  for (const file of ['scripts/joint-calibration-data.ts', 'scripts/joint-calibration-search.ts', 'scripts/fit-joint-calibration.ts',
    'docs/joint-calibration-protocol-2026-09-15.md']) {
    if (sha(fs.readFileSync(file)) !== bundle.manifest.sourceSha256[file]) throw new Error(`Source changed: ${file}`);
  }
  const models: Record<string, any> = {};
  let totalEvaluations = 0;
  const cache = new Map<string, ReturnType<typeof fitJoint>>();
  const fit = (rows: JointRace[], lambda: number) => {
    const key = `${rows.map(r => r.date).sort().at(-1)}/${rows.length}/${lambda}`;
    if (!cache.has(key)) {
      const result = fitJoint(rows, lambda);
      totalEvaluations += result.runs.reduce((sum, r) => sum + r.evaluations, 0);
      cache.set(key, result);
      console.log(`Fit through ${rows.at(-1)!.date}: ${rows.length} races, lambda=${lambda}, train hits=${result.selected.hits}`);
    }
    return cache.get(key)!;
  };
  for (const label of ['fold1', 'fold2', 'fold3', 'fold4', 'fold5', 'final']) {
    const boundary = bundle.manifest.contexts[`${label}.test`];
    const train = races.filter(r => r.date < boundary.testFrom);
    if (!train.length || train.some(r => r.date > boundary.trainThrough)) throw new Error('Invalid outer boundary');
    const folds = [1, 2].map(i => {
      const block = bundle.manifest.contexts[`${label}.inner${i}`];
      if (block.testThrough >= boundary.testFrom || block.trainThrough >= block.testFrom) throw new Error('Overlapping validation');
      const a = train.filter(r => r.date < block.testFrom);
      const b = train.filter(r => r.date >= block.testFrom && r.date <= block.testThrough);
      return { boundary: block, train: a, validation: freezeDrivers(b, bundle.snapshots[block.testFrom]) };
    });
    const trials: Array<ValidationTrial & { folds: any[] }> = [];
    for (const lambda of [null, ...JOINT_LAMBDAS]) {
      const details = folds.map(fold => {
        const result = lambda === null ? null : fit(fold.train, lambda);
        const vector = result?.selected.weights ?? DEFAULT_VECTOR;
        return { boundary: fold.boundary, hits: makeHitCounter(fold.validation)(vector), races: fold.validation.length,
          training: result, weights: toWeights(vector) };
      });
      trials.push({ lambda, hits: details.reduce((s, f) => s + f.hits, 0), races: details.reduce((s, f) => s + f.races, 0), folds: details });
    }
    const selected = selectTrial(trials);
    const fitted = selected.lambda === null ? null : fit(train, selected.lambda);
    const vector = fitted?.selected.weights ?? [...DEFAULT_VECTOR];
    models[label] = { boundary, lambda: selected.lambda, weights: toWeights(vector), vector,
      trainRaces: train.length, trainHits: makeHitCounter(train)(vector),
      defaultTrainHits: makeHitCounter(train)(DEFAULT_VECTOR), validation: trials, fit: fitted };
    console.log(`FROZEN ${label}: lambda=${selected.lambda}, validation ${selected.hits}/${selected.races}, train ${models[label].trainHits}/${train.length}`);
  }
  const frozen = { createdAt: new Date().toISOString(), trainingSha256: sha(bytes), manifest: bundle.manifest,
    search: { lambdas: JOINT_LAMBDAS, seeds: SEARCH_SEEDS, ...SEARCH_OPTIONS, totalEvaluations }, models };
  fs.writeFileSync(output, JSON.stringify(frozen, null, 2) + '\n', { flag: 'wx' });
  console.log(`Frozen candidates saved before outer evaluation: ${output}`);
}

try { main(); } catch (error) { console.error(error); process.exitCode = 1; }
