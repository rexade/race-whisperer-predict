import { describe, it, expect } from 'vitest';
import { completeCalibrationCards, fitTemperature, probabilityMetrics, probabilityRace, splitCalibrationCards } from '../probability-calibration';
import type { CouponLeg } from '../coupon-audit-data';

describe('probability calibration', () => {
  it('excludes whole cards containing a display estimate and requires matching provenance', () => {
    const cards = [{ gameId: 'a', legs: [{ raceId: 'r1', horses: [{ key: 'h1' }, { key: 'h2' }] }] as CouponLeg[] }];
    const provenance = [{ raceId: 'r1', horses: [{ key: 'h1', estimated: false }, { key: 'h2', estimated: true }] }];
    expect(completeCalibrationCards(cards, provenance)).toEqual({ eligible: [], excluded: [
      { gameId: 'a', raceIds: ['r1'], reason: 'display-only-estimate' },
    ] });
    provenance[0].horses[1].estimated = false;
    expect(completeCalibrationCards(cards, provenance).eligible).toEqual(cards);
    expect(() => completeCalibrationCards(cards, [])).toThrow();
    expect(() => completeCalibrationCards(cards, [{ ...provenance[0], horses: [provenance[0].horses[0]] }])).toThrow();
  });

  it('recovers the known two-horse optimum and improves both proper scores', () => {
    const races = Array.from({ length: 100 }, (_, i) => ({ scores: [0, 1], winner: i < 70 ? 0 : 1 }));
    const fitted = fitTemperature(races);
    expect(fitted).toBeCloseTo(1 / Math.log(7 / 3), 10);
    expect(probabilityMetrics(races, fitted).logLoss).toBeLessThan(probabilityMetrics(races, 0.3).logLoss);
    expect(probabilityMetrics(races, fitted).brier).toBeLessThan(probabilityMetrics(races, 0.3).brier);
    expect(probabilityMetrics(races, fitted).topOneHits).toBe(70);
  });

  it('respects bounds and rejects invalid scores and labels', () => {
    expect(fitTemperature([{ scores: [0, 1], winner: 0 }])).toBeCloseTo(0.25);
    expect(fitTemperature([{ scores: [0, 1], winner: 1 }])).toBeCloseTo(20);
    expect(() => fitTemperature([])).toThrow();
    expect(() => fitTemperature([{ scores: [0, NaN], winner: 0 }])).toThrow();
    expect(() => fitTemperature([{ scores: [0, 1], winner: -1 }])).toThrow();
    expect(() => probabilityMetrics([{ scores: [0, 1], winner: 0 }], 0)).toThrow();
  });

  it('keeps dead heats out of single-winner probability fitting', () => {
    expect(probabilityRace({ settlementWinners: ['a', 'b'] } as CouponLeg)).toBeNull();
  });

  it('requires post-weight-training, disjoint chronological partitions', () => {
    const cards = [
      { date: '2026-01-01', gameId: 'a', legs: [{ raceId: 'a1' }] as CouponLeg[] },
      { date: '2026-03-01', gameId: 'b', legs: [{ raceId: 'b1' }] as CouponLeg[] },
    ];
    const split = splitCalibrationCards(cards, '2026-02-28', '2025-08-26');
    expect(split.training).toEqual([cards[0]]);
    expect(split.evaluation).toEqual([cards[1]]);
    expect(() => splitCalibrationCards(cards, '2026-02-28', '2026-01-01')).toThrow();
    expect(() => splitCalibrationCards(cards, '2026-04-01', '2025-08-26')).toThrow();
    expect(() => splitCalibrationCards([cards[0], { ...cards[1], legs: cards[0].legs }], '2026-02-28', '2025-08-26')).toThrow();
  });
});
