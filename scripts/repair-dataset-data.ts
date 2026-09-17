import { extractHorseData } from '../src/services/v75CalendarApi';
import { horseKeyFromRaceHorse } from '../src/services/horseIdentity';

export const REPAIR_SCHEMA = 2;

/** Rebuild start metadata, retaining the original market snapshot and history. */
export function repairRace(race: any, date: string, source: any) {
  if (race.repairSchema !== undefined) throw new Error(`Already repaired: ${race.raceId}`);
  if (source.id !== race.raceId || source.date !== date) throw new Error(`Race identity changed: ${race.raceId}`);
  const starts = new Map<number, any>((source.starts ?? []).map((s: any) => [s.number, s]));
  const oldHorses = race.raceData.horses;
  if (starts.size !== source.starts?.length || starts.size !== oldHorses.length
    || new Set(oldHorses.map((h: any) => h.startNumber)).size !== oldHorses.length) {
    throw new Error(`Start field changed: ${race.raceId}`);
  }
  const horses = oldHorses.map((old: any) => {
    const start = starts.get(old.startNumber);
    if (!start) throw new Error(`Missing start: ${race.raceId}/${old.startNumber}`);
    const fresh = extractHorseData(start, race.raceId, date);
    if (fresh.horseId !== old.horseId || fresh.name !== old.name
      || fresh.postPosition !== old.postPosition || fresh.distance !== old.distance) {
      throw new Error(`Horse identity or geometry changed: ${race.raceId}/${old.startNumber}`);
    }
    return { ...old, ...fresh, horseKey: horseKeyFromRaceHorse(race.raceId, old),
      liveOdds: old.liveOdds, betDistribution: old.betDistribution };
  });
  const storedWinners = horses.filter((h: any) => race.actualResults[h.horseKey]?.position === 1).map((h: any) => h.startNumber).sort();
  const sourceWinners = source.starts.filter((s: any) => (s.result?.finalPosition ?? s.result?.finishOrder) === 1).map((s: any) => s.number).sort();
  if (JSON.stringify(storedWinners) !== JSON.stringify(sourceWinners)
    || horses.some((h: any) => h.scratched && race.actualResults[h.horseKey]?.position === 1)) {
    throw new Error(`Winner changed: ${race.raceId}`);
  }
  const rawKmTimes = race.rawKmTimes.map((raw: any) => {
    for (const t of raw.allTimes ?? []) {
      if (!t.raceDate || t.raceDate.slice(0, 10) >= date) throw new Error(`Non-prior history: ${race.raceId}/${raw.horseKey}`);
    }
    const decimal = (value: unknown) => {
      if (value == null) return value;
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`Invalid historical odds: ${race.raceId}`);
      return value / 100;
    };
    return { ...raw, averageOdds: decimal(raw.averageOdds), lastOdds: decimal(raw.lastOdds) };
  });
  return { ...race, repairSchema: REPAIR_SCHEMA, raceData: { ...race.raceData, horses }, rawKmTimes };
}
