/**
 * Export reproducible, paired predictions or pre-cutoff fitting data.
 * See docs/field-model-2026-12-25.md. Never writes to the app's race cache.
 */
import './node-polyfills';
import { readFileSync, writeFileSync } from 'node:fs';
import { loadDataset, loadEvaluationDataset } from './cli-common';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { sortByPrediction, predictedSeconds, rankingScoreSeconds } from '../src/components/v75/utils/raceRanking';
import { horseKeyFromRaceHorse, horseKeyFromRawTime } from '../src/services/horseIdentity';
import { FIELD_TRAINING_THROUGH, FIELD_WEIGHTS, fieldFeatures, TIME_COEFFICIENTS, RANK_COEFFICIENTS } from '../src/services/modernKm/fieldModel';
import { DEFAULT_WEIGHTS, type ModernNormalizationFactors } from '../src/services/modernKm/types';
import { V44_WEIGHTS, V44_CURVES } from '../src/services/modernKm/v44Model';
import { kmTimeToSeconds, usableKmTime } from '../src/services/utils/robustTimeConversion';
import { couponCalibration } from '../src/services/analysis/couponCalibration';
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';
import { SUPPORTED_GAME_TYPES, type GameType } from '../src/config/game';

type Game = { gameType: GameType; raceIds: string[] };

async function main([mode, output, input, ratings, games]: string[]) {
  const fitting = mode === 'features';
  if (!output || !input || (fitting ? games : mode !== 'compare' || !ratings || !games)) {
    throw new Error('features OUT.json DATA.json [MORE.json] or compare OUT.json DATA.json RATINGS.json GAMES.json');
  }
  const dataset = fitting
    ? [input, ratings].filter(Boolean).flatMap(path => loadDataset(path, { primeDriverRatings: false }))
    : loadEvaluationDataset({ datasetPath: input, ratingsDatasetPath: ratings });
  const types = new Map<string, GameType>();
  if (!fitting) {
    for (const game of JSON.parse(readFileSync(games, 'utf8')) as Game[]) {
      if (!SUPPORTED_GAME_TYPES.includes(game.gameType)) throw new Error('Unknown game type');
      for (const id of game.raceIds) {
        // Match collect-dataset's first-game-wins order for shared races.
        if (!types.has(id)) types.set(id, game.gameType);
      }
    }
  }

  const seen = new Set<string>();
  const excluded: { raceId: string; reason: string }[] = [];
  const races = [];
  for (const { date, races: day } of dataset) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || fitting !== (date <= FIELD_TRAINING_THROUGH)) {
      throw new Error('Date outside the requested partition: ' + date);
    }
    for (const race of day) {
      const { raceId, raceData, rawKmTimes, actualResults } = race;
      if (seen.has(raceId) || raceData.raceId !== raceId || raceData.date !== date) {
        throw new Error('Duplicate or mismatched race: ' + raceId);
      }
      seen.add(raceId);
      const game = types.get(raceId);
      if (!fitting && !game) throw new Error('Missing game for ' + raceId);
      const key = (horse: { horseKey?: string }) => horseKeyFromRaceHorse(raceId, horse);
      const active = raceData.horses.filter(h => !h.scratched).map(key);
      const winners = [...actualResults].filter(([, actual]) => actual.position === 1);
      if (winners.length !== 1 || !active.includes(winners[0][0])) {
        excluded.push({ raceId, reason: 'missing-or-nonunique-winner' });
        continue;
      }

      // The coefficients were fitted without fields that contain a doubtful time.
      if (fitting && rawKmTimes.some(h => h.usedInvalidTimeFallback && active.includes(horseKeyFromRawTime(h)))) {
        excluded.push({ raceId, reason: 'invalid-start-time' });
        continue;
      }

      const field = await RaceResultProcessor.processRaceResult(raceData, rawKmTimes, FIELD_WEIGHTS);
      const results = fitting ? { field } : {
        field,
        V43: await RaceResultProcessor.processRaceResult(raceData, rawKmTimes, DEFAULT_WEIGHTS),
        V44: await RaceResultProcessor.processRaceResult(raceData, rawKmTimes, V44_WEIGHTS, undefined, V44_CURVES),
      };
      if (Object.values(results).some(result => {
        if (!result.analysisComplete) throw new Error('Failed to score ' + raceId);
        const ranked = sortByPrediction(result.horses);
        const keys = new Set(ranked.map(key));
        return result.horses.length !== active.length || ranked.length !== active.length
          || new Set(active).size !== active.length || keys.size !== active.length || active.some(k => !keys.has(k));
      })) {
        excluded.push({ raceId, reason: 'incomplete-active-field' });
        continue;
      }

      const market = field.horses[0].modernNormalizedResult.normalizationFactors.fieldContext.market;
      if (fitting) {
        if (market !== 'both') throw new Error('Training requires complete markets: ' + raceId);
        const rows = field.horses.map(h => {
          const factors: ModernNormalizationFactors = h.modernNormalizedResult.normalizationFactors;
          const context = factors.fieldContext!;
          const actual = actualResults.get(key(h));
          return {
            x: fieldFeatures(kmTimeToSeconds(h.rawKmTime), factors, context),
            win: Number(key(h) === winners[0][0]),
            time: usableKmTime(actual?.kmTime) ? kmTimeToSeconds(actual.kmTime) - context.medianSeconds : null,
          };
        });
        races.push({ date, raceId, rows });
        continue;
      }

      const predictions = Object.fromEntries(Object.entries(results).map(([name, result]) => {
        const ranked = sortByPrediction(result.horses);
        const calibration = couponCalibration([result], game!);
        const p = calibrateWinProbabilities(ranked.map(rankingScoreSeconds), calibration.temperature);
        const winner = ranked.findIndex(h => key(h) === winners[0][0]);
        const actualTimes = ranked.flatMap(h => {
          const time = actualResults.get(key(h))?.kmTime;
          return usableKmTime(time) ? [Math.abs(predictedSeconds(h) - kmTimeToSeconds(time))] : [];
        });
        const placed = ranked.map((h, index) => ({ index, position: actualResults.get(key(h))?.position ?? 0 }))
          .filter(h => h.position > 0).sort((a, b) => a.position - b.position);
        return [name, {
          calibration: calibration.id,
          rank: winner + 1,
          pickPlaced: Number(placed.some(h => h.index === 0 && h.position <= 3)),
          loss: -Math.log(p[winner]),
          brier: p.reduce((sum, prob, i) => sum + (prob - Number(i === winner)) ** 2, 0),
          timeError: actualTimes.reduce((sum, v) => sum + v, 0),
          timed: actualTimes.length,
          rankError: placed.reduce((sum, h, i) => sum + Math.abs(h.index - i), 0),
          placed: placed.length,
        }];
      }));
      races.push({ date, raceId, game, market, predictions });
    }
  }
  if (!races.length) throw new Error('No eligible races');
  const coefficients = fitting ? { ...RANK_COEFFICIENTS, time: TIME_COEFFICIENTS } : undefined;
  writeFileSync(output, JSON.stringify({ mode, coefficients, races, excluded }));
  console.log({ mode, included: races.length, excluded: excluded.length });
}

main(process.argv.slice(2)).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
