# Corrected Measurement: 2026-09-15

Historical intermediate run. See [the repaired-source rerun](dataset-repair-2026-09-15.md)
for the later 604-race paired comparison. The numbers below remain unchanged as
an audit trail of the original input and implementation.

V43 has the highest observed winner accuracy in this comparison. Its advantage
over the odds favourite remains uncertain. The corrected residual experiments do
not show a stable improvement in winner selection. This does not demonstrate
that useful additional signal is absent.

## Subsequent Source Check

A [fresh random API check](dataset-spotcheck-2026-09-15.md) found nine explicitly
scratched horses among 116 stored entries across ten races. Their scratch flags
were lost during extraction. All nine missing win-pool prices in that sample
belong to scratched horses: complete odds fields change from 5/10 to 10/10 when
actual starters are used. Consequently, the 332 and 1,562 counts below describe
stored fields, not validated odds coverage among actual starters. Preserve these
results as an audit of the stated input, but recover scratch status and rebuild
the evaluation population before treating them as a final benchmark.

## Holdout: Identical 332 Complete-Odds Races

Period: 2025-08-30 through 2026-08-25. These dates were inspected in earlier
experiments, so this is a historical audit, not a new untouched test set.

| System | Winners | Accuracy | Difference vs odds |
|---|---:|---:|---:|
| V43, unchanged production weights | 130 / 332 | 39.16% | +0.90 pp |
| Odds favourite | 127 / 332 | 38.25% | Reference |
| FIXED residual, market coefficient 1 | 126 / 332 | 37.95% | -0.30 pp |
| FREE residual, estimated market coefficient | 127 / 332 | 38.25% | 0.00 pp |

V43 and odds agree on 251 races, with 109 shared wins. In the other 81 races,
V43 wins 21, odds wins 18, and neither wins 42. Exact McNemar p = 0.7493.
The 95% paired date-bootstrap interval for V43's advantage is [-3.11, +4.89] pp.
This interval is descriptive and does not account for previous model selection.

FIXED disagrees with odds in 15 races: 2 model wins, 3 odds wins, 10 neither.
Its advantage interval is [-1.58, +0.94] pp. FREE disagrees in just two races,
with neither pick winning either race. Its observed bootstrap is degenerate;
the zero width is not evidence of equivalence.

Across all 604 holdout races, V43 wins 236 (39.07%) and the streck favourite
wins 228 (37.75%). This separate, paired comparison is +1.32 pp, interval
[-1.32, +4.00] pp, exact McNemar p = 0.3891.

## Older Rolling-Origin Test

Five expanding outer date folds, each with two earlier inner validation folds
for selecting regularization. No date is split across training and testing.

| System | Winners / 675 | Odds winners / 675 | Difference | 95% date-bootstrap interval |
|---|---:|---:|---:|---|
| FIXED | 290 | 288 | +0.30 pp | [-0.74, +1.43] pp |
| FREE | 289 | 288 | +0.15 pp | [-0.76, +1.17] pp |

Final regularization was chosen using only the older training period:
lambda = 1 for FIXED, lambda = 10 for FREE. FREE's fitted log-odds coefficient
is 1.14478666. No setting was changed in response to holdout accuracy.

## Verification And Limits

- Source: 2,767 races, 33,489 horses. No result-based horse removal; no race
  excluded for absent/ambiguous winners. Complete odds exist for 1,562 full fields.
- Age, sex and sulky fields use the actual source schema. Horses without history
  remain present, with training-only imputation and missingness indicators.
- Neither horse residual contains odds, streck, market ranks or result fields.
  Driver history cannot include the current race or test-block outcomes.
- 25 focused tests passed. App TypeScript and the new TypeScript entry points
  typechecked. An independent check of 3,554 saved prediction rows matched
  winners/fields to the original dataset and verified probability sums and NLL.
- Two full runs produced byte-identical prediction files. The second run only
  improves the label for a degenerate bootstrap; settings and predictions match.
- The production pipeline emits two existing negative-time warnings. Both
  affected horses rank 12th, not first. The audit preserves production behavior.
- Prices are historical closing odds. Aggregate inputs lack pre-deadline capture
  timestamps. Live performance and profitability are not measured here.
- There are 3,901 saved odds rows covering 48 races, but no matching frozen V43
  inputs/predictions. The 16 rows in the existing forward log lack prediction
  timestamps and were produced by post-result recomputation.

## Evidence

Protocol: [measurement-protocol.md](measurement-protocol.md).

Full run: `reports/measurement-2026-09-15-verified/`, containing `input.json`,
`summary.json`, `predictions.jsonl` and `report.md`. Large datasets and generated
reports follow the repository's existing ignore rules; matching local data is
required to reproduce this run from a checkout.

Dataset SHA-256:
`f12976769a6b0bf2861ec41f96db2e9f5162fd51e938c37e518686f8552cd41f`

Predictions SHA-256:
`b291d6593c762a73e7004e006c87d8d8efa8dc3116846b2e90790ac1f462c22f`

The run manifest additionally records source-file hashes, unchanged V43 weights,
every validation candidate, date boundaries, random seed and software versions.
