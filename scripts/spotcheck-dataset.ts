import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { fetchRaceDataForGame, type V75GameInfo } from '../src/services/v75CalendarApi';
import { V75ResultsFetcher } from '../src/components/v75/services/v75ResultsFetcher';
import { calculateRawKmTimesForRaceWithId } from '../src/services/kmTimeProcessor';
import { clearRaceCache } from '../src/services/raceDataCache';
import { clearStartCache } from '../src/services/atgHistoricalApi';
import { makeHorseKey } from '../src/services/horseIdentity';
import { selectSpotchecks, type SpotcheckSelection } from './spotcheck-data';
import type { GameType } from '../src/config/game';

const BASE = 'https://www.atg.se/services/racinginfo/v1/api';
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
};
const writeJson = (file: string, value: unknown) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

async function main() {
  const datasetPath = path.resolve(argument('--dataset') ?? 'calibration-dataset-5y.json');
  const bytes = fs.readFileSync(datasetPath);
  const dataset = JSON.parse(bytes.toString('utf8'));
  const sourceSha256 = hash(bytes);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = path.resolve(argument('--out') ?? `reports/dataset-spotcheck-${stamp}`);
  if (fs.existsSync(output)) throw new Error(`Refusing to overwrite ${output}`);
  const selectionPath = argument('--selection');
  const previous = selectionPath ? JSON.parse(fs.readFileSync(selectionPath, 'utf8')) : null;
  if (previous && previous.sourceSha256 !== sourceSha256) throw new Error('Selection belongs to another source dataset');
  const samples: SpotcheckSelection[] = previous?.samples ?? selectSpotchecks(dataset, 10);
  if (samples.length !== 10 || new Set(samples.map(s => s.date)).size !== 10) throw new Error('Need ten distinct dates');
  for (const sample of samples) {
    const source = dataset.find((d: any) => d.date === sample.date)?.races.find((r: any) => r.raceId === sample.raceId);
    if (!source) throw new Error(`Selected race absent: ${sample.raceId}`);
    const keys = source.raceData.horses.map((h: any) => String(h.horseKey ?? h.horseId)).sort();
    if (JSON.stringify(keys) !== JSON.stringify(sample.horseKeys)) throw new Error(`Source field changed: ${sample.raceId}`);
  }
  fs.mkdirSync(path.join(output, 'responses'), { recursive: true });
  const sourceFiles = [
    'scripts/spotcheck-dataset.ts', 'scripts/spotcheck-data.ts',
    'src/services/v75CalendarApi.ts', 'src/services/kmTimeProcessor.ts',
    'src/services/horseProcessing.ts', 'src/services/atgHistoricalApi.ts',
    'src/components/v75/services/v75ResultsFetcher.ts',
  ];
  const selection = {
    createdAt: new Date().toISOString(), datasetPath, sourceSha256,
    method: 'Ten uniform dates without replacement; one uniform race per date; all horses. Selection locked before network requests. No replacement of failed samples.',
    sourceHashes: Object.fromEntries(sourceFiles.map(file => [file, hash(fs.readFileSync(file))])),
    samples,
  };
  writeJson(path.join(output, 'selection.json'), selection);
  console.log(`Output: ${output}`);
  console.log(`Locked selection: ${samples.map(s => s.raceId).join(', ')}`);

  const requests: any[] = [];
  const fetched = new Map<string, { body: string; status: number; headers: Record<string, string> }>();
  const realFetch = globalThis.fetch.bind(globalThis);
  let lastRequest = 0;
  globalThis.fetch = async (input: any, init?: RequestInit) => {
    const supplied = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = supplied.startsWith('/api/atg/') ? BASE + supplied.slice('/api/atg'.length) : supplied;
    if (!url.startsWith(BASE + '/') || (init?.method && init.method !== 'GET')) throw new Error(`Unexpected request: ${url}`);
    const cached = fetched.get(url);
    if (cached) return new Response(cached.body, { status: cached.status, headers: cached.headers });
    for (let attempt = 1; attempt <= 3; attempt++) {
      await sleep(Math.max(0, 250 - (Date.now() - lastRequest)));
      lastRequest = Date.now();
      const startedAt = new Date().toISOString();
      try {
        const response = await realFetch(url, {
          ...init, signal: AbortSignal.timeout(30000),
          headers: { accept: 'application/json', 'cache-control': 'no-cache', pragma: 'no-cache' },
        });
        const body = await response.text();
        const headers = Object.fromEntries(response.headers.entries());
        const filename = `responses/${String(requests.length + 1).padStart(4, '0')}.json`;
        fs.writeFileSync(path.join(output, filename), body, { flag: 'wx' });
        requests.push({ url, attempt, startedAt, receivedAt: new Date().toISOString(), status: response.status, headers, file: filename, sha256: hash(body) });
        if ((response.status === 429 || response.status >= 500) && attempt < 3) {
          await sleep(attempt * 1500);
          continue;
        }
        if (response.ok) fetched.set(url, { body, status: response.status, headers });
        return new Response(body, { status: response.status, headers });
      } catch (error) {
        requests.push({ url, attempt, startedAt, receivedAt: new Date().toISOString(), error: String(error) });
        if (attempt === 3) throw error;
        await sleep(attempt * 1500);
      }
    }
    throw new Error(`Fetch failed: ${url}`);
  };

  const outcomes: any[] = [];
  try {
    for (const [index, sample] of samples.entries()) {
      const requestStart = requests.length;
      try {
        clearRaceCache();
        clearStartCache();
        const calendarResponse = await fetch(`/api/atg/calendar/day/${sample.date}`);
        if (!calendarResponse.ok) throw new Error(`Calendar HTTP ${calendarResponse.status}`);
        const calendar = await calendarResponse.json();
        const gameTypes = ['V75', 'V85', 'V86', 'GS75'];
        const candidates = gameTypes.flatMap(type => (calendar.games?.[type] ?? [])
          .filter((g: any) => g.races?.includes(sample.raceId)).map((g: any) => ({ type, game: g })));
        if (!candidates.length) throw new Error('Selected race absent from supported game calendars');
        const chosen = candidates[0];
        const gameInfo: V75GameInfo = {
          gameId: chosen.game.id, raceIds: [sample.raceId],
          startTime: chosen.game.startTime ?? '', jackpotAmount: 0, track: '',
        };
        const freshRaces = await fetchRaceDataForGame(sample.date, gameInfo, chosen.type as GameType);
        const raceData = freshRaces.find(r => r.raceId === sample.raceId);
        if (!raceData) throw new Error('Selected race missing in fresh extraction');
        const actualRace = (await V75ResultsFetcher.fetchActualResults(sample.date, gameInfo)).find(r => r.raceId === sample.raceId);
        if (!actualRace) throw new Error('Fresh results missing');
        const actualResults: Record<string, unknown> = {};
        for (const finish of actualRace.finishOrder) {
          if (!(finish.position > 0 && finish.position <= 20)) continue;
          const key = finish.horseKey ?? makeHorseKey(sample.raceId, finish.horseId, finish.startNumber ?? finish.postPosition);
          const finalOdds = (finish as typeof finish & { finalOdds?: number }).finalOdds;
          actualResults[key] = {
            position: finish.position, kmTime: finish.kmTime ?? undefined,
            finalOdds: finalOdds != null && Number.isFinite(finalOdds) ? finalOdds : undefined,
          };
        }
        const starts = raceData.horses.map(h => ({
          horseKey: h.horseKey, horse: { id: h.horseId, name: String(h.name) },
          number: h.startNumber ?? h.postPosition, postPosition: h.postPosition, distance: h.distance,
          driver: { firstName: h.driver.firstName, lastName: h.driver.lastName, statistics: { winPercentage: h.driver.winPercentage } },
        }));
        const rawKmTimes = await calculateRawKmTimesForRaceWithId(sample.raceId, starts as any, undefined, sample.date, 'historical');
        const rawRace = JSON.parse(fetched.get(`${BASE}/races/${sample.raceId}`)!.body);
        const rawGame = fetched.get(`${BASE}/games/${gameInfo.gameId}`);
        if (!rawGame) throw new Error('Fresh game pools request failed');
        const details = raceData.horses.map(h => {
          const route = `${BASE}/races/${sample.raceId}/start/${h.startNumber ?? h.postPosition}`;
          const response = fetched.get(route);
          if (!response) throw new Error(`Horse detail failed: ${route}`);
          return { horseKey: h.horseKey, data: JSON.parse(response.body) };
        });
        const outcome = {
          ...sample, status: 'collected', collectedAt: new Date().toISOString(),
          gameId: gameInfo.gameId, gameType: chosen.type,
          candidateGames: candidates.map(c => ({ id: c.game.id, type: c.type })),
          requestStart, requestEnd: requests.length,
          fresh: { raceId: sample.raceId, raceNumber: raceData.raceNumber, raceData, rawKmTimes, actualResults },
          rawRace, rawGame: JSON.parse(rawGame.body), details,
        };
        writeJson(path.join(output, `sample-${index + 1}.json`), outcome);
        outcomes.push({ date: sample.date, raceId: sample.raceId, status: outcome.status, horses: raceData.horses.length, file: `sample-${index + 1}.json` });
        console.log(`[${index + 1}/10] ${sample.date} ${sample.raceId}: ${raceData.horses.length} horses; ${requests.length - requestStart} new HTTP requests`);
      } catch (error) {
        const outcome = { ...sample, status: 'failed', error: String(error), requestStart, requestEnd: requests.length };
        writeJson(path.join(output, `sample-${index + 1}.json`), outcome);
        outcomes.push(outcome);
        console.error(`[${index + 1}/10] FAILED ${sample.raceId}: ${error}`);
      }
    }
  } finally {
    globalThis.fetch = realFetch;
    writeJson(path.join(output, 'requests.json'), requests);
    writeJson(path.join(output, 'collection.json'), { finishedAt: new Date().toISOString(), outcomes, requests: requests.length });
  }
  console.log(`Collection finished: ${outcomes.filter(o => o.status === 'collected').length}/10 samples; ${requests.length} requests.`);
  if (outcomes.some(o => o.status === 'failed')) process.exitCode = 1;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
