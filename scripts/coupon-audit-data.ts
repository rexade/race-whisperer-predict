import assert from 'node:assert/strict';
import type { RaceCalibrationData } from '../src/services/calibration/historicalCalibrationService';
import { allocateCouponCoverage, ROW_COST_KR, SPIK_MAX_ODDS } from './legacy-coupon-policy';

export interface CouponCard {
  gameId: string;
  gameType: 'V75' | 'V85';
  date: string;
  raceIds: string[];
  calendarFile: string;
  gameFile: string;
}

export interface CouponHorse {
  key: string;
  startNumber: number;
  odds: number;
  probability: number;
  scoreSeconds?: number;
}

export interface CouponLeg {
  raceId: string;
  /** Original finish-order label, retained only for reconciliation. */
  winner: string;
  settlementWinners: string[];
  horses: CouponHorse[];
}

export function settlementWinnerKeys(race: RaceCalibrationData, raw: any, gameType: string): string[] {
  const numbers: number[] = raw.pools?.[gameType]?.result?.winners;
  assert(Array.isArray(numbers) && numbers.length > 0, 'Missing settlement winners');
  assert.equal(new Set(numbers).size, numbers.length, 'Duplicate settlement winner');
  const winPool = raw.pools?.vinnare?.result?.winners?.map((w: any) => w.number);
  assert(Array.isArray(winPool), 'Missing win-pool result');
  assert.deepEqual([...numbers].sort((a, b) => a - b), winPool.sort((a: number, b: number) => a - b), 'Game/win-pool result mismatch');
  return numbers.map(number => {
    const horse = race.raceData.horses.find(h => h.scratched !== true && (h.startNumber ?? h.postPosition) === number);
    assert(horse?.horseKey, 'Settlement winner absent from active field');
    return horse.horseKey;
  });
}

/** Incomplete cards are excluded whole; conflicting source identities fail closed. */
export function validateCardSource(card: CouponCard, game: any, sources: Map<string, RaceCalibrationData>): string[] {
  assert(['V75', 'V85'].includes(card.gameType), 'Unsupported game type');
  assert.equal(game.id, card.gameId, 'Game ID mismatch');
  assert.equal(game.type, card.gameType, 'Game type mismatch');
  assert.equal(new Set(card.raceIds).size, card.raceIds.length, 'Duplicate leg');
  assert.deepEqual(game.races.map((r: any) => r.id), card.raceIds, 'Calendar/game leg mismatch');
  const reasons: string[] = [];
  if (card.raceIds.length !== (card.gameType === 'V75' ? 7 : 8)) reasons.push('wrong_leg_count');
  if (game.status !== 'results') reasons.push('game_not_settled');
  for (const raw of game.races) {
    assert.equal(raw.date, card.date, 'Cross-date card');
    const race = sources.get(raw.id);
    if (!race) { reasons.push(`missing_race:${raw.id}`); continue; }
    assert.equal(race.raceData.date, card.date, 'Dataset date mismatch');
    const active = race.raceData.horses.filter(h => h.scratched !== true);
    const fresh = raw.starts.filter((h: any) => h.scratched !== true);
    const numbers = active.map(h => h.startNumber ?? h.postPosition);
    assert.equal(new Set(numbers).size, numbers.length, 'Duplicate starter');
    assert.deepEqual([...numbers].sort((a, b) => a - b), fresh.map((h: any) => h.number).sort((a: number, b: number) => a - b), 'Active field mismatch');
    if (active.length < 2) reasons.push(`short_field:${raw.id}`);
    for (const horse of active) {
      const start = fresh.find((h: any) => h.number === (horse.startNumber ?? horse.postPosition));
      assert.equal(start?.pools?.vinnare?.odds / 100, horse.liveOdds, `Win-pool odds mismatch: ${horse.horseKey}`);
      if (!Number.isFinite(horse.liveOdds) || horse.liveOdds! <= 1) reasons.push(`unusable_odds:${horse.horseKey}`);
    }
    const winners = [...race.actualResults].filter(([, result]) => result.position === 1).map(([key]) => key);
    const poolWinners = raw.pools?.[card.gameType]?.result?.winners;
    if (winners.length !== 1 || !Array.isArray(poolWinners) || poolWinners.length === 0) {
      reasons.push(`missing_winner:${raw.id}`);
      continue;
    }
    const winner = active.find(h => h.horseKey === winners[0]);
    if (!winner) { reasons.push(`winner_absent:${raw.id}`); continue; }
    settlementWinnerKeys(race, raw, card.gameType);
  }
  return reasons;
}

