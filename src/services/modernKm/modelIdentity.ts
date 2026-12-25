import type { NormalizationWeights } from './types';
import type { PostPositionCurves } from './index';
import { V44_MODEL_ID, V44_WEIGHTS, V44_CURVES } from './v44Model';
import { FIELD_MODEL_ID } from './fieldModel';
import { DEFAULT_AUTO_CURVE, DEFAULT_VOLTE_CURVE } from './postPositionCalculator';

export { V44_MODEL_ID } from './v44Model';

function sameValues(actual: Record<string, number>, expected: Record<string, number>): boolean {
  return Object.keys(actual).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, value]) => actual[key] === value);
}

/** Probability calibration belongs to the actual scoring model, not the selected UI label. */
export function predictionModelId(weights: NormalizationWeights, curves?: PostPositionCurves): string | undefined {
  if (weights.fieldModel === 1) return FIELD_MODEL_ID;
  if (curves?.byDistance || !sameValues(weights as unknown as Record<string, number>, V44_WEIGHTS as unknown as Record<string, number>)) return undefined;
  return sameValues(curves?.auto ?? DEFAULT_AUTO_CURVE, V44_CURVES.auto)
    && sameValues(curves?.volte ?? DEFAULT_VOLTE_CURVE, V44_CURVES.volte)
    ? V44_MODEL_ID : undefined;
}
