
import { V75RaceData } from '../../../services/v75CalendarApi';
import { HorseRawKmTime } from '../../../services/types/kmTimeTypes';
import { NormalizationWeights, PostPositionCurves } from '../../../services/modernKm/index';
import { V75HorseResult } from '../types/raceResultTypes';
import { extractTrackNameAsString } from './dataExtraction';
import { extractAndValidateHorseData } from './horseDataExtractor';
import { applyHorseNormalization } from './horseNormalizationProcessor';
import { buildHorseResult, storeRaceAnalysisData } from './horseResultBuilder';
import { log } from '@/lib/logger';
import { horseKeyFromRaceHorse, horseKeyFromRawTime } from '@/services/horseIdentity';
import { usableKmTime } from '@/services/utils/robustTimeConversion';
import { fieldContext } from '@/services/modernKm/fieldModel';

export const processHorseResults = async (
  race: V75RaceData,
  rawKmTimes: HorseRawKmTime[],
  weights: NormalizationWeights,
  analysisDate?: string,
  postPositionCurves?: PostPositionCurves
): Promise<V75HorseResult[]> => {
  // Missing prices or results do not imply a scratch.
  const activeRace = { ...race, horses: race.horses.filter(h => h.scratched !== true) };
  const safeRaceTrack = extractTrackNameAsString(race.track);
  const horseResults: V75HorseResult[] = [];

  log.debug(`🔄 ENHANCED PROCESSING - Race ${race.raceNumber}:`);
  log.debug(`  - Total horses to process: ${race.horses.length}`);
  log.debug(`  - Raw KM times available: ${rawKmTimes.length}`);

  const inputs = activeRace.horses.map(horse => {
    const horseKey = horseKeyFromRaceHorse(race.raceId, horse);
    const rawTimeData = rawKmTimes.find(rt => horseKeyFromRawTime(rt) === horseKey);
    // Use un-penalized best time for normalization so final = raw + totalAdjustment (e.g. 1:11.5 + 0.04 = 1:11.54).
    // Confidence penalty is for transparency only; we do not feed penalized time into normalization.
    const selectedRawKmTime = rawTimeData?.rawBestTime ?? rawTimeData?.bestTime;
    const rawKmTime = usableKmTime(selectedRawKmTime) ? selectedRawKmTime : undefined;
    return { horse, rawTimeData, rawKmTime };
  });
  const context = weights.fieldModel === 1 ? fieldContext(inputs.map(({ horse, rawTimeData, rawKmTime }) => ({
    rawKmTime: rawTimeData?.usedInvalidTimeFallback ? undefined : rawKmTime,
    liveOdds: horse.liveOdds,
    betDistribution: horse.betDistribution,
  })), race.date) : undefined;

  for (const { horse, rawTimeData, rawKmTime } of inputs) {
    // Extract and validate horse data
    const extractedData = extractAndValidateHorseData(horse);

    // ENHANCED: Always apply normalization to ensure predicted times
    log.debug(`🎯 Processing horse ${horse.horseId} (${extractedData.safeHorseName})`);
    log.debug(`  - Has raw KM time: ${!!rawKmTime}`);

    const modernNormalizedResult = applyHorseNormalization(
      horse,
      activeRace,
      rawKmTime,
      extractedData,
      weights,
      postPositionCurves,
      rawTimeData,
      context
    );

    log.debug(`  - Generated normalized result: ${!!modernNormalizedResult}`);
    if (modernNormalizedResult?.modernNormalizedTime) {
      const time = modernNormalizedResult.modernNormalizedTime;
      log.debug(`  - Predicted time: ${time.minutes}:${time.seconds.toString().padStart(2, '0')}.${time.tenths} ${(modernNormalizedResult as any).isEstimated ? '(EST)' : '(RAW)'}`);
    }

    // Build the final horse result with notifiee information
    const horseResult = buildHorseResult(
      horse,
      activeRace,
      rawKmTime,
      modernNormalizedResult,
      extractedData,
      safeRaceTrack,
      rawTimeData // Pass the full raw time data including notifiee info
    );

    horseResults.push(horseResult);
  }

  log.debug(`✅ ENHANCED PROCESSING COMPLETE - Race ${race.raceNumber}:`);
  log.debug(`  - Processed horses: ${horseResults.length}`);
  log.debug(`  - Horses with predicted times: ${horseResults.filter(h => h.modernNormalizedResult?.modernNormalizedTime).length}`);

  // Store race analysis data for post-race comparison if analysis date is provided
  if (analysisDate) {
    await storeRaceAnalysisData(activeRace, horseResults, analysisDate);
  }

  return horseResults;
};
