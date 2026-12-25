// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WEIGHT_PRESETS } from '@/services/modernKm/presetWeights';
import { DEFAULT_WEIGHTS } from '@/services/modernKm/types';
import { getDefaultPostPositionCurves, type PostPositionCurves } from '@/services/modernKm/index';
import { parseNormalizationWeights } from '@/services/modernKm/weightConfig';
import { applyPresetModel, resolvePresetModel } from '../weightPresetModel';

const v44 = () => {
  const matches = WEIGHT_PRESETS.filter(preset => preset.name.startsWith('V44 '));
  expect(matches).toHaveLength(1);
  return matches[0];
};

describe('V44 frozen joint-calibration preset', () => {
  it('is explicitly experimental and leaves the V43 reference weights unchanged', () => {
    expect(v44().name).toContain('Experimental');
    expect(WEIGHT_PRESETS.find(preset => preset.name.startsWith('V43 '))?.weights)
      .toEqual(DEFAULT_WEIGHTS);
    expect(v44().weights).not.toEqual(DEFAULT_WEIGHTS);
  });

  it('preserves every coefficient from the frozen final candidate at full precision', () => {
    const weights = v44().weights;
    expect(Object.keys(weights)).toEqual(Object.keys(DEFAULT_WEIGHTS));
    // SHA-256 of JSON.stringify(models.final.weights), not the rounded report table.
    const fingerprint = createHash('sha256').update(JSON.stringify(weights)).digest('hex');
    expect(fingerprint).toBe('401839e9fc178309aea1e1166765c17405fce141727725b87fa8651ae505802d');
  });

  it('carries the flat curves used during evaluation explicitly', () => {
    expect(v44().postPositionCurves).toEqual(getDefaultPostPositionCurves());
    expect(v44().postPositionCurves).not.toHaveProperty('byDistance');
  });

  it('replaces a previous bucketed preset with both halves of V44', () => {
    const previous = WEIGHT_PRESETS.find(preset => preset.name.startsWith('V39 '));
    expect(previous?.postPositionCurves?.byDistance).toBeDefined();
    let weights = previous!.weights;
    let curves: PostPositionCurves = previous!.postPositionCurves!;

    const applied = applyPresetModel(v44(), {
      applyWeights: value => { weights = value; },
      applyPostPositionCurves: value => { curves = value; },
    });

    expect({ weights, postPositionCurves: curves }).toEqual(resolvePresetModel(v44()));
    expect(applied.postPositionCurves).toEqual(getDefaultPostPositionCurves());
    expect(curves).not.toHaveProperty('byDistance');
  });

  it('survives model export and weight validation without rounding or clipping', () => {
    const model = resolvePresetModel(v44());
    const imported = JSON.parse(JSON.stringify(model));
    expect(parseNormalizationWeights(imported.weights)).toEqual(model.weights);
    expect(imported.postPositionCurves).toEqual(model.postPositionCurves);
  });
});
