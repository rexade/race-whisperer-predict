import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { commentRequest, parseCommentResponse, COMMENT_MODEL, COMMENT_VERSION } from '../scripts/comment-ratings';
import { parseCommentTips, rankCommentRace, type CommentRatings } from '../src/services/commentModel';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const sourceBase = 'https://www.atg.se/services/racinginfo/v1/api';
const commentBase = 'https://horse-betting-info.prod.c1.atg.cloud/api-public/v0';
const gameSchema = z.object({ id: z.string(), status: z.literal('bettable'), races: z.array(z.object({
  id: z.string().regex(/^\d{4}-\d{2}-\d{2}_\d+_\d+$/), status: z.literal('upcoming'), startTime: z.string(),
  starts: z.array(z.object({ number: z.number().int().positive(), scratched: z.boolean().optional(),
    horse: z.object({ id: z.number().int().nullish(), name: z.string().min(1) }),
    pools: z.object({ vinnare: z.object({ odds: z.number().finite().min(0) }).optional(),
      win: z.object({ odds: z.number().finite().min(0) }).optional() }).optional(),
  })).min(2),
})).length(8) });
export type CommentGame = z.infer<typeof gameSchema>;

/** Offset-free ATG timestamps are Stockholm wall times, independent of server timezone. */
export function futureCommentStart(start: string, now: Date): boolean {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(start))
    return Number.isFinite(Date.parse(start)) && Date.parse(start) > now.getTime();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(start) || !Number.isFinite(Date.parse(`${start}Z`))
    || new Date(`${start}Z`).toISOString().slice(0, 19) !== start) return false;
  const parts = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const p = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return start > `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
}

function validateGame(raw: unknown, id: string, now: Date) {
  const game = gameSchema.parse(raw);
  assert(game.id === id && /^V85_\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(id), 'Only the evaluated V85 game type is supported');
  assert(new Set(game.races.map(r => r.id)).size === 8, 'Duplicate race');
  for (const race of game.races) {
    assert(futureCommentStart(race.startTime, now), 'Prediction deadline has passed');
    assert(new Set(race.starts.map(h => h.number)).size === race.starts.length, 'Duplicate starter');
    const active = race.starts.filter(h => !h.scratched);
    assert(active.length >= 2 && active.every(h => (h.pools?.vinnare?.odds ?? h.pools?.win?.odds ?? 0) >= 100),
      'Every active horse must have win odds');
  }
  return game;
}

const signature = (game: CommentGame) => JSON.stringify(game.races.map(r => ({ id: r.id, starts: r.starts
  .filter(h => !h.scratched).map(h => [h.number, h.horse.id ?? null, h.horse.name.normalize('NFC').trim()])
  .sort((a, b) => Number(a[0]) - Number(b[0])) })));
export interface CommentPredictionOptions {
  cacheDirectory: string; key?: string; fetcher?: typeof fetch; now?: () => Date; cacheOnly?: boolean;
}

export async function rateCachedComment(text: string, options: CommentPredictionOptions): Promise<CommentRatings> {
  const id = sha(text), request = commentRequest({ id, text, textHash: id });
  const requestHash = sha(JSON.stringify(request)), file = path.join(options.cacheDirectory, `${id}.json`);
  const cached = async () => {
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert(saved.requestHash === requestHash, 'Cached comment uses different rating criteria; choose a separate cache');
    return parseCommentResponse(saved.response);
  };
  try { return await cached(); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (options.cacheOnly) throw new Error('A comment is absent from the read-only rating cache');
  const key = options.key ?? process.env.TYPESAFE_API_KEY;
  if (!key) throw new Error('Load server-side TYPESAFE_API_KEY explicitly from .env.local for new comments');
  const fetcher = options.fetcher ?? fetch;
  let raw: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    let response: Response;
    try {
      response = await fetcher('https://api.typesafe.ai/v1/systemone', { method: 'POST', redirect: 'error',
        signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(request) });
    } catch {
      if (attempt === 3) throw new Error('TypeSafe transport failed');
      await new Promise(resolve => setTimeout(resolve, 1000 * 2 ** attempt)); continue;
    }
    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt < 3) {
        const retry = Number(response.headers.get('retry-after'));
        await new Promise(resolve => setTimeout(resolve, Math.min(15_000, retry > 0 ? retry * 1000 : 1000 * 2 ** attempt))); continue;
      }
      throw new Error(`TypeSafe comment HTTP ${response.status}`);
    }
    raw = await response.json().catch(() => ({ invalidJson: true })); break;
  }
  await fs.mkdir(options.cacheDirectory, { recursive: true });
  try {
    await fs.writeFile(file, JSON.stringify({ request, requestHash, response: raw, commentId: id,
      receivedAt: (options.now?.() ?? new Date()).toISOString() }, null, 2), { flag: 'wx' });
  } catch (error) { if ((error as NodeJS.ErrnoException).code === 'EEXIST') return cached(); throw error; }
  // The first response is preserved even if structurally invalid; it is never rerolled.
  return parseCommentResponse(raw);
}

export async function predictCommentCard(gameId: string, options: CommentPredictionOptions) {
  assert(/^V85_\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(gameId), 'Use a V85 game ID');
  const fetcher = options.fetcher ?? fetch, now = options.now ?? (() => new Date());
  const sources: Array<{ url: string; fetchedAt: string; sha256: string; data: unknown; status: number }> = [];
  const source = async (url: string, allowMissing = false) => {
    const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(25_000), cache: 'no-store' });
    if (!response.ok && !(allowMissing && response.status === 404)) throw new Error(`ATG source HTTP ${response.status}`);
    const body = await response.text(), data: unknown = response.status === 404 ? {} : JSON.parse(body);
    sources.push({ url, fetchedAt: now().toISOString(), sha256: sha(body), data, status: response.status });
    return data;
  };
  const before = validateGame(await source(`${sourceBase}/games/${gameId}`), gameId, now());
  const capturedAt = now().toISOString();
  const tips = await Promise.all(before.races.map(async race => ({ race,
    tips: parseCommentTips(await source(`${commentBase}/races/${race.id}/tips-comments`, true),
      race.starts.filter(h => !h.scratched).map(h => h.number)) })));
  const texts = [...new Set(tips.flatMap(item => [...item.tips.comments.values()]))];
  const ratings = new Map<string, CommentRatings>();
  let next = 0;
  async function worker() { while (next < texts.length) { const text = texts[next++]; ratings.set(text, await rateCachedComment(text, options)); } }
  await Promise.all([worker(), worker(), worker()]);
  const races = tips.map(({ race, tips: info }) => ({ raceId: race.id, sourceCommentConflicts: info.conflicts,
    ...rankCommentRace(race.starts.filter(h => !h.scratched).map(h => {
      const text = info.comments.get(h.number);
      return { startNumber: h.number, name: h.horse.name, odds: (h.pools?.vinnare?.odds ?? h.pools?.win?.odds ?? 0) / 100,
        hasComment: text !== undefined, ratings: text !== undefined ? ratings.get(text)! : null, expert: info.expert.get(h.number) ?? null };
    })) }));
  const after = validateGame(await source(`${sourceBase}/games/${gameId}`), gameId, now());
  assert(signature(before) === signature(after), 'Active field changed while comments were rated; capture a new forecast');
  return { gameId, capturedAt, predictedAt: now().toISOString(), deadline: before.races[0].startTime,
    modelId: races[0].modelId, ratingModel: COMMENT_MODEL, ratingVersion: COMMENT_VERSION,
    experimental: true, races, sources, betsPlaced: false };
}
