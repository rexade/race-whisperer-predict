# Prediction eligibility after history recovery

Display-only normalized estimates (`isEstimated: true`) are no longer eligible
predictions. An active starter with only such an estimate makes a complete-card
coupon unavailable. Missing or unusable raw cache entries are retried first;
available statistics/record and extended history retain their existing fallback
and historical-cutoff rules.

New weight-signal and joint-calibration preparations use schema 2 with
`predictionEligibility: complete_non_estimated_fields`. They exclude the whole
race from model comparisons when any active starter lacks a usable prediction.
Weight-signal exports keep all starters in the exclusion record, with null
features for unavailable predictions. Feature coverage excludes those entire
fields. Existing frozen artifacts are immutable and describe the previous
eligibility rules; they no longer establish full production parity.

The frozen `reports/weight-signals-2026-09-15/input.json` (SHA-256
`0c67b13a52b322134cfeaad0efcd1a1be6d706a241e43eedf8f0c9f8a79be6f5`)
contains 27 estimated horses across 27 of 2,767 races and 31,895 active starters.
The source flag is `races[].horses[].estimated`. Of these races, 25 are before
the 2025-08-30 holdout boundary and two are later:

| Race | Horse key | Start number | Affected frozen coupon |
| --- | --- | --- | --- |
| 2026-04-02_16_12 | 811658 | 10 | V85_2026-04-02_16_5 |
| 2026-07-05_82_9 | 815045 | 1 | V85_2026-07-05_82_5 |

Neither holdout estimate was the winner. Four training estimates were winners:
2022-08-13_6_10, 2024-04-13_9_7, 2024-05-26_5_10 and 2024-07-21_8_12.
Their presence means the old joint fit included unavailable-history examples;
it is not evidence that the new eligibility policy improves accuracy.

Updated coupon validation must exclude the whole two affected cards from every
strategy when replaying these frozen inputs. Do not remove individual starters,
refresh historical inputs, refit a probability parameter on the holdout or
silently relabel the previous reports as current-production results.

Confidence recency now uses the race date rather than the replay machine's
current date. Confidence is a tie breaker, so this corrects historical ranking
reproducibility without changing any genuine horse's normalized score or
probability transform. Frozen older probabilities still reflect the same
numerical scores, but their saved order among exact ties is historical. A
frozen-order replay must describe that scope explicitly; it is not a claim of
current tie-order parity.

A fresh preparation in `reports/v44-history-eligibility-2026-09-17/joint/`
completed 252,576 production-score parity checks with 2,136 training and 602
audit races. It preceded the confidence-date correction. All retained training
horse data matched the old compiled input exactly; eight retained audit races
had tie-order-only drift from the old use of the current date. The preparatory
weight-grid run was stopped before completion for the date correction; its
partial `weights/candidates.jsonl` is not a completed report or fitted model.
