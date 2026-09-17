# Measurement Protocol

Protocol fixed on 2026-09-15 before the corrected experiment's test results were read.

## Question

Does V43, or a linear model of the available horse information, improve winner
selection over the odds favourite on identical races?

The existing historical data has already been inspected in earlier experiments.
Its prices are closing odds, and the inputs have no pre-deadline capture time.
This run is a reproducible historical audit. It cannot establish prospective
performance, profitability, or the absence of useful signal in other model classes.

## Frozen Decisions

- Input: `calibration-dataset-5y.json`, SHA-256 recorded in the run manifest.
- V43: current `DEFAULT_WEIGHTS`, including production ranking and fallback horses.
- Audit holdout: latest 20% of complete dates, minimum six, matching the existing
  date split. Driver ratings for V43 use only earlier training dates.
- Preserve every source horse, whether or not it has odds, history or a result.
  Missing scratch status is not reconstructed from the result.
- Score a race only with a unique winner present in the original source field.
  Count all exclusions and fail on duplicate horse/race identities.
- Odds baseline: whole original fields with finite odds strictly above 1.00.
  Streck baseline: whole original fields with positive finite betting shares.
  Model and reference must always use the identical race IDs.
- Winner accuracy is the primary evaluation measure. Winner NLL, the negative
  logarithm of the probability assigned to the winner, selects training settings
  and is reported separately. V43 is evaluated using its actual top pick; this
  protocol does not invent calibrated probabilities for V43.
- FIXED: log normalized odds plus a linear residual of horse features. The
  log-odds coefficient is exactly 1. No odds, market ranks or streck in the residual.
- FREE: the same residual with an unpenalized, estimated log-odds coefficient.
- Raw features include past normalized times, form, post position, demographics,
  equipment and published statistics. Interpret `age`, `mare`/`gelding` and `AM`
  using actual source fields. Reject any same-day or future historical time.
- Additional driver history uses earlier dates only for training rows, and is
  frozen from the training partition for each test block. No own-result encoding.
- Retain horses without history. Impute and standardize using only training data;
  add missingness indicators, drop only constant training columns.
- Loss: mean winner NLL over races + lambda * squared residual coefficients / 2.
  The log-odds coefficient in FREE is unpenalized.
- Lambda candidates: no horse residual, 10, 1, 0.1, 0.01, 0.001, 0.0001. Select by
  pooled validation winner NLL on two expanding date blocks after the first 60%
  of training dates. The no-residual option represents exact odds (FIXED) or
  market temperature alone (FREE).
- Older training period: five outer expanding date blocks after the first 45%
  of its dates. Test through its final date, without dropping the latest block.
  The above inner validation chooses lambda separately in each outer training set.
- Fit each final residual learner on the whole older training partition after
  inner validation, then evaluate once in this run on the audit holdout.
- No V43 out-of-sample claim on older folds: V43's earlier development used them.
- Break market and residual score ties by start number, then horse key. Preserve
  production V43's tie behavior and saved rank order.
- Record all disagreements (model-only win, reference-only win, neither), exact
  two-sided McNemar p, and 95% paired percentile intervals from 20,000 bootstrap
  resamples of whole dates; seed 20260915.
- McNemar assumes independent race pairs. Date bootstrap handles within-date
  dependence; neither method removes uncertainty from historical model selection.
  All tests are descriptive and unadjusted for multiple comparisons.

## Artifacts

`prepare-measurement.ts` creates an input manifest with dataset and source hashes,
unchanged weights, full horse records, and production V43 picks. `measure-residual.py`
creates `summary.json`, `predictions.jsonl` and `report.md`. Every output requires a
new path to prevent replacing the evidence from a previous run.

```powershell
npx tsx scripts/prepare-measurement.ts --dataset calibration-dataset-5y.json --out reports/new-measurement/input.json
python scripts/measure-residual.py --input reports/new-measurement/input.json
npx vitest run scripts/__tests__/measurement-data.test.ts
python scripts/test_measure_residual.py
```

Large inputs/results follow the repository's existing ignore rules. Hashes make
local runs verifiable; a clean checkout still requires the matching private dataset.

## Prospective Evidence

Existing odds snapshots contain prices and capture times, but do not contain
V43's horse inputs or predictions. The existing `score-card.ts` log recomputes
predictions after results and is not accepted as a frozen prospective record.
A future live measurement needs predictions and complete inputs saved before the
card's betting deadline, with results joined later without replacing the prediction.

Method references: [exact McNemar test](https://www.statsmodels.org/dev/generated/statsmodels.stats.contingency_tables.mcnemar.html),
[time-series cross-validation](https://scikit-learn.org/1.1/modules/cross_validation.html).

## Repair Rerun, 2026-09-15

The original protocol and reports above are retained as an audit trail. Before
reading repaired test results, the following input corrections were fixed:

- Use `calibration-dataset-5y-repaired-v2.json` on exactly the original dates,
  races and horse identities. Its manifest records all 2,767 fresh race responses.
- Exclude only explicit ATG `scratched=true`. Retain unpriced active horses and
  active horses without history; never infer scratches from outcomes.
- Preserve original market prices, outcomes and historical time records. Correct
  earnings units, historical odds metadata units, genuine zeros, trainer metadata
  and unknown equipment. Use direct age when birth year is absent.
- V43 numeric weights remain unchanged, but repaired input handling means this
  is a corrected implementation, not a claim of bit-identical old V43 predictions.
- Remove unweighted statistics heuristics from the no-history display fallback.
  They could produce negative times. Keep its existing 1:39.0 baseline and estimated
  flag, then apply the configured weights. Reject nonpositive times in ranking.
- Keep the same split rules, residual feature list, lambda candidates and scoring.
  This rerun is not an exhaustive test of all repaired weight functions. In
  particular, the frozen raw residual does not add trainer or historical-odds
  features just because they are newly available.
- The same ten preselected samples must pass independent raw-source checks before
  exporting repaired predictions. Closing-time and reused-holdout caveats remain.
