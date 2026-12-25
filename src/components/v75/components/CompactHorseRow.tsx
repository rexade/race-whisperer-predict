import React, { useState } from 'react';
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ChevronDown, Zap, Banknote, Award, AlertTriangle, Clock, BarChart2, WifiOff, Check } from "lucide-react";
import { V75HorseResult } from '../hooks/useV75Analysis';
import { ensureStringForDisplay, formatKmTime, formatEarnings, getShoesDisplay, getShoesColor, getSulkyDisplay } from '../utils/v75DisplayUtils';
import { getLatestKmTimeDisplay } from '../../../services/kmTimeRecords';
import { hasAnyFlag, computeReliabilityScore, type HorseConfidenceFlags } from '../utils/confidenceFlags';
import { horseResultDomId } from '../utils/horseResultIdentity';
import { fieldStrength, rankingScoreSeconds } from '../utils/raceRanking';
import { VALUE_HIGHLIGHT, type CouponHorseEstimate } from '../utils/couponPlan';

interface CompactHorseRowProps {
  horse: V75HorseResult;
  rank: number;
  /** Every horse's ranking score in this race, so the bar scales within the leg. */
  fieldSeconds: number[];
  /** Membership of the currently allocated coupon; absent when no valid coupon exists. */
  isSelected?: boolean;
  /** Model ranks this horse well above its betting support — highlight as value. */
  isValuePick?: boolean;
  /** Shortest distance in the field — the front line a handicap's tillägg is measured from. */
  frontLineDistance?: number;
  /** Coupon model's win probability and value against streck for this horse. */
  estimate?: CouponHorseEstimate;
}

const percent = (value: number) => (100 * value).toLocaleString('sv-SE', { maximumFractionDigits: value < 0.1 ? 1 : 0 });
const ratio = (value: number) => value.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const uncertainLabel: Record<string, string> = {
  best_only: "Best raw time used — no valid normalized samples available",
  no_valid_samples: "Fallback estimate — no valid historical samples found",
};

// Small tooltip-wrapped chip used for per-horse confidence flags
const FlagChip: React.FC<{
  icon: React.ReactNode;
  label: string;
  tooltip: string;
  variant?: 'warn' | 'danger' | 'muted';
}> = ({ icon, label, tooltip, variant = 'muted' }) => {
  const colorClass =
    variant === 'danger' ? 'text-destructive border-destructive/30 bg-destructive/5'
    : variant === 'warn' ? 'text-warning border-warning/30 bg-warning/5'
    : 'text-muted-foreground border-border bg-muted/30';

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={`inline-flex items-center gap-0.5 text-[10px] px-1 py-0 rounded border cursor-default ${colorClass}`}
          aria-label={tooltip}
        >
          {icon}
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
};

const ConfidenceFlagStrip: React.FC<{ flags: HorseConfidenceFlags }> = ({ flags }) => {
  if (!hasAnyFlag(flags)) return null;
  return (
    <div className="flex items-center gap-1 mt-0.5 flex-wrap">
      {flags.noKmTime && (
        <FlagChip
          icon={<WifiOff className="h-2.5 w-2.5" aria-hidden="true" />}
          label="No KM"
          tooltip="No km time — score is a fallback estimate"
          variant="danger"
        />
      )}
      {flags.lowSampleSize && (
        <FlagChip
          icon={<BarChart2 className="h-2.5 w-2.5" aria-hidden="true" />}
          label={`Thin (${flags.validTimesCount})`}
          tooltip={`Only ${flags.validTimesCount} valid km-time sample(s) — thin data basis`}
          variant="muted"
        />
      )}
      {flags.gallopRisk && (
        <FlagChip
          icon={<AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />}
          label={`Gallop ×${flags.gallopCount}`}
          tooltip={`${flags.gallopCount} gallop(s) in last 10 starts — reliability concern`}
          variant="warn"
        />
      )}
      {flags.staleForm && (
        <FlagChip
          icon={<Clock className="h-2.5 w-2.5" aria-hidden="true" />}
          label="Stale"
          tooltip="Most recent race was 90+ days ago — form data may be stale"
          variant="warn"
        />
      )}
      {flags.noDriverStats && (
        <FlagChip
          icon={<WifiOff className="h-2.5 w-2.5" aria-hidden="true" />}
          label="No drv"
          tooltip="Driver 2025 win% unavailable — driver factor defaulted"
          variant="muted"
        />
      )}
    </div>
  );
};

