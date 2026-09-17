// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS } from '../../src/services/modernKm/types';
import { saveDriverRatings } from '../../src/services/calibration/driverRatingService';
import { processHorseResults } from '../../src/components/v75/utils/horseResultProcessor';
import { rankingScoreSeconds } from '../../src/components/v75/utils/raceRanking';
import { horseResultKey } from '../../src/components/v75/utils/horseResultIdentity';
import { reweightHorses } from '../weight-signal-data';
import { activeDimensions, assertParity, cachedScore, canonicalTieOrder, compileHorse, DEFAULT_VECTOR,
  freezeDrivers, makeHitCounter, pick, toWeights, type JointRace } from '../joint-calibration-data';
import { jointSearch, seededRandom, selectTrial } from '../joint-calibration-search';

function fixture(size = 4): any {
  return { raceId: 'r', raceNumber: 1, distance: 2640, date: '2025-08-23', startMethod: 'volte', track: 'Solvalla',
    horses: Array.from({ length: size }, (_, j) => {
      const i = j + 1;
      return { horseKey: String(i), horseId: i, name: `H${i}`, startNumber: i, postPosition: i,
        distance: 2640 + 20 * j, age: 3 + i, sex: i % 2 ? 'mare' : 'gelding',
        driver: { firstName: 'Driver', lastName: String(i), experience: 0, winPercentage2025: 500 * i },
        trainer: { winPercentage2025: i === 4 ? 0 : 700 * i },
        statistics: { startPoints: 1000 * i, placePercentage: 1500 * i, winPercentage: 500 * i,
          earningsPerStart: i % 2 ? 9000000 : 10000 },
        homeTrack: i === 1 ? 'Solvalla' : 'Bergsaker', liveOdds: 3 * i, betDistribution: 60 / i,
        shoes: { front: i !== 1, back: i !== 1, reported: i !== 4, frontChanged: i === 1 },
        sulky: { type: i === 1 ? 'AM' : 'VA', reported: i !== 4 } };
    }) };
}
async function prepared(size = 4) {
  const race = fixture(size);
  const raw = race.horses.map((h: any, i: number) => ({ horseKey: h.horseKey, horseId: h.horseId,
    rawBestTime: { minutes: 1, seconds: 14, tenths: i }, bestTime: { minutes: 1, seconds: 14, tenths: i },
    averageOdds: 4 + i, gallopRate: i / 10, consistencyScore: .5 + i / 10,
    allTimes: [{ raceDate: '2025-07-19', finishOrder: i + 1, valid: true }], validTimesCount: 1 }));
  const results = await processHorseResults(race, raw, DEFAULT_WEIGHTS);
  const order = canonicalTieOrder(results);
  const compiled: JointRace = { raceId: 'r', date: race.date, winner: '1', horses: results.map(h =>
    compileHorse(h, `driver ${h.horseId}`, 3 * Number(h.horseId), order.get(horseResultKey(h))!)) };
  return { race, raw, results, compiled };
}

beforeEach(() => saveDriverRatings(new Map([['driver 1', .2], ['driver 2', .05], ['driver 3', .1]])));

