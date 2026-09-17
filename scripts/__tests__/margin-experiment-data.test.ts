import { expect, it } from 'vitest';
import { latestWinningStart, winningMarginFeature } from '../margin-experiment-data';

const raw = { horseId: 7, allTimes: [{ raceId: '2025-01-01_1_1', raceDate: '2025-01-01', finishOrder: 1 }] };
it('requires a recent strictly earlier latest known win', () => {
  expect(latestWinningStart(raw, '2025-02-01')).not.toBeNull();
  expect(latestWinningStart(raw, '2025-01-01')).toBeNull();
  expect(latestWinningStart(raw, '2025-06-01')).toBeNull();
  expect(latestWinningStart({ ...raw, horseId: 0 }, '2025-02-01')).toBeNull();
  expect(latestWinningStart({ ...raw, lastRaceDate: '2025-01-15' }, '2025-02-01')).toBeNull();
  expect(latestWinningStart({ ...raw, gallopDates: ['2025-01-15'] }, '2025-02-01')).toBeNull();
});
it('uses only verified winners and keeps missing margins missing', () => {
  const race = { result: { victoryMargin: '5 längder' }, starts: [{ horse: { id: 7 }, result: { place: 1 } }] };
  expect(winningMarginFeature(race, 7).value).toBe(1);
  expect(winningMarginFeature(race, 8).value).toBeNull();
  expect(winningMarginFeature({ ...race, result: {} }, 7).value).toBeNull();
  expect(winningMarginFeature({ ...race, result: { victoryMargin: 'nos' } }, 7).value).toBe(-1);
});
