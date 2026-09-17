import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { canonicalHistory, checkField, historicalSourceRecords, scratchCoverage, sourceUnitChecks, summarizeChecks } from './spotcheck-data';

const root = path.resolve('reports/dataset-spotcheck-2026-09-15');
const datasetPath = path.resolve(process.argv[2] ?? 'calibration-dataset-5y-repaired-v2.json');
const output = path.resolve(process.argv[3] ?? 'reports/dataset-repair-2026-09-15/spotcheck.json');
if (fs.existsSync(output)) throw new Error('Use a new verification output');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const sha = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const requests = read('requests.json');
for (const request of requests) {
  if (request.file && sha(fs.readFileSync(path.join(root, request.file))) !== request.sha256) throw new Error(`Source hash mismatch: ${request.file}`);
}
const bytes = fs.readFileSync(datasetPath);
const dataset = JSON.parse(bytes.toString('utf8'));
const checks: any[] = [], samples: any[] = [];
let histories = 0;
for (const [index, selected] of read('selection.json').samples.entries()) {
  const sample = read(`sample-${index + 1}.json`);
  if (sample.status !== 'collected' || sample.raceId !== selected.raceId) throw new Error('Sample mismatch');
  const race = dataset.find((d: any) => d.date === sample.date)?.races.find((r: any) => r.raceId === sample.raceId);
  if (!race || race.repairSchema !== 2) throw new Error(`Unrepaired race: ${sample.raceId}`);
  const add = (scope: string, key: string, field: string, stored: unknown, expected: unknown) =>
    checks.push({ ...checkField(scope, key, field, stored, expected), raceId: race.raceId });
  const gameRace = sample.rawGame.races.find((r: any) => r.id === race.raceId);
  const extendedRequest = requests.find((r: any) => r.status === 200 && r.url.endsWith(`/races/${race.raceId}/extended`));
  const extended = extendedRequest ? read(extendedRequest.file) : null;
  const raw = new Map<string, any>(race.rawKmTimes.map((h: any) => [String(h.horseKey ?? h.horseId), h]));
  const priorRaw = new Map<string, any>(sample.fresh.rawKmTimes.map((h: any) => [String(h.horseKey ?? h.horseId), h]));
  const countBefore = checks.length;
  add('field', race.raceId, 'programNumbers', race.raceData.horses.map((h: any) => h.startNumber).sort(), sample.rawRace.starts.map((s: any) => s.number).sort());
  const sourceWinners = sample.rawRace.starts.filter((s: any) => (s.result?.finalPosition ?? s.result?.finishOrder) === 1).map((s: any) => s.number).sort();
  const winners = race.raceData.horses.filter((h: any) => race.actualResults[h.horseKey]?.position === 1).map((h: any) => h.startNumber).sort();
  add('result', race.raceId, 'winnerNumbers', winners, sourceWinners);
  for (const h of race.raceData.horses) {
    const start = sample.rawRace.starts.find((s: any) => s.number === h.startNumber);
    const key = h.horseKey;
    add('horse', key, 'scratched', h.scratched, start.scratched === true);
    for (const field of ['age', 'sex', 'name']) add('horse', key, field, h[field], start.horse[field]);
    for (const field of ['startPoints', 'placePercentage', 'winPercentage']) {
      add('horse', key, `statistics.${field}`, h.statistics[field], start.horse.statistics?.life?.[field]);
    }
    const sourceShoes = start.horse.shoes;
    for (const side of ['front', 'back']) {
      add('equipment', key, side, h.shoes[side], sourceShoes?.reported === false ? undefined : sourceShoes?.[side]?.hasShoe);
      add('equipment', key, `${side}Changed`, h.shoes[`${side}Changed`], sourceShoes?.reported === false ? undefined : sourceShoes?.[side]?.changed);
    }
    add('equipment', key, 'sulky', h.sulky.type, start.horse.sulky?.reported === false ? '' : start.horse.sulky?.type?.code ?? '');
    const trainer = start.horse.trainer ?? start.trainer;
    const year = Number(sample.date.slice(0, 4));
    add('trainer', key, 'name', `${h.trainer?.firstName} ${h.trainer?.lastName}`, `${trainer?.firstName ?? ''} ${trainer?.lastName ?? ''}`);
    add('trainer', key, 'winPercentage', h.trainer?.winPercentage2025,
      (trainer?.statistics?.years?.[year] ?? trainer?.statistics?.years?.[year - 1])?.winPercentage ?? 0);
    const market = gameRace.starts.find((s: any) => s.number === h.startNumber);
    const odds = market?.pools?.vinnare?.odds;
    const bets = market?.pools?.[sample.gameType]?.betDistribution;
    add('market', key, 'odds', h.liveOdds, typeof odds === 'number' && odds > 0 ? odds / 100 : undefined);
    add('market', key, 'bets', h.betDistribution, typeof bets === 'number' ? bets / 100 : undefined);
    const detail = sample.details.find((d: any) => d.horseKey === key)?.data?.horse;
    const extendedHorse = extended?.starts?.find((s: any) => s.number === h.startNumber)?.horse;
    const records = historicalSourceRecords(detail, extendedHorse, Boolean(priorRaw.get(key)?.usedExtendedFallback));
    // Explicit earningsPerStart is authoritative; totals can differ by one ore through rounding.
    checks.push(...sourceUnitChecks(h, raw.get(key), start, records, sample.date)
      .filter(c => c.field !== 'earningsPerStart.fromTotal').map(c => ({ ...c, raceId: race.raceId })));
    add('history', key, 'unchangedTimes', canonicalHistory(raw.get(key)), canonicalHistory(priorRaw.get(key)));
    const sourceRecords = new Map(records.map((r: any) => [`${r.race?.id}|${r.date}`, r]));
    for (const t of raw.get(key)?.allTimes ?? []) {
      histories++;
      const record = sourceRecords.get(`${t.raceId}|${t.raceDate}`);
      add('history', key, 'recordPresent', true, Boolean(record));
      add('history', key, 'strictlyPrior', true, Boolean(t.raceDate && t.raceDate < sample.date));
      add('history', key, 'originalTime', t.originalTime, record?.kmTime);
    }
  }
  samples.push({ date: sample.date, raceId: sample.raceId,
    coverage: scratchCoverage(race.raceData.horses, sample.rawRace.starts), checks: summarizeChecks(checks.slice(countBefore)) });
}
const failures = checks.filter(c => !['match', 'both_missing'].includes(c.status));
const result = { createdAt: new Date().toISOString(), datasetPath, datasetSha256: sha(bytes),
  scriptSha256: sha(fs.readFileSync('scripts/verify-repaired-samples.ts')), samples,
  summary: summarizeChecks(checks), historicalRecords: histories, failures, checks,
  policy: 'Same 10 randomly preselected dates. Independently checked against saved fresh raw ATG responses, not against the repaired parser.' };
fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ output, summary: result.summary, historicalRecords: histories, failures: failures.slice(0, 15) }, null, 2));
if (failures.length) process.exitCode = 1;
