import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { predictCommentCard } from '../server/commentPrediction';

const { values } = parseArgs({ options: { game: { type: 'string' }, out: { type: 'string' }, cache: { type: 'string' },
  'cache-only': { type: 'boolean', default: false } } });
if (!values.game || !values.out) throw new Error('Use --game V85_DATE_TRACK_FIRST_RACE --out FRESH_DIRECTORY [--cache DIRECTORY --cache-only]');
const out = path.resolve(values.out);
try { await fs.access(out); throw new Error('Use a fresh forecast directory'); }
catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
assert(/^V85_\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(values.game), 'Use a V85 game ID');
const result = await predictCommentCard(values.game, { cacheDirectory: values.cache ?? 'reports/comment-rating-cache', cacheOnly: values['cache-only'] });
await fs.mkdir(out, { recursive: true });
await fs.writeFile(path.join(out, 'prediction.json'), JSON.stringify(result, null, 2), { flag: 'wx' });
console.log(JSON.stringify({ modelId: result.modelId, gameId: result.gameId, experimental: result.experimental,
  picks: result.races.map(r => r.horses[0].startNumber), output: path.join(out, 'prediction.json'), betsPlaced: false }, null, 2));
