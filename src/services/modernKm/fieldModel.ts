import type { KmTime } from '../types/kmTimeTypes';
import { kmTimeToSeconds, usableKmTime } from '../utils/robustTimeConversion';
import { REFERENCE_DISTANCE_M } from './normalizationConstants';
import { DEFAULT_WEIGHTS, type ModernNormalizationFactors, type NormalizationWeights } from './types';

export const FIELD_MODEL_ID = 'field-2026-12-25';
export const FIELD_TRAINING_THROUGH = '2026-08-25';
export const FIELD_WEIGHTS: NormalizationWeights = { ...DEFAULT_WEIGHTS, fieldModel: 1 };
/** Model used until the user saves another. DEFAULT_WEIGHTS stays V43, the frozen reference. */
export const FACTORY_WEIGHTS = FIELD_WEIGHTS;
// Preserve the existing coupon and spread scale. The fitted scores are negative
// log strengths, so softmax must divide out this exact factor once.
export const FIELD_SCORE_SCALE = 2.869;

type Context = NonNullable<ModernNormalizationFactors['fieldContext']>;
type Runner = { rawKmTime?: KmTime; invalidStart?: boolean; liveOdds?: number; betDistribution?: number };

export function fieldContext(runners: Runner[], date?: string): Context | undefined {
  const usable = runners.filter(h => usableKmTime(h.rawKmTime));
  const trusted = usable.filter(h => !h.invalidStart);
  // Foreign cards can lack valid starts for the whole field. Then the doubtful
  // times only set the clock level; no horse gains or loses pace from them.
  const times = (trusted.length ? trusted : usable).map(h => kmTimeToSeconds(h.rawKmTime!)).sort((a, b) => a - b);
  if (!times.length) return undefined;
  const mid = Math.floor(times.length / 2);
  const medianSeconds = (times[mid] + times[Math.floor((times.length - 1) / 2)]) / 2;
  // A missing price must never become an advantage for just one runner.
  const odds = runners.every(({ liveOdds: v }) => v != null && Number.isFinite(v) && v >= 1);
  const shares = runners.every(({ betDistribution: v }) => v != null && v > 0 && v <= 100);
  const month = Number(date?.slice(5, 7));
  return {
    medianSeconds,
    month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined,
    market: odds ? (shares ? 'both' : 'odds') : (shares ? 'shares' : 'none'),
  };
}

function bounded(value: number | undefined, min: number, max: number, neutral = 0): number {
  return value == null || !Number.isFinite(value) ? neutral : Math.max(min, Math.min(max, value));
}

export function fieldFeatures(raw: number, f: ModernNormalizationFactors, ctx: Context) {
  const distance = bounded(f.raceDistance, 1, 10000, REFERENCE_DISTANCE_M);
  const delta = (distance - REFERENCE_DISTANCE_M) / 1000;
  const phase = ctx.month ? (ctx.month - 1) * Math.PI / 6 : undefined;
  const age = f.horseBirthYear && f.raceYear ? f.raceYear - f.horseBirthYear : 5;
  return {
    pace: ctx.neutralPace ? 0 : bounded(raw - ctx.medianSeconds, -3, 3),
    handicap: bounded((f.distance - distance) / 20, 0, 4),
    age: bounded(age - 5, -2, 6) / 3,
    barefoot: Number(f.shoesFront === '0') + Number(f.shoesBack === '0'),
    sulky: Number(f.sulkyType === 'AM'),
    rest: Math.log(bounded(f.layoffDays, 4, 180, 15) / 15),
    wins: bounded(f.horseWinPercentage, 0, 10000, 1500) / 2000,
    places: bounded(f.placePercentage, 0, 10000, 5000) / 3000,
    points: Math.log1p(bounded(f.startPoints, 0, 100000) / 500),
    earnings: Math.log(bounded(f.earningsPerStart, 100000, 20000000, 1000000) / 1000000),
    backRow: Number(f.postPosition > 8),
    history: Math.log(bounded(f.averageOdds, 1, 100, 12) / 12),
    odds: Math.log(bounded(f.liveOdds, 1, 1000, 10) / 10),
    shares: Math.log(10 / bounded(f.betDistribution, 0.01, 100, 10)),
    winter: phase === undefined ? 0 : Math.cos(phase),
    spring: phase === undefined ? 0 : Math.sin(phase),
    volte: Number(/^(volte?|v)$/i.test(f.startMethod)),
    short: Math.min(0, delta),
    long: Math.max(0, delta),
    intercept: 1,
  };
}

type Features = ReturnType<typeof fieldFeatures>;

// Frozen joint race softmax fits. Only use a market channel if it covers
// the entire active field. See docs/field-model-2026-12-25.md.
export const RANK_COEFFICIENTS = {
  both: { pace: 0.0709, handicap: 0.0942, age: 0.1636, barefoot: -0.1281, sulky: -0.1095,
    rest: 0.0984, wins: -0.0603, odds: 0.7696, shares: 0.2275 },
  odds: { pace: 0.0764, handicap: 0.0945, age: 0.1782, barefoot: -0.1245, sulky: -0.11,
    rest: 0.0958, wins: -0.074, odds: 1.0196 },
  shares: { pace: 0.1102, handicap: 0.1206, age: 0.1773, barefoot: -0.1497, sulky: -0.1238,
    rest: 0.1144, wins: -0.0907, shares: 0.8316 },
  none: { pace: 0.4801, handicap: 0.4975, age: 0.3497, barefoot: -0.2458, sulky: -0.241,
    rest: 0.2392, wins: -0.2411, points: -0.5122, places: -0.0698, earnings: -0.5656,
    backRow: 0.4547, history: 0.2917 },
} satisfies Record<Context['market'], Partial<Features>>;

export const TIME_COEFFICIENTS = {
  pace: 0.2307, handicap: -0.3915, age: 0.1944, barefoot: -0.1319, sulky: -0.039,
  rest: 0.106, winter: 0.1546, spring: -0.324, volte: 0.7258, short: 2.6783,
  long: 1.7169, intercept: 0.4015, places: -0.3192,
} satisfies Partial<Features>;

export function predictFieldHorse(raw: number, f: ModernNormalizationFactors, ctx: Context) {
  const x = fieldFeatures(raw, f, ctx);
  const coefficients = RANK_COEFFICIENTS[ctx.market];
  let score = 0;
  for (const [key, coefficient] of Object.entries(coefficients)) {
    score += x[key as keyof Features] * coefficient;
  }
  const t = TIME_COEFFICIENTS;
  // A back-marker can run a faster km and still lose after travelling farther.
  // Clock corrections are relative to the raw 2140 m time and sum independently.
  return {
    rankingScore: ctx.medianSeconds + FIELD_SCORE_SCALE * score,
    adjustments: {
      fieldBaseline: ctx.medianSeconds - raw + t.intercept + t.pace * x.pace,
      raceDistanceAdjustment: t.short * x.short + t.long * x.long,
      startMethod: t.volte * x.volte,
      distance: t.handicap * x.handicap,
      equipment: t.barefoot * x.barefoot + t.sulky * x.sulky,
      ageFactor: t.age * x.age,
      placePercentage: t.places * x.places,
      layoffPenalty: t.rest * x.rest,
      season: t.winter * x.winter + t.spring * x.spring,
    },
  };
}
