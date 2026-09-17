// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { processHistoricalRecords, type ATGHistoricalRecord } from '../atgHistoricalApi';

const record = (
  id: string,
  date: string,
  odds: number,
  extra: Partial<ATGHistoricalRecord> = {}
): ATGHistoricalRecord => ({
  date,
  odds,
  kmTime: { minutes: 1, seconds: 15, tenths: 0 },
  place: '1',
  race: { id, startMethod: 'auto' },
  track: { name: 'Solvalla' },
  start: { distance: 2140, postPosition: 1 },
  ...extra,
});

describe('processHistoricalRecords temporal cutoff', () => {
  it('does not expose post-cutoff times as invalid-time fallback candidates', () => {
    const result = processHistoricalRecords(
      [record('future', '2026-05-02', 10)],
      'Future Horse',
      '2026-05-01'
    );

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('does not admit an undated detail record through the all-prior fallback', () => {
    const result = processHistoricalRecords(
      [record('undated', '', 10)],
      'Undated Horse',
      '2026-05-01'
    );

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('does not admit a same-year aggregate whose synthetic date is after the cutoff', () => {
    const aggregate = {
      ...record('year-stats', '2026-12-31', 10),
      meta: { source: 'statistics-years', startMethod: 'auto', distance: 'medium' },
    } as any;

    const result = processHistoricalRecords([aggregate], 'Aggregate Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('derives odds and gallop metadata only from starts before the cutoff', () => {
    const result = processHistoricalRecords([
      record('past', '2026-04-20', 200),
      record('same-day', '2026-05-01', 5000, { galloped: true }),
      record('future', '2026-05-05', 10000, { galloped: true }),
    ], 'Odds Horse', '2026-05-01');

    expect(result.records.map(r => r.race.id)).toEqual(['past']);
    expect(result.metadata.averageHistoricalOdds).toBe(2);
    expect(result.metadata.lastOdds).toBe(2);
    expect(result.metadata.gallopDates).toEqual([]);
  });

  it('converts raw historical odds to decimal exactly once without mutating the source', () => {
    const records = [record('older', '2026-04-01', 400), record('latest', '2026-04-20', 600)];
    const result = processHistoricalRecords(records, 'H', '2026-05-01');
    expect(result.metadata.averageHistoricalOdds).toBe(5);
    expect(result.metadata.lastOdds).toBe(6);
    expect(records.map(r => r.odds)).toEqual([400, 600]);
  });
});

// Aggregate/statistics records are snapshots taken at fetch time and carry synthetic
// dates (current year -> `{year}-12-31`, life -> undated). Whether they may be used
// depends entirely on which direction the cutoff points.
const aggregate = (date: string | undefined): ATGHistoricalRecord => ({
  date,
  kmTime: { minutes: 1, seconds: 14, tenths: 5 },
  place: '3',
  race: { id: 'stat_M_2026', startMethod: 'auto' },
  track: { name: 'Unknown' },
  meta: { source: 'statistics', distance: 'medium', startMethod: 'auto' },
} as unknown as ATGHistoricalRecord);

describe('processHistoricalRecords aggregate handling by cutoff mode', () => {
  const year = new Date().getFullYear();
  const raceDate = `${year}-08-21`;

  it('keeps a current-year aggregate when predicting an upcoming race', () => {
    const result = processHistoricalRecords([aggregate(`${year}-12-31`)], 'H', raceDate, 'live');
    expect(result.records).toHaveLength(1);
  });

  it('keeps an undated life aggregate when predicting an upcoming race', () => {
    const result = processHistoricalRecords([aggregate(undefined)], 'H', raceDate, 'live');
    expect(result.records).toHaveLength(1);
  });

  it('drops a current-year aggregate when replaying a past race', () => {
    const result = processHistoricalRecords([aggregate(`${year}-12-31`)], 'H', raceDate, 'historical');
    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('drops an undated life aggregate when replaying a past race', () => {
    const result = processHistoricalRecords([aggregate(undefined)], 'H', raceDate, 'historical');
    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('defaults to the leakage-safe mode when no mode is given', () => {
    const result = processHistoricalRecords([aggregate(`${year}-12-31`)], 'H', raceDate);
    expect(result.records).toEqual([]);
  });

  it('still rejects a genuinely post-cutoff dated record in live mode', () => {
    const result = processHistoricalRecords(
      [record('after', `${year}-08-22`, 10)],
      'H',
      raceDate,
      'live'
    );
    expect(result.records).toEqual([]);
  });
});

describe('processHistoricalRecords optional historical post position', () => {
  const withoutPost = (id: string, date: string, extra: Partial<ATGHistoricalRecord> = {}) => record(id, date, 200, {
    start: { distance: 2140 },
    ...extra,
  });

  it('keeps a dated timed prior start without inventing a historical gate', () => {
    const input = withoutPost('foreign-race', '2026-04-20');
    const before = structuredClone(input);
    const result = processHistoricalRecords([input], 'Foreign Horse', '2026-05-01');

    expect(result.records).toHaveLength(1);
    expect(result.records[0].start.postPosition).toBeUndefined();
    expect(result.invalidCandidates).toEqual([]);
    expect(result.metadata.filteringStats.missingFields).toBe(0);
    expect(input).toEqual(before);
    expect(input.start).not.toHaveProperty('postPosition');
  });

  it('uses older genuine history when no timed record survives the recent window', () => {
    const result = processHistoricalRecords([
      withoutPost('old-clean', '2025-10-01'),
      withoutPost('recent-untimed', '2026-04-20', { kmTime: { code: 'it' } }),
    ], 'Returning Horse', '2026-05-01');

    expect(result.records.map(item => item.race.id)).toEqual(['old-clean']);
    expect(result.metadata.usedFallback).toBe(true);
    expect(result.metadata.oldestRecordDate).toBe('2025-10-01');
    expect(result.records[0].start.postPosition).toBeUndefined();
  });

  it('does not fill a partial recent window with older starts', () => {
    const result = processHistoricalRecords([
      withoutPost('old-clean', '2025-10-01'),
      withoutPost('recent-clean', '2026-04-20'),
    ], 'Recent Horse', '2026-05-01');

    expect(result.records.map(item => item.race.id)).toEqual(['recent-clean']);
    expect(result.metadata.usedFallback).toBe(false);
  });

  it.each(['', 'not-a-date', '2026-05-01', '2026-05-02'])('does not admit forbidden date %j even as an invalid-time fallback', date => {
    const result = processHistoricalRecords([
      withoutPost('forbidden-date', date, { galloped: true }),
    ], 'Cutoff Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it.each([
    ['distance', { start: { distance: 0 } }],
    ['startMethod', { race: { id: 'missing-method', startMethod: '' } }],
    ['track', { track: { name: '' } }],
  ] satisfies Array<[string, Partial<ATGHistoricalRecord>]>)('still rejects missing required %s', (_field, extra) => {
    const result = processHistoricalRecords([withoutPost('missing-field', '2026-04-20', extra)], 'Incomplete Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([expect.objectContaining({ dropReason: 'missing-fields' })]);
  });

  it.each([
    ['galloped', { galloped: true }],
    ['disqualified', { disqualified: true }],
    ['invalid-place', { place: 'dq' }],
  ] satisfies Array<[string, Partial<ATGHistoricalRecord>]>)('still excludes a %s start from valid time history', (reason, extra) => {
    const result = processHistoricalRecords([withoutPost('unclean', '2026-04-20', extra)], 'Unclean Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates[0].dropReason).toBe(reason);
  });

  it.each([
    { code: 'it' },
    { minutes: 0, seconds: 0, tenths: 0 },
    { minutes: 1, seconds: Number.NaN, tenths: 0 },
  ])('still excludes an absent or invalid numeric time %j', kmTime => {
    const result = processHistoricalRecords([withoutPost('untimed', '2026-04-20', { kmTime })], 'Untimed Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });

  it('keeps extended provenance on rejected real results without changing their source kind', () => {
    const extended = {
      ...withoutPost('extended-gallop', '2026-04-20', { galloped: true }),
      meta: { source: 'results', extended: true },
    };
    const result = processHistoricalRecords([extended], 'Extended Horse', '2026-05-01');

    expect(result.invalidCandidates).toEqual([expect.objectContaining({
      source: 'results', extended: true, dropReason: 'galloped',
    })]);
  });

  it('does not mislabel a primary rejected result as extended', () => {
    const result = processHistoricalRecords([
      withoutPost('primary-gallop', '2026-04-20', { galloped: true }),
    ], 'Primary Horse', '2026-05-01');

    expect(result.invalidCandidates[0].source).toBe('results');
    expect(result.invalidCandidates[0].extended).toBeUndefined();
  });

  it('does not expand the existing invalid-only fallback to older rejected starts', () => {
    const result = processHistoricalRecords([
      withoutPost('old-gallop', '2025-10-01', { galloped: true }),
    ], 'Old Unclean Horse', '2026-05-01');

    expect(result.records).toEqual([]);
    expect(result.invalidCandidates).toEqual([]);
  });
});
