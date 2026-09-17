"""Repeatable, date-blocked comparison of V43, odds and two residual learners.

Run prepare-measurement.ts first. This script never reads results to remove horses.
The input is a historical audit, not an untouched or prospective test dataset.
"""
import os

os.environ.setdefault('OPENBLAS_NUM_THREADS', '1')
os.environ.setdefault('OMP_NUM_THREADS', '1')

import argparse
import hashlib
import json
import platform
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import scipy
from scipy.optimize import minimize
from scipy.stats import binomtest


SEED = 20260915
LAMBDAS = [None, 10.0, 1.0, 0.1, 0.01, 0.001, 0.0001]
BOOTSTRAPS = 20000
MARKET_FIELDS = {'liveOdds', 'odds', 'bets', 'logPOdds', 'logPSpel', 'marketRank', 'finalOdds'}


def write_json(path, value):
    with Path(path).open('x', encoding='utf-8') as handle:
        json.dump(value, handle, indent=2, allow_nan=False)
        handle.write('\n')


def boundaries(races, count=5, initial=0.45):
    """Expanding training windows with disjoint whole-date test blocks."""
    dates = sorted({r['date'] for r in races})
    if len(dates) < count + 4:
        raise ValueError('Too few dates for requested folds')
    first = max(2, int(len(dates) * initial))
    blocks = np.array_split(dates[first:], count)
    for block in blocks:
        start, end = str(block[0]), str(block[-1])
        train = [r for r in races if r['date'] < start]
        test = [r for r in races if start <= r['date'] <= end]
        assert max(r['date'] for r in train) < min(r['date'] for r in test)
        assert not {r['raceId'] for r in train} & {r['raceId'] for r in test}
        yield train, test


def eligible(races):
    return [r for r in races if not r['exclusion'] and r['completeOdds']]


def add_driver_history(train, test):
    """Training features use earlier dates; test uses only the training counts."""
    counts, features = {}, {}
    dates = sorted({r['date'] for r in train})

    def rates(rows):
        for race in rows:
            for horse in race['horses']:
                wins, starts = counts.get(horse['driver'], (0, 0))
                features[(race['raceId'], horse['key'])] = [
                    (wins + 1.2) / (starts + 10), np.log1p(starts),
                ]

    for day in dates:
        rows = [r for r in train if r['date'] == day]
        rates(rows)
        for race in rows:
            if race['exclusion']:
                continue
            for horse in race['horses']:
                if horse['driver'] and horse['hasResult']:
                    wins, starts = counts.get(horse['driver'], (0, 0))
                    counts[horse['driver']] = (wins + int(horse['key'] == race['winner']), starts + 1)
    rates(test)
    return features


def feature_matrix(races, names, driver):
    return np.asarray([
        [np.nan if h['features'][name] is None else h['features'][name] for name in names]
        + driver[(race['raceId'], h['key'])]
        for race in races for h in race['horses']
    ], dtype=float)


def preprocess(train, test):
    """Impute/scale on training only; retain missing-history horses and indicators."""
    finite = np.isfinite(train)
    count = finite.sum(axis=0)
    mu = np.divide(np.where(finite, train, 0).sum(axis=0), count,
                   out=np.zeros(train.shape[1]), where=count > 0)
    centered = np.where(finite, train - mu, 0)
    sd = np.sqrt(np.divide((centered ** 2).sum(axis=0), count,
                           out=np.zeros(train.shape[1]), where=count > 0))
    sd = np.where(sd > 1e-12, sd, 1)

    def transform(values):
        present = np.isfinite(values)
        base = np.where(present, (values - mu) / sd, 0)
        return np.column_stack([base, (~present).astype(float)])

    a, b = transform(train), transform(test)
    keep = a.std(axis=0) > 1e-12
    return a[:, keep], b[:, keep], {
        'mean': mu.tolist(), 'scale': sd.tolist(), 'keep': np.flatnonzero(keep).tolist(),
        'allMissing': np.flatnonzero(count == 0).tolist(),
    }


def pack(races, x):
    sizes = np.array([len(r['horses']) for r in races])
    starts = np.r_[0, sizes.cumsum()[:-1]]
    race_index = np.repeat(np.arange(len(races)), sizes)
    odds = np.array([h['odds'] for r in races for h in r['horses']], float)
    log_raw = -np.log(odds)
    p_total = np.add.reduceat(np.exp(log_raw), starts)
    logp = log_raw - np.repeat(np.log(p_total), sizes)
    y = np.array([h['key'] == r['winner'] for r in races for h in r['horses']], float)
    if not np.all(np.add.reduceat(y, starts) == 1):
        raise ValueError('Each race needs exactly one winner in the full source field')
    return {'races': races, 'x': x, 'starts': starts, 'sizes': sizes, 'index': race_index,
            'logp': logp, 'y': y}


