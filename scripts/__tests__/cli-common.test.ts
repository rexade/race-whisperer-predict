// @vitest-environment node
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDriverEmpiricalRate, saveDriverRatings } from '../../src/services/calibration/driverRatingService';
import { loadDataset, loadEvaluationDataset, parseEvaluationArguments, primeDriverRatings, validateDriverRatingPartition } from '../cli-common';
import type { CalibrationDataset } from '../../src/services/calibration/historicalCalibrationService';

let datasetPath: string;
let trainingPath: string;

function fixture(date: string, raceId: string, firstName = 'Train'): CalibrationDataset {
  return [{ date, races: [{ raceId, raceNumber: 1,
    raceData: { raceId, raceNumber: 1, distance: 2140, startMethod: 'auto', track: 'Test', name: 'Test', date, prize: 1000,
      horses: [{ horseKey: `${raceId}-horse`, horseId: 1, name: 'Horse', startNumber: 1, postPosition: 1, distance: 2140,
        driver: { firstName, lastName: 'Driver', experience: 1, winPercentage: 10, winPercentage2025: 10 },
        statistics: { startPoints: 0, placePercentage: 0, winPercentage: 0, earningsPerStart: 0 },
        shoes: {}, sulky: { type: 'normal' }, homeTrack: null }] },
    rawKmTimes: [], actualResults: new Map([[`${raceId}-horse`, { position: 1 }]]),
  }] }];
}

const writeDataset = (file: string, dataset: CalibrationDataset) => fs.writeFileSync(file,
  JSON.stringify(dataset, (_key, value) => value instanceof Map ? Object.fromEntries(value) : value));

describe('CLI driver-rating boundaries', () => {
  beforeEach(() => {
    saveDriverRatings(new Map());
    datasetPath = path.join(os.tmpdir(), `race-whisperer-${process.pid}-${Date.now()}.json`);
    trainingPath = `${datasetPath}.training`;
  });

  afterEach(() => {
    if (fs.existsSync(datasetPath)) fs.unlinkSync(datasetPath);
    if (fs.existsSync(trainingPath)) fs.unlinkSync(trainingPath);
    vi.restoreAllMocks();
  });

  it('can hydrate a holdout without deriving ratings from its outcomes', () => {
    writeDataset(datasetPath, fixture('2026-08-01', 'holdout-race', 'Holdout'));

    loadDataset(datasetPath, { primeDriverRatings: false });

    expect(getDriverEmpiricalRate('Holdout', 'Driver')).toBeNull();
  });

  it('loads only strictly earlier ratings and never derives ratings from holdout winners', () => {
    writeDataset(trainingPath, fixture('2026-07-01', 'train-race'));
    writeDataset(datasetPath, fixture('2026-08-01', 'holdout-race', 'Holdout'));
    saveDriverRatings(new Map([['stale driver', 1]]));

    const evaluation = loadEvaluationDataset({ datasetPath, ratingsDatasetPath: trainingPath });

    expect(evaluation[0].races[0].actualResults.get('holdout-race-horse')?.position).toBe(1);
    expect(getDriverEmpiricalRate('Train', 'Driver')).toBeCloseTo(2.2 / 11);
    expect(getDriverEmpiricalRate('Holdout', 'Driver')).toBeNull();
    expect(getDriverEmpiricalRate('Stale', 'Driver')).toBeNull();
  });

  it('clears previous process ratings when drivers are explicitly disabled', () => {
    writeDataset(datasetPath, fixture('2026-08-01', 'holdout-race', 'Holdout'));
    saveDriverRatings(new Map([['stale driver', 1]]));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});

    loadEvaluationDataset({ datasetPath, ratingsDatasetPath: null });

    expect(getDriverEmpiricalRate('Stale', 'Driver')).toBeNull();
    expect(getDriverEmpiricalRate('Holdout', 'Driver')).toBeNull();
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('explicitly disabled'));
  });

  it.each(['2026-08-01', '2026-08-02'])('rejects training date %s at or after the first evaluation date', date => {
    expect(() => validateDriverRatingPartition(
      [...fixture('2026-07-01', 'early-race'), ...fixture(date, 'late-race')],
      [...fixture('2026-09-01', 'second-test'), ...fixture('2026-08-01', 'first-test')],
    )).toThrow('must precede');
  });

  it('rejects overlapping race IDs even if their dates were relabelled', () => {
    expect(() => validateDriverRatingPartition(
      fixture('2026-07-01', 'same-race'), fixture('2026-08-01', 'same-race'),
    )).toThrow('overlap');
  });

  it.each(['2026-02-30', '2026-7-01', ''])('rejects invalid partition date %s', date => {
    expect(() => validateDriverRatingPartition(
      fixture(date, 'train-race'), fixture('2026-08-01', 'holdout-race'),
    )).toThrow('invalid date');
  });

  it('rejects empty and duplicate training populations', () => {
    const evaluation = fixture('2026-08-01', 'holdout-race');
    const training = fixture('2026-07-01', 'train-race');
    expect(() => validateDriverRatingPartition([], evaluation)).toThrow('no races');
    expect(() => validateDriverRatingPartition([...training, ...training], evaluation)).toThrow('duplicate race');
  });

  it('leaves no active ratings when partition validation fails', () => {
    writeDataset(trainingPath, fixture('2026-08-02', 'future-race'));
    writeDataset(datasetPath, fixture('2026-08-01', 'holdout-race', 'Holdout'));
    saveDriverRatings(new Map([['stale driver', 1]]));

    expect(() => loadEvaluationDataset({ datasetPath, ratingsDatasetPath: trainingPath })).toThrow('must precede');
    expect(getDriverEmpiricalRate('Train', 'Driver')).toBeNull();
    expect(getDriverEmpiricalRate('Holdout', 'Driver')).toBeNull();
    expect(getDriverEmpiricalRate('Stale', 'Driver')).toBeNull();
  });

  it('installs ratings from the explicitly supplied training partition only', () => {
    const training = fixture('2026-07-01', 'train-race');

    primeDriverRatings(training);

    expect(getDriverEmpiricalRate('Train', 'Driver')).not.toBeNull();
    expect(getDriverEmpiricalRate('Holdout', 'Driver')).toBeNull();
  });
});

describe('evaluation CLI rating arguments', () => {
  it('requires an explicit driver-rating policy', () => {
    expect(() => parseEvaluationArguments(['holdout.json'])).toThrow('Use --ratings-dataset');
  });

  it('accepts an earlier dataset path in either option order', () => {
    expect(parseEvaluationArguments(['--ratings-dataset', 'train.json', 'holdout.json']))
      .toEqual({ datasetPath: 'holdout.json', ratingsDatasetPath: 'train.json' });
    expect(parseEvaluationArguments(['holdout.json', '--ratings-dataset', 'train.json']))
      .toEqual({ datasetPath: 'holdout.json', ratingsDatasetPath: 'train.json' });
  });

  it('supports an explicit driver-disabled comparison', () => {
    expect(parseEvaluationArguments(['holdout.json', '--no-driver-ratings']))
      .toEqual({ datasetPath: 'holdout.json', ratingsDatasetPath: null });
  });

  it.each([
    ['--ratings-dataset'], ['--ratings-dataset', '--no-driver-ratings'],
    ['--no-driver-ratings', '--ratings-dataset', 'train.json'],
    ['--ratings-dataset', 'train.json', '--ratings-dataset', 'other.json'],
    ['holdout.json', 'other.json', '--no-driver-ratings'], ['--unknown'],
  ])('rejects malformed or ambiguous arguments %j', (...args) => {
    expect(() => parseEvaluationArguments(args)).toThrow();
  });
});
