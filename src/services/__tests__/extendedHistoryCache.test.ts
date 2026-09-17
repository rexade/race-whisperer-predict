import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearExtendedRaceCache, fetchExtendedRaceData } from '../utils/extendedFallbackHandler';

const raceId = '2026-09-16_5_7';
const payload = { id: raceId, starts: [] };
beforeEach(() => {
  clearExtendedRaceCache();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(payload)));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('extended history cache', () => {
  it('reuses successful responses but expires them after five minutes', async () => {
    await fetchExtendedRaceData(raceId);
    await fetchExtendedRaceData(raceId);
    expect(fetch).toHaveBeenCalledTimes(1);
    vi.setSystemTime(Date.now() + 5 * 60 * 1000);
    vi.mocked(fetch).mockResolvedValue(Response.json(payload));
    await fetchExtendedRaceData(raceId);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not cache a transient failure for the rest of the session', async () => {
    vi.mocked(fetch).mockResolvedValue(new Response(null, { status: 503 }));
    expect(await fetchExtendedRaceData(raceId)).toBeNull();
    vi.mocked(fetch).mockResolvedValue(Response.json(payload));
    expect(await fetchExtendedRaceData(raceId)).toEqual(payload);
  });

  it('does not accept or cache a mismatched race payload', async () => {
    vi.mocked(fetch).mockImplementation(async () => Response.json({ id: 'wrong', starts: [] }));
    expect(await fetchExtendedRaceData(raceId)).toBeNull();
    vi.mocked(fetch).mockImplementation(async () => Response.json(payload));
    expect(await fetchExtendedRaceData(raceId)).toEqual(payload);
  });
});
