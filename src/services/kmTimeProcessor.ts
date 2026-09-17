import { ATGStartInfo } from './atgApi';
import { HorseRawKmTime } from './types/kmTimeTypes';
import { processHorseKmTimes } from './horseProcessing';
import { fetchHorseHistoricalData, processHistoricalRecords, ATGHistoricalRecord, type CutoffMode } from './atgHistoricalApi';
import { DataValidator } from './debugging/dataValidator';
import { collectHorseRecordCandidates, distanceCategoryToMeters, getSourceConfidenceMultiplier, isAggregateRecordSource } from './utils/recordsFallback';
import { toSeconds, secondsToKmParts } from './utils/robustTimeConversion';
import { fetchExtendedRaceData, extractRecordsFromExtended, logExtendedFallbackUsage, getExtendedConfidenceMultiplier } from './utils/extendedFallbackHandler';
import { isZeroTime } from './utils/kmTimeUtils';
import { makeHorseKey } from './horseIdentity';
import { log } from '@/lib/logger';
import { mergeHistoricalRecords } from './utils/mergeHistoricalRecords';

function sameHistoryHorse(expected: { id?: number; name?: string }, actual?: { id?: number; name?: string }): boolean {
  if (!actual) return false;
  if ((expected.id ?? 0) > 0 && (actual.id ?? 0) > 0) return expected.id === actual.id;
  const name = (value?: string) => value?.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('sv');
  return !!name(expected.name) && name(expected.name) === name(actual.name);
}

