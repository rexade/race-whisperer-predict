import { describe, expect, it } from 'vitest';
import type { RaceCalibrationData } from '../../src/services/calibration/historicalCalibrationService';
import { oddsLeg, scoreCoupon, settlementWinnerKeys, validateCardSource, type CouponCard } from '../coupon-audit-data';

const fixture = () => {
  const date = '2026-01-03';
  const raceIds = Array.from({ length: 8 }, (_, i) => `${date}_7_${i + 3}`);
  const card: CouponCard = { gameId: `V85_${raceIds[0]}`, gameType: 'V85', date, raceIds,
    calendarFile: 'calendar.json', gameFile: 'game.json' };
  const races = raceIds.map(raceId => ({ raceId, raceData: { date, horses: [
    { horseKey: `${raceId}:1`, startNumber: 1, postPosition: 1, liveOdds: 2, scratched: false },
    { horseKey: `${raceId}:2`, startNumber: 2, postPosition: 2, liveOdds: 4, scratched: false },
    { horseKey: `${raceId}:3`, startNumber: 3, postPosition: 3, liveOdds: 6, scratched: false },
    { horseKey: `${raceId}:4`, startNumber: 4, postPosition: 4, scratched: true },
  ] }, actualResults: new Map([[`${raceId}:1`, { position: 1 }]]) } as unknown as RaceCalibrationData));
  const game = { id: card.gameId, type: 'V85', status: 'results', races: races.map(r => ({ id: r.raceId, date,
    starts: r.raceData.horses.map(h => ({ number: h.startNumber, scratched: h.scratched,
      pools: h.scratched ? {} : { vinnare: { odds: h.liveOdds! * 100 } } })),
    pools: { V85: { result: { winners: [1] } }, vinnare: { result: { winners: [{ number: 1 }] } } },
  })) };
  return { card, game, races, sources: new Map(races.map(r => [r.raceId, r])) };
};

describe('coupon source identity', () => {
  it('accepts a complete real game and ignores explicit scratches', () => {
    const f = fixture();
    expect(validateCardSource(f.card, f.game, f.sources)).toEqual([]);
  });
  it('excludes a whole card with a missing leg instead of pretending it has seven legs', () => {
    const f = fixture();
    f.sources.delete(f.card.raceIds[3]);
    expect(validateCardSource(f.card, f.game, f.sources)).toEqual([`missing_race:${f.card.raceIds[3]}`]);
  });
  it('rejects reordered or cross-game legs even when the date matches', () => {
    const f = fixture();
    f.game.races.reverse();
    expect(() => validateCardSource(f.card, f.game, f.sources)).toThrow('Calendar/game leg mismatch');
  });
  it('rejects conflicting odds and pool outcomes instead of replacing stored data', () => {
    const f = fixture();
    f.game.races[0].starts[0].pools.vinnare!.odds++;
    expect(() => validateCardSource(f.card, f.game, f.sources)).toThrow('Win-pool odds mismatch');
    const other = fixture();
    other.game.races[0].pools.V85.result.winners = [2];
    expect(() => validateCardSource(other.card, other.game, other.sources)).toThrow('Game/win-pool result mismatch');
  });
  it('accepts both settlement winners in a dead heat without rewriting the dataset', () => {
    const f = fixture();
    f.game.races[0].pools.V85.result.winners = [1, 2];
    f.game.races[0].pools.vinnare.result.winners = [{ number: 1 }, { number: 2 }];
    expect(validateCardSource(f.card, f.game, f.sources)).toEqual([]);
    expect(settlementWinnerKeys(f.races[0], f.game.races[0], 'V85')).toEqual([`${f.card.raceIds[0]}:1`, `${f.card.raceIds[0]}:2`]);
    expect([...f.races[0].actualResults.keys()]).toHaveLength(1);
  });
  it('uses the agreed pool winner even when the finish-order winner differs', () => {
    const f = fixture();
    f.game.races[0].pools.V85.result.winners = [2];
    f.game.races[0].pools.vinnare.result.winners = [{ number: 2 }];
    expect(validateCardSource(f.card, f.game, f.sources)).toEqual([]);
    expect(settlementWinnerKeys(f.races[0], f.game.races[0], 'V85')).toEqual([`${f.card.raceIds[0]}:2`]);
  });
});

const storedWinnerLeg = (race: RaceCalibrationData) => oddsLeg(race, [...race.actualResults.keys()]);

describe('whole-card scoring', () => {
  it('normalizes only active win odds with deterministic ties and no fallback', () => {
    const { races } = fixture();
    races[0].raceData.horses[1].liveOdds = 2;
    const leg = storedWinnerLeg(races[0]);
    expect(leg.horses.map(h => h.startNumber)).toEqual([1, 2, 3]);
    expect(leg.horses.reduce((sum, h) => sum + h.probability, 0)).toBeCloseTo(1, 12);
    races[0].raceData.horses[0].liveOdds = undefined;
    expect(() => storedWinnerLeg(races[0])).toThrow('Incomplete odds field');
  });
  it('scores actual selected winners, costs and the entire game separately', () => {
    const { card, races } = fixture();
    const legs = races.map(storedWinnerLeg);
    const good = scoreCoupon(card, legs, 250);
    expect(good.allCorrect).toBe(true);
    expect(good.missed).toBe(0);
    expect(good.rows).toBe(good.counts.reduce((a, b) => a * b, 1));
    expect(good.costKr).toBeLessThanOrEqual(250);
    expect(good.predictedAllCorrect).toBeLessThan(1);
    const uncoveredIndex = good.legs.findIndex(l => l.count < l.horses.length);
    legs[uncoveredIndex].settlementWinners = [legs[uncoveredIndex].horses.at(-1)!.key];
    const bad = scoreCoupon(card, legs, 250);
    expect(bad.missed).toBe(1);
    expect(bad.allCorrect).toBe(false);
    expect(bad.counts).toEqual(good.counts);
    expect(bad.predictedAllCorrect).toBe(good.predictedAllCorrect);
    legs[uncoveredIndex].settlementWinners.push(legs[uncoveredIndex].horses[0].key);
    expect(scoreCoupon(card, legs, 250).allCorrect).toBe(true);
  });
  it('does not score partial cards or accept invalid distributions', () => {
    const { card, races } = fixture();
    const legs = races.map(storedWinnerLeg);
    expect(() => scoreCoupon(card, legs.slice(1), 250)).toThrow('all game legs');
    legs[0].horses[0].probability += 0.1;
    expect(() => scoreCoupon(card, legs, 250)).toThrow('Unnormalized');
  });
  it('fails explicitly if the spik floor makes the budget infeasible', () => {
    const { card, races } = fixture();
    races.forEach(r => { r.raceData.horses[0].liveOdds = 3; });
    expect(() => scoreCoupon(card, races.map(storedWinnerLeg), 100)).toThrow('Infeasible coupon budget');
  });
});
