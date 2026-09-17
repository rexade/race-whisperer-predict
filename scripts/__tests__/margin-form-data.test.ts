import { describe, expect, it } from 'vitest';
import { marginForm, parseMargin, type MarginRace } from '../margin-form-data';

describe('experimental margin form', () => {
  it('parses lengths without inventing seconds for photo finishes', () => {
    expect(parseMargin('1 3/4 längd').lengths).toBe(1.75);
    expect(parseMargin('1,5 längd').lengths).toBe(1.5);
    expect(parseMargin('en halv längd').lengths).toBe(0.5);
    expect(parseMargin('Huvud')).toEqual({ kind: 'close', lengths: null });
    expect(parseMargin('dött lopp').lengths).toBe(0);
    expect(parseMargin('mystery').kind).toBe('unknown');
  });
  const race: MarginRace = { id: '2025-01-01_1_1', result: { victoryMargin: '5 längder' }, starts: [{ horse: { id: 7 }, result: { place: 1 } }, { horse: { id: 8 }, result: { place: 2 } }] };
  const history = [{ raceId: race.id, raceDate: '2025-01-01', finishOrder: 1 }];
  const races = new Map([[race.id, race]]);
  it('excludes same-day and future outcomes', () => {
    expect(marginForm(7, '2025-01-01', history, races).starts).toBe(0);
    expect(marginForm(7, '2024-12-31', history, races).starts).toBe(0);
  });
  it('joins by horse identity and only gives margins to winners', () => {
    expect(marginForm(7, '2025-02-01', history, races).weightedWinningLengths).toBe(5);
    expect(marginForm(8, '2025-02-01', history, races).weightedWinningLengths).toBeNull();
    expect(marginForm(9, '2025-02-01', history, races).linked).toBe(0);
  });
  it('does not treat missing history as a zero margin or duplicate it', () => {
    expect(marginForm(7, '2025-02-01', [{ raceDate: '2025-01-01', finishOrder: 1 }], races)).toMatchObject({ starts: 1, wins: 1, linked: 0, weightedWinningLengths: null });
    expect(marginForm(7, '2025-02-01', history, new Map()).weightedWinningLengths).toBeNull();
    expect(marginForm(7, '2025-02-01', [...history, ...history], races).starts).toBe(1);
  });
  it('selects the five latest starts before looking up margin coverage', () => {
    const newer = Array.from({ length: 5 }, (_, i) => ({ raceId: `2025-01-1${i}_1_1`, raceDate: `2025-01-1${i}`, finishOrder: 2 }));
    expect(marginForm(7, '2025-02-01', [...history, ...newer], races).measuredWins).toBe(0);
  });
});
