/**
 * Payout-aware evaluation: does pricing horses by streck buy anything?
 *
 * Every earlier coupon audit counted all-correct cards. With one or two such
 * cards a year that count cannot separate strategies, and it ignores what a
 * pari-mutuel coupon is paid: a correct card of public favourites pays little,
 * the same card with an under-marked winner pays many times more. This tool
 * measures the thing the app's new coupon goals optimize, on historical data,
 * using the production pipeline and the app's own coupon builder.
 *
 * 1. Race level, every eligible race in the window: winner log loss of the
 *    model, the win-pool odds and the streck (a far more sensitive comparison
 *    than first-choice wins), and first-choice wins.
 *    The win-pool sharpening exponent is re-fitted on the training dates and
 *    compared with the app's WIN_POOL_SHARPNESS.
 * 2. Horse level: horses bucketed by predicted value (probability / streck)
 *    for the model, the plain win-pool odds and the sharpened odds the app
 *    prices value with. If a value signal is real, realized streck-priced
 *    return rises across buckets and passes 1 at the top. Thousands of horses,
 *    so this is the decisive test.
 * 3. Card level, with --cards: every coupon goal built by buildCouponPlan
 *    exactly as the app would (value priced by the market, as in the app, and
 *    by the model for comparison), scored against settlement winners for
 *    correct legs, all-correct cards and streck-implied return.
 *
 * Returns are streck-implied, relative to the crowd's average row, before
 * takeout and tier shares; they are not ATG settlements. Raw payout objects
 * found in game files are copied to cards.jsonl uninterpreted, for checking.
 * Historical closing prices and final scratches are not what a bettor sees
 * hours before the first leg.
 *
 * Usage:
 *   npx tsx scripts/evaluate-value-coupons.ts --dataset calibration-dataset-5y-repaired-v2.json \
 *     --from 2025-08-30 --through 2026-08-25 --out reports/value-coupons-new-run \
 *     [--model V43] [--cards reports/coupon-audit-2026-09-15/source/manifest.json] \
 *     [--budget 250] [--temperature 2.869] [--replicates 2000]
 *
 * Driver ratings are computed from dataset dates strictly before --from.
 */
import './node-polyfills';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { loadDataset } from './cli-common';
import { computeDriverRatings, saveDriverRatings } from '../src/services/calibration/driverRatingService';
import { RaceResultProcessor } from '../src/components/v75/services/raceResultProcessor';
import { WEIGHT_PRESETS } from '../src/services/modernKm/presetWeights';
import { sortByPrediction, rankingScoreSeconds } from '../src/components/v75/utils/raceRanking';
import { horseResultKey } from '../src/components/v75/utils/horseResultIdentity';
import { calibrateWinProbabilities } from '../src/services/analysis/ticketBudget';
import { LEGACY_COUPON_TEMPERATURE } from '../src/services/analysis/couponCalibration';
import { marketProbabilities, WIN_POOL_SHARPNESS } from '../src/services/analysis/marketProbability';
import {
  buildCouponPlan, COUPON_RULES, DEFAULT_BUDGET_KR, type CouponMode, type CouponValueSource,
} from '../src/components/v75/utils/couponPlan';
import type { V75RaceResult } from '../src/components/v75/types/raceResultTypes';
import type { GameType } from '../src/config/game';
import {
  bootstrapByDate, fitSharpness, mean, normalizedMarket, pricedShare, scoreCard, scoreLeg, sharpen, summarizeValueBuckets,
  winnerLogLoss, type BucketSummary, type HorseValueRow, type LegOutcome,
} from './value-coupon-data';

