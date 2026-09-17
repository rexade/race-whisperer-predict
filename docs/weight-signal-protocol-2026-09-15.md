# Per-weight historical signal audit

Protocol written before calculating the per-weight results. Production weights
are not changed. Input is `calibration-dataset-5y-repaired-v2.json`, SHA256
`f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`.

## Population and time

- Retain all non-scratched source horses, including missing-history horses.
- Compare on identical complete-odds fields: every active price finite and >1,
  at least two horses, one source winner present in the field.
- Reserve the latest 20% of whole dates (604 races) for a final **reused audit
  set**, not an untouched confirmation set. It has already been inspected.
- On the older dates: five expanding-window tests after an initial 45% of dates.
- Before each outer test, use two earlier validation blocks after an initial
  60% of that outer training period. Never select settings on outer outcomes.
- Compute empirical driver ratings with the existing production service using
  strictly earlier dates for training features. Freeze them at the start of each
  inner or outer test block. No same-day or test-block results enter ratings.
- Other historical inputs and closing market prices lack pre-deadline capture
  timestamps. This cannot establish live performance or historical availability
  of aggregate annual statistics. Old V43 weights were developed on these data.

## Three questions for every one of the 25 weights

1. **A, market plus one signal.** Extract the production adjustment with that
   weight set to 1 and all other weights zero (including production clipping).
   Negate seconds so higher means stronger. Center within race and scale using
   training values only. Add one signed coefficient to log normalized inverse
   win odds, whose coefficient stays fixed at 1. Minimize mean race winner NLL
   plus lambda * coefficient squared / 2. Choose lambda using the two earlier
   validation blocks from `[off, 10, 1, .1, .01, .001, .0001]`, ties favor off or
   stronger regularization. Report winner accuracy primarily and NLL separately.
2. **B, change one V43 weight.** Keep the other 24 configured weights fixed.
   Candidates are `[0, .25, .5, 1, 1.5, 2, 3, 5]` plus its configured value.
   Select pooled inner-validation winner accuracy; ties favor the configured
   value, then the closest value, then the smaller value. Use the actual
   production normalizer and ranking, including tenth-second rounding and ties.
3. **C, ablation.** Set only that weight to zero, without fitting. An already-zero
   weight is explicitly a no-op, not evidence that its input has no signal.

For a signal with no within-race variation in training, A stays off and B keeps
the configured weight. Constant shifts can change rounding ties in V43, but do
not represent information distinguishing horses. `raceDistanceAdjustment` is
such a shift. `oddsLive` on top of odds tests market reshaping, not independent
horse information. `driverForm` is field-relative driver win rate, and
`distanceAdjustment` is the individual distance/tillagg adjustment.

All candidate B predictions are calculated by the TypeScript production engine
before Python selects them. Source hashes, all candidates, settings, temporal
boundaries, picks and A probabilities are saved in a new immutable run directory.
Selected B and C predictions are independently checked through the full race
processing pipeline. No independent best weights are combined into a new model.

## Uncertainty and interpretation

- Paired differences, disagreement counts and exact McNemar p-values.
- Pointwise 95% intervals from 20,000 whole-date bootstrap draws, seed 20260915.
- Two-sided paired sign-flip tests on date-level sums, 20,000 draws, same seed.
  This preserves within-date dependence but assumes date-level exchangeability;
  it does not remove dependence across dates or past model-selection effects.
- Holm correction over 100 planned endpoints per reported partition: 25 A
  accuracy, 25 A NLL, 25 B accuracy, 25 C accuracy. Rolling totals and the final
  reused audit set are separate families; individual folds are descriptive.
- A probability improvement is not automatically a winner-accuracy improvement.
  A nonsignificant result is not proof of no signal. Small or infrequent effects
  may be underpowered. Single-feature tests do not exhaust feature interactions,
  alternative transforms or weighting values outside the fixed grid.
- Inspect every weight's nonzero adjustments and within-race variation by year.
  Those are effect-coverage measures, not claims that source data were complete.

Method references: [SciPy paired permutation tests](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.permutation_test.html),
[Holm correction](https://www.statsmodels.org/stable/generated/statsmodels.stats.multitest.multipletests.html).
