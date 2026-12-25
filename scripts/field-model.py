"""Refit the frozen field model or summarize a paired replay from field-model.ts."""
import json
import sys
import numpy as np


def refit(data):
    from scipy.optimize import minimize

    races = data['races']
    rows = [row for race in races for row in race['rows']]
    sizes = [len(r['rows']) for r in races]
    starts = np.cumsum([0] + sizes[:-1])
    ids = np.repeat(np.arange(len(races)), sizes)
    wins = np.array([row['win'] for row in rows])
    times = np.array([row['time'] for row in rows], dtype=float)
    timed = np.isfinite(times)
    print(f'{len(races)} races, {len(rows)} starters, {timed.sum()} recorded times')
    for model, weights in data['coefficients'].items():
        x = np.array([[row['x'][key] for key in weights] for row in rows])
        if model == 'time':
            x = x[timed]

        def objective(w):
            if model == 'time':
                residual = x @ w - times[timed]
                root = np.sqrt(residual ** 2 + 0.1)
                return root.sum() + 5 * w @ w, x.T @ (residual / root) + 10 * w
            score = x @ w
            strength = np.exp(-score)
            total = np.add.reduceat(strength, starts)
            loss = np.log(total).sum() + score @ wins + 40 * w @ w
            gradient = x.T @ (wins - strength / total[ids]) + 80 * w
            return loss, gradient

        fit = minimize(objective, np.zeros(len(weights)), jac=True, method='BFGS')
        if not np.all(np.isfinite(fit.x)) or np.max(np.abs(fit.jac)) > 1e-3:
            raise RuntimeError(fit.message)
        print(model, dict(zip(weights, fit.x.round(4).tolist())))


def summarize(races, intervals=False):
    for name in ('V43', 'V44', 'field'):
        rows = [race['predictions'][name] for race in races]
        rank = np.array([row['rank'] for row in rows])

        def total(key):
            return sum(row[key] for row in rows)

        def ratio(key, count):
            return round(total(key) / total(count), 4) if total(count) else None

        print(name, {
            'wins': int(sum(rank == 1)), 'top1': round(float(np.mean(rank == 1)), 4),
            'top3': round(float(np.mean(rank <= 3)), 4), 'top5': round(float(np.mean(rank <= 5)), 4),
            'pickPlaced': round(total('pickPlaced') / len(rows), 4),
            'MRR': round(float(np.mean(1 / rank)), 4),
            'logLoss': round(total('loss') / len(rows), 4),
            'Brier': round(total('brier') / len(rows), 4),
            'rankMAE': ratio('rankError', 'placed'), 'timed': total('timed'),
            'timeMAE': ratio('timeError', 'timed'),
        })
    if not intervals:
        return

    # Paired date bootstrap keeps races on a single card together.
    dates, idx = np.unique([race['date'] for race in races], return_inverse=True)
    draws = np.random.default_rng(20261225).integers(len(dates), size=(10000, len(dates)))

    def resample(values):
        return np.bincount(idx, weights=values)[draws].sum(axis=1)

    n = resample(np.ones(len(races)))
    for ref in ('V43', 'V44'):
        pairs = [(r['predictions']['field'], r['predictions'][ref]) for r in races]
        wins = resample([int(a['rank'] == 1) - int(b['rank'] == 1) for a, b in pairs])
        losses = resample([a['loss'] - b['loss'] for a, b in pairs])
        print('95% vs', ref, 'wins (pp)', np.percentile(100 * wins / n, [2.5, 97.5]).round(2),
              'log loss', np.percentile(losses / n, [2.5, 97.5]).round(4))


if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf-8') as file:
        report = json.load(file)
    if report['mode'] == 'features':
        refit(report)
    else:
        included = report['races']
        print('All', len(included), 'excluded', len(report['excluded']))
        summarize(included, intervals=True)
        for game in sorted({race['game'] for race in included}):
            subset = [race for race in included if race['game'] == game]
            print(game, len(subset))
            summarize(subset)
