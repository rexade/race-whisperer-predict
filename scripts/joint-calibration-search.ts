import { saStepSize } from '../src/services/calibration/weightOptimizer';
import { activeDimensions, DEFAULT_VECTOR, makeHitCounter, type JointRace } from './joint-calibration-data';

export const JOINT_LAMBDAS = [0.1, 0.01, 0.001, 0];
export const SEARCH_SEEDS = [20260915, 20260916];
export const SEARCH_OPTIONS = { annealingSteps: 800, steps: [1, .5, .2, .1, .05], passesPerStep: 2 };
export const seededRandom = (seed: number) => {
  let state = seed >>> 0;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 0x100000000; };
};
const clamp = (value: number) => Math.max(0, Math.min(7, value));

export interface SearchScore { hits: number; loss: number; distance: number }
export interface SearchResult extends SearchScore {
  weights: number[];
  seed: number;
  lambda: number;
  evaluations: number;
  trainRaces: number;
  activeDimensions: number[];
  trace: Array<{ iteration: number; hits: number; loss: number }>;
}
const better = (a: SearchScore, b: SearchScore) => a.loss < b.loss - 1e-12 ||
  (Math.abs(a.loss - b.loss) <= 1e-12 && a.distance < b.distance - 1e-12);

export function jointSearch(races: JointRace[], lambda: number, seed: number, jitter = false,
  options = SEARCH_OPTIONS): SearchResult {
  if (!races.length || !Number.isFinite(lambda) || lambda < 0) throw new Error('Invalid search inputs');
  const axes = activeDimensions(races);
  const count = makeHitCounter(races);
  const rng = seededRandom(seed);
  let evaluations = 0;
  const score = (w: number[]): SearchScore => {
    evaluations++;
    const distance = axes.reduce((s, i) => s + (w[i] - DEFAULT_VECTOR[i]) ** 2, 0) / Math.max(1, axes.length);
    const hits = count(w);
    return { hits, distance, loss: -hits / races.length + lambda * distance };
  };
  let best = [...DEFAULT_VECTOR];
  let bestScore = score(best);
  let current = [...best];
  if (jitter) for (const i of axes) current[i] = clamp(current[i] + (rng() - .5) * 1.5);
  let currentScore = jitter ? score(current) : bestScore;
  if (better(currentScore, bestScore)) { best = [...current]; bestScore = currentScore; }
  const trace = [{ iteration: 0, hits: bestScore.hits, loss: bestScore.loss }];
  for (let step = 0; step < options.annealingSteps && axes.length; step++) {
    const temperature = .05 * Math.pow(.003 / .05, (step + 1) / Math.max(1, options.annealingSteps));
    const mode = rng();
    const dimensions = Math.min(axes.length, mode < .6 ? 1 : mode < .9 ? 3 : 6);
    const selected = new Set<number>();
    while (selected.size < dimensions) selected.add(axes[Math.floor(rng() * axes.length)]);
    const proposal = [...current];
    for (const index of selected) proposal[index] = clamp(proposal[index] + saStepSize(temperature, rng()) * (rng() < .5 ? -1 : 1));
    const scored = score(proposal);
    if (scored.loss <= currentScore.loss || rng() < Math.exp((currentScore.loss - scored.loss) / temperature)) {
      current = proposal;
      currentScore = scored;
      if (better(scored, bestScore)) { best = [...proposal]; bestScore = scored; }
    }
    if ((step + 1) % 100 === 0) trace.push({ iteration: step + 1, hits: bestScore.hits, loss: bestScore.loss });
  }
  for (const step of options.steps) {
    for (let pass = 0; pass < options.passesPerStep; pass++) {
      let improved = false;
      for (const index of axes) {
        for (const direction of [step, -step]) {
          const proposal = [...best];
          proposal[index] = clamp(proposal[index] + direction);
          if (proposal[index] === best[index]) continue;
          const scored = score(proposal);
          if (better(scored, bestScore)) { best = proposal; bestScore = scored; improved = true; }
        }
      }
      if (!improved) break;
    }
  }
  trace.push({ iteration: evaluations, hits: bestScore.hits, loss: bestScore.loss });
  return { ...bestScore, weights: best, lambda, seed, evaluations, trainRaces: races.length, activeDimensions: axes, trace };
}

export function fitJoint(races: JointRace[], lambda: number) {
  const runs = SEARCH_SEEDS.map((seed, i) => jointSearch(races, lambda, seed, i > 0));
  const selected = better(runs[1], runs[0]) ? runs[1] : runs[0];
  return { selected, runs };
}

export interface ValidationTrial { lambda: number | null; hits: number; races: number }
export function selectTrial(trials: ValidationTrial[]): ValidationTrial {
  if (!trials.length || trials.some(t => t.races !== trials[0].races)) throw new Error('Validation populations differ');
  return [...trials].sort((a, b) => b.hits - a.hits ||
    Number(b.lambda === null) - Number(a.lambda === null) || (b.lambda ?? 0) - (a.lambda ?? 0))[0];
}
