/**
 * Turn predicted km-times into a win-probability distribution over a field.
 *
 * This is a CALIBRATION, not a model. It puts numbers on an order the
 * prediction layer has already decided, and being monotone in predicted time
 * it cannot reorder the field however the temperature is set. That is the
 * contract the ticket engine depends on: the model owns who is best, the
 * ticket engine only decides how deep to cover.
 *
 * Calibration quality must be validated separately from allocation accuracy.
 */
export const calibrateWinProbabilities = (predictedSeconds: number[], temperature: number): number[] => {
  // Faster is better, so time enters negatively. Shift by the fastest before
  // exponentiating to keep the computation numerically stable.
  const fastest = Math.min(...predictedSeconds);
  const e = predictedSeconds.map(s => Math.exp(-(s - fastest) / temperature));
  const total = e.reduce((a, b) => a + b, 0);
  return e.map(v => v / total);
};

/**
 * Decide how many of each leg's top-ranked horses to cover, within a row budget.
 *
 * The ticket layer answers a different question from the prediction layer:
 * not "who wins" but "where does the next krona buy the most hit probability".
 * It never reorders anything - it only ever takes the top n of an order the
 * model already fixed.
 *
 * Dynamic programming keeps the best log probability for each exact integer
 * row product. Equal-cost inferior prefixes cannot improve any later leg.
 * This is optimal for the supplied rankings/probabilities assuming independent
 * legs, not a guarantee about real outcomes. Returns [] if no coupon fits.
 */
export const allocateBudget = (
  legProbabilities: number[][],
  maxRows: number,
  minCover?: number[],
): number[] => {
  if (!Number.isFinite(maxRows) || maxRows < 0 || maxRows > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Invalid row budget');
  }
  if (minCover && (minCover.length !== legProbabilities.length || minCover.some(n => !Number.isSafeInteger(n) || n < 1))) {
    throw new RangeError('Invalid coverage floors');
  }
  const cumulative = legProbabilities.map(leg => {
    if (!leg.length || leg.some(p => !Number.isFinite(p) || p < 0 || p > 1)
      || Math.abs(leg.reduce((a, b) => a + b, 0) - 1) > 1e-9) {
      throw new RangeError('Invalid probability distribution');
    }
    let sum = 0;
    return leg.map(p => Math.log(sum += p));
  });
  if (!legProbabilities.length) return [];
  const limit = Math.floor(maxRows);
  type State = { logProbability: number; counts: number[] };
  let states = new Map<number, State>([[1, { logProbability: 0, counts: [] }]]);
  for (let i = 0; i < cumulative.length; i++) {
    const next = new Map<number, State>();
    for (const [rows, state] of states) {
      const upper = Math.min(cumulative[i].length, Math.floor(limit / rows));
      for (let n = minCover?.[i] ?? 1; n <= upper; n++) {
        const cost = rows * n;
        const logProbability = state.logProbability + cumulative[i][n - 1];
        const existing = next.get(cost);
        if (!existing || logProbability > existing.logProbability) {
          next.set(cost, { logProbability, counts: [...state.counts, n] });
        }
      }
    }
    states = next;
    if (!states.size) return [];
  }
  let best: State | undefined;
  // Cheaper coupons win exact probability ties. No extra rows for zero gain.
  for (const [, state] of [...states].sort(([a], [b]) => a - b)) {
    if (!best || state.logProbability > best.logProbability) best = state;
  }
  return best?.counts ?? [];
};
