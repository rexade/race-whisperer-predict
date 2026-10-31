import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { COMMENT_COEFFICIENTS, COMMENT_RATING_DIMENSIONS, parseCommentTips, rankCommentRace, type ExpertRank,
  type CommentRatings } from '../src/services/commentModel';

interface Row { raceId: string; horses: Array<{ key: string; startNumber: number; name: string; winner: boolean;
  v44Rank: number; features: { logMarket: number }; commentId: string | null; expert: ExpertRank | null;
  commentFeatures: Record<string, number> }> }
const { values } = parseArgs({ options: { report: { type: 'string' }, out: { type: 'string' } } });
if (!values.report || !values.out) throw new Error('Use --report ORIGINAL_REPORT_ROOT --out NEW_VERIFICATION_FILE');
const root = values.report;
const read = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = (file: string) => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const frozen = read<{ selected: { ODDS_rank_text: { model: { names: string[]; coefficients: number[] } } } }>(path.join(root, 'model/frozen-model.json'));
const spec = frozen.selected.ODDS_rank_text.model;
assert.deepEqual(Object.keys(COMMENT_COEFFICIENTS), spec.names);
assert.deepEqual(Object.values(COMMENT_COEFFICIENTS), spec.coefficients);
const rows = read<Row[]>(path.join(root, 'model/test.json'));
const prior = read<{ ODDS_rank_text: Array<{ raceId: string; pick: string; probabilities: Record<string, number> }> }>(
  path.join(root, 'model/evaluation-predictions.json')).ODDS_rank_text;
let probabilities = 0, wins = 0;
for (const [i, row] of rows.entries()) {
  assert.equal(prior[i].raceId, row.raceId);
  const result = rankCommentRace(row.horses.map(h => ({ startNumber: h.startNumber, name: h.name,
    odds: Math.exp(-h.features.logMarket), hasComment: Boolean(h.commentFeatures.has_comment),
    ratings: h.commentFeatures.has_comment ? Object.fromEntries(COMMENT_RATING_DIMENSIONS.map(k => [k, h.commentFeatures[k]])) as CommentRatings : null,
    expert: h.expert, tieBreakRank: h.v44Rank })));
  assert.equal(String(result.horses[0].startNumber), prior[i].pick);
  wins += Number(row.horses.find(h => h.startNumber === result.horses[0].startNumber)!.winner);
  for (const h of result.horses) {
    assert(Math.abs(h.probability - prior[i].probabilities[String(h.startNumber)]) < 1e-12);
    probabilities++;
  }
}
// Check the published parser against every previously captured field, too.
const sm = read<{ sources: Array<{ bodyFile: string; status: number }> }>(path.join(root, 'sources/manifest.json'));
let sourceFields = 0;
for (const split of ['train', 'validation', 'test', 'live']) {
  for (const row of read<Row[]>(path.join(root, 'sources', `${split}.json`))) {
    const entry = sm.sources.find(s => path.basename(s.bodyFile) === `${row.raceId}-tips-comments.json`)!;
    const source = entry.status === 200 ? read(path.join(root, 'sources', entry.bodyFile)) : {};
    const parsed = parseCommentTips(source, row.horses.map(h => h.startNumber));
    for (const h of row.horses) {
      assert.deepEqual(parsed.expert.get(h.startNumber) ?? null, h.expert);
      const text = parsed.comments.get(h.startNumber);
      assert.equal(text === undefined ? null : createHash('sha256').update(text).digest('hex'), h.commentId);
    }
    sourceFields++;
  }
}
assert.equal(rows.length, 222); assert.equal(wins, 90);
const output = { races: rows.length, wins, probabilities, sourceFields, fittedParameters: false, apiCalls: 0,
  frozenResearchHash: hash(path.join(root, 'model/frozen-model.json')),
  publishedModelHash: hash('models/comment-winner-2026-10-31.json'),
  codeHash: hash('src/services/commentModel.ts') };
fs.mkdirSync(path.dirname(values.out), { recursive: true });
fs.writeFileSync(values.out, JSON.stringify(output, null, 2), { flag: 'wx' });
console.log(JSON.stringify(output, null, 2));