def matrices(train_all, test_all, names):
    if max(r['date'] for r in train_all) >= min(r['date'] for r in test_all):
        raise ValueError('Training and test dates overlap')
    train, test = eligible(train_all), eligible(test_all)
    if not train or not test:
        raise ValueError('Empty complete-odds train/test partition')
    driver = add_driver_history(train_all, test_all)
    a = feature_matrix(train, names, driver)
    b = feature_matrix(test, names, driver)
    a, b, scaler = preprocess(a, b)
    return pack(train, a), pack(test, b), scaler


def objective(beta, data, fixed, lam):
    x, logp = data['x'], data['logp']
    residual = beta if fixed else beta[:-1]
    market_coefficient = 1.0 if fixed else beta[-1]
    score = x @ residual + market_coefficient * logp
    maximum = np.maximum.reduceat(score, data['starts'])
    exp = np.exp(score - maximum[data['index']])
    sums = np.add.reduceat(exp, data['starts'])
    logprob = score - maximum[data['index']] - np.log(sums)[data['index']]
    probability = exp / sums[data['index']]
    n = len(data['races'])
    loss = -float(data['y'] @ logprob) / n + lam * float(residual @ residual) / 2
    error = (probability - data['y']) / n
    gradient = x.T @ error + lam * residual
    if not fixed:
        gradient = np.r_[gradient, logp @ error]
    return loss, gradient


def fit(data, fixed, lam):
    dimensions = data['x'].shape[1]
    training = data if lam is not None else {**data, 'x': data['x'][:, :0]}
    b0 = np.zeros(training['x'].shape[1] + int(not fixed))
    if not fixed:
        b0[-1] = 1.0
    if len(b0):
        result = minimize(objective, b0, args=(training, fixed, lam or 0), jac=True,
                          method='L-BFGS-B', options={'maxiter': 1500, 'ftol': 1e-11, 'gtol': 1e-7})
        if not result.success or not np.all(np.isfinite(result.x)):
            raise RuntimeError(f'Optimizer failed: {result.message}')
        beta, iterations = result.x, int(result.nit)
    else:
        beta, iterations = b0, 0
    if lam is None:
        beta = np.r_[np.zeros(dimensions), beta] if not fixed else np.zeros(dimensions)
    return beta, iterations


def predict(data, beta, fixed, label):
    residual = beta if fixed else beta[:-1]
    coefficient = 1.0 if fixed else float(beta[-1])
    scores = data['x'] @ residual + coefficient * data['logp']
    rows = []
    for race, start, size in zip(data['races'], data['starts'], data['sizes']):
        s = scores[start:start + size]
        s = s - s.max()
        logprob = s - np.log(np.exp(s).sum())
        horses = race['horses']
        index = int(np.argmax(s))
        winner = next(i for i, h in enumerate(horses) if h['key'] == race['winner'])
        rows.append({
            'raceId': race['raceId'], 'date': race['date'], 'winner': race['winner'],
            'label': label, 'pick': horses[index]['key'], 'nll': -float(logprob[winner]),
            'probabilities': {h['key']: float(np.exp(logprob[i])) for i, h in enumerate(horses)},
        })
    return rows


def tune(train, names, fixed):
    folds = [matrices(a, b, names)[:2] for a, b in boundaries(train, count=2, initial=0.60)]
    trials = []
    for lam in LAMBDAS:
        losses = []
        for a, b in folds:
            beta, _ = fit(a, fixed, lam)
            losses.extend(row['nll'] for row in predict(b, beta, fixed, 'validation'))
        trials.append({'lambda': lam, 'winnerNll': float(np.mean(losses)), 'races': len(losses)})
    chosen = min(trials, key=lambda trial: trial['winnerNll'])
    return chosen['lambda'], trials


