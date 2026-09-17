
import React, { useState, useEffect, lazy, Suspense } from 'react';
import { apiHeaders, ApiRequestError, describeApiFailure, isPersistenceApiEnabled } from '@/services/apiClient';
import { RefreshCw, Trophy } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import AnalyzerToolbar from "./v75/components/AnalyzerToolbar";
import { isEditingControl } from "./v75/utils/couponInputs";
import GamePicker from "./v75/GamePicker";
import ErrorDisplay from "./modernAnalyzer/ErrorDisplay";
import DebugErrorBoundary from "./DebugErrorBoundary";
import { useV75Analysis } from "./v75/hooks/useV75Analysis";
import { NormalizationWeights, PostPositionCurves, getDefaultWeights, getDefaultPostPositionCurves, initWeightsFromApi } from '../services/modernKm/index';
import { useCouponPlan } from './v75/hooks/useCouponPlan';
import { useDayGames, useRaceData } from '@/queries/v75';
import { GAME_TYPE } from '@/config/game';
import type { DayGame } from '@/services/v75CalendarApi';
import { useToast } from '@/hooks/use-toast';

// Shared components
import AnalyzerLayout from "./shared/analyzer/AnalyzerLayout";
import ProgressStrip from "./shared/ProgressStrip";

// V75-specific components
import V75Summary from "./v75/components/V75Summary";

// Lazy load heavy components for better performance
const V75Results = lazy(() => import("./v75/components/V75Results"));
const WeightManager = lazy(() => import("./WeightManager"));

