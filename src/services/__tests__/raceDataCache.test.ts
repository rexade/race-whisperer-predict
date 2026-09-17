import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearRaceCache, fetchRaceById } from '../raceDataCache';

describe('race input refresh', () => {
  beforeEach(() => {
    clearRaceCache();
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => vi.unstubAllGlobals());

  it('bypasses a still-fresh cache and replaces it with current scratches and equipment', async () => {
    const previous = { starts: [{ number: 1, scratched: false, shoes: { front: true } }] };
    const current = { starts: [{ number: 1, scratched: true, shoes: { front: false } }] };
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: true, json: async () => previous } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => current } as Response);

    expect(await fetchRaceById('race-1')).toEqual(previous);
    expect(await fetchRaceById('race-1')).toEqual(previous);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(await fetchRaceById('race-1', { forceRefresh: true })).toEqual(current);
    expect(fetch).toHaveBeenLastCalledWith('/api/atg/races/race-1', { cache: 'no-store' });
    expect(await fetchRaceById('race-1')).toEqual(current);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('rejects a failed explicit refresh instead of returning the cached race', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ id: 'race-1' }) } as Response)
      .mockResolvedValueOnce({ ok: false, statusText: 'Unavailable' } as Response);
    await fetchRaceById('race-1');
    await expect(fetchRaceById('race-1', { forceRefresh: true })).rejects.toThrow('Unavailable');
  });
});
