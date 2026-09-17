import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadDataset } from './cli-common';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { WEIGHT_PRESETS } from '../src/services/modernKm/presetWeights';
import { DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { getDefaultPostPositionCurves } from '../src/services/modernKm';
import { sortByPrediction, rankingScoreSeconds } from '../src/components/v75/utils/raceRanking';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { COUPON_TEMPERATURE, DEFAULT_BUDGET_KR, ROW_COST_KR, SPIK_MAX_ODDS, coveragePlan } from './legacy-coupon-policy';
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';
import { assertParity, freezeDrivers, JOINT_KEYS, type JointRace } from './joint-calibration-data';
import { oddsLeg, scoreCoupon, settlementWinnerKeys, validateCardSource, type CouponCard, type CouponLeg } from './coupon-audit-data';
import type { V75RaceResult } from '../src/components/v75/types/raceResultTypes';

const arg = (name: string, fallback: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const sha = (value: Buffer | string) => createHash('sha256').update(value).digest('hex');
const out = path.resolve(arg('--out', 'reports/coupon-audit-2026-09-15/run'));
const source = path.resolve(arg('--source', 'reports/coupon-audit-2026-09-15/source'));
const budgetKr = Number(arg('--budget', String(DEFAULT_BUDGET_KR)));
const datasetFile = 'calibration-dataset-5y-repaired-v2.json';
const joint = 'reports/joint-calibration-2026-09-15';
const FROM = '2025-08-30';
const THROUGH = '2026-08-25';

async function main() {
  for (let i = 2; i < process.argv.length; i += 2) {
    assert(['--out', '--source', '--budget'].includes(process.argv[i]) && process.argv[i + 1], 'Use --out, --source and --budget only');
  }
  assert(Number.isFinite(budgetKr) && budgetKr > 0, 'Invalid budget');
  if (fs.existsSync(out)) throw new Error('Use a fresh run directory; existing audits are immutable');
  const inputHashes: Record<string, string> = {};
  const read = (file: string) => {
    const bytes = fs.readFileSync(file);
    inputHashes[file] = sha(bytes);
    return JSON.parse(bytes.toString('utf8'));
  };
  const sourceManifest = read(path.join(source, 'manifest.json'));
  const frozen = read(`${joint}/frozen-candidates.json`);
  assert.equal(inputHashes[`${joint}/frozen-candidates.json`], '496203376a39a4ff84e00171cb7c67d4830be3a603e1854b20d4aca2a83622bd');
  const audit = read(`${joint}/audit-set.json`);
  const training = read(`${joint}/training.json`);
  assert.equal(inputHashes[`${joint}/training.json`], frozen.trainingSha256);
  assert.equal(inputHashes[`${joint}/audit-set.json`], '55085eabb0413e6ad96ddb69bf3be1132ceaad40331f84fa516f5380ec339df8');
  inputHashes[datasetFile] = sha(fs.readFileSync(datasetFile));
  assert.equal(inputHashes[datasetFile], 'f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30');
  assert.equal(sourceManifest.datasetSha256, inputHashes[datasetFile]);
  assert.equal(sourceManifest.from, FROM);
  assert.equal(sourceManifest.through, THROUGH);
  assert.equal(frozen.models.final.boundary.testFrom, FROM);
  assert.equal(frozen.models.final.boundary.testThrough, THROUGH);
  for (const request of sourceManifest.requests) {
    if (!request.file) continue;
    const file = path.join(source, request.file);
    inputHashes[file] = sha(fs.readFileSync(file));
    assert.equal(inputHashes[file], request.sha256, `Source response changed: ${file}`);
  }
  const models = ['V43', 'V44'].map(label => {
    const matches = WEIGHT_PRESETS.filter(p => p.name.startsWith(`${label} `));
    assert.equal(matches.length, 1);
    const preset = matches[0];
    assert.deepEqual(preset.postPositionCurves, getDefaultPostPositionCurves());
    return { label, name: preset.name, weights: preset.weights, postPositionCurves: preset.postPositionCurves! };
  });
  assert.deepEqual(models[0].weights, DEFAULT_WEIGHTS);
  assert.deepEqual(models[0].weights, frozen.manifest.weights);
  assert.deepEqual(models[1].weights, frozen.models.final.weights);
  const dataset = loadDataset(datasetFile, { primeDriverRatings: false });
  const sources = new Map(dataset.flatMap(d => d.races.map(r => [r.raceId, r] as const)));
  assert.equal(sources.size, dataset.reduce((n, d) => n + d.races.length, 0));
  const before = dataset.filter(d => d.date < FROM);
  assert(before.every(d => d.date < FROM));
  const ratings = computeDriverRatings(before);
  saveDriverRatings(ratings);
  const compiled = new Map<string, JointRace>(freezeDrivers(audit.races, training.snapshots[FROM]).map(r => [r.raceId, r]));
  const cards: CouponCard[] = sourceManifest.games;
  assert.equal(new Set(cards.map(c => c.gameId)).size, cards.length);
  const eligible: CouponCard[] = [];
  const exclusions: Array<{ gameId: string; reasons: string[] }> = [];
  const settlements = new Map<string, string[]>();
  const adjudications: Array<{ gameId: string; raceId: string; storedWinners: string[]; settlementWinners: string[] }> = [];
  for (const card of cards) {
    assert(card.date >= FROM && card.date <= THROUGH);
    const request = sourceManifest.requests.find((r: any) => r.file === card.gameFile);
    assert.equal(request?.status, 200);
    assert(request.url.endsWith(`/games/${card.gameId}`));
    const calendar = read(path.join(source, card.calendarFile));
    const candidates = (calendar.games?.[card.gameType] ?? []).filter((g: any) => g.id === card.gameId);
    assert.equal(candidates.length, 1, 'Game absent from source calendar');
    assert.deepEqual(candidates[0].races, card.raceIds);
    const game = read(path.join(source, card.gameFile));
    const reasons = validateCardSource(card, game, sources);
    if (reasons.length) exclusions.push({ gameId: card.gameId, reasons });
    else {
      eligible.push(card);
      for (const raw of game.races) {
        const race = sources.get(raw.id)!;
        const winners = settlementWinnerKeys(race, raw, card.gameType);
        settlements.set(raw.id, winners);
        const stored = [...race.actualResults].filter(([, value]) => value.position === 1).map(([key]) => key);
        if (JSON.stringify([...stored].sort()) !== JSON.stringify([...winners].sort())) {
          adjudications.push({ gameId: card.gameId, raceId: raw.id, storedWinners: stored, settlementWinners: winners });
        }
      }
    }
  }
  const includedIds = new Set(eligible.flatMap(c => c.raceIds));
  assert(eligible.length > 0);
  assert.equal(includedIds.size, eligible.reduce((n, c) => n + c.raceIds.length, 0), 'Overlapping cards in this cohort');
  const codeFiles = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'scripts', 'package-lock.json',
    'docs/coupon-audit-protocol-2026-09-15.md'], { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean);
  const sourceSha256 = Object.fromEntries([...new Set(codeFiles)].map(file => [file, sha(fs.readFileSync(file))]));
  fs.mkdirSync(out, { recursive: true });
  const write = (name: string, data: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  const manifest = { schema: 1, createdAt: new Date().toISOString(), from: FROM, through: THROUGH,
    source, inputHashes, sourceSha256, models, budgetKr, rowCostKr: ROW_COST_KR, temperature: COUPON_TEMPERATURE, spikMaxOdds: SPIK_MAX_ODDS,
    driverTrainingDates: before.length, driverTrainingThrough: before.map(d => d.date).sort().at(-1), drivers: ratings.size,
    eligible, exclusions, adjudications, unmatched: sourceManifest.unmatched, node: process.version,
    policy: 'legacy-greedy-2026-09-15',
    interpretation: 'Frozen legacy policy, no longer the app policy. Reused historical closing-price audit with final scratches; not prospective performance or ROI.' };
  write('manifest.json', manifest);
  const records: any[] = [];
  let pipelineRuns = 0;
  let parityScores = 0;
  let legacyPlanChecks = 0;
  for (const [index, card] of eligible.entries()) {
    for (const model of models) {
      const results: V75RaceResult[] = [];
      const legs: CouponLeg[] = [];
      for (const id of card.raceIds) {
        const race = sources.get(id)!;
        const result = await RaceResultProcessor.processRaceResult(race.raceData, race.rawKmTimes, model.weights, undefined, model.postPositionCurves);
        pipelineRuns++;
        assert(result.analysisComplete, `Incomplete prediction: ${model.label}/${id}`);
        const sorted = sortByPrediction(result.horses);
        const active = race.raceData.horses.filter(h => h.scratched !== true);
        assert.deepEqual(sorted.map(horseResultKey).sort(), active.map(h => h.horseKey).sort(), 'Prediction field changed');
        const cached = compiled.get(id);
        assert(cached, `Race absent from previous audit: ${id}`);
        const vector = JOINT_KEYS.map(k => model.weights[k] ?? 0);
        const probabilities = calibrateWinProbabilities(sorted.map(rankingScoreSeconds), COUPON_TEMPERATURE);
        const horses = sorted.map((horse, i) => {
          const key = horseResultKey(horse);
          const input = active.find(h => h.horseKey === key)!;
          assert.equal(horse.liveOdds, input.liveOdds, 'Odds dropped in production pipeline');
          assertParity(cached.horses.find(h => h.key === key)!, horse, vector);
          parityScores++;
          return { key, startNumber: horse.startNumber ?? horse.postPosition, odds: horse.liveOdds!,
            probability: probabilities[i], scoreSeconds: rankingScoreSeconds(horse) };
        });
        legs.push({ raceId: id, winner: cached.winner, settlementWinners: settlements.get(id)!, horses });
        results.push(result);
      }
      const record = scoreCoupon(card, legs, budgetKr);
      const legacyPlan = coveragePlan(results, budgetKr);
      assert.deepEqual(card.raceIds.map(id => legacyPlan.get(id)), record.counts, 'Legacy policy mismatch');
      legacyPlanChecks++;
      records.push({ label: model.label, ...record });
    }
    records.push({ label: 'ODDS', ...scoreCoupon(card, card.raceIds.map(id => oddsLeg(sources.get(id)!, settlements.get(id)!)), budgetKr) });
    if ((index + 1) % 10 === 0 || index === eligible.length - 1) console.log(`Verified ${index + 1}/${eligible.length} real cards`);
  }
  for (const [file, hash] of Object.entries(inputHashes)) assert.equal(sha(fs.readFileSync(file)), hash, `Input changed during run: ${file}`);
  for (const [file, hash] of Object.entries(sourceSha256)) assert.equal(sha(fs.readFileSync(file)), hash, `Source changed during run: ${file}`);
  const predictions = records.map(r => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(path.join(out, 'predictions.jsonl'), predictions, { flag: 'wx' });
  const verification = { completedAt: new Date().toISOString(), manifestSha256: sha(fs.readFileSync(path.join(out, 'manifest.json'))),
    predictionsSha256: sha(predictions), cards: eligible.length, races: includedIds.size, records: records.length,
    pipelineRuns, parityScores, legacyPlanChecks, exclusions: exclusions.length };
  write('verification.json', verification);
  console.log(JSON.stringify(verification, null, 2));
}

main().catch(error => { console.error(error); process.exitCode = 1; });
