import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { assertHistoryIdentity, collectOutcomes, collectionCodeHashes, COLLECTION_CODE_FILES, inspectRawHistory, mapHistoryRequest } from '../collect-v86-history';
import type { HorseRawKmTime } from '../../src/services/types/kmTimeTypes';

const race = '2026-09-16_40_1';
const game = `V86_${race}`;
const route = (input: string) => mapHistoryRequest(input, new Set([game]), new Set([race]));

describe('immutable V86 history collection', () => {
  const historyDependencies = [
    'src/services/utils/mergeHistoricalRecords.ts',
    'src/services/utils/robustTimeConversion.ts',
    'src/services/utils/kmTimeNormalization.ts',
    'src/services/utils/kmTimeUtils.ts',
    'src/services/utils/timeConversion.ts',
    'src/services/modernKm/normalizationConstants.ts',
    'src/services/debugging/dataValidator.ts',
  ];

  it('fingerprints the actual merge, deduplication and historical normalization dependencies', () => {
    expect(COLLECTION_CODE_FILES).toEqual(expect.arrayContaining(historyDependencies));
    expect(new Set(COLLECTION_CODE_FILES).size).toBe(COLLECTION_CODE_FILES.length);
    expect(Object.keys(collectionCodeHashes())).toEqual([...COLLECTION_CODE_FILES]);
  });

  it.each(historyDependencies)('changes the resume fingerprint when only %s changes', dependency => {
    const before = collectionCodeHashes(() => 'unchanged source');
    const after = collectionCodeHashes(file => file === dependency ? 'changed source' : 'unchanged source');
    const fingerprint = (codeSha256: Record<string, string>) => createHash('sha256')
      .update(JSON.stringify({ codeSha256 })).digest('hex');

    expect(fingerprint(after)).not.toBe(fingerprint(before));
    expect(after[dependency]).not.toBe(before[dependency]);
    for (const file of COLLECTION_CODE_FILES.filter(file => file !== dependency)) {
      expect(after[file]).toBe(before[file]);
    }
  });

  it('maps only scoped ATG sources and history', () => {
    expect(route(`/api/atg/races/${race}/start/12`)).toMatchObject({ file: `history/${race}/start-12.json`, startNumber: 12 });
    expect(route(`https://www.atg.se/services/racinginfo/v1/api/races/${race}/extended`)).toMatchObject({ file: `extended/${race}.json` });
    expect(route(`/api/atg/games/${game}`)).toMatchObject({ file: `games/${game}.json` });
    for (const url of ['/api/analysis', `/api/atg/races/${race}/start/0`, '/api/atg/races/2026-09-15_40_1',
      `https://api.atg.se/v1/races/${race}/extended`, `/api/atg/races/${race}?mode=live`, `/api/atg/races/${race}/../other`]) {
      expect(() => route(url)).toThrow('Blocked source request');
    }
  });

  it('rejects same-day, future and undated processed histories', () => {
    const raw = { horseKey: 'h1', bestTime: { minutes: 1, seconds: 14, tenths: 5 },
      allTimes: [{ raceDate: '2026-09-01', valid: true }], lastRaceDate: '2026-09-01' } as HorseRawKmTime;
    expect(inspectRawHistory(raw, '2026-09-16')).toMatchObject({ usableRawTime: true, datedRecords: 1, status: 'prior_dated_history' });
    for (const raceDate of ['2026-09-16', '2026-10-01', 'unknown', '']) {
      expect(() => inspectRawHistory({ ...raw, allTimes: [{ ...raw.allTimes[0], raceDate }] }, '2026-09-16')).toThrow('strict pre-race cutoff');
    }
    expect(() => inspectRawHistory({ ...raw, gallopDates: ['2026-09-16'] }, '2026-09-16')).toThrow('strict pre-race cutoff');
    expect(inspectRawHistory(undefined, '2026-09-16')).toMatchObject({ usableRawTime: false, status: 'missing_history' });
    expect(inspectRawHistory({ ...raw, allTimes: [], usedInvalidTimeFallback: true }, '2026-09-16')).toMatchObject({ status: 'invalid_time_fallback', datedRecords: 0 });
    expect(inspectRawHistory({ ...raw, rawBestTime: { minutes: 0, seconds: 0, tenths: 0 } }, '2026-09-16')).toMatchObject({ usableRawTime: false });
    expect(inspectRawHistory({ ...raw, rawBestTime: { minutes: 1, seconds: NaN, tenths: 0 } }, '2026-09-16')).toMatchObject({ usableRawTime: false });
  });

  it('requires names for missing-ID histories and never falls back from an ID mismatch', () => {
    const source = { number: 6, horse: { name: 'Foreign Horse' } };
    expect(() => assertHistoryIdentity(source, { number: 6, horse: { name: 'foreign horse' } })).not.toThrow();
    expect(() => assertHistoryIdentity(source, { horse: { name: 'Other Horse' } })).toThrow('name mismatch');
    expect(() => assertHistoryIdentity(source, { horse: {} })).toThrow('name mismatch');
    expect(() => assertHistoryIdentity(source, { number: 7, horse: { name: 'Foreign Horse' } })).toThrow('start number mismatch');
    expect(() => assertHistoryIdentity({ ...source, horse: { id: 12, name: 'Foreign Horse' } }, { horse: { id: 13, name: 'Foreign Horse' } })).toThrow('ID mismatch');
  });

  it('retains unknown results and all dead-heat winners separately from feature inputs', () => {
    const source = { id: race, starts: [
      { number: 1, horse: { id: 101 }, result: { finalPosition: 1, odds: 200 } },
      { number: 2, horse: { id: 102 }, result: { finalPosition: 1 } },
      { number: 3, horse: { id: 103 }, result: { finalPosition: 20, kmTime: { code: 'g' } } },
      { number: 4, horse: { id: 104 } },
    ] };
    const outcomes = collectOutcomes(source, { pools: { V86: { result: { winners: [2, 1] } } } });
    expect(Object.keys(outcomes.actualResults)).toHaveLength(2);
    expect(outcomes.sidecar).toMatchObject({ winningNumbers: [2, 1], deadHeat: true, invalidWinningNumbers: false, settlementMatchesFinish: true });
    expect(outcomes.sidecar.starts[2]).toMatchObject({ position: 20, validPosition: false, rawResult: { finalPosition: 20 } });
    expect(outcomes.sidecar.starts[3]).toMatchObject({ position: null, validPosition: false, rawResult: null });
    expect(collectOutcomes(source, { pools: { V86: { result: { winners: [1, 1] } } } }).sidecar).toMatchObject({ invalidWinningNumbers: true, settlementMatchesFinish: false });
  });

  it('normalizes only explicitly known odds units and preserves their provenance', () => {
    const source = { id: race, starts: [
      { number: 1, horse: { id: 101 }, result: { finalPosition: 1, finalOdds: 3.97 } },
      { number: 2, horse: { id: 102 }, result: { finalPosition: 2, odds: 493 } },
      { number: 3, horse: { id: 103 }, result: { finalPosition: 3, odds: 321 } },
      { number: 4, horse: { id: 104 }, result: { finalPosition: 4 }, pools: { vinnare: { odds: 725 } } },
    ] };
    const gameRace = { pools: { V86: { result: { winners: [1] } } }, starts: [
      { number: 1, pools: { vinnare: { odds: 397 } } },
      { number: 2, pools: { vinnare: { odds: 493 } } },
    ] };
    const { actualResults, sidecar } = collectOutcomes(source, gameRace);
    expect(Object.values(actualResults).map(result => result.finalOdds)).toEqual([3.97, 4.93, undefined, 7.25]);
    expect(sidecar.starts[0].odds).toMatchObject({ value: 3.97, source: 'race.starts.result.finalOdds', rawValue: 3.97, rawUnit: 'decimal' });
    expect(sidecar.starts[1].odds).toMatchObject({ value: 4.93, source: 'game.races.starts.pools.vinnare.odds', rawValue: 493, rawUnit: 'hundredths', unverifiedResultOdds: 493 });
    expect(sidecar.starts[2].odds).toMatchObject({ value: null, source: null, unverifiedResultOdds: 321 });
  });

  it('preserves joint first place despite ordinal finishOrder and falls back for place zero', () => {
    const source = { id: race, starts: [
      { number: 1, horse: { id: 101 }, result: { place: 1, finishOrder: 2, finalOdds: 1.64 } },
      { number: 6, horse: { id: 106 }, result: { place: 1, finishOrder: 1, finalOdds: 2.54 } },
      { number: 7, horse: { id: 107 }, result: { place: 0, finishOrder: 3 } },
    ] };
    const { actualResults, sidecar } = collectOutcomes(source, { pools: { V86: { result: { winners: [1, 6] } } } });
    expect(Object.values(actualResults).map(result => result.position)).toEqual([1, 1, 3]);
    expect(sidecar).toMatchObject({ deadHeat: true, settlementMatchesFinish: true, finishWinners: [1, 6] });
    expect(sidecar.starts[0]).toMatchObject({ position: 1, positionSource: 'result.place', rawResult: { finishOrder: 2 } });
    expect(sidecar.starts[2]).toMatchObject({ position: 3, positionSource: 'result.finishOrder' });
  });
});
