// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import V75Results from '../V75Results';
import { useCouponPlan } from '../../hooks/useCouponPlan';
import { buildCouponPlan } from '../../utils/couponPlan';
import type { V75RaceResult } from '../../types/raceResultTypes';

vi.mock('../../V75RaceDetails', () => ({ default: ({ cover }: { cover?: number }) => <div data-testid="detail-cover">{cover}</div> }));

const races: V75RaceResult[] = Array.from({ length: 8 }, (_, i) => ({
  raceId: `r${i}`, raceNumber: i + 1, analysisComplete: true,
  horses: Array.from({ length: 6 }, (_, n) => ({
    startNumber: n + 1, postPosition: n + 1, liveOdds: 4,
    modernNormalizedResult: { modernNormalizedTime: { minutes: 1, seconds: 12 + n, tenths: 0 } },
  })),
})) as V75RaceResult[];

describe('coupon controls in results', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const render = (gameType: 'V85' | 'V86' | 'vinnare' = 'V85', data = races) => act(() => {
    root.render(<Results gameType={gameType} data={data} />);
  });
  function Results({ gameType, data }: { gameType: 'V85' | 'V86' | 'vinnare'; data: V75RaceResult[] }) {
    const coupon = useCouponPlan(data, gameType);
    return <V75Results races={data} gameType={gameType} analysisDate="2026-09-16" activeTab="race-r0" onTabChange={() => {}} couponController={coupon} />;
  }
  const value = (id: string) => container.querySelector(`[data-testid="${id}"]`)?.textContent;
  const changeBudget = (budget: string) => act(() => {
    const input = container.querySelector<HTMLInputElement>('[data-testid="coupon-budget"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, budget);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('updates coupon shape, cost, selections and race coverage on stake/budget changes', () => {
    render();
    const expected = buildCouponPlan(races);
    if (expected.status !== 'ready') throw Error('No coupon');
    expect(value('coupon-shape')).toBe(expected.counts.join('-'));
    expect(container.querySelectorAll('ol[aria-label="Valda startnummer"] li')).toHaveLength(8);
    act(() => {
      container.querySelector<HTMLInputElement>('input[aria-label="Insats 50 %"]')!.click();
    });
    const half = buildCouponPlan(races, { stake: 0.5 });
    if (half.status !== 'ready') throw Error('No coupon');
    expect(value('coupon-shape')).toBe(half.counts.join('-'));
    expect(value('detail-cover')).toBe(String(half.counts[0]));
    expect(container.textContent).toContain('50 % av ordinarie utdelning');
    changeBudget('50');
    const cheaper = buildCouponPlan(races, { budgetKr: 50, stake: 0.5 });
    if (cheaper.status !== 'ready') throw Error('No coupon');
    expect(value('coupon-shape')).toBe(cheaper.counts.join('-'));
  });

  it('clears misleading singles and stale costs for infeasible or invalid budgets', () => {
    render();
    changeBudget('100');
    act(() => container.querySelector<HTMLButtonElement>('[data-testid="coupon-singles"]')!.click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain('Ingen kupong ryms');
    expect(value('coupon-cost')).toBeUndefined();
    expect(value('detail-cover')).toBe('');
    expect(container.textContent).not.toContain('undefined');
    changeBudget('');
    expect(container.querySelector<HTMLInputElement>('[data-testid="coupon-budget"]')?.getAttribute('aria-invalid')).toBe('true');
  });

  it('uses the analyzed game type and does not carry reduced stake into other products', () => {
    render();
    act(() => {
      container.querySelector<HTMLInputElement>('input[aria-label="Insats 30 %"]')!.click();
    });
    render('V86');
    expect(container.querySelector('input[aria-label^="Insats"]')).toBeNull();
    expect(container.textContent).toContain('Sänkt insats gäller bara V85');
    expect(container.textContent).toContain('0,25 kr/rad');
    render('vinnare');
    expect(container.querySelector('[data-testid="coupon-budget"]')).toBeNull();
    expect(value('detail-cover')).toBe('');
  });

  it('keeps race results accessible when a card is incomplete', () => {
    render('V85', races.slice(0, 7));
    expect(container.querySelectorAll('[role="tab"]')).toHaveLength(7);
    expect(container.textContent).toContain('Ingen komplett kupong');
    expect(value('coupon-cost')).toBeUndefined();
  });
  it('switches the coupon goal and reports the value index when streck is complete', () => {
    const marked = races.map(race => ({ ...race, horses: race.horses.map((h, n) => ({ ...h, betDistribution: [60, 10, 10, 8, 7, 5][n] })) }));
    render('V85', marked);
    expect(value('coupon-value-index')).toBeTruthy();
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Kupongmål Värde"]')!.click());
    const expected = buildCouponPlan(marked, { mode: 'value' });
    if (expected.status !== 'ready') throw Error('No coupon');
    expect(value('coupon-shape')).toBe(expected.counts.join('-'));
    expect(value('coupon-value-index')).toBe(expected.valueIndex!.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
    expect(container.textContent).toContain('Högst väntad utdelning');
  });

  it('explains instead of guessing when streck is missing for a payout goal', () => {
    render();
    expect(value('coupon-value-index')).toBeUndefined();
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Kupongmål Balans"]')!.click());
    expect(container.querySelector('[role="status"]')?.textContent).toContain('eller streck saknas');
    expect(value('coupon-cost')).toBeUndefined();
    act(() => container.querySelector<HTMLInputElement>('input[aria-label="Kupongmål Träffchans"]')!.click());
    expect(value('coupon-cost')).toBeTruthy();
  });

  it('accepts Swedish budget decimals and makes step controls operable', () => {
    render();
    changeBudget('150,50');
    expect(container.querySelector('[role="status"]')).toBeNull();
    const plan = buildCouponPlan(races, { budgetKr: 150.5 });
    if (plan.status !== 'ready') throw Error('No coupon');
    expect(value('coupon-shape')).toBe(plan.counts.join('-'));
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Öka budget med 50 kr"]')!.click());
    expect(container.querySelector<HTMLInputElement>('[data-testid="coupon-budget"]')!.value).toBe('200.5');
    act(() => container.querySelector<HTMLButtonElement>('button[aria-label="Minska budget med 50 kr"]')!.click());
    expect(container.querySelector<HTMLInputElement>('[data-testid="coupon-budget"]')!.value).toBe('150.5');
  });

});
