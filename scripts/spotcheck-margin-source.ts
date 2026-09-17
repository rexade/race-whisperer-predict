import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { parseMargin } from './margin-form-data';

const hash = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const seed = 'margin-source-20260916';
const out = process.argv[2] ?? 'reports/margin-form-2026-09-16/spotcheck';
const write = (name: string, value: unknown) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2), { flag: 'wx' });
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  if (fs.existsSync(out)) throw new Error('Use a new output directory');
  const missingBytes = fs.readFileSync('reports/margin-form-2026-09-16/initial/missing-races.json');
  const missing: string[] = JSON.parse(missingBytes.toString());
  const datasetBytes = fs.readFileSync('calibration-dataset-5y-repaired-v2.json');
  const dataset = JSON.parse(datasetBytes.toString());
  const group = (id: string) => id.slice(0, 4) < '2021' ? 'before2021' : id.slice(0, 4);
  const groups = [...new Set(missing.map(group))].sort();
  const selected = groups.flatMap(year => missing.filter(id => group(id) === year)
    .sort((a, b) => hash(seed + a).localeCompare(hash(seed + b))).slice(0, year === 'before2021' ? 10 : 15));
  if (selected.length !== 100) throw new Error('Unexpected sample size');
  const expected = new Map(selected.map(id => [id, new Map<number, Set<number>>() ]));
  for (const day of dataset) for (const race of day.races) for (const horse of race.rawKmTimes) {
    for (const h of horse.allTimes ?? []) {
      if (!(h.raceDate < day.date) || h.raceId?.slice(0, 10) !== h.raceDate) continue;
      const horses = expected.get(h.raceId);
      if (!horses) continue;
      const places = horses.get(horse.horseId) ?? new Set<number>();
      if (h.finishOrder !== undefined) places.add(h.finishOrder);
      horses.set(horse.horseId, places);
    }
  }
  fs.mkdirSync(out, { recursive: true });
  write('manifest.json', { seed, datasetSha256: hash(datasetBytes), missingSha256: hash(missingBytes),
    sampling: '15 per year 2021-2026, plus 10 before 2021; deterministic SHA256 ordering; not population-weighted',
    createdAt: new Date().toISOString(), selected });
  const results: any[] = [];
  for (const [index, id] of selected.entries()) {
    const url = `https://www.atg.se/services/racinginfo/v1/api/races/${id}`;
    let result: any = { id, group: group(id), url, ok: false };
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const fetchedAt = new Date().toISOString();
        const response = await fetch(url, { headers: { accept: 'application/json', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(20000) });
        const body = await response.text();
        write(`${id}-attempt${attempt}.json`, { url, fetchedAt, receivedAt: new Date().toISOString(), status: response.status, sha256: hash(body), body });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const race = JSON.parse(body);
        if (race.id !== id || !Array.isArray(race.starts)) throw new Error('Wrong race identity or missing starts');
        const horses = [...expected.get(id)!].map(([horseId, places]) => {
          const start = race.starts.find((s: any) => s.horse?.id === horseId);
          return { horseId, expectedFinishOrders: [...places], found: Boolean(start), actualFinishOrder: start?.result?.finishOrder,
            finishMatches: places.size === 1 && places.has(start?.result?.finishOrder) };
        });
        result = { ...result, ok: true, margin: parseMargin(race.result?.victoryMargin), rawMargin: race.result?.victoryMargin ?? null,
          winnerCount: race.starts.filter((s: any) => s.result?.place === 1).length, horses };
        break;
      } catch (error) {
        result.error = String(error);
        if (attempt < 2) await sleep(1500);
      }
    }
    results.push(result);
    write(`${id}-check.json`, result);
    if ((index + 1) % 10 === 0) console.log(`${index + 1}/100 fetched; ${results.filter(r => r.ok).length} valid races`);
    await sleep(300);
  }
  const summarize = (rows: any[]) => ({ sampled: rows.length, fetched: rows.filter(r => r.ok).length,
    usableMargin: rows.filter(r => r.ok && !['missing', 'unknown'].includes(r.margin.kind)).length,
    withWinner: rows.filter(r => r.ok && r.winnerCount > 0).length,
    expectedHorseLinks: rows.reduce((n, r) => n + expected.get(r.id)!.size, 0),
    foundHorseLinks: rows.flatMap(r => r.horses ?? []).filter(h => h.found).length,
    matchingFinishLinks: rows.flatMap(r => r.horses ?? []).filter(h => h.finishMatches).length });
  const summary = { overall: summarize(results), byGroup: Object.fromEntries(groups.map(year => [year, summarize(results.filter(r => r.group === year))])),
    failures: results.filter(r => !r.ok), mismatches: results.filter(r => r.ok && r.horses.some((h: any) => !h.found || !h.finishMatches)),
    limitation: 'Tests present-day availability of historical results, not predictive signal or as-of publication timestamps.' };
  write('summary.json', summary);
  console.log(JSON.stringify(summary, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
