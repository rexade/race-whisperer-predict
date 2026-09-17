import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  loadEvaluationDataset: vi.fn(() => []),
  evaluateWeights: vi.fn(async () => ({ winAccuracy: 0, winnerMRR: 0, topPickAccuracy: 0, racesEvaluated: 0 })),
}));

vi.mock('../cli-common', async importOriginal => ({
  ...await importOriginal<typeof import('../cli-common')>(),
  loadEvaluationDataset: mocks.loadEvaluationDataset,
}));
vi.mock('../../src/services/calibration/historicalCalibrationService', () => ({ evaluateWeights: mocks.evaluateWeights }));

import { main } from '../evaluate-cli';
import { WEIGHT_PRESETS } from '../../src/services/modernKm/presetWeights';

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('legacy preset evaluation entrypoint', () => {
  it('passes the complete preset, including post-position curves, through the guarded loader', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});

    await main(['holdout.json', '--ratings-dataset', 'training.json']);

    expect(mocks.loadEvaluationDataset).toHaveBeenCalledWith({
      datasetPath: 'holdout.json', ratingsDatasetPath: 'training.json',
    });
    expect(mocks.evaluateWeights).toHaveBeenCalledTimes(WEIGHT_PRESETS.length + 1);
    WEIGHT_PRESETS.forEach((preset, index) => {
      expect(mocks.evaluateWeights).toHaveBeenNthCalledWith(index + 2, [], preset.weights, preset.postPositionCurves);
    });
  });

  it('refuses implicit full-dataset ratings before any evaluation starts', async () => {
    await expect(main(['holdout.json'])).rejects.toThrow('Use --ratings-dataset');
    expect(mocks.loadEvaluationDataset).not.toHaveBeenCalled();
    expect(mocks.evaluateWeights).not.toHaveBeenCalled();
  });
});
