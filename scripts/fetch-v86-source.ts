import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const BASE = 'https://www.atg.se/services/racinginfo/v1/api';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const write = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

export function dateRange(from: string, through: string): string[] {
  const parse = (value: string) => {
    const stamp = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(value) : NaN;
    if (!Number.isFinite(stamp) || new Date(stamp).toISOString().slice(0, 10) !== value) throw new Error(`Invalid date: ${value}`);
    return stamp;
  };
  const first = parse(from), last = parse(through);
  if (first > last || last - first > 366 * 86400000) throw new Error('Expected an ordered range of at most 367 days');
  return Array.from({ length: (last - first) / 86400000 + 1 }, (_, index) => new Date(first + index * 86400000).toISOString().slice(0, 10));
}

interface Capture {
  url: string; fetchedAt: string; receivedAt: string; status: number;
  sha256: string; data: any;
}

export class V86SourceStore {
  constructor(readonly root: string, readonly delayMs = 150,
    readonly fetcher: typeof fetch = globalThis.fetch.bind(globalThis)) {}

  async get(endpoint: string, relativeFile: string): Promise<Capture> {
    const file = path.join(this.root, relativeFile);
    const url = `${BASE}/${endpoint}`;
    if (fs.existsSync(file)) {
      const cached: Capture = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached.url !== url || cached.status !== 200 || hash(JSON.stringify(cached.data)) !== cached.sha256) {
        throw new Error(`Invalid immutable capture: ${file}`);
      }
      return cached;
    }
    let lastError: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      const fetchedAt = new Date().toISOString();
      try {
        const response = await this.fetcher(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(30000) });
        if (response.status !== 200) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        const captured = { url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status,
          sha256: hash(JSON.stringify(data)), data };
        fs.mkdirSync(path.dirname(file), { recursive: true });
        write(file, captured);
        await sleep(this.delayMs);
        return captured;
      } catch (error) {
        lastError = error;
        if (attempt < 3) await sleep(1500 * attempt);
      }
    }
    throw new Error(`${endpoint}: ${String(lastError)}`);
  }
}

