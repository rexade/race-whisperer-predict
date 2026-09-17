// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { horseFeatures, measurementRace } from '../measurement-data';

const fixture = () => ({
  raceId: '2026-01-01_1_1', raceData: {
    raceId: '2026-01-01_1_1', distance: 2140, startMethod: 'auto',
    horses: [{ horseKey: 'a', liveOdds: 2, age: 5 }, { horseKey: 'b' }],
  },
  rawKmTimes: [], actualResults: new Map([['a', { position: 2 }], ['b', { position: 1 }]]),
});

describe('measurement input contract', () => {
  it('excludes only explicit scratches, not unpriced active starters', () => {
    const race: any = fixture();
    race.raceData.horses.push({ horseKey: 'c', scratched: true });
    const record = measurementRace(race, '2026-01-01');
    expect(record.horses.map(h => h.key)).toEqual(['a', 'b']);
    expect(record.completeOdds).toBe(false);
    race.raceData.horses[1].scratched = true;
    expect(measurementRace(race, '2026-01-01').exclusion).not.toBeNull();
  });

  it('does not encode unreported equipment as barefoot or American sulky', () => {
    const values = horseFeatures({ shoes: { front: false, back: false, reported: false, frontChanged: true },
      sulky: { type: 'AM', reported: false } }, {}, {}, '2026-01-01');
    expect(values).toMatchObject({ shoesFront: null, shoesBack: null, shoeChanged: null, sulkyAmerican: null });
  });

  it('retains an unpriced winner without history and rejects the entire odds baseline', () => {
    const record = measurementRace(fixture(), '2026-01-01');
    expect(record.horses.map(h => h.key)).toEqual(['a', 'b']);
    expect(record.winner).toBe('b');
    expect(record.exclusion).toBeNull();
    expect(record.completeOdds).toBe(false);
    expect(record.horses[1].features.t1).toBeNull();
  });

  it('rejects 1.00 and non-finite prices', () => {
    for (const odds of [1, 0, Infinity, NaN]) {
      const race = fixture();
      race.raceData.horses[1].liveOdds = odds;
      expect(measurementRace(race, '2026-01-01').completeOdds).toBe(false);
    }
  });

  it('reads actual source codes for age, sex and sulky', () => {
    const features = horseFeatures({ age: 7, birthYear: 0, sex: 'mare', sulky: { type: 'AM' } }, {}, {}, '2026-01-01');
    expect(features.age).toBe(7);
    expect(features.isMare).toBe(1);
    expect(features.sulkyAmerican).toBe(1);
  });

  it('orders historical times and points the trend toward the future', () => {
    const raw = { allTimes: [
      { raceDate: '2025-11-01', normalizedTime: { minutes: 1, seconds: 13 } },
      { raceDate: '2025-12-01', normalizedTime: { minutes: 1, seconds: 11 } },
    ] };
    const features = horseFeatures({}, raw, {}, '2026-01-01');
    expect(features.t1).toBe(71);
    expect(features.slope).toBe(-2);
  });

  it('fails on same-day or future history instead of silently using it', () => {
    expect(() => horseFeatures({}, { allTimes: [{ raceDate: '2026-01-01' }] }, {}, '2026-01-01')).toThrow('Future history');
  });

  it('reports dead heats without choosing a winner by map iteration order', () => {
    const race = fixture();
    race.actualResults.set('a', { position: 1 });
    expect(measurementRace(race, '2026-01-01').exclusion).toBe('no_unique_winner');
  });
});
