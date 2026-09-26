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
  assertLimits(legProbabilities.length, maxRows, minCover);
  const cumulative = legProbabilities.map(leg => {
    assertDistribution(leg);
    let sum = 0;
    return leg.map(p => Math.log(sum += p));
  });
  return allocateByLegScores(cumulative, maxRows, minCover);
};

function assertLimits(legCount: number, maxRows: number, minCover?: number[]) {
  if (!Number.isFinite(maxRows) || maxRows < 0 || maxRows > Number.MAX_SAFE_INTEGER) {
    throw new RangeError('Invalid row budget');
  }
  if (minCover && (minCover.length !== legCount || minCover.some(n => !Number.isSafeInteger(n) || n < 1))) {
    throw new RangeError('Invalid coverage floors');
  }
}

function assertDistribution(leg: number[]) {
  if (!leg.length || leg.some(p => !Number.isFinite(p) || p < 0 || p > 1)
    || Math.abs(leg.reduce((a, b) => a + b, 0) - 1) > 1e-9) {
    throw new RangeError('Invalid probability distribution');
  }
}

/**
 * Exact integer-product dynamic programming over additive per-leg scores.
 * `legScores[i][n - 1]` is the score of covering n horses in leg i. Keeps the
 * best score for each exact row product; cheaper coupons win exact ties.
 */
function allocateByLegScores(legScores: number[][], maxRows: number, minCover?: number[]): number[] {
  if (!legScores.length) return [];
  const limit = Math.floor(maxRows);
  // Each layer maps an exact row product to its best score and a back-pointer.
  type Step = { score: number; previous: number; n: number };
  const layers: Map<number, Step>[] = [];
  let states = new Map<number, Step>([[1, { score: 0, previous: 0, n: 0 }]]);
  for (let i = 0; i < legScores.length; i++) {
    const next = new Map<number, Step>();
    for (const [rows, state] of states) {
      const upper = Math.min(legScores[i].length, Math.floor(limit / rows));
      for (let n = minCover?.[i] ?? 1; n <= upper; n++) {
        const cost = rows * n;
        const score = state.score + legScores[i][n - 1];
        const existing = next.get(cost);
        if (!existing || score > existing.score) next.set(cost, { score, previous: rows, n });
      }
    }
    if (!next.size) return [];
    layers.push(next);
    states = next;
  }
  let bestCost = 0, bestScore = -Infinity, found = false;
  // Cheaper coupons win exact probability ties. No extra rows for zero gain.
  for (const [cost, state] of [...states].sort(([a], [b]) => a - b)) {
    if (!found || state.score > bestScore) { bestCost = cost; bestScore = state.score; found = true; }
  }
  const counts: number[] = new Array(layers.length);
  for (let i = layers.length - 1, cost = bestCost; i >= 0; i--) {
    const step = layers[i].get(cost)!;
    counts[i] = step.n;
    cost = step.previous;
  }
  return counts;
}

/**
 * Streck below this share is priced as this share. A horse almost nobody has
 * marked would make our own rows a large part of its winning pool, which the
 * separable payout estimate below ignores; the floor keeps such a horse from
 * dominating the coupon on an estimate that cannot hold.
 */
export const VALUE_SHARE_FLOOR = 0.01;

/** Largest field searched over every subset; larger fields fall back to an approximation. */
const MAX_EXACT_FIELD = 16;

export interface ValueLeg {
  /** Win probabilities for the hit chance, in the leg's ranked order. Must sum to 1. */
  probabilities: number[];
  /** Win probabilities that price the payout against streck. Absent: `probabilities`. */
  valueProbabilities?: number[];
  /** The public's share of the pool's rows for the same horses (streck, any scale). */
  shares: number[];
  /** Which horses may be the only selection in this leg. Absent: any horse. */
  singleEligible?: boolean[];
}

export interface ValueAllocation {
  counts: number[];
  /** Selected input indices per leg, ascending (so in ranked order). */
  selections: number[][];
}

/** Streck normalized over the active field. */
export const normalizeShares = (shares: number[]): number[] => {
  const total = shares.reduce((a, b) => a + b, 0);
  if (!shares.length || shares.some(s => !Number.isFinite(s) || s < 0) || !(total > 0)) {
    throw new RangeError('Invalid bet distribution');
  }
  return shares.map(s => s / total);
};