/** Coupons scored per card: the app's goals, plus model-priced value for comparison. */
const VARIANTS: ReadonlyArray<{ label: string; mode: CouponMode; valueSource: CouponValueSource }> = [
  { label: 'hit', mode: 'hit', valueSource: 'market' },
  { label: 'balanced', mode: 'balanced', valueSource: 'market' },
  { label: 'value', mode: 'value', valueSource: 'market' },
  { label: 'balanced (model-priced)', mode: 'balanced', valueSource: 'model' },
  { label: 'value (model-priced)', mode: 'value', valueSource: 'model' },
];

const OPTIONS = ['--dataset', '--from', '--through', '--out', '--model', '--cards', '--budget', '--temperature', '--replicates'];
const args = new Map<string, string>();
for (let i = 2; i < process.argv.length; i += 2) {
  const [flag, value] = [process.argv[i], process.argv[i + 1]];
  if (!OPTIONS.includes(flag) || value === undefined || value.startsWith('--')) {
    throw new Error(`Unknown or incomplete option ${flag}. Options: ${OPTIONS.join(', ')}`);
  }
  args.set(flag, value);
}
const required = (flag: string) => {
  const value = args.get(flag);
  if (!value) throw new Error(`${flag} is required`);
  return value;
};
const isoDate = (flag: string) => {
  const value = required(flag);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${flag} must be YYYY-MM-DD`);
  return value;
};
const sha = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const round = (value: number, digits = 6) => Number.isFinite(value) ? Number(value.toFixed(digits)) : value;

interface RaceRecord {
  raceId: string;
  date: string;
  horses: number;
  modelLogLoss: number;
  oddsLogLoss?: number;
  /** Win-pool odds sharpened with the app's WIN_POOL_SHARPNESS. */
  sharpLogLoss?: number;
  /** Win-pool odds sharpened with the exponent fitted on this run's training dates. */
  fittedLogLoss?: number;
  streckLogLoss?: number;
  modelTop1: boolean;
  oddsTop1?: boolean;
  streckTop1?: boolean;
}

/** The parts of a saved ATG game response this tool reads. */
interface GameSource {
  races?: Array<{ id?: string; pools?: Record<string, { result?: { winners?: unknown } } | undefined> }>;
  pools?: Record<string, { result?: { payouts?: unknown } } | undefined>;
}

interface CardModeRecord {
  label: string;
  mode: CouponMode;
  valueSource: CouponValueSource;
  status: string;
  counts?: number[];
  rows?: number;
  costKr?: number;
  predictedAllCorrect?: number;
  predictedValueIndex?: number;
  predictedLegValue?: number[];
  correctLegs?: number;
  allCorrect?: boolean;
  streckReturn?: number;
  legReturns?: number[];
}

async function main() {
  const datasetPath = required('--dataset');
  const from = isoDate('--from');
  const through = isoDate('--through');
  if (from > through) throw new Error('--from must not be after --through');
  const out = path.resolve(required('--out'));
  if (fs.existsSync(out)) throw new Error('Use a fresh --out directory; earlier reports are immutable');
  const modelLabel = args.get('--model') ?? 'V43';
  const budgetKr = Number(args.get('--budget') ?? DEFAULT_BUDGET_KR);
  const temperature = Number(args.get('--temperature') ?? LEGACY_COUPON_TEMPERATURE);
  const replicates = Number(args.get('--replicates') ?? 2000);
  if (!(budgetKr > 0) || !(temperature > 0) || !Number.isSafeInteger(replicates) || replicates < 100) {
    throw new Error('Invalid --budget, --temperature or --replicates');
  }

  const inputHashes: Record<string, string> = { [datasetPath]: sha(fs.readFileSync(datasetPath)) };
  const dataset = loadDataset(datasetPath, { primeDriverRatings: false });
  const training = dataset.filter(day => day.date < from);
  const evaluation = dataset.filter(day => day.date >= from && day.date <= through);
  if (!training.length || !evaluation.length) throw new Error('Need dataset dates both before and inside the window');
  const ratings = computeDriverRatings(training);
  saveDriverRatings(ratings);

  // Favourite-longshot exponent from training races only: active fields with odds on every horse.
  const trainingMarkets = training.flatMap(day => day.races.flatMap(race => {
    const active = race.raceData.horses.filter(h => h.scratched !== true);
    const odds = normalizedMarket(active).odds;
    const winners = active.flatMap((h, i) => h.horseKey && race.actualResults.get(h.horseKey)?.position === 1 ? [i] : []);
    return odds && winners.length && active.length >= 2 ? [{ probabilities: odds, winners }] : [];
  }));
  const fittedSharpness = trainingMarkets.length >= 100 ? fitSharpness(trainingMarkets) : undefined;

  const presets = WEIGHT_PRESETS.filter(preset => preset.name.startsWith(`${modelLabel} `));
  if (presets.length !== 1) throw new Error(`--model must name exactly one preset, found ${presets.length} for ${modelLabel}`);
  const preset = presets[0];

  const results = new Map<string, { result: V75RaceResult; date: string; actual: Map<string, { position: number }> }>();
  const records: RaceRecord[] = [];
  const modelValues: HorseValueRow[] = [];
  const oddsValues: HorseValueRow[] = [];
  const sharpValues: HorseValueRow[] = [];
  const exclusions = new Map<string, number>();
  const exclude = (reason: string) => exclusions.set(reason, (exclusions.get(reason) ?? 0) + 1);

  for (const day of evaluation) {
    for (const race of day.races) {
      const result = await RaceResultProcessor.processRaceResult(race.raceData, race.rawKmTimes, preset.weights, undefined, preset.postPositionCurves);
      results.set(race.raceId, { result, date: day.date, actual: race.actualResults as Map<string, { position: number }> });
      const ranked = sortByPrediction(result.horses);
      if (!result.analysisComplete || ranked.length < 2 || ranked.length !== result.horses.length) { exclude('incomplete_prediction'); continue; }
      const keys = ranked.map(horseResultKey);
      const winners = keys.flatMap((key, i) => race.actualResults.get(key)?.position === 1 ? [i] : []);
      const anyWinner = [...race.actualResults.values()].some(value => value.position === 1);
      if (!winners.length) { exclude(anyWinner ? 'winner_not_in_active_field' : 'no_winner'); continue; }
      const probabilities = calibrateWinProbabilities(ranked.map(rankingScoreSeconds), temperature);
      const market = normalizedMarket(ranked);
      const argmax = (values: number[]) => values.indexOf(Math.max(...values));
      records.push({
        raceId: race.raceId, date: day.date, horses: ranked.length,
        modelLogLoss: winnerLogLoss(probabilities, winners), modelTop1: winners.includes(0),
        oddsLogLoss: market.odds && winnerLogLoss(market.odds, winners),
        sharpLogLoss: market.odds && winnerLogLoss(sharpen(market.odds, WIN_POOL_SHARPNESS), winners),
        fittedLogLoss: market.odds && fittedSharpness !== undefined ? winnerLogLoss(sharpen(market.odds, fittedSharpness), winners) : undefined,
        oddsTop1: market.odds && winners.includes(argmax(market.odds)),
        streckLogLoss: market.shares && winnerLogLoss(market.shares, winners),
        streckTop1: market.shares && winners.includes(argmax(market.shares)),
      });
      if (market.shares) {
        // The app's pricing, taken from the same function the coupon uses.
        const sharp = marketProbabilities(ranked.map(h => h.liveOdds));
        ranked.forEach((_, i) => {
          const share = market.shares![i];
          const won = winners.includes(i);
          modelValues.push({ date: day.date, value: probabilities[i] / pricedShare(share), share, won });
          if (market.odds) oddsValues.push({ date: day.date, value: market.odds[i] / pricedShare(share), share, won });
          if (sharp) sharpValues.push({ date: day.date, value: sharp[i] / pricedShare(share), share, won });
        });
      }
    }
  }
  if (!records.length) throw new Error('No eligible races in the window');

  // Paired comparisons only on races where every source is available.
  const complete = records.filter(r => r.oddsLogLoss !== undefined && r.streckLogLoss !== undefined);
  const diff = (sample: RaceRecord[], a: keyof RaceRecord, b: keyof RaceRecord) =>
    mean(sample.map(r => (r[a] as number) - (r[b] as number)));
  const raceSummary = {
    races: records.length,
    completeMarketRaces: complete.length,
    exclusions: Object.fromEntries([...exclusions].sort()),
    firstChoiceWins: {
      model: records.filter(r => r.modelTop1).length,
      modelOnCompleteMarket: complete.filter(r => r.modelTop1).length,
      odds: complete.filter(r => r.oddsTop1).length,
      streck: complete.filter(r => r.streckTop1).length,
    },
    meanWinnerLogLoss: {
      model: round(mean(complete.map(r => r.modelLogLoss))),
      odds: round(mean(complete.map(r => r.oddsLogLoss!))),
      oddsSharpened: round(mean(complete.map(r => r.sharpLogLoss!))),
      oddsFittedSharpness: fittedSharpness === undefined ? undefined : round(mean(complete.map(r => r.fittedLogLoss!))),
      streck: round(mean(complete.map(r => r.streckLogLoss!))),
    },
    sharpness: { app: WIN_POOL_SHARPNESS, fittedOnTraining: fittedSharpness === undefined ? undefined : round(fittedSharpness, 4),
      trainingRaces: trainingMarkets.length },
    modelMinusOddsLogLoss: {
      mean: round(diff(complete, 'modelLogLoss', 'oddsLogLoss')),
      interval: bootstrapByDate(complete, r => r.date, sample => diff(sample, 'modelLogLoss', 'oddsLogLoss'), replicates),
    },
    modelMinusSharpenedOddsLogLoss: {
      mean: round(diff(complete, 'modelLogLoss', 'sharpLogLoss')),
      interval: bootstrapByDate(complete, r => r.date, sample => diff(sample, 'modelLogLoss', 'sharpLogLoss'), replicates),
    },
    modelMinusStreckLogLoss: {
      mean: round(diff(complete, 'modelLogLoss', 'streckLogLoss')),
      interval: bootstrapByDate(complete, r => r.date, sample => diff(sample, 'modelLogLoss', 'streckLogLoss'), replicates),
    },
  };
  const buckets = {
    model: summarizeValueBuckets(modelValues, replicates),
    odds: summarizeValueBuckets(oddsValues, replicates),
    sharpenedOdds: summarizeValueBuckets(sharpValues, replicates),
  };

  // Card level: the app's own coupon for every goal.
  const cardRecords: Array<{ gameId: string; gameType: string; date: string; winnerSource: string; rawPayouts?: unknown; modes: CardModeRecord[] }> = [];
  const cardExclusions: Array<{ gameId: string; reason: string }> = [];
  const cardsPath = args.get('--cards');
  if (cardsPath) {
    const cardsBytes = fs.readFileSync(cardsPath);
    inputHashes[cardsPath] = sha(cardsBytes);
    const parsed = JSON.parse(cardsBytes.toString('utf8'));
    const cards: Array<{ gameId: string; gameType: GameType; date: string; raceIds: string[]; gameFile?: string }> =
      Array.isArray(parsed) ? parsed : parsed.games;
    if (!Array.isArray(cards)) throw new Error('--cards must be a coupon source manifest or an array of cards');
    for (const card of cards) {
      if (card.date < from || card.date > through) continue;
      const rules = COUPON_RULES[card.gameType];
      if (!rules) { cardExclusions.push({ gameId: card.gameId, reason: 'unsupported_game' }); continue; }
      const legs = card.raceIds.map(id => results.get(id));
      if (card.raceIds.length !== rules.legs || legs.some(leg => !leg)) {
        cardExclusions.push({ gameId: card.gameId, reason: 'race_missing_from_dataset' });
        continue;
      }
      let game: GameSource | undefined;
      if (card.gameFile) {
        const file = path.join(path.dirname(cardsPath), card.gameFile);
        if (fs.existsSync(file)) {
          const bytes = fs.readFileSync(file);
          inputHashes[file] = sha(bytes);
          game = JSON.parse(bytes.toString('utf8')) as GameSource;
        }
      }
      // Settlement winners from the game pool when available: these are what the coupon is paid on.
      const winnerNumbers = card.raceIds.map((id, i) => {
        const settled = game?.races?.find(r => r.id === id)?.pools?.[card.gameType]?.result?.winners;
        if (Array.isArray(settled) && settled.length) return settled.map(Number);
        const { result, actual } = legs[i]!;
        return result.horses.filter(h => actual.get(horseResultKey(h))?.position === 1).map(h => h.startNumber ?? h.postPosition);
      });
      if (winnerNumbers.some(numbers => !numbers.length)) { cardExclusions.push({ gameId: card.gameId, reason: 'missing_winner' }); continue; }
      const races = legs.map(leg => leg!.result);
      if (winnerNumbers.some((numbers, i) => numbers.some(n => !races[i].horses.some(h => (h.startNumber ?? h.postPosition) === n)))) {
        cardExclusions.push({ gameId: card.gameId, reason: 'winner_not_in_active_field' });
        continue;
      }
      const modes = VARIANTS.map(({ label, mode, valueSource }): CardModeRecord => {
        const plan = buildCouponPlan(races, { gameType: card.gameType, budgetKr, mode, valueSource });
        if (plan.status !== 'ready') return { label, mode, valueSource, status: plan.status };
        const covered = plan.selections.map((selection, i) => selection.numbers.some(n => winnerNumbers[i].includes(n)));
        const record: CardModeRecord = {
          label, mode, valueSource, status: 'ready', counts: plan.counts, rows: plan.rows, costKr: plan.costKr,
          predictedAllCorrect: plan.predictedAllCorrect, predictedValueIndex: plan.valueIndex,
          correctLegs: covered.filter(Boolean).length, allCorrect: covered.every(Boolean),
        };
        if (plan.valueIndex !== undefined) {
          const outcomes: LegOutcome[] = plan.legs.map((leg, i) => scoreLeg(plan.selections[i].numbers, winnerNumbers[i],
            new Map(leg.horses.map(h => [h.startNumber, h.share!]))));
          record.streckReturn = scoreCard(outcomes, plan.rows).streckReturn;
          record.legReturns = outcomes.map(o => o.legReturn);
          record.predictedLegValue = plan.legs.map(leg => mean(leg.horses.filter(h => h.selected).map(h => h.value!)));
        }
        return record;
      });
      cardRecords.push({ gameId: card.gameId, gameType: card.gameType, date: card.date,
        winnerSource: game ? 'game_pool_settlement' : 'dataset_finish_order',
        rawPayouts: game?.pools?.[card.gameType]?.result?.payouts, modes });
    }
  }

  const modeSummary = VARIANTS.map(({ label }) => {
    const ready = cardRecords.map(card => ({ date: card.date, record: card.modes.find(m => m.label === label)! }))
      .filter(({ record }) => record.status === 'ready');
    const priced = ready.filter(({ record }) => record.streckReturn !== undefined);
    const legs = priced.flatMap(({ date, record }) => record.legReturns!.map((legReturn, i) => ({ date, legReturn, predicted: record.predictedLegValue![i] })));
    const distribution: Record<string, number> = {};
    for (const { record } of ready) distribution[String(record.correctLegs)] = (distribution[String(record.correctLegs)] ?? 0) + 1;
    return {
      label, cards: ready.length, allCorrect: ready.filter(({ record }) => record.allCorrect).length,
      correctLegsDistribution: distribution,
      meanCostKr: round(mean(ready.map(({ record }) => record.costKr!)), 2),
      meanPredictedAllCorrect: round(mean(ready.map(({ record }) => record.predictedAllCorrect!))),
      pricedCards: priced.length,
      meanPredictedValueIndex: round(mean(priced.map(({ record }) => record.predictedValueIndex!))),
      meanStreckReturn: round(mean(priced.map(({ record }) => record.streckReturn!))),
      streckReturnInterval: bootstrapByDate(priced, p => p.date, s => mean(s.map(p => p.record.streckReturn!)), replicates),
      legs: legs.length,
      meanPredictedLegValue: round(mean(legs.map(l => l.predicted))),
      meanLegReturn: round(mean(legs.map(l => l.legReturn))),
      legReturnInterval: bootstrapByDate(legs, l => l.date, s => mean(s.map(l => l.legReturn)), replicates),
    };
  });

  // Paired against the hit-chance coupon on the same cards.
  const paired = VARIANTS.filter(({ mode }) => mode !== 'hit').map(({ label }) => {
    const pairs = cardRecords.map(card => ({ date: card.date, hit: card.modes.find(m => m.label === 'hit')!, other: card.modes.find(m => m.label === label)! }))
      .filter(p => p.hit.streckReturn !== undefined && p.other.streckReturn !== undefined);
    const legPairs = pairs.flatMap(p => p.other.legReturns!.map((r, i) => ({ date: p.date, difference: r - p.hit.legReturns![i] })));
    const cardDifference = (sample: typeof pairs) => mean(sample.map(p => p.other.streckReturn! - p.hit.streckReturn!));
    return {
      label, cards: pairs.length,
      onlyThisAllCorrect: pairs.filter(p => p.other.allCorrect && !p.hit.allCorrect).length,
      onlyHitAllCorrect: pairs.filter(p => p.hit.allCorrect && !p.other.allCorrect).length,
      meanStreckReturnDifference: round(cardDifference(pairs)),
      streckReturnDifferenceInterval: bootstrapByDate(pairs, p => p.date, cardDifference, replicates),
      meanLegReturnDifference: round(mean(legPairs.map(l => l.difference))),
      legReturnDifferenceInterval: bootstrapByDate(legPairs, l => l.date, s => mean(s.map(l => l.difference)), replicates),
    };
  });

  fs.mkdirSync(out, { recursive: true });
  const write = (name: string, text: string) => fs.writeFileSync(path.join(out, name), text, { flag: 'wx' });
  const summary = {
    schema: 1, createdAt: new Date().toISOString(), node: process.version,
    window: { from, through }, model: preset.name, budgetKr, raceTemperature: temperature, replicates,
    driverTrainingDates: training.length, drivers: ratings.size, inputHashes,
    races: raceSummary, valueBuckets: buckets,
    cards: cardsPath ? { scored: cardRecords.length, exclusions: cardExclusions, modes: modeSummary, pairedAgainstHit: paired } : undefined,
    interpretation: 'Streck-implied returns relative to the crowd\'s average row, before takeout and tier shares. Not ATG settlements. Reused historical closing prices.',
  };
  write('summary.json', JSON.stringify(summary, null, 2) + '\n');
  write('races.jsonl', records.map(r => JSON.stringify(r)).join('\n') + '\n');
  if (cardsPath) write('cards.jsonl', cardRecords.map(c => JSON.stringify(c)).join('\n') + (cardRecords.length ? '\n' : ''));
  write('report.md', report(summary, modeSummary, paired));
  console.log(`Wrote ${out}`);
  console.log(`Races ${records.length}; log loss model ${raceSummary.meanWinnerLogLoss.model}, odds ${raceSummary.meanWinnerLogLoss.odds}, streck ${raceSummary.meanWinnerLogLoss.streck}`);
}

const fmt = (value: number | undefined, digits = 3) => value === undefined || !Number.isFinite(value) ? '-' : value.toFixed(digits);
const interval = (value?: { low: number; high: number }, digits = 3) => value ? `[${fmt(value.low, digits)}, ${fmt(value.high, digits)}]` : '-';

function bucketTable(rows: BucketSummary[]): string[] {
  return ['| Predicted value | Horses | Wins | Win rate | Mean streck | Mean predicted value | Realized return | 95% date interval |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...rows.map(r => `| ${r.bucket} | ${r.horses} | ${r.wins} | ${fmt(100 * r.winRate, 1)}% | ${fmt(100 * r.meanShare, 1)}% | ${fmt(r.predictedValue, 2)} | ${fmt(r.realizedReturn, 3)} | ${interval(r.interval)} |`)];
}

interface ModeSummary {
  label: string; cards: number; allCorrect: number; correctLegsDistribution: Record<string, number>;
  meanCostKr: number; meanPredictedAllCorrect: number; meanPredictedValueIndex: number; meanStreckReturn: number;
  streckReturnInterval?: { low: number; high: number }; meanPredictedLegValue: number; meanLegReturn: number;
  legReturnInterval?: { low: number; high: number };
}

interface PairedSummary {
  label: string; cards: number; onlyThisAllCorrect: number; onlyHitAllCorrect: number;
  meanStreckReturnDifference: number; streckReturnDifferenceInterval?: { low: number; high: number };
  meanLegReturnDifference: number; legReturnDifferenceInterval?: { low: number; high: number };
}

interface ReportSummary {
  model: string; createdAt: string; budgetKr: number; raceTemperature: number; driverTrainingDates: number;
  window: { from: string; through: string };
  races: {
    races: number; completeMarketRaces: number; exclusions: Record<string, number>;
    firstChoiceWins: { modelOnCompleteMarket: number; odds: number; streck: number };
    meanWinnerLogLoss: { model: number; odds: number; oddsSharpened: number; oddsFittedSharpness?: number; streck: number };
    sharpness: { app: number; fittedOnTraining?: number; trainingRaces: number };
    modelMinusOddsLogLoss: { mean: number; interval?: { low: number; high: number } };
    modelMinusSharpenedOddsLogLoss: { mean: number; interval?: { low: number; high: number } };
    modelMinusStreckLogLoss: { mean: number; interval?: { low: number; high: number } };
  };
  valueBuckets: { model: BucketSummary[]; odds: BucketSummary[]; sharpenedOdds: BucketSummary[] };
  cards?: { scored: number; exclusions: unknown[] };
}

function report(summary: ReportSummary, modes: ModeSummary[], paired: PairedSummary[]): string {
  const race = summary.races;
  const buckets = summary.valueBuckets;
  const lines = [
    `# Payout-aware coupon evaluation`, '',
    `Model: ${summary.model}. Window ${summary.window.from} to ${summary.window.through}. Race-level temperature ${summary.raceTemperature}.`,
    `Driver ratings from ${summary.driverTrainingDates} earlier dates. Created ${summary.createdAt}.`, '',
    'Returns are streck-implied, relative to the crowd\'s average row, before takeout and tier shares.',
    'They are not ATG settlements. Historical closing prices and final scratches.', '',
    '## Race level', '',
    `${race.races} races scored; ${race.completeMarketRaces} have complete win odds and streck. Exclusions: ${JSON.stringify(race.exclusions)}.`, '',
    '| Source | First-choice wins (complete-market races) | Mean winner log loss |',
    '| --- | ---: | ---: |',
    `| Model | ${race.firstChoiceWins.modelOnCompleteMarket} | ${fmt(race.meanWinnerLogLoss.model, 4)} |`,
    `| Win-pool odds | ${race.firstChoiceWins.odds} | ${fmt(race.meanWinnerLogLoss.odds, 4)} |`,
    `| Win-pool odds, sharpened ${race.sharpness.app} (app) | ${race.firstChoiceWins.odds} | ${fmt(race.meanWinnerLogLoss.oddsSharpened, 4)} |`,
    `| Win-pool odds, sharpened ${fmt(race.sharpness.fittedOnTraining, 3)} (fitted on ${race.sharpness.trainingRaces} training races) | ${race.firstChoiceWins.odds} | ${fmt(race.meanWinnerLogLoss.oddsFittedSharpness, 4)} |`,
    `| Streck | ${race.firstChoiceWins.streck} | ${fmt(race.meanWinnerLogLoss.streck, 4)} |`, '',
    `Model minus odds log loss: ${fmt(race.modelMinusOddsLogLoss.mean, 4)} ${interval(race.modelMinusOddsLogLoss.interval, 4)}. Negative favours the model.`,
    `Model minus sharpened odds log loss: ${fmt(race.modelMinusSharpenedOddsLogLoss.mean, 4)} ${interval(race.modelMinusSharpenedOddsLogLoss.interval, 4)}.`,
    `Model minus streck log loss: ${fmt(race.modelMinusStreckLogLoss.mean, 4)} ${interval(race.modelMinusStreckLogLoss.interval, 4)}.`, '',
    'Log loss uses every race\'s full probability, so it separates sources with far fewer races than first-choice wins do.', '',
    '## Does predicted value return more?', '',
    'Realized return = mean over horses of won / streck (streck floored at 1 %). 1.000 is what the crowd gets.',
    'A working value signal rises across the buckets and exceeds 1 at the top.', '',
    '### Model probability / streck', '', ...bucketTable(buckets.model), '',
    '### Win-pool odds / streck', '', ...bucketTable(buckets.odds), '',
    '### Sharpened win-pool odds / streck (the app\'s pricing)', '', ...bucketTable(buckets.sharpenedOdds), '',
  ];
  if (summary.cards) {
    lines.push('## Coupons built by the app', '',
      `${summary.cards.scored} cards scored at ${summary.budgetKr} SEK. Card exclusions: ${summary.cards.exclusions.length}.`, '',
      '| Goal | Cards | All correct | Mean cost | Predicted all correct | Predicted value index | Realized streck return | 95% interval | Predicted leg value | Realized leg return | 95% interval |',
      '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: | ---: | --- |',
      ...modes.map(m => `| ${m.label} | ${m.cards} | ${m.allCorrect} | ${fmt(m.meanCostKr, 2)} | ${fmt(100 * m.meanPredictedAllCorrect, 2)}% | ${fmt(m.meanPredictedValueIndex, 3)} | ${fmt(m.meanStreckReturn, 3)} | ${interval(m.streckReturnInterval)} | ${fmt(m.meanPredictedLegValue, 3)} | ${fmt(m.meanLegReturn, 3)} | ${interval(m.legReturnInterval)} |`),
      '', 'Correct-leg distribution per goal:', '',
      ...modes.map(m => `- ${m.label}: ${JSON.stringify(m.correctLegsDistribution)}`), '',
      '### Paired against the hit-chance coupon', '',
      '| Goal | Cards | Only this all correct | Only hit all correct | Card return difference | 95% interval | Leg return difference | 95% interval |',
      '| --- | ---: | ---: | ---: | ---: | --- | ---: | --- |',
      ...paired.map(p => `| ${p.label} | ${p.cards} | ${p.onlyThisAllCorrect} | ${p.onlyHitAllCorrect} | ${fmt(p.meanStreckReturnDifference)} | ${interval(p.streckReturnDifferenceInterval)} | ${fmt(p.meanLegReturnDifference)} | ${interval(p.legReturnDifferenceInterval)} |`),
      '', 'Card returns are dominated by the few all-correct cards; the pooled leg return is the lower-variance signal.', '');
  }
  return lines.join('\n');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
