# All 25 weights: measured, not assumed

## Result

Every configured weight was tested, including all nine currently set to zero.
This audit does **not** establish that V43 is optimal, or that the other inputs
contain no signal. It finds no statistically established improvement from the
tested changes after correcting for the 100 planned endpoints per partition.
Production weights were left unchanged.

The distinction matters: a weight can help the existing V43 combination without
providing new information on top of odds alone. Conversely, a weak standalone
market residual need not improve V43 when its weight is turned on.

## Population and baseline

The repaired dataset contains 2,767 races, 386 dates and 31,895 actual starters.
Two races have a 1.00 active win price and fail the fixed >1.00 odds rule; no
active horse was removed to make a field eligible.

| Partition | Test races | Test dates | V43 wins | Odds wins | Difference |
|---|---:|---:|---:|---:|---:|
| Five older rolling-origin blocks | 1,189 | 170 | 478 | 474 | +0.34 pp |
| Latest reused audit set | 604 | 77 | 237 | 230 | +1.16 pp |

The final V43 result reproduces the earlier repaired-data measurement exactly:
137 disagreements, 37 V43-only wins, 30 odds-only wins, 70 neither. Its pointwise
date-bootstrap 95% interval is [-1.49, +3.81] pp; exact McNemar p=0.4638.

Earlier dates train the learners; they are not discarded. Each new coefficient
and weight is selected using two earlier validation blocks. Empirical driver
ratings use only past dates and are frozen throughout each test block.

## Existing weights

These are descriptive ablation results, not claims of independently proven
importance. Only the named weight is removed; the other 24 stay unchanged.

| Removed weight | Older wins out of 1,189 | Final wins out of 604 |
|---|---:|---:|
| None: unchanged V43 | 478 | 237 |
| betDistribution | 456 | 217 |
| driverEmpirical | 472 | 221 |
| horseWinPercentage | 458 | 226 |
| oddsLive | 452 | 232 |
| form | 467 | 233 |

Several removals hurt in both aggregate periods, but effects vary by fold and
none of the planned endpoints survives the conservative 100-test Holm family
at 5%. For example, removing streck hurts in three older folds, leaves one
unchanged and improves the fifth; it hurts again in the final 604 races.
Aggregate direction must not be described as unanimous across time.

The empirical driver residual is selected off in all market-only tests, while
removing that weight from V43 loses 16 final winners. These answer different
questions; neither result makes the other invalid.

## Inactive weights and weak leads

| Inactive weight | A: extra wins vs odds, older / final | B: extra wins vs V43, older / final | Final B weight |
|---|---:|---:|---:|
| postPosition | -4 / +1 | -6 / -3 | 0.5 |
| driverForm | -3 / +1 | -2 / -2 | 1.5 |
| startPoints | +5 / +2 | -3 / -1 | 0.25 |
| placePercentage | +2 / -3 | -1 / 0 | 1 |
| earningsPerStart | +5 / 0 | -1 / -1 | 0.5 |
| gallopRisk | 0 / 0 | -13 / -1 | 0.25 |
| ageFactor | -1 / 0 | -2 / +1 | 3 |
| trainerPerformance | 0 / +2 | -11 / -1 | 5 |
| oddsHistorical | 0 / -1 | -4 / 0 | 0.25 |

A adds one signed production transform to fixed log odds, choosing regularization
by earlier winner NLL. B varies one actual production weight, choosing its value
by earlier winner accuracy. No individual best weights are combined.

`startPoints` is a weak positive lead on top of odds: +5/1,189 and +2/604.
Its pointwise accuracy intervals include zero and its adjusted p-values are 1.
Turning it on in full V43 does not reproduce that benefit. Repaired trainer,
age and earnings inputs likewise do not yield a validated V43 improvement here.

Probability quality is reported separately. Streck and a reshaping of the same
live odds slightly improve mean winner NLL in both aggregate periods, but those
NLL endpoints also fail the multiplicity correction. Better NLL is not evidence
of more correctly chosen winners.

## Effective input coverage

24 of 25 transforms vary between horses in at least some races. There is no
wholly constant/missing implemented signal except `raceDistanceAdjustment`,
which is a common shift for the whole race by construction. It cannot identify
the winner in a race-normalized likelihood. Removing it changes one final pick
through production rounding ties, not through new information about horses.

Effect coverage is not uniform: the two individual-distance/tillagg transforms
vary in 567 races, gender in 1,176, sulky in 1,952 and age in 2,285. The complete
report includes all weights and yearly counts. These are variation counts, not
proof that source fields were complete or available before the betting deadline.
This sample can expose large failures, but cannot establish the absence of
small or rare effects. Testing every weight individually does not exhaust
interactions, alternate transforms or values outside the fixed grid.

## Verification and limits

- Default-weight production scores matched the export for all 31,895 starters.
- 5,569 race/validation contexts were evaluated on the complete fixed weight grid.
- 138,061 immutable prediction records; 150 paired comparisons independently recounted.
- 60,521 full production-pipeline runs checked 91,443 V43, tuned and ablated picks.
- All 44,825 A predictions were checked against independently recomputed
  probabilities from the actual transforms and frozen driver ratings.
- A second analysis of the same frozen export produced byte-identical picks,
  probabilities and report. All summary values, trials, coefficients and
  intervals matched; only the run timestamp differed.
- 417 TypeScript tests and 17 Python tests pass; app and audit TypeScript checks pass.
- Neither original nor repaired dataset was modified. No production setting changed.

This is **reused historical data with closing prices**, not an untouched or live
test. Historical aggregate statistics have no pre-deadline capture timestamp.
Whole-date resampling does not remove all cross-date dependence or past model
selection. These limits are not solved by the new scorecard or a small p-value.

## Artifacts

- [Frozen protocol](weight-signal-protocol-2026-09-15.md)
- [Complete 25-weight report](../reports/weight-signals-2026-09-15/report.md)
- [All folds, trials, uncertainty and coverage](../reports/weight-signals-2026-09-15/summary.json)
- [Independent verification](../reports/weight-signals-2026-09-15/verification.json)
- [Repeat-run report](../reports/weight-signals-2026-09-15-replay/report.md)

Prediction SHA256 for both runs:
`0bfa8c0e0adcf5b12567e079c6b1a7d5934717ebd0f13003d5269561ed4053fd`.
