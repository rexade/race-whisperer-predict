
import { NormalizationWeights, applyModernKmNormalization } from '../../../services/modernKm/index';
import { PostPositionCurves } from '../../../services/modernKm/index';
import { V75RaceResult } from '../types/raceResultTypes';
import { RaceScoreCalculator } from './raceScoreCalculator';
import { fieldContext } from '@/services/modernKm/fieldModel';
import { usableKmTime } from '@/services/utils/robustTimeConversion';

export class RaceReanalysisService {
  /**
   * Re-apply modern normalization with updated weights to existing results
   */
  static reanalyzeWithNewWeights(
    v75Results: V75RaceResult[], 
    weights: NormalizationWeights,
    postPositionCurves?: PostPositionCurves
  ): V75RaceResult[] {
    if (v75Results.length === 0) return v75Results;
    
    
    
    return v75Results.map(race => {
      if (!race.analysisComplete || race.horses.length === 0) return race;
      
      const context = weights.fieldModel === 1 ? fieldContext(race.horses.map(horse => ({
        rawKmTime: horse.modernNormalizedResult?.isEstimated ? undefined : horse.rawKmTime,
        invalidStart: horse.usedInvalidTimeFallback,
        liveOdds: horse.modernNormalizedResult?.normalizationFactors?.liveOdds,
        betDistribution: horse.modernNormalizedResult?.normalizationFactors?.betDistribution,
      })), race.date) : undefined;
      const updatedHorses = race.horses.map(horse => {
        const previousResult = horse.modernNormalizedResult;
        const stored = previousResult?.normalizationFactors;
        if (!horse.rawKmTime || !stored) return horse;
        if (!usableKmTime(horse.rawKmTime)) {
          return { ...horse, predictedTime: undefined, modernNormalizedResult: { ...previousResult, isEstimated: true } };
        }
        const factors = { ...stored };
        if (context) factors.fieldContext = horse.usedInvalidTimeFallback ? { ...context, neutralPace: true } : context;
        else delete factors.fieldContext;
        
        const modernNormalizedResult = applyModernKmNormalization(horse.rawKmTime, factors, weights, postPositionCurves);
        modernNormalizedResult.isEstimated ??= previousResult.isEstimated;
        modernNormalizedResult.normalizationFactors = factors;
        const predictedTime = modernNormalizedResult.isEstimated
          ? undefined
          : modernNormalizedResult.modernNormalizedTime;
        
        return {
          ...horse,
          modernNormalizedResult,
          predictedTime
        };
      });
      
      return {
        ...race,
        horses: RaceScoreCalculator.calculateScoresAndRanks(updatedHorses)
      };
    });
  }
}
