// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchRaceById } from '@/services/raceDataCache';
import { fetchEnhancedRaceData } from '../enhancedAtgApi';
import {
  fetchRaceDataForGame,
  fetchV75GameInfo,
  extractHorseData,
  poolBetDistribution,
  type V75GameInfo,
} from '../v75CalendarApi';

vi.mock('@/services/raceDataCache', () => ({ fetchRaceById: vi.fn() }));

const gameInfo: V75GameInfo = {
  gameId: 'game-1',
  raceIds: ['race-1'],
  startTime: '2024-03-02T15:00:00Z',
  jackpotAmount: 0,
  track: 'Solvalla',
};

const racePayload = (id = 'race-1') => ({
  id,
  number: 1,
  distance: 2140,
  startMethod: 'auto',
  track: { name: 'Solvalla' },
  name: 'Race 1',
  terms: { pools: [{ betType: 'V75', prize: 1000 }] },
  starts: [{
    number: 7,
    postPosition: 2,
    distance: 2140,
    horse: {
      id: 0,
      name: 'Contract Horse',
      statistics: { life: { starts: 10, earnings: 1000 } },
    },
    driver: {
      firstName: 'D',
      lastName: 'River',
      statistics: {
        years: {
          '2023': { winPercentage: 13 },
          '2024': { winPercentage: 24 },
          '2026': { winPercentage: 99 },
        },
      },
    },
    trainer: {
      firstName: 'T',
      lastName: 'Rainer',
      statistics: {
        years: {
          '2023': { winPercentage: 23 },
          '2024': { winPercentage: 34 },
          '2026': { winPercentage: 98 },
        },
      },
    },
  }],
});