export async function main(args = process.argv.slice(2)) {
  if (args.includes('--help') || args.includes('-h')) {
    console.log('Usage: tsx scripts/fetch-v86-source.ts [--from YYYY-MM-DD --to YYYY-MM-DD --out new-directory]');
    console.log('Captures every calendar day, V86 game and race. Resumes only hash-verified captures with the same scope.');
    return;
  }
  for (let index = 0; index < args.length; index += 2) {
    if (!['--from', '--to', '--out'].includes(args[index]) || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error(`Invalid option: ${args[index]}`);
    if (args.indexOf(args[index]) !== index) throw new Error(`Repeated option: ${args[index]}`);
  }
  const codeSha256 = hash(fs.readFileSync('scripts/fetch-v86-source.ts'));
  const option = (name: string, fallback: string) => {
    const index = args.indexOf(name);
    return index < 0 ? fallback : args[index + 1];
  };
  const from = option('--from', '2025-09-17');
  const through = option('--to', '2026-09-16');
  const root = path.resolve(option('--out', 'reports/v86-year-2026-09-17/source'));
  const dates = dateRange(from, through);
  const config = { schema: 1, gameType: 'V86', from, through, dates: dates.length };
  fs.mkdirSync(root, { recursive: true });
  const configFile = path.join(root, 'collection.json');
  if (fs.existsSync(configFile)) {
    if (JSON.stringify(JSON.parse(fs.readFileSync(configFile, 'utf8'))) !== JSON.stringify(config)) throw new Error('Collection scope changed; use a new directory');
  } else write(configFile, config);
  const store = new V86SourceStore(root);
  const games: any[] = [];
  const failures: any[] = [];
  const completedDates: string[] = [];
  const requests: any[] = [];
  const capture = async (endpoint: string, file: string) => {
    const response = await store.get(endpoint, file);
    requests.push({ file, url: response.url, fetchedAt: response.fetchedAt, receivedAt: response.receivedAt,
      status: response.status, sha256: response.sha256 });
    return response.data;
  };
  for (const [index, date] of dates.entries()) {
    try {
      const calendarFile = `calendar/${date}.json`;
      const calendar = await capture(`calendar/day/${date}`, calendarFile);
      if (calendar.date !== date) throw new Error('Calendar date mismatch');
      const dayGames = calendar.games?.V86 ?? [];
      if (!Array.isArray(dayGames)) throw new Error('Invalid V86 calendar list');
      for (const candidate of dayGames) {
        if (!/^V86_\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(candidate.id)
          || !candidate.id.startsWith(`V86_${date}_`)
          || !Array.isArray(candidate.races) || new Set(candidate.races).size !== candidate.races.length) throw new Error('Invalid game identity');
        if (games.some(game => game.gameId === candidate.id)) throw new Error(`Duplicate game: ${candidate.id}`);
        const gameFile = `games/${candidate.id}.json`;
        const game = await capture(`games/${candidate.id}`, gameFile);
        if (game.id !== candidate.id) throw new Error('Game identity mismatch');
        const gameRaceIds = (game.races ?? []).map((race: any) => race.id);
        if (gameRaceIds.length !== candidate.races.length || new Set(gameRaceIds).size !== gameRaceIds.length
          || candidate.races.some((id: string) => !gameRaceIds.includes(id))) throw new Error('Game/calendar race membership mismatch');
        const entry: any = { date, gameId: candidate.id, status: game.status, calendarFile, gameFile,
          raceIds: candidate.races, scheduledStartTime: candidate.scheduledStartTime ?? null, races: [] };
        for (const raceId of candidate.races) {
          if (!/^\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(raceId) || !raceId.startsWith(`${date}_`)) throw new Error(`Invalid race ID/date: ${raceId}`);
          const raceFile = `races/${raceId}.json`;
          const race = await capture(`races/${raceId}`, raceFile);
          if (race.id !== raceId || race.date !== date || !Array.isArray(race.starts)) throw new Error(`Race identity/date/field mismatch: ${raceId}`);
          const gameRace = game.races?.find((value: any) => value.id === raceId);
          const winners = gameRace?.pools?.V86?.result?.winners ?? [];
          const numbers = race.starts.map((start: any) => start.number);
          if (new Set(numbers).size !== numbers.length || numbers.some((number: unknown) => !Number.isSafeInteger(number) || Number(number) < 1)) throw new Error(`Invalid starters: ${raceId}`);
          if (game.status === 'results' && (!gameRace || !winners.length
            || winners.some((number: number) => !race.starts.some((start: any) => start.number === number && !start.scratched)))) throw new Error(`Invalid settlement: ${raceId}`);
          entry.races.push({ raceId, raceFile, leg: entry.races.length + 1, status: race.status,
            starts: race.starts.length, activeStarts: race.starts.filter((start: any) => !start.scratched).length,
            winningNumbers: winners });
        }
        if (game.status === 'results' && entry.races.length !== 8) throw new Error(`Incomplete settled V86: ${candidate.id}`);
        games.push(entry);
      }
      completedDates.push(date);
      if (dayGames.length || (index + 1) % 30 === 0 || index + 1 === dates.length) {
        console.log(`[${index + 1}/${dates.length}] ${date}: ${dayGames.length} V86; total games=${games.length}`);
      }
    } catch (error) {
      failures.push({ date, error: String(error) });
      console.error(`FAILED ${date}: ${String(error)}`);
    }
  }
  const settled = games.filter(game => game.status === 'results');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const report = { ...config, capturedAt: new Date().toISOString(), completedDates, failures, games,
    summary: { calendarDays: completedDates.length, games: games.length, settledGames: settled.length,
      races: games.reduce((sum, game) => sum + game.races.length, 0),
      activeStarts: games.reduce((sum, game) => sum + game.races.reduce((n: number, race: any) => n + race.activeStarts, 0), 0) },
    requests, codeSha256,
    caveat: 'Captured after settlement. Closing markets, final scratches and historical snapshots are not frozen pre-deadline predictions.' };
  write(path.join(root, `run-${stamp}.json`), report);
  if (!failures.length && completedDates.length === dates.length && !fs.existsSync(path.join(root, 'manifest.json'))) write(path.join(root, 'manifest.json'), report);
  console.log(JSON.stringify({ ...report.summary, failures: failures.length, root }, null, 2));
  if (failures.length) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