// ── Reliability dot (1-5 score derived from existing pipeline fields) ──────────

const RELIABILITY_DOT_COLOR: Record<number, string> = {
  5: 'text-success',
  4: 'text-success',
  3: 'text-warning',
  2: 'text-destructive',
  1: 'text-destructive',
};

function buildReliabilityTooltip(score: number, horse: V75HorseResult): string {
  const deductions: string[] = [];
  if (horse.timeSource === 'none') deductions.push('no usable time');
  else if (horse.uncertain) deductions.push('using raw best-time fallback');
  if (horse.historySource === 'abroad') deductions.push('foreign-track data');
  if (horse.confidenceMultiplier !== undefined && horse.confidenceMultiplier < 0.5) {
    deductions.push('very thin raw data');
  }
  if (horse.confidenceFlags?.gallopRisk) deductions.push(`gallop risk ×${horse.confidenceFlags.gallopCount}`);
  if (horse.confidenceFlags?.staleForm) deductions.push('stale form (90+ days)');
  if (horse.confidenceFlags?.lowSampleSize) deductions.push(`thin sample (${horse.confidenceFlags.validTimesCount} times)`);
  if (horse.confidenceFlags?.noDriverStats) deductions.push('no driver stats');
  return deductions.length
    ? `Signal ${score}/5 — ${deductions.join(', ')}`
    : `Signal ${score}/5 — strong data basis`;
}

const ReliabilityDot: React.FC<{ score: number; tooltip: string }> = ({ score, tooltip }) => (
  <Tooltip>
    <TooltipTrigger asChild>
      <span
        className={`${RELIABILITY_DOT_COLOR[score] ?? 'text-muted-foreground'} text-[9px] cursor-default leading-none`}
        aria-label={tooltip}
      >
        ●
      </span>
    </TooltipTrigger>
    <TooltipContent>{tooltip}</TooltipContent>
  </Tooltip>
);

// ──────────────────────────────────────────────────────────────────────────────

