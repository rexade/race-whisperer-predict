# Frozen coupon miss diagnostics

Descriptive follow-up on reused historical data, not a fresh holdout or refit.
Primary slice: 65 V85 cards, 250 SEK ceiling, full stake, exact allocation,
unrestricted singles. V75, restricted and half-stake variants remain separate
in the machine-readable report. Rankings and settlement winners are frozen.

## Observed versus estimated coverage

| Model | Singles hit | Singles estimated | Guarded legs hit | Guarded legs estimated | Full cards |
| --- | --- | --- | --- | --- | --- |
| V43 | 78/169 = 46.15% | 57.20% | 248/351 = 70.66% | 72.42% | 1/65 |
| V44 | 82/170 = 48.24% | 58.13% | 249/350 = 71.14% | 73.62% | 1/65 |
| Odds | 84/161 = 52.17% | 49.44% | 259/359 = 72.14% | 67.49% | 1/65 |

Different strategies single different races; these single-subset percentages
are not a matched-race comparison proving one model superior.
V43 first-choice accuracy on this 520-leg V85-only slice is 202/520 = 38.85%;
V44 is 207/520 = 39.81%. Do not confuse these with the earlier 604-race sample.

V43 first choices in the 60%-80% probability bin average 70.23% predicted and
win 31/56 = 55.36%. This is evidence of a historical calibration mismatch,
not a new fitted correction. V44's selected singles below 40% win 1/14;
that small selected subgroup must not become a tuned rule on these outcomes.

## Card failures

| Failure type | V43 | V44 | Odds |
| --- | ---: | ---: | ---: |
| Singles only | 7 | 9 | 10 |
| Guarded legs only | 5 | 8 | 13 |
| Both | 52 | 47 | 41 |
| Full hit | 1 | 1 | 1 |

Fixing singles alone while keeping all guarded legs unchanged cannot rescue
the cards in the both category. Even the singles-only count is not a feasible
budget-preserving strategy: adding horses consumes rows elsewhere.

With outcomes known, the minimum ranked-prefix system covers all winners
within 500 rows on 35/65 V43 cards and 35/65 V44 cards (31/65 odds).
Thus 30/65 V43 cards cannot be rescued by reallocation alone while preserving
ranking-prefix selections and the budget. The 35 is an oracle feasibility
ceiling, NOT an achievable predicted hit rate or evidence of an optimizer bug.

## Uncertainty and next step

Whole-date bootstrap, 2,000 replicates, fixed seed 20260916, gives descriptive
95% percentile intervals for observed-minus-predicted selected-leg coverage:
V43 [-8.28, -1.33] percentage points; V44 [-8.44, -1.53]; odds [-0.11, +7.88].
These intervals are for all selected-leg coverage, NOT for singles alone.
They do not adjust for previous model selection or this exploratory analysis.
Historical closing prices and final scratches are not frozen pre-ticket inputs.

Next hypothesis: assess probability calibration and coupon allocation jointly,
using earlier training/validation blocks and genuinely untouched later cards.
Do not impose a new spik threshold or lower probabilities by the observed gap
based on this same sample. No weights, production behavior or budgets changed.

## Reproduction

`python scripts/diagnose-coupon-misses.py --out reports/new-coupon-diagnostics`

`python -m unittest discover -s scripts -p test_coupon_diagnostics.py`

The script checks prefix selections, probability sums, settlement membership,
recorded coverage, row counts, costs and full-card probability against saved
records. Four focused tests pass, including dead heats, input immutability,
invalid selection rejection and probability-bin boundaries.
Two runs give identical summary SHA-256:
`fa5278e36294f867287dafb51adf7870bff4d7234e09ed56adc38aede68c9763`.

Results: `reports/coupon-diagnostics-2026-09-16/initial/{summary,cards}.json`.
Input fingerprints are retained in summary.json; original files were read only.
