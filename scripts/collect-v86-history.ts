import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { V86SourceStore } from './fetch-v86-source';
import { extractHorseData, fetchRaceDataForGame, type V75RaceData } from '../src/services/v75CalendarApi';
import { calculateRawKmTimesForRaceWithId } from '../src/services/kmTimeProcessor';
import { clearStartCache } from '../src/services/atgHistoricalApi';
import { clearRaceCache } from '../src/services/raceDataCache';
import { clearExtendedRaceCache } from '../src/services/utils/extendedFallbackHandler';
import { makeHorseKey } from '../src/services/horseIdentity';
import type { HorseRawKmTime } from '../src/services/types/kmTimeTypes';

const BASE = 'https://www.atg.se/services/racinginfo/v1/api';
const SCHEMA = 1;
const hash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
export const COLLECTION_CODE_FILES = [
  'scripts/collect-v86-history.ts',
  'scripts/fetch-v86-source.ts',
  'src/services/v75CalendarApi.ts',
  'src/services/raceDataCache.ts',
  'src/services/kmTimeProcessor.ts',
  'src/services/atgHistoricalApi.ts',
  'src/services/horseProcessing.ts',
  'src/services/horseIdentity.ts',
  'src/services/types/kmTimeTypes.ts',
  'src/services/debugging/dataValidator.ts',
  'src/services/utils/extendedFallbackHandler.ts',
  'src/services/utils/recordsFallback.ts',
  'src/services/utils/mergeHistoricalRecords.ts',
  'src/services/utils/robustTimeConversion.ts',
  'src/services/utils/kmTimeNormalization.ts',
  'src/services/utils/kmTimeUtils.ts',
  'src/services/utils/timeConversion.ts',
  'src/services/modernKm/normalizationConstants.ts',
] as const;

export function collectionCodeHashes(readFile: (file: string) => string | Buffer = file => fs.readFileSync(file)) {
  return Object.fromEntries(COLLECTION_CODE_FILES.map(file => [file, hash(readFile(file))]));
}

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
};
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

interface SourceGame {
  gameId: string; date: string; status: string; raceIds: string[]; gameFile: string;
  races: Array<{ raceId: string; raceFile: string; leg: number; winningNumbers: number[] }>;
}
interface RequestRecord {
  file: string; url: string; fetchedAt: string; receivedAt: string; status: number; sha256: string;
}
interface RequestFailure { input: string; error: string; at: string; raceId?: string }

/** Only source-manifest identities may reach ATG; no backend or arbitrary URL access. */
export function mapHistoryRequest(input: string, gameIds: Set<string>, raceIds: Set<string>) {
  const endpoint = input.startsWith('/api/atg/') ? input.slice('/api/atg/'.length)
    : input.startsWith(`${BASE}/`) ? input.slice(BASE.length + 1) : '';
  const gameMatch = /^games\/(V86_\d{4}-\d{2}-\d{2}_\d+_\d+)$/.exec(endpoint);
  if (gameMatch && gameIds.has(gameMatch[1])) {
    return { endpoint, file: `games/${gameMatch[1]}.json`, kind: 'game' as const };
  }
  const raceMatch = /^races\/(\d{4}-\d{2}-\d{2}_\d+_\d+)(?:\/(extended|start\/([1-9]\d*)))?$/.exec(endpoint);
  if (!raceMatch || !raceIds.has(raceMatch[1])) throw new Error(`Blocked source request: ${input}`);
  const raceId = raceMatch[1];
  if (raceMatch[3]) return { endpoint, raceId, startNumber: Number(raceMatch[3]),
    file: `history/${raceId}/start-${raceMatch[3]}.json`, kind: 'history' as const };
  if (raceMatch[2] === 'extended') return { endpoint, raceId, file: `extended/${raceId}.json`, kind: 'extended' as const };
  return { endpoint, raceId, file: `races/${raceId}.json`, kind: 'race' as const };
}