describe('v75CalendarApi contracts', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, statusText: 'Unavailable' }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it('keeps repaired metadata consistent through the enhanced API route', async () => {
    const payload: any = racePayload('2024-03-02_5_1');
    payload.starts[0].scratched = true;
    payload.starts[0].horse.age = 6;
    payload.starts[0].horse.shoes = { reported: false, front: { hasShoe: false } };
    payload.starts[0].horse.sulky = { reported: false, type: { code: 'AM' } };
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => payload } as Response);
    const result = await fetchEnhancedRaceData(payload.id);
    const h = result.horses[0];
    expect(h.scratched).toBe(true);
    expect(h.age).toBe(6);
    expect(h.statistics.earningsPerStart).toBe(100);
    expect(h.driver.winPercentage2025).toBe(24);
    expect(h.trainer?.winPercentage2025).toBe(34);
    expect(h.shoes.front).toBeUndefined();
    expect(h.sulky).toEqual({ type: '', reported: false });
  });

  it('keeps program number separate from true post position and enriches pools by program number', async () => {
    vi.mocked(fetchRaceById).mockResolvedValue(racePayload());
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({
        races: [{
          id: 'race-1',
          starts: [{
            number: 7,
            pools: { vinnare: { odds: 866 } },
          }],
        }],
      }),
    } as Response);

    const races = await fetchRaceDataForGame('2024-03-02', gameInfo, 'V75');
    const horse = races[0].horses[0];

    expect(horse.startNumber).toBe(7);
    expect(horse.postPosition).toBe(2);
    expect(horse.horseKey).toBe('race-1:start:7');
    expect(horse.driver.winPercentage2025).toBe(24);
    expect(horse.trainer?.winPercentage2025).toBe(34);
    expect(horse.liveOdds).toBe(8.66);
  });

  it('reads the trainer from the horse, which is where ATG actually nests it', async () => {
    // A trainer belongs to a horse; a driver is booked per start. ATG returns
    // start.horse.trainer and never start.trainer, so reading the start-level
    // path left trainerPerformance -- one of the largest weights -- silently
    // contributing zero on every real race. The fixture below is the live shape.
    const payload = racePayload();
    delete (payload.starts[0] as Record<string, unknown>).trainer;
    (payload.starts[0].horse as Record<string, unknown>).trainer = {
      firstName: 'Daniel',
      lastName: 'Wäjersten',
      statistics: { years: { '2023': { winPercentage: 1900 }, '2024': { winPercentage: 2230 } } },
    };
    vi.mocked(fetchRaceById).mockResolvedValue(payload);

    const races = await fetchRaceDataForGame('2024-03-02', gameInfo, 'V75');
    const horse = races[0].horses[0];

    expect(horse.trainer?.lastName).toBe('Wäjersten');
    expect(horse.trainer?.winPercentage2025).toBe(2230);
  });

  it('preserves legitimate zero-valued career statistics', async () => {
    const payload = racePayload();
    Object.assign(payload.starts[0].horse.statistics.life, {
      startPoints: 0,
      placePercentage: 0,
      winPercentage: 0,
      earnings: 0,
    });
    vi.mocked(fetchRaceById).mockResolvedValue(payload);

    const races = await fetchRaceDataForGame('2024-03-02', gameInfo, 'V75');

    expect(races[0].horses[0].statistics).toEqual({
      startPoints: 0,
      placePercentage: 0,
      winPercentage: 0,
      earningsPerStart: 0,
    });
  });

  it('refreshes race and game inputs together before analysis', async () => {
    const payload: any = racePayload();
    payload.starts[0].scratched = true;
    payload.starts[0].shoes = { reported: true, front: { hasShoe: false }, back: { hasShoe: true } };
    vi.mocked(fetchRaceById).mockResolvedValue(payload);
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: async () => ({ races: [{ id: 'race-1', starts: [{ number: 7,
        pools: { vinnare: { odds: 220 }, V75: { betDistribution: 4100 } },
      }] }] }),
    } as Response);

    const [race] = await fetchRaceDataForGame('2024-03-02', gameInfo, 'V75', {
      forceRefresh: true, requireGameData: true,
    });

    expect(fetchRaceById).toHaveBeenCalledWith('race-1', { forceRefresh: true });
    expect(fetch).toHaveBeenCalledWith('/api/atg/games/game-1', { cache: 'no-store' });
    expect(race.horses[0]).toMatchObject({ scratched: true, liveOdds: 2.2, betDistribution: 41,
      shoes: { front: false, back: true } });
  });

  it.each(['network', 'http', 'incomplete', 'missing-horse'] as const)('rejects %s game refresh failure instead of silently dropping market inputs', async failure => {
    vi.mocked(fetchRaceById).mockResolvedValue(racePayload());
    if (failure === 'network') vi.mocked(fetch).mockRejectedValue(new Error('Disconnected'));
    if (failure === 'http') vi.mocked(fetch).mockResolvedValue({ ok: false, statusText: 'Unavailable' } as Response);
    if (failure === 'incomplete') vi.mocked(fetch).mockResolvedValue({ ok: true, json: async () => ({ races: [] }) } as Response);
    if (failure === 'missing-horse') vi.mocked(fetch).mockResolvedValue({ ok: true,
      json: async () => ({ races: [{ id: 'race-1', starts: [{ number: 8 }] }] }),
    } as Response);

    await expect(fetchRaceDataForGame('2024-03-02', gameInfo, 'V75', {
      forceRefresh: true, requireGameData: true,
    })).rejects.toThrow();
  });

  it('preserves a scratch reported by the more recently fetched game endpoint', async () => {
    vi.mocked(fetchRaceById).mockResolvedValue(racePayload());
    vi.mocked(fetch).mockResolvedValue({ ok: true,
      json: async () => ({ races: [{ id: 'race-1', starts: [{ number: 7, scratched: true }] }] }),
    } as Response);
    const [race] = await fetchRaceDataForGame('2024-03-02', gameInfo, 'V75', {
      forceRefresh: true, requireGameData: true,
    });
    expect(race.horses[0].scratched).toBe(true);
  });

  it('keeps the API earnings-per-start unit and prefers the explicit value', () => {
    const start = racePayload().starts[0];
    Object.assign(start.horse.statistics.life, { starts: 94, earnings: 390921800, earningsPerStart: 4158742 });
    expect(extractHorseData(start, 'race-1', '2024-03-02').statistics.earningsPerStart).toBe(4158742);
    delete (start.horse.statistics.life as any).earningsPerStart;
    expect(extractHorseData(start, 'race-1', '2024-03-02').statistics.earningsPerStart).toBe(4158743);
    Object.assign(start.horse.statistics.life, { earningsPerStart: 0 });
    expect(extractHorseData(start, 'race-1', '2024-03-02').statistics.earningsPerStart).toBe(0);
  });

  it('preserves scratch status and unknown equipment instead of inventing barefoot or VA', () => {
    const start: any = racePayload().starts[0];
    start.scratched = true;
    start.horse.shoes = { reported: false, front: { hasShoe: false }, back: { hasShoe: false } };
    start.horse.sulky = { reported: false };
    const horse = extractHorseData(start, 'race-1', '2024-03-02');
    expect(horse.scratched).toBe(true);
    expect(horse.shoes.front).toBeUndefined();
    expect(horse.shoes.back).toBeUndefined();
    expect(horse.shoes.frontChanged).toBeUndefined();
    expect(horse.sulky.type).toBe('');
    expect(horse.sulky.reported).toBe(false);
    delete start.scratched;
    expect(extractHorseData(start, 'race-1', '2024-03-02').scratched).toBe(false);
  });

  it('preserves V86 leg order across tracks even when fetches finish out of order', async () => {
    const raceIds = [
      '2026-09-09_7_8', '2026-09-09_5_7',
      '2026-09-09_7_9', '2026-09-09_5_8',
      '2026-09-09_7_10', '2026-09-09_5_9',
      '2026-09-09_7_11', '2026-09-09_5_10',
    ];
    const numbers = [8, 7, 9, 8, 10, 9, 11, 10];
    const complete = new Map<string, () => void>();
    vi.mocked(fetchRaceById).mockImplementation(raceId => new Promise(resolve => {
      const index = raceIds.indexOf(raceId);
      complete.set(raceId, () => resolve({
        ...racePayload(raceId),
        number: numbers[index],
        track: { name: index % 2 === 0 ? 'Track A' : 'Track B' },
      }));
    }));

    const pending = fetchRaceDataForGame('2026-09-09', {
      ...gameInfo, gameId: 'V86_2026-09-09_7_8', raceIds,
    }, 'V86');
    for (const raceId of [...raceIds].reverse()) complete.get(raceId)!();
    const races = await pending;

    expect(races.map(race => race.raceId)).toEqual(raceIds);
    expect(races.map(race => race.raceNumber)).toEqual(numbers);
  });

  it('rejects an incomplete race card instead of returning fulfilled races', async () => {
    const incompleteInfo = { ...gameInfo, raceIds: ['race-1', 'race-2'] };
    vi.mocked(fetchRaceById)
      .mockResolvedValueOnce(racePayload('race-1'))
      .mockRejectedValueOnce(new Error('race-2 failed'));

    await expect(fetchRaceDataForGame('2024-03-02', incompleteInfo, 'V75'))
      .rejects.toThrow('Incomplete V75 race card');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects a fulfilled race payload with no starts', async () => {
    vi.mocked(fetchRaceById).mockResolvedValue({
      ...racePayload(),
      starts: [],
    });

    await expect(fetchRaceDataForGame('2024-03-02', gameInfo, 'V75'))
      .rejects.toThrow('Incomplete V75 race card');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects operational calendar failures but returns null for a genuine no-game day', async () => {
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false, statusText: 'Bad Gateway' } as Response);
    await expect(fetchV75GameInfo('2026-08-22', 'V75')).rejects.toThrow('Bad Gateway');

    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({ games: {} }),
    } as Response);
    await expect(fetchV75GameInfo('2026-08-23', 'V75')).resolves.toBeNull();
  });
});

describe('poolBetDistribution', () => {
  it('reads the analysed game\'s own streck even when another pool comes first', () => {
    const pools = { V5: { betDistribution: 900 }, vinnare: { odds: 450 }, V85: { betDistribution: 2432 } };
    expect(poolBetDistribution(pools, 'V85')).toBe(24.32);
    expect(poolBetDistribution(pools)).toBe(9);
  });

  it('falls back to the first published distribution and rejects malformed pools', () => {
    expect(poolBetDistribution({ vinnare: { odds: 450 }, V86: { betDistribution: 1500 } }, 'V85')).toBe(15);
    expect(poolBetDistribution({ vinnare: { odds: 450 } }, 'V85')).toBeUndefined();
    expect(poolBetDistribution(undefined, 'V85')).toBeUndefined();
    expect(poolBetDistribution({ V85: { betDistribution: NaN } }, 'V85')).toBeUndefined();
  });
});