describe('cached joint production scoring', () => {
  it.each([2, 4])('matches jointly varied production weights with %i horses and both clipping branches', async size => {
    const { results, compiled } = await prepared(size);
    const rng = seededRandom(19);
    const vectors = [DEFAULT_VECTOR, DEFAULT_VECTOR.map(() => 0), DEFAULT_VECTOR.map(() => 7),
      ...Array.from({ length: 40 }, () => DEFAULT_VECTOR.map(() => rng() * 7))];
    for (const vector of vectors) {
      const actual = reweightHorses(results, toWeights(vector));
      for (const h of actual) assertParity(compiled.horses.find(c => c.key === horseResultKey(h))!, h, vector);
      expect(actual.map(rankingScoreSeconds)).toEqual(compiled.horses.map(h => cachedScore(h, vector)));
    }
  });

  it('agrees with full processing, not just an exported component reconstruction', async () => {
    const { race, raw, compiled } = await prepared();
    const vector = DEFAULT_VECTOR.map((_, i) => i % 3 === 0 ? 0 : i % 3 === 1 ? .25 : 6.5);
    const actual = await processHorseResults(race, raw, toWeights(vector));
    for (const h of actual) assertParity(compiled.horses.find(c => c.key === horseResultKey(h))!, h, vector);
  });

  it('preserves ties regardless of horse array order, and the early-exit counter matches full picks', async () => {
    const { compiled } = await prepared();
    const races = [compiled, { ...compiled, raceId: 'r2', winner: '2', horses: [...compiled.horses].reverse() }];
    const count = makeHitCounter(races);
    const rng = seededRandom(2);
    for (let i = 0; i < 40; i++) {
      const weights = DEFAULT_VECTOR.map(() => rng() * 7);
      expect(count(weights)).toBe(races.filter(r => pick(r, weights) === r.winner).length);
      expect(pick(races[0], weights)).toBe(pick(races[1], weights));
    }
  });

  it('freezes the driver by race entry even if the horse ID recurs with another driver', async () => {
    const { compiled } = await prepared();
    const later = { ...compiled, raceId: 'later', horses: compiled.horses.map(h => ({ ...h, driver: 'new driver' })) };
    const original = JSON.stringify([compiled, later]);
    const frozen = freezeDrivers([compiled, later], { 'driver 1': -.1, 'new driver': .15 });
    expect(frozen[0].horses[0].components[5]).toBe(-.1);
    expect(frozen[1].horses[0].components[5]).toBe(.15);
    expect(frozen[0].horses[1].components[5]).toBe(0);
    expect(JSON.stringify([compiled, later])).toBe(original);
  });

  it('never optimizes a race-common shift and rejects invalid weight vectors', async () => {
    const { compiled } = await prepared();
    expect(activeDimensions([compiled])).not.toContain(9);
    expect(() => toWeights([1])).toThrow('Invalid');
    expect(() => toWeights(DEFAULT_VECTOR.map(() => -1))).toThrow('Invalid');
    expect(() => toWeights(DEFAULT_VECTOR.map(() => NaN))).toThrow('Invalid');
  });
});

describe('joint search and chronological model selection', () => {
  it('is reproducible, bounded, does not mutate inputs and preserves the fixed dimension', async () => {
    const { compiled } = await prepared();
    const rows = [compiled, { ...compiled, raceId: 'r2', winner: '2' }];
    const before = JSON.stringify(rows);
    const options = { annealingSteps: 50, steps: [.5, .1], passesPerStep: 1 };
    const a = jointSearch(rows, .01, 11, true, options);
    const b = jointSearch(rows, .01, 11, true, options);
    expect(a).toEqual(b);
    expect(a.weights[9]).toBe(DEFAULT_VECTOR[9]);
    expect(a.weights.every(v => v >= 0 && v <= 7)).toBe(true);
    expect(a.loss).toBeLessThanOrEqual(-makeHitCounter(rows)(DEFAULT_VECTOR) / rows.length + 1e-12);
    expect(JSON.stringify(rows)).toBe(before);
  });

  it('leaves defaults unchanged when the search is disabled', async () => {
    const { compiled } = await prepared();
    const result = jointSearch([compiled], .01, 1, false, { annealingSteps: 0, steps: [], passesPerStep: 0 });
    expect(result.weights).toEqual(DEFAULT_VECTOR);
    expect(result.evaluations).toBe(1);
  });

  it('selects by paired validation hit counts, preferring defaults then stronger regularization on ties', () => {
    const trials = [{ lambda: 0, hits: 10, races: 30 }, { lambda: .01, hits: 10, races: 30 },
      { lambda: .1, hits: 10, races: 30 }, { lambda: null, hits: 10, races: 30 }];
    expect(selectTrial(trials).lambda).toBeNull();
    expect(selectTrial(trials.slice(0, 3)).lambda).toBe(.1);
    expect(selectTrial([{ lambda: null, hits: 9, races: 30 }, ...trials.slice(0, 3)]).lambda).toBe(.1);
    expect(() => selectTrial([{ lambda: null, hits: 10, races: 30 }, { lambda: 0, hits: 10, races: 29 }])).toThrow('populations');
  });
});
