import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ATGStartInfo } from '../atgApi';
import { fetchHorseHistoricalData, type ATGHistoricalRecord } from '../atgHistoricalApi';
import { calculateRawKmTimesForRaceWithId } from '../kmTimeProcessor';
import { fetchExtendedRaceData } from '../utils/extendedFallbackHandler';

vi.mock('../atgHistoricalApi', async importActual => ({
  ...await importActual<typeof import('../atgHistoricalApi')>(), fetchHorseHistoricalData: vi.fn(),
}));
vi.mock('../utils/extendedFallbackHandler', async importActual => ({
  ...await importActual<typeof import('../utils/extendedFallbackHandler')>(), fetchExtendedRaceData: vi.fn(),
}));

const raceId = '2026-09-16_5_7';
const horse = { id: 101, name: 'History Horse' };
const starts = [{ number: 7, postPosition: 2, horse }] as ATGStartInfo[];
const record = (id: string, date: string, seconds = 14): ATGHistoricalRecord => ({
  date, kmTime: { minutes: 1, seconds, tenths: 0 }, place: '2',
  race: { id, startMethod: 'auto' }, start: { distance: 2140 }, track: { name: 'Solvalla' },
});
const detail = (records: ATGHistoricalRecord[], identity = horse) => ({
  raceId, startNumber: 7, horse: { ...identity, results: { records } },
  driver: { firstName: 'A', lastName: 'Driver' }, postPosition: 2,
});
const extended = (records: ATGHistoricalRecord[], identity = horse) => ({
  id: raceId, starts: [{ number: 7, horse: { ...identity, results: { records } } }],
});
const run = (field = starts) => calculateRawKmTimesForRaceWithId(raceId, field, undefined, '2026-09-16', 'historical');

beforeEach(() => {
  vi.mocked(fetchHorseHistoricalData).mockReset().mockResolvedValue(detail([]));
  vi.mocked(fetchExtendedRaceData).mockReset().mockResolvedValue(extended([]));
});

describe('combined ATG history channels', () => {
  it('adds extended starts, deduplicates shared events and keeps unknown posts unknown', async () => {
    const shared = record('r1', '2026-09-10', 13);
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([shared]));
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([shared, record('r2', '2026-09-03', 15)]));
    const [raw] = await run();
    expect(raw.validTimesCount).toBe(2);
    expect(raw.rawBestTime).toEqual({ minutes: 1, seconds: 14, tenths: 0 });
    expect(raw.usedExtendedFallback).toBe(true);
    expect(raw.usedStatisticsFallback).toBe(false);
    expect(raw.allTimes.every(time => time.postPosition === undefined)).toBe(true);
    expect(raw.allTimes[0].historySources).toEqual(['detail', 'extended']);
    expect(raw.allTimes[1].historySources).toEqual(['extended']);
    expect(fetchExtendedRaceData).toHaveBeenCalledTimes(1);
  });

  it('uses dated extended history when detail has only future rows', async () => {
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([record('future', '2026-09-20', 10)]));
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([
      record('past', '2026-09-01'), record('same-day', '2026-09-16', 9), record('later', '2026-09-22', 8),
    ]));
    const [raw] = await run();
    expect(raw.allTimes.map(time => time.raceId)).toEqual(['past']);
    expect(raw.lastRaceDate).toBe('2026-09-01');
    expect(raw.usedInvalidTimeFallback).not.toBe(true);
  });

  it('retains good detail history when extended fetching fails', async () => {
    vi.mocked(fetchExtendedRaceData).mockRejectedValue(new Error('temporary failure'));
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([record('past', '2026-09-01')]));
    expect((await run())[0].validTimesCount).toBe(1);
  });

  it('does not override a conflicting positive horse ID with program number', async () => {
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([record('wrong', '2026-09-01')], { id: 999, name: horse.name }));
    const [raw] = await run();
    expect(raw.validTimesCount).toBe(0);
    expect(raw.bestTime.minutes).toBe(0);
  });

  it('requires matching names as well as program number for ID-less horses', async () => {
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([], { id: 0, name: 'Foreign Horse' }));
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([record('wrong', '2026-09-01')], { id: 0, name: 'Another Horse' }));
    const [raw] = await run([{ ...starts[0], horse: { id: 0, name: 'Foreign Horse' } }] as ATGStartInfo[]);
    expect(raw.validTimesCount).toBe(0);
  });

  it('rejects wrong detail identity while retaining verified extended history', async () => {
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([record('wrong', '2026-09-02', 10)], { id: 999, name: 'Other' }));
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([record('right', '2026-09-01')]));
    expect((await run())[0].allTimes.map(time => time.raceId)).toEqual(['right']);
  });

  it('rejects an extended payload for another race', async () => {
    vi.mocked(fetchExtendedRaceData).mockResolvedValue({ ...extended([record('wrong', '2026-09-01')]), id: 'another-race' });
    expect((await run())[0].validTimesCount).toBe(0);
  });

  it('preserves extended provenance on an invalid timed result', async () => {
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(extended([{ ...record('gallop', '2026-09-01'), galloped: true }]));
    const [raw] = await run();
    expect(raw.usedInvalidTimeFallback).toBe(true);
    expect(raw.usedExtendedFallback).toBe(true);
    expect(raw.usedStatisticsFallback).toBe(false);
    expect(raw.validTimesCount).toBe(0);
  });

  it('never pools an aggregate best record with real combined history', async () => {
    vi.mocked(fetchHorseHistoricalData).mockResolvedValue(detail([record('detail', '2026-09-01', 15)]));
    const payload = extended([record('extended', '2026-09-03', 13)]);
    (payload.starts[0].horse as any).record = { time: { minutes: 1, seconds: 5, tenths: 0 } };
    vi.mocked(fetchExtendedRaceData).mockResolvedValue(payload);
    const [raw] = await run();
    expect(raw.validTimesCount).toBe(2);
    expect(raw.rawBestTime).toEqual({ minutes: 1, seconds: 14, tenths: 0 });
  });
});
