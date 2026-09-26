import React from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import V75RaceDetails from '../V75RaceDetails';
import { buildRaceLegs } from '../utils/raceTabs';
import type { CouponController } from '../hooks/useCouponPlan';
import type { GameType } from '@/config/game';
import CouponSummary from './CouponSummary';
import type { V75RaceResult } from '../types/raceResultTypes';
import DebugErrorBoundary from '../../DebugErrorBoundary';

interface V75ResultsProps {
  races: V75RaceResult[];
  analysisDate: string;
  gameType: GameType;
  activeTab: string;
  onTabChange: (tab: string) => void;
  couponController: CouponController;
}

const V75Results: React.FC<V75ResultsProps> = ({ races, gameType, activeTab, onTabChange, couponController }) => {
  const legs = buildRaceLegs(races);
  const racePanelRef = React.useRef<HTMLDivElement>(null);
  const { budget, setBudget, stake, setStake, restrictSingles, setRestrictSingles, mode, setMode, plan: coupon } = couponController;
  const firstTab = legs[0]?.tabValue ?? '';
  const selectedTab = legs.some(leg => leg.tabValue === activeTab) ? activeTab : firstTab;

  React.useEffect(() => {
    if (firstTab && activeTab !== selectedTab) onTabChange(selectedTab);
  }, [activeTab, firstTab, onTabChange, selectedTab]);

  if (!races.length) return null;
  return (
    <DebugErrorBoundary>
      <div className={coupon.status === 'unsupported' ? '' : 'grid grid-cols-1 lg:grid-cols-[288px_minmax(0,1fr)] gap-6 lg:gap-8'}>
        <CouponSummary gameType={gameType} plan={coupon} budget={budget} stake={stake} restrictSingles={restrictSingles} mode={mode}
          activeRaceId={legs.find(leg => leg.tabValue === selectedTab)?.race.raceId}
          onRaceSelect={id => {
            onTabChange(`race-${id}`);
            racePanelRef.current?.scrollIntoView?.({ block: 'start' });
          }}
          onBudgetChange={setBudget} onStakeChange={setStake} onRestrictionChange={setRestrictSingles} onModeChange={setMode} />
        <Tabs ref={racePanelRef} value={selectedTab} onValueChange={onTabChange} className="min-w-0 scroll-mt-[var(--analyzer-header-height,0px)]">
          <div className="sticky top-[var(--analyzer-header-height,0px)] z-10 bg-background border-b border-border pb-1 mb-4">
            <h2 className="text-xs font-medium text-muted-foreground py-2">Avdelningar</h2>
            <TabsList aria-label="Avdelningar" className="grid bg-transparent p-0 gap-1 w-full h-auto min-h-14 rounded-none"
              style={{ gridTemplateColumns: `repeat(${Math.min(legs.length, 8)}, minmax(0, 1fr))` }}>
              {legs.map(({ race, legNumber, tabValue }) => {
                const cover = coupon.coverage.get(race.raceId);
                return (
                  <TabsTrigger key={race.raceId} value={tabValue}
                    aria-label={`Lopp ${legNumber}${cover === undefined ? '' : cover === 1 ? ', spika' : `, ta ${cover} hästar`}`}
                    className="num min-w-0 h-14 flex-col gap-0.5 rounded-none border-b-2 border-transparent p-0 text-sm text-muted-foreground shadow-none data-[state=active]:bg-primary/5 data-[state=active]:shadow-none data-[state=active]:border-primary data-[state=active]:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                    <span className="font-semibold"><span className="hidden sm:inline">Avd </span>{legNumber}</span>
                    <span className="h-4 text-[11px]" aria-hidden="true">{cover === undefined ? '' : `${cover} st`}</span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>
          {legs.map(({ race, legNumber, tabValue }) => (
            <TabsContent key={race.raceId} value={tabValue} className="mt-0">
              <DebugErrorBoundary><V75RaceDetails race={race} legNumber={legNumber} cover={coupon.coverage.get(race.raceId)}
                leg={coupon.status === 'ready' ? coupon.legs.find(leg => leg.raceId === race.raceId) : undefined} /></DebugErrorBoundary>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </DebugErrorBoundary>
  );
};

export default V75Results;