def baseline(races, source):
    rows = []
    for r in races:
        if r['exclusion']:
            continue
        if source == 'V43':
            if not r.get('v43'):
                continue
            pick, probs, nll = r['v43']['pick'], None, None
        else:
            if not r['completeOdds' if source == 'ODDS' else 'completeBets']:
                continue
            strengths = np.array([1 / h['odds'] if source == 'ODDS' else h['bets'] for h in r['horses']])
            strengths /= strengths.sum()
            pick = r['horses'][int(np.argmax(strengths))]['key']
            probs = {h['key']: float(strengths[i]) for i, h in enumerate(r['horses'])}
            nll = -float(np.log(probs[r['winner']]))
        rows.append({'raceId': r['raceId'], 'date': r['date'], 'winner': r['winner'],
                     'label': source, 'pick': pick, 'probabilities': probs, 'nll': nll})
    return rows


def paired_summary(model, reference):
    by_id = {r['raceId']: r for r in reference}
    pairs = [(r, by_id[r['raceId']]) for r in model if r['raceId'] in by_id]
    if len({a['raceId'] for a, _ in pairs}) != len(pairs):
        raise ValueError('Duplicate predictions')
    if not pairs:
        raise ValueError('No paired races')
    groups = {}
    a_hits = b_hits = agreement = agree_hits = a_only = b_only = neither = 0
    for a, b in pairs:
        assert a['winner'] == b['winner'] and a['date'] == b['date']
        ah, bh = int(a['pick'] == a['winner']), int(b['pick'] == b['winner'])
        a_hits += ah
        b_hits += bh
        if a['pick'] == b['pick']:
            agreement += 1
            agree_hits += ah
        elif ah:
            a_only += 1
        elif bh:
            b_only += 1
        else:
            neither += 1
        cell = groups.setdefault(a['date'], [0, 0])
        cell[0] += ah - bh
        cell[1] += 1
    assert a_hits - b_hits == a_only - b_only
    totals = np.array(list(groups.values()), dtype=float)
    rng = np.random.default_rng(SEED)
    draws = rng.integers(0, len(totals), (BOOTSTRAPS, len(totals)))
    sampled = totals[draws].sum(axis=1)
    ci = np.quantile(100 * sampled[:, 0] / sampled[:, 1], [.025, .975]).tolist()
    n = len(pairs)
    result = {
        'races': n, 'dates': len(groups), 'modelHits': a_hits, 'referenceHits': b_hits,
        'modelAccuracy': a_hits / n, 'referenceAccuracy': b_hits / n,
        'advantagePp': 100 * (a_hits - b_hits) / n, 'dateBootstrap95Pp': ci,
        'bootstrapDegenerate': bool(np.isclose(ci[0], ci[1])),
        'agreement': agreement, 'agreementHits': agree_hits, 'disagreements': n - agreement,
        'modelOnlyWins': a_only, 'referenceOnlyWins': b_only, 'neitherWinsInDisagreements': neither,
        'mcnemarExactP': float(binomtest(a_only, a_only + b_only, .5).pvalue) if a_only + b_only else 1.0,
    }
    if all(a['nll'] is not None and b['nll'] is not None for a, b in pairs):
        result['modelWinnerNll'] = float(np.mean([a['nll'] for a, _ in pairs]))
        result['referenceWinnerNll'] = float(np.mean([b['nll'] for _, b in pairs]))
    return result


def run_fit(train, test, names, fixed, label):
    lam, trials = tune(train, names, fixed)
    a, b, scaler = matrices(train, test, names)
    beta, iterations = fit(a, fixed, lam)
    rows = predict(b, beta, fixed, label)
    report = {
        'trainRaces': len(a['races']), 'testRaces': len(b['races']),
        'trainThrough': max(r['date'] for r in train), 'testFrom': min(r['date'] for r in test),
        'testThrough': max(r['date'] for r in test), 'lambda': lam, 'validation': trials,
        'validationBoundaries': [
            {'trainThrough': max(r['date'] for r in a), 'testFrom': min(r['date'] for r in b),
             'testThrough': max(r['date'] for r in b)}
            for a, b in boundaries(train, count=2, initial=0.60)
        ],
        'marketCoefficient': 1.0 if fixed else float(beta[-1]), 'iterations': iterations,
        'beta': beta.tolist(), 'scaler': scaler,
        'againstOdds': paired_summary(rows, baseline(b['races'], 'ODDS')),
    }
    return rows, report


