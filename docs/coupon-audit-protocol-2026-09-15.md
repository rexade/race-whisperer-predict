# Coupon Audit Protocol

The source-adjudication amendment below supersedes the initial single-winner
rule. It was written after source validation stopped the first run, before any
coupon predictions or full-card outcomes were evaluated.

Written before running the coupon comparison. This is a reproduction audit of
the current app, not a new weight or coupon-parameter search.

## Fixed Comparison

- Repaired dataset SHA-256:
  `f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`.
- Dates: 2025-08-30 through 2026-08-25, the same previously inspected 604-race
  audit period. V44 was fitted only before that boundary.
- V43 and the dated V44 joint preset, including their explicit flat curves.
  Verify V44 coefficients against the frozen joint artifact. No refitting.
- Driver ratings: compute from dates before 2025-08-30, freeze for the entire
  audit, matching the earlier race-level measurement.
- V43/V44 probabilities: the app's unchanged temperature, 2.869 seconds.
- Odds baseline: ascending win-pool odds, then start number and horse key for
  ties; probabilities proportional to inverse odds. No mixed odds/streck
  fallback. This is an implied market distribution, not known true probability.
- All three use the same production allocator and singling policy, including
  the minimum of two horses when the top pick's odds exceed 2.0.
- Budget ceiling: app default 250 SEK / 500 rows. Report actual rows and costs
  per card as integer system sizes can leave budget unused. No claiming equal
  actual spend when only the ceiling is equal.

## Real Cards

Verify game IDs and ordered leg membership using archived ATG calendar/game
endpoints. Persist response timestamps and hashes. Do not group by date and
assume that any seven/eight races constitute a card. Only V75 and V85 are in
scope; report them separately, with V85 the primary eight-leg endpoint.

Require the complete game, at least two active horses per leg, complete usable
win odds, exactly one winner, and a prediction for every active starter for
both models. Check fields, pool odds and pool winners against the saved source
game response. Exclude incomplete or incompatible cards for all strategies,
recording reasons; never shrink a card to its available legs.

## Outputs And Verification

Store every card's identity, race IDs, ranking, probabilities, selected horse
keys, count vector, cost, actual winning horse and misses. For V43/V44 assert
the shared allocation equals the app's `coveragePlan` on full production race
results. Independently rescore the selections in Python; never use predicted
hit probability as a substitute for observed all-correct tickets.

Report all-correct cards as the primary metric, plus the distribution of zero,
one, two and more missed legs. Probabilities and winner NLL are descriptive
calibration diagnostics only. Compare V44 with V43 and odds on identical cards,
with exact paired McNemar tests and paired whole-date bootstrap intervals
(20,000 draws, seed 20260915, matching the existing audit statistics helper).
Apply Holm across the four planned comparisons: two references, two products.
Report sparse/degenerate bootstrap output explicitly, not as certainty.

Run the audit again into a fresh output path and compare prediction artifacts.
Original datasets and reports remain immutable. Retire the stale shadow-test
entry point rather than let it silently reuse its unversioned old cache.

## Limits

This uses reused historical data, prices near each leg's close and known final
scratches. It does not reconstruct the information available before the first
leg's betting deadline. Multiplying per-leg coverage probabilities assumes
conditional independence and adequate calibration. No prospective full-ticket
hit rate, stake recommendation or ROI claim follows from this audit.

## Source-Adjudication Amendment

Three races do not have the same winner set in the dataset's finish-order label
and ATG's game-pool result:

| Race | Stored finish-order winner | Game-pool winners |
|---|---|---|
| 2025-09-27_6_5 | 10 | 7 |
| 2025-12-31_8_7 | 6 | 7 |
| 2026-06-21_19_11 | 1 | 1, 9 |

ATG's win-pool result independently agrees with each game-pool winner set.
The last case is a dead heat. In the first two, the pool winner's current start
record is marked disqualified, while the finish-order winner differs. Do not
infer the timing or cause of those changes from these payloads alone.

For actual coupons, use the **game-pool winner set**, cross-checked against the
win-pool result. A selected horse matching any member covers that leg. Keep the
original single-winner label separately; do not mutate the dataset, refit
weights/driver ratings or reinterpret the earlier race audit retrospectively.

The primary analysis retains all complete source-verified games, including
these three, for every strategy. Also report a descriptive strict-cohort check
excluding the three affected games, as the initially proposed eligibility rule
would have done. No model or budget search is allowed after seeing this check.

Calibration diagnostics use the sum of probabilities for the paid winner set
(labelled winner-set NLL); original finish-order top-1 counts are reported
separately to reconcile the earlier 604-race measurement. On dead heats these
model probabilities are only an approximation to a multi-winner outcome.
