import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import {
  canonicalHistory, checkField, compareFields, historicalSourceRecords, scratchCoverage, sourceUnitChecks, summarizeChecks, type FieldCheck,
} from './spotcheck-data';

const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const root = path.resolve(process.argv[2] ?? 'reports/dataset-spotcheck-2026-09-15');
const output = path.resolve(process.argv[3] ?? root);
fs.mkdirSync(output, { recursive: true });
for (const name of ['checks.json', 'summary.json', 'report.md']) {
  if (fs.existsSync(path.join(output, name))) throw new Error(`Refusing to overwrite ${path.join(output, name)}`);
}
const read = (file: string) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const write = (file: string, value: unknown) => fs.writeFileSync(path.join(output, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const plan = read('selection.json');
const datasetBytes = fs.readFileSync(plan.datasetPath);
if (hash(datasetBytes) !== plan.sourceSha256) throw new Error('Source dataset changed');
const dataset = JSON.parse(datasetBytes.toString('utf8'));
const collection = read('collection.json');
const requests = read('requests.json');
for (const request of requests) {
  if (request.file && hash(fs.readFileSync(path.join(root, request.file))) !== request.sha256) throw new Error(`Response hash mismatch: ${request.file}`);
}
const trainerFile = path.resolve('calibration-dataset-5y-trainer.json');
const trainerBytes = fs.existsSync(trainerFile) ? fs.readFileSync(trainerFile) : null;
const trainerRaces = trainerBytes ? JSON.parse(trainerBytes.toString('utf8')).flatMap((d: any) => d.races) : [];
const horseKey = (horse: any) => String(horse.horseKey ?? horse.horseId);
const mapHorses = (horses: any[]) => new Map(horses.map(h => [horseKey(h), h]));
const time = (t: any) => typeof t?.minutes === 'number' && typeof t?.seconds === 'number'
  ? { minutes: t.minutes, seconds: t.seconds, tenths: t.tenths ?? 0 } : undefined;

const horseFields = [
  'horseKey', 'horseId', 'name', 'startNumber', 'postPosition', 'distance', 'age', 'birthYear', 'sex', 'homeTrack',
  'driver.firstName', 'driver.lastName', 'driver.experience', 'driver.winPercentage', 'driver.winPercentage2025',
  'statistics.startPoints', 'statistics.placePercentage', 'statistics.winPercentage', 'statistics.earningsPerStart',
  'shoes.front', 'shoes.back', 'shoes.frontChanged', 'shoes.backChanged', 'shoes.reported', 'sulky.type',
  'liveOdds', 'betDistribution', 'trainer.firstName', 'trainer.lastName', 'trainer.winPercentage', 'trainer.winPercentage2025',
];
const rawFields = [
  'bestTime', 'rawBestTime', 'bestRecordTime', 'validTimesCount', 'dataSource', 'confidenceMultiplier',
  'usedStatisticsFallback', 'gallopRate', 'gallopCount', 'gallopDates', 'disqualificationCount',
  'lastRaceDate', 'averageOdds', 'lastOdds', 'consistencyScore',
];
const allChecks: Array<FieldCheck & { date: string; raceId: string }> = [];
const sampleSummaries: any[] = [];
let historySourceMatched = 0, historySourceMissing = 0, historyFuture = 0;
let sourceDetailFutureRecords = 0, unknownShoeStarts = 0, suppliedAgeWithoutBirthYear = 0;
let extendedHistoryRecords = 0;

for (const [index, selected] of plan.samples.entries()) {
  const sample = read(`sample-${index + 1}.json`);
  if (sample.status !== 'collected') {
    sampleSummaries.push({ ...selected, status: sample.status, error: sample.error });
    continue;
  }
  const stored = dataset.find((d: any) => d.date === selected.date).races.find((r: any) => r.raceId === selected.raceId);
  const fresh = sample.fresh;
  const checks: FieldCheck[] = [];
  const add = (scope: string, key: string, field: string, a: unknown, b: unknown) => checks.push(checkField(scope, key, field, a, b));
  checks.push(...compareFields('recollection.race', sample.raceId, ['raceId', 'raceNumber', 'distance', 'startMethod', 'track', 'date', 'name'], stored.raceData, fresh.raceData));
  const oldHorses = mapHorses(stored.raceData.horses), newHorses = mapHorses(fresh.raceData.horses);
  const oldRaw = mapHorses(stored.rawKmTimes), newRaw = mapHorses(fresh.rawKmTimes);
  add('recollection.field', sample.raceId, 'horseKeys', [...oldHorses.keys()].sort(), [...newHorses.keys()].sort());
  const winners = (results: any) => Object.entries(results).filter(([, r]: any) => r.position === 1).map(([key]) => key).sort();
  add('recollection.result', sample.raceId, 'winnerKeys', winners(stored.actualResults), winners(fresh.actualResults));
  add('source.race', sample.raceId, 'distance', stored.raceData.distance, sample.rawRace.distance);
  add('source.race', sample.raceId, 'startMethod', stored.raceData.startMethod, sample.rawRace.startMethod);
  add('source.race', sample.raceId, 'track', stored.raceData.track, sample.rawRace.track?.name);
  const gameRace = sample.rawGame.races.find((r: any) => r.id === sample.raceId);
  const extendedRequest = requests.find((r: any) => r.status === 200 && r.url.endsWith(`/races/${sample.raceId}/extended`));
  const extended = extendedRequest ? read(extendedRequest.file) : null;
  const trainerRace = trainerRaces.find((r: any) => r.raceId === sample.raceId);
  const trainerHorses = mapHorses(trainerRace?.raceData?.horses ?? []);
  // Positive horse ids are independently checked below; use start numbers for the winner cross-check.
  const storedWinnerNumbers = winners(stored.actualResults).map(key => oldHorses.get(key)?.startNumber).sort();
  const sourceWinnerNumbers = sample.rawRace.starts.filter((s: any) => (s.result?.finalPosition ?? s.result?.finishOrder) === 1).map((s: any) => s.number).sort();
  add('source.result', sample.raceId, 'winnerStartNumbers', storedWinnerNumbers, sourceWinnerNumbers);

  for (const key of new Set([...oldHorses.keys(), ...newHorses.keys()])) {
    const h = oldHorses.get(key), n = newHorses.get(key), raw = oldRaw.get(key);
    checks.push(...compareFields('recollection.horse', key, horseFields, h, n));
    checks.push(...compareFields('recollection.result', key, ['position', 'kmTime', 'finalOdds'], stored.actualResults[key], fresh.actualResults[key]));
    checks.push(...compareFields('recollection.history', key, rawFields, raw, newRaw.get(key)));
    add('recollection.history', key, 'allTimes', canonicalHistory(raw), canonicalHistory(newRaw.get(key)));
    if (!h) continue;
    const start = sample.rawRace.starts.find((s: any) => s.number === h.startNumber);
    const market = gameRace?.starts.find((s: any) => s.number === h.startNumber);
    const detail = sample.details.find((d: any) => d.horseKey === key)?.data;
    if (!start) {
      add('source.horse', key, 'startPresent', true, false);
      continue;
    }
    const identity = {
      horseId: start.horse?.id, name: start.horse?.name, startNumber: start.number,
      postPosition: start.postPosition, distance: start.distance, age: start.horse?.age, sex: start.horse?.sex,
      driver: { firstName: start.driver?.firstName, lastName: start.driver?.lastName },
      statistics: {
        startPoints: start.horse?.statistics?.life?.startPoints,
        placePercentage: start.horse?.statistics?.life?.placePercentage,
        winPercentage: start.horse?.statistics?.life?.winPercentage,
      },
      sulky: { type: start.horse?.sulky?.type?.code },
      shoes: { reported: start.horse?.shoes?.reported },
    };
    checks.push(...compareFields('source.horse', key, [
      'horseId', 'name', 'startNumber', 'postPosition', 'distance', 'age', 'sex', 'driver.firstName', 'driver.lastName',
      'statistics.startPoints', 'statistics.placePercentage', 'statistics.winPercentage', 'sulky.type', 'shoes.reported',
    ], h, identity));
    const year = Number(sample.date.slice(0, 4));
    const yearStats = start.driver?.statistics?.years?.[String(year)] ?? start.driver?.statistics?.years?.[String(year - 1)];
    add('source.horse', key, 'driver.winPercentage2025', h.driver?.winPercentage2025, yearStats?.winPercentage);
    const rawShoes = start.horse?.shoes;
    for (const side of ['front', 'back']) {
      add('source.horse', key, `shoes.${side}.reportedValue`, h.shoes?.[side], rawShoes?.reported === true ? rawShoes?.[side]?.hasShoe : undefined);
      add('source.horse', key, `shoes.${side}Changed`, h.shoes?.[`${side}Changed`], rawShoes?.[side]?.changed);
    }
    if (rawShoes?.reported === false && h.shoes?.front === false && h.shoes?.back === false) unknownShoeStarts++;
    if (start.horse?.age > 0 && !(h.birthYear > 0)) suppliedAgeWithoutBirthYear++;
    const price = market?.pools?.vinnare?.odds;
    const bets = market?.pools?.[sample.gameType]?.betDistribution;
    add('source.market', key, 'liveOdds', h.liveOdds, typeof price === 'number' && price > 0 ? price / 100 : undefined);
    add('source.market', key, 'betDistribution', h.betDistribution, typeof bets === 'number' ? bets / 100 : undefined);
    if (stored.actualResults[key]) {
      add('source.result', key, 'position', stored.actualResults[key].position, start.result?.finalPosition ?? start.result?.finishOrder);
      add('source.result', key, 'kmTime', time(stored.actualResults[key].kmTime), time(start.result?.kmTime));
      add('source.result', key, 'finalOdds', stored.actualResults[key].finalOdds, start.result?.finalOdds);
    }
    sourceDetailFutureRecords += (detail?.horse?.results?.records ?? []).filter((r: any) => r.date && r.date >= sample.date).length;
    const extendedHorse = extended?.starts?.find((s: any) => s.number === h.startNumber)?.horse;
    const records = historicalSourceRecords(detail?.horse, extendedHorse, Boolean(newRaw.get(key)?.usedExtendedFallback));
    checks.push(...sourceUnitChecks(h, raw, start, records, sample.date));
    const historyMap = new Map(records.map((r: any) => [`${r.race?.id}|${r.date}`, r]));
    for (const t of raw?.allTimes ?? []) {
      if (!(t.raceDate && t.raceDate < sample.date)) historyFuture++;
      const source: any = historyMap.get(`${t.raceId}|${t.raceDate}`);
      const entity = `${key}/${t.raceId ?? t.raceDate}`;
      add('source.history', entity, 'recordPresent', true, Boolean(source));
      if (!source) { historySourceMissing++; continue; }
      historySourceMatched++;
      if (newRaw.get(key)?.usedExtendedFallback) extendedHistoryRecords++;
      add('source.history', entity, 'originalTime', time(t.originalTime), time(source.kmTime));
      add('source.history', entity, 'distance', t.distance, source.start?.distance);
      add('source.history', entity, 'startMethod', t.startMethod, source.race?.startMethod);
      add('source.history', entity, 'finishOrder', t.finishOrder, Number.parseInt(source.place ?? '0', 10) || 0);
      add('source.history', entity, 'postPosition', t.postPosition, source.start?.postPosition);
    }
    const trainer = trainerHorses.get(key);
    if (trainer) checks.push(...compareFields('trainer-file.horse', key,
      ['trainer.firstName', 'trainer.lastName', 'trainer.winPercentage', 'trainer.winPercentage2025'], trainer, n));
  }
  const recollection = checks.filter(c => c.scope.startsWith('recollection.'));
  const differences = recollection.filter(c => !['match', 'both_missing'].includes(c.status));
  sampleSummaries.push({
    date: sample.date, raceId: sample.raceId, status: 'checked', horses: oldHorses.size,
    rawTimes: stored.rawKmTimes.reduce((sum: number, r: any) => sum + (r.allTimes?.length ?? 0), 0),
    scratches: scratchCoverage(stored.raceData.horses, sample.rawRace.starts),
    fieldMatches: checks.find(c => c.field === 'horseKeys')?.status === 'match',
    winnerMatches: checks.find(c => c.field === 'winnerKeys')?.status === 'match',
    sourceWinnerMatches: sourceWinnerNumbers.length > 0 && checks.find(c => c.field === 'winnerStartNumbers')?.status === 'match',
    recollection: summarizeChecks(recollection),
    changedFields: Object.fromEntries([...new Set(differences.map(c => c.field))].sort().map(field => [field, differences.filter(c => c.field === field).length])),
  });
  allChecks.push(...checks.map(c => ({ ...c, date: sample.date, raceId: sample.raceId })));
}

const byScope = Object.fromEntries([...new Set(allChecks.map(c => c.scope))].sort()
  .map(scope => [scope, summarizeChecks(allChecks.filter(c => c.scope === scope))]));
const byField = Object.fromEntries([...new Set(allChecks.map(c => `${c.scope}/${c.field}`))].sort()
  .map(key => [key, summarizeChecks(allChecks.filter(c => `${c.scope}/${c.field}` === key))]));
const summary = {
  analyzedAt: new Date().toISOString(), sourceSha256: plan.sourceSha256,
  analysisSourceHashes: Object.fromEntries(['scripts/analyze-spotcheck.ts', 'scripts/spotcheck-data.ts'].map(file => [file, hash(fs.readFileSync(file))])),
  trainerSourceSha256: trainerBytes ? hash(trainerBytes) : null,
  http: { attempts: requests.length, successes: requests.filter((r: any) => r.status >= 200 && r.status < 300).length, errors: requests.filter((r: any) => r.error || r.status >= 400).length },
  samples: sampleSummaries, byScope, byField,
  history: { sourceMatched: historySourceMatched, extendedSourceMatched: extendedHistoryRecords, sourceMissing: historySourceMissing, sameDayOrFutureStored: historyFuture, sameDayOrFutureInUnfilteredFreshDetails: sourceDetailFutureRecords },
  unknownShoeStarts, suppliedAgeWithoutBirthYear,
  scratches: {
    storedEntries: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.storedEntries ?? 0), 0),
    activeStarts: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.activeStarts ?? 0), 0),
    scratchedEntries: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.scratchedEntries ?? 0), 0),
    missingStoredScratchFlag: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.missingStoredScratchFlag ?? 0), 0),
    missingOdds: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.missingOdds ?? 0), 0),
    missingOddsOnScratched: sampleSummaries.reduce((sum, s) => sum + (s.scratches?.missingOddsOnScratched ?? 0), 0),
    completeOddsIncludingScratched: sampleSummaries.filter(s => s.scratches?.completeOddsIncludingScratched).length,
    completeOddsActiveOnly: sampleSummaries.filter(s => s.scratches?.completeOddsActiveOnly).length,
  },
  limitations: [
    'Random date sample, then one random race per date; not a uniform sample of horse starts.',
    'Ten races do not certify the entire dataset or estimate small model improvements.',
    'Fresh historical API responses are not proof of availability at a pre-race prediction timestamp.',
    'Same pipeline on both sides can reproduce the same bug; source.units checks compare independently with API fields.',
    'A source-missing field with a stored fallback is not automatically historical data corruption.',
    'Trainer fields newly present in the baseline recollection are checked separately against the existing trainer-enriched file.',
    'Scratch status is taken from explicit API flags, never inferred from missing odds or missing results. Its pre-race announcement timestamp is not known.',
  ],
};
write('checks.json', allChecks);
write('summary.json', summary);
const rows = sampleSummaries.map(s => `| ${s.date} | ${s.raceId} | ${s.horses ?? '-'} | ${s.scratches?.scratchedEntries ?? '-'} | ${s.winnerMatches ? 'yes' : 'no'} | ${s.recollection?.different ?? '-'} | ${JSON.stringify(s.changedFields ?? {})} |`);
const scopeRows = Object.entries(byScope).map(([scope, counts]) => `| ${scope} | ${counts.match} | ${counts.different} | ${counts.stored_missing} | ${counts.fresh_missing} | ${counts.both_missing} |`);
const report = [
  '# Random dataset spotcheck', '', `Source SHA256: \`${plan.sourceSha256}\``, '', plan.method, '',
  `Collected ${collection.outcomes.filter((s: any) => s.status === 'collected').length}/10 samples through ${summary.http.attempts} new HTTP requests.`, '',
  '| Date | Race | Entries | Scratched | Winner matches | Changed existing values | All changed/added/missing fields |',
  '| --- | --- | ---: | ---: | --- | ---: | --- |', ...rows, '',
  '| Check group | Match | Different | Stored missing | Fresh missing | Both missing |',
  '| --- | ---: | ---: | ---: | ---: | ---: |', ...scopeRows, '',
  '## Independent checks', '',
  `Historical source records matched: ${historySourceMatched} (${extendedHistoryRecords} from the separately fetched extended endpoint); unavailable: ${historySourceMissing}; stored same-day/future records: ${historyFuture}.`,
  `Fresh unfiltered horse details contain ${sourceDetailFutureRecords} records on/after the historical race date; those must not enter historical predictions.`,
  `Unreported shoe configurations stored as barefoot: ${unknownShoeStarts}. Source ages without usable stored birth years: ${suppliedAgeWithoutBirthYear}.`, '',
  `The source explicitly marks ${summary.scratches.scratchedEntries}/${summary.scratches.storedEntries} entries as scratched; the stored flag is missing on ${summary.scratches.missingStoredScratchFlag} of those.`,
  `Missing prices occur on ${summary.scratches.missingOddsOnScratched}/${summary.scratches.missingOdds} scratched entries. Complete odds fields: ${summary.scratches.completeOddsIncludingScratched}/10 with scratched entries included, ${summary.scratches.completeOddsActiveOnly}/10 among actual starters.`, '',
  'Inspect source.units in summary.json and checks.json for decimal-odds and earnings-unit comparisons.', '',
  '## Limitations', '', ...summary.limitations.map(l => `- ${l}`), '',
  '## Reproduction', '',
  '```powershell',
  `npx tsx scripts/spotcheck-dataset.ts --selection ${path.relative(process.cwd(), path.join(root, 'selection.json')).split(path.sep).join('/')} --out reports/dataset-spotcheck-new-run`,
  'npx tsx scripts/analyze-spotcheck.ts reports/dataset-spotcheck-new-run',
  '```', '',
].join('\n');
fs.writeFileSync(path.join(output, 'report.md'), report, { flag: 'wx' });
console.log(JSON.stringify({ samples: sampleSummaries, byScope, history: summary.history, http: summary.http, scratches: summary.scratches, unknownShoeStarts, suppliedAgeWithoutBirthYear }, null, 2));
