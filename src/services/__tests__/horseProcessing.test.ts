import { describe, it, expect } from 'vitest';
import { processHorseKmTimes, ATGHistoricalRace } from '../horseProcessing';

const baseRace = (overrides: Partial<ATGHistoricalRace> = {}): ATGHistoricalRace => ({
  raceId: 'r1',
  date: '2026-01-01',
  distance: 2140,
  startMethod: 'auto',
  track: 'Solvalla',
  kmTime: { minutes: 1, seconds: 14, tenths: 2 },
  finishOrder: 3,
  postPosition: 4,
  galloped: false,
  disqualified: false,
  ...overrides,
});

it('keeps corrupted kilometre times out of both the recent average and the record', async () => {
  const data = await processHorseKmTimes(7, 'History', [
    baseRace({ raceId: 'foreign', kmTime: { minutes: 11, seconds: 31, tenths: 0 } }),
    baseRace({ raceId: 'zero', kmTime: { minutes: 0, seconds: 0, tenths: 0 } }),
    baseRace({ raceId: 'bad', kmTime: { minutes: 1, seconds: NaN, tenths: 0 } }),
    baseRace(),
  ]);
  expect(data.validTimesCount).toBe(1);
  expect(data.rawBestTime).toEqual(baseRace().kmTime);
  expect(data.bestRecordTime).toEqual(baseRace().kmTime);
});

describe('processHorseKmTimes — gallopCount and disqualificationCount', () => {
  it('gallopCount is 0 when no races galloped', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1' }),
      baseRace({ date: '2026-01-05', raceId: 'r2' }),
    ];
    const result = await processHorseKmTimes(1, 'TestHorse', races);
    expect(result.gallopCount).toBe(0);
    expect(result.disqualificationCount).toBe(0);
  });

  it('gallopCount counts galloped races in last 10 starts', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', galloped: true }),
      baseRace({ date: '2026-01-05', raceId: 'r2', galloped: true }),
      baseRace({ date: '2025-12-20', raceId: 'r3' }),
    ];
    const result = await processHorseKmTimes(2, 'GallopHorse', races);
    expect(result.gallopCount).toBe(2);
  });

  it('disqualificationCount counts DQ races in last 10 starts', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', disqualified: true }),
      baseRace({ date: '2026-01-05', raceId: 'r2' }),
    ];
    const result = await processHorseKmTimes(3, 'DQHorse', races);
    expect(result.disqualificationCount).toBe(1);
  });

  it('only counts within last 10 starts by date order', async () => {
    // 12 races — oldest 2 are galloped, should be outside the window
    const races = Array.from({ length: 12 }, (_, i) => {
      const dayOffset = 12 - i; // most recent first when sorted desc
      const dateStr = `2026-01-${String(dayOffset).padStart(2, '0')}`;
      return baseRace({
        raceId: `r${i}`,
        date: dateStr,
        galloped: i >= 10, // positions 10 and 11 (oldest) are galloped
      });
    });
    const result = await processHorseKmTimes(4, 'WindowHorse', races);
    // Sorted desc: 2026-01-12 … 2026-01-03 (indices 0-9 in sorted order are clean)
    // The 2 galloped ones (i=10,11) have dates 2026-01-02 and 2026-01-01 → outside top-10
    expect(result.gallopCount).toBe(0);
  });

  it('gallopCount fires gallopRisk threshold when >= 2 in last 10', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', galloped: true }),
      baseRace({ date: '2026-01-08', raceId: 'r2', galloped: true }),
      baseRace({ date: '2026-01-05', raceId: 'r3' }),
    ];
    const result = await processHorseKmTimes(5, 'RiskyHorse', races);
    expect(result.gallopCount).toBeGreaterThanOrEqual(2);
  });
});