/**
 * A horse's expected payout relative to the pool's average horse.
 *
 * In a pari-mutuel V-game a winning row is paid the pool divided by the number
 * of winning rows, and the public's rows contain a horse in proportion to its
 * streck. Treating the public's choices as independent across legs, a row's
 * expected payout is proportional to the product of p / streck over its legs.
 * A value of 1 is exactly what the crowd pays for; above 1 the model thinks
 * the horse wins more often than the crowd has marked it.
 */
export const valueRatios = (probabilities: number[], shares: number[]): number[] => {
  const normalized = normalizeShares(shares);
  if (normalized.length !== probabilities.length) throw new RangeError('Mismatched bet distribution');
  return probabilities.map((p, i) => p / Math.max(normalized[i], VALUE_SHARE_FLOOR));
};

/** Value ratios of a leg, priced from its value probabilities when given. */
export const legValues = (leg: ValueLeg): number[] => {
  const priced = leg.valueProbabilities ?? leg.probabilities;
  if (priced.length !== leg.probabilities.length) throw new RangeError('Mismatched value probabilities');
  assertDistribution(priced);
  return valueRatios(priced, leg.shares);
};

const TIE = 1e-12;

/** Deterministic preference: score, then hit probability, then better-ranked horses. */
function prefer(score: number, hit: number, mask: number, bestScore: number, bestHit: number, bestMask: number): boolean {
  if (score > bestScore + TIE) return true;
  if (score < bestScore - TIE) return false;
  if (hit > bestHit + TIE) return true;
  if (hit < bestHit - TIE) return false;
  const difference = mask ^ bestMask;
  return difference !== 0 && (mask & difference & -difference) !== 0;
}

type SubsetOption = { score: number; indices: number[] };

/** A validated leg with its candidate subsets tabulated once, so many weights can be solved cheaply. */
interface PreparedLeg {
  p: number[];
  v: number[];
  singles?: boolean[];
  /**
   * For each subset size (index size - 1), the subsets no other subset of that
   * size beats on both hit chance and value. Only these can maximize a
   * weighted sum of the two logs. Absent for oversized fields.
   */
  frontiers?: Array<{ masks: number[]; logHits: number[]; logValues: number[] }>;
}

/** Lower-index (better-ranked) horses first at the first difference. */
const maskOrder = (a: number, b: number) => {
  const difference = a ^ b;
  return difference === 0 ? 0 : (a & difference & -difference) !== 0 ? -1 : 1;
};

function prepareLeg(leg: ValueLeg): PreparedLeg {
  assertDistribution(leg.probabilities);
  if (leg.singleEligible && leg.singleEligible.length !== leg.probabilities.length) throw new RangeError('Mismatched single eligibility');
  const p = leg.probabilities, v = legValues(leg), n = p.length, singles = leg.singleEligible;
  if (n > MAX_EXACT_FIELD) return { p, v, singles };
  const size = 1 << n;
  const hits = new Float64Array(size), values = new Float64Array(size), sizes = new Uint8Array(size);
  // Per size, a staircase sorted by hit ascending and therefore value descending.
  const stairs = Array.from({ length: n + 1 }, () => ({ masks: [] as number[], hits: [] as number[], values: [] as number[] }));
  for (let mask = 1; mask < size; mask++) {
    const low = mask & -mask;
    const index = 31 - Math.clz32(low);
    const rest = mask ^ low;
    const hit = hits[mask] = hits[rest] + p[index];
    const value = values[mask] = values[rest] + v[index];
    const k = sizes[mask] = sizes[rest] + 1;
    if (k === 1 && singles && !singles[index]) continue;
    const stair = stairs[k];
    // First step with at least this hit chance: if it also has at least this value, this subset is dominated.
    let lo = 0, hi = stair.hits.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (stair.hits[mid] < hit) lo = mid + 1; else hi = mid; }
    if (lo < stair.hits.length && stair.values[lo] >= value) {
      if (stair.hits[lo] === hit && stair.values[lo] === value && maskOrder(mask, stair.masks[lo]) < 0) stair.masks[lo] = mask;
      continue;
    }
    // Drop the steps this subset dominates: lower hit chance and no more value.
    let from = lo;
    while (from > 0 && stair.values[from - 1] <= value) from--;
    stair.masks.splice(from, lo - from, mask);
    stair.hits.splice(from, lo - from, hit);
    stair.values.splice(from, lo - from, value);
  }
  const frontiers = stairs.slice(1).map(stair => ({
    masks: stair.masks, logHits: stair.hits.map(Math.log), logValues: stair.values.map(Math.log),
  }));
  return { p, v, singles, frontiers };
}

