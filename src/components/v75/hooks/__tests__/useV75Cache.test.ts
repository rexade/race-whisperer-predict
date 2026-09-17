// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HorseRawKmTime } from '../../../../services/types/kmTimeTypes';

const mocks = vi.hoisted(() => ({
  getRawTimes: vi.fn(),
  storeRawTimes: vi.fn(),
  calculateRawTimes: vi.fn(),
  warn: vi.fn(),
}));

vi.mock('@/services/v75CacheService', () => ({
  V75CacheService: {
    getRawTimes: mocks.getRawTimes,
    storeRawTimes: mocks.storeRawTimes,
  },
}));

vi.mock('@/services/kmTimeProcessor', () => ({
  calculateRawKmTimesForRaceWithId: mocks.calculateRawTimes,
}));

vi.mock('@/lib/logger', () => ({
  log: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: mocks.warn,
    error: vi.fn(),
  },
}));

vi.mock('@/config/game', () => ({ IS_DEBUG: false }));

import { useV75Cache } from '../useV75Cache';
import { fromCachedRawTime } from '@/services/v75Cache/rawTimeCacheMapper';

const calculatedRawTime: HorseRawKmTime = {
  horseKey: '1',
  horseId: 1,
  horseName: 'Fresh Horse',
  allTimes: [],
  bestTime: { minutes: 1, seconds: 12, tenths: 0 },
  bestRecordTime: { minutes: 1, seconds: 11, tenths: 8 },
  validTimesCount: 2,
  dataSource: 'recent',
  oldestRecordDate: '2026-07-01',
  newestRecordDate: '2026-08-10',
};

const raceWithHorses = (count: number): any => ({
  raceId: 'race-1', raceNumber: 1, date: '2026-08-20',
  horses: Array.from({ length: count }, (_, i) => ({
    horseKey: String(i + 1), horseId: i + 1, name: `Horse ${i + 1}`,
    startNumber: i + 1, postPosition: i + 1, distance: 2140,
    driver: { firstName: 'A', lastName: 'Driver', winPercentage: 10 },
  })),
});

describe('useV75Cache', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getRawTimes.mockResolvedValue(null);
    mocks.storeRawTimes.mockResolvedValue(undefined);
    mocks.calculateRawTimes.mockResolvedValue([calculatedRawTime]);
  });

  it('recovers missing active horses while preserving valid cached history and ignoring scratches', async () => {
    const race = raceWithHorses(3);
    race.horses[2].scratched = true;
    const cached = { ...calculatedRawTime, postPosition: 1, updatedAt: '2026-08-19', gallopCount: 2 };
    mocks.getRawTimes.mockResolvedValue({ raceNumber: 1, rawTimes: [cached] });
    const recovered = { ...calculatedRawTime, horseKey: '2', horseId: 2, horseName: 'Horse 2' };
    mocks.calculateRawTimes.mockImplementation(async (_raceId, _starts, progress) => {
      progress?.(1, 1);
      return [recovered];
    });
    const progress = vi.fn();

    const result = await useV75Cache().getOrCalculateRawTimes(race, { gameId: 'game-1' }, race.date, progress);

    expect(mocks.calculateRawTimes.mock.calls[0][1]).toEqual([expect.objectContaining({ horseKey: '2', number: 2 })]);
    expect(result).toEqual({ rawKmTimes: [fromCachedRawTime(cached), recovered], wasFromCache: false });
    expect(progress).toHaveBeenLastCalledWith(2, 2);
    expect(mocks.storeRawTimes.mock.calls[0][4]).toEqual([
      expect.objectContaining({ horseKey: '1', gallopCount: 2, bestTime: calculatedRawTime.bestTime }),
      expect.objectContaining({ horseKey: '2', bestTime: recovered.bestTime }),
    ]);
  });

  it.each([0, -1, NaN, Infinity])('retries cached invalid raw time %s instead of freezing a failed lookup', async seconds => {
    const race = raceWithHorses(1);
    mocks.getRawTimes.mockResolvedValue({ rawTimes: [{
      ...calculatedRawTime, rawBestTime: { minutes: 0, seconds, tenths: 0 }, validTimesCount: 0,
    }] });

    const result = await useV75Cache().getOrCalculateRawTimes(race, { gameId: 'game-1' }, race.date);

    expect(mocks.calculateRawTimes).toHaveBeenCalledOnce();
    expect(result).toEqual({ rawKmTimes: [calculatedRawTime], wasFromCache: false });
  });

  it('uses a complete cache without refetching or replacing history', async () => {
    const race = raceWithHorses(2);
    race.horses[1].scratched = true;
    const cached = { ...calculatedRawTime, postPosition: 1, updatedAt: '2026-08-19' };
    mocks.getRawTimes.mockResolvedValue({ rawTimes: [cached] });

    const result = await useV75Cache().getOrCalculateRawTimes(race, { gameId: 'game-1' }, race.date);

    expect(result).toEqual({ rawKmTimes: [fromCachedRawTime(cached)], wasFromCache: true });
    expect(mocks.calculateRawTimes).not.toHaveBeenCalled();
    expect(mocks.storeRawTimes).not.toHaveBeenCalled();
  });

  it('retries foreign starters by program identity instead of reusing an ambiguous zero-id cache entry', async () => {
    const race = raceWithHorses(1);
    race.horses[0] = { ...race.horses[0], horseKey: undefined, horseId: 0, startNumber: 7, postPosition: 2 };
    mocks.getRawTimes.mockResolvedValue({ rawTimes: [{ ...calculatedRawTime, horseKey: undefined, horseId: 0 }] });
    const recovered = { ...calculatedRawTime, horseKey: 'race-1:start:7', horseId: 0 };
    mocks.calculateRawTimes.mockResolvedValue([recovered]);

    const result = await useV75Cache().getOrCalculateRawTimes(race, { gameId: 'game-1' }, race.date);

    expect(mocks.calculateRawTimes.mock.calls[0][1]).toEqual([
      expect.objectContaining({ horseKey: 'race-1:start:7', number: 7, postPosition: 2 }),
    ]);
    expect(result.rawKmTimes).toEqual([recovered]);
  });

  it('returns fresh predictions when persisting them fails', async () => {
    const cacheError = new Error('backend unavailable');
    mocks.storeRawTimes.mockRejectedValue(cacheError);

    const result = await useV75Cache().getOrCalculateRawTimes(
      {
        raceId: 'race-1',
        raceNumber: 1,
        date: '2026-08-20',
        horses: [{
          horseKey: '1',
          horseId: 1,
          name: 'Fresh Horse',
          startNumber: 7,
          postPosition: 2,
          distance: 2140,
          driver: { firstName: 'A', lastName: 'Driver', winPercentage: 10 },
        }],
      },
      { gameId: 'game-1' },
      '2026-08-20'
    );

    expect(result).toEqual({ rawKmTimes: [calculatedRawTime], wasFromCache: false });
    expect(mocks.calculateRawTimes).toHaveBeenCalledWith(
      'race-1',
      [expect.objectContaining({ number: 7, postPosition: 2 })],
      undefined,
      '2026-08-20',
      // Predicting forward: aggregate snapshots stay usable. Passing 'historical' here
      // would silently strip the statistics fallback from every live analysis.
      'live'
    );
    expect(mocks.warn).toHaveBeenCalledWith(
      expect.stringContaining('continuing with fresh data'),
      cacheError
    );
  });
});