export function inspectRawHistory(raw: HorseRawKmTime | undefined, date: string) {
  const upper = Date.parse(date);
  const dates = [...(raw?.allTimes ?? []).map(time => time.raceDate), ...(raw?.gallopDates ?? [])];
  if (raw?.lastRaceDate) dates.push(raw.lastRaceDate);
  if (raw?.newestRecordDate) dates.push(raw.newestRecordDate);
  if (raw?.oldestRecordDate) dates.push(raw.oldestRecordDate);
  if (!Number.isFinite(upper) || dates.some(value => !Number.isFinite(Date.parse(value)) || Date.parse(value) >= upper)) {
    throw new Error(`History fails strict pre-race cutoff ${date}: ${raw?.horseKey ?? 'unknown horse'}`);
  }
  const seconds = raw ? raw.bestTime.minutes * 60 + raw.bestTime.seconds + raw.bestTime.tenths / 10 : 0;
  const modelSeconds = raw?.rawBestTime
    ? raw.rawBestTime.minutes * 60 + raw.rawBestTime.seconds + raw.rawBestTime.tenths / 10 : seconds;
  const datedRecords = raw?.allTimes.filter(time => time.valid).length ?? 0;
  const usableRawTime = Number.isFinite(seconds) && seconds > 0 && Number.isFinite(modelSeconds) && modelSeconds > 0;
  return {
    usableRawTime, datedRecords, invalidTimeFallback: raw?.usedInvalidTimeFallback === true,
    extendedFallback: raw?.usedExtendedFallback === true,
    status: !usableRawTime ? 'missing_history' : raw?.usedInvalidTimeFallback ? 'invalid_time_fallback'
      : datedRecords > 0 ? 'prior_dated_history' : 'undocumented_raw_time',
    sourceChain: raw?.dataSourceChain ?? null, warning: raw?.warning ?? null,
  };
}

export function assertHistoryIdentity(expected: any, received: any) {
  if (!received?.horse) throw new Error('Missing history horse');
  if (Number.isSafeInteger(expected.horse?.id) && expected.horse.id > 0) {
    if (received.horse.id !== expected.horse.id) throw new Error('History horse ID mismatch');
  } else {
    const name = (value: unknown) => typeof value === 'string' ? value.normalize('NFC').trim().toLowerCase() : '';
    if (!name(expected.horse?.name) || name(expected.horse.name) !== name(received.horse.name)) {
      throw new Error('History horse name mismatch for missing ID');
    }
  }
  if (received.number !== undefined && received.number !== expected.number) throw new Error('History start number mismatch');
}