describe('processHorseKmTimes — top-3 time averaging (H2)', () => {
  it('bestTime equals single record when only 1 valid time', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', kmTime: { minutes: 1, seconds: 14, tenths: 0 } }),
    ];
    const result = await processHorseKmTimes(10, 'SingleHorse', races);
    // 1:14.0 — single record, no averaging
    expect(result.bestTime.minutes).toBe(1);
    expect(result.bestTime.seconds).toBe(14);
    expect(result.bestTime.tenths).toBe(0);
  });

  it('bestTime is average of top-2 when only 2 valid times available', async () => {
    // Two races at same distance/method so normalization is identity
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', kmTime: { minutes: 1, seconds: 14, tenths: 0 } }), // 74.0s
      baseRace({ date: '2026-01-05', raceId: 'r2', kmTime: { minutes: 1, seconds: 16, tenths: 0 } }), // 76.0s
    ];
    const result = await processHorseKmTimes(11, 'AvgHorse', races);
    // Average = (74.0 + 76.0) / 2 = 75.0s = 1:15.0
    const totalTenths = result.bestTime.minutes * 600 + result.bestTime.seconds * 10 + result.bestTime.tenths;
    expect(totalTenths).toBe(750); // 75.0s in tenths
  });

  it('bestRecordTime always holds the fastest individual record', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', kmTime: { minutes: 1, seconds: 14, tenths: 0 } }),
      baseRace({ date: '2026-01-05', raceId: 'r2', kmTime: { minutes: 1, seconds: 16, tenths: 0 } }),
    ];
    const result = await processHorseKmTimes(12, 'RecordHorse', races);
    // bestRecordTime must be the actual fastest (74.0s), not the average
    const recordTenths = result.bestRecordTime.minutes * 600 + result.bestRecordTime.seconds * 10 + result.bestRecordTime.tenths;
    expect(recordTenths).toBe(740); // 1:14.0 = 74.0s
  });

  it('bestTime with 3 records uses average of top-3', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', kmTime: { minutes: 1, seconds: 14, tenths: 0 } }), // 74.0s
      baseRace({ date: '2026-01-05', raceId: 'r2', kmTime: { minutes: 1, seconds: 16, tenths: 0 } }), // 76.0s
      baseRace({ date: '2025-12-20', raceId: 'r3', kmTime: { minutes: 1, seconds: 18, tenths: 0 } }), // 78.0s
    ];
    const result = await processHorseKmTimes(13, 'ThreeHorse', races);
    // Avg of top-3: (74.0 + 76.0 + 78.0) / 3 = 76.0s = 1:16.0
    const totalTenths = result.bestTime.minutes * 600 + result.bestTime.seconds * 10 + result.bestTime.tenths;
    expect(totalTenths).toBe(760);
  });

  it('bestTime with 4+ records still averages only the fastest 3', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', kmTime: { minutes: 1, seconds: 14, tenths: 0 } }), // 74.0s
      baseRace({ date: '2026-01-05', raceId: 'r2', kmTime: { minutes: 1, seconds: 16, tenths: 0 } }), // 76.0s
      baseRace({ date: '2025-12-20', raceId: 'r3', kmTime: { minutes: 1, seconds: 18, tenths: 0 } }), // 78.0s
      baseRace({ date: '2025-12-01', raceId: 'r4', kmTime: { minutes: 1, seconds: 25, tenths: 0 } }), // 85.0s — slow outlier, ignored
    ];
    const result = await processHorseKmTimes(14, 'FourHorse', races);
    // Avg of top-3 only: (74.0 + 76.0 + 78.0) / 3 = 76.0s
    const totalTenths = result.bestTime.minutes * 600 + result.bestTime.seconds * 10 + result.bestTime.tenths;
    expect(totalTenths).toBe(760);
  });
});

