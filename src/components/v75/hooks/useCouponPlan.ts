import { useMemo, useState } from 'react';
import type { GameType } from '@/config/game';
import type { V75RaceResult } from '../types/raceResultTypes';
import { buildCouponPlan, DEFAULT_BUDGET_KR, type CouponMode, type CouponStake } from '../utils/couponPlan';
import { parseCouponBudget } from '../utils/couponInputs';

export function useCouponPlan(races: V75RaceResult[], gameType: GameType) {
  const [budget, setBudget] = useState(String(DEFAULT_BUDGET_KR));
  const [v85Stake, setStake] = useState<CouponStake>(1);
  const [restrictSingles, setRestrictSingles] = useState(false);
  const [mode, setMode] = useState<CouponMode>('hit');
  const stake = gameType === 'V85' ? v85Stake : 1;
  const options = useMemo(() => ({ gameType, budgetKr: parseCouponBudget(budget), stake, restrictSingles, mode }),
    [gameType, budget, stake, restrictSingles, mode]);
  const plan = useMemo(() => buildCouponPlan(races, options), [races, options]);
  return { budget, setBudget, stake, setStake, restrictSingles, setRestrictSingles, mode, setMode, options, plan };
}

export type CouponController = ReturnType<typeof useCouponPlan>;
