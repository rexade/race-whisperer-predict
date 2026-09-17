# Random Source Validation: 2026-09-15

Ten dates were drawn uniformly without replacement from the existing five-year
dataset, then one race uniformly from each selected date. The complete stored
field was checked, not just one horse. The draw used Node crypto.randomInt; the
selection was saved before the first HTTP request and no sample was replaced.

All ten samples completed: 148 new successful HTTP requests, from
2026-09-15T19:16:59Z through 19:17:38Z. Requests went directly to ATG's public
racinginfo API with cache-revalidation headers. Response bodies, headers, fetch
timestamps and SHA-256 hashes are saved separately from the original dataset.

The sample contains 116 stored start-list entries: 107 actual starters and nine
explicitly scratched horses. These are not 116 independent races.

## Main Finding: Missing Scratch Status

All nine entries without win-pool odds are explicitly marked `scratched: true`
in the fresh API responses. The dataset retains these horses but drops that
flag. The current collector repeats this omission.

- Complete odds with every stored entry included: 5/10 races.
- Complete odds among actual starters: 10/10 races.
- Scratches were established from API flags, never inferred from absent odds
  or results. Missing results can also mean disqualification.

This invalidates interpreting the earlier "1,562 complete fields" or "332
holdout fields" as established odds availability among actual starters. Those
counts describe the stored fields, which can contain non-runners. The full
extent must be established by recovering explicit scratch status, then
rebuilding the evaluation population. This sample does not prove that every
missing price in the five-year dataset is a scratch.

## Selected Races

Every selected race has the same stored/fresh field identities and winner.
Historical time arrays and their derived metadata reproduce unchanged.

| Date | Race ID | Stored entries | Scratched | Changed existing fields |
| --- | --- | ---: | ---: | --- |
| 2021-08-28 | 2021-08-28_9_11 | 10 | 0 | None |
| 2022-03-26 | 2022-03-26_5_10 | 15 | 1 | None |
| 2022-04-09 | 2022-04-09_7_10 | 12 | 4 | None |
| 2023-06-11 | 2023-06-11_78_7 | 10 | 0 | 10 start-point values: 500 -> 0 |
| 2024-03-30 | 2024-03-30_85_12 | 10 | 1 | 10 start-point values: 500 -> 0 |
| 2024-05-12 | 2024-05-12_55_8 | 12 | 1 | 12 start-point values: 500 -> 0 |
| 2024-09-29 | 2024-09-29_5_10 | 12 | 0 | One horse win percentage: 1500 -> 0 basis points |
| 2025-11-02 | 2025-11-02_5_6 | 12 | 0 | None |
| 2026-01-17 | 2026-01-17_14_5 | 8 | 0 | None |
| 2026-04-02 | 2026-04-02_16_11 | 15 | 2 | None |

Trainer fields are additional in all 116 freshly collected entries because the
baseline file predates trainer extraction. The separate trainer-enriched file
contains nine of these races, with 106 matching entries: all 424 compared
trainer fields reproduce exactly.

## Independent API Checks

Recollection alone is insufficient: the same code can reproduce the same bug.
These checks also inspect unmodified API fields independently of the collector.

| Check | Result |
| --- | --- |
| Race distance, start method and track | 30/30 compared fields match |
| Winner | 10/10 races match |
| Available win-pool odds | 107/107 prices match after API division by 100 |
| Streck | 116/116 stored values match the selected game pool |
| Historical records | 452/452 matched; 437 from detail, 15 from extended responses |
| Historical time, distance, method, finish and gate | All compared facts match |
| Stored same-day/future history | 0 records |
| Historical average/last odds | 116/116 of each are 100 times decimal odds |
| Earnings per start | 116/116 are about 100 times the API's explicit earningsPerStart |
| Age | Source age present in all 116; usable stored birth year absent in all 116 |

For example, Hickothepooh in `2021-08-28_9_11` has API life earnings per start
`4,158,742`, while the dataset stores `415,874,255`. API life earnings are
`390,921,800` over 94 starts, independently confirming the extra factor of 100
in the collector. The small difference from an exact integer factor comes from
rounding. Its stored historical mean odds are `1174.065789`, versus decimal
`11.74065789` reconstructed from dated API records.

The 32 start-point discrepancies are stored fallback 500 versus explicit source
zero. The win-percentage discrepancy is horse `784822` on 2024-09-29: stored
1500 basis points (15%) versus explicit source zero. The current extraction code
preserves these zeros, but the existing dataset still contains the old values.
Do not globally replace every 500 or 1500: those can also be genuine values.

Three unreported shoe configurations become stored barefoot values. All three
belong to scratched horses in this sample. Eight absent sulky types become VA;
all eight also belong to scratched horses. Other source-missing fields include
foreign horse IDs, a gate number, driver statistics and shoe-change flags. The
machine-readable report distinguishes these from matches and explicit changes.

## Limits And Next Action

- The findings concern this random sample; ten races do not certify the full
  dataset, prove a predictive edge, or establish the prevalence of each error.
- Fresh horse-detail responses contain 1,613 records on or after the historical
  target date. The stored history correctly excludes them in this sample.
  Fresh API data is not automatically point-in-time data.
- Neither closing odds nor scratch flags here establish when information was
  available before the betting deadline. Prospective evaluation still needs
  frozen prediction-time inputs.
- Repair the unit conversions and preserve explicit scratch/missingness flags
  before refreshing data. A complete recollection with unchanged code would
  repeat the unit and scratch-status errors.
- Existing base and trainer datasets and production code were not modified.
  This is a data sanity check, not a rerun of model fitting or winner accuracy.

## Reproduction And Evidence

Collection: `reports/dataset-spotcheck-2026-09-15/`.
Final analysis: `reports/dataset-spotcheck-2026-09-15/final/`.
Earlier analysis artifacts are retained; the final analysis adds explicit
extended-source verification and scratch-status accounting, using the same draw
and HTTP responses throughout.

```powershell
npx tsx scripts/spotcheck-dataset.ts --selection reports/dataset-spotcheck-2026-09-15/selection.json --out reports/dataset-spotcheck-new-run
npx tsx scripts/analyze-spotcheck.ts reports/dataset-spotcheck-new-run
npx vitest run scripts/__tests__/spotcheck-data.test.ts
```

The collector refuses to overwrite an existing output directory. Analysis also
refuses to overwrite earlier reports; an optional second path after the input
directory selects a new analysis output directory. Failed samples are reported,
not replaced by new draws. Missing-on-both-sides is not counted as a match.

Source dataset SHA-256:
`f12976769a6b0bf2861ec41f96db2e9f5162fd51e938c37e518686f8552cd41f`
