export type HorseGroup = 'A' | 'B' | 'C';
export interface ReducedRow { picks: number[]; probability: number; cCount: number }

export function horseGroups(probabilities: number[]): HorseGroup[] {
  if (!probabilities.length || probabilities.some(p => !Number.isFinite(p) || p <= 0 || p > 1)
    || Math.abs(probabilities.reduce((a, b) => a + b, 0) - 1) > 1e-9) {
    throw Error('Invalid normalized probabilities');
  }
  const top = Math.max(...probabilities);
  return probabilities.map(p => p >= top * 0.65 ? 'A' : p >= top * 0.25 ? 'B' : 'C');
}

export function compareRows(a: ReducedRow, b: ReducedRow): number {
  if (a.probability !== b.probability) return b.probability - a.probability;
  for (let i = 0; i < a.picks.length; i++) {
    if (a.picks[i] !== b.picks[i]) return a.picks[i] - b.picks[i];
  }
  return 0;
}

export function reducedRows(legs: number[][], limit: number, maxC: number): ReducedRow[] {
  if (!legs.length || !Number.isSafeInteger(limit) || limit < 1 || limit > 500
    || !Number.isSafeInteger(maxC) || maxC < 0 || maxC > legs.length) throw Error('Invalid row constraints');
  const groups = legs.map(horseGroups);
  let states: ReducedRow[][] = Array.from({ length: maxC + 1 }, () => []);
  states[0] = [{ picks: [], probability: 1, cCount: 0 }];
  for (let i = 0; i < legs.length; i++) {
    const next: ReducedRow[][] = Array.from({ length: maxC + 1 }, () => []);
    for (const rows of states) for (const row of rows) {
      legs[i].forEach((p, index) => {
        const cCount = row.cCount + Number(groups[i][index] === 'C');
        if (cCount <= maxC) next[cCount].push({ picks: [...row.picks, index], probability: row.probability * p, cCount });
      });
    }
    // Prefixes in the same state have identical future choices; only the best K can survive.
    states = next.map(rows => rows.sort(compareRows).slice(0, limit));
  }
  return states.flat().sort(compareRows).slice(0, limit);
}

export function scoreReducedRows(rows: ReducedRow[], winningIndices: number[][]) {
  if (!rows.length || winningIndices.some(w => !w.length) || rows.some(r => r.picks.length !== winningIndices.length)) {
    throw Error('Incomplete rows or winners');
  }
  const union = winningIndices.map((_, i) => [...new Set(rows.map(r => r.picks[i]))].sort((a, b) => a - b));
  const coveredLegs = union.filter((indices, i) => indices.some(n => winningIndices[i].includes(n))).length;
  const allCorrect = rows.some(row => row.picks.every((n, i) => winningIndices[i].includes(n)));
  return { allCorrect, coveredLegs, union, unionOnly: coveredLegs === winningIndices.length && !allCorrect,
    predictedAllCorrect: rows.reduce((sum, row) => sum + row.probability, 0) };
}

export function exactPairedP(newOnly: number, baselineOnly: number): number {
  const n = newOnly + baselineOnly;
  if (!n) return 1;
  let term = 2 ** -n, sum = term;
  for (let k = 1; k <= Math.min(newOnly, baselineOnly); k++) { term *= (n - k + 1) / k; sum += term; }
  return Math.min(1, 2 * sum);
}