/**
 * Best subset of each size for one leg under
 *   (1 - w) * ln(sum of p) + w * ln(sum of p / streck).
 * Exact over every subset for real field sizes; larger fields fall back to the
 * best top-k of a sweep of linear orderings, which is only an approximation.
 */
function bestSubsetsBySize(leg: PreparedLeg, valueWeight: number): SubsetOption[] {
  const { p, v, singles } = leg;
  const n = p.length;
  const scoreOf = (logHit: number, logValue: number) =>
    (valueWeight === 1 ? 0 : (1 - valueWeight) * logHit) + (valueWeight === 0 ? 0 : valueWeight * logValue);
  const bestScore = new Array<number>(n + 1).fill(-Infinity);
  const bestHit = new Array<number>(n + 1).fill(-Infinity);
  const bestMask = new Array<number>(n + 1).fill(0);
  const bestIndices: number[][] = Array.from({ length: n + 1 }, () => []);

  if (leg.frontiers) {
    leg.frontiers.forEach((frontier, i) => {
      const k = i + 1;
      frontier.masks.forEach((mask, j) => {
        const score = scoreOf(frontier.logHits[j], frontier.logValues[j]);
        if (prefer(score, frontier.logHits[j], mask, bestScore[k], bestHit[k], bestMask[k])) {
          bestScore[k] = score; bestHit[k] = frontier.logHits[j]; bestMask[k] = mask;
        }
      });
      if (frontier.masks.length) for (let h = 0; h < n; h++) if (bestMask[k] & (1 << h)) bestIndices[k].push(h);
    });
  } else {
    const consider = (indices: number[], mask: number) => {
      const k = indices.length;
      if (k === 1 && singles && !singles[indices[0]]) return;
      let hit = 0, value = 0;
      for (const i of indices) { hit += p[i]; value += v[i]; }
      const score = scoreOf(Math.log(hit), Math.log(value));
      if (prefer(score, Math.log(hit), mask, bestScore[k], bestHit[k], bestMask[k])) {
        bestScore[k] = score; bestHit[k] = Math.log(hit); bestMask[k] = mask; bestIndices[k] = indices;
      }
    };
    const hitScale = Math.max(...p), valueScale = Math.max(...v);
    for (let step = 0; step <= 20; step++) {
      const lean = step / 20;
      const order = p.map((_, i) => i).sort((a, b) =>
        ((1 - lean) * p[b] / hitScale + lean * v[b] / valueScale) - ((1 - lean) * p[a] / hitScale + lean * v[a] / valueScale) || a - b);
      for (let k = 1; k <= n; k++) {
        const indices = order.slice(0, k).sort((a, b) => a - b);
        // Masks only break ties here, so indices beyond 31 bits simply do not take part.
        consider(indices, indices.reduce((mask, i) => i < 31 ? mask | (1 << i) : mask, 0));
      }
      if (singles) p.forEach((_, i) => consider([i], i < 31 ? 1 << i : 0));
    }
  }
  return bestIndices.slice(1).map((indices, i) => ({ score: indices.length ? bestScore[i + 1] : -Infinity, indices }));
}

function solve(legs: PreparedLeg[], maxRows: number, valueWeight: number, minCover?: number[]): ValueAllocation {
  const options = legs.map(leg => bestSubsetsBySize(leg, valueWeight));
  const floors = legs.map((leg, i) => Math.max(minCover?.[i] ?? 1, leg.singles?.some(Boolean) === false ? 2 : 1));
  const counts = allocateByLegScores(options.map(leg => leg.map(option => option.score)), maxRows, floors);
  if (counts.length !== legs.length || counts.some((n, i) => !Number.isFinite(options[i][n - 1].score))) {
    return { counts: [], selections: [] };
  }
  return { counts, selections: counts.map((n, i) => options[i][n - 1].indices) };
}

