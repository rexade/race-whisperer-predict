/**
 * Export RAW inputs, not the model's own adjustments.
 *
 * scripts/export-features.ts writes the per-factor breakdown -- the output of
 * calculateFormAdjustment, calculateLayoffPenalty and the rest, already through
 * their tanh curves, caps and baselines. A learner fed that can only re-weight
 * decisions the hand-written model already made; it cannot recover information
 * those transforms discarded, so a null result there says nothing about whether
 * the information exists. That distinction invalidated an earlier conclusion in
 * this repo that a gradient-boosted model found no headroom.
 *
 * This writes what the transforms see. In particular the FULL time sequence:
 * production collapses it to a mean of the most recent three
 * (horseProcessing.ts), which cannot distinguish 73/72/71 from 71/72/73.
 *
 * No model is run, so this is fast and carries no weighting assumptions.
 *
 *   npx tsx scripts/export-raw-features.ts [--out data/raw-features.csv]
 */
import * as fs from 'fs';
import { chronologicalHoldout } from '../src/services/calibration/datasetSplits';
import { loadDataset } from './cli-common';

const arg = (f: string) => { const i = process.argv.indexOf(f); return i >= 0 ? process.argv[i + 1] : undefined; };
const secs = (t: any) => (t ? t.minutes * 60 + t.seconds + (t.tenths ?? 0) / 10 : NaN);
const dayGap = (a: string, b: string) => (new Date(a).getTime() - new Date(b).getTime()) / 86400000;
const mean = (a: number[]) => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const med = (a: number[]) => (a.length ? [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] : NaN);

const COLS = [
  'raceId', 'date', 'split', 'won',
  'fieldSize', 'raceDistance', 'volte',
  't1', 't2', 't3', 't4', 't5', 'mean3', 'mean5', 'best5', 'median5', 'slope', 'sd', 'nTimes',
  'daysSince1', 'gap12', 'gap23', 'sameDistMean', 'sameMethodMean',
  'postPosition', 'tillagg', 'age', 'isMare', 'isGelding',
  'startPoints', 'placePct', 'winPct', 'earningsPerStart',
  'shoesFront', 'shoesBack', 'shoeChanged', 'sulkyAmerican',
  'driverWinPct', 'driverExperience',
  'place1', 'place2', 'place3',
  'liveOdds', 'logPOdds', 'logPSpel', 'marketRank',
];

