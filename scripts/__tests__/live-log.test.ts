// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { captureDue, readSettlement, rowsPerCorrect, settleCoupon, waitMs } from '../live-log-data';

const at = (minutes: number) => new Date(Date.UTC(2026, 11, 26, 14) + minutes * 60_000);
const deadline = at(0).toISOString();

describe('capture schedule', () => {
  it.each([[61, null], [60, 60], [11, 60], [10, 10], [3, 10], [2, 2], [0.1, 2], [0, null], [-5, null]])(
    'at %s minutes the due capture is %s', (minutes, target) => {
      expect(captureDue(at(-minutes), deadline, [])).toBe(target);
    });

  it('takes each reading once, and again if the start is postponed', () => {
    const taken = [{ target: 10, deadline }];
    expect(captureDue(at(-9), deadline, taken)).toBeNull();
    expect(captureDue(at(-2), deadline, taken)).toBe(2);
    const later = at(20).toISOString();
    expect(captureDue(at(11), later, [...taken, { target: 2, deadline }])).toBe(10);
    // A minute of drift in the published time is not a new deadline.
    expect(captureDue(at(-8), at(1).toISOString(), taken)).toBeNull();
  });

  it('sleeps until just before the next reading but keeps checking for a moved start', () => {
    expect(waitMs(at(-180), deadline)).toBe(5 * 60_000);
    expect(waitMs(at(-62), deadline)).toBe(2 * 60_000);
    expect(waitMs(at(-60), deadline)).toBe(5 * 60_000);
    expect(waitMs(at(-2.1), deadline)).toBe(10_000);
    // After the last reading a postponement would call for another one soon.
    expect(waitMs(at(-1.9), deadline)).toBe(60_000);
  });
});

describe('settlement', () => {
  it('counts rows by number of correct legs, including dead heats', () => {
    // 2 x 3 horses, both legs hit: 1 row with 2, 3 rows with 1, 2 rows with 0.
    expect(rowsPerCorrect([{ picked: 2, hits: 1 }, { picked: 3, hits: 1 }])).toEqual([2, 3, 1]);
    expect(rowsPerCorrect([{ picked: 2, hits: 2 }, { picked: 1, hits: 0 }])).toEqual([0, 2, 0]);
  });

  const legs = [
    { raceId: 'a', winners: [3], scratched: [1], reserveOrder: [1, 2, 3, 4] },
    { raceId: 'b', winners: [5], scratched: [], reserveOrder: [5, 6] },
  ];
  const payouts = { 2: 1000, 1: 200 };
  const coupon = (a: number[], b: number[]) => ({ selections: [{ raceId: 'a', numbers: a }, { raceId: 'b', numbers: b }], costKr: 4 });

  it('pays every tier the coupon reaches, in kronor', () => {
    expect(settleCoupon(coupon([3, 4], [5, 6]), legs, payouts)).toEqual({
      correct: 2, rows: [1, 2, 1], payoutKr: 14, netKr: 10, reserves: [],
    });
  });

  it('replaces a scratched horse with the first available reserve', () => {
    expect(settleCoupon(coupon([1, 2], [5]), legs, payouts)).toMatchObject({
      correct: 2, payoutKr: 12, reserves: [{ raceId: 'a', scratched: 1, reserve: 3 }],
    });
  });

  it('refuses to settle against another card', () => {
    expect(() => settleCoupon(coupon([3], [5]), [legs[1], legs[0]], payouts)).toThrow('Leg mismatch');
  });

  const game = () => ({
    id: 'V75_x', status: 'results',
    pools: { V75: { result: { payouts: { 7: { systems: 924, payout: 1779500 }, 6: { systems: 1, payout: 24300 } } } } },
    races: [{
      id: 'a', starts: [{ number: 1, scratched: true }, { number: 7 }],
      pools: { V75: { result: { winners: [7], reserveOrder: [7, 1] } } },
    }],
  });

  it('reads winners, scratches, reserves and payouts from an ATG game', () => {
    expect(readSettlement(game(), 'V75')).toEqual({
      legs: [{ raceId: 'a', winners: [7], scratched: [1], reserveOrder: [7, 1] }], payouts: { 7: 1779500, 6: 24300 },
    });
  });

  it('waits until every leg and the payouts are final', () => {
    expect(readSettlement({ ...game(), status: 'ongoing' }, 'V75')).toBeNull();
    const open = game();
    open.races[0].pools.V75.result.winners = [];
    expect(readSettlement(open, 'V75')).toBeNull();
    const unpaid = game();
    unpaid.pools.V75.result.payouts = {} as never;
    expect(readSettlement(unpaid, 'V75')).toBeNull();
  });
});
