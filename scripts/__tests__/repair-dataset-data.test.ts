// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { repairRace } from '../repair-dataset-data';

const fixture = () => {
  const source = { id: '2026-01-01_1_1', date: '2026-01-01', starts: [1, 2, 3].map(number => ({
    number, postPosition: number, distance: 2140, scratched: number === 3,
    horse: { id: number, name: `Horse ${number}`, age: 4,
      statistics: { life: { startPoints: 0, earningsPerStart: 12300, winPercentage: 0 } } },
    result: number === 1 ? { finishOrder: 1 } : undefined,
  })) };
  const race = { raceId: source.id, raceData: { horses: source.starts.map(s => ({
    horseId: s.horse.id, horseKey: String(s.horse.id), name: s.horse.name, startNumber: s.number,
    postPosition: s.postPosition, distance: 2140, liveOdds: s.number === 1 ? 2 : undefined,
    statistics: { startPoints: 500, earningsPerStart: 1230000, winPercentage: 1500 },
  })) }, actualResults: { '1': { position: 1 } },
  rawKmTimes: [{ horseKey: '1', averageOdds: 500, lastOdds: 400,
    allTimes: [{ raceDate: '2025-01-01', normalizedTime: { minutes: 1, seconds: 12, tenths: 0 } }] }] };
  return { source, race };
};

describe('versioned source repair', () => {
  it('repairs zeros, units and explicit scratches without altering markets, histories or the input', () => {
    const { source, race } = fixture();
    const before = JSON.stringify(race);
    const repaired = repairRace(race, source.date, source);
    expect(repaired.raceData.horses).toHaveLength(3);
    expect(repaired.raceData.horses[0].statistics).toMatchObject({ startPoints: 0, winPercentage: 0, earningsPerStart: 12300 });
    expect(repaired.raceData.horses[1]).toMatchObject({ scratched: false });
    expect(repaired.raceData.horses[1].liveOdds).toBeUndefined();
    expect(repaired.raceData.horses[2].scratched).toBe(true);
    expect(repaired.rawKmTimes[0]).toMatchObject({ averageOdds: 5, lastOdds: 4 });
    expect(repaired.rawKmTimes[0].allTimes).toEqual(race.rawKmTimes[0].allTimes);
    expect(repaired.actualResults).toEqual(race.actualResults);
    expect(JSON.stringify(race)).toBe(before);
    expect(() => repairRace(repaired, source.date, source)).toThrow('Already repaired');
  });

  it('fails closed when identity, winner, field or time integrity changes', () => {
    for (const change of [
      (s: any, _r: any) => { s.starts[0].horse.id = 999; },
      (s: any, _r: any) => { s.starts[0].result.finishOrder = 2; },
      (s: any, _r: any) => { s.starts.pop(); },
      (_s: any, r: any) => { r.rawKmTimes[0].allTimes[0].raceDate = '2026-01-01'; },
    ]) {
      const { source, race } = fixture();
      change(source, race);
      expect(() => repairRace(race, source.date, source)).toThrow();
    }
  });
});
