# V44 probability calibration protocol

Written before fitting the temperature or inspecting the split results.

- Freeze the dated V44 weights, ranking and scores. Change only the softmax
  temperature, which cannot reorder horses.
- Source: `reports/coupon-audit-2026-09-15/final/predictions.jsonl`, SHA-256
  `0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c`.
- Scope: V85 only. Fit on cards through 2026-02-28; evaluate on cards from
  2026-03-01 onward. All calibration races follow V44 weight training, which
  ended 2025-08-26. Never refit after reading the later comparison.
- Minimize mean winner log loss over temperatures [0.25, 20] seconds using
  deterministic bisection of the convex inverse-temperature objective.
  Exclude dead heats from fitting and probability scores, record their count,
  and retain all settlement winners for coupon scoring.
- Compare legacy T=2.869 and the fitted candidate on identical later races:
  log loss, multiclass Brier score, top-one accuracy, selected-single coverage,
  full-card hits, cost and estimated full-card probability. Coupons use the
  existing exact allocator, 250 SEK, full stake, unrestricted singles.
- Enable the fitted profile for the exact dated V44 model on later V85 cards
  only if both later mean log loss and Brier score improve. No weight, cutoff,
  budget, temperature-bound or feature searches after seeing the comparison.
  Other models, games and modified weights retain their existing temperature.
- Repeat into a new directory and require byte-identical reports. Add unit
  tests for a known temperature optimum, invalid inputs, temporal separation,
  and profile identity/application through the actual coupon builder.

The whole source has been inspected in earlier work. This is a temporal
comparison on reused historical closing prices, not an untouched holdout or
proof of improved live hit rates. Probability scoring is the activation
criterion; the sparse full-card outcomes are descriptive. A prospective
comparison with input capture before the deadline remains necessary.

## Eligibility correction during integration

The full regression run uncovered that older feature exports admitted 27
display-only estimates. Two affected races occur in this coupon source. The
new app rejects such incomplete cards. The comparison therefore excludes
whole cards containing an explicitly estimated horse, using frozen provenance
in `reports/weight-signals-2026-09-15/input.json`, SHA-256
`0c67b13a52b322134cfeaad0efcd1a1be6d706a241e43eedf8f0c9f8a79be6f5`.
This is an outcome-independent eligibility correction after the initial run,
not a predeclared exclusion. Both affected cards are in the later partition.
Keep the original fitted temperature exactly, assert that it reproduces, and
retain initial/replay artifacts. Corrected runs use initial-v2/replay-v2.
