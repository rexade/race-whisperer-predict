// @vitest-environment node
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dateRange, V86SourceStore } from '../fetch-v86-source';

const BASE = 'https://www.atg.se/services/racinginfo/v1/api';
const endpoint = 'calendar/day/2026-09-16';
const relativeFile = 'calendar/2026-09-16.json';
const data = { date: '2026-09-16', games: { V86: [] } };
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

function capture(value: unknown = data) {
  return {
    url: `${BASE}/${endpoint}`,
    fetchedAt: '2026-09-17T06:00:00.000Z',
    receivedAt: '2026-09-17T06:00:01.000Z',
    status: 200,
    sha256: digest(value),
    data: value,
  };
}

describe('V86 collection date range', () => {
  it('includes both endpoints of the requested 365-day year', () => {
    const dates = dateRange('2025-09-17', '2026-09-16');
    expect(dates).toHaveLength(365);
    expect(dates[0]).toBe('2025-09-17');
    expect(dates.at(-1)).toBe('2026-09-16');
    expect(new Set(dates).size).toBe(dates.length);
    for (let index = 1; index < dates.length; index++) {
      expect(Date.parse(dates[index]) - Date.parse(dates[index - 1])).toBe(86_400_000);
    }
  });

  it('handles leap days and a one-day range', () => {
    expect(dateRange('2024-02-28', '2024-03-01')).toEqual(['2024-02-28', '2024-02-29', '2024-03-01']);
    expect(dateRange('2026-09-16', '2026-09-16')).toEqual(['2026-09-16']);
  });

  it('keeps consecutive UTC dates across both Stockholm DST changes', () => {
    expect(dateRange('2026-03-28', '2026-03-30')).toEqual(['2026-03-28', '2026-03-29', '2026-03-30']);
    expect(dateRange('2026-10-24', '2026-10-26')).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
  });

  it.each(['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-09-00', '2026-9-16', '2026-09-16T00:00:00Z', ''])(
    'rejects invalid or non-canonical date %j in either endpoint', invalid => {
      expect(() => dateRange(invalid, '2026-09-16')).toThrow('Invalid date');
      expect(() => dateRange('2026-09-16', invalid)).toThrow('Invalid date');
    });

  it('rejects reversed and excessive ranges without truncating', () => {
    expect(() => dateRange('2026-09-17', '2026-09-16')).toThrow('ordered range');
    expect(dateRange('2025-01-01', '2026-01-02')).toHaveLength(367);
    expect(() => dateRange('2025-01-01', '2026-01-03')).toThrow('at most 367 days');
  });
});

describe('V86 immutable source captures', () => {
  let root: string;
  let file: string;
  let fetcher: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'race-whisperer-v86-source-'));
    file = path.join(root, relativeFile);
    fetcher = vi.fn<typeof fetch>();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-17T06:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    const resolved = fs.realpathSync(root);
    expect(path.dirname(resolved)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(resolved)).toMatch(/^race-whisperer-v86-source-/);
    fs.rmSync(resolved, { recursive: true, force: true });
  });

  function seed(value: unknown) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
    return fs.readFileSync(file, 'utf8');
  }

  it('returns a verified cache entry without network calls or rewriting it', async () => {
    const saved = capture();
    const bytes = seed(saved);
    const store = new V86SourceStore(root, 0, fetcher);

    expect(await store.get(endpoint, relativeFile)).toEqual(saved);
    expect(fetcher).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
  });

  it.each([
    ['URL', () => ({ ...capture(), url: `${BASE}/calendar/day/2026-09-15` })],
    ['HTTP status', () => ({ ...capture(), status: 500 })],
    ['payload hash', () => ({ ...capture(), data: { ...data, date: '2026-09-15' } })],
    ['missing hash', () => ({ ...capture(), sha256: undefined })],
  ] as const)('rejects a cached %s mismatch without fetching or overwriting', async (_name, makeCapture) => {
    const bytes = seed(makeCapture());
    const store = new V86SourceStore(root, 0, fetcher);

    await expect(store.get(endpoint, relativeFile)).rejects.toThrow('Invalid immutable capture');
    expect(fetcher).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe(bytes);
  });

  it('does not repair an unreadable existing capture by overwriting it', async () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '{invalid-json', { flag: 'wx' });
    const store = new V86SourceStore(root, 0, fetcher);

    await expect(store.get(endpoint, relativeFile)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(fs.readFileSync(file, 'utf8')).toBe('{invalid-json');
  });

  it('uses the injected fetcher and stores timestamped, hashed JSON in a new directory', async () => {
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify(data), { status: 200 }));
    const store = new V86SourceStore(root, 150, fetcher);
    const pending = store.get(endpoint, relativeFile);
    await vi.runAllTimersAsync();
    const saved = await pending;

    expect(fetcher).toHaveBeenCalledExactlyOnceWith(`${BASE}/${endpoint}`, {
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
      signal: expect.any(AbortSignal),
    });
    expect(saved).toMatchObject({ url: `${BASE}/${endpoint}`, status: 200, sha256: digest(data), data });
    expect(Date.parse(saved.receivedAt)).toBeGreaterThanOrEqual(Date.parse(saved.fetchedAt));
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(saved);
    expect(await store.get(endpoint, relativeFile)).toEqual(saved);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('retries transient failures and persists only the successful response', async () => {
    fetcher.mockRejectedValueOnce(new Error('temporary connection failure'))
      .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(data), { status: 200 }));
    const store = new V86SourceStore(root, 0, fetcher);
    const pending = store.get(endpoint, relativeFile);
    await vi.runAllTimersAsync();
    const saved = await pending;

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(saved.status).toBe(200);
    expect(saved.data).toEqual(data);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(saved);
  });

  it('stops after three failed requests and leaves no capture', async () => {
    fetcher.mockImplementation(async () => new Response('unavailable', { status: 503 }));
    const store = new V86SourceStore(root, 0, fetcher);
    const rejected = expect(store.get(endpoint, relativeFile)).rejects.toThrow(`${endpoint}: Error: HTTP 503`);
    await vi.runAllTimersAsync();
    await rejected;

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('does not save malformed JSON from otherwise successful responses', async () => {
    fetcher.mockImplementation(async () => new Response('{invalid-json', { status: 200 }));
    const store = new V86SourceStore(root, 0, fetcher);
    const rejected = expect(store.get(endpoint, relativeFile)).rejects.toThrow(endpoint);
    await vi.runAllTimersAsync();
    await rejected;

    expect(fetcher).toHaveBeenCalledTimes(3);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('rejects a non-200 successful status that could not be resumed', async () => {
    fetcher.mockImplementation(async () => new Response(JSON.stringify(data), { status: 201 }));
    const store = new V86SourceStore(root, 0, fetcher);
    const rejected = expect(store.get(endpoint, relativeFile)).rejects.toThrow('HTTP 201');
    await vi.runAllTimersAsync();
    await rejected;
    expect(fs.existsSync(file)).toBe(false);
  });

  it('never overwrites a capture created while its request was in flight', async () => {
    const existing = capture({ ...data, preserved: true });
    let existingBytes: string;
    fetcher.mockImplementation(async () => {
      if (!fs.existsSync(file)) existingBytes = seed(existing);
      return new Response(JSON.stringify(data), { status: 200 });
    });
    const store = new V86SourceStore(root, 0, fetcher);
    const rejected = expect(store.get(endpoint, relativeFile)).rejects.toThrow('EEXIST');
    await vi.runAllTimersAsync();
    await rejected;

    expect(fs.readFileSync(file, 'utf8')).toBe(existingBytes!);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(existing);
  });
});
