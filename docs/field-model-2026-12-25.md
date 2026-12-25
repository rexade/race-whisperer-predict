# Field model: separate kilometre time and win chance

The preset "Fältmodell – tid och vinstchans (standard)" ranks horses by win
chance and predicts the kilometre time separately. **It has been the factory
default since 2026-12-25**, approved by the owner. Its lead over V43 is within
sampling uncertainty and it has not been tested on live, pre-race prices. See
[Becoming the default](#becoming-the-default).

## Why

V43 and V44 use one number for both jobs: the predicted time is also the ranking
score. Market weights that rank horses well therefore distort the clock. In the
development material V43 was on average just over four seconds too fast for horses
at odds up to 3 and seven seconds too slow above 60.

The review also found a stored raw time of 11.30,0 per kilometre. The code warned
about it and used it anyway.

## What changed

- **Field model** (`src/services/modernKm/fieldModel.ts`). Each horse is compared
  with the median raw time of the active field. One set of coefficients gives the
  win chance and another gives the time. Coupons use the win chance.
- **Missing markets.** Odds or streck count only if every active horse has them,
  so a missing price cannot favour one runner. There are separate coefficients
  for both markets, odds only, streck only and neither.
- **Impossible times, all models.** Kilometre times outside 60–125 seconds, or
  with malformed parts, are dropped when history is read and when older saved
  data is reused. Unusual but possible times still only give a warning.
- **Interface.** Field-model races show "Rankad efter vinstchans" instead of a
  time margin, and the weight sliders are hidden because the coefficients are fixed.

V43 and V44 weights are unchanged. This section describes the first version, when the
model was still optional.)

## Data

| Partition | Dates | Races scored | Use |
| --- | --- | ---: | --- |
| Training | through 2026-08-25 | 6,094 | Fit coefficients |
| Development | after training, before 2026-11-15 | 786 | Choose the design |
| Later test | 2026-11-15 to 2026-12-24, GS75/V64/V65/V86 | 358 | Scored after freezing |
| Additional | 2026-11-21 to 2026-12-23, V75/V85 | 43 | Scored after freezing |

Coefficients, scripts and test inputs were hashed before the later test. No race
appears in both test sets.

## Results

All 401 later races, same races for every model:

| Model | Winners | Top 3 | MRR | Log loss | Brier | Time error (s/km) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Market only | 170 (42.4%) | 74.1% | 0.610 | 1.6520 | 0.7298 | 1.24 |
| V43 | 170 (42.4%) | 74.8% | 0.611 | 1.6538 | 0.7313 | 3.50 |
| V44 | 165 (41.1%) | 75.6% | 0.606 | 1.6544 | 0.7313 | 3.79 |
| **Field model** | **177 (44.1%)** | 75.1% | 0.619 | 1.6395 | 0.7250 | **0.92** |

"Market only" is odds and streck fitted on the same training races. Its time
error comes from predicting the field median plus a constant for every horse.

Field model minus reference, with 95% intervals from resampling race dates:

| Reference | Winners (percentage points) | Log loss |
| --- | --- | --- |
| Market only | +0.25 to +3.43 | −0.023 to −0.003 |
| V43 | −0.27 to +3.99 | −0.047 to +0.021 |
| V44 | +0.93 to +5.28 | −0.045 to +0.016 |

The development races gave 333 winners, against 329 for V43 and 331 for V44.

## How to read this

- **The time forecast is clearly better.** It also beats the constant benchmark.
- **The ranking gain is small.** Seven extra winners in 401 races is encouraging,
  not proof. The 39% floor and the requirement to beat V43 and V44 are met.
- **V75/V85 is unproven.** On those 43 races the field model had 19 winners
  against 17 for V43, but worse log loss (1.791 against 1.743) and fewer winners
  in its top three (65.1% against 72.1%).
- **Prices are closing prices.** Odds and streck were collected after the races,
  so results with the prices available before the deadline may be weaker.
- **The market-only comparison was added after the test was scored.** It was not
  part of the frozen plan.
- **Coupon returns were not measured.**
- **Some coupons will be incomplete.** Of 447 later races, 46 were left out. In 29
  a horse had no recorded time, which stops every model. In 2 the stored time was
  impossible and is now refused for all models. In 15 a horse only had times from
  invalid starts; those were refused in this test but are scored since the change below.

## Becoming the default

- **Doubtful times.** A horse whose only times come from invalid starts is now
  given the field's average pace instead of stopping the coupon. These are mostly
  French cards (Vincennes) and Norwegian coldblood races. Across all collected
  races 593 such horses won 69 times, against 58 expected from the odds.
- **Same coverage as V43.** All 401 earlier results are unchanged. The 15 extra
  races gave 7 winners, against 6 for V43 and 6 for V44. That rule was written after
  seeing which races were refused, so those 15 are not an independent test.
- **Totals on the 416 races every model can score:** field model 184, V43 176,
  V44 171. The 39% floor, MRR and coverage limits hold against both references.
- **V75/V85 alone does not pass.** On those 43 races the field model has more
  winners (19 against 17 and 18), but coverage of the winner in the top three is
  65.1% against 72.1% and 74.4%, outside the allowed one percentage point.
- **References.** `DEFAULT_WEIGHTS` still means V43 so that older evaluations stay
  reproducible. The app uses `FACTORY_WEIGHTS`. A future replacement must also beat
  the field model, on races after its training period.

## Reproduction

The datasets are local and excluded from Git. `RATINGS.json` holds the earlier
races used for driver ratings.

```sh
npx tsx scripts/field-model.ts features train.json calibration-dataset-5y-repaired-v2.json train-v64v65.json
python scripts/field-model.py train.json
npx tsx scripts/field-model.ts compare test.json later.json RATINGS.json games.json
python scripts/field-model.py test.json
```

The first pair refits the coefficients and must reproduce those in the source.
The second pair prints the comparison with V43 and V44. The market-only
benchmark is a local script, `reports/norm/recheck/market_baseline.py`.
