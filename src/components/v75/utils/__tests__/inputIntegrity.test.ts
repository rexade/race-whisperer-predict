// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { DEFAULT_WEIGHTS } from '@/services/modernKm/types';
import { calculateAgeFactor } from '@/services/modernKm/performanceCalculators';
import { extractAndValidateHorseData } from '../horseDataExtractor';
import { applyHorseNormalization } from '../horseNormalizationProcessor';
import { processHorseResults } from '../horseResultProcessor';
import { convertEnhancedToV75RaceData, convertV75ToEnhancedRaceData } from '../raceDataConverters';
import { predictedSeconds } from '../raceRanking';
import { getShoesDisplay, getShoesColor, getSulkyDisplay } from '../v75DisplayUtils';

const horse = (key = '1'): any => ({
  horseKey: key, horseId: Number(key), name: `H${key}`, startNumber: Number(key), postPosition: Number(key),
  distance: 2140, age: 4, birthYear: 0, sex: 'mare', scratched: false,
  driver: { firstName: 'A', lastName: 'Driver', experience: 0, winPercentage: 0, winPercentage2025: 1500 },
  trainer: { firstName: 'A', lastName: 'Trainer', winPercentage: 0, winPercentage2025: 2000 },
  statistics: { startPoints: 100, placePercentage: 5000, winPercentage: 2000, earningsPerStart: 300000 },
  shoes: { front: false, back: true, reported: true, frontChanged: true, backChanged: false },
  sulky: { type: 'AM', reported: true }, homeTrack: 'Solvalla', liveOdds: 3, betDistribution: 20,
});
const race = (horses: any[]): any => ({
  raceId: 'race-1', raceNumber: 1, distance: 2140, startMethod: 'auto', track: 'Solvalla',
  date: '2026-08-22', name: 'Race', prize: 0, horses,
});

describe('repaired production inputs', () => {
  it('displays missing equipment as unknown, retaining known shoe and sulky codes', () => {
    expect(getShoesDisplay(undefined, false)).toBe('-');
    expect(getShoesColor(undefined, undefined)).toBe('text-muted-foreground');
    expect(getShoesDisplay(false, false)).toBe('\u023c\u023c');
    expect(getShoesDisplay(true, true)).toBe('cc');
    expect(getSulkyDisplay('unknown')).toBe('-');
    expect(getSulkyDisplay(undefined)).toBe('-');
    expect(getSulkyDisplay('VA')).toBe('VA');
  });

  it('keeps fallback times independent of unweighted stats, including very high start points', () => {
    const weights = { ...DEFAULT_WEIGHTS };
    for (const key of Object.keys(weights) as Array<keyof typeof weights>) weights[key] = 0;
    for (const points of [0, 100, 45050]) {
      const h = horse();
      h.statistics.startPoints = points;
      h.statistics.winPercentage = 10000;
      const result = applyHorseNormalization(h, race([h]), undefined, extractAndValidateHorseData(h), weights);
      expect(result.rawTime).toEqual({ minutes: 1, seconds: 39, tenths: 0 });
      expect(result.isEstimated).toBe(true);
    }
  });

  it('does not rank invalid nonpositive times ahead of genuine predictions', () => {
    for (const minutes of [0, -1]) {
      expect(predictedSeconds({ modernNormalizedResult: { modernNormalizedTime: { minutes, seconds: 0, tenths: 0 } } } as any)).toBe(Infinity);
    }
  });

  it.each([undefined, { minutes: 1, seconds: 14, tenths: 0 }])('uses direct age with raw time %j', rawTime => {
    const h = horse();
    const result = applyHorseNormalization(h, race([h]), rawTime, extractAndValidateHorseData(h), { ...DEFAULT_WEIGHTS, ageFactor: 1 });
    expect(result.normalizationFactors?.horseBirthYear).toBe(2022);
    expect(result.adjustments.ageFactor).toBe(calculateAgeFactor(2022, 2026));
    expect(result.adjustments.ageFactor).toBeGreaterThan(0);
  });

  it('does not grant an equipment bonus for unreported or absent equipment', () => {
    const h = horse();
    h.shoes = { front: false, back: false, reported: false, frontChanged: true };
    h.sulky = { type: 'AM', reported: false };
    const extracted = extractAndValidateHorseData(h);
    const result = applyHorseNormalization(h, race([h]), { minutes: 1, seconds: 14, tenths: 0 }, extracted, DEFAULT_WEIGHTS);
    expect(extracted.frontShoesBoolean).toBeUndefined();
    expect(extracted.backShoesBoolean).toBeUndefined();
    expect(extracted.sulkyTypeString).toBe('unknown');
    expect(result.adjustments.equipment).toBe(0);
    expect(result.adjustments.shoeChange).toBe(0);
  });

  it('excludes explicit scratches from predictions and field-relative factors, but retains unpriced starters', async () => {
    const horses = [horse('1'), horse('2'), horse('3')];
    delete horses[1].liveOdds;
    horses[2].scratched = true;
    horses[2].statistics.startPoints = 99999;
    const r = race(horses);
    const result = await processHorseResults(r, [], DEFAULT_WEIGHTS);
    expect(result.map(h => h.horseKey)).toEqual(['1', '2']);
    expect(result[0].modernNormalizedResult?.normalizationFactors?.fieldStartPoints).toEqual([100, 100]);
    expect(r.horses).toHaveLength(3);
  });

  it('preserves prediction inputs through validation conversions', () => {
    const original = race([horse()]);
    const converted = convertEnhancedToV75RaceData(convertV75ToEnhancedRaceData(original));
    for (const key of ['scratched', 'age', 'birthYear', 'sex', 'shoes', 'sulky', 'liveOdds', 'betDistribution', 'trainer']) {
      expect((converted.horses[0] as any)[key]).toEqual(original.horses[0][key]);
    }
  });
});
