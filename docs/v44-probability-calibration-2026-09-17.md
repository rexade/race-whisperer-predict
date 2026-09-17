# V44 probability calibration

V44 V85 coupons now use temperature **3.072985426598173** instead of the legacy
2.869. The higher temperature softens probabilities without changing horse
rankings or the V44 weights. It applies only to predictions carrying the exact
dated V44 weights and flat curves, on V85 cards after 2026-02-28. Changed weights,
changed curves, other games and unversioned old results retain the legacy scale.
Reanalysis recomputes model identity. The coupon and Excel export use the same
plan and calibration.

Model identity covers coefficients and curves, not a frozen input dataset.
Empirical driver ratings still depend on the available browser rating pool;
the historical audit used its recorded earlier-data ratings.

## Temporal comparison

The protocol was fixed before fitting: [protocol](v44-probability-protocol-2026-09-17.md).
Training used 216 races in 27 V85 cards through 2026-02-28, after V44's weight
training ended on 2025-08-26. The candidate was fitted once by winner log loss.
The corrected later comparison used 36 complete cards from 2026-03-07 to
2026-08-25. One dead heat was excluded from probability scores, leaving 287
races; all 36 complete cards and their settlement winners remained in coupon
scoring. The provenance check excludes whole cards on 2026-04-02 and 2026-07-05
because each contained one display-only estimate. This integration correction
was made after the first comparison; it did not change the training partition
or fitted temperature. Initial artifacts retain the original 38-card results.

| Later metric | Legacy | Calibrated |
| --- | ---: | ---: |
| Mean log loss (lower is better) | 1.775543 | 1.772929 |
| Multiclass Brier (lower is better) | 0.764842 | 0.762647 |
| First-choice winners | 114/287 | 114/287 |
| Selected singles won | 42/96 | 42/96 |
| Mean selected-single probability | 57.63% | 54.51% |
| Full coupons | 0/36 | 0/36 |
| Mean estimated full-card probability | 4.41% | 3.25% |
| Mean cost, 250 SEK ceiling | 239.61 SEK | 239.89 SEK |

Both predeclared probability scores improved, so the profile is enabled. These
are small descriptive improvements on reused historical closing-price data.
They do not prove a higher future hit rate. Singles remain overconfident in
this sample, and no new full-card success was observed. No second temperature,
threshold, model weight or budget was selected after examining these results.

This comparison retains the source's frozen ordering when scores tie. The
separate history repair makes confidence-based tie breakers use the race date
instead of the day the replay runs. That repair does not change the numeric
score distribution or fitted temperature; it can change which equal-score
horse is included at a coupon boundary. The table measures the temperature
change on frozen rankings, not every other change in this release.

## Reproduction

```sh
npx tsx scripts/calibrate-v44-probabilities.ts reports/v44-probability-new-run
npx vitest run scripts/__tests__/probability-calibration.test.ts src/services/analysis/__tests__/couponCalibration.test.ts
```

The script verifies the frozen input SHA-256, rejects overlapping races and
dates in the weight-training period, and writes the fitted temperature,
comparison and every later coupon. Source fingerprint:
`0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c`.

Original artifacts: `reports/v44-probability-2026-09-17/initial/` and `replay/`.
Corrected eligibility: `initial-v2/`. The final verified runs with 72 checks
against the actual app coupon builder are in `final/` and `final-replay/`.
Both final runs have identical summary SHA-256
`f607d783c17bf0252beba0a76b56a51b2838459d60fbf4f4d57941277313b7c8`
and card SHA-256
`ba6ae0d12dfc0c3d62075a79fdf129fb02c68ac937efcd1b408f33774f066e79`.
