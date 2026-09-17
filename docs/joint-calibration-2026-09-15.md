# Joint V43 Weight Calibration

## Outcome

The frozen joint candidate scored **240/604 = 39.74%**, compared with unchanged
V43 at **237/604 = 39.24%** and the odds favourite at **230/604 = 38.08%**.
It therefore exceeded the historical 39.2% figure, but did not establish a
reliable improvement for new races. No production weights were changed.

| Evaluation | Joint procedure | V43 | Odds favourite |
|---|---:|---:|---:|
| Five older rolling-origin tests | 473/1,189 | 478/1,189 | 474/1,189 |
| Latest reused audit set | 240/604 | 237/604 | 230/604 |

The older row evaluates chronological refitting, not the final weights on their
own training data. Differences versus V43 in its five outer folds were
`[-6, 0, +1, 0, 0]` winners. Three folds retained V43 after inner validation.

On the final 604 races, the joint candidate and V43 disagreed 45 times:

- Joint candidate right: 14.
- V43 right: 11.
- Neither right: 20.

Net gain: three winners, or +0.497 percentage points. Its pointwise 95%
whole-date bootstrap interval is **[-1.31, +2.30] pp**. Exact McNemar p=0.6900;
date-level sign-flip p=0.7056. None of the four planned comparisons passes the
Holm multiplicity correction. These results do not justify automatic promotion.

## What Was Fitted

The 24 non-race-constant weights were allowed to move together within [0, 7].
This included the nine previously inactive weights. The race-common distance
weight stayed at 1.556; raw-time policy and post-position curves were fixed.

The search optimized **winner accuracy directly**, with a penalty for moving
away from V43. It did not optimize MRR or finish-order likelihood. Two fixed
seeds and fixed annealing/coordinate-descent budgets produced 120,868 objective
evaluations. That count includes repeated evaluations, not necessarily unique
weight vectors. This finite heuristic search does not establish a global optimum.

The final regularization setting was selected using two earlier validation
blocks, totaling 867 races:

| Lambda | Validation winners |
|---|---:|
| Unchanged V43 | 350 |
| 0.1 | 351 |
| 0.01 | 353 |
| 0.001 | 354 |
| 0 | 354 |

The fixed tie rule chose 0.001 over 0. Its final fit used 2,161 older eligible
races and scored 833 training winners versus V43's 813. The selected seed was
20260916, chosen by training objective, not by the final 604 outcomes.

All candidate vectors were frozen before outer evaluation. The fitting CLI
opened only `training.json`; the 604-race file was separate. Final weights,
both seeds' search traces and every validation candidate are stored at full
precision in `frozen-candidates.json`.

A nonzero joint coefficient does not independently validate that input's signal.
The observed result belongs to the combination, not to each changed weight.

## Verification

- Repaired dataset SHA256 remained
  `f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`.
- Same complete-odds field policy as preceding measurements; two whole races
  with an active 1.00 price were excluded, not individual horses.
- Eight jointly varied weight vectors checked 254,992 cached scores against
  the production normalizer across all 31,874 eligible starters.
- Every selected outer candidate and V43 was independently rerun through the
  full production pipeline: 3,586 race runs and 41,190 identical horse scores.
- 5,379 immutable race-level prediction records cover joint, V43 and odds.
- Full fitting was repeated with only the training file in the replay directory.
  The audit-set file was copied there only after the repeat candidates were frozen.
- All weights, validation counts, seeds and complete search traces reproduced.
  Predictions and the report were byte-identical after repeat evaluation.
- 426 TypeScript tests and 19 Python tests passed. App and joint-audit TypeScript
  checks were clean. Existing production implementation and settings were unchanged.

Both runs' prediction SHA256:
`a6398fee204425bccd252d06e2a4a6f068e9f98cc2afd281ffa58e3679ae9451`.

## Remaining Limits

The latest 604 races had already been inspected before this experiment, so they
remain a **reused historical audit set**, even though this fitting process did
not read them. V43 was also developed on historical data. A four-endpoint Holm
correction does not erase that earlier model-selection history.

Historical closing prices and aggregate inputs lack pre-deadline capture
timestamps. Date-level resampling does not eliminate dependence across dates.
Neither this run nor its reproducibility establishes live performance or ROI.
Joint additive weight fitting does not exhaust nonlinear feature interactions.

## Artifacts

- [Frozen protocol](joint-calibration-protocol-2026-09-15.md)
- [Full results and weights](../reports/joint-calibration-2026-09-15/report.md)
- [Frozen candidates and validation trials](../reports/joint-calibration-2026-09-15/frozen-candidates.json)
- [Independent production verification](../reports/joint-calibration-2026-09-15/verification.json)
- [Replay report](../reports/joint-calibration-2026-09-15-replay/report.md)