const V75Analyzer: React.FC = () => {
  const [selectedDate, setSelectedDate] = useState<Date | undefined>(() => new Date());
  const [weights, setWeights] = useState<NormalizationWeights>(getDefaultWeights);
  const [postPositionCurves, setPostPositionCurves] = useState<PostPositionCurves>(getDefaultPostPositionCurves());
  const [activeTab, setActiveTab] = useState("");
  const [showWeights, setShowWeights] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [isRefreshingAnalysis, setIsRefreshingAnalysis] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const analysisInFlight = React.useRef(false);
  const exportInFlight = React.useRef(false);
  const [selectedGame, setSelectedGame] = useState<DayGame | undefined>();
  const { toast } = useToast();
  const skipNextWeightsSaveRef = React.useRef(true);
  const lastSaveFailureRef = React.useRef<string | null>(null);

  // React Query Data Fetching -- the date drives the menu of games, and the
  // picked game carries its own race ids, so there is no second lookup left to
  // guess which of a day's eleven V4 cards was meant.
  const dateStr = selectedDate ? format(selectedDate, 'yyyy-MM-dd') : null;
  const { data: dayGames, isLoading: isLoadingDay, error: dayError } = useDayGames(dateStr);
  const gameType = selectedGame?.gameType ?? GAME_TYPE;
  const { data: races, isLoading: isLoadingRaces, error: raceError, refreshForAnalysis } = useRaceData(dateStr, selectedGame, gameType);

  const isDataReady = !!races
    && !!selectedGame
    && races.length > 0
    && races.length === selectedGame.raceIds.length;
  const isFetching = isLoadingDay || isLoadingRaces;

  const {
    loading: isAnalyzing,
    progress,
    currentTask,
    error,
    v75Results,
    analysisDate,
    analysisGameType,
    runAnalysis,
    reanalyzeWithNewWeights,
    clearError
  } = useV75Analysis();
  const isAnalysisBusy = isRefreshingAnalysis || isAnalyzing;

  const resultGameType = analysisGameType ?? gameType;
  const couponController = useCouponPlan(v75Results, resultGameType);
  const handleExport = async () => {
    if (!v75Results.length || isAnalysisBusy || exportInFlight.current) return;
    exportInFlight.current = true;
    setIsExporting(true);
    try {
      const { exportV75ToExcel } = await import('../utils/excelExport');
      await exportV75ToExcel(v75Results, analysisDate, resultGameType, couponController.options);
    } catch (err) {
      toast({ title: 'Excel-exporten misslyckades', description: err instanceof Error ? err.message : 'Filen kunde inte skapas.', variant: 'destructive' });
    } finally {
      exportInFlight.current = false;
      setIsExporting(false);
    }
  };

  const handleAnalyzeV75 = async () => {
    if (!selectedGame || !dateStr || !isDataReady || isAnalyzing || analysisInFlight.current) return;
    analysisInFlight.current = true;
    setIsRefreshingAnalysis(true);
    setRefreshError(null);
    clearError();
    try {
      const freshRaces = await refreshForAnalysis();
      setIsRefreshingAnalysis(false);
      await runAnalysis(freshRaces, dateStr, selectedGame.gameId, weights, postPositionCurves, selectedGame.gameType);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Kunde inte uppdatera loppdata.';
      setRefreshError(message);
      toast({ title: 'Loppdata kunde inte uppdateras', description: message, variant: 'destructive' });
    } finally {
      setIsRefreshingAnalysis(false);
      analysisInFlight.current = false;
    }
  };

  // A game belongs to its date -- keeping the old selection across a date change
  // would analyze yesterday's card under today's heading.
  const handleDateSelect = (date: Date | undefined) => {
    setSelectedDate(date);
    setSelectedGame(undefined);
  };

  const handleGameSelect = (game: DayGame) => {
    setSelectedGame(game);
  };

  // Recalculate when weights or post position curves change
  useEffect(() => {
    if (v75Results.length > 0) {
      reanalyzeWithNewWeights(weights, postPositionCurves);
    }
  }, [weights, postPositionCurves]);

  // Load weights from API on mount. Also restore driver empirical
  // ratings from the cached calibration dataset if localStorage lost them —
  // without ratings the driverEmpirical weight is silently inactive and saved
  // presets cannot reproduce a previous session's ranking.
  useEffect(() => {
    initWeightsFromApi().then(r => {
      skipNextWeightsSaveRef.current = true;
      setWeights(r.weights);
      if (r.postPositionCurves) setPostPositionCurves(r.postPositionCurves);
    });
  }, []);

  useEffect(() => {
    import('../services/calibration/driverRatingService')
      .then(m => m.primeDriverRatingsIfMissing(gameType))
      .catch(() => {});
  }, [gameType]);

  // Auto-persist weights to API
  useEffect(() => {
    if (!isPersistenceApiEnabled()) return;

    if (skipNextWeightsSaveRef.current) {
      skipNextWeightsSaveRef.current = false;
      return;
    }
    fetch('/api/weights', {
      method: 'PUT',
      headers: apiHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify({ weights, postPositionCurves }),
    }).then(response => {
      if (!response.ok) throw new ApiRequestError('Save weights', response.status);
    }).catch(error => {
      const reason = error instanceof ApiRequestError
        ? describeApiFailure(error.status)
        : 'The backend could not be reached.';
      // Every weight nudge retries, so an unroutable /api would otherwise stack an
      // identical destructive toast on each keystroke. Say it once per distinct cause.
      if (lastSaveFailureRef.current === reason) return;
      lastSaveFailureRef.current = reason;
      toast({
        title: 'Weights were not saved',
        description: reason,
        variant: 'destructive',
      });
    });
  }, [weights, postPositionCurves, toast]);

  // Update active tab when results are loaded
  useEffect(() => {
    if (v75Results.length > 0) {
      setActiveTab(`race-${v75Results[0].raceId}`);
    }
  }, [v75Results]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || isEditingControl(e.target)) return;

      // 1-8 to jump between races if results present
      if (v75Results.length > 0) {
        const n = Number(e.key);
        if (n >= 1 && n <= Math.min(8, v75Results.length)) {
          setActiveTab(`race-${v75Results[n - 1].raceId}`);
        }
      }
      // A to analyze
      if (e.key.toLowerCase() === "a" && !isAnalysisBusy && isDataReady) {
        handleAnalyzeV75();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [v75Results, isAnalysisBusy, isDataReady, races, selectedGame, dateStr, weights, postPositionCurves]);

  return (
    <DebugErrorBoundary>
      <div style={{ '--analyzer-header-height': '117px' } as React.CSSProperties}>
        <AnalyzerToolbar date={selectedDate} selectedGame={selectedGame} games={dayGames ?? []}
          loadingGames={isLoadingDay} fetching={isFetching} analyzing={isAnalysisBusy} ready={isDataReady}
          hasResults={v75Results.length > 0} onDateChange={handleDateSelect} onGameChange={handleGameSelect}
          onAnalyze={handleAnalyzeV75} onSettings={() => setShowWeights(true)}
          exporting={isExporting} onExport={handleExport} />
        {isAnalysisBusy && <div role="status" className="border-b border-border bg-muted/30">
          <div className="max-w-6xl mx-auto px-3 sm:px-6 py-3"><ProgressStrip progress={isRefreshingAnalysis ? 0 : progress} label={isRefreshingAnalysis ? 'Uppdaterar loppdata...' : currentTask || 'Analyserar...'} /></div>
        </div>}
        <AnalyzerLayout>
          {v75Results.length === 0 && !error && (
            <section aria-label="Spelprogram" className="max-w-2xl mx-auto">
              <div className="flex items-center justify-between gap-4 border-b border-border pb-3 mb-3">
                <h2 className="text-lg font-semibold flex items-center gap-2"><Trophy className="h-5 w-5 text-primary" /> Spelprogram</h2>
                <span className="text-sm text-muted-foreground num">{dateStr ?? 'Inget datum valt'}</span>
              </div>
              <GamePicker games={dayGames ?? []} selectedGameId={selectedGame?.gameId} loading={isLoadingDay} onSelect={handleGameSelect} />
            </section>
          )}
          {(dayError || raceError) && <section role="alert" className="border-l-2 border-destructive pl-4 space-y-3">
            <ErrorDisplay error={dayError ? `Kunde inte hämta dagens spel: ${dayError.message}` : `Kunde inte hämta lopp: ${raceError?.message}`} />
            <Button variant="outline" size="sm" onClick={() => handleDateSelect(undefined)}><RefreshCw className="h-4 w-4 mr-2" />Byt datum</Button>
          </section>}
          {(error || refreshError) && <section role="alert" className="border-l-2 border-destructive pl-4 space-y-3">
            <ErrorDisplay error={refreshError || error} />
            <Button variant="outline" size="sm" onClick={() => { setRefreshError(null); clearError(); }}><RefreshCw className="h-4 w-4 mr-2" />Stäng felmeddelandet</Button>
          </section>}
          {v75Results.length > 0 && <>
            <V75Summary races={v75Results} analysisDate={analysisDate} gameType={analysisGameType ?? gameType} />
            <Suspense fallback={<div role="status" className="py-6 text-muted-foreground">Laddar resultat...</div>}>
              <V75Results races={v75Results} gameType={analysisGameType ?? gameType} analysisDate={analysisDate}
                activeTab={activeTab} onTabChange={setActiveTab} couponController={couponController} />
            </Suspense>
          </>}
        </AnalyzerLayout>
        <Sheet open={showWeights} onOpenChange={setShowWeights}>
          <SheetContent className="w-full sm:max-w-2xl flex flex-col gap-0 overflow-hidden p-0" aria-describedby={undefined}>
            <SheetHeader className="shrink-0 bg-background border-b border-border px-5 py-4 pr-14 text-left">
              <SheetTitle className="text-base">Modellinställningar</SheetTitle>
            </SheetHeader>
            <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
              <DebugErrorBoundary><Suspense fallback={<div role="status" className="py-4 text-muted-foreground">Laddar modell...</div>}>
                <WeightManager weights={weights} onWeightsChange={setWeights} postPositionCurves={postPositionCurves} onPostPositionCurvesChange={setPostPositionCurves} />
              </Suspense></DebugErrorBoundary>
            </div>
          </SheetContent>
        </Sheet>
      </div>
    </DebugErrorBoundary>
  );
};

export default V75Analyzer;
