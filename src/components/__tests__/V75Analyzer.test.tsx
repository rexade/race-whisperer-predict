// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import V75Analyzer from '../V75Analyzer';
import type { DayGame } from '@/services/v75CalendarApi';

interface ToolbarProps {
  analyzing: boolean;
  onAnalyze: () => Promise<void>;
  onGameChange: (game: DayGame) => void;
}

const mocks = vi.hoisted(() => ({
  toolbar: null as ToolbarProps | null,
  refresh: vi.fn(),
  analyze: vi.fn(),
  toast: vi.fn(),
  staleRaces: [{ raceId: 'race-1', horses: [{ liveOdds: 4, scratched: false }] }],
  results: [{ raceId: 'old-race', raceNumber: 1, horses: [] }],
  weights: { oddsLive: 6 },
}));

vi.mock('@/queries/v75', () => ({
  useDayGames: () => ({ data: [], isLoading: false, error: null }),
  useRaceData: () => ({ data: mocks.staleRaces, isLoading: false, error: null, refreshForAnalysis: mocks.refresh }),
}));
vi.mock('../v75/components/AnalyzerToolbar', () => ({ default: (props: ToolbarProps) => { mocks.toolbar = props; return null; } }));
vi.mock('../v75/GamePicker', () => ({ default: () => null }));
vi.mock('../v75/components/V75Summary', () => ({ default: () => null }));
vi.mock('../v75/components/V75Results', () => ({ default: () => <div>Existing results</div> }));
vi.mock('../WeightManager', () => ({ default: () => null }));
vi.mock('../shared/analyzer/AnalyzerLayout', () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('../v75/hooks/useCouponPlan', () => ({ useCouponPlan: () => ({ options: {} }) }));
vi.mock('../v75/hooks/useV75Analysis', () => ({ useV75Analysis: () => ({
  loading: false, progress: 0, currentTask: '', error: null,
  v75Results: mocks.results, analysisDate: '2026-09-12', analysisGameType: 'V75',
  runAnalysis: mocks.analyze, reanalyzeWithNewWeights: vi.fn(), clearError: vi.fn(),
}) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('@/services/calibration/driverRatingService', () => ({ primeDriverRatingsIfMissing: async () => 0 }));
vi.mock('@/services/modernKm/index', () => ({
  getDefaultWeights: () => mocks.weights,
  getDefaultPostPositionCurves: () => ({ auto: {}, volte: {} }),
  initWeightsFromApi: async () => ({ weights: mocks.weights }),
}));
vi.mock('@/services/apiClient', () => ({
  isPersistenceApiEnabled: () => false, apiHeaders: () => ({}),
  ApiRequestError: class extends Error {}, describeApiFailure: () => '',
}));

const game: DayGame = {
  gameId: 'game-1', raceIds: ['race-1'], startTime: '', jackpotAmount: 0,
  track: 'Solvalla', gameType: 'V75', trackId: 5, raceCount: 1,
};

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => vi.restoreAllMocks());

it('waits for current inputs and prevents duplicate analysis while refreshing', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  let resolve!: (value: unknown) => void;
  mocks.refresh.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  mocks.analyze.mockResolvedValue(undefined);
  await act(async () => { root.render(<V75Analyzer />); });
  try {
    act(() => mocks.toolbar!.onGameChange(game));
    let pending!: Promise<void>;
    act(() => {
      pending = mocks.toolbar!.onAnalyze();
      void mocks.toolbar!.onAnalyze();
    });
    expect(mocks.toolbar!.analyzing).toBe(true);
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.analyze).not.toHaveBeenCalled();
    expect(node.textContent).toContain('Existing results');
    const freshRaces = [{ raceId: 'race-1', horses: [{ liveOdds: 2, scratched: true }] }];
    await act(async () => { resolve(freshRaces); await pending; });
    expect(mocks.analyze).toHaveBeenCalledTimes(1);
    expect(mocks.analyze.mock.calls[0][0]).toBe(freshRaces);
    expect(mocks.analyze.mock.calls[0][2]).toBe('game-1');
    expect(mocks.toolbar!.analyzing).toBe(false);
  } finally { act(() => root.unmount()); }
});

it('keeps prior results and unlocks retry when the current inputs cannot be fetched', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  mocks.refresh.mockRejectedValueOnce(new Error('Market refresh failed'));
  mocks.analyze.mockResolvedValue(undefined);
  await act(async () => { root.render(<V75Analyzer />); });
  try {
    act(() => mocks.toolbar!.onGameChange(game));
    await act(async () => { await mocks.toolbar!.onAnalyze(); });
    expect(mocks.analyze).not.toHaveBeenCalled();
    expect(mocks.toolbar!.analyzing).toBe(false);
    expect(node.textContent).toContain('Existing results');
    expect(node.textContent).toContain('Market refresh failed');
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ variant: 'destructive' }));

    const freshRaces = [{ raceId: 'race-1', horses: [] }];
    mocks.refresh.mockResolvedValueOnce(freshRaces);
    await act(async () => { await mocks.toolbar!.onAnalyze(); });
    expect(mocks.analyze.mock.calls[0][0]).toBe(freshRaces);
    expect(node.textContent).not.toContain('Market refresh failed');
  } finally { act(() => root.unmount()); }
});
