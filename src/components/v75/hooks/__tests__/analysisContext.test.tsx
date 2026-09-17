// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useV75Analysis } from '../useV75Analysis';

const mocks = vi.hoisted(() => ({ worker: vi.fn(), toast: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('../useV75DataValidation', () => ({ useV75DataValidation: () => ({ validateAndFixRaces: async (races: unknown) => races }) }));
vi.mock('../useV75Cache', () => ({ useV75Cache: () => ({ getOrCalculateRawTimes: async () => ({ rawKmTimes: [], wasFromCache: true }) }) }));
vi.mock('../useAnalysisWorker', () => ({ useAnalysisWorker: () => ({ start: vi.fn(), stop: vi.fn(), run: mocks.worker }) }));
vi.mock('@/services/v75CacheService', () => ({ V75CacheService: { storeRaceAnalysis: async () => {} } }));
vi.mock('../../services/raceScoreCalculator', () => ({ RaceScoreCalculator: { prepareAnalysisData: () => [] } }));
vi.mock('@/services/calibration/driverRatingService', () => ({ getDriverRatingsSnapshot: () => ({}), primeDriverRatingsIfMissing: async () => {} }));
vi.mock('@/lib/logger', () => ({ log: { error: vi.fn(), warn: vi.fn() } }));
vi.mock('../useV75ResultsProcessor', async () => {
  const { useState } = await import('react');
  return { useV75ResultsProcessor: () => {
    const [v75Results, setV75Results] = useState([]);
    return { v75Results, setV75Results, reanalyzeWithNewWeights: vi.fn() };
  } };
});

it('keeps old result context on failed reanalysis and unlocks the analyze action', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let subject!: ReturnType<typeof useV75Analysis>;
  function Probe() { subject = useV75Analysis(); return null; }
  const node = document.createElement('div');
  const root = createRoot(node);
  act(() => root.render(<Probe />));
  try {
    mocks.worker.mockResolvedValueOnce({ raceResult: { raceId: 'old', raceNumber: 1, horses: [], analysisComplete: true } });
    await act(async () => { await subject.runAnalysis([{ raceId: 'old', raceNumber: 1 }] as never, '2026-09-12', 'old-game', {} as never, undefined, 'V85'); });
    expect(subject.analysisGameType).toBe('V85');
    expect(subject.analysisDate).toBe('2026-09-12');
    let fail!: (error: Error) => void;
    mocks.worker.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    let pending!: Promise<void>;
    await act(async () => { pending = subject.runAnalysis([{ raceId: 'new', raceNumber: 1 }] as never, '2026-09-16', 'new-game', {} as never, undefined, 'V86'); });
    expect(subject.analysisGameType).toBe('V85');
    expect(subject.analysisDate).toBe('2026-09-12');
    await act(async () => { fail(new Error('Source unavailable')); await pending; });
    expect(subject.analysisGameType).toBe('V85');
    expect(subject.analysisDate).toBe('2026-09-12');
    expect(subject.loading).toBe(false);
    expect(subject.error).toContain('Source unavailable');
  } finally { act(() => root.unmount()); }
});
