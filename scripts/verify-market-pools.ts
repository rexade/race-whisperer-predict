import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';

const datasetFile = 'calibration-dataset-5y-repaired-v2.json';
const datasetBytes = fs.readFileSync(datasetFile);
const dataset = JSON.parse(datasetBytes.toString('utf8'));
const root = path.resolve(process.argv[2] ?? 'reports/dataset-repair-2026-09-15/market-pool-check');
if (fs.existsSync(root)) throw new Error('Use a new output directory');
fs.mkdirSync(root, { recursive: true });
const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const requests: any[] = [];
const targets: any[] = [];
const resultDifferences: any[] = [];
for (const day of dataset) for (const race of day.races) {
  const raw = JSON.parse(fs.readFileSync(`reports/dataset-repair-2026-09-15/source/races/${race.raceId}.json`, 'utf8')).race;
  const differences = race.raceData.horses.filter((h: any) => h.scratched !== true).flatMap((h: any) => {
    const resultOdds = raw.starts.find((s: any) => s.number === h.startNumber).result.finalOdds;
    return resultOdds !== h.liveOdds ? [{ raceId: race.raceId, horseKey: h.horseKey, startNumber: h.startNumber,
      poolOdds: h.liveOdds, resultOdds, oneDecimalTruncation: Math.abs(Math.floor(h.liveOdds * 10 + 1e-8) / 10 - resultOdds) < 1e-8 }] : [];
  });
  if (differences.length) {
    targets.push({ ...race, date: day.date });
    resultDifferences.push(...differences);
  }
}
write('selection.json', { createdAt: new Date().toISOString(), datasetSha256: hash(datasetBytes),
  method: 'Targeted verification of every race whose stored win-pool price differs from the freshly fetched result finalOdds. Not a random sample.',
  raceIds: targets.map(r => r.raceId), resultDifferences });

async function fetchSource(endpoint: string) {
  const url = `https://www.atg.se/services/racinginfo/v1/api/${endpoint}`;
  const fetchedAt = new Date().toISOString();
  const response = await fetch(url, { headers: { 'cache-control': 'no-cache', accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  const body = await response.text();
  const file = `response-${String(requests.length + 1).padStart(3, '0')}.json`;
  fs.writeFileSync(path.join(root, file), body, { flag: 'wx' });
  requests.push({ url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status, file, sha256: hash(body) });
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
  await new Promise(resolve => setTimeout(resolve, 250));
  return JSON.parse(body);
}

async function main() {
  const checks: any[] = [];
  const dates = [...new Set<string>(targets.map(r => r.date))];
  for (const [index, date] of dates.entries()) {
    const calendar = await fetchSource(`calendar/day/${date}`);
    const games = ['V75', 'V85'].flatMap(type => (calendar.games?.[type] ?? []).map((g: any) => ({ ...g, type })));
    const loaded = new Map<string, any>();
    for (const race of targets.filter(r => r.date === date)) {
      const candidates = games.filter(g => g.races?.includes(race.raceId));
      if (candidates.length !== 1) throw new Error(`Ambiguous source game: ${race.raceId}`);
      const game = candidates[0];
      if (!loaded.has(game.id)) loaded.set(game.id, await fetchSource(`games/${game.id}`));
      const raw = loaded.get(game.id).races.find((r: any) => r.id === race.raceId);
      if (!raw) throw new Error(`Race absent from game: ${race.raceId}`);
      for (const h of race.raceData.horses.filter((h: any) => h.scratched !== true)) {
        const start = raw.starts.find((s: any) => s.number === h.startNumber);
        const freshOdds = start?.pools?.vinnare?.odds / 100;
        const freshBets = start?.pools?.[game.type]?.betDistribution / 100;
        checks.push({ raceId: race.raceId, horseKey: h.horseKey, gameId: game.id, oldOdds: h.liveOdds, freshOdds,
          oldBets: h.betDistribution, freshBets, oddsMatch: h.liveOdds === freshOdds, betsMatch: h.betDistribution === freshBets });
      }
    }
    console.log(`[${index + 1}/${dates.length}] ${date}`);
  }
  const differences = checks.filter(c => !c.oddsMatch || !c.betsMatch);
  const summary = { completedAt: new Date().toISOString(), datasetSha256: hash(datasetBytes),
    resultOddsDifferences: resultDifferences.length, resultOddsOneDecimalTruncations: resultDifferences.filter(d => d.oneDecimalTruncation).length,
    dates: dates.length, races: targets.length, horseStarts: checks.length, httpRequests: requests.length,
    oddsMatches: checks.filter(c => c.oddsMatch).length, betsMatches: checks.filter(c => c.betsMatch).length,
    differences, checks };
  write('summary.json', summary);
  console.log(JSON.stringify({ ...summary, checks: undefined, differences: differences.slice(0, 10) }, null, 2));
  if (differences.length) process.exitCode = 1;
}

main().catch(error => { write('error.json', { error: String(error) }); console.error(error); process.exitCode = 1; })
  .finally(() => write('requests.json', requests));
