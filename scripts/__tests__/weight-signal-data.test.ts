// @vitest-environment node
import { beforeEach, describe, expect, it } from 'vitest';
import { applyModernKmNormalization } from '../../src/services/modernKm';
import { DEFAULT_WEIGHTS } from '../../src/services/modernKm/types';
import { saveDriverRatings } from '../../src/services/calibration/driverRatingService';
import { processHorseResults } from '../../src/components/v75/utils/horseResultProcessor';
import { rankingScoreSeconds } from '../../src/components/v75/utils/raceRanking';
import { auditContexts, candidateWeights, dateBlocks, reweightHorses, topKey, WEIGHT_KEYS, weightFeatures, ZERO_WEIGHTS } from '../weight-signal-data';

function fixture(): any {
  return { raceId: 'r', raceNumber: 1, distance: 2640, date: '2025-08-23', startMethod: 'volte', track: 'Solvalla',
    horses: [1, 2, 3].map(i => ({ horseKey: `r:${i}`, horseId: i, name: `H${i}`, startNumber: i,
      postPosition: i, distance: 2640 + (i - 1) * 20, age: 3 + i, sex: i === 1 ? 'mare' : 'gelding',
      driver: { firstName: 'Driver', lastName: String(i), experience: 0, winPercentage2025: 500 * i },
      trainer: { winPercentage2025: 500 * i },
      statistics: { startPoints: 1000 * i, placePercentage: 1500 * i, winPercentage: 500 * i, earningsPerStart: 3000000 * i },
      homeTrack: i === 1 ? 'Solvalla' : 'Bergsaker', liveOdds: 3 * i, betDistribution: 60 / i,
      shoes: { front: i !== 1, back: i !== 1, reported: true, frontChanged: i === 1 },
      sulky: { type: i === 1 ? 'AM' : 'VA', reported: true } })) };
}

beforeEach(() => saveDriverRatings(new Map()));

describe('production weight signal export', () => {
  it('covers every configured weight and includes zero, current and the fixed grid', () => {
    expect(WEIGHT_KEYS).toHaveLength(25);
    expect(Object.keys(ZERO_WEIGHTS)).toEqual(Object.keys(DEFAULT_WEIGHTS));
    for (const key of WEIGHT_KEYS) {
      expect(candidateWeights(key)).toEqual(expect.arrayContaining([0, DEFAULT_WEIGHTS[key], .25, .5, 1, 1.5, 2, 3, 5]));
    }
  });

  it('extracts independently isolated production transforms, including clipping', async () => {
    const horses = await processHorseResults(fixture(), [], DEFAULT_WEIGHTS);
    for (const h of horses) {
      const features = weightFeatures(h);
      const result = h.modernNormalizedResult!;
      WEIGHT_KEYS.forEach((key, i) => expect(features[i]).toBe(-applyModernKmNormalization(
        result.rawTime, result.normalizationFactors!, { ...ZERO_WEIGHTS, [key]: 1 }).adjustments.total));
      expect(Math.abs(features[WEIGHT_KEYS.indexOf('startPoints')])).toBeLessThanOrEqual(.3);
      expect(features[WEIGHT_KEYS.indexOf('earningsPerStart')]).toBe(.2);
    }
    expect(new Set(horses.map(h => weightFeatures(h)[WEIGHT_KEYS.indexOf('raceDistanceAdjustment')])).size).toBe(1);
  });

  it('matches full processing at every candidate, including fallback raw times and tie breakers', async () => {
    const race = fixture();
    const base = await processHorseResults(race, [], DEFAULT_WEIGHTS);
    for (const key of WEIGHT_KEYS) {
      for (const value of candidateWeights(key)) {
        const weights = { ...DEFAULT_WEIGHTS, [key]: value };
        const actual = await processHorseResults(race, [], weights);
        const exported = reweightHorses(base, weights);
        expect(exported.map(rankingScoreSeconds)).toEqual(actual.map(rankingScoreSeconds));
        expect(topKey(exported)).toBe(topKey(actual));
      }
    }
  });

  it('replaces empirical driver state without mutating base predictions', async () => {
    const race = fixture();
    const base = await processHorseResults(race, [], DEFAULT_WEIGHTS);
    const rates = new Map([['driver 1', .2], ['driver 2', .04]]);
    const names = new Map(race.horses.map((h: any) => [h.horseKey, `driver ${h.horseId}`])) as Map<string, string>;
    const updated = reweightHorses(base, DEFAULT_WEIGHTS, rates, names);
    saveDriverRatings(rates);
    const actual = await processHorseResults(race, [], DEFAULT_WEIGHTS);
    expect(updated.map(rankingScoreSeconds)).toEqual(actual.map(rankingScoreSeconds));
    expect(base.every(h => h.modernNormalizedResult?.normalizationFactors?.driverEmpiricalWinRate === undefined)).toBe(true);
  });
});

describe('whole-date temporal contexts', () => {
  const dates = Array.from({ length: 386 }, (_, i) => new Date(Date.UTC(2021, 0, i + 1)).toISOString().slice(0, 10));
  it('uses disjoint later outer tests and only earlier inner validation dates', () => {
    const contexts = auditContexts(dates, dates[309]);
    expect(Object.keys(contexts)).toHaveLength(18);
    expect(contexts['fold1.test'].trainThrough).toBe(dates[138]);
    expect(contexts['fold1.test'].testFrom).toBe(dates[139]);
    expect(contexts['fold5.test'].testThrough).toBe(dates[308]);
    expect(contexts['final.test'].testFrom).toBe(dates[309]);
    for (const [label, c] of Object.entries(contexts)) {
      expect(c.trainThrough < c.testFrom).toBe(true);
      if (label.includes('inner')) expect(c.testThrough < contexts[`${label.split('.')[0]}.test`].testFrom).toBe(true);
    }
  });
  it('matches array_split remainder placement and rejects insufficient dates', () => {
    const blocks = dateBlocks(dates.slice(0, 13), 3, .5);
    expect(blocks.map(b => [b.testFrom, b.testThrough])).toEqual([[dates[6], dates[8]], [dates[9], dates[10]], [dates[11], dates[12]]]);
    expect(() => dateBlocks(dates.slice(0, 6))).toThrow('Too few dates');
  });
});
