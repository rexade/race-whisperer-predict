import { describe, expect, it } from 'vitest';
import type { ATGHistoricalRecord } from '../atgHistoricalApi';
import { processHistoricalRecords } from '../atgHistoricalApi';
import { mergeHistoricalRecords } from '../utils/mergeHistoricalRecords';
import { createRecordKey } from '../utils/robustTimeConversion';

const record = (id: string, date = '2026-04-20', extra: Partial<ATGHistoricalRecord> = {}): ATGHistoricalRecord => ({
  date,
  kmTime: { minutes: 1, seconds: 14, tenths: 2 },
  place: '1',
  race: { id, startMethod: 'auto' },
  track: { name: 'Solvalla' },
  start: { distance: 2140 },
  ...extra,
});
const meta = (value: ATGHistoricalRecord) => (value as any).meta;

describe('mergeHistoricalRecords', () => {
  it('deduplicates the same race across channels, preserves new events and does not mutate inputs', () => {
    const detail = [record('r1')];
    const extended = [record('r1'), record('r2', '2026-04-10')];
    const before = structuredClone([detail, extended]);
    const merged = mergeHistoricalRecords(detail, extended);

    expect(merged.map(item => item.race.id)).toEqual(['r1', 'r2']);
    expect(meta(merged[0])).toMatchObject({ source: 'results', historySources: ['detail', 'extended'], extended: true });
    expect(meta(merged[1])).toMatchObject({ source: 'results', historySources: ['extended'], extended: true });
    expect([detail, extended]).toEqual(before);
  });

  it('enriches a missing historical post position only from the verified same event', () => {
    const merged = mergeHistoricalRecords([record('r1')], [record('r1', '2026-04-20', { start: { distance: 2140, postPosition: 7 } })]);

    expect(merged).toHaveLength(1);
    expect(merged[0].start.postPosition).toBe(7);
  });

  it('does not invent missing fields when both channels lack them', () => {
    const merged = mergeHistoricalRecords([record('r1')], [record('r1')]);
    expect(merged[0].start).not.toHaveProperty('postPosition');
  });

  it('keeps primary conflicting values and reports time, distance and method conflicts', () => {
    const primary = record('r1');
    const secondary = record('r1', primary.date, {
      kmTime: { minutes: 1, seconds: 10, tenths: 0 },
      start: { distance: 1640, postPosition: 8 },
      race: { id: 'r1', startMethod: 'volte' },
    });
    const merged = mergeHistoricalRecords([primary], [secondary]);

    expect(merged).toHaveLength(1);
    expect(merged[0].kmTime).toEqual(primary.kmTime);
    expect(merged[0].start.distance).toBe(2140);
    expect(merged[0].race.startMethod).toBe('auto');
    expect(meta(merged[0]).historyConflicts).toEqual(expect.arrayContaining(['kmTime', 'start.distance', 'race.startMethod']));
  });

  it.each(['galloped', 'disqualified'] as const)('never clears a %s flag from either channel', flag => {
    const forward = mergeHistoricalRecords([record('r1', undefined, { [flag]: false })], [record('r1', undefined, { [flag]: true })]);
    const reverse = mergeHistoricalRecords([record('r1', undefined, { [flag]: true })], [record('r1', undefined, { [flag]: false })]);
    expect(forward[0][flag]).toBe(true);
    expect(reverse[0][flag]).toBe(true);
    expect(meta(forward[0]).historyConflicts).toContain(flag);
    expect(processHistoricalRecords(forward, 'Flagged', '2026-05-01').records).toEqual([]);
  });

  it('does not combine parts of conflicting time objects', () => {
    const partial = record('r1', undefined, { kmTime: { minutes: 1, seconds: 14 } as any });
    const merged = mergeHistoricalRecords([partial], [record('r1')]);
    expect(merged[0].kmTime).toEqual({ minutes: 1, seconds: 14 });
    expect(meta(merged[0]).historyConflicts).toContain('kmTime');
  });

  it('never merges different nonempty IDs even when the performance is equal', () => {
    expect(mergeHistoricalRecords([record('r1')], [record('r2')])).toHaveLength(2);
  });

  it('never merges the same ID across different dates', () => {
    expect(mergeHistoricalRecords([record('r1')], [record('r1', '2026-04-19')])).toHaveLength(2);
  });

  it('retains ID-less records on different dates, even with exactly the same time', () => {
    const merged = mergeHistoricalRecords([record('')], [record('', '2026-04-19')]);
    expect(merged).toHaveLength(2);
    expect(merged.map(item => item.race.id)).toEqual(['', '']);
  });

  it('matches a uniquely identifiable ID-less performance without inventing an event ID', () => {
    const merged = mergeHistoricalRecords([record('')], [record('', undefined, { start: { distance: 2140, postPosition: 7 } })]);
    expect(merged).toHaveLength(1);
    expect(merged[0].race.id).toBe('');
    expect(merged[0].start.postPosition).toBe(7);
  });

  it('enriches a missing ID when the same dated track/race number verifies the event', () => {
    const primary = record('', undefined, { race: { id: '', number: 5, startMethod: 'auto' } as any });
    const secondary = record('r1', undefined, { race: { id: 'r1', number: 5, startMethod: 'auto' } as any });
    const merged = mergeHistoricalRecords([primary], [secondary]);
    expect(merged).toHaveLength(1);
    expect(merged[0].race.id).toBe('r1');
  });

  it('does not infer a match from equal times at different tracks', () => {
    expect(mergeHistoricalRecords([record('')], [record('', undefined, { track: { name: 'Aby' } })])).toHaveLength(2);
  });

  it('does not enrich or count an ambiguous ID-less extended row as another start', () => {
    const detail = [record('r1'), record('r2')];
    const merged = mergeHistoricalRecords(detail, [record('', undefined, { start: { distance: 2140, postPosition: 9 } })]);

    expect(merged).toHaveLength(2);
    expect(merged.every(item => item.start.postPosition === undefined)).toBe(true);
    expect(merged.every(item => meta(item).historySources.join(',') === 'detail')).toBe(true);
    expect(merged.every(item => meta(item).historyConflicts.includes('ambiguous-event-match'))).toBe(true);
  });

  it('retains future records as source data but leaves strict temporal exclusion to the filter', () => {
    const merged = mergeHistoricalRecords([record('prior')], [record('future', '2026-05-02')]);
    expect(merged).toHaveLength(2);
    expect(processHistoricalRecords(merged, 'Cutoff Horse', '2026-05-01').records.map(item => item.race.id)).toEqual(['prior']);
  });

  it('does not disguise aggregate sources as genuine event results', () => {
    const statistics = { ...record('stats'), meta: { source: 'statistics', historySources: ['extended'] } };
    expect(mergeHistoricalRecords([], [statistics])).toEqual([]);
  });
});

describe('createRecordKey with missing source IDs', () => {
  const normalizedTime = { minutes: 1, seconds: 14, tenths: 2 };

  it('preserves the existing key format for records with source IDs', () => {
    expect(createRecordKey({ raceId: '2026-04-20_5_1', normalizedTime })).toBe('2026-04-20_5_1|74.2');
  });

  it('keeps the same time on different prior dates distinct', () => {
    const first = createRecordKey({ raceDate: '2026-04-20', distance: 2140, startMethod: 'auto', normalizedTime });
    const second = createRecordKey({ raceDate: '2026-04-19', distance: 2140, startMethod: 'auto', normalizedTime });
    expect(first).not.toBe(second);
  });

  it('distinguishes missing-ID records by distance and start method as well', () => {
    const base = { raceDate: '2026-04-20', distance: 2140, startMethod: 'auto', normalizedTime };
    expect(createRecordKey(base)).not.toBe(createRecordKey({ ...base, distance: 1640 }));
    expect(createRecordKey(base)).not.toBe(createRecordKey({ ...base, startMethod: 'volte' }));
    expect(createRecordKey(base)).toBe(createRecordKey({ ...base }));
  });
});