export const calculateRawKmTimesForRaceWithId = async (
  raceId: string,
  starts: ATGStartInfo[],
  progressCallback?: (current: number, total: number) => void,
  /** ISO date of the race — passed to processHistoricalRecords to prevent data leakage
   *  in calibration (only records strictly before this date are used). */
  raceDateCutoff?: string,
  /** Whether `raceDateCutoff` is a past race being replayed ('historical', the safe
   *  default) or an upcoming race being predicted ('live'). Governs whether undated
   *  aggregate snapshots may be used at all — see CutoffMode. */
  cutoffMode: CutoffMode = 'historical'
): Promise<HorseRawKmTime[]> => {
  const rawKmTimes: HorseRawKmTime[] = [];

  log.debug(`Calculating RAW KM times for race ${raceId} with ${starts.length} horses`);

  // Both endpoints carry real past starts. Fetch the shared channel once per field.
  let extendedRaceData: Awaited<ReturnType<typeof fetchExtendedRaceData>> = null;
  if (starts.length) {
    try { extendedRaceData = await fetchExtendedRaceData(raceId); }
    catch (error) { log.warn(`[KmTimeProcessor] Extended history unavailable for ${raceId}`, error); }
  }
  const extendedIdentity = (extendedRaceData as any)?.id ?? (extendedRaceData as any)?.raceId;
  if (extendedRaceData && (!Array.isArray(extendedRaceData.starts)
    || (extendedIdentity != null && extendedIdentity !== raceId))) {
    log.warn(`[KmTimeProcessor] Rejected extended race identity mismatch for ${raceId}`);
    extendedRaceData = null;
  }

  for (let i = 0; i < starts.length; i++) {
    const start = starts[i];
    const startNumber = start.number ?? start.postPosition ?? 0;
    const postPosition = start.postPosition ?? startNumber;
    const extendedMatches = extendedRaceData?.starts?.filter(candidate =>
      (candidate.number != null ? candidate.number === startNumber
        : start.horse?.id > 0 && candidate.horse?.id === start.horse.id)
      && sameHistoryHorse(start.horse, candidate.horse)) ?? [];
    const extendedHorse = extendedMatches.length === 1 ? extendedMatches[0].horse : undefined;
    progressCallback?.(i + 1, starts.length);

    try {
      const horseName = start.horse?.name || 'Unknown';
      const horseId = start.horse?.id ?? 0;
      const horseKey = start.horseKey ?? makeHorseKey(raceId, horseId, startNumber);

      // ATG's /start/{n} endpoint and synthetic identity use the program number.
      // The gate/post position remains separate for downstream normalization.
      // downstream matching is by horseKey so null-id foreign horses do not collide.
      // No data leaks between horses as long as start numbers are unique per race.

      log.debug(`Processing horse ${i + 1}/${starts.length}: ${horseName} (ID: ${horseId})`);

      log.debug(`[KmTimeProcessor] Fetching historical data for ${horseName}...`);
      let historicalData: Awaited<ReturnType<typeof fetchHorseHistoricalData>> | null = null;
      try {
        historicalData = await fetchHorseHistoricalData(raceId, startNumber);
      } catch (error) {
        log.warn(`[KmTimeProcessor] Detail history unavailable for ${horseName}; trying the existing extended fallback`, error);
      }
      if (historicalData && (!sameHistoryHorse(start.horse, historicalData.horse)
        || ((historicalData as any).raceId != null && (historicalData as any).raceId !== raceId)
        || ((historicalData as any).startNumber != null && (historicalData as any).startNumber !== startNumber))) {
        log.warn(`[KmTimeProcessor] Rejected detail history identity mismatch for ${horseName}`);
        historicalData = null;
      }

      log.debug(`[KmTimeProcessor] Historical data fetch result for ${horseName}:`, {
        hasData: !!historicalData,
        hasHorse: !!historicalData?.horse,
        hasResults: !!historicalData?.horse?.results,
        hasRecords: !!historicalData?.horse?.results?.records,
        recordsCount: historicalData?.horse?.results?.records?.length || 0
      });

      // Real dated starts from both channels precede aggregate emergency fallbacks.
      const collected = collectHorseRecordCandidates(historicalData?.horse);
      const primaryRecords = historicalData?.horse?.results?.records ?? [];
      const extendedRecords = extendedHorse?.results?.records ?? [];
      const emergencyRecords = collected.records.filter(record => record.meta?.source !== 'results');
      let records = mergeHistoricalRecords(primaryRecords, extendedRecords);
      const invalidCandidates: Array<{ normalizedTime: { minutes: number; seconds: number; tenths: number }; dropReason?: string; source?: string; extended?: boolean }> = [];
      let usingStatisticsFallback = false;
      let usingExtendedFallback = false;
      let perHorseWarning: { type: 'invalid-record'; message: string; reason: string } | undefined;
      let pendingConfidenceOverride: number | undefined;

      if (collected.counts.total > 0) {
        log.debug(`[KmTimeProcessor] Candidate records for ${horseName}: primaryResults=${primaryRecords.length}, emergencyStats=${collected.counts.statistics}, bestRecord=${collected.counts.bestRecord}`);
      }

      // Undated extended records remain emergency-only, never mixed into real history.
      if (records.length === 0 && emergencyRecords.length === 0 && extendedHorse) {
        const fallbackRecords = extractRecordsFromExtended(extendedHorse, true);
        if (fallbackRecords.length > 0) {
          records = fallbackRecords as ATGHistoricalRecord[];
          usingExtendedFallback = true;
          usingStatisticsFallback = true;
          logExtendedFallbackUsage(horseId, horseName, fallbackRecords);
        }
      }

      // ❺ If still nothing after ALL fallbacks, mark zero and continue
      if ((!records || records.length === 0) && emergencyRecords.length === 0) {
        log.debug(`[KmTimeProcessor] NO HISTORICAL DATA - Horse ${horseName} (Post ${postPosition})`);
        log.debug(`[KmTimeProcessor] Data check: historicalData=${!!historicalData}, horse=${!!historicalData?.horse}, results=${!!historicalData?.horse?.results}, records=${!!historicalData?.horse?.results?.records}`);
        log.debug(`[KmTimeProcessor] Records length: ${historicalData?.horse?.results?.records?.length || 0}`);
        log.debug(`[KmTimeProcessor] Statistics fallback attempted: ${emergencyRecords.length > 0 ? 'available' : 'none'}`);
        log.debug(`[KmTimeProcessor] Extended history checked: yes`);
        log.debug(`[KmTimeProcessor] This horse will get zero time and be excluded from analysis`);

        rawKmTimes.push({
          horseKey,
          horseId,
          horseName: start.horse.name,
          allTimes: [],
          bestTime: { minutes: 0, seconds: 0, tenths: 0 },
          bestRecordTime: { minutes: 0, seconds: 0, tenths: 0 },
          validTimesCount: 0
        });
        continue;
      }

      const dataSourceLabel = usingExtendedFallback ? '(from extended API)' : usingStatisticsFallback ? '(from emergency fallback)' : '';
      log.debug(`[KmTimeProcessor] Historical data found for ${horseName}: ${records.length} records ${dataSourceLabel}`);

      // Validate historical records
      let rawRecords = records;
      const validationResults = rawRecords.map((record, index) =>
        DataValidator.validateHistoricalRecord(record, index)
      );
      DataValidator.logValidationResults(validationResults, `${horseName} Historical Records`);

      let processingResult = processHistoricalRecords(records, horseName, raceDateCutoff, cutoffMode);
      let validRecords = processingResult.records;

      // Collect invalid candidates from processing
      invalidCandidates.push(...processingResult.invalidCandidates);

      if (validRecords.length === 0 && !usingExtendedFallback && emergencyRecords.length > 0) {
        log.debug(`[KmTimeProcessor] No usable detail result records for ${horseName}; trying emergency statistics/record fallback (${emergencyRecords.length} candidates)`);
        usingStatisticsFallback = true;
        records = emergencyRecords as ATGHistoricalRecord[];
        rawRecords = records;
        const fallbackValidationResults = rawRecords.map((record, index) =>
          DataValidator.validateHistoricalRecord(record, index)
        );
        DataValidator.logValidationResults(fallbackValidationResults, `${horseName} Emergency Fallback Records`);
        processingResult = processHistoricalRecords(records, horseName, raceDateCutoff, cutoffMode);
        validRecords = processingResult.records;
        invalidCandidates.push(...processingResult.invalidCandidates);
      }

      if (validRecords.length === 0 && !usingExtendedFallback && extendedHorse && extendedRecords.length === 0) {
        const fallbackRecords = extractRecordsFromExtended(extendedHorse, true);
        if (fallbackRecords.length > 0) {
          usingExtendedFallback = true;
          usingStatisticsFallback = true;
          records = fallbackRecords as ATGHistoricalRecord[];
          rawRecords = records;
          processingResult = processHistoricalRecords(records, horseName, raceDateCutoff, cutoffMode);
          validRecords = processingResult.records;
          invalidCandidates.push(...processingResult.invalidCandidates);
          logExtendedFallbackUsage(horseId, horseName, fallbackRecords);
        }
      }

      // ❹ INVALID-TIME fallback: Use fastest dropped-but-timed record
      const fallbackEligibleInvalidCandidates = invalidCandidates.filter(candidate =>
        candidate.dropReason !== 'future-or-same-day'
        && candidate.dropReason !== 'no-date'
        && !candidate.dropReason?.startsWith('outside-')
      );
      if (validRecords.length === 0 && fallbackEligibleInvalidCandidates.length > 0) {
        // Pick fastest invalid candidate
        fallbackEligibleInvalidCandidates.sort((a, b) =>
          toSeconds(a.normalizedTime.minutes, a.normalizedTime.seconds, a.normalizedTime.tenths ?? 0)
          - toSeconds(b.normalizedTime.minutes, b.normalizedTime.seconds, b.normalizedTime.tenths ?? 0)
        );

        const bestInvalid = fallbackEligibleInvalidCandidates[0];
        const invalidSec = toSeconds(
          bestInvalid.normalizedTime.minutes,
          bestInvalid.normalizedTime.seconds,
          bestInvalid.normalizedTime.tenths ?? 0
        );

        // Optional: Add conservative penalty (+0.5s) for questionable data
        const penalizedSec = invalidSec + 0.5;

        log.warn(`[INVALID-TIME FALLBACK] Using fastest invalid record for ${horseName}: `
          + `${bestInvalid.normalizedTime.minutes}:${bestInvalid.normalizedTime.seconds.toString().padStart(2, '0')}.`
          + `${bestInvalid.normalizedTime.tenths} +0.5s penalty (reason: ${bestInvalid.dropReason ?? 'unknown'})`);

        const bestTime = secondsToKmParts(penalizedSec);
        const bestRecordTime = { ...bestTime };

        // Mark provenance + confidence. invalidCandidates is pooled across the primary,
        // emergency-statistics and extended passes, so the fastest one may actually be a
        // primary detail ('results') time that was merely dropped — not a statistics or
        // extended fallback. Derive the flags from the chosen candidate's own source
        // instead of assuming statistics.
        const invalidIsExtended = bestInvalid.extended === true
          || bestInvalid.source === 'extended' || bestInvalid.source === 'extended-last'
          || bestInvalid.source?.startsWith('extended-') === true;
        const invalidIsResults = !bestInvalid.source || bestInvalid.source === 'results';
        const invalidUsedStatistics = isAggregateRecordSource(bestInvalid.source)
          || (!invalidIsExtended && !invalidIsResults);
        usingStatisticsFallback = invalidUsedStatistics;
        const WARNING_CONFIDENCE = 0.4;
        const warningMessage = bestInvalid.dropReason
          ? `Used invalid record (${bestInvalid.dropReason}); prediction may be unreliable`
          : `Used invalid record; prediction may be unreliable`;

        perHorseWarning = {
          type: 'invalid-record',
          message: warningMessage,
          reason: bestInvalid.dropReason ?? 'invalid',
        };

        pendingConfidenceOverride = WARNING_CONFIDENCE;

        rawKmTimes.push({
          horseKey,
          horseId,
          horseName: start.horse.name,
          allTimes: [],
          bestTime,
          bestRecordTime,
          validTimesCount: 0,
          usedStatisticsFallback: invalidUsedStatistics,
          usedExtendedFallback: invalidIsExtended,
          usedInvalidTimeFallback: true,
          warning: perHorseWarning,
          confidenceMultiplier: WARNING_CONFIDENCE
        });
        continue;
      }

      // ❺ EXTENDED single-record fallback: the all-time record has no event date to
      // validate, so it cannot be proven to precede a past race. Usable when predicting
      // forward, where nothing after the cutoff has happened yet.
      const allTimeRecordIsUsable = !raceDateCutoff || cutoffMode === 'live';
      if (validRecords.length === 0 && !fallbackEligibleInvalidCandidates.length && allTimeRecordIsUsable) {
        if (extendedHorse) {
          const rt = extendedHorse?.record?.time;

          if (rt
            && Number.isFinite(rt.minutes)
            && Number.isFinite(rt.seconds)
            && Number.isFinite(rt.tenths)
            && !isZeroTime(rt)) {  // Reject 0:00.0 as "no time"

            // Optional: Add conservative penalty (+0.5s) for questionable data
            const sec = toSeconds(rt.minutes, rt.seconds, rt.tenths ?? 0) + 0.5;
            const bestTime = secondsToKmParts(sec);
            const bestRecordTime = { ...bestTime };
            const CONF = 0.5;

            log.warn(`[EXTENDED SINGLE RECORD] Using horse.record.time for ${horseName}: `
              + `${bestTime.minutes}:${bestTime.seconds.toString().padStart(2, '0')}.${bestTime.tenths} (+0.5s penalty)`);

            rawKmTimes.push({
              horseKey,
              horseId,
              horseName: start.horse.name,
              allTimes: [],
              bestTime,
              bestRecordTime,
              validTimesCount: 0,
              usedStatisticsFallback: true,
              usedExtendedFallback: true,
              usedInvalidTimeFallback: false,
              warning: {
                type: 'invalid-record',
                message: 'Used single best record from extended; prediction may be unreliable',
                reason: 'extended-single',
              },
              confidenceMultiplier: CONF,
            });

            continue;
          }
        }
      }

      usingExtendedFallback = validRecords.some(record => (record as any).meta?.extended === true);
      usingStatisticsFallback = validRecords.some(record => isAggregateRecordSource((record as any).meta?.source));
      // Confidence depends on selected records, not unused or duplicate candidates.
      const sourceConfidenceMultiplier = getSourceConfidenceMultiplier(validRecords as any);
      const extendedConfidenceMultiplier = getExtendedConfidenceMultiplier(validRecords as any);
      const baseConfidence = Math.min(sourceConfidenceMultiplier, extendedConfidenceMultiplier || 1);

      const combinedConfidence = pendingConfidenceOverride !== undefined
        ? Math.min(baseConfidence, pendingConfidenceOverride)
        : baseConfidence;

      const metadata = {
        ...processingResult.metadata,
        usingStatisticsFallback,
        dataSource: usingStatisticsFallback ? 'fallback' as const : processingResult.metadata.dataSource,
        confidenceMultiplier: combinedConfidence
      };

      log.debug(`[KmTimeProcessor] Historical records processing for ${horseName}:`);
      log.debug(`   - Raw records from API: ${rawRecords.length}`);
      log.debug(`   - Valid records after filtering: ${validRecords.length}`);
      log.debug(`   - Filtered out: ${rawRecords.length - validRecords.length}`);
      log.debug(`   - Data source: ${metadata.dataSource.toUpperCase()}`);
      if (usingStatisticsFallback) {
        log.debug(`   STATISTICS FALLBACK: Using statistics.records data (limited race details)`);
      }
      if (usingExtendedFallback) {
        log.debug(`   EXTENDED API FALLBACK: Using extended race endpoint data (confidence: ${extendedConfidenceMultiplier})`);
      }
      if (metadata.usedFallback) {
        log.debug(`   TIME WINDOW FALLBACK: Using historical data (${metadata.oldestRecordDate} to ${metadata.newestRecordDate})`);
      }

      const historicalRaces = validRecords.map(record => ({
        raceId: record.race.id,
        raceNumber: (record.race as any).number as number | undefined,
        date: record.date,
        distance: record.start?.distance ?? distanceCategoryToMeters((record as any).meta?.distance) ?? 2140,
        startMethod: record.race?.startMethod ?? (record as any).meta?.startMethod ?? 'auto',
        track: record.track?.name ?? 'Unknown',
        kmTime: record.kmTime as { minutes: number; seconds: number; tenths: number },
        finishOrder: parseInt(record.place ?? '0', 10) || 0,
        postPosition: record.start?.postPosition,
        galloped: record.galloped || false,
        disqualified: record.disqualified || false,
        meta: (record as any).meta,
      }));

      log.debug(`[KmTimeProcessor] Sending ${historicalRaces.length} historical races to processHorseKmTimes for ${horseName}`);

      const horseRawKmTime = await processHorseKmTimes(
        horseId,
        start.horse.name,
        historicalRaces,
        metadata
      );
      horseRawKmTime.horseKey = horseKey;
      horseRawKmTime.usedStatisticsFallback = usingStatisticsFallback;
      horseRawKmTime.usedExtendedFallback = usingExtendedFallback;

      // processHorseKmTimes receives validRecords with galloped races removed.
      // Recompute gallop and last-race fields from the raw records so recent
      // gallops still count for reliability and layoff calculations.
      {
        const upperBound = raceDateCutoff ? new Date(raceDateCutoff).getTime() : Infinity;
        const sortedAllRecords = [...(records as ATGHistoricalRecord[])]
          .filter(r => r.date && new Date(r.date).getTime() < upperBound)
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        const recentTenRaw = sortedAllRecords.slice(0, 10);
        const gallopedRaw = recentTenRaw.filter(r => r.galloped === true);
        horseRawKmTime.gallopCount = gallopedRaw.length;
        horseRawKmTime.gallopDates = gallopedRaw.map(r => r.date).filter(Boolean) as string[];
        horseRawKmTime.gallopRate = recentTenRaw.length > 0 ? horseRawKmTime.gallopCount / recentTenRaw.length : 0;
        if (sortedAllRecords[0]?.date) horseRawKmTime.lastRaceDate = sortedAllRecords[0].date;
      }

      // Build data source chain for transparency (Part 4)
      const chainParts: string[] = [];
      const primaryCount = historicalData?.horse?.results?.records?.length ?? 0;
      chainParts.push(`records(${primaryCount})`);
      chainParts.push(`extended(${extendedRecords.length})`);
      if (usingStatisticsFallback) chainParts.push('stats→used');
      else if (validRecords.length) chainParts.push('results→used');
      horseRawKmTime.dataSourceChain = chainParts.join('→');

      log.debug(`[KmTimeProcessor] processHorseKmTimes result for ${horseName}:`, {
        validTimesCount: horseRawKmTime.validTimesCount,
        bestTime: horseRawKmTime.bestTime,
        allTimesLength: horseRawKmTime.allTimes.length
      });

      rawKmTimes.push(horseRawKmTime);

      const calculatedTimeStr = `${horseRawKmTime.bestTime.minutes}:${horseRawKmTime.bestTime.seconds.toString().padStart(2, '0')}.${horseRawKmTime.bestTime.tenths}`;
      log.debug(`[KmTimeProcessor] RAW KM time calculated for ${horseName}: ${calculatedTimeStr} (from ${horseRawKmTime.validTimesCount} valid times)`);

    } catch (error) {
      const horseName = start.horse?.name || 'Unknown';
      const horseId = start.horse?.id ?? 0;
      const horseKey = start.horseKey ?? makeHorseKey(raceId, horseId, startNumber);

      log.warn(`[KmTimeProcessor] PROCESSING ERROR - Horse ${horseName} (Post ${postPosition}):`, error);
      log.debug(`[KmTimeProcessor] Error type: ${error.name}`);
      log.debug(`[KmTimeProcessor] Error message: ${error.message}`);

      rawKmTimes.push({
        horseKey,
        horseId,
        horseName: start.horse.name,
        allTimes: [],
        bestTime: { minutes: 0, seconds: 0, tenths: 0 },
        bestRecordTime: { minutes: 0, seconds: 0, tenths: 0 },
        validTimesCount: 0
      });
    }
  }

  // Sort by RAW KM time (best first) with tie-breakers
  rawKmTimes.sort((a, b) => {
    const aSeconds = toSeconds(a.bestTime.minutes, a.bestTime.seconds, a.bestTime.tenths ?? 0);
    const bSeconds = toSeconds(b.bestTime.minutes, b.bestTime.seconds, b.bestTime.tenths ?? 0);

    if (aSeconds === 0 && bSeconds === 0) return 0;
    if (aSeconds === 0) return 1;
    if (bSeconds === 0) return -1;

    // Primary sort: by time (with small epsilon for float comparison)
    if (Math.abs(aSeconds - bSeconds) > 0.01) {
      return aSeconds - bSeconds;
    }

    // Tie-breaker #1: prefer results over statistics fallback
    const aUsesStats = a.usedStatisticsFallback ?? false;
    const bUsesStats = b.usedStatisticsFallback ?? false;
    if (aUsesStats !== bUsesStats) {
      return aUsesStats ? 1 : -1; // Results come first
    }

    // Tie-breaker #2: prefer newer data (when both use results)
    if (!aUsesStats && !bUsesStats && a.newestRecordDate && b.newestRecordDate) {
      const aDate = new Date(a.newestRecordDate).getTime();
      const bDate = new Date(b.newestRecordDate).getTime();
      if (aDate !== bDate) {
        return bDate - aDate; // Newer first
      }
    }

    return 0;
  });

  // Telemetry: Log fallback usage summary with extended breakdown
  const totalHorses = rawKmTimes.length;
  const horsesUsingFallback = rawKmTimes.filter(h => h.usedStatisticsFallback).length;
  const horsesWithLowConfidence = rawKmTimes.filter(h => h.confidenceMultiplier && h.confidenceMultiplier < 0.7).length;
  const horsesViaExtended = rawKmTimes.filter(h => h.confidenceMultiplier && h.confidenceMultiplier < 1.0 && h.confidenceMultiplier >= 0.7).length;
  const horsesLastResort = rawKmTimes.filter(h => h.confidenceMultiplier && h.confidenceMultiplier <= 0.5 && !h.usedInvalidTimeFallback).length;
  const horsesWarn = rawKmTimes.filter(h => h.usedInvalidTimeFallback).length;

  if (horsesUsingFallback > 0) {
    log.debug(`[RACE FALLBACK SUMMARY] ${horsesUsingFallback}/${totalHorses} horses used fallback data`);
    if (horsesViaExtended > 0) {
      log.debug(`   ${horsesViaExtended} via extended API statistics (confidence: 0.7)`);
    }
    if (horsesLastResort > 0) {
      log.debug(`   ${horsesLastResort} last-resort records (confidence: 0.5)`);
    }
    if (horsesWarn > 0) {
      log.debug(`   ${horsesWarn} used invalid-time fallback (confidence: 0.4)`);
    }
    if (horsesWithLowConfidence > 0) {
      log.debug(`[CONFIDENCE WARNING] ${horsesWithLowConfidence} horses have confidence < 0.7`);
    }

    // Emit race-level telemetry for monitoring data drift
    log.debug(`[FALLBACK_RATE] ${horsesUsingFallback}/${totalHorses} used fallback (${Math.round(horsesUsingFallback / totalHorses * 100)}%)`);
  }

  // Invariant: Assert no horse has times but shows 0:00.0
  for (const h of rawKmTimes) {
    const hasAny = h.validTimesCount > 0;
    const isZero = (h.bestTime.minutes | h.bestTime.seconds | h.bestTime.tenths) === 0;

    if (hasAny && !isZero) {
      // Expected: has times and has non-zero average ✓
    } else if (!hasAny && isZero) {
      // Expected: no times and zero average ✓
    } else if (hasAny && isZero) {
      // ERROR: Has valid times but average is 0 - this should never happen!
      log.warn(`[ASSERTION FAILED] ${h.horseName} has ${h.validTimesCount} valid times but best3Average is 0:00.0`);
      log.warn(`   This indicates a bug in the averaging logic or confidence penalty calculation`);
      log.warn(`   Raw average: ${h.rawBestTime ? `${h.rawBestTime.minutes}:${h.rawBestTime.seconds}.${h.rawBestTime.tenths}` : 'undefined'}`);
      log.warn(`   Confidence: ${h.confidenceMultiplier ?? 'undefined'}`);
      log.warn(`   Data source: ${h.dataSource ?? 'undefined'}`);
    }
  }

  log.debug(`Final RAW KM Time Rankings:`);
  rawKmTimes.forEach((horse, index) => {
    const kmTime = horse.bestTime;

    // Use provenance flags directly for accurate tagging
    const isWarn = horse.usedInvalidTimeFallback === true;
    const isLastResort = horse.confidenceMultiplier && horse.confidenceMultiplier <= 0.5 && !isWarn;
    const isExtendedSource = horse.confidenceMultiplier && horse.confidenceMultiplier < 1.0 && horse.confidenceMultiplier > 0.5;
    const dataSourceTag = isWarn ? ' [WARN]' :
      (horse.usedStatisticsFallback
        ? (isLastResort ? ' [EXT-LAST]' : isExtendedSource ? ' [EXT]' : ' [STATS]')
        : '');
    const confidenceTag = horse.confidenceMultiplier && horse.confidenceMultiplier < 1.0
      ? ` (confidence: ${(horse.confidenceMultiplier * 100).toFixed(0)}%)`
      : '';

    if (kmTime.minutes > 0 || kmTime.seconds > 0 || kmTime.tenths > 0) {
      log.debug(`${index + 1}. ${horse.horseName}: ${kmTime.minutes}:${kmTime.seconds.toString().padStart(2, '0')}.${kmTime.tenths} (${horse.validTimesCount} races)${dataSourceTag}${confidenceTag}`);
    } else {
      log.debug(`${index + 1}. ${horse.horseName}: No valid times`);
    }
  });

  return rawKmTimes;
};
