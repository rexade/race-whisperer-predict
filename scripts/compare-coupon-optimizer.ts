import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { allocateCouponCoverage, buildCouponPlan, type CouponOptions } from '../src/components/v75/utils/couponPlan';
import { allocateCouponCoverage as legacyCoverage } from './legacy-coupon-policy';
import type { scoreCoupon } from './coupon-audit-data';
import type { V75RaceResult } from '../src/components/v75/types/raceResultTypes';

type FrozenCoupon = ReturnType<typeof scoreCoupon> & { label: 'V43' | 'V44' | 'ODDS' };
const source = 'reports/coupon-audit-2026-09-15/final/predictions.jsonl';
const expectedHash = '0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c';
const sha = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');
const args = process.argv.slice(2);
assert(args.length === 2 && args[0] === '--out', 'Usage: tsx scripts/compare-coupon-optimizer.ts --out NEW_DIRECTORY');
const out = path.resolve(args[1]);
assert(!fs.existsSync(out), 'Output directory must not already exist');
const bytes = fs.readFileSync(source);
assert.equal(sha(bytes), expectedHash, 'Frozen predictions changed');
const frozen: FrozenCoupon[] = bytes.toString('utf8').trim().split(/\r?\n/).map(line => JSON.parse(line));
assert.equal(frozen.length, 231);
assert.equal(new Set(frozen.map(r => `${r.label}/${r.gameId}`)).size, 231);
const inputs = [source, 'docs/coupon-optimizer-protocol-2026-09-16.md',
  'scripts/compare-coupon-optimizer.ts', 'scripts/legacy-coupon-policy.ts',
  'src/services/analysis/ticketBudget.ts', 'src/components/v75/utils/couponPlan.ts',
  'src/components/v75/utils/raceRanking.ts', 'src/components/v75/components/CouponSummary.tsx',
  'src/components/v75/components/V75Results.tsx'];
const hashes = Object.fromEntries(inputs.map(file => [file, sha(fs.readFileSync(file))]));
fs.mkdirSync(out, { recursive: true });
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
write('manifest.json', { createdAt: new Date().toISOString(), hashes, budgetKr: 250,
  objective: 'Maximize independent-leg prefix coverage at fixed probabilities; no fitting.',
  caveat: 'Reused historical closing-price cards; not prospective performance, calibrated live probability or ROI. Half stake is hypothetical.' });

function score(record: FrozenCoupon, policy: string, counts: number[], stake: number) {
  assert.equal(counts.length, record.legs.length);
  const rows = counts.reduce((a, b) => a * b, 1);
  const costKr = rows * Math.round(50 * stake) / 100;
  assert(costKr <= 250 && rows > 0);
  const legs = record.legs.map((leg, i) => {
    assert(Number.isSafeInteger(counts[i]) && counts[i] >= 1 && counts[i] <= leg.horses.length);
    const selected = leg.horses.slice(0, counts[i]);
    return { raceId: leg.raceId, selected: selected.map(h => h.key), numbers: selected.map(h => h.startNumber),
      covered: leg.settlementWinners.some(key => selected.some(h => h.key === key)),
      probability: selected.reduce((sum, h) => sum + h.probability, 0) };
  });
  const missed = legs.filter(l => !l.covered).length;
  return { label: record.label, gameId: record.gameId, gameType: record.gameType, date: record.date,
    policy, stake, counts, rows, costKr, missed, allCorrect: missed === 0,
    predictedAllCorrect: legs.reduce((p, leg) => p * leg.probability, 1), legs,
    changedFromLegacy: counts.some((n, i) => n !== record.counts[i]) };
}

// Rehydrate only frozen scores/order; no labels or results enter the app planner.
function appRaces(record: FrozenCoupon): V75RaceResult[] {
  return record.legs.map((leg, i) => ({ raceId: leg.raceId, raceNumber: i + 1, analysisComplete: true,
    horses: leg.horses.map((h, n) => {
      assert(Number.isFinite(h.scoreSeconds));
      return { horseKey: h.key, startNumber: h.startNumber, postPosition: h.startNumber, liveOdds: h.odds,
        confidence: leg.horses.length - n,
        modernNormalizedResult: { modernNormalizedTime: { minutes: 0, seconds: h.scoreSeconds, tenths: 0 } } };
    }) })) as V75RaceResult[];
}