async function main() {
  const out = arg('--out') ?? 'data/raw-features.csv';
  const ds = loadDataset(arg('--dataset') ?? 'calibration-dataset-5y.json', { primeDriverRatings: false });
  const { holdout } = chronologicalHoldout(ds, 0.2, 6);
  const holdoutDates = new Set((holdout as any[]).map(d => d.date));

  const rows: (string | number)[][] = [];
  for (const day of ds as any[]) {
    for (const race of day.races) {
      const rd = race.raceData ?? {};
      const horses = rd.horses ?? [];
      if (!horses.length || !race.actualResults) continue;

      let winner: string | undefined;
      for (const [k, v] of race.actualResults) if (v.position === 1) { winner = k; break; }
      if (!winner) continue;

      const timesByHorse = new Map<number, any[]>();
      for (const e of race.rawKmTimes ?? []) timesByHorse.set(e.horseId, e.allTimes ?? []);

      // Market probabilities with the overround removed, computed once per race.
      const priced = horses.filter((h: any) => typeof h.liveOdds === 'number' && h.liveOdds > 1);
      if (priced.length < 4) continue;
      let total = 0;
      const rawP = new Map<string, number>();
      for (const h of priced) { const v = 1 / h.liveOdds; rawP.set(h.horseKey, v); total += v; }
      const spelTotal = horses.reduce((s: number, h: any) => s + Math.max(h.betDistribution ?? 0, 0.1), 0);
      const mktRank = new Map<string, number>();
      [...priced].sort((a: any, b: any) => a.liveOdds - b.liveOdds)
        .forEach((h: any, i: number) => mktRank.set(h.horseKey, i + 1));

      for (const h of horses) {
        const p = rawP.get(h.horseKey);
        if (p === undefined) continue;

        const all = (timesByHorse.get(h.horseId) ?? []).filter((t: any) => t.valid !== false);
        const t = all.map((x: any) => secs(x.normalizedTime)).filter(Number.isFinite);
        if (t.length === 0) continue;

        // Trend over the recent starts: positive means getting slower.
        const n = Math.min(t.length, 5);
        const xs = Array.from({ length: n }, (_, i) => i);
        const mx = mean(xs);
        const my = mean(t.slice(0, n));
        const denom = xs.reduce((s, x) => s + (x - mx) ** 2, 0);
        const slope = n >= 2 && denom > 0
          ? xs.reduce((s, x, i) => s + (x - mx) * (t[i] - my), 0) / denom
          : 0;
        const sd = n >= 2 ? Math.sqrt(t.slice(0, n).reduce((s, v) => s + (v - my) ** 2, 0) / n) : 0;

        const sameDist = all
          .filter((x: any) => Math.abs((x.distance ?? 0) - (rd.distance ?? 0)) < 200)
          .map((x: any) => secs(x.normalizedTime)).filter(Number.isFinite);
        const sameMethod = all
          .filter((x: any) => (x.startMethod ?? '') === (rd.startMethod ?? ''))
          .map((x: any) => secs(x.normalizedTime)).filter(Number.isFinite);
        const places = all.slice(0, 3).map((x: any) => x.finishOrder ?? '');

        rows.push([
          race.raceId, day.date, holdoutDates.has(day.date) ? 'holdout' : 'train',
          h.horseKey === winner ? 1 : 0,
          horses.length, rd.distance ?? 0, /volt/i.test(rd.startMethod ?? '') ? 1 : 0,
          t[0] ?? '', t[1] ?? '', t[2] ?? '', t[3] ?? '', t[4] ?? '',
          mean(t.slice(0, 3)), mean(t.slice(0, 5)), Math.min(...t.slice(0, 5)), med(t.slice(0, 5)),
          slope, sd, t.length,
          all[0]?.raceDate ? dayGap(day.date, all[0].raceDate) : '',
          all[1]?.raceDate ? dayGap(all[0].raceDate, all[1].raceDate) : '',
          all[2]?.raceDate ? dayGap(all[1].raceDate, all[2].raceDate) : '',
          sameDist.length ? mean(sameDist) : '', sameMethod.length ? mean(sameMethod) : '',
          h.postPosition ?? '', (h.distance ?? 0) - (rd.distance ?? 0),
          h.birthYear ? Number(day.date.slice(0, 4)) - h.birthYear : '',
          h.sex === 'S' ? 1 : 0, h.sex === 'V' ? 1 : 0,
          h.statistics?.startPoints ?? '', h.statistics?.placePercentage ?? '',
          h.statistics?.winPercentage ?? '', h.statistics?.earningsPerStart ?? '',
          h.shoes?.front ? 1 : 0, h.shoes?.back ? 1 : 0,
          (h.shoes?.frontChanged || h.shoes?.backChanged) ? 1 : 0,
          /amerikan/i.test(h.sulky?.type ?? '') ? 1 : 0,
          h.driver?.winPercentage ?? '', h.driver?.experience ?? '',
          places[0], places[1], places[2],
          h.liveOdds, Math.log(p / total),
          Math.log(Math.max(h.betDistribution ?? 0, 0.1) / spelTotal),
          mktRank.get(h.horseKey) ?? '',
        ]);
      }
    }
  }

  fs.writeFileSync(out, [COLS.join(','), ...rows.map(r => r.join(','))].join('\n'));
  const ho = rows.filter(r => r[2] === 'holdout').length;
  console.log(`${rows.length} rows (${rows.length - ho} train / ${ho} holdout), ${COLS.length} columns -> ${out}`);
}

main().catch(e => { console.error(e); process.exit(1); });
