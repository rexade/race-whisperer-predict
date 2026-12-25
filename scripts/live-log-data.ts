/** Schedule and settlement rules for scripts/live-log.ts. No network, no files. */

/** Minutes before the betting deadline at which a reading is taken. */
export const CAPTURE_TARGETS = [60, 10, 2] as const;
const MINUTE = 60_000;
/** A published start can wobble by a minute or two without being postponed. */
const SAME_DEADLINE_MS = 3 * MINUTE;

export interface TakenCapture { target: number; deadline: string }

/** The reading to take now, or null. A late start takes the closest reading, never a missed one. */
export function captureDue(now: Date, deadline: string, taken: TakenCapture[]): number | null {
  const left = (Date.parse(deadline) - now.getTime()) / MINUTE;
  if (!(left > 0)) return null;
  const target = [...CAPTURE_TARGETS].reverse().find(minutes => left <= minutes);
  if (target === undefined) return null;
  const done = taken.some(c => c.target === target
    && Math.abs(Date.parse(c.deadline) - Date.parse(deadline)) < SAME_DEADLINE_MS);
  return done ? null : target;
}

/** Wait for the next reading, but look again every five minutes, or every minute after the last: starts get postponed. */
export function waitMs(now: Date, deadline: string): number {
  const left = Date.parse(deadline) - now.getTime();
  const next = CAPTURE_TARGETS.map(minutes => left - minutes * MINUTE).filter(ms => ms > 0);
  return Math.max(10_000, Math.min(next.length ? 5 * MINUTE : MINUTE, ...next));
}

export interface SettledLeg { raceId: string; winners: number[]; scratched: number[]; reserveOrder: number[] }
export interface LoggedCoupon { selections: { raceId: string; numbers: number[] }[]; costKr: number }
export interface CouponSettlement {
  /** Most correct legs on any row. */
  correct: number;
  /** Number of rows with 0, 1, 2 ... correct legs. */
  rows: number[];
  payoutKr: number;
  netKr: number;
  reserves: { raceId: string; scratched: number; reserve: number | null }[];
}

export function rowsPerCorrect(legs: { picked: number; hits: number }[]): number[] {
  return legs.reduce((rows, { picked, hits }) => {
    const next = Array<number>(rows.length + 1).fill(0);
    rows.forEach((n, correct) => {
      next[correct] += n * (picked - hits);
      next[correct + 1] += n * hits;
    });
    return next;
  }, [1]);
}

/** `payouts` is ATG's payout in öre per row at full stake, by number of correct legs. */
export function settleCoupon(coupon: LoggedCoupon, legs: SettledLeg[], payouts: Record<number, number>): CouponSettlement {
  const reserves: CouponSettlement['reserves'] = [];
  if (coupon.selections.length !== legs.length) throw new Error('Leg mismatch');
  const rows = rowsPerCorrect(coupon.selections.map(({ raceId, numbers }, i) => {
    const leg = legs[i];
    if (leg.raceId !== raceId) throw new Error('Leg mismatch: ' + raceId);
    const picked = new Set(numbers.filter(n => !leg.scratched.includes(n)));
    for (const scratched of numbers.filter(n => leg.scratched.includes(n))) {
      const reserve = leg.reserveOrder.find(n => !leg.scratched.includes(n) && !picked.has(n)) ?? null;
      if (reserve !== null) picked.add(reserve);
      reserves.push({ raceId, scratched, reserve });
    }
    return { picked: numbers.length, hits: leg.winners.filter(n => picked.has(n)).length };
  }));
  const ore = rows.reduce((sum, n, correct) => sum + n * (payouts[correct] ?? 0), 0);
  return {
    correct: rows.reduce((best, n, correct) => n > 0 ? correct : best, 0),
    rows, payoutKr: ore / 100, netKr: Math.round(ore - coupon.costKr * 100) / 100, reserves,
  };
}

/** Null until ATG has published every winner and the payouts. */
export function readSettlement(game: any, type: string): { legs: SettledLeg[]; payouts: Record<number, number> } | null {
  const paid = Object.entries<any>(game?.pools?.[type]?.result?.payouts ?? {});
  if (game?.status !== 'results' || !paid.length) return null;
  const legs = (game.races ?? []).map((race: any) => {
    const result = race.pools?.[type]?.result;
    return {
      raceId: race.id, winners: result?.winners ?? [], reserveOrder: result?.reserveOrder ?? [],
      scratched: (race.starts ?? []).filter((s: any) => s.scratched === true).map((s: any) => s.number),
    };
  });
  if (!legs.length || legs.some((leg: SettledLeg) => !leg.winners.length)) return null;
  return { legs, payouts: Object.fromEntries(paid.map(([correct, tier]) => [Number(correct), tier.payout])) };
}
