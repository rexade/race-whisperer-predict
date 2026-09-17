import { parseMargin } from './margin-form-data';

export function latestWinningStart(raw: any, date: string) {
  if (!raw || !(raw.horseId > 0)) return null;
  const events = [...(raw.allTimes ?? []), ...(raw.gallopDates ?? []).map((raceDate: string) => ({ raceDate, finishOrder: 15 }))]
    .filter(h => h.raceDate && h.raceDate < date)
    .sort((a, b) => b.raceDate.localeCompare(a.raceDate) || Number(a.finishOrder === 1) - Number(b.finishOrder === 1));
  const h = events[0];
  if (!h || h.finishOrder !== 1 || !h.raceId || h.raceId.slice(0, 10) !== h.raceDate) return null;
  if (raw.lastRaceDate && raw.lastRaceDate > h.raceDate && raw.lastRaceDate < date) return null;
  if ((Date.parse(date) - Date.parse(h.raceDate)) / 86400000 > 90) return null;
  return h;
}

export function winningMarginFeature(race: any, horseId: number) {
  const start = race?.starts?.find((s: any) => s.horse?.id === horseId);
  if (!start) return { value: null, reason: 'unmatchedHorse' };
  if (start.result?.place !== 1) return { value: null, reason: 'notVerifiedWinner' };
  const margin = parseMargin(race.result?.victoryMargin);
  // Coarse categories avoid pretending photo finishes have precise lengths.
  // Tight win = -1, 1-2 lengths = 0, >=3 lengths / many = +1.
  if (margin.kind === 'close' || margin.kind === 'deadHeat') return { value: -1, reason: margin.kind };
  if (margin.kind === 'many') return { value: 1, reason: margin.kind };
  if (margin.lengths === null) return { value: null, reason: margin.kind };
  return { value: margin.lengths < 1 ? -1 : margin.lengths >= 3 ? 1 : 0, reason: 'numeric' };
}
