import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { allocateCouponCoverage } from '../src/components/v75/utils/couponPlan';
import { exactPairedP, horseGroups, reducedRows, scoreReducedRows } from './abc-coupon-data';
import type { scoreCoupon } from './coupon-audit-data';

type Card = ReturnType<typeof scoreCoupon> & { label: string };
const out = process.argv[2];
assert(out && !fs.existsSync(out), 'Usage: tsx scripts/evaluate-abc-coupons.ts NEW_OUTPUT_DIRECTORY');
const source = 'reports/coupon-audit-2026-09-15/final/predictions.jsonl';
const baselineSource = 'reports/coupon-optimizer-2026-09-16/final/predictions.jsonl';
const sha = (file: string) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
assert.equal(sha(source), '0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c');
assert.equal(sha(baselineSource), '9a8ba6dc5aa306e3a1a948416c46d054d419dd7b96ebd009a054f68f78063eff');
const hashes = Object.fromEntries([source, baselineSource, 'scripts/abc-coupon-data.ts', 'scripts/evaluate-abc-coupons.ts',
  'docs/abc-coupon-protocol-2026-09-17.md', 'src/components/v75/utils/couponPlan.ts',
  'src/services/analysis/ticketBudget.ts'].map(file => [file, sha(file)]));
const cards: Card[] = fs.readFileSync(source, 'utf8').trim().split(/\r?\n/).map(s => JSON.parse(s)).filter(r => r.label === 'V44');
const baselines = fs.readFileSync(baselineSource, 'utf8').trim().split(/\r?\n/).map(s => JSON.parse(s))
  .filter(r => r.label === 'V44' && r.policy === 'exact-full-free');
assert.equal(cards.length, 77);
assert.equal(baselines.length, 77);
assert.equal(new Set(cards.map(r => r.gameId)).size, 77);
fs.mkdirSync(out, { recursive: true });
const write = (file: string, value: unknown) => fs.writeFileSync(path.join(out, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const results = cards.map(card => {
  assert.equal(card.budgetKr, 250);
  assert.equal(card.legs.length, card.gameType === 'V85' ? 8 : 7);
  const probabilities = card.legs.map(l => l.horses.map(h => h.probability));
  const groups = probabilities.map(horseGroups);
  const counts = allocateCouponCoverage(card.legs.map(l => ({ probabilities: l.horses.map(h => h.probability), topOdds: l.horses[0].odds })),
    { budgetKr: 250, gameType: card.gameType });
  const frozen = baselines.find(r => r.gameId === card.gameId);
  assert(frozen);
  assert.deepEqual(counts, frozen.counts);
  assert.deepEqual(card.legs.map((l, i) => l.horses.slice(0, counts[i]).map(h => h.key)), frozen.legs.map((l: { selected: string[] }) => l.selected));

  // Only normalized probabilities reach the reduced planners; score after both tickets exist.
  const abc = reducedRows(probabilities, 500, 1);
  const unrestricted = reducedRows(probabilities, 500, card.legs.length);
  const winningIndices = card.legs.map(l => {
    assert.equal(new Set(l.horses.map(h => h.key)).size, l.horses.length);
    const indices = l.settlementWinners.map(key => l.horses.findIndex(h => h.key === key));
    assert(indices.length && indices.every(n => n >= 0));
    return indices;
  });
  const baseAll = winningIndices.every((w, i) => w.some(n => n < counts[i]));
  assert.equal(baseAll, frozen.allCorrect);
  const baseProbability = probabilities.reduce((p, leg, i) => p * leg.slice(0, counts[i]).reduce((a, b) => a + b, 0), 1);
  assert(Math.abs(baseProbability - frozen.predictedAllCorrect) < 1e-12);
  const baseline = { policy: 'prefix', allCorrect: baseAll, rows: counts.reduce((a, b) => a * b, 1),
    predictedAllCorrect: baseProbability, coveredLegs: winningIndices.filter((w, i) => w.some(n => n < counts[i])).length,
    unionOnly: false, counts, costKr: frozen.costKr };
  const candidates = [{ policy: 'abc-max-one-c', ticket: abc }, { policy: 'unrestricted-top500', ticket: unrestricted }].map(({ policy, ticket }) => {
    assert(ticket.length <= 500 && new Set(ticket.map(r => r.picks.join(','))).size === ticket.length);
    const scored = scoreReducedRows(ticket, winningIndices);
    return { policy, rows: ticket.length, costKr: ticket.length * 0.5, ...scored, ticket };
  });
  assert(candidates[1].predictedAllCorrect >= baseline.predictedAllCorrect - 1e-12);
  assert(candidates[1].predictedAllCorrect >= candidates[0].predictedAllCorrect - 1e-12);
  return { gameId: card.gameId, gameType: card.gameType, date: card.date,
    legs: card.legs.map((l, i) => ({ raceId: l.raceId, horses: l.horses.map((h, n) => ({ key: h.key, number: h.startNumber,
      probability: h.probability, group: groups[i][n] })), winningIndices: winningIndices[i] })), baseline, candidates };
});
const summary = ['V85', 'V75'].flatMap(gameType => {
  const group = results.filter(r => r.gameType === gameType);
  return ['prefix', 'abc-max-one-c', 'unrestricted-top500'].map(policy => {
    const pairs = group.map(r => ({ base: r.baseline, candidate: policy === 'prefix' ? r.baseline : r.candidates.find(c => c.policy === policy)! }));
    const newOnly = pairs.filter(p => p.candidate.allCorrect && !p.base.allCorrect).length;
    const baseOnly = pairs.filter(p => !p.candidate.allCorrect && p.base.allCorrect).length;
    return { gameType, policy, cards: group.length, full: pairs.filter(p => p.candidate.allCorrect).length,
      newOnly, baseOnly, exactPairedP: exactPairedP(newOnly, baseOnly),
      coveredLegs: pairs.reduce((s, p) => s + p.candidate.coveredLegs, 0),
      unionOnlyCards: pairs.filter(p => p.candidate.unionOnly).length,
      meanCostKr: pairs.reduce((s, p) => s + p.candidate.costKr, 0) / pairs.length,
      meanEstimatedFull: pairs.reduce((s, p) => s + p.candidate.predictedAllCorrect, 0) / pairs.length,
      fullDates: group.filter((_, i) => pairs[i].candidate.allCorrect).map(r => r.date) };
  });
});
for (const [file, hash] of Object.entries(hashes)) assert.equal(sha(file), hash);
write('manifest.json', { hashes, baselineReplays: results.length, budgetKr: 250, maxRows: 500,
  primary: 'abc-max-one-c', thresholds: { A: 0.65, B: 0.25 }, productionChanged: false,
  caveat: 'Reused historical probabilities, independent-leg objective, not live validation or ROI.' });
write('summary.json', summary);
fs.writeFileSync(path.join(out, 'predictions.jsonl'), results.map(r => JSON.stringify(r)).join('\n') + '\n', { flag: 'wx' });
console.log(JSON.stringify(summary, null, 2));