const records: ReturnType<typeof score>[] = [];
let appChecks = 0;
for (const record of frozen) {
  assert.equal(record.budgetKr, 250);
  assert.equal(record.legs.length, record.gameType === 'V85' ? 8 : 7);
  const legs = record.legs.map(l => ({ probabilities: l.horses.map(h => h.probability), topOdds: l.horses[0].odds }));
  assert.deepEqual(legacyCoverage(legs, 250), record.counts, 'Legacy replay changed');
  const old = score(record, 'legacy-full-restricted', record.counts, 1);
  assert.equal(old.allCorrect, record.allCorrect);
  assert.equal(old.predictedAllCorrect, record.predictedAllCorrect);
  assert.deepEqual(old.legs.map(l => l.selected), record.legs.map(l => l.selected));
  records.push(old);
  const variants: { policy: string; options: CouponOptions }[] = [
    { policy: 'exact-full-restricted', options: { restrictSingles: true } },
    { policy: 'exact-full-free', options: {} },
    ...(record.gameType === 'V85' ? [{ policy: 'exact-half-free', options: { stake: 0.5 as const } }] : []),
  ];
  let previousProbability = old.predictedAllCorrect;
  for (const { policy, options } of variants) {
    const settings = { ...options, gameType: record.gameType, budgetKr: 250 };
    const counts = allocateCouponCoverage(legs, settings);
    const result = score(record, policy, counts, settings.stake ?? 1);
    assert(result.predictedAllCorrect >= previousProbability - 1e-12, 'Objective regressed');
    previousProbability = result.predictedAllCorrect;
    if (record.label !== 'ODDS') {
      const app = buildCouponPlan(appRaces(record), settings);
      assert.equal(app.status, 'ready');
      if (app.status !== 'ready') throw Error('App did not return a coupon');
      assert.deepEqual(app.counts, counts, 'App counts mismatch');
      assert.deepEqual(app.selections.map(l => l.numbers), result.legs.map(l => l.numbers), 'App selections mismatch');
      assert.equal(app.costKr, result.costKr);
      assert(Math.abs(app.predictedAllCorrect - result.predictedAllCorrect) < 1e-12);
      appChecks++;
    }
    records.push(result);
  }
}
const groups = new Map<string, typeof records>();
for (const record of records) {
  const key = `${record.gameType}/${record.label}/${record.policy}`;
  groups.set(key, [...(groups.get(key) ?? []), record]);
}
const summary = [...groups.entries()].map(([key, group]) => {
  const [gameType, label, policy] = key.split('/');
  const baseline = records.filter(r => r.gameType === gameType && r.label === label && r.policy === 'legacy-full-restricted');
  const baseById = new Map(baseline.map(r => [r.gameId, r]));
  return { gameType, label, policy, cards: group.length,
    actualFull: group.filter(r => r.allCorrect).length,
    newOnlyFull: group.filter(r => r.allCorrect && !baseById.get(r.gameId)!.allCorrect).length,
    legacyOnlyFull: group.filter(r => !r.allCorrect && baseById.get(r.gameId)!.allCorrect).length,
    meanEstimatedFull: group.reduce((sum, r) => sum + r.predictedAllCorrect, 0) / group.length,
    meanCostKr: group.reduce((sum, r) => sum + r.costKr, 0) / group.length,
    changedCards: group.filter(r => r.changedFromLegacy).length,
    estimatedBetterCards: group.filter(r => r.predictedAllCorrect > baseById.get(r.gameId)!.predictedAllCorrect + 1e-12).length,
    misses: Array.from({ length: group[0].counts.length + 1 }, (_, n) => group.filter(r => r.missed === n).length) };
});
for (const [file, hash] of Object.entries(hashes)) assert.equal(sha(fs.readFileSync(file)), hash, `Input changed: ${file}`);
const predictions = records.map(r => JSON.stringify(r)).join('\n') + '\n';
fs.writeFileSync(path.join(out, 'predictions.jsonl'), predictions, { flag: 'wx' });
write('summary.json', summary);
write('verification.json', { originalCoupons: frozen.length, legacyReplays: frozen.length, appChecks,
  newComparisons: records.length - frozen.length, predictionsSha256: sha(predictions), inputHashesVerified: true });
const report = ['# Coupon optimizer comparison', '',
  '250 SEK ceiling. All frozen cards included, rankings and probabilities unchanged.',
  'Observed results below reuse historical closing-price data. They are not live validation or ROI.', '',
  '| Game | Model | Policy | Cards | Observed full | Mean estimated full | Mean cost | New-only / old-only full |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
  ...summary.map(s => `| ${s.gameType} | ${s.label} | ${s.policy} | ${s.cards} | ${s.actualFull} | ${(s.meanEstimatedFull * 100).toFixed(3)}% | ${s.meanCostKr.toFixed(2)} | ${s.newOnlyFull} / ${s.legacyOnlyFull} |`), '',
  'Exactness is conditional on the supplied probabilities, fixed ranking prefixes and independent legs.',
  'No weights or calibration were changed. A larger estimated probability does not establish a real-world gain.',
  'Reduced stake also reduces payout share; this report does not measure payout. Defaults were not selected from these outcomes.', ''].join('\n');
fs.writeFileSync(path.join(out, 'report.md'), report, { flag: 'wx' });
console.log(JSON.stringify({ appChecks, summary: summary.filter(s => s.label === 'V44') }, null, 2));