/** Keep raw unknown/special results in the sidecar, outside prediction features. */
export function collectOutcomes(source: any, gameRace: any) {
  const starts: any[] = source.starts;
  const originalWinningNumbers: unknown = gameRace?.pools?.V86?.result?.winners ?? null;
  const winningNumbers: number[] = Array.isArray(originalWinningNumbers)
    ? [...new Set<number>(originalWinningNumbers.filter((value: unknown) => Number.isSafeInteger(value) && Number(value) > 0))]
    : [];
  const actualResults: Record<string, any> = {};
  const resultRows = starts.map(start => {
    const horseKey = makeHorseKey(source.id, start.horse?.id ?? 0, start.number);
    const place = start.result?.place;
    const validPlace = Number.isSafeInteger(place) && place > 0 && place <= starts.length;
    const position = validPlace ? place : start.result?.finalPosition ?? start.result?.finishOrder;
    const positionSource = validPlace ? 'result.place' : start.result?.finalPosition !== undefined
      ? 'result.finalPosition' : start.result?.finishOrder !== undefined ? 'result.finishOrder' : null;
    const validPosition = Number.isSafeInteger(position) && position > 0 && position <= starts.length;
    const gameStart = gameRace?.starts?.find((value: any) => value.number === start.number);
    const oddsCandidates = [
      { source: 'race.starts.result.finalOdds', rawValue: start.result?.finalOdds, rawUnit: 'decimal', divisor: 1 },
      { source: 'race.starts.pools.vinnare.finalOdds', rawValue: start.pools?.vinnare?.finalOdds, rawUnit: 'hundredths', divisor: 100 },
      { source: 'race.starts.pools.vinnare.odds', rawValue: start.pools?.vinnare?.odds, rawUnit: 'hundredths', divisor: 100 },
      { source: 'game.races.starts.pools.vinnare.finalOdds', rawValue: gameStart?.pools?.vinnare?.finalOdds, rawUnit: 'hundredths', divisor: 100 },
      { source: 'game.races.starts.pools.vinnare.odds', rawValue: gameStart?.pools?.vinnare?.odds, rawUnit: 'hundredths', divisor: 100 },
    ];
    const selectedOdds = oddsCandidates.find(candidate => Number.isFinite(candidate.rawValue) && candidate.rawValue > 0);
    const finalOdds = selectedOdds ? selectedOdds.rawValue / selectedOdds.divisor : undefined;
    if (validPosition && start.scratched !== true) {
      const kmTime = start.result?.kmTime;
      actualResults[horseKey] = { position,
        ...(kmTime && ['minutes', 'seconds', 'tenths'].every(key => Number.isFinite(kmTime[key])) ? { kmTime } : {}),
        ...(finalOdds !== undefined && Number.isFinite(finalOdds) && finalOdds > 0 ? { finalOdds } : {}),
      };
    }
    return { horseKey, startNumber: start.number, horseId: start.horse?.id ?? 0,
      scratched: start.scratched === true, rawResult: start.result ?? null,
      odds: { value: finalOdds ?? null, unit: 'decimal', source: selectedOdds?.source ?? null,
        rawValue: selectedOdds?.rawValue ?? null, rawUnit: selectedOdds?.rawUnit ?? null,
        unverifiedResultOdds: start.result?.odds ?? null },
      position: position ?? null, positionSource, validPosition, officialWinner: winningNumbers.includes(start.number) };
  });
  const finishWinners = resultRows.filter(row => !row.scratched && row.validPosition && row.position === 1)
    .map(row => row.startNumber).sort((a, b) => a - b);
  const invalidWinningNumbers = !Array.isArray(originalWinningNumbers)
    || winningNumbers.length !== originalWinningNumbers.length
    || winningNumbers.some(number => !resultRows.some(row => row.startNumber === number && !row.scratched));
  return { actualResults, sidecar: { originalWinningNumbers, winningNumbers,
    deadHeat: winningNumbers.length > 1, invalidWinningNumbers,
    finishWinners, settlementMatchesFinish: !invalidWinningNumbers && winningNumbers.length > 0
      && JSON.stringify([...winningNumbers].sort((a, b) => a - b)) === JSON.stringify(finishWinners),
    oddsUnit: 'decimal; source values and units retained per start', starts: resultRows } };
}

function fallbackRace(source: any, date: string): V75RaceData {
  return { raceId: source.id, raceNumber: source.number, date, distance: source.distance,
    startMethod: source.startMethod, track: source.track?.name ?? '', name: source.name ?? '', prize: 0,
    horses: source.starts.map((start: any) => extractHorseData(start, source.id, date)) };
}

function emptyRaw(horse: V75RaceData['horses'][number]): HorseRawKmTime {
  return { horseKey: horse.horseKey, horseId: horse.horseId, horseName: horse.name,
    allTimes: [], bestTime: { minutes: 0, seconds: 0, tenths: 0 },
    bestRecordTime: { minutes: 0, seconds: 0, tenths: 0 }, validTimesCount: 0 };
}

