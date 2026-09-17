import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CalibrationDataset } from '../../src/services/calibration/historicalCalibrationService';
import type { V75HorseResult, V75RaceResult } from '../../src/components/v75/types/raceResultTypes';
import { DEFAULT_WEIGHTS } from '../../src/services/modernKm/types';
import { V44_CURVES } from '../../src/services/modernKm/v44Model';

const mocks = vi.hoisted(() => ({ process: vi.fn() }));
vi.mock('../../src/components/v75/services/raceResultProcessor', () => ({
  RaceResultProcessor: { processRaceResult: mocks.process },
}));

import { evaluateModel, evaluationSourceHashes, writeReport } from '../evaluate-models';

const model = { name: 'Candidate', weights: DEFAULT_WEIGHTS, postPositionCurves: V44_CURVES };

function fixture(): CalibrationDataset {
  return [{ date: '2026-09-01', races: [{
    raceId: 'race-1', raceNumber: 1,
    raceData: {
      raceId: 'race-1', raceNumber: 1, date: '2026-09-01', distance: 2140, startMethod: 'auto',
      track: 'Test', name: 'Test race', prize: 1000,
      horses: [1, 2].map(number => ({
        horseKey: String(number), horseId: number, startNumber: number, postPosition: number,
        name: `Horse ${number}`, distance: 2140,
        driver: { firstName: 'Test', lastName: 'Driver', experience: 1, winPercentage: 10, winPercentage2025: 10 },
        statistics: { startPoints: 0, placePercentage: 0, winPercentage: 0, earningsPerStart: 0 },
        shoes: {}, sulky: { type: 'normal' }, homeTrack: null,
      })),
    },
    rawKmTimes: [],
    actualResults: new Map([['1', { position: 1, finalOdds: 3 }], ['2', { position: 2, finalOdds: 4 }]]),
  }] }];
}

function horse(number: number, seconds: number, estimated = false): V75HorseResult {
  return {
    horseKey: String(number), horseId: number, startNumber: number, postPosition: number,
    horseName: `Horse ${number}`, modernNormalizedResult: {
      modernNormalizedTime: { minutes: 1, seconds, tenths: 0 }, isEstimated: estimated,
    },
  } as V75HorseResult;
}

function result(horses = [horse(1, 10), horse(2, 11)]): V75RaceResult {
  return { raceId: 'race-1', horses, analysisComplete: true } as V75RaceResult;
}

beforeEach(() => { mocks.process.mockReset(); });

