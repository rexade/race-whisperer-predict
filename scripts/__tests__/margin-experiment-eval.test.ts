import { expect, it } from 'vitest';
import { marginPick, selectMarginBeta, summarizeMargin, type ScoredMarginRace } from '../margin-experiment-eval';

const race: ScoredMarginRace = { raceId: 'r', date: '2025-01-01', winner: 'a', horses: [
  { key: 'a', score: 70, tieOrder: 0, feature: null }, { key: 'b', score: 70, tieOrder: 1, feature: 1 },
] };
it('preserves baseline ties and applies margin only when observed', () => {
  expect(marginPick(race, 0)).toBe('a');
  expect(marginPick(race, .1)).toBe('b');
  expect(marginPick({ ...race, horses: race.horses.map(h => ({ ...h, feature: null })) }, .4)).toBe('a');
});
it('prefers zero on tied validation and rejects later outcomes', () => {
  expect(selectMarginBeta([race], '2025-02-01').beta).toBe(0);
  expect(() => selectMarginBeta([race], '2025-01-01')).toThrow();
});
it('counts disagreements separately from unchanged winners', () => {
  const result = summarizeMargin([
    { date: 'a', winner: '1', baseline: '1', candidate: '2' },
    { date: 'a', winner: '1', baseline: '2', candidate: '1' },
    { date: 'b', winner: '1', baseline: '2', candidate: '3' },
    { date: 'b', winner: '1', baseline: '1', candidate: '1' },
  ]);
  expect(result).toMatchObject({ baselineHits: 2, candidateHits: 2, disagreements: 3, modelOnly: 1, baselineOnly: 1, neither: 1, mcnemarExactP: 1 });
  expect(result.delta95DateBootstrapPp).toEqual([0, 0]);
});
