// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import WeightManager from '../WeightManager';
import { FIELD_WEIGHTS } from '@/services/modernKm/fieldModel';
import { DEFAULT_WEIGHTS, type NormalizationWeights } from '@/services/modernKm/types';

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });
const render = (weights: NormalizationWeights) => act(() => {
  root.render(<WeightManager weights={weights} onWeightsChange={vi.fn()} onPostPositionCurvesChange={vi.fn()} />);
});

it('offers no weight controls for the fixed field model', () => {
  render(DEFAULT_WEIGHTS);
  expect(container.textContent).toContain('Distans');
  expect(container.textContent).not.toContain('Koefficienterna är fasta');

  render(FIELD_WEIGHTS);
  expect(container.textContent).toContain('Koefficienterna är fasta');
  expect(container.textContent).toContain('Experimentell modell. Inte verifierad live.');
  expect(container.textContent).not.toContain('Distans');
});
