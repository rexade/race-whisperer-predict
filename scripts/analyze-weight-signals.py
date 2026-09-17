"""Chronological, market-conditional and production-grid tests of all 25 weights."""
import os

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
os.environ.setdefault('OMP_NUM_THREADS', '1')

import argparse
import hashlib
import importlib.util
import json
import platform
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import scipy
from scipy.stats import binomtest, permutation_test

spec = importlib.util.spec_from_file_location('measurement', Path(__file__).with_name('measure-residual.py'))
measurement = importlib.util.module_from_spec(spec)
spec.loader.exec_module(measurement)
SEED = measurement.SEED
DRAWS = 20000


def holm(pvalues):
    """Holm step-down adjusted p-values, in the original endpoint order."""
    values = np.asarray(pvalues, float)
    if np.any(~np.isfinite(values)) or np.any((values < 0) | (values > 1)):
        raise ValueError('Invalid p-values')
    order = np.argsort(values, kind='stable')
    adjusted = np.empty(len(values))
    adjusted[order] = np.minimum(1, np.maximum.accumulate(values[order] * np.arange(len(values), 0, -1)))
    return adjusted.tolist()


def centered_feature(races, index, snapshot=None):
    columns, varied = [], 0
    for race in races:
        values = np.array([h['weightFeatures'][index] if snapshot is None else snapshot.get(h['driver'], 0)
                           for h in race['horses']], float)
        if not np.all(np.isfinite(values)):
            raise ValueError('Nonfinite production feature')
        varied += int(np.ptp(values) > 1e-12)
        # Exact zero avoids treating numerical centering noise as a signal.
        columns.extend(values - values.mean() if np.ptp(values) > 1e-12 else np.zeros(len(values)))
    return np.asarray(columns, float), varied


def matrices(train, test, index, bundle):
    if max(r['date'] for r in train) >= min(r['date'] for r in test):
        raise ValueError('Overlapping training/test dates')
    a, b = measurement.eligible(train), measurement.eligible(test)
    cutoff = min(r['date'] for r in test)
    snapshot = bundle['driverStrengthByCutoff'][cutoff] if bundle['manifest']['featureNames'][index] == 'driverEmpirical' else None
    x, varied_train = centered_feature(a, index)
    y, varied_test = centered_feature(b, index, snapshot)
    scale = float(np.sqrt(np.mean(x * x)))
    keep = scale > 1e-12
    return measurement.pack(a, (x / scale)[:, None] if keep else np.empty((len(x), 0))), \
        measurement.pack(b, (y / scale)[:, None] if keep else np.empty((len(y), 0))), \
        {'scale': scale, 'active': keep, 'variedTrainRaces': varied_train, 'variedTestRaces': varied_test}


def market_fit(train, test, index, bundle):
    inner = [matrices(a, b, index, bundle)[:2] for a, b in measurement.boundaries(train, 2, .6)]
    trials = []
    for lam in measurement.LAMBDAS:
        losses = []
        for a, b in inner:
            beta, _ = measurement.fit(a, True, lam)
            losses.extend(row['nll'] for row in measurement.predict(b, beta, True, 'validation'))
        trials.append({'lambda': lam, 'winnerNll': float(np.mean(losses)), 'races': len(losses)})
    best_loss = min(t['winnerNll'] for t in trials)
    chosen = next(t for t in trials if t['winnerNll'] <= best_loss + 1e-12)
    a, b, scaler = matrices(train, test, index, bundle)
    beta, iterations = measurement.fit(a, True, chosen['lambda'])
    name = bundle['manifest']['featureNames'][index]
    rows = measurement.predict(b, beta, True, f'A:{name}')
    return rows, {'lambda': chosen['lambda'], 'beta': beta.tolist(), 'scaler': scaler,
                  'iterations': iterations, 'validation': trials, 'trainRaces': len(a['races'])}


def choose_weight(trials, current, varied):
    if not varied:
        return current
    return min(trials, key=lambda t: (-t['hits'], abs(t['weight'] - current), t['weight']))['weight']


def grid_rows(races, grid, name=None, value=None, candidates=None):
    rows = []
    index = candidates.index(value) if name is not None else None
    for r in measurement.eligible(races):
        item = grid[r['raceId']]
        pick = item['baseline'] if name is None else item['picks'][name][index]
        rows.append({'raceId': r['raceId'], 'date': r['date'], 'winner': r['winner'],
                     'pick': pick, 'nll': None, 'probabilities': None, 'label': 'V43' if name is None else name})
    return rows


