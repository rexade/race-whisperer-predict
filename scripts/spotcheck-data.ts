import { randomInt } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export interface SpotcheckSelection {
  date: string;
  raceId: string;
  horseKeys: string[];
}

export function selectSpotchecks(
  dataset: any[], count: number, draw: (maximum: number) => number = randomInt,
): SpotcheckSelection[] {
  const dates = [...dataset].sort((a, b) => a.date.localeCompare(b.date));
  if (new Set(dates.map(d => d.date)).size !== dates.length) throw new Error('Duplicate dates');
  if (!Number.isInteger(count) || count < 1 || count > dates.length) throw new Error('Invalid sample count');
  if (dates.some(d => !d.races?.length)) throw new Error('Empty source date');
  const selected: SpotcheckSelection[] = [];
  for (let i = 0; i < count; i++) {
    const j = i + draw(dates.length - i);
    [dates[i], dates[j]] = [dates[j], dates[i]];
    const day = dates[i];
    const races = [...day.races].sort((a, b) => a.raceId.localeCompare(b.raceId));
    const race = races[draw(races.length)];
    selected.push({
      date: day.date, raceId: race.raceId,
      horseKeys: race.raceData.horses.map((h: any) => String(h.horseKey ?? h.horseId)).sort(),
    });
  }
  return selected.sort((a, b) => a.date.localeCompare(b.date));
}

export interface FieldCheck {
  scope: string;
  entity: string;
  field: string;
  stored: unknown;
  fresh: unknown;
  status: 'match' | 'different' | 'stored_missing' | 'fresh_missing' | 'both_missing';
}

export function checkField(scope: string, entity: string, field: string, stored: unknown, fresh: unknown): FieldCheck {
  const a = stored ?? null, b = fresh ?? null;
  const equal = typeof a === 'number' && typeof b === 'number'
    ? Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
    : isDeepStrictEqual(a, b);
  return {
    scope, entity, field, stored: a, fresh: b,
    status: a === null && b === null ? 'both_missing' : a === null ? 'stored_missing'
      : b === null ? 'fresh_missing' : equal ? 'match' : 'different',
  };
}

export function fieldValue(value: any, field: string): unknown {
  return field.split('.').reduce((v, key) => v?.[key], value);
}

export function compareFields(scope: string, entity: string, fields: string[], stored: any, fresh: any): FieldCheck[] {
  return fields.map(field => checkField(scope, entity, field, fieldValue(stored, field), fieldValue(fresh, field)));
}

const timeFields = ['raceDate', 'raceId', 'distance', 'startMethod', 'finishOrder', 'postPosition', 'originalTime', 'normalizedTime', 'valid'];

export function canonicalHistory(raw: any): unknown[] {
  return (raw?.allTimes ?? []).map((t: any) => Object.fromEntries(timeFields.map(key => [key, t[key] ?? null])))
    .sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
}

export function priorRecords(records: any[], date: string): any[] {
  return records.filter(r => typeof r.date === 'string' && Number.isFinite(Date.parse(r.date)) && r.date.slice(0, 10) < date);
}

export function historicalSourceRecords(detailHorse: any, extendedHorse: any, usedExtended: boolean): any[] {
  return (usedExtended ? extendedHorse : detailHorse)?.results?.records ?? [];
}

export function scratchCoverage(horses: any[], apiStarts: any[]) {
  const scratchedNumbers = new Set(apiStarts.filter(s => s.scratched === true).map(s => s.number));
  const scratched = horses.filter(h => scratchedNumbers.has(h.startNumber));
  const active = horses.filter(h => !scratchedNumbers.has(h.startNumber));
  const priced = (h: any) => Number.isFinite(h.liveOdds) && h.liveOdds > 1;
  const missingOdds = horses.filter(h => !priced(h));
  return {
    storedEntries: horses.length, activeStarts: active.length, scratchedEntries: scratched.length,
    missingStoredScratchFlag: scratched.filter(h => typeof h.scratched !== 'boolean').length,
    missingOdds: missingOdds.length,
    missingOddsOnScratched: missingOdds.filter(h => scratchedNumbers.has(h.startNumber)).length,
    completeOddsIncludingScratched: horses.length >= 2 && horses.every(priced),
    completeOddsActiveOnly: active.length >= 2 && active.every(priced),
    scratchedStartNumbers: scratched.map(h => h.startNumber).sort((a, b) => a - b),
  };
}

export function summarizeChecks(checks: FieldCheck[]): Record<string, number> {
  const result = { match: 0, different: 0, stored_missing: 0, fresh_missing: 0, both_missing: 0 };
  for (const check of checks) result[check.status]++;
  return result;
}

export function sourceUnitChecks(horse: any, raw: any, start: any, records: any[], date: string): FieldCheck[] {
  const key = String(horse.horseKey ?? horse.horseId);
  const life = start?.horse?.statistics?.life;
  const oddsRecords = priorRecords(records, date)
    .filter(r => typeof r.odds === 'number' && Number.isFinite(r.odds) && r.odds > 0);
  const mean = oddsRecords.length ? oddsRecords.reduce((sum, r) => sum + r.odds, 0) / oddsRecords.length / 100 : undefined;
  const latest = [...oddsRecords].sort((a, b) => b.date.localeCompare(a.date))[0];
  return [
    checkField('source.units', key, 'earningsPerStart.api', horse.statistics?.earningsPerStart, life?.earningsPerStart),
    checkField('source.units', key, 'earningsPerStart.fromTotal', horse.statistics?.earningsPerStart,
      Number.isFinite(life?.earnings) && life?.starts > 0 ? Math.round(life.earnings / life.starts) : undefined),
    checkField('source.units', key, 'averageOdds.decimal', raw?.averageOdds, mean),
    checkField('source.units', key, 'lastOdds.decimal', raw?.lastOdds, latest ? latest.odds / 100 : undefined),
  ];
}
