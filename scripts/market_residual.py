"""
Can a model earn the right to overrule the odds favourite?

Two experiments the ordinary ML runs could not answer, on rolling-origin folds.

  A  FIXED MARKET OFFSET   score_i = log p_market_i + X_i . beta
     The market coefficient is locked at 1.0, so the model can only learn a
     correction. A GBM handed the market as a feature may ignore, deform or
     replace it; this one cannot. L2 on beta, because ~2000 races is small.

  B  FREE (no offset)      score_i = X_i . beta, market among the features.
     The same fit without the lock, to show what the lock is worth.

Both are trained on race-wise softmax with WINNER NLL:
    loss = -log( exp(score_winner) / sum_j exp(score_j) )
which is what the model is used for, unlike MRR (which pays for rank 2 and 3)
and unlike per-horse binary logloss (which ignores that one horse per race wins).

Rolling origin, never shuffled: each fold trains on everything before a date and
is read on the period after it. datasetSplits.createDateFolds shuffles dates,
which lets a fold train on the future of its own test period.

Read the disagreement columns, not the totals. Model and market agree most of
the time, so a total difference of a percentage point is a handful of races.
The question is whether the model is systematically right when it does overrule
the price.

Result: no. Over five folds the fixed-offset model lands 0.7pp BELOW the odds
favourite, and across 184 disagreements it is right 40 times against the
market's 50. The lock does help - the free variant is worse still - but from
under the baseline.

  npx tsx scripts/export-raw-features.ts     # writes data/raw-features.csv
  python scripts/market_residual.py
"""
import numpy as np, pandas as pd
from scipy.optimize import minimize

df = pd.read_csv('data/raw-features.csv')
df = df[df.groupby('raceId')['won'].transform('sum') == 1]
# every horse in the race must be priced, matching the primary odds baseline
complete = df.groupby('raceId')['logPOdds'].transform(lambda s: s.notna().all())
df = df[complete].copy()

DROP = {'raceId', 'date', 'split', 'won', 'logPOdds'}
FEATS = [c for c in df.columns if c not in DROP]
df[FEATS] = df[FEATS].apply(pd.to_numeric, errors='coerce')

print(f'{df.raceId.nunique()} races, {len(FEATS)} features (market enters as a locked offset)\n')

races = df.groupby('raceId', sort=False)
groups = [g for _, g in races]
dates = np.array([g['date'].iloc[0] for g in groups])
order = np.argsort(dates)
groups = [groups[i] for i in order]
dates = dates[order]


def pack(gs, cols, mu=None, sd=None):
    """Design matrices per race, plus the winner index."""
    X = [g[cols].to_numpy(float) for g in gs]
    flat = np.vstack(X)
    if mu is None:
        mu, sd = np.nanmean(flat, 0), np.nanstd(flat, 0)
        sd[sd == 0] = 1
    X = [np.nan_to_num((x - mu) / sd) for x in X]
    off = [g['logPOdds'].to_numpy(float) for g in gs]
    win = [int(np.argmax(g['won'].to_numpy())) for g in gs]
    return X, off, win, mu, sd


def nll(beta, X, off, win, lam, use_offset):
    total, grad = 0.0, np.zeros_like(beta)
    for x, o, w in zip(X, off, win):
        s = x @ beta + (o if use_offset else 0.0)
        s = s - s.max()
        e = np.exp(s)
        p = e / e.sum()
        total -= np.log(max(p[w], 1e-12))
        grad += x.T @ p - x[w]
    total += lam * beta @ beta
    grad += 2 * lam * beta
    return total / len(X), grad / len(X)


def fit(X, off, win, lam, use_offset):
    b0 = np.zeros(X[0].shape[1])
    r = minimize(nll, b0, args=(X, off, win, lam, use_offset), jac=True,
                 method='L-BFGS-B', options={'maxiter': 400})
    return r.x


def score_fold(beta, X, off, win, use_offset):
    hits = nllsum = 0.0
    mkt_hits = 0
    agree = dis = dis_model = dis_mkt = dis_neither = 0
    for x, o, w in zip(X, off, win):
        s = x @ beta + (o if use_offset else 0.0)
        pick, mpick = int(np.argmax(s)), int(np.argmax(o))
        hits += pick == w
        mkt_hits += mpick == w
        ss = s - s.max(); p = np.exp(ss) / np.exp(ss).sum()
        nllsum -= np.log(max(p[w], 1e-12))
        if pick == mpick:
            agree += 1
        else:
            dis += 1
            if pick == w: dis_model += 1
            elif mpick == w: dis_mkt += 1
            else: dis_neither += 1
    n = len(X)
    return dict(n=n, model=hits / n, market=mkt_hits / n, nll=nllsum / n,
                agree=agree, dis=dis, dis_model=dis_model, dis_mkt=dis_mkt,
                dis_neither=dis_neither)


N_FOLDS, LAM = 5, 1.0
cuts = np.linspace(len(groups) * 0.45, len(groups) * 0.95, N_FOLDS + 1).astype(int)

for label, use_offset in [('A  fixed market offset', True), ('B  free, market as feature', False)]:
    cols = FEATS if use_offset else FEATS + ['logPOdds']
    print(f'{label}')
    print('  fold   train  test    model   market    diff     NLL     disagreements (model/market/neither)')
    agg = {k: 0 for k in ('n', 'hm', 'hk', 'dis', 'dm', 'dk', 'dn')}
    for i in range(N_FOLDS):
        tr = groups[:cuts[i]]
        te = groups[cuts[i]:cuts[i + 1]]
        if len(te) < 20:
            continue
        Xtr, otr, wtr, mu, sd = pack(tr, cols)
        Xte, ote, wte, _, _ = pack(te, cols, mu, sd)
        beta = fit(Xtr, otr, wtr, LAM, use_offset)
        r = score_fold(beta, Xte, ote, wte, use_offset)
        print(f'   {i+1}    {len(tr):5}  {r["n"]:4}   {100*r["model"]:5.1f}%   {100*r["market"]:5.1f}%  '
              f'{100*(r["model"]-r["market"]):+5.1f}pp  {r["nll"]:6.3f}     {r["dis"]:3}  '
              f'({r["dis_model"]}/{r["dis_mkt"]}/{r["dis_neither"]})')
        agg['n'] += r['n']; agg['hm'] += r['model'] * r['n']; agg['hk'] += r['market'] * r['n']
        agg['dis'] += r['dis']; agg['dm'] += r['dis_model']; agg['dk'] += r['dis_mkt']; agg['dn'] += r['dis_neither']
    if agg['n']:
        print(f'  TOTAL          {agg["n"]:4}   {100*agg["hm"]/agg["n"]:5.1f}%   {100*agg["hk"]/agg["n"]:5.1f}%  '
              f'{100*(agg["hm"]-agg["hk"])/agg["n"]:+5.1f}pp             {agg["dis"]:3}  '
              f'({agg["dm"]}/{agg["dk"]}/{agg["dn"]})')
        if agg['dm'] + agg['dk']:
            z = (agg['dm'] - agg['dk']) / np.sqrt(agg['dm'] + agg['dk'])
            print(f'  McNemar on disagreements: z = {z:+.2f}')
    print()