def markdown(report):
    lines = [
        '# Historical Measurement', '',
        'Previously inspected historical data, evaluated with closing odds. This is not a prospective live test.', '',
        '## Paired Holdout Results', '',
        '| Comparison | Races | Model hits | Reference hits | Difference (pp) | 95% date-bootstrap CI (pp) | Exact McNemar p |',
        '|---|---:|---:|---:|---:|---|---:|',
    ]
    for name, r in report['holdoutComparisons'].items():
        lo, hi = r['dateBootstrap95Pp']
        interval = 'not estimable (degenerate)' if r['bootstrapDegenerate'] else f'[{lo:+.2f}, {hi:+.2f}]'
        lines.append(f'| {name} | {r["races"]} | {r["modelHits"]} | {r["referenceHits"]} | '
                     f'{r["advantagePp"]:+.2f} | {interval} | {r["mcnemarExactP"]:.4f} |')
    lines += ['', '## Disagreements', '', '| Comparison | Different picks | Model only | Reference only | Neither |',
              '|---|---:|---:|---:|---:|']
    for name, r in report['holdoutComparisons'].items():
        lines.append(f'| {name} | {r["disagreements"]} | {r["modelOnlyWins"]} | '
                     f'{r["referenceOnlyWins"]} | {r["neitherWinsInDisagreements"]} |')
    lines += ['', '## Rolling Origin On The Older Training Period', '',
              'V43 was already developed using this period, so V43 is not treated as out of sample here.', '',
              '| Model | Fold | Train through | Test dates | Train / test races | Lambda | Difference vs odds (pp) |',
              '|---|---:|---|---|---|---|---:|']
    for label, experiment in report['experiments'].items():
        for i, f in enumerate(experiment['folds'], 1):
            lines.append(f'| {label} | {i} | {f["trainThrough"]} | {f["testFrom"]} to {f["testThrough"]} | '
                         f'{f["trainRaces"]} / {f["testRaces"]} | {f["lambda"]} | {f["againstOdds"]["advantagePp"]:+.2f} |')
        r = experiment['rollingAgainstOdds']
        lines.append(f'| {label} total | | | | {r["races"]} tested | | {r["advantagePp"]:+.2f} |')
    lines += ['', '## Protocol And Limits', '',
              '- Every active source horse is retained, including horses without history. Missing values are imputed using training data.',
              '- The odds comparison excludes an entire race if any active horse has a missing, non-finite or <=1.00 price.',
              '- Only explicit source scratches are excluded. No horse is removed based on whether it finished or won.',
              '- A single source winner is required; exclusions are counted in summary.json.',
              '- Whole-date splits; all training dates are strictly earlier than test dates.',
              '- Lambda is chosen by winner NLL in two earlier validation blocks, then frozen before each outer test.',
              '- Loss is mean race winner NLL + lambda * squared residual coefficients / 2.',
              '- FIXED fixes the log-odds coefficient at 1; FREE estimates it without a penalty. Neither residual sees odds, streck or market ranks.',
              '- None in the lambda column means no horse residual. This option is selected on validation data, not test results.',
              '- Driver training features use only earlier dates; test driver ratings are frozen from the training partition.',
              '- V43 uses unchanged production weights and driver ratings from the older 80% of dates.',
              '- Accuracy differences are paired. Confidence intervals resample whole dates (20,000 draws).',
              '- A degenerate bootstrap cannot estimate uncertainty from the observed differences; it does not prove equivalence.',
              '- Exact McNemar p-values assume independent race pairs; they are descriptive and unadjusted for multiple comparisons.',
              '- Winner NLL is secondary. No profitability or live-performance claim follows from these accuracy results.',
              '- Historical aggregate inputs have no capture timestamp. Closing-odds results cannot establish performance before a betting deadline.',
              '- This reused holdout is an audit set, not an untouched confirmation set. Intervals do not account for past model selection.', '',
              '## Reproduce', '', '```powershell',
              'npx tsx scripts/prepare-measurement.ts --dataset calibration-dataset-5y.json --out reports/new-measurement/input.json',
              'python scripts/measure-residual.py --input reports/new-measurement/input.json', '```', '',
              'Each run requires a new output path. input.json and summary.json contain dataset/source hashes, settings and versions.',
              'predictions.jsonl contains horse probabilities and picks; summary.json includes every fold and validation candidate.', '',
              'Method references: [exact McNemar](https://www.statsmodels.org/dev/generated/statsmodels.stats.contingency_tables.mcnemar.html), '
              '[time-series evaluation](https://scikit-learn.org/1.1/modules/cross_validation.html).', '']
    return '\n'.join(lines)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', default='reports/measurement-2026-09-15/input.json')
    args = parser.parse_args()
    source = Path(args.input)
    output = source.parent
    targets = [output / name for name in ('summary.json', 'predictions.jsonl', 'report.md')]
    if any(p.exists() for p in targets):
        raise FileExistsError('Use a fresh run directory; existing results are immutable')
    bundle = json.loads(source.read_text(encoding='utf-8'))
    runner_sha = hashlib.sha256(Path(__file__).read_bytes()).hexdigest()
    if bundle['manifest']['sourceSha256']['scripts/measure-residual.py'] != runner_sha:
        raise ValueError('Runner changed after input was prepared; create a new run directory')
    races = bundle['races']
    for r in races:
        r['horses'].sort(key=lambda h: (h['startNumber'], h['key']))
        assert r['completeOdds'] == (len(r['horses']) >= 2 and all(
            h['odds'] is not None and np.isfinite(h['odds']) and h['odds'] > 1 for h in r['horses']))
    names = list(races[0]['horses'][0]['features'])
    if MARKET_FIELDS & set(names):
        raise ValueError('Market fields in residual features')
    cutoff = bundle['manifest']['holdoutStart']
    train = [r for r in races if r['date'] < cutoff]
    holdout = [r for r in races if r['date'] >= cutoff]
    report = {
        'createdAt': datetime.now(timezone.utc).isoformat(), 'manifest': bundle['manifest'],
        'inputExportSha256': hashlib.sha256(source.read_bytes()).hexdigest(),
        'runnerSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
        'versions': {'python': platform.python_version(), 'numpy': np.__version__, 'scipy': scipy.__version__},
        'protocol': {'seed': SEED, 'lambdas': LAMBDAS, 'bootstrapDraws': BOOTSTRAPS,
                     'outerFolds': 5, 'innerFolds': 2, 'horseFeatures': names + ['driverPriorRate', 'logDriverPriorStarts']},
        'coverage': {'sourceRaces': len(races), 'sourceHorses': sum(len(r['horses']) for r in races),
                     'excludedRaces': [{'raceId': r['raceId'], 'reason': r['exclusion']} for r in races if r['exclusion']],
                     'holdoutRaces': len(holdout), 'holdoutOddsRaces': len(eligible(holdout)),
                     'holdoutEstimatedHorses': sum(r.get('v43', {}).get('estimated', 0) for r in holdout)},
        'experiments': {}, 'holdoutComparisons': {},
    }
    records = []
    odds, bets, v43 = baseline(holdout, 'ODDS'), baseline(holdout, 'BETS'), baseline(holdout, 'V43')
    for rows in (odds, bets, v43):
        records.extend({**r, 'partition': 'holdout'} for r in rows)
    report['holdoutComparisons']['V43 vs ODDS'] = paired_summary(v43, odds)
    report['holdoutComparisons']['V43 vs BETS'] = paired_summary(v43, bets)
    for label, fixed in [('FIXED', True), ('FREE', False)]:
        folds, rolling = [], []
        for i, (a, b) in enumerate(boundaries(train), 1):
            rows, fit_report = run_fit(a, b, names, fixed, label)
            folds.append(fit_report)
            rolling.extend(rows)
            records.extend({**r, 'partition': 'rolling', 'fold': i} for r in rows)
            r = fit_report['againstOdds']
            print(f'{label} fold {i}: {fit_report["trainRaces"]}/{r["races"]} '
                  f'lambda={fit_report["lambda"]} edge={r["advantagePp"]:+.2f}pp', flush=True)
        rows, final_fit = run_fit(train, holdout, names, fixed, label)
        records.extend({**r, 'partition': 'holdout'} for r in rows)
        report['experiments'][label] = {'folds': folds, 'finalFit': final_fit,
                                        'rollingAgainstOdds': paired_summary(rolling, baseline(train, 'ODDS'))}
        report['holdoutComparisons'][f'{label} vs ODDS'] = paired_summary(rows, odds)
        report['holdoutComparisons'][f'{label} vs V43'] = paired_summary(rows, v43)
        print(f'{label} holdout: {json.dumps(final_fit["againstOdds"])}', flush=True)
    write_json(targets[0], report)
    with targets[1].open('x', encoding='utf-8') as handle:
        for record in records:
            handle.write(json.dumps(record, allow_nan=False) + '\n')
    with targets[2].open('x', encoding='utf-8') as handle:
        handle.write(markdown(report))
    print(f'Report: {targets[2]}', flush=True)


if __name__ == '__main__':
    main()