export async function main(args = process.argv.slice(2)) {
  const option = (name: string, fallback: string) => {
    const index = args.indexOf(name);
    if (index >= 0 && (!args[index + 1] || args[index + 1].startsWith('--'))) throw new Error(`Missing value for ${name}`);
    return index < 0 ? fallback : args[index + 1];
  };
  if (args.includes('--help')) {
    console.log('collect-v86-history.ts [--source reports/v86-year-2026-09-17/source] [--out reports/v86-year-2026-09-17/dataset] [--limit-games 1] [--workers 2] [--delay 150]');
    return;
  }
  const sourceRoot = path.resolve(option('--source', 'reports/v86-year-2026-09-17/source'));
  const out = path.resolve(option('--out', 'reports/v86-year-2026-09-17/dataset'));
  const workers = Number(option('--workers', '2'));
  const delay = Number(option('--delay', '150'));
  const limit = Number(option('--limit-games', String(Number.MAX_SAFE_INTEGER)));
  if (![1, 2, 3].includes(workers) || !Number.isFinite(delay) || delay < 0 || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('Expected workers 1-3, nonnegative delay and positive integer limit');
  }
  if (out === sourceRoot || out.startsWith(sourceRoot + path.sep)) throw new Error('Derived output must be outside immutable source directory');
  const sourceBytes = fs.readFileSync(path.join(sourceRoot, 'manifest.json'));
  const sourceManifest = JSON.parse(sourceBytes.toString('utf8'));
  if (sourceManifest.gameType !== 'V86' || sourceManifest.failures?.length !== 0
    || sourceManifest.completedDates?.length !== sourceManifest.dates || !Array.isArray(sourceManifest.games)) {
    throw new Error('A complete, failure-free V86 source manifest is required');
  }
  const games: SourceGame[] = sourceManifest.games.slice(0, limit);
  if (!games.length || new Set(games.map(game => game.gameId)).size !== games.length) throw new Error('Missing or duplicate games');
  for (const game of games) {
    if (!/^V86_\d{4}-\d{2}-\d{2}_\d+_\d+$/.test(game.gameId) || !sourceManifest.completedDates.includes(game.date)
      || game.raceIds.length !== game.races.length || new Set(game.raceIds).size !== game.raceIds.length
      || game.races.some((race, index) => race.raceId !== game.raceIds[index] || race.leg !== index + 1)) {
      throw new Error(`Invalid source game: ${game.gameId}`);
    }
  }
  const codeSha256 = collectionCodeHashes();
  const config = { schema: SCHEMA, sourceManifestSha256: hash(sourceBytes), gameType: 'V86',
    from: sourceManifest.from, through: sourceManifest.through, cutoffMode: 'historical',
    selectedGameIds: games.map(game => game.gameId), fullWindow: games.length === sourceManifest.games.length, codeSha256 };
  const configHash = hash(JSON.stringify(config));
  const configFile = path.join(out, 'collection.json');
  if (fs.existsSync(configFile)) {
    if (hash(JSON.stringify(read(configFile))) !== configHash) throw new Error('Collection scope or code changed; use another output directory');
  } else write(configFile, config);

  const nativeFetch = globalThis.fetch.bind(globalThis);
  const store = new V86SourceStore(sourceRoot, delay, nativeFetch);
  const gameIds = new Set(games.map(game => game.gameId));
  const raceIds = new Set(games.flatMap(game => game.raceIds));
  const sourceRaces = new Map<string, any>();
  let requests: RequestRecord[] = [];
  let requestFailures: RequestFailure[] = [];
  const capturedRead = async (endpoint: string, file: string) => {
    if (!fs.existsSync(path.join(sourceRoot, file))) throw new Error(`Missing frozen source: ${file}`);
    const capture = await store.get(endpoint, file);
    requests.push({ file, url: capture.url, fetchedAt: capture.fetchedAt, receivedAt: capture.receivedAt,
      status: capture.status, sha256: capture.sha256 });
    return capture.data;
  };
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let raceId: string | undefined;
    try {
      if ((init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() !== 'GET') throw new Error('Only GET is permitted');
      const mapped = mapHistoryRequest(url, gameIds, raceIds);
      raceId = 'raceId' in mapped ? mapped.raceId : undefined;
      const source = raceId ? sourceRaces.get(raceId) : undefined;
      if (mapped.kind === 'history' && !source?.starts.some((start: any) => start.number === mapped.startNumber && !start.scratched)) {
        throw new Error(`Unknown or scratched start: ${url}`);
      }
      if (mapped.kind === 'game' || mapped.kind === 'race') {
        return Response.json(await capturedRead(mapped.endpoint, mapped.file));
      }
      const capture = await store.get(mapped.endpoint, mapped.file);
      requests.push({ file: mapped.file, url: capture.url, fetchedAt: capture.fetchedAt, receivedAt: capture.receivedAt,
        status: capture.status, sha256: capture.sha256 });
      if (mapped.kind === 'history') {
        const expected = source.starts.find((start: any) => start.number === mapped.startNumber);
        assertHistoryIdentity(expected, capture.data);
      } else if (!Array.isArray(capture.data?.starts)) throw new Error(`Invalid extended payload: ${url}`);
      return Response.json(capture.data);
    } catch (error) {
      requestFailures.push({ input: url, error: String(error), at: new Date().toISOString(), raceId });
      throw error;
    }
  }) as typeof fetch;

  const completed: any[] = [];
  const failed: any[] = [];
  const startedAt = new Date().toISOString();
  try {
    for (const [index, game] of games.entries()) {
      const cacheFile = path.join(out, 'games', `${game.gameId}.json`);
      if (fs.existsSync(cacheFile)) {
        const cached = read(cacheFile);
        if (cached.configHash !== configHash || cached.gameId !== game.gameId
          || cached.sha256 !== hash(JSON.stringify(cached.data)) || cached.data.races.length !== game.raceIds.length) {
          throw new Error(`Invalid immutable derived cache: ${cacheFile}`);
        }
        completed.push(cached.data);
        console.log(`[${index + 1}/${games.length}] ${game.gameId}: reused`);
        continue;
      }
      requests = [];
      requestFailures = [];
      clearStartCache(); clearRaceCache(); clearExtendedRaceCache();
      const errors: string[] = [];
      const sourceGame = await capturedRead(`games/${game.gameId}`, game.gameFile);
      for (const race of game.races) {
        const source = await capturedRead(`races/${race.raceId}`, race.raceFile);
        if (source.id !== race.raceId || source.date !== game.date) throw new Error(`Source race identity changed: ${race.raceId}`);
        sourceRaces.set(race.raceId, source);
      }
      let races: V75RaceData[];
      try {
        races = await fetchRaceDataForGame(game.date, { gameId: game.gameId, raceIds: game.raceIds,
          startTime: '', jackpotAmount: 0, track: '' }, 'V86', { forceRefresh: true, requireGameData: true });
      } catch (error) {
        errors.push(`Race inputs: ${String(error)}`);
        races = game.raceIds.map(raceId => fallbackRace(sourceRaces.get(raceId), game.date));
      }
      const collected: any[] = new Array(races.length);
      let next = 0;
      await Promise.all(Array.from({ length: workers }, async () => {
        while (next < races.length) {
          const raceIndex = next++;
          const race = races[raceIndex];
          const active = race.horses.filter(horse => !horse.scratched);
          let rawKmTimes: HorseRawKmTime[] = [];
          try {
            const starts = active.map(horse => ({ horseKey: horse.horseKey,
              horse: { id: horse.horseId, name: horse.name }, number: horse.startNumber,
              postPosition: horse.postPosition, distance: horse.distance,
              driver: { firstName: horse.driver.firstName, lastName: horse.driver.lastName,
                statistics: { winPercentage: horse.driver.winPercentage } } }));
            rawKmTimes = await calculateRawKmTimesForRaceWithId(race.raceId, starts as any, undefined, game.date, 'historical');
          } catch (error) { errors.push(`${race.raceId}: ${String(error)}`); }
          const coverage = active.map(horse => {
            const matching = rawKmTimes.filter(raw => raw.horseKey === horse.horseKey);
            if (matching.length > 1) errors.push(`Duplicate raw horse: ${race.raceId}/${horse.horseKey}`);
            let raw = matching[0];
            if (!raw) { raw = emptyRaw(horse); rawKmTimes.push(raw); errors.push(`Missing raw horse: ${race.raceId}/${horse.horseKey}`); }
            let history: ReturnType<typeof inspectRawHistory>;
            try { history = inspectRawHistory(raw, game.date); }
            catch (error) { errors.push(String(error)); history = { ...inspectRawHistory(undefined, game.date), status: 'invalid_cutoff' }; }
            return { horseKey: horse.horseKey, horseId: horse.horseId, startNumber: horse.startNumber,
              name: horse.name, ...history };
          });
          const outcome = collectOutcomes(sourceRaces.get(race.raceId), sourceGame.races?.find((value: any) => value.id === race.raceId));
          collected[raceIndex] = { race: { raceId: race.raceId, raceNumber: race.raceNumber, raceData: race,
            rawKmTimes, actualResults: outcome.actualResults },
            coverage: { raceId: race.raceId, leg: raceIndex + 1, activeHorses: active.length,
              usableRawTimes: coverage.filter(horse => horse.usableRawTime).length,
              priorDatedHistories: coverage.filter(horse => horse.status === 'prior_dated_history').length,
              completeUsableField: active.length > 0 && coverage.every(horse => horse.usableRawTime && horse.status !== 'invalid_cutoff'),
              completeDatedHistoryField: active.length > 0 && coverage.every(horse => horse.status === 'prior_dated_history'),
              horses: coverage }, outcome: { raceId: race.raceId, leg: raceIndex + 1, ...outcome.sidecar } };
        }
      }));
      const data = { gameId: game.gameId, date: game.date, status: game.status, collectedAt: new Date().toISOString(),
        races: collected.map(value => value.race), coverage: collected.map(value => value.coverage),
        outcomes: collected.map(value => value.outcome), requests, requestFailures, errors };
      const file = requestFailures.length || errors.length ? path.join(out, 'attempts', `${game.gameId}-${stamp()}.json`) : cacheFile;
      write(file, { schema: SCHEMA, configHash, gameId: game.gameId, sha256: hash(JSON.stringify(data)), data });
      (requestFailures.length || errors.length ? failed : completed).push(data);
      console.log(`[${index + 1}/${games.length}] ${game.gameId}: histories ${data.coverage.reduce((sum, race) => sum + race.priorDatedHistories, 0)}/${data.coverage.reduce((sum, race) => sum + race.activeHorses, 0)}, requestFailures=${requestFailures.length}, errors=${errors.length}`);
    }
  } finally { globalThis.fetch = nativeFetch; }

  const allGames = [...completed, ...failed].sort((a, b) => a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId));
  const byDate = new Map<string, Map<string, any>>();
  for (const game of allGames) {
    if (!byDate.has(game.date)) byDate.set(game.date, new Map());
    for (const race of game.races) {
      const previous = byDate.get(game.date)!.get(race.raceId);
      if (previous && hash(JSON.stringify(previous)) !== hash(JSON.stringify(race))) throw new Error(`Conflicting shared race: ${race.raceId}`);
      byDate.get(game.date)!.set(race.raceId, race);
    }
  }
  const dataset = [...byDate.entries()].map(([date, races]) => ({ date, races: [...races.values()] }));
  const datasetBytes = JSON.stringify(dataset) + '\n';
  const complete = failed.length === 0 && completed.length === games.length;
  const runStamp = stamp();
  const datasetFile = path.join(out, complete ? 'calibration-dataset.json' : `incomplete-dataset-${runStamp}.json`);
  if (fs.existsSync(datasetFile)) {
    if (hash(fs.readFileSync(datasetFile)) !== hash(datasetBytes)) throw new Error('Immutable dataset changed; use another output directory');
  } else fs.writeFileSync(datasetFile, datasetBytes, { flag: 'wx' });
  const coverage = allGames.flatMap(game => game.coverage);
  const report = { ...config, configHash, startedAt, completedAt: new Date().toISOString(), complete,
    datasetFile: path.basename(datasetFile), datasetSha256: hash(datasetBytes),
    summary: { selectedGames: games.length, completedGames: completed.length, failedGames: failed.length,
      races: coverage.length, activeHorses: coverage.reduce((sum, race) => sum + race.activeHorses, 0),
      priorDatedHistories: coverage.reduce((sum, race) => sum + race.priorDatedHistories, 0),
      usableRawTimes: coverage.reduce((sum, race) => sum + race.usableRawTimes, 0),
      completeDatedHistoryFields: coverage.filter(race => race.completeDatedHistoryField).length,
      completeUsableFields: coverage.filter(race => race.completeUsableField).length,
      settledEightLegGames: allGames.filter(game => game.races.length === 8 && game.outcomes.every((outcome: any) => outcome.settlementMatchesFinish)).length,
      fullyCoveredEightLegGames: allGames.filter(game => game.races.length === 8 && game.coverage.every((race: any) => race.completeDatedHistoryField)
        && game.outcomes.every((outcome: any) => outcome.settlementMatchesFinish)).length,
      requestFailures: allGames.reduce((sum, game) => sum + game.requestFailures.length, 0) },
    games: allGames.map(game => ({ gameId: game.gameId, date: game.date, coverage: game.coverage,
      outcomes: game.outcomes, requestFailures: game.requestFailures, errors: game.errors })),
    caveat: 'Retrospective collection, not frozen live predictions. Histories use strict dates before the race. Closing markets, final scratches and lifetime/annual statistics are not independently verified pre-deadline snapshots. No model evaluation, fitting or promotion was performed.' };
  write(path.join(out, `run-${runStamp}.json`), report);
  if (complete && !fs.existsSync(path.join(out, 'manifest.json'))) write(path.join(out, 'manifest.json'), report);
  console.log(JSON.stringify({ ...report.summary, complete, out }, null, 2));
  if (!complete) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
