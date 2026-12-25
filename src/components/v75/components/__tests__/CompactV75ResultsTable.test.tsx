// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import CompactV75ResultsTable from '../CompactV75ResultsTable';
import type { CouponLegEstimate } from '../../utils/couponPlan';
import type { V75RaceResult } from '../../types/raceResultTypes';
import { FIELD_MODEL_ID } from '@/services/modernKm/fieldModel';

const race = {
  raceId: 'r0', raceNumber: 4, analysisComplete: true, track: 'Solvalla', distance: 2140, startMethod: 'auto', name: 'Lopp 4', prize: 1,
  horses: [1, 2, 3].map(n => ({
    raceId: 'r0', raceNumber: 4, horseKey: `h${n}`, horseId: n, horseName: `Häst ${n}`, driverName: 'Kusk', startNumber: n, postPosition: n,
    track: 'Solvalla', distance: 2140, startMethod: 'auto', liveOdds: [1.8, 5, 9][n - 1], betDistribution: [70, 20, 10][n - 1],
    modernNormalizedResult: { modernNormalizedTime: { minutes: 1, seconds: 12 + n, tenths: 0 } },
  })),
} as V75RaceResult;

// A payout goal can leave out the top-ranked favourite.
const leg: CouponLegEstimate = { raceId: 'r0', horses: [
  { startNumber: 1, probability: 0.55, marketProbability: 0.6, share: 0.7, value: 0.6 / 0.7, selected: false },
  { startNumber: 2, probability: 0.3, marketProbability: 0.25, share: 0.2, value: 1.25, selected: true },
  { startNumber: 3, probability: 0.15, marketProbability: 0.15, share: 0.1, value: 1.5, selected: true },
] };

describe('race table with coupon estimates', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });
  afterEach(() => { act(() => root.unmount()); container.remove(); });
  const render = (props: { cover?: number; leg?: CouponLegEstimate; race?: V75RaceResult }) => act(() => {
    root.render(<TooltipProvider><CompactV75ResultsTable race={race} legNumber={1} {...props} /></TooltipProvider>);
  });
  const selected = () => [...container.querySelectorAll('[data-coupon-selected="true"]')].map(row => row.getAttribute('aria-label'));

  it('marks the coupon\'s actual selection, not the top ranks', () => {
    render({ cover: 2, leg });
    expect(selected()).toEqual(['2 Häst 2, med i kupongen', '3 Häst 3, med i kupongen']);
    const estimates = [...container.querySelectorAll('[data-testid="horse-estimate"]')].map(e => e.textContent);
    expect(estimates[0]).toContain('chans 55%');
    expect(estimates[0]).toContain('värde 0,86');
    expect(estimates[2]).toContain('värde 1,50');
  });

  it('shows the under-marked badge only from the priced value when estimates exist', () => {
    render({ cover: 2, leg });
    const badges = [...container.querySelectorAll('[role="button"]')].map(row => row.textContent?.includes('VÄRDE'));
    expect(badges).toEqual([false, true, true]);
  });

  it('keeps the rank-prefix selection without estimates', () => {
    render({ cover: 2 });
    expect(selected()).toEqual(['1 Häst 1, med i kupongen', '2 Häst 2, med i kupongen']);
    expect(container.querySelector('[data-testid="horse-estimate"]')).toBeNull();
  });

  it('orders the field model by win chance and hides the time margin', () => {
    const order = () => [...container.querySelectorAll('[role="button"]')].map(row => row.getAttribute('aria-label')?.match(/Häst \d/)?.[0]);
    render({});
    expect(order()).toEqual(['Häst 1', 'Häst 2', 'Häst 3']);
    expect(container.textContent).toContain('marginal +');
    expect(container.textContent).not.toContain('Rankad efter vinstchans');

    // The slowest predicted clock has the best chance, as for a back-marker.
    const horses = race.horses.map((horse, i) => ({
      ...horse, modernNormalizedResult: { ...horse.modernNormalizedResult, modelId: FIELD_MODEL_ID, rankingScore: 75 - i },
    }));
    render({ race: { ...race, horses } as V75RaceResult });
    expect(order()).toEqual(['Häst 3', 'Häst 2', 'Häst 1']);
    expect(container.textContent).toContain('Rankad efter vinstchans');
    expect(container.textContent).not.toContain('marginal +');
  });
});
