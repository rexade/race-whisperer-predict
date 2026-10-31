import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { commentRequest, parseCommentResponse, COMMENT_MODEL, COMMENT_VERSION, type RatedComment } from './comment-ratings';

const { values } = parseArgs({ options: { input: { type: 'string' }, out: { type: 'string' },
  ids: { type: 'string' }, name: { type: 'string', default: 'ratings' } } });
if (!values.input || !values.out) throw new Error('Use --input comments.json --out DIRECTORY [--ids IDS.json --name audit]');
assert(/^[a-zA-Z0-9_-]+$/.test(values.name!));
const root = values.out, input = values.input;
const key = process.env.TYPESAFE_API_KEY;
if (!key) throw new Error('Explicitly load server-side TYPESAFE_API_KEY from .env.local.');
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2), { flag: 'wx' });
};
const all: RatedComment[] = read(input);
assert(all.length <= 7500 && all.length === new Set(all.map(c => c.id)).size, 'Invalid comment cohort');
const ids: string[] | null = values.ids ? read(values.ids) : null;
assert(!ids || ids.every(id => all.some(c => c.id === id)), 'Unknown requested comment');
const comments = ids ? all.filter(c => ids.includes(c.id)) : all;
const identity = { version: COMMENT_VERSION, model: COMMENT_MODEL, inputHash: sha(fs.readFileSync(input)),
  featureCodeHash: sha(fs.readFileSync(new URL('./comment-ratings.ts', import.meta.url))),
  runnerCodeHash: sha(fs.readFileSync(new URL(import.meta.url))),
  protocolHash: sha(fs.readFileSync('docs/comment-signal-protocol-2026-10-31.md')), maxCommentRequests: 7500 };
const frozen = path.join(root, 'frozen-ratings.json');
if (fs.existsSync(frozen)) assert.deepEqual(read(frozen), identity); else write(frozen, identity);
const output = path.join(root, `${values.name}.json`);
assert(!fs.existsSync(output), 'Saved output already exists');
const records: unknown[] = Array(comments.length);
let next = 0, completed = 0, newCalls = 0, reused = 0;
async function worker() {
  while (next < comments.length) {
    const index = next++, comment = comments[index];
    assert.equal(sha(comment.text), comment.textHash);
    const request = commentRequest(comment), requestHash = sha(JSON.stringify(request));
    const answerFile = path.join(root, 'answers', `${comment.id}.json`);
    let saved;
    if (fs.existsSync(answerFile)) { saved = read(answerFile); assert.equal(saved.requestHash, requestHash); reused++; }
    else {
      const started = performance.now();
      let raw: unknown;
      for (let attempt = 1; attempt <= 4; attempt++) {
        let response: Response;
        try {
          response = await fetch('https://api.typesafe.ai/v1/systemone', {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(request),
          });
        } catch {
          if (attempt === 4) throw new Error('TypeSafe transport failed; saved answers can be resumed.');
          await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** (attempt - 1))); continue;
        }
        if (!response.ok) {
          if ((response.status === 429 || response.status >= 500) && attempt < 4) {
            const retry = Number(response.headers.get('retry-after'));
            await new Promise(resolve => setTimeout(resolve, Math.min(15_000, Number.isFinite(retry) && retry > 0 ? retry * 1000 : 1000 * 2 ** (attempt - 1)))); continue;
          }
          throw new Error(`TypeSafe comment HTTP ${response.status}`);
        }
        raw = await response.json().catch(() => ({ invalidJson: true })); newCalls++; break;
      }
      saved = { request, requestHash, response: raw, receivedAt: new Date().toISOString(),
        latencyMs: Math.round(performance.now() - started), commentId: comment.id };
      write(answerFile, saved);
    }
    let features = null, error = null;
    try { features = parseCommentResponse(saved.response); }
    catch { error = 'Invalid first response; retained without semantic reroll.'; }
    records[index] = { commentId: comment.id, features, error, receivedAt: saved.receivedAt,
      answerHash: sha(fs.readFileSync(answerFile)), usage: saved.response.usage, latencyMs: saved.latencyMs };
    completed++;
    if (completed % 200 === 0 || completed === comments.length) console.log(`Rated ${completed}/${comments.length}: ${newCalls} new, ${reused} reused`);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);
write(output, { version: COMMENT_VERSION, model: COMMENT_MODEL, inputHash: identity.inputHash,
  frozenHash: sha(fs.readFileSync(frozen)), completedAt: new Date().toISOString(), newCalls, reused, records });
console.log(JSON.stringify({ completed, newCalls, reused, invalid: records.filter(r => (r as { error: unknown }).error).length, output }));
