import { expect, it } from 'vitest';
import { compareRows, exactPairedP, horseGroups, reducedRows, scoreReducedRows, type ReducedRow } from '../abc-coupon-data';

it('groups by relative probability, including multiple A horses and threshold boundaries', () => {
  expect(horseGroups([0.4, 0.26, 0.24, 0.1])).toEqual(['A', 'A', 'B', 'B']);
  expect(horseGroups([0.6, 0.3, 0.1])).toEqual(['A', 'B', 'C']);
});

it('matches exhaustive top-K enumeration on 150 deterministic small fields', () => {
  let seed = 17092026;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 2 ** 32; };
  for (let t = 0; t < 150; t++) {
    const legs = Array.from({ length: 2 + Math.floor(rand() * 3) }, () => {
      const weights = Array.from({ length: 2 + Math.floor(rand() * 3) }, () => 1 + Math.floor(rand() * 40));
      const sum = weights.reduce((a, b) => a + b, 0);
      return weights.map(w => w / sum);
    });
    const groups = legs.map(horseGroups);
    let all: ReducedRow[] = [{ picks: [], probability: 1, cCount: 0 }];
    legs.forEach((leg, i) => { all = all.flatMap(row => leg.map((p, n) => ({ picks: [...row.picks, n],
      probability: row.probability * p, cCount: row.cCount + Number(groups[i][n] === 'C') }))); });
    for (const maxC of [0, 1, legs.length]) {
      const limit = 1 + Math.floor(rand() * 30);
      expect(reducedRows(legs, limit, maxC)).toEqual(all.filter(r => r.cCount <= maxC).sort(compareRows).slice(0, limit));
    }
  }
});

it('breaks ties deterministically and never duplicates or overspends rows', () => {
  const rows = reducedRows([[0.5, 0.5], [0.5, 0.5]], 3, 1);
  expect(rows.map(r => r.picks)).toEqual([[0, 0], [0, 1], [1, 0]]);
  expect(reducedRows([[1], [1]], 500, 1)).toHaveLength(1);
  const large = reducedRows(Array.from({ length: 8 }, () => [0.5, 0.3, 0.2]), 500, 1);
  expect(large).toHaveLength(500);
  expect(new Set(large.map(r => r.picks.join(','))).size).toBe(500);
});

it('does not mistake union coverage for a winning purchased row; supports dead heats', () => {
  const rows = [{ picks: [0, 1], probability: 0.2, cCount: 0 }, { picks: [1, 0], probability: 0.2, cCount: 0 }];
  expect(scoreReducedRows(rows, [[0], [0]])).toMatchObject({ allCorrect: false, unionOnly: true, coveredLegs: 2, predictedAllCorrect: 0.4 });
  expect(scoreReducedRows(rows, [[0, 1], [0]])).toMatchObject({ allCorrect: true, unionOnly: false });
});

it('rejects incomplete or invalid planner input', () => {
  for (const legs of [[], [[]], [[0, 1]], [[NaN, 1]], [[0.2, 0.2]]]) expect(() => reducedRows(legs, 500, 1)).toThrow();
  expect(() => reducedRows([[1]], 501, 1)).toThrow();
  expect(() => reducedRows([[1]], 1, -1)).toThrow();
  expect(() => scoreReducedRows([], [[0]])).toThrow();
  expect(exactPairedP(0, 0)).toBe(1);
  expect(exactPairedP(3, 0)).toBe(0.25);
});
