// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { canonicalHistory, checkField, historicalSourceRecords, priorRecords, scratchCoverage, selectSpotchecks, sourceUnitChecks, summarizeChecks } from '../spotcheck-data';

describe('dataset spotcheck contracts', () => {
  const dataset = Array.from({ length: 12 }, (_, i) => ({
    date: `2025-01-${String(i + 1).padStart(2, '0')}`,
    races: [1, 2].map(n => ({ raceId: `r${i}_${n}`, raceData: { horses: [{ horseKey: 'a' }, { horseKey: 'b' }] } })),
  }));

  it('samples ten different dates and keeps each complete selected field', () => {
    const selected = selectSpotchecks(dataset, 10, maximum => maximum - 1);
    expect(selected).toHaveLength(10);
    expect(new Set(selected.map(s => s.date)).size).toBe(10);
    expect(selected.every(s => s.raceId.endsWith('_2'))).toBe(true);
    expect(selected.every(s => s.horseKeys.join(',') === 'a,b')).toBe(true);
    expect(dataset[0].date).toBe('2025-01-01');
  });

  it('rejects invalid source dates instead of replacing selected samples', () => {
    expect(() => selectSpotchecks([dataset[0], dataset[0]], 1)).toThrow('Duplicate');
    expect(() => selectSpotchecks(dataset, 13)).toThrow('count');
    expect(() => selectSpotchecks([{ date: '2025-01-01', races: [] }], 1)).toThrow('Empty');
  });

  it('distinguishes zero, false and missing values', () => {
    expect(checkField('x', 'h', 'f', undefined, 0).status).toBe('stored_missing');
    expect(checkField('x', 'h', 'f', false, false).status).toBe('match');
    expect(checkField('x', 'h', 'f', undefined, undefined).status).toBe('both_missing');
    expect(checkField('x', 'h', 'f', 5.48, 548).status).toBe('different');
    expect(checkField('x', 'h', 'f', 1 / 3, 0.333333333333).status).toBe('match');
    expect(checkField('x', 'h', 'f', NaN, NaN).status).toBe('different');
  });

  it('does not count mutually missing fields as successful verification', () => {
    const summary = summarizeChecks([checkField('x', 'h', 'f', null, undefined)]);
    expect(summary.match).toBe(0);
    expect(summary.both_missing).toBe(1);
  });

  it('compares historical facts independently of array order and debug metadata', () => {
    const a = { raceDate: '2025-01-01', raceId: 'a', originalTime: { minutes: 1, seconds: 10 }, _sortIndex: 1 };
    const b = { raceDate: '2025-01-02', raceId: 'b', finishOrder: 1 };
    expect(canonicalHistory({ allTimes: [a, b] })).toEqual(canonicalHistory({ allTimes: [b, { ...a, _sortIndex: 4 }] }));
    expect(canonicalHistory({ allTimes: [a] })).not.toEqual(canonicalHistory({ allTimes: [{ ...a, finishOrder: 2 }] }));
  });

  it('rejects undated, same-day and future records for historical metadata', () => {
    const records = [{ date: '2025-01-01' }, { date: '2025-01-02T00:01:00Z' }, { date: '2025-02-01' }, {}, { date: 'bad' }];
    expect(priorRecords(records, '2025-01-02')).toEqual([records[0]]);
  });

  it('detects a shared collector unit bug even when recollection would match', () => {
    const horse = { horseKey: 'a', statistics: { earningsPerStart: 50000000 } };
    const raw = { averageOdds: 548, lastOdds: 548 };
    const start = { horse: { statistics: { life: { earningsPerStart: 500000, earnings: 5000000, starts: 10 } } } };
    const checks = sourceUnitChecks(horse, raw, start, [{ date: '2025-01-01', odds: 548 }], '2025-02-01');
    expect(checks.every(c => c.status === 'different')).toBe(true);
    expect(checks.find(c => c.field === 'averageOdds.decimal')?.fresh).toBe(5.48);
  });

  it('keeps future prices out of the independent odds mean', () => {
    const checks = sourceUnitChecks({ horseKey: 'a' }, { averageOdds: 2, lastOdds: 2 }, {}, [
      { date: '2025-01-01', odds: 200 }, { date: '2025-02-01', odds: 10000 },
    ], '2025-02-01');
    expect(checks.find(c => c.field === 'averageOdds.decimal')?.status).toBe('match');
    expect(checks.find(c => c.field === 'lastOdds.decimal')?.status).toBe('match');
  });

  it('verifies extended-source histories against the extended response, not an empty detail history', () => {
    const detail = { results: { records: [] } };
    const extended = { results: { records: [{ date: '2025-01-01', odds: 548 }] } };
    expect(historicalSourceRecords(detail, extended, false)).toEqual([]);
    expect(historicalSourceRecords(detail, extended, true)).toEqual(extended.results.records);
    expect(historicalSourceRecords(detail, undefined, true)).toEqual([]);
  });

  it('does not mistake an explicitly scratched horse for an unpriced starter', () => {
    const coverage = scratchCoverage([{ startNumber: 1, liveOdds: 2 }, { startNumber: 2, liveOdds: 3 }, { startNumber: 3 }], [
      { number: 1 }, { number: 2 }, { number: 3, scratched: true },
    ]);
    expect(coverage.missingOddsOnScratched).toBe(1);
    expect(coverage.missingStoredScratchFlag).toBe(1);
    expect(coverage.completeOddsIncludingScratched).toBe(false);
    expect(coverage.completeOddsActiveOnly).toBe(true);
  });

  it('never infers scratches from missing odds alone', () => {
    const coverage = scratchCoverage([{ startNumber: 1, liveOdds: 2 }, { startNumber: 2 }], [{ number: 1 }, { number: 2 }]);
    expect(coverage.scratchedEntries).toBe(0);
    expect(coverage.missingOddsOnScratched).toBe(0);
    expect(coverage.completeOddsActiveOnly).toBe(false);
  });
});
