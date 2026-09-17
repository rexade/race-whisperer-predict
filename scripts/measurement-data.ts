import { horseKeyFromRaceHorse, horseKeyFromRawTime } from '../src/services/horseIdentity';

export type FeatureValues = Record<string, number | null>;

export interface MeasurementHorse {
  key: string;
  startNumber: number;
  driver: string;
  hasResult: boolean;
  odds: number | null;
  bets: number | null;
  finalOdds: number | null;
  features: FeatureValues;
}

export interface MeasurementRace {
  raceId: string;
  date: string;
  winner: string | null;
  exclusion: string | null;
  completeOdds: boolean;
  completeBets: boolean;
  horses: MeasurementHorse[];
  v43?: { pick: string; estimated: number; rank: string[] };
}

const number = (v: unknown): number | null => typeof v === 'number' && Number.isFinite(v) ? v : null;
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const seconds = (t: any): number | null => {
  if (!t || number(t.minutes) === null || number(t.seconds) === null) return null;
  const value = t.minutes * 60 + t.seconds + (t.tenths ?? 0) / 10;
  return Number.isFinite(value) && value > 0 ? value : null;
};
const gap = (a?: string, b?: string) => {
  if (!a || !b) return null;
  return number((Date.parse(a) - Date.parse(b)) / 86400000);
};
const flag = (v: unknown) => typeof v === 'boolean' ? Number(v) : null;

export function horseFeatures(h: any, raw: any, race: any, date: string): FeatureValues {
  const history = (raw?.allTimes ?? []).filter((t: any) => t.valid !== false);
  for (const t of history) {
    if (t.raceDate && t.raceDate >= date) throw new Error(`Future history: ${race.raceId}/${h.horseKey}`);
  }
  const times = history.filter((t: any) => t.raceDate && seconds(t.normalizedTime) !== null)
    .sort((a: any, b: any) => b.raceDate.localeCompare(a.raceDate));
  const values: number[] = times.map((t: any) => seconds(t.normalizedTime)!);
  const recent = values.slice(0, 5);
  const n = recent.length;
  const avg = mean(recent);
  const mx = (n - 1) / 2;
  const denom = recent.reduce((s, _, i) => s + (i - mx) ** 2, 0);
  // Index zero is the latest start; negate the index slope to get forward time.
  const slope = n >= 2 ? -recent.reduce((s, t, i) => s + (i - mx) * (t - avg!), 0) / denom : null;
  const sorted = [...recent].sort((a, b) => a - b);
  const method = (v: unknown) => String(v ?? '').toLowerCase().replace('volte', 'volt');
  const birthYear = number(h.birthYear);
  const sex = String(h.sex ?? '').toLowerCase();
  const sulky = h.sulky?.reported === false ? '' : String(h.sulky?.type ?? '').toLowerCase();
  return {
    t1: values[0] ?? null, t2: values[1] ?? null, t3: values[2] ?? null,
    t4: values[3] ?? null, t5: values[4] ?? null,
    mean3: mean(values.slice(0, 3)), mean5: avg,
    best5: n ? Math.min(...recent) : null,
    median5: n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : null,
    slope, sd: n >= 2 ? Math.sqrt(recent.reduce((s, t) => s + (t - avg!) ** 2, 0) / n) : null,
    nTimes: n ? values.length : 0,
    daysSince1: gap(date, times[0]?.raceDate), gap12: gap(times[0]?.raceDate, times[1]?.raceDate),
    gap23: gap(times[1]?.raceDate, times[2]?.raceDate),
    sameDistMean: mean(times.filter((t: any) => Math.abs(t.distance - race.distance) < 200)
      .map((t: any) => seconds(t.normalizedTime)!)),
    sameMethodMean: mean(times.filter((t: any) => method(t.startMethod) === method(race.startMethod))
      .map((t: any) => seconds(t.normalizedTime)!)),
    postPosition: number(h.postPosition),
    tillagg: number(h.distance) !== null && number(race.distance) !== null ? h.distance - race.distance : null,
    age: number(h.age) ?? (birthYear && birthYear > 0 ? Number(date.slice(0, 4)) - birthYear : null),
    isMare: sex ? Number(['s', 'mare'].includes(sex)) : null,
    isGelding: sex ? Number(['v', 'gelding'].includes(sex)) : null,
    startPoints: number(h.statistics?.startPoints), placePct: number(h.statistics?.placePercentage),
    winPct: number(h.statistics?.winPercentage), earningsPerStart: number(h.statistics?.earningsPerStart),
    shoesFront: h.shoes?.reported === false ? null : flag(h.shoes?.front),
    shoesBack: h.shoes?.reported === false ? null : flag(h.shoes?.back),
    shoeChanged: h.shoes?.reported !== false && (typeof h.shoes?.frontChanged === 'boolean' || typeof h.shoes?.backChanged === 'boolean')
      ? Number(Boolean(h.shoes.frontChanged || h.shoes.backChanged)) : null,
    sulkyAmerican: sulky ? Number(sulky === 'am' || sulky.includes('amerikan')) : null,
    driverWinPct: number(h.driver?.winPercentage), driverExperience: number(h.driver?.experience),
    place1: number(times[0]?.finishOrder), place2: number(times[1]?.finishOrder), place3: number(times[2]?.finishOrder),
  };
}

export function measurementRace(race: any, date: string): MeasurementRace {
  const raw = new Map((race.rawKmTimes ?? []).map((h: any) => [horseKeyFromRawTime(h), h]));
  const horses: MeasurementHorse[] = (race.raceData?.horses ?? []).filter((h: any) => h.scratched !== true).map((h: any) => {
    const key = horseKeyFromRaceHorse(race.raceId, h);
    const result = race.actualResults.get(key);
    return {
      key, startNumber: h.startNumber ?? h.postPosition,
      driver: `${h.driver?.firstName ?? ''} ${h.driver?.lastName ?? ''}`.trim().toLowerCase(),
      hasResult: Boolean(result), odds: number(h.liveOdds), bets: number(h.betDistribution),
      finalOdds: number(result?.finalOdds), features: horseFeatures(h, raw.get(key), race.raceData, date),
    };
  });
  const keys = horses.map(h => h.key);
  if (new Set(keys).size !== keys.length) throw new Error(`Duplicate horse: ${race.raceId}`);
  const winners = [...race.actualResults.entries()].filter(([, a]: any) => a.position === 1).map(([key]: any) => key);
  const winner = winners.length === 1 ? winners[0] : null;
  return {
    raceId: race.raceId, date, winner, horses,
    exclusion: horses.length < 2 ? 'fewer_than_two_horses'
      : winners.length !== 1 ? 'no_unique_winner' : !keys.includes(winner!) ? 'winner_absent_from_source_field' : null,
    completeOdds: horses.length >= 2 && horses.every(h => h.odds !== null && h.odds > 1),
    completeBets: horses.length >= 2 && horses.every(h => h.bets !== null && h.bets > 0),
  };
}
