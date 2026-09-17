# Historical winning-margin feasibility

This is a coverage audit and experimental feature extraction, not evidence of predictive lift. Production form and weights are unchanged.

## Reproduction

```powershell
npx vitest run scripts/__tests__/margin-form-data.test.ts
npx tsx scripts/audit-margin-form.ts reports/margin-form-2026-09-16/replay
```

Input: `calibration-dataset-5y-repaired-v2.json`, SHA256 `f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`.
Sources: 2,767 hash-validated frozen race responses in `reports/dataset-repair-2026-09-15/source/races`.
Outputs: summary, per-horse experimental features, source hashes and missing historical race IDs under `reports/margin-form-2026-09-16/initial`.

## Results

- 2,536 source races have usable margin labels (91.7%). One additional nonempty label is `-`, treated as missing.
- 31,895 nonscratched target horse-starts.
- 103,020 historical-start occurrences in their latest five available `allTimes` entries; these are not independent observations or unique races.
- 24,157 occurrences link to a saved full race and matching horse (23.4%).
- 28,565 historical winning occurrences; 4,008 have a verified winning horse and usable margin (14.0%).
- 3,486 target horse-starts have at least one measured prior win (10.9%).
- 2,896 have at least one numeric margin (9.1%).
- 30,446 distinct prior race IDs across available history are absent from this source archive. This is not a count restricted to the selected last five.

Missing coverage is not confined to old data: linked historical starts are 25.5% in 2025 and 26.4% in 2026, versus 14.3% in the truncated 2021 window. The archive mainly contains target meetings, not all meetings where those horses previously ran.

## Feature Safety

Select the latest five available starts before joining margins. Require dates strictly before the target date, consistent race ID dates, and exact horse identity. Deduplicate known race IDs. Missing race IDs retain their place in the history window, but cannot supply margins.

Only verified winners receive the race's winning margin. Numeric lengths use recency weights 16, 8, 4, 2, 1 among available numeric winning observations. Photo-finish labels remain categorical, unknown/missing values remain null, and lengths are never converted to seconds. The feature is descriptive and conditional on wins; it is not a replacement probability or a validated score adjustment.

The existing `allTimes` is filtered timing history, not the complete sequence of starts. A proper recent-performance test must also account for excluded starts, including gallops and disqualifications, rather than silently extending back to older successful runs. Date ordering prevents using the target result, but does not establish as-published historical timestamps.

## Next Measurement

First enrich the historical race IDs actually needed for the predefined history window, retaining failures and acquisition timestamps. Then compare existing form against form plus margins on identical chronological evaluation races, with tuning confined to earlier data. Report winner accuracy, probability calibration, spiked-leg outcomes and coupon coverage at fixed budget, with uncertainty grouped by meeting date. Do not select a production weight from this coverage subset, or label reused holdout results as fresh confirmation.

## Fresh Fetch Spot Check

Executed `scripts/spotcheck-margin-source.ts`, followed by `scripts/classify-margin-spotcheck.ts`. Artifacts are in `reports/margin-form-2026-09-16/spotcheck`; each raw response has a URL, timestamp, HTTP status and SHA256. The manifest fixes the sample before fetching.

Sample: 15 missing races per year 2021-2026 plus 10 before 2021, selected by SHA256 ordering with seed `margin-source-20260916`. All 100 IDs are distinct, spanning 2014-11-01 to 2026-08-04. These are equal-year strata, not a population-weighted availability estimate.

| Period | Fetched | Usable margin |
| --- | --- | --- |
| Before 2021 | 10/10 | 10/10 |
| 2021 | 15/15 | 15/15 |
| 2022 | 15/15 | 14/15 |
| 2023 | 15/15 | 13/15 |
| 2024 | 15/15 | 15/15 |
| 2025 | 15/15 | 13/15 |
| 2026 | 15/15 | 14/15 |

All 100 requests succeeded; 94 races have usable margin labels, and 93 have both a usable margin and an explicitly recorded winner. A margin label alone is not sufficient for a verified winning-horse feature.

Of 211 distinct expected race/horse-ID links, 204 match a starter. Their checks classify as:

- 186 exactly match stored finish order.
- 16 match official `place`, not `finishOrder`. The stored history mixes these semantics; 0 means unplaced, not a literal finishing position. One nonzero place also differs from finish order.
- 2 matching horses have no individual result in the response.
- 4 remaining links use invalid horse ID 0 (which can collapse different horses).
- 3 remaining positive horse IDs are absent from the returned field; identity remains unresolved, with no name-based substitution made.

Conclusion: fetching missing historical result data is feasible in this sample, including older races. Before extending feature coverage, reject or repair invalid identity links, preserve official-place versus finish-order semantics, and require a verified individual winner. This does not demonstrate model improvement and does not require replacing the entire five-year dataset. No production data or weights were changed.
