import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { repairRace, REPAIR_SCHEMA } from './repair-dataset-data';

const argument = (name: string, fallback: string) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : fallback;
};
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const input = path.resolve(argument('--dataset', 'calibration-dataset-5y.json'));
const sourceRoot = path.resolve(argument('--source', 'reports/dataset-repair-2026-09-15/source'));
const output = path.resolve(argument('--out', 'calibration-dataset-5y-repaired-v2.json'));
const manifestPath = output.replace(/\.json$/, '') + '.manifest.json';
if (fs.existsSync(output) || fs.existsSync(manifestPath)) throw new Error('Use new output paths; existing artifacts are immutable');
const bytes = fs.readFileSync(input);
const inputSha256 = hash(bytes);
// This migration divides known, unconverted historical odds exactly once.
if (inputSha256 !== 'f12976769a6b0bf2861ec41f96db2e9f5162fd51e938c37e518686f8552cd41f') throw new Error('Unrecognized source dataset; audit its units before migration');
const sourceManifest = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'manifest.json'), 'utf8'));
if (sourceManifest.sourceSha256 !== inputSha256) throw new Error('Fetched source does not belong to this dataset');
const original = JSON.parse(bytes.toString('utf8'));
const sourceHashes: Record<string, string> = {};
const changes: Record<string, number> = {};
const annual: Record<string, any> = {};
const changed = (key: string, a: unknown, b: unknown) => {
  if (!isDeepStrictEqual(a, b)) changes[key] = (changes[key] ?? 0) + 1;
};
const repaired = original.map((day: any) => ({ ...day, races: day.races.map((race: any) => {
  const payload = JSON.parse(fs.readFileSync(path.join(sourceRoot, 'races', `${race.raceId}.json`), 'utf8'));
  if (payload.sha256 !== hash(JSON.stringify(payload.race)) || payload.status !== 200) throw new Error(`Source integrity: ${race.raceId}`);
  sourceHashes[race.raceId] = payload.sha256;
  const result = repairRace(race, day.date, payload.race);
  const year = day.date.slice(0, 4);
  const counts = annual[year] ??= { races: 0, entries: 0, active: 0, scratched: 0,
    missingOdds: 0, missingOddsActive: 0, completeOddsBefore: 0, completeOddsAfter: 0,
    activeUnknownShoes: 0, activeUnknownSulky: 0, activeTrainer: 0, activeNoTimes: 0 };
  counts.races++;
  const active = result.raceData.horses.filter((h: any) => !h.scratched);
  const priced = (h: any) => Number.isFinite(h.liveOdds) && h.liveOdds > 1;
  counts.entries += result.raceData.horses.length;
  counts.active += active.length;
  counts.scratched += result.raceData.horses.length - active.length;
  counts.missingOdds += result.raceData.horses.filter((h: any) => !priced(h)).length;
  counts.missingOddsActive += active.filter((h: any) => !priced(h)).length;
  counts.completeOddsBefore += Number(race.raceData.horses.every(priced));
  counts.completeOddsAfter += Number(active.length >= 2 && active.every(priced));
  counts.activeUnknownShoes += active.filter((h: any) => typeof h.shoes.front !== 'boolean' || typeof h.shoes.back !== 'boolean').length;
  counts.activeUnknownSulky += active.filter((h: any) => !h.sulky.type).length;
  counts.activeTrainer += active.filter((h: any) => h.trainer).length;
  const raw = new Map(result.rawKmTimes.map((h: any) => [String(h.horseKey ?? h.horseId), h]));
  counts.activeNoTimes += active.filter((h: any) => !(raw.get(h.horseKey) as any)?.allTimes?.length).length;
  result.raceData.horses.forEach((h: any, i: number) => {
    const old = race.raceData.horses[i];
    for (const field of ['startPoints', 'placePercentage', 'winPercentage', 'earningsPerStart']) changed(`statistics.${field}`, old.statistics[field], h.statistics[field]);
    for (const field of ['driver', 'trainer', 'shoes', 'sulky', 'age', 'birthYear', 'sex', 'scratched']) changed(field, old[field], h[field]);
    changed('liveOdds', old.liveOdds, h.liveOdds);
    changed('betDistribution', old.betDistribution, h.betDistribution);
  });
  result.rawKmTimes.forEach((r: any, i: number) => {
    changed('averageOdds', race.rawKmTimes[i].averageOdds, r.averageOdds);
    changed('lastOdds', race.rawKmTimes[i].lastOdds, r.lastOdds);
  });
  return result;
}) }));
const outputText = JSON.stringify(repaired);
if (hash(fs.readFileSync(input)) !== inputSha256) throw new Error('Original changed during repair');
const manifest = { schema: REPAIR_SCHEMA, createdAt: new Date().toISOString(), input, inputSha256, output,
  outputSha256: hash(outputText), sourceRoot, sourceHashes,
  codeHashes: Object.fromEntries(['scripts/repair-dataset.ts', 'scripts/repair-dataset-data.ts', 'src/services/v75CalendarApi.ts']
    .map(file => [file, hash(fs.readFileSync(file))])),
  dates: repaired.length, races: Object.keys(sourceHashes).length, changes, annual,
  policy: ['All original race dates and horse keys retained.', 'Explicit API scratched flags; never inferred from odds/results.',
    'Original market values, outcomes and historical time records unchanged.', 'Historical odds metadata divided by 100 once.',
    'Horse metadata and trainer refreshed from archived race endpoints.', 'Fresh historical responses do not prove pre-race availability.'] };
fs.writeFileSync(output, outputText, { flag: 'wx' });
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, manifestPath, dates: manifest.dates, races: manifest.races, changes, annual }, null, 2));
