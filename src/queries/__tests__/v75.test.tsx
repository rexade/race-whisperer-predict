// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchRaceDataForGame } from '@/services/v75CalendarApi';
import { useRaceData } from '../v75';

vi.mock('@/services/v75CalendarApi', () => ({ fetchRaceDataForGame: vi.fn(), fetchGamesForDate: vi.fn() }));
afterEach(() => vi.resetAllMocks());

it('refreshes even a fresh query and publishes the returned snapshot to the same cache', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const game = { gameId: 'game-1', raceIds: ['race-1'], startTime: '', jackpotAmount: 0, track: 'Solvalla' };
  const key = ['raceData', 'V75', '2026-09-17', 'game-1'];
  const previous = [{ raceId: 'race-1', horses: [{ liveOdds: 4, scratched: false }] }] as never;
  const fresh = [{ raceId: 'race-1', horses: [{ liveOdds: 2, scratched: true }] }] as never;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(key, previous);
  vi.mocked(fetchRaceDataForGame).mockResolvedValue(fresh);
  let subject!: ReturnType<typeof useRaceData>;
  function Probe() { subject = useRaceData('2026-09-17', game, 'V75'); return null; }
  const root = createRoot(document.createElement('div'));
  await act(async () => { root.render(<QueryClientProvider client={client}><Probe /></QueryClientProvider>); });
  try {
    expect(subject.data).toEqual(previous);
    expect(fetchRaceDataForGame).not.toHaveBeenCalled();
    let result: unknown;
    await act(async () => { result = await subject.refreshForAnalysis(); });
    expect(fetchRaceDataForGame).toHaveBeenCalledWith('2026-09-17', game, 'V75', {
      forceRefresh: true, requireGameData: true,
    });
    expect(result).toEqual(fresh);
    expect(client.getQueryData(key)).toEqual(fresh);

    vi.mocked(fetchRaceDataForGame).mockRejectedValueOnce(new Error('Market refresh failed'));
    await act(async () => { await expect(subject.refreshForAnalysis()).rejects.toThrow('Market refresh failed'); });
    expect(client.getQueryData(key)).toEqual(fresh);
  } finally {
    act(() => root.unmount());
    client.clear();
  }
});
