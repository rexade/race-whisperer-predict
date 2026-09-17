export interface PriorStart {
  raceId?: string;
  raceDate: string;
  finishOrder?: number;
}

export interface MarginRace {
  id: string;
  result?: { victoryMargin?: string };
  starts: Array<{ horse: { id: number }; result?: { place?: number } }>;
}

// Keep photo-finish labels categorical; they are not precise lengths or seconds.
export function parseMargin(raw?: string): { kind: string; lengths: number | null } {
  const text = raw?.trim().toLowerCase();
  if (!text || text === '-') return { kind: 'missing', lengths: null };
  if (['nos', 'huvud', 'hals', 'huvud hals'].includes(text)) return { kind: 'close', lengths: null };
  if (['dött lopp', 'dödt löb'].includes(text)) return { kind: 'deadHeat', lengths: 0 };
  if (text === 'många längder') return { kind: 'many', lengths: null };
  if (text === 'en halv längd') return { kind: 'numeric', lengths: 0.5 };
  const match = text.match(/^(?:(\d+) )?(\d+(?:[.,]\d+)?)(?:\/(\d+))? längd(?:er)?$/);
  if (!match) return { kind: 'unknown', lengths: null };
  const denominator = match[3] ? Number(match[3]) : 1;
  if (!denominator) return { kind: 'unknown', lengths: null };
  return { kind: 'numeric', lengths: Number(match[1] ?? 0) + Number(match[2].replace(',', '.')) / denominator };
}

export function marginForm(horseId: number, targetDate: string, history: PriorStart[], races: Map<string, MarginRace>) {
  const seen = new Set<string>();
  const recent = history.filter(h => h.raceDate < targetDate && (!h.raceId || h.raceId.slice(0, 10) === h.raceDate))
    .sort((a, b) => b.raceDate.localeCompare(a.raceDate) || (a.raceId ?? '').localeCompare(b.raceId ?? ''))
    .filter(h => !h.raceId || (!seen.has(h.raceId) && Boolean(seen.add(h.raceId)))).slice(0, 5);
  let linked = 0, wins = 0, measuredWins = 0, numericWins = 0;
  let weightedLengths = 0, numericWeight = 0;
  const kinds: Record<string, number> = {};
  for (const [i, h] of recent.entries()) {
    if (h.finishOrder === 1) wins++;
    const race = h.raceId ? races.get(h.raceId) : undefined;
    if (!race || race.id !== h.raceId) continue;
    const start = race.starts.find(s => s.horse.id === horseId);
    if (!start) continue;
    linked++;
    if (h.finishOrder !== 1 || start.result?.place !== 1) continue;
    const margin = parseMargin(race.result?.victoryMargin);
    kinds[margin.kind] = (kinds[margin.kind] ?? 0) + 1;
    if (!['missing', 'unknown'].includes(margin.kind)) measuredWins++;
    if (margin.lengths !== null) {
      const weight = 2 ** (4 - i);
      weightedLengths += weight * margin.lengths;
      numericWeight += weight;
      numericWins++;
    }
  }
  return { starts: recent.length, linked, wins, measuredWins, numericWins, kinds,
    weightedWinningLengths: numericWeight ? weightedLengths / numericWeight : null };
}
