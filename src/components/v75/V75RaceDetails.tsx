import React from 'react';
import { AlertTriangle } from "lucide-react";
import { V75RaceResult } from './hooks/useV75Analysis';
import CompactV75ResultsTable from './components/CompactV75ResultsTable';
import type { CouponLegEstimate } from './utils/couponPlan';

interface V75RaceDetailsProps {
  race: V75RaceResult;
  /** Horses to cover in this leg, decided across the whole card. */
  cover?: number;
  /** The coupon's selection and per-horse estimates for this leg. */
  leg?: CouponLegEstimate;
  legNumber: number;
}

const V75RaceDetails: React.FC<V75RaceDetailsProps> = ({ race, legNumber, cover, leg }) => {
  if (!race.analysisComplete) {
    return (
      <section role="status" className="border-l-2 border-destructive pl-4 py-2 space-y-2">
        <h3 className="text-destructive text-base font-semibold flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" />Avdelning {legNumber}: analys saknas
        </h3>
        <p className="text-sm text-muted-foreground">Loppet kunde inte analyseras. Underlaget saknas eller kunde inte hämtas.</p>
      </section>
    );
  }

  return (
    <div className="space-y-4">
      <CompactV75ResultsTable race={race} legNumber={legNumber} cover={cover} leg={leg} />
    </div>
  );
};

export default V75RaceDetails;
