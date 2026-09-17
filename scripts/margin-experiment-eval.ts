export const MARGIN_BETAS = [0, .025, -.025, .05, -.05, .1, -.1, .2, -.2, .4, -.4];
export interface ScoredMarginRace {
  raceId: string;
  date: string;
  winner: string;
  horses: Array<{ key: string; score: number; tieOrder: number; feature: number | null }>;
}

export function marginPick(race: ScoredMarginRace, beta: number) {
  return [...race.horses].sort((a, b) =>
    (a.score - beta * (a.feature ?? 0)) - (b.score - beta * (b.feature ?? 0)) || a.tieOrder - b.tieOrder)[0].key;
}

export function selectMarginBeta(races: ScoredMarginRace[], testFrom: string) {
  if (!races.length || races.some(r => r.date >= testFrom)) throw new Error('Invalid earlier validation dates');
  const grid = MARGIN_BETAS.map(beta => ({ beta, hits: races.filter(r => marginPick(r, beta) === r.winner).length }));
  const best = grid.reduce((a, b) => b.hits > a.hits ? b : a);
  return { beta: best.beta, grid, validationRaces: races.length };
}

export interface MarginPrediction { date: string; winner: string; baseline: string; candidate: string }
export function summarizeMargin(rows: MarginPrediction[]) {
  const n = rows.length;
  const baselineHits = rows.filter(r => r.baseline === r.winner).length;
  const candidateHits = rows.filter(r => r.candidate === r.winner).length;
  const disagreements = rows.filter(r => r.baseline !== r.candidate);
  const modelOnly = disagreements.filter(r => r.candidate === r.winner).length;
  const baselineOnly = disagreements.filter(r => r.baseline === r.winner).length;
  const discordant = modelOnly + baselineOnly;
  let term = 2 ** -discordant, tail = term;
  for (let k = 1; k <= Math.min(modelOnly, baselineOnly); k++) {
    term *= (discordant - k + 1) / k;
    tail += term;
  }
  const byDate = new Map<string, { n: number; delta: number }>();
  for (const r of rows) {
    const day = byDate.get(r.date) ?? { n: 0, delta: 0 };
    day.n++; day.delta += Number(r.candidate === r.winner) - Number(r.baseline === r.winner);
    byDate.set(r.date, day);
  }
  let state = 20260916;
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
  const dates = [...byDate.values()];
  const samples = Array.from({ length: 5000 }, () => {
    let count = 0, delta = 0;
    for (let i = 0; i < dates.length; i++) {
      const day = dates[Math.floor(random() * dates.length)];
      count += day.n; delta += day.delta;
    }
    return count ? 100 * delta / count : 0;
  }).sort((a, b) => a - b);
  return { races: n, dates: dates.length, baselineHits, candidateHits,
    baselineAccuracy: n ? baselineHits / n : null, candidateAccuracy: n ? candidateHits / n : null,
    deltaPp: n ? 100 * (candidateHits - baselineHits) / n : null,
    delta95DateBootstrapPp: [samples[125], samples[4875]],
    disagreements: disagreements.length, modelOnly, baselineOnly, neither: disagreements.length - discordant,
    mcnemarExactP: Math.min(1, 2 * tail) };
}
