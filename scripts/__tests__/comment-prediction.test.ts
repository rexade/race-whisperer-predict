import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { predictCommentCard, rateCachedComment, futureCommentStart } from '../../server/commentPrediction';
import { COMMENT_DIMENSIONS, COMMENT_MODEL } from '../comment-ratings';

const temporary: string[] = [];
async function cache() { const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'comment-model-')); temporary.push(directory); return directory; }
afterEach(async () => { await Promise.all(temporary.splice(0).map(async directory => {
  const target = path.resolve(directory);
  if (!target.startsWith(path.resolve(os.tmpdir()) + path.sep) || !path.basename(target).startsWith('comment-model-'))
    throw new Error('Unexpected temporary cleanup path');
  await fs.rm(target, { recursive: true, force: true });
})); });
const answer = () => ({ model: COMMENT_MODEL, usage: { input_tokens: 100, output_tokens: 40 },
  answers: Object.fromEntries(Object.keys(COMMENT_DIMENSIONS).map(k => [k, { type: 'noul', noul: .2 }])) });
const gameId = 'V85_2030-01-05_5_1';
const card = () => ({ id: gameId, status: 'bettable', races: Array.from({ length: 8 }, (_, i) => ({
  id: `2030-01-05_5_${i + 1}`, status: 'upcoming', startTime: '2030-01-05T15:00:00',
  starts: [{ number: 1, horse: { id: 10, name: 'A' }, pools: { vinnare: { odds: 200 } } },
    { number: 2, horse: { name: 'B' }, pools: { vinnare: { odds: 300 } } }],
})) });

describe('server-side comment inference', () => {
  it('keeps the key out of saved data and reuses first answers without another API request', async () => {
    const directory = await cache();
    const fetcher = vi.fn(async (_input, init) => {
      expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer private-test-key');
      return new Response(JSON.stringify(answer()));
    }) as unknown as typeof fetch;
    const first = await rateCachedComment('Strong finish.', { cacheDirectory: directory, key: 'private-test-key', fetcher });
    const second = await rateCachedComment('Strong finish.', { cacheDirectory: directory, fetcher });
    expect(second).toEqual(first); expect(fetcher).toHaveBeenCalledTimes(1);
    for (const file of await fs.readdir(directory)) expect(await fs.readFile(path.join(directory, file), 'utf8')).not.toContain('private-test-key');
  });
  it('preserves malformed first answers and does not reroll them', async () => {
    const directory = await cache();
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ model: COMMENT_MODEL, answers: {} }))) as unknown as typeof fetch;
    for (let i = 0; i < 2; i++) await expect(rateCachedComment('Invalid.', { cacheDirectory: directory, key: 'test', fetcher })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('never calls AI when cache-only mode has no saved rating', async () => {
    const directory = await cache(), fetcher = vi.fn() as unknown as typeof fetch;
    await expect(rateCachedComment('Missing.', { cacheDirectory: directory, cacheOnly: true, fetcher })).rejects.toThrow('read-only');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('uses Stockholm time for dates with no explicit UTC offset', () => {
    expect(futureCommentStart('2030-01-05T15:00:00', new Date('2030-01-05T13:59:59Z'))).toBe(true);
    expect(futureCommentStart('2030-01-05T15:00:00', new Date('2030-01-05T14:00:00Z'))).toBe(false);
    expect(futureCommentStart('2030-07-05T15:00:00', new Date('2030-07-05T13:00:00Z'))).toBe(false);
    expect(futureCommentStart('2030-02-31T15:00:00', new Date('2030-01-01T00:00:00Z'))).toBe(false);
  });
  it('keeps complete foreign fields and aborts a forecast if a horse is scratched during inference', async () => {
    const directory = await cache(); let gameReads = 0;
    const fetcher = vi.fn(async input => {
      if (String(input).includes('/games/')) {
        const value = card(); gameReads++;
        if (gameReads === 2) Object.assign(value.races[0].starts[1], { scratched: true });
        return new Response(JSON.stringify(value));
      }
      return new Response('{}');
    }) as unknown as typeof fetch;
    await expect(predictCommentCard(gameId, { cacheDirectory: directory, fetcher,
      now: () => new Date('2030-01-05T12:00:00Z') })).rejects.toThrow();
    expect(gameReads).toBe(2);
  });
  it('predicts every active horse with missing comments explicitly represented', async () => {
    const directory = await cache();
    const fetcher = vi.fn(async input => new Response(JSON.stringify(String(input).includes('/games/') ? card() : {}))) as unknown as typeof fetch;
    const result = await predictCommentCard(gameId, { cacheDirectory: directory, fetcher,
      now: () => new Date('2030-01-05T12:00:00Z') });
    expect(result.races).toHaveLength(8);
    expect(result.races.every(r => r.horses.length === 2 && r.ratedComments === 0)).toBe(true);
    expect(result.betsPlaced).toBe(false);
  });
});