describe('processHorseKmTimes — gallopDates', () => {
  it('gallopDates contains the date of a galloped race in last 10 starts', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1', galloped: true }),
      baseRace({ date: '2026-01-05', raceId: 'r2' }),
    ];
    const result = await processHorseKmTimes(6, 'GallopDateHorse', races);
    expect(result.gallopDates).toContain('2026-01-10');
    expect(result.gallopDates).toHaveLength(1);
  });

  it('gallopDates is empty when no races galloped', async () => {
    const races = [
      baseRace({ date: '2026-01-10', raceId: 'r1' }),
      baseRace({ date: '2026-01-05', raceId: 'r2' }),
    ];
    const result = await processHorseKmTimes(7, 'CleanHorse', races);
    expect(result.gallopDates).toHaveLength(0);
  });
});

describe('processHorseKmTimes optional historical post position', () => {
  it('normalizes and averages genuine times identically when historical gates are unknown', async () => {
    const known = [
      baseRace({ date: '2026-01-10', raceId: 'r1', distance: 1640, kmTime: { minutes: 1, seconds: 14, tenths: 0 } }),
      baseRace({ date: '2026-01-05', raceId: 'r2', startMethod: 'volte', kmTime: { minutes: 1, seconds: 16, tenths: 0 } }),
    ];
    const unknown = known.map(({ postPosition: _postPosition, ...race }) => race);
    const before = structuredClone(unknown);
    const knownResult = await processHorseKmTimes(1, 'Known Gates', known);
    const unknownResult = await processHorseKmTimes(1, 'Unknown Gates', unknown);

    expect(unknownResult.validTimesCount).toBe(2);
    expect(unknownResult.rawBestTime).toEqual(knownResult.rawBestTime);
    expect(unknownResult.bestRecordTime).toEqual(knownResult.bestRecordTime);
    expect(unknownResult.confidenceMultiplier).toBe(1);
    expect(unknownResult.allTimes.map(item => item.postPosition)).toEqual([undefined, undefined]);
    expect(unknown).toEqual(before);
    expect(unknown.every(item => !('postPosition' in item))).toBe(true);
  });

  it('preserves known gates in a mixture of known and unknown historical positions', async () => {
    const result = await processHorseKmTimes(1, 'Mixed Gates', [
      baseRace({ date: '2026-01-10', raceId: 'r1', postPosition: undefined }),
      baseRace({ date: '2026-01-05', raceId: 'r2', postPosition: 8 }),
    ]);

    expect(result.allTimes.map(item => item.postPosition)).toEqual([undefined, 8]);
  });

  it('preserves observed history channels without sharing the input provenance array', async () => {
    const historySources: Array<'detail' | 'extended'> = ['detail', 'extended'];
    const historyConflicts = ['kmTime'];
    const race = { ...baseRace(), meta: { source: 'results', historySources, historyConflicts } };
    const result = await processHorseKmTimes(1, 'Combined History', [race]);

    expect(result.allTimes[0].historySources).toEqual(['detail', 'extended']);
    expect(result.allTimes[0].historySources).not.toBe(historySources);
    expect(historySources).toEqual(['detail', 'extended']);
    expect(result.allTimes[0].historyConflicts).toEqual(['kmTime']);
    expect(result.allTimes[0].historyConflicts).not.toBe(historyConflicts);
  });

  it('keeps ID-less heats on the same date when race numbers differ', async () => {
    const result = await processHorseKmTimes(101, 'Two Heats', [
      baseRace({ date: '2026-01-10', raceId: '', raceNumber: 1 }),
      baseRace({ date: '2026-01-10', raceId: '', raceNumber: 8 }),
    ]);
    expect(result.validTimesCount).toBe(2);
    expect(result.allTimes.map(time => time.raceNumber)).toEqual([1, 8]);
  });

  it('keeps ID-less performances on different dates even when their times are identical', async () => {
    const result = await processHorseKmTimes(1, 'Unidentified Prior Races', [
      baseRace({ date: '2026-01-10', raceId: '' }),
      baseRace({ date: '2026-01-05', raceId: '' }),
    ]);

    expect(result.validTimesCount).toBe(2);
    expect(result.allTimes.map(item => item.raceDate)).toEqual(['2026-01-10', '2026-01-05']);
    expect(result.allTimes.every(item => item.raceId === '')).toBe(true);
  });
});
