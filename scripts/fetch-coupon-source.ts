import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

const arg = (name: string, fallback: string) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? fallback : process.argv[index + 1];
};
const root = path.resolve(arg('--out', 'reports/coupon-audit-2026-09-15/source'));
const datasetFile = 'calibration-dataset-5y-repaired-v2.json';
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const bytes = fs.readFileSync(datasetFile);
const datasetSha256 = hash(bytes);
if (datasetSha256 !== 'f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30') throw new Error('Wrong dataset');
if (fs.existsSync(root)) throw new Error('Use a new source directory');
fs.mkdirSync(root, { recursive: true });
const days = JSON.parse(bytes.toString('utf8')).filter((d: any) => d.date >= '2025-08-30' && d.date <= '2026-08-25');
const requests: any[] = [];
const games: any[] = [];
const unmatched: any[] = [];
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

async function fetchSource(endpoint: string) {
  const url = `https://www.atg.se/services/racinginfo/v1/api/${endpoint}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    const fetchedAt = new Date().toISOString();
    const file = `response-${String(requests.length + 1).padStart(3, '0')}.json`;
    try {
      const response = await fetch(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
      const body = await response.text();
      fs.writeFileSync(path.join(root, file), body, { flag: 'wx' });
      requests.push({ url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status, file, sha256: hash(body) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const result = JSON.parse(body);
      await new Promise(resolve => setTimeout(resolve, 150));
      return { file, result };
    } catch (error) {
      if (!requests.some(r => r.file === file)) requests.push({ url, fetchedAt, receivedAt: new Date().toISOString(), error: String(error) });
      if (attempt === 3) throw new Error(`${url}: ${error}`);
      await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw new Error('Unreachable');
}

async function main() {
  for (const [index, day] of days.entries()) {
    const storedIds = new Set<string>(day.races.map((r: any) => r.raceId));
    const calendar = await fetchSource(`calendar/day/${day.date}`);
    if (calendar.result.date !== day.date) throw new Error(`Calendar date mismatch: ${day.date}`);
    const candidates = ['V75', 'V85'].flatMap(type => (calendar.result.games?.[type] ?? [])
      .filter((g: any) => g.races?.some((id: string) => storedIds.has(id)))
      .map((g: any) => ({ ...g, type })));
    for (const raceId of storedIds) {
      const membership = candidates.filter(g => g.races.includes(raceId));
      if (membership.length > 1) throw new Error(`Ambiguous game: ${raceId}`);
      if (!membership.length) unmatched.push({ raceId, date: day.date, reason: 'no_V75_or_V85_game_in_calendar' });
    }
    for (const candidate of candidates) {
      if (games.some(g => g.gameId === candidate.id)) throw new Error(`Duplicate game: ${candidate.id}`);
      const game = await fetchSource(`games/${candidate.id}`);
      games.push({ gameId: candidate.id, gameType: candidate.type, date: day.date,
        startTime: candidate.startTime, scheduledStartTime: candidate.scheduledStartTime,
        raceIds: candidate.races, calendarFile: calendar.file, gameFile: game.file });
    }
    console.log(`[${index + 1}/${days.length}] ${day.date}: ${candidates.map(g => g.id).join(', ')}`);
  }
  write('manifest.json', { createdAt: new Date().toISOString(), dataset: datasetFile, datasetSha256,
    codeSha256: hash(fs.readFileSync('scripts/fetch-coupon-source.ts')), from: '2025-08-30', through: '2026-08-25',
    dates: days.length, games, unmatched, requests });
  console.log(JSON.stringify({ source: root, dates: days.length, games: games.length, unmatched: unmatched.length, requests: requests.length }));
}

main().catch(error => { write('error.json', { error: String(error), games, unmatched, requests }); console.error(error); process.exitCode = 1; });
