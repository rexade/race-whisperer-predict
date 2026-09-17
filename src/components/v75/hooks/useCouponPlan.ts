import { useMemo, useState } from 'react';
import type { GameType } from '@/config/game';
import type { V75RaceResult } from '../types/raceResultTypes';
import { buildCouponPlan, DEFAULT_BUDGET_KR, type CouponStake } from '../utils/couponPlan';
import { parseCouponBudget } from '../utils/couponInputs';

export function useCouponPlan(races: V75RaceResult[], gameType: GameType) {
  const [budget, setBudget] = useState(String(DEFAULT_BUDGET_KR));
  const [v85Stake, setStake] = useState<CouponStake>(1);
  const [restrictSingles, setRestrictSingles] = useState(false);
  const stake = gameType === 'V85' ? v85Stake : 1;
  const options = useMemo(() => ({ gameType, budgetKr: parseCouponBudget(budget), stake, restrictSingles }),
    [gameType, budget, stake, restrictSingles]);
  const plan = useMemo(() => buildCouponPlan(races, options), [races, options]);
  return { budget, setBudget, stake, setStake, restrictSingles, setRestrictSingles, options, plan };
}

export type CouponController = ReturnType<typeof useCouponPlan>;