const hitChance = (legs: PreparedLeg[], allocation: ValueAllocation) =>
  allocation.selections.reduce((product, chosen, i) => product * chosen.reduce((sum, n) => sum + legs[i].p[n], 0), 1);

/**
 * Choose which horses to cover in each leg, within a row budget, trading hit
 * chance against expected payout.
 *
 * Maximizes (1 - w) * ln P(all legs covered) + w * ln E[top-tier payout],
 * assuming independent legs. The hit chance uses `probabilities`; the payout
 * is priced by `valueProbabilities` against streck when given. w = 0 is the
 * hit-chance coupon (the same prefixes as allocateBudget); w = 1 maximizes the
 * expected payout alone. Unlike allocateBudget the selection in a leg need not
 * be a prefix of the ranking: an over-marked favourite can make way for a
 * horse the crowd has under-marked. Exact for fields up to 16 horses.
 *
 * Returns empty counts when no coupon fits the budget and floors.
 */
export const allocateValueCoupon = (
  legs: ValueLeg[],
  maxRows: number,
  valueWeight: number,
  minCover?: number[],
): ValueAllocation => {
  assertLimits(legs.length, maxRows, minCover);
  if (!Number.isFinite(valueWeight) || valueWeight < 0 || valueWeight > 1) throw new RangeError('Invalid value weight');
  return solve(legs.map(prepareLeg), maxRows, valueWeight, minCover);
};

/**
 * The highest expected payout that keeps at least `hitFloor` of the best
 * achievable hit chance.
 *
 * Pure payout maximization turns a coupon into a lottery ticket, and the
 * payout estimate is least trustworthy exactly there: for combinations the
 * crowd has almost no rows on, our own rows would be a large share of the
 * winners and the real payout is capped by the pool. A floor on hit chance
 * keeps the coupon where the estimate holds. As the payout weight rises the
 * optimal hit chance can only fall, so a binary search on the weight finds
 * the last solution above the floor.
 */
export const allocateWithHitFloor = (
  legs: ValueLeg[],
  maxRows: number,
  hitFloor: number,
  minCover?: number[],
): ValueAllocation & { valueWeight: number } => {
  assertLimits(legs.length, maxRows, minCover);
  if (!(Number.isFinite(hitFloor) && hitFloor > 0 && hitFloor <= 1)) throw new RangeError('Invalid hit floor');
  const prepared = legs.map(prepareLeg);
  const base = solve(prepared, maxRows, 0, minCover);
  if (base.counts.length !== legs.length) return { ...base, valueWeight: 0 };
  const target = hitFloor * hitChance(prepared, base) * (1 - 1e-9);
  const top = solve(prepared, maxRows, 1, minCover);
  if (top.counts.length === legs.length && hitChance(prepared, top) >= target) return { ...top, valueWeight: 1 };
  let low = 0, high = 1, best = base;
  for (let step = 0; step < 24; step++) {
    const weight = (low + high) / 2;
    const candidate = solve(prepared, maxRows, weight, minCover);
    if (candidate.counts.length === legs.length && hitChance(prepared, candidate) >= target) { low = weight; best = candidate; }
    else high = weight;
  }
  return { ...best, valueWeight: low };
};

export interface SelectionSummary {
  /** Model probability that every leg is covered. */
  hitProbability: number;
  /** Mean over the coupon's rows of the product of value ratios: 1 = the crowd's average row. */
  valueIndex: number;
}

/** Hit chance and value index of an explicit selection. */
export const summarizeSelections = (legs: ValueLeg[], selections: number[][]): SelectionSummary => {
  if (selections.length !== legs.length || selections.some(s => !s.length)) throw new RangeError('Incomplete selection');
  let hitProbability = 1, valueIndex = 1;
  legs.forEach((leg, i) => {
    const values = legValues(leg);
    const chosen = selections[i];
    if (new Set(chosen).size !== chosen.length || chosen.some(index => !(index >= 0 && index < values.length))) {
      throw new RangeError('Invalid selection');
    }
    hitProbability *= chosen.reduce((sum, index) => sum + leg.probabilities[index], 0);
    valueIndex *= chosen.reduce((sum, index) => sum + values[index], 0) / chosen.length;
  });
  return { hitProbability, valueIndex };
};