def tune_grid(train, name, index, label, bundle, grids):
    candidates = bundle['manifest']['grids'][name]
    trials = []
    for weight in candidates:
        rows = []
        for i, (_, validation) in enumerate(measurement.boundaries(train, 2, .6), 1):
            rows.extend(grid_rows(validation, grids[f'{label}.inner{i}'], name, weight, candidates))
        trials.append({'weight': weight, 'hits': sum(r['pick'] == r['winner'] for r in rows), 'races': len(rows)})
    _, varied = centered_feature(measurement.eligible(train), index)
    selected = choose_weight(trials, bundle['manifest']['weights'][name], varied)
    return selected, {'weight': selected, 'validation': trials, 'variedTrainRaces': varied}


def uncertainty(dates, differences):
    grouped = {}
    for date, difference in zip(dates, differences):
        cell = grouped.setdefault(date, [0., 0.])
        cell[0] += float(difference)
        cell[1] += 1
    totals = np.array([grouped[d] for d in sorted(grouped)], float)
    if np.all(np.abs(totals[:, 0]) < 1e-12):
        return {'dateBootstrap95': [0., 0.], 'datePermutationP': 1., 'bootstrapDegenerate': True}
    rng = np.random.default_rng(SEED)
    samples = []
    for _ in range(DRAWS // 250):
        draws = rng.integers(0, len(totals), (250, len(totals)))
        sums = totals[draws].sum(axis=1)
        samples.extend(sums[:, 0] / sums[:, 1])
    ci = np.quantile(samples, [.025, .975]).tolist()
    nonzero = totals[np.abs(totals[:, 0]) >= 1e-12, 0]
    p = float(permutation_test((nonzero,), np.sum, permutation_type='samples', vectorized=True,
                              n_resamples=DRAWS, batch=250, alternative='two-sided',
                              random_state=np.random.default_rng(SEED)).pvalue) if len(nonzero) >= 2 else 1.
    return {'dateBootstrap95': ci, 'datePermutationP': p, 'bootstrapDegenerate': bool(np.isclose(*ci))}


def paired(model, reference, infer=False):
    refs = {r['raceId']: r for r in reference}
    if len(refs) != len(reference) or len({r['raceId'] for r in model}) != len(model):
        raise ValueError('Duplicate prediction')
    if set(refs) != {r['raceId'] for r in model}:
        raise ValueError('Comparisons must use identical races')
    dates, differences, nll_gain = [], [], []
    ah = bh = agree = agree_hits = ao = bo = neither = 0
    for a in model:
        b = refs[a['raceId']]
        if (a['date'], a['winner']) != (b['date'], b['winner']):
            raise ValueError('Prediction identity mismatch')
        x, y = int(a['pick'] == a['winner']), int(b['pick'] == b['winner'])
        ah += x
        bh += y
        dates.append(a['date'])
        differences.append(x - y)
        if a['pick'] == b['pick']:
            agree += 1
            agree_hits += x
        elif x:
            ao += 1
        elif y:
            bo += 1
        else:
            neither += 1
        if a['nll'] is not None and b['nll'] is not None:
            nll_gain.append(b['nll'] - a['nll'])
    n = len(model)
    if not n:
        raise ValueError('Empty comparison')
    assert ah - bh == ao - bo
    report = {'races': n, 'dates': len(set(dates)), 'modelHits': ah, 'referenceHits': bh,
              'advantagePp': 100 * (ah - bh) / n, 'agreement': agree, 'agreementHits': agree_hits,
              'disagreements': n - agree, 'modelOnlyWins': ao, 'referenceOnlyWins': bo,
              'neitherWinsInDisagreements': neither,
              'mcnemarExactP': float(binomtest(ao, ao + bo, .5).pvalue) if ao + bo else 1.}
    if infer:
        report['accuracyInference'] = uncertainty(dates, differences)
        report['accuracyInference']['dateBootstrap95Pp'] = [100 * x for x in report['accuracyInference']['dateBootstrap95']]
    if len(nll_gain) == n:
        report.update({'winnerNllGain': float(np.mean(nll_gain)),
                       'modelWinnerNll': float(np.mean([r['nll'] for r in model])),
                       'referenceWinnerNll': float(np.mean([r['nll'] for r in reference]))})
        if infer:
            report['nllInference'] = uncertainty(dates, nll_gain)
    return report


def effect_coverage(races, index):
    races = [r for r in races if all(h.get('weightFeatures') is not None for h in r['horses'])]
    def count(rows):
        _, varied = centered_feature(rows, index)
        values = [h['weightFeatures'][index] for r in rows for h in r['horses']]
        return {'races': len(rows), 'horses': len(values), 'variedRaces': varied,
                'nonzeroHorses': sum(abs(v) > 1e-12 for v in values),
                'minimum': min(values) if values else None, 'maximum': max(values) if values else None}
    return {'all': count(races), 'byYear': {year: count([r for r in races if r['date'][:4] == year])
                                           for year in sorted({r['date'][:4] for r in races})}}


def validate_contexts(bundle, grids, train, holdout):
    contexts = bundle['manifest']['contexts']
    for i, (a, b) in enumerate([*measurement.boundaries(train), (train, holdout)]):
        label = 'final' if i == 5 else f'fold{i + 1}'
        blocks = [(f'{label}.test', a, b)] + [(f'{label}.inner{j}', x, y)
                 for j, (x, y) in enumerate(measurement.boundaries(a, 2, .6), 1)]
        for name, x, y in blocks:
            assert contexts[name] == {'trainThrough': max(r['date'] for r in x),
                                      'testFrom': min(r['date'] for r in y), 'testThrough': max(r['date'] for r in y)}
            assert set(grids[name]) == {r['raceId'] for r in measurement.eligible(y)}
            for race in measurement.eligible(y):
                item = grids[name][race['raceId']]
                keys = {h['key'] for h in race['horses']}
                assert item['baseline'] in keys
                for weight in bundle['manifest']['featureNames']:
                    candidates = bundle['manifest']['grids'][weight]
                    assert len(item['picks'][weight]) == len(candidates)
                    assert all(p in keys for p in item['picks'][weight])
                    assert item['picks'][weight][candidates.index(bundle['manifest']['weights'][weight])] == item['baseline']


def markdown(report):
    lines = ['# All 25 Weight Signals', '',
             'Historical closing-price audit on reused data. Production weights unchanged.', '',
             'A: one signed signal added to fixed log odds. B: one V43 weight selected on earlier dates. '
             'C: remove that V43 weight. Accuracy differences are paired; positive favors A/B/C.', '',
             '| Weight | Current | Varied races | A vs odds, rolling pp | A vs odds, final pp | B vs V43, rolling pp | B vs V43, final pp | Final B weight | C vs V43, final pp |',
             '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
    for name, item in report['weights'].items():
        a, b = item['rolling'], item['holdout']
        lines.append(f'| {name} | {item["default"]} | {item["coverage"]["all"]["variedRaces"]} | '
                     f'{a["market"]["advantagePp"]:+.2f} | {b["market"]["advantagePp"]:+.2f} | '
                     f'{a["retuned"]["advantagePp"]:+.2f} | {b["retuned"]["advantagePp"]:+.2f} | '
                     f'{item["finalFit"]["retuned"]["weight"]} | {b["ablation"]["advantagePp"]:+.2f} |')
    lines += ['', '## Full Endpoint Details', '',
              'Intervals below are pointwise, not simultaneous. Holm p adjusts 100 endpoints per partition. '
              'Exact McNemar p is unadjusted and assumes independent race pairs. '
              'Date-level resampling does not correct past model selection or cross-date dependence.', '']
    for name, item in report['weights'].items():
        lines += [f'### {name}', '', item['interpretation'], '',
                  '| Partition / comparison | Hits | Reference | Difference pp | 95% date CI pp | Disagreements: model / ref / neither | Exact p | Date p | Holm p |',
                  '|---|---:|---:|---:|---|---|---:|---:|---:|']
        for partition in ('rolling', 'holdout'):
            for kind in ('market', 'retuned', 'ablation'):
                r = item[partition][kind]
                stats = r['accuracyInference']
                lo, hi = stats['dateBootstrap95Pp']
                lines.append(f'| {partition} {kind} | {r["modelHits"]}/{r["races"]} | {r["referenceHits"]} | '
                             f'{r["advantagePp"]:+.2f} | [{lo:+.2f}, {hi:+.2f}] | '
                             f'{r["modelOnlyWins"]} / {r["referenceOnlyWins"]} / {r["neitherWinsInDisagreements"]} | '
                             f'{r["mcnemarExactP"]:.4f} | {stats["datePermutationP"]:.4f} | {stats["holmP"]:.4f} |')
            r = item[partition]['market']
            lo, hi = r['nllInference']['dateBootstrap95']
            lines.append(f'\n{partition} A NLL improvement: {r["winnerNllGain"]:+.6f}, '
                         f'95% CI [{lo:+.6f}, {hi:+.6f}], Holm p={r["nllInference"]["holmP"]:.4f}.\n')
        lines += ['', '| Fold | A edge vs odds pp | A beta | A lambda | B edge vs V43 pp | B weight | C edge vs V43 pp |',
                  '|---|---:|---:|---|---:|---:|---:|']
        for i, fold in enumerate(item['folds'], 1):
            lines.append(f'| {i} | {fold["market"]["againstOdds"]["advantagePp"]:+.2f} | '
                         f'{fold["market"]["beta"]} | {fold["market"]["lambda"]} | '
                         f'{fold["retuned"]["againstV43"]["advantagePp"]:+.2f} | {fold["retuned"]["weight"]} | '
                         f'{fold["ablation"]["againstV43"]["advantagePp"]:+.2f} |')
        lines.append('')
    lines += ['## Limits And Reproduction', '',
              '- No claim that nonsignificance proves absence of signal. Rare effects may be underpowered.',
              '- This tests all 25 implemented transforms, not all interactions, transformations or weight magnitudes.',
              '- Historical annual aggregates lack point-in-time capture timestamps. Live validity remains unresolved.',
              '- Zero adjustment or no within-race variation is not synonymous with missing source data.',
              '- A zero default makes C a no-op. It does not prevent A or B from finding a signal.',
              '- The final 604 races and earlier V43 development data have already been inspected.',
              '- All validation trials and yearly effect coverage are in summary.json. Picks and probabilities are in predictions.jsonl.',
              '- See docs/weight-signal-protocol-2026-09-15.md for the fixed protocol and method references.', '',
              '```powershell', 'npx tsx scripts/prepare-weight-signals.ts --out reports/new-weight-audit',
              'python scripts/analyze-weight-signals.py --input reports/new-weight-audit/input.json',
              'npx tsx scripts/verify-weight-signals.ts --run reports/new-weight-audit', '```', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', default='reports/weight-signals-2026-09-15/input.json')
    args = parser.parse_args()
    source = Path(args.input)
    out = source.parent
    for name in ('summary.json', 'predictions.jsonl', 'report.md'):
        if (out / name).exists():
            raise FileExistsError('Existing results are immutable; use a fresh run directory')
    bundle = json.loads(source.read_text(encoding='utf-8'))
    for file in ('scripts/analyze-weight-signals.py', 'scripts/measure-residual.py', 'scripts/weight-signal-data.ts',
                 'docs/weight-signal-protocol-2026-09-15.md'):
        if hashlib.sha256(Path(file).read_bytes()).hexdigest() != bundle['manifest']['sourceSha256'][file]:
            raise ValueError(f'Source changed after export: {file}')
    grid_file = out / 'candidates.jsonl'
    if hashlib.sha256(grid_file.read_bytes()).hexdigest() != bundle['manifest']['candidateSha256']:
        raise ValueError('Candidate artifact changed')
    grids = {}
    with grid_file.open(encoding='utf-8') as handle:
        for line in handle:
            row = json.loads(line)
            context = grids.setdefault(row['context'], {})
            if row['raceId'] in context:
                raise ValueError('Duplicate candidate race')
            context[row['raceId']] = row
    races = bundle['races']
    if len({r['raceId'] for r in races}) != len(races):
        raise ValueError('Duplicate race')
    for race in races:
        assert race['horses'] == sorted(race['horses'], key=lambda h: (h['startNumber'], h['key']))
        assert race['completeOdds'] == (len(race['horses']) >= 2 and all(
            h['odds'] is not None and np.isfinite(h['odds']) and h['odds'] > 1 for h in race['horses']))
    cutoff = bundle['manifest']['holdoutStart']
    train, holdout = [r for r in races if r['date'] < cutoff], [r for r in races if r['date'] >= cutoff]
    validate_contexts(bundle, grids, train, holdout)
    outer = [*measurement.boundaries(train), (train, holdout)]
    names = bundle['manifest']['featureNames']
    assert len(names) == 25 and set(names) == set(bundle['manifest']['weights'])
    report = {'createdAt': datetime.now(timezone.utc).isoformat(), 'manifest': bundle['manifest'],
              'inputSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
              'versions': {'python': platform.python_version(), 'numpy': np.__version__, 'scipy': scipy.__version__},
              'protocol': {'seed': SEED, 'draws': DRAWS, 'lambdas': measurement.LAMBDAS,
                           'multiplicity': 'Holm over 100 endpoints per partition; reused history remains exploratory'},
              'coverage': {'races': len(races), 'eligibleRaces': len(measurement.eligible(races)),
                           'horses': sum(len(r['horses']) for r in races),
                           'excluded': [{'raceId': r['raceId'], 'reason': r['exclusion'] or 'incomplete_odds'}
                                        for r in races if r['exclusion'] or not r['completeOdds']]},
              'baselines': {}, 'weights': {}}
    reference = {'rolling': {'odds': [], 'v43': []}, 'holdout': {'odds': [], 'v43': []}}
    with (out / 'predictions.jsonl').open('x', encoding='utf-8') as output:
        def emit(rows, partition, fold, kind, weight=None):
            for row in rows:
                output.write(json.dumps({**row, 'partition': partition, 'fold': fold, 'kind': kind, 'weight': weight}, allow_nan=False) + '\n')

        for i, (_, b) in enumerate(outer):
            label = 'final' if i == 5 else f'fold{i + 1}'
            partition = 'holdout' if i == 5 else 'rolling'
            odds = measurement.baseline(measurement.eligible(b), 'ODDS')
            v43 = grid_rows(b, grids[f'{label}.test'])
            for kind, rows in (('odds', odds), ('v43', v43)):
                reference[partition][kind].extend(rows)
                emit(rows, partition, i + 1, kind)
        for partition in reference:
            report['baselines'][partition] = paired(reference[partition]['v43'], reference[partition]['odds'], True)
        for index, name in enumerate(names):
            item = {'default': bundle['manifest']['weights'][name], 'coverage': effect_coverage(races, index),
                    'interpretation': 'Tests this production transform individually; interactions are not exhausted.', 'folds': []}
            if name == 'raceDistanceAdjustment':
                item['interpretation'] = 'Race-constant shift: no exact within-race winner information. Ablation may change rounding ties.'
            elif name == 'oddsLive':
                item['interpretation'] = 'A tests reshaping of the same market prices, not independent horse information.'
            elif item['default'] == 0:
                item['interpretation'] += ' Currently inactive; ablation is a no-op.'
            predictions = {p: {k: [] for k in ('market', 'retuned', 'ablation')} for p in reference}
            for i, (a, b) in enumerate(outer):
                label = 'final' if i == 5 else f'fold{i + 1}'
                partition = 'holdout' if i == 5 else 'rolling'
                odds = measurement.baseline(measurement.eligible(b), 'ODDS')
                v43 = grid_rows(b, grids[f'{label}.test'])
                market, fit = market_fit(a, b, index, bundle)
                selected, grid_fit = tune_grid(a, name, index, label, bundle, grids)
                tuned = grid_rows(b, grids[f'{label}.test'], name, selected, bundle['manifest']['grids'][name])
                removed = grid_rows(b, grids[f'{label}.test'], name, 0, bundle['manifest']['grids'][name])
                fit['againstOdds'] = paired(market, odds)
                grid_fit.update({'againstV43': paired(tuned, v43), 'againstOdds': paired(tuned, odds)})
                fold_report = {'boundary': bundle['manifest']['contexts'][f'{label}.test'], 'market': fit,
                               'retuned': grid_fit, 'ablation': {'againstV43': paired(removed, v43), 'againstOdds': paired(removed, odds)}}
                if i == 5:
                    item['finalFit'] = fold_report
                else:
                    item['folds'].append(fold_report)
                for kind, rows in (('market', market), ('retuned', tuned), ('ablation', removed)):
                    predictions[partition][kind].extend(rows)
                    emit(rows, partition, i + 1, kind, name)
            for partition in reference:
                item[partition] = {kind: paired(rows, reference[partition]['odds' if kind == 'market' else 'v43'], True)
                                   for kind, rows in predictions[partition].items()}
            report['weights'][name] = item
            print(f'{index + 1}/25 {name}: A {item["rolling"]["market"]["advantagePp"]:+.2f}/'
                  f'{item["holdout"]["market"]["advantagePp"]:+.2f}pp; B '
                  f'{item["rolling"]["retuned"]["advantagePp"]:+.2f}/{item["holdout"]["retuned"]["advantagePp"]:+.2f}pp', flush=True)
    for partition in reference:
        endpoints = []
        for item in report['weights'].values():
            endpoints.extend(item[partition][kind]['accuracyInference'] for kind in ('market', 'retuned', 'ablation'))
            endpoints.append(item[partition]['market']['nllInference'])
        assert len(endpoints) == 100
        for endpoint, adjusted in zip(endpoints, holm([s['datePermutationP'] for s in endpoints])):
            endpoint['holmP'] = adjusted
    report['predictionsSha256'] = hashlib.sha256((out / 'predictions.jsonl').read_bytes()).hexdigest()
    measurement.write_json(out / 'summary.json', report)
    with (out / 'report.md').open('x', encoding='utf-8') as handle:
        handle.write(markdown(report))
    print(f'Report: {out / "report.md"}', flush=True)


if __name__ == '__main__':
    main()
