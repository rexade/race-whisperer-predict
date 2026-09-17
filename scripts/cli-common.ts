/**
 * Shared helpers for CLI evaluation scripts.
 * Handles dataset loading, hydration, and driver rating bootstrap.
 */

import './node-polyfills';
import * as fs from 'fs';
import { CalibrationDataset } from '../src/services/calibration/historicalCalibrationService';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';

/** Reconstruct Maps from plain objects (JSON→Map conversion) */
export function hydrateDataset(raw: any[]): CalibrationDataset {
  return raw.map(dateData => ({
    ...dateData,
    races: dateData.races.map((race: any) => ({
      ...race,
      actualResults: new Map(Object.entries(race.actualResults).map(
        ([k, v]) => [String(k), v]
      )),
    })),
  }));
}

export interface LoadDatasetOptions {
  /** Keep false for holdout/fold datasets; ratings must come from training data only. */
  primeDriverRatings?: boolean;
}

/** Install empirical ratings derived only from the supplied training partition. */
export function primeDriverRatings(dataset: CalibrationDataset): number {
  const driverRatings = computeDriverRatings(dataset);
  saveDriverRatings(driverRatings);
  console.log(`Driver empirical ratings: ${driverRatings.size} drivers`);
  return driverRatings.size;
}

/** Load and hydrate a dataset. Rating priming is opt-out for legacy full-dataset tools. */
export function loadDataset(
  path: string,
  options: LoadDatasetOptions = {}
): CalibrationDataset {
  console.log(`Loading ${path}…`);
  const raw = JSON.parse(fs.readFileSync(path, 'utf-8'));
  const dataset = hydrateDataset(raw);

  if (options.primeDriverRatings !== false) primeDriverRatings(dataset);

  const totalRaces = dataset.reduce((s, d) => s + d.races.length, 0);
  console.log(`Dataset: ${dataset.length} dates, ${totalRaces} races\n`);

  return dataset;
}

export interface EvaluationArguments {
  datasetPath: string;
  ratingsDatasetPath: string | null;
}

/** Rating state is always an explicit choice when scoring held-out outcomes. */
export function parseEvaluationArguments(args: string[]): EvaluationArguments {
  let datasetPath: string | undefined;
  let ratingsDatasetPath: string | null | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--ratings-dataset') {
      if (ratingsDatasetPath !== undefined) throw new Error('Choose one driver-rating source');
      const value = args[++i];
      if (!value || value.startsWith('-')) throw new Error('--ratings-dataset requires a path');
      ratingsDatasetPath = value;
    } else if (arg === '--no-driver-ratings') {
      if (ratingsDatasetPath !== undefined) throw new Error('Choose one driver-rating source');
      ratingsDatasetPath = null;
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown evaluation option: ${arg}`);
    } else {
      if (datasetPath) throw new Error('Provide one evaluation dataset');
      datasetPath = arg;
    }
  }
  if (ratingsDatasetPath === undefined) {
    throw new Error('Use --ratings-dataset with strictly earlier training data, or explicitly use --no-driver-ratings');
  }
  return { datasetPath: datasetPath ?? 'calibration-dataset-6mo.json', ratingsDatasetPath };
}

function partitionDetails(dataset: CalibrationDataset, label: string): { dates: string[]; raceIds: Set<string> } {
  const dates = dataset.map(day => day.date);
  for (const date of dates) {
    const parsed = typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date) : NaN;
    if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== date) {
      throw new Error(`${label} contains an invalid date: ${date}`);
    }
  }
  const raceIds = new Set<string>();
  for (const day of dataset) {
    for (const race of day.races) {
      if (typeof race.raceId !== 'string' || !race.raceId.trim()) throw new Error(`${label} contains a missing race ID`);
      if (raceIds.has(race.raceId)) throw new Error(`${label} contains a duplicate race: ${race.raceId}`);
      raceIds.add(race.raceId);
    }
  }
  if (!dates.length || !raceIds.size) throw new Error(`${label} contains no races`);
  return { dates: [...dates].sort(), raceIds };
}

export function validateDriverRatingPartition(training: CalibrationDataset, evaluation: CalibrationDataset): void {
  const before = partitionDetails(training, 'Driver-rating training data');
  const after = partitionDetails(evaluation, 'Evaluation data');
  for (const id of before.raceIds) {
    if (after.raceIds.has(id)) throw new Error(`Driver-rating training and evaluation data overlap: ${id}`);
  }
  if (before.dates[before.dates.length - 1] >= after.dates[0]) {
    throw new Error('Every driver-rating training date must precede every evaluation date');
  }
}

export function loadEvaluationDataset(options: EvaluationArguments): CalibrationDataset {
  // Clear any previous evaluation's state before reading or validating inputs.
  saveDriverRatings(new Map());
  const dataset = loadDataset(options.datasetPath, { primeDriverRatings: false });
  partitionDetails(dataset, 'Evaluation data');
  if (options.ratingsDatasetPath === null) {
    console.warn('Driver empirical ratings explicitly disabled; these results do not evaluate the complete driver-enabled preset.');
    return dataset;
  }
  const training = loadDataset(options.ratingsDatasetPath, { primeDriverRatings: false });
  validateDriverRatingPartition(training, dataset);
  primeDriverRatings(training);
  return dataset;
}