const CompactHorseRow: React.FC<CompactHorseRowProps> = ({ horse, rank, fieldSeconds, isSelected, isValuePick, frontLineDistance, estimate }) => {
  // Collapsed by default. A handicap field runs to thirteen horses; showing every
  // form signal for all of them puts about three on a phone screen.
  const [expanded, setExpanded] = useState(false);
  const result = horse.modernNormalizedResult!;
  const isTopPerformer = rank <= 3;
  const isWinnerPick = rank === 1;
  const safeHorseName = ensureStringForDisplay(horse.horseName);
  const safeDriverName = ensureStringForDisplay(horse.driverName);
  // Falls back to postPosition only when startNumber is genuinely absent; the two
  // are equal in ordinary races and diverge in handicaps, where postPosition
  // restarts per tillägg tier and is not the number on the card.
  const programNumber = horse.startNumber ?? horse.postPosition;
  const latestKmTime = horse.kmTimeRecords?.length ? getLatestKmTimeDisplay(horse.kmTimeRecords) : null;
  const breakdownId = horseResultDomId(horse);
  const strength = fieldStrength(rankingScoreSeconds(horse), fieldSeconds);

  // Tillägg: metres this horse gives away to the front line. Measured against the
  // shortest distance actually in the field rather than the race's headline
  // distance, because that is what "behind the front line" means in a handicap
  // and it is 0 for every horse in an ordinary race.
  const tillagg = frontLineDistance !== undefined && Number.isFinite(horse.distance)
    ? horse.distance - frontLineDistance
    : 0;

  // Barefoot ("barfota") is the fast setup; the change flag means it's new for this start
  const isBarefoot = horse.shoesFront === false || horse.shoesBack === false;
  const shoesChangedToday = Boolean(horse.shoesFrontChanged || horse.shoesBackChanged);

  const getRowStyle = (rank: number) => {
    if (rank === 1) return "bg-card border border-border rounded-md";
    return "bg-transparent hover:bg-muted/40 border-b border-border/70 last:border-b-0";
  };

  const confidenceColor =
    horse.confidence === undefined ? ''
    : horse.confidence >= 80 ? 'text-success'
    : horse.confidence >= 50 ? 'text-warning'
    : 'text-destructive';

  const flags = horse.confidenceFlags;

  const winPercentage = horse.statistics?.winPercentage ?? 0;
  const driverWinPercentage = horse.driver2025WinPercentage ?? 0;
  const startPoints = horse.statistics?.startPoints ?? 0;
  const earningsPerStart = horse.statistics?.earningsPerStart ?? 0;

  const relScore = computeReliabilityScore(
    horse.confidenceFlags,
    horse.timeSource,
    horse.uncertain,
    horse.historySource,
    horse.confidenceMultiplier,
  );
  const relTooltip = buildReliabilityTooltip(relScore, horse);

  return (
    <div
      className={`${getRowStyle(rank)} p-2 sm:p-3 min-h-[44px] transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
      data-coupon-selected={isSelected}
      onClick={() => setExpanded(!expanded)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setExpanded(!expanded); } }}
      role="button"
      tabIndex={0}
      // Without this the name is computed from the whole subtree, and a screen
      // reader reads out every chip, time and percentage before saying "button".
      aria-label={`${programNumber} ${safeHorseName}${isSelected ? ', med i kupongen' : ''}`}
      aria-expanded={expanded}
      aria-controls={breakdownId}
    >
      {/* Main content - always visible */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Programme number above, rank below. The programme number is what
            identifies the horse on the ATG card and on a ticket, so it is the
            prominent numeral; rank is already implied by the row's position in
            a rank-sorted list. Post position is expanded-row detail, because in
            a handicap race it restarts at each tillägg tier -- three horses can
            all be "Spår 1" -- and standing alone beside a horse it reads as a
            programme number that does not match the card. */}
        <div className="flex flex-col items-center w-10 shrink-0">
          <div className={`relative h-9 w-9 flex items-center justify-center rounded-md border num text-lg font-semibold ${isSelected ? 'bg-primary/10 border-primary/30 text-primary' : 'border-transparent text-foreground'}`}
            aria-label={`Startnummer ${programNumber}`}>
            {programNumber}
            {isSelected && <Check className="absolute -right-1 -top-1 h-3 w-3 bg-background text-primary rounded-sm" aria-label="Med i kupongen" />}
          </div>
          <div className="num text-[10px] text-muted-foreground whitespace-nowrap" aria-label={`Rank ${rank}`}>Rank {rank}</div>
        </div>

        {/* Horse Info — name only. Driver, spår, tillägg, barfota, confidence
            and the flag strip are expanded-row content per the spec; carrying
            them on every row is what put three horses on a phone screen. */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className={`leading-snug break-words ${isWinnerPick ? 'font-semibold text-sm sm:text-base' : 'font-medium text-sm'}`}>{safeHorseName}</div>
            {/* Value pick: model ranks this horse well above its betting support */}
            {isValuePick && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-success/15 text-success font-bold whitespace-nowrap cursor-default">
                    VÄRDE
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {estimate?.value !== undefined
                    ? 'Understreckad: vinnarspelet ger hästen större chans än strecket betalar för'
                    : `The model ranks this horse well above its betting support (${horse.betDistribution?.toFixed(1)}% of bets) — a potential value play`}
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {/* The field model estimates km-time separately from win strength. */}
        <div className="flex flex-col gap-1 shrink-0 max-w-[48%]">
          {/* Predicted Time */}
          <div className="text-center">
            <div className={`num text-base sm:text-lg font-bold ${isTopPerformer ? 'text-primary' : 'text-foreground'} flex items-center justify-center gap-1`}>
              {horse.uncertain && (
                <span className="text-warning" aria-hidden="true">≈</span>
              )}
              {formatKmTime(result.modernNormalizedTime)}
              {horse.uncertain && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span
                      className="text-[9px] px-1 py-0.5 rounded bg-warning/10 text-warning border border-warning/20 whitespace-nowrap cursor-default"
                      aria-label={uncertainLabel[horse.uncertaintyReason ?? ''] ?? 'Approximation'}
                    >
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {uncertainLabel[horse.uncertaintyReason ?? ''] ?? 'Approximation'}
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
            <div className="text-xs text-primary font-medium flex items-center justify-center gap-0.5">
              Prognos
              <ReliabilityDot score={relScore} tooltip={relTooltip} />
            </div>
          </div>

          {/* Market line — the numbers a bettor cross-checks against */}
          {(horse.liveOdds !== undefined || horse.betDistribution !== undefined) && (
            <div className="num text-[11px] text-muted-foreground text-center flex flex-wrap justify-center gap-x-1">
              {horse.liveOdds !== undefined && <span className="whitespace-nowrap">odds <span className="font-semibold text-foreground/80">{horse.liveOdds.toFixed(2).replace('.', ',')}</span></span>}
              {horse.liveOdds !== undefined && horse.betDistribution !== undefined && ' · '}
              {horse.betDistribution !== undefined && <span className="whitespace-nowrap">streck <span className="font-semibold text-foreground/80">{horse.betDistribution.toFixed(0)}%</span></span>}
            </div>
          )}
          {/* The coupon's own numbers: model win chance, and what it is worth against the streck */}
          {estimate && (
            <div className="num text-[11px] text-muted-foreground text-center flex flex-wrap justify-center gap-x-1" data-testid="horse-estimate">
              <span className="whitespace-nowrap">chans <span className="font-semibold text-foreground/80">{percent(estimate.probability)}%</span></span>
              {estimate.value !== undefined && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <span className="whitespace-nowrap cursor-default">
                      {' · '}värde <span className={`font-semibold ${estimate.value >= VALUE_HIGHLIGHT ? 'text-success' : estimate.value < 0.8 ? 'text-destructive' : 'text-foreground/80'}`}>{ratio(estimate.value)}</span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {estimate.marketProbability !== undefined && estimate.share !== undefined
                      ? `Vinnarspelets chans ${percent(estimate.marketProbability)} % (justerad för favorit–långskottseffekten) delad med strecket ${percent(estimate.share)} %. `
                      : 'Vinstchans delad med strecket. '}
                    Över 1 är hästen understreckad, under 1 överstreckad.
                  </TooltipContent>
                </Tooltip>
              )}
            </div>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 flex-shrink-0 text-muted-foreground/60 transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </div>

      {/* Predicted time as a bar, scaled within this race. Lets the shape of a
          leg be read without parsing thirteen km-times — a near-full bar with a
          visible drop behind it is a spik at a glance. */}
      <div className="h-[3px] rounded-sm bg-muted overflow-hidden mt-1.5" aria-hidden="true">
        <div className="h-full bg-primary/60 transition-all" style={{ width: `${strength * 100}%` }} />
      </div>

      {/* Form detail — one tap away, and the region `aria-controls` names.
          Collapsed, the row carries number, name, predicted time, market and
          the strength bar; that is what a field is scanned on. */}
      {expanded && (
        <div id={breakdownId} className="mt-1.5 sm:mt-2 space-y-1.5">
          {/* Who drives it, where it starts from, and what it is wearing */}
          <div className="flex items-center gap-x-2 gap-y-1 flex-wrap">
            <span className="text-xs text-muted-foreground leading-tight">{safeDriverName}</span>
            <span className="text-[10px] text-muted-foreground whitespace-nowrap">Spår {horse.postPosition}</span>
            {/* Tillägg — metres behind the front line in a handicap. Absent in an
                ordinary race, where the whole field starts off the same mark. */}
            {tillagg > 0 && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="num text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground whitespace-nowrap cursor-default">
                    +{tillagg} m tillägg
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Starts {tillagg} m behind the front line — {horse.distance} m against {frontLineDistance} m
                </TooltipContent>
              </Tooltip>
            )}
            {/* Barfota — the fast setup; "idag" when switched for this start */}
            {isBarefoot && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-success/10 text-success font-semibold whitespace-nowrap cursor-default">
                    barfota{shoesChangedToday ? ' idag' : ''} ✓
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  {shoesChangedToday
                    ? 'Shoes pulled for this start — a go-fast signal'
                    : 'Races barefoot (front and/or back)'}
                </TooltipContent>
              </Tooltip>
            )}
            {/* Confidence indicator */}
            {horse.confidence !== undefined && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <div
                    className="text-[10px] rounded flex items-center gap-1 cursor-default"
                    aria-label={`Data confidence: ${horse.confidence}%`}
                  >
                    <span className={confidenceColor} aria-hidden="true">●</span>
                    <span className="text-muted-foreground tabular-nums">{horse.confidence}%</span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  Data confidence: {horse.confidence}%
                  {horse.confidence < 50 && ' — limited historical data'}
                  {horse.confidence >= 50 && horse.confidence < 80 && ' — moderate data coverage'}
                  {horse.confidence >= 80 && ' — strong data coverage'}
                </TooltipContent>
              </Tooltip>
            )}
            {/* Where the history behind the prediction came from */}
            {horse.historySource === "local" && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary/10 text-primary whitespace-nowrap">Lokal historik</span>
            )}
            {horse.historySource === "abroad" && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground whitespace-nowrap">Utländsk historik</span>
            )}
            {horse.historySource === "none" && (
              <span className="text-[10px] px-1.5 py-0.5 rounded border border-border text-muted-foreground whitespace-nowrap">Historik saknas</span>
            )}
          </div>

          {/* Per-horse confidence flags — only rendered when at least one flag is raised */}
          {flags && <ConfidenceFlagStrip flags={flags} />}

          {/* The two unnormalised times the prediction is built from */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 num text-xs text-muted-foreground">
            <span>Grundtid <span className="font-medium text-foreground/80">{horse.rawKmTime ? formatKmTime(horse.rawKmTime) : '—'}</span></span>
            <span>Rekord <span className="font-medium text-foreground/80">{horse.bestRecordTime ? formatKmTime(horse.bestRecordTime) : '—'}</span></span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs flex-wrap">
              {/* Horse win % */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-1 cursor-default" aria-label={`Horse win rate: ${winPercentage ? (winPercentage / 100).toFixed(0) : 0}%`}>
                    <span className={`font-medium tabular-nums ${winPercentage > 0 ? 'text-success' : 'text-muted-foreground'}`}>
                      {winPercentage ? (winPercentage / 100).toFixed(0) + '%' : '—'}
                    </span>
                    <span className="text-muted-foreground">vinst</span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>Hästens vinstprocent, hela karriären</TooltipContent>
              </Tooltip>

              {/* Driver win % */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-1 cursor-default" aria-label={`Driver win rate: ${driverWinPercentage ? (driverWinPercentage / 100).toFixed(0) : 0}%`}>
                    <Zap className="h-3 w-3 text-success" aria-hidden="true" />
                    <span className={`font-medium tabular-nums ${driverWinPercentage > 0 ? 'text-success' : 'text-muted-foreground'}`}>
                      {driverWinPercentage ? (driverWinPercentage / 100).toFixed(0) + '%' : '—'}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>Kuskens vinstprocent</TooltipContent>
              </Tooltip>

              {/* Start Points */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-1 cursor-default" aria-label={`Start points: ${startPoints || '—'}`}>
                    <Award className="h-3 w-3 text-primary" aria-hidden="true" />
                    <span className={`font-medium tabular-nums ${startPoints > 0 ? 'text-primary' : 'text-muted-foreground'}`}>
                      {startPoints ? startPoints : '—'}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>Startpoäng</TooltipContent>
              </Tooltip>

              {/* Earnings per start */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-1 cursor-default" aria-label={`Earnings per start: ${earningsPerStart > 0 ? formatEarnings(earningsPerStart) : '—'}`}>
                    <Banknote className="h-3 w-3 text-warning" aria-hidden="true" />
                    <span className={`font-medium tabular-nums ${earningsPerStart > 0 ? 'text-warning' : 'text-muted-foreground'}`}>
                      {earningsPerStart > 0 ? formatEarnings(earningsPerStart) : '—'}
                    </span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>Intjäning per start</TooltipContent>
              </Tooltip>

              {/* Home Track — only if different from race track */}
              {horse.homeTrack && horse.homeTrack !== horse.track && (
                <div className="flex items-center gap-1">
                  <span className="text-muted-foreground" aria-hidden="true">@</span>
                  <span className="font-medium text-accent">{horse.homeTrack}</span>
                </div>
              )}

              {/* Equipment */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Badge variant="secondary" className="text-xs h-4 px-1 cursor-default">
                    {getSulkyDisplay(horse.sulkyType)}
                  </Badge>
                </TooltipTrigger>
                <TooltipContent>Vagn</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className={`font-medium text-xs cursor-default ${getShoesColor(horse.shoesFront, horse.shoesBack)}`}>
                    {getShoesDisplay(horse.shoesFront, horse.shoesBack)}
                  </span>
                </TooltipTrigger>
                <TooltipContent>Skor, fram och bak</TooltipContent>
              </Tooltip>
            </div>
          </div>
          {/* Sectional km-times from the most recent start */}
          {latestKmTime && (latestKmTime.first200 != null || latestKmTime.last200 != null || latestKmTime.best100 != null || latestKmTime.actualKMTime != null || latestKmTime.slipstreamDistance != null) && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground border-t border-border/60 pt-1.5">
              {latestKmTime.first200 != null && (
                <span><span className="font-medium text-foreground/80">First 200:</span> <span className="tabular-nums">{latestKmTime.first200}</span></span>
              )}
              {latestKmTime.last200 != null && (
                <span><span className="font-medium text-foreground/80">Last 200:</span> <span className="tabular-nums">{latestKmTime.last200}</span></span>
              )}
              {latestKmTime.best100 != null && latestKmTime.best100 !== 'x' && (
                <span><span className="font-medium text-foreground/80">Best 100:</span> <span className="tabular-nums">{latestKmTime.best100}</span>{latestKmTime.best100start != null && latestKmTime.best100stop != null ? ` (${latestKmTime.best100start}–${latestKmTime.best100stop}m)` : ''}</span>
              )}
              {latestKmTime.actualKMTime != null && latestKmTime.actualKMTime !== 'N/A' && (
                <span><span className="font-medium text-foreground/80">Km:</span> <span className="tabular-nums">{latestKmTime.actualKMTime}</span></span>
              )}
              {latestKmTime.actualDistanceRan != null && typeof latestKmTime.actualDistanceRan === 'number' && (
                <span><span className="font-medium text-foreground/80">Dist:</span> <span className="tabular-nums">{latestKmTime.actualDistanceRan}m</span></span>
              )}
              {latestKmTime.slipstreamDistance != null && typeof latestKmTime.slipstreamDistance === 'number' && (
                <span><span className="font-medium text-foreground/80">Slip:</span> <span className="tabular-nums">{latestKmTime.slipstreamDistance}m</span></span>
              )}
            </div>
          )}
        </div>
      )}

    </div>
  );
};

export default CompactHorseRow;