describe('model screening race scorer', () => {
  it('scores complete races canonically without enabling persistence', async () => {
    const dataset = fixture();
    mocks.process.mockResolvedValue(result([horse(2, 11), horse(1, 10)]));

    const metrics = await evaluateModel(dataset, model);

    expect(mocks.process).toHaveBeenCalledWith(dataset[0].races[0].raceData, [], DEFAULT_WEIGHTS, undefined, V44_CURVES);
    expect(metrics).toMatchObject({ wins: 1, races: 1, raceIds: ['race-1'], winRate: 1, exclusions: [] });
  });

  it.each([1, 2])('excludes the whole field if horse %i has only an estimate', async number => {
    mocks.process.mockResolvedValue(result([horse(1, 10, number === 1), horse(2, 11, number === 2)]));

    const metrics = await evaluateModel(fixture(), model);

    expect(metrics).toMatchObject({ wins: 0, races: 0, raceIds: [], horses: 0, roiBets: 0 });
    expect(metrics.exclusions).toEqual([{ raceId: 'race-1', reason: 'incomplete-or-invalid-active-field' }]);
  });

  it.each([
    { label: 'missing contender', horses: [horse(1, 10)] },
    { label: 'duplicate contender', horses: [horse(1, 10), horse(1, 11)] },
    { label: 'foreign contender', horses: [horse(1, 10), horse(3, 11)] },
    { label: 'nonfinite prediction', horses: [horse(1, 10), horse(2, NaN)] },
    { label: 'nonpositive prediction', horses: [horse(1, 10), horse(2, -60)] },
  ])('rejects $label without presenting a smaller-field win', async ({ horses }) => {
    mocks.process.mockResolvedValue(result(horses));
    const metrics = await evaluateModel(fixture(), model);
    expect(metrics.races).toBe(0);
    expect(metrics.exclusions).toHaveLength(1);
  });

  it('rejects duplicate source horse identities', async () => {
    const dataset = fixture();
    dataset[0].races[0].raceData.horses[1].horseKey = '1';
    mocks.process.mockResolvedValue(result());
    expect((await evaluateModel(dataset, model)).races).toBe(0);
  });

  it('allows explicit scratches to be absent from the prediction field', async () => {
    const dataset = fixture();
    dataset[0].races[0].raceData.horses[1].scratched = true;
    mocks.process.mockResolvedValue(result([horse(1, 10)]));
    expect(await evaluateModel(dataset, model)).toMatchObject({ wins: 1, races: 1, exclusions: [] });
  });

  it('does not turn fourth place into a top-three finish when other outcomes are missing', async () => {
    const dataset = fixture();
    const race = dataset[0].races[0];
    race.raceData.horses.push(...[3, 4].map(number => ({
      ...race.raceData.horses[0], horseKey: String(number), horseId: number, startNumber: number, postPosition: number,
    })));
    race.actualResults = new Map([['1', { position: 1 }], ['4', { position: 4 }]]);
    mocks.process.mockResolvedValue(result([horse(4, 9), horse(1, 10), horse(2, 11), horse(3, 12)]));

    expect(await evaluateModel(dataset, model)).toMatchObject({ races: 1, wins: 0, top3Rate: 0, winnerTop3Rate: 1 });
  });

  it.each(['absent', 'outside-field', 'dead-heat'])('records %s winner data as an exclusion', async state => {
    const dataset = fixture();
    const outcomes = dataset[0].races[0].actualResults;
    if (state === 'absent') outcomes.delete('1');
    if (state === 'outside-field') { outcomes.delete('1'); outcomes.set('3', { position: 1 }); }
    if (state === 'dead-heat') outcomes.set('2', { position: 1 });
    mocks.process.mockResolvedValue(result());
    const metrics = await evaluateModel(dataset, model);
    expect(metrics.races).toBe(0);
    expect(metrics.exclusions).toEqual([{ raceId: 'race-1', reason: 'missing-or-nonunique-winner' }]);
  });

  it('records errors instead of silently hiding failed races', async () => {
    mocks.process.mockRejectedValue(new Error('unavailable'));
    const metrics = await evaluateModel(fixture(), model);
    expect(metrics).toMatchObject({ races: 0, wins: 0, raceIds: [], exclusions: [{ raceId: 'race-1', reason: 'processing-error' }] });
  });
});

describe('evaluation report source identity', () => {
  it.each(['datasetPath', 'ratingsDatasetPath'] as const)('refuses a report if %s changed after loading', key => {
    const directory = mkdtempSync(join(tmpdir(), 'promotion-source-'));
    const inputs = { datasetPath: join(directory, 'holdout.json'), ratingsDatasetPath: join(directory, 'training.json') };
    try {
      writeFileSync(inputs.datasetPath, '[]');
      writeFileSync(inputs.ratingsDatasetPath, '[]');
      const hashes = evaluationSourceHashes(inputs);
      writeFileSync(inputs[key], '[{}]');

      expect(() => writeReport(inputs, 'test', [], {
        expectedRaceIds: ['race-1'], baselineNames: ['DEFAULT', 'V44'], driverRatingsEnabled: true,
      }, [], hashes)).toThrow('Evaluation input changed');
    } finally {
      unlinkSync(inputs.datasetPath);
      unlinkSync(inputs.ratingsDatasetPath);
      rmdirSync(directory);
    }
  });
});