export function oddsLeg(race: RaceCalibrationData, settlementWinners: string[]): CouponLeg {
  const active = race.raceData.horses.filter(h => h.scratched !== true);
  assert(active.length >= 2 && active.every(h => Number.isFinite(h.liveOdds) && h.liveOdds! > 1), 'Incomplete odds field');
  const total = active.reduce((sum, h) => sum + 1 / h.liveOdds!, 0);
  const horses = active.map(h => ({ key: h.horseKey!, startNumber: h.startNumber ?? h.postPosition,
    odds: h.liveOdds!, probability: (1 / h.liveOdds!) / total }))
    .sort((a, b) => a.odds - b.odds || a.startNumber - b.startNumber || a.key.localeCompare(b.key));
  const winners = [...race.actualResults].filter(([, result]) => result.position === 1).map(([key]) => key);
  assert.equal(winners.length, 1, 'No unique winner');
  assert(horses.some(h => h.key === winners[0]), 'Missing winner');
  return { raceId: race.raceId, winner: winners[0], settlementWinners, horses };
}

export function scoreCoupon(card: CouponCard, legs: CouponLeg[], budgetKr: number) {
  assert.deepEqual(legs.map(l => l.raceId), card.raceIds, 'A coupon must contain all game legs in order');
  assert.equal(new Set(card.raceIds).size, card.raceIds.length, 'Duplicate leg');
  for (const leg of legs) {
    assert(leg.horses.length >= 2, 'Incomplete prediction');
    assert.equal(new Set(leg.horses.map(h => h.key)).size, leg.horses.length, 'Duplicate horse');
    assert(leg.horses.some(h => h.key === leg.winner), 'Missing winner');
    assert(leg.settlementWinners.length > 0 && leg.settlementWinners.every(key => leg.horses.some(h => h.key === key)), 'Missing settlement winner');
    assert.equal(new Set(leg.settlementWinners).size, leg.settlementWinners.length, 'Duplicate settlement winner');
    assert(leg.horses.every(h => Number.isFinite(h.probability) && h.probability > 0 && h.probability <= 1), 'Invalid probability');
    assert(Math.abs(leg.horses.reduce((sum, h) => sum + h.probability, 0) - 1) < 1e-9, 'Unnormalized field');
    assert(leg.horses.every(h => Number.isFinite(h.odds) && h.odds > 1), 'Incomplete odds field');
  }
  const counts = allocateCouponCoverage(legs.map(l => ({ probabilities: l.horses.map(h => h.probability), topOdds: l.horses[0].odds })), budgetKr);
  const rows = counts.reduce((a, b) => a * b, 1);
  assert(rows > 0 && rows * ROW_COST_KR <= budgetKr, 'Infeasible coupon budget');
  const selections = legs.map((leg, index) => {
    const selected = leg.horses.slice(0, counts[index]).map(h => h.key);
    assert(counts[index] >= (leg.horses[0].odds > SPIK_MAX_ODDS ? 2 : 1), 'Singling policy mismatch');
    return { ...leg, count: counts[index], selected, covered: leg.settlementWinners.some(key => selected.includes(key)),
      coverageProbability: leg.horses.slice(0, counts[index]).reduce((sum, h) => sum + h.probability, 0) };
  });
  const missed = selections.filter(l => !l.covered).length;
  return { gameId: card.gameId, gameType: card.gameType, date: card.date, raceIds: card.raceIds,
    budgetKr, rows, costKr: rows * ROW_COST_KR, counts, missed, allCorrect: missed === 0,
    predictedAllCorrect: selections.reduce((p, leg) => p * leg.coverageProbability, 1), legs: selections };
}
