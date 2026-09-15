/**
 * Evaluate weight configurations on the chronological holdout.
 *
 * Uses the same holdout split as kfold-multistart.ts (most recent ~20% of
 * dates, min 6) so numbers are directly comparable with its report. Configs
 * are JSON files of either a bare NormalizationWeights object or
 * { label?, weights, postPositionCurves? }.
 *
 * Usage:
 *   npx tsx scripts/eval-holdout.ts [dataset.json] [--holdout 0.2] config.json [config2.json …]
 */

import * as fs from 'fs';
import * as path from 'path';
import { NormalizationWeights, DEFAULT_WEIGHTS } from '../src/services/modernKm/types';
import { PostPositionCurves } from '../src/services/modernKm/index';
import { evaluateWeights } from '../src/services/calibration/historicalCalibrationService';
import { chronologicalHoldout } from '../src/services/calibration/datasetSplits';
import { loadDataset, primeDriverRatings } from './cli-common';

interface Config { label: string; weights: NormalizationWeights; curves?: PostPositionCurves }

function loadConfig(file: string): Config {
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
  if (raw.weights) {
    return { label: raw.label ?? path.basename(file), weights: raw.weights, curves: raw.postPositionCurves };
  }
  return { label: path.basename(file), weights: raw as NormalizationWeights };
}

async function main() {
  const args = process.argv.slice(2);
  const holdoutIdx = args.indexOf('--holdout');
  const holdoutFrac = holdoutIdx >= 0 ? Number(args[holdoutIdx + 1]) : 0.2;
  const rest = args.filter((a, i) =>
    holdoutIdx < 0 || (a !== '--holdout' && i !== holdoutIdx + 1)
  );

  // First positional arg is always the dataset; the rest are config files.
  const datasetPath = rest.shift() ?? 'calibration-dataset-6mo.json';
  const configFiles = rest;

  if (configFiles.length === 0) {
    console.log('Usage: npx tsx scripts/eval-holdout.ts [dataset.json] [--holdout 0.2] config.json …');
    process.exit(1);
  }

  const dataset = loadDataset(datasetPath, { primeDriverRatings: false });
  const { train, holdout } = chronologicalHoldout(dataset, holdoutFrac, 6);
  primeDriverRatings(train);
  const races = holdout.reduce((s, d) => s + d.races.length, 0);
  console.log(`Holdout: ${holdout.length} dates / ${races} races (${holdout[0].date} … ${holdout[holdout.length - 1].date})\n`);

  const configs: Config[] = [
    { label: 'DEFAULT_WEIGHTS', weights: DEFAULT_WEIGHTS },
    ...configFiles.map(loadConfig),
  ];

  // Every config is scored on the same holdout, so one set of baseline lines
  // describes all of them. Captured from the first evaluation.
  let baselines: any;

  for (const cfg of configs) {
    const e = await evaluateWeights(holdout, cfg.weights, cfg.curves);
    baselines ??= e.baselines;
    // No edge column here on purpose. It used to subtract the hybrid baseline,
    // which is the streck favourite in 45% of races, and so overstated the
    // margin. Compare against ODDS FAVOURITE below.
    console.log(`${cfg.label.padEnd(45)} MRR=${e.winnerMRR.toFixed(4)}  win=${(e.winAccuracy * 100).toFixed(1)}%  ${e.baselines.hybrid.modelCorrect + (e.winTotal - e.baselines.hybrid.races)}/${e.winTotal}  top3=${(e.winnerTop3Accuracy * 100).toFixed(1)}%  rankMAE=${e.rankMAE.toFixed(2)}`);
  }

  // Backing the favourite already wins roughly a third of Swedish trotting
  // races, so a model win rate without these lines is unanchored. Three of
  // them, because they are three different claims.
  if (baselines) {
    console.log('');
    for (const [key, label] of [
      ['odds',   'ODDS FAVOURITE (primary)'],
      ['bets',   'BETTING FAVOURITE (streck)'],
      ['hybrid', 'LEGACY HYBRID (not a market)'],
    ] as [string, string][]) {
      const b = baselines[key];
      if (b?.winAccuracy == null) { console.log(`${label.padEnd(45)} no usable data`); continue; }
      const modelHere = (100 * b.modelCorrect / b.races).toFixed(1);
      const gap = (100 * (b.modelCorrect - b.correct) / b.races).toFixed(1);
      console.log(`${label.padEnd(45)} win=${(b.winAccuracy * 100).toFixed(1)}%  ${b.correct}/${b.races}` +
        `   model on the same races ${modelHere}%  (${(Number(gap) >= 0 ? '+' : '')}${gap}pp)`);
    }
    const cover = baselines.odds?.races ?? 0;
    console.log(`
  ${cover} of ${races} races have complete odds for every ranked horse` +
      ` (${(100 * cover / races).toFixed(0)}%). LEGACY HYBRID answers the rest with streck,` +
      ` which is why it scores lower and must not be read as "the market".`);
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
