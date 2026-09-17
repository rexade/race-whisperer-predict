import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { marginForm, parseMargin, type MarginRace } from './margin-form-data';

const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const datasetFile = 'calibration-dataset-5y-repaired-v2.json';
const bytes = fs.readFileSync(datasetFile);
const dataset = JSON.parse(bytes.toString());
const source = 'reports/dataset-repair-2026-09-15/source/races';
const races = new Map<string, MarginRace>();
const sources: Array<{ file: string; sha256: string }> = [];
const labels: Record<string, number> = {};
for (const file of fs.readdirSync(source).filter(f => f.endsWith('.json')).sort()) {
  const data = fs.readFileSync(path.join(source, file));
  const record = JSON.parse(data.toString());
  if (sha(JSON.stringify(record.race)) !== record.sha256) throw new Error(`Invalid source: ${file}`);
  if (races.has(record.race.id)) throw new Error('Duplicate race');
  races.set(record.race.id, record.race);
  sources.push({ file, sha256: sha(data) });
  const label = parseMargin(record.race.result?.victoryMargin).kind;
  labels[label] = (labels[label] ?? 0) + 1;
}
const rows: any[] = [];
const missing = new Set<string>();
for (const day of dataset) for (const race of day.races) {
  for (const horse of race.raceData.horses.filter((h: any) => !h.scratched)) {
    const raw = race.rawKmTimes.find((h: any) => h.horseId === horse.horseId);
    const history = raw?.allTimes ?? [];
    const form = marginForm(horse.horseId, day.date, history, races);
    for (const h of history) if (h.raceDate < day.date && h.raceId && !races.has(h.raceId)) missing.add(h.raceId);
    rows.push({ date: day.date, raceId: race.raceId, horseId: horse.horseId, ...form });
  }
}
const summarize = (items: typeof rows) => ({
  horseStarts: items.length,
  historicalStarts: items.reduce((n, r) => n + r.starts, 0),
  linkedHistoricalStarts: items.reduce((n, r) => n + r.linked, 0),
  historicalWins: items.reduce((n, r) => n + r.wins, 0),
  measuredHistoricalWins: items.reduce((n, r) => n + r.measuredWins, 0),
  horseStartsWithMeasuredWin: items.filter(r => r.measuredWins > 0).length,
  horseStartsWithNumericMargin: items.filter(r => r.numericWins > 0).length,
});
const out = process.argv[2] ?? 'reports/margin-form-2026-09-16/initial';
if (fs.existsSync(out)) throw new Error('Use a new output directory');
fs.mkdirSync(out, { recursive: true });
const summary = { datasetFile, datasetSha256: sha(bytes), sourceRaces: races.size, labels,
  overall: summarize(rows), byYear: Object.fromEntries([...new Set(rows.map(r => r.date.slice(0, 4)))].map(year => [year, summarize(rows.filter(r => r.date.startsWith(year)))])),
  missingHistoricalRaceIds: missing.size,
  limitations: ['Coverage only; not a predictive-lift experiment.', 'History is the existing filtered allTimes, not every prior start.', 'Event-date ordering does not prove historical publication timestamps.', 'Missing margins remain null; numeric lengths are not seconds.'] };
fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(out, 'sources.json'), JSON.stringify(sources, null, 2));
fs.writeFileSync(path.join(out, 'features.jsonl'), rows.map(r => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(out, 'missing-races.json'), JSON.stringify([...missing].sort(), null, 2));
console.log(JSON.stringify(summary, null, 2));
