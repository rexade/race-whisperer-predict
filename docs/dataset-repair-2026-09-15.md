# Source Repair And Fresh Measurement

The reproducible audit now uses actual starters. It does not show that the model
is perfect, nor that the previously broken weights lack useful signal.

## Repairs

All 2,767 original race endpoints were fetched again successfully. The original
file is unchanged. `calibration-dataset-5y-repaired-v2.json` preserves all 386
dates, 33,489 stored identities, market values, outcomes and historical times.
Its sidecar manifest contains input/output hashes and the 2,767 response hashes.

| Input problem | Correction |
|---|---|
| 1,594 unmarked scratches | Explicit ATG flag retained; excluded from predictions and field-relative factors, never inferred from missing prices/results |
| Earnings per start in the wrong units | 33,489 values rebuilt from ATG's explicit earningsPerStart, with a same-unit total/starts fallback |
| Historical odds metadata 100 times too large | 33,139 available averages and last odds converted once to decimal odds |
| Genuine zeros replaced by defaults | Restored 4,622 start-point values, 425 win percentages and 6 place percentages |
| Age ignored when birth year is zero | Direct age is used to derive the race-relative birth year for normalization |
| Missing trainer fields | Trainer metadata added without replacing the original race population |
| Unknown equipment interpreted as known | Unreported shoes/sulky remain unknown and receive no equipment bonus |
| Validation conversion dropped inputs | Preserve scratches, age, sex, equipment flags and market fields through conversion |
| Negative no-history fallback times | Remove unweighted statistics heuristics; retain the existing 1:39.0 display baseline and estimated flag; reject nonpositive ranking times |

Both API routes use the corrected extraction. Raw-time, calibration and CLI
collection cache versions were increased so old derived inputs are not reused.
No model weight was retuned, and no forward collection or betting job was started.

## Missing Odds Were Scratches

Every one of the 1,594 entries without win-pool odds is explicitly scratched.
All 31,895 actual starters have positive odds. Two starters have odds 1.00,
which the frozen measurement rule `odds > 1` excludes at whole-race level.

| Year | Races | Actual starters | Scratches | Complete odds races, >1 |
|---|---:|---:|---:|---:|
| 2021 | 217 | 2,488 | 146 | 216 |
| 2022 | 546 | 6,360 | 307 | 546 |
| 2023 | 525 | 6,035 | 296 | 525 |
| 2024 | 546 | 6,312 | 325 | 545 |
| 2025 | 557 | 6,427 | 316 | 557 |
| 2026 | 376 | 4,273 | 204 | 376 |
| Total | 2,767 | 31,895 | 1,594 | 2,765 |

The earlier 55% figure described fields containing unmarked scratches, not a
five-year archive missing odds for 45% of actual race fields.

## Same Ten Random Checks

The original ten dates/races were retained, not selected again after the repair.
Independent checks against the saved fresh raw ATG responses passed: 3,631
matches, 65 fields absent on both sides, zero differences or one-sided missing
fields. All 452 historical time records matched and preceded their target race.
The sample contains 116 entries, 9 scratches and 107 actual starters; all ten
active fields have complete odds. This verifies the fixes in the sample, not
every historical time in the full archive or pre-race availability.

Evidence: `reports/dataset-repair-2026-09-15/spotcheck.json`.

## Pool Prices And Result Prices

The full source check found 660 stored win-pool prices that differ from the race
result's `finalOdds`, across 143 races. 538 differences match truncation to one
decimal; the other 122 cannot all be explained that way. These fields must not
be assumed interchangeable.

A separate targeted check fetched the actual games for all 143 affected races,
on 39 dates, using 78 new HTTP requests. All 1,589 active starters' stored pool
odds and all 1,589 betting shares matched the newly fetched game pools exactly.
The benchmark therefore retains the verified win-pool prices, not substituted
result prices. This targeted check is additional to, not part of, the random ten.

Evidence: `reports/dataset-repair-2026-09-15/market-pool-check/summary.json`.

## Paired Measurement

Same 604 races on 77 dates, 2025-08-30 through 2026-08-25. Unlike the older run,
all 604 can now be compared against the odds favourite on the same active fields.
V43 uses its existing numeric weights with the repaired input/fallback handling.

| System | Winners / 604 | Accuracy | Difference vs odds |
|---|---:|---:|---:|
| V43, repaired implementation | 237 | 39.24% | +1.16 pp |
| Odds favourite | 230 | 38.08% | Reference |
| Streck favourite | 229 | 37.91% | -0.17 pp |
| FIXED residual | 231 | 38.25% | +0.17 pp |
| FREE residual | 229 | 37.91% | -0.17 pp |

V43 and odds agree on 467 races, with 200 shared wins. The 137 disagreements
contain 37 V43-only wins, 30 odds-only wins and 70 wins for neither pick.
V43's paired advantage has a 95% whole-date bootstrap interval of
[-1.49, +3.81] percentage points; exact McNemar p = 0.4638.

Five older rolling-origin test folds cover 1,189 races. FIXED wins 473 against
474 for odds; FREE wins 471. Their held-out results are 231 and 229 against 230.
Both use lambda 1 selected by earlier inner validation. These residuals do not
establish a stable winner-selection improvement. Their feature list was kept
frozen, so they are not an exhaustive test of all repaired normalization weights.

## Remaining Limits

- Age and trainer identity exist for all 31,895 actual starts. Positive trainer
  rates exist for 24,533; a zero rate is not automatically a missing value.
- Sulky type is unknown on 1,430 actual starts; shoes on 2. Missingness must be
  respected when testing those weights.
- 335 actual starts have no stored historical time records; this is different
  from the production fallback count, because other raw-time fallbacks exist.
  Historical odds metadata is available for 31,558 active starts. Consistency
  is absent on 12,013. Driver experience is zero throughout this dataset.
- No conclusion that every weight is optimal follows from a whole-model test.
  Trainer, age, earnings and historical-odds weights need dedicated, chronological
  tests now that their inputs work. The default weights for these are currently 0.
- Data quantity is enough to begin those tests, not to guarantee power for small
  effects or rare subgroups. There is no evidence here that another complete
  five-year collection is required before starting.
- Market inputs are historical completed-game prices. Input capture timestamps
  and scratch announcement times are unavailable. This is not a live/ROI test.
- The holdout was previously inspected. The intervals and p-values are
  descriptive and do not correct for past model selection or multiple testing.

## Verification

411 TypeScript tests and 8 Python tests passed. Both the app and the audit scripts
typechecked. An independent pass verified all active fields and 5,398 saved
predictions, including 4,794 probability rows, baseline formulas, NLL, chronology
and paired hit counts. Two full runs produced byte-identical predictions.

Final run: `reports/measurement-2026-09-15-repaired-verified/`.

Dataset SHA-256:
`f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`

Prediction SHA-256:
`e35941c5d55ae09dae86425a3f665a8fd75867f3031fc5f9fbf98419c9d3bd76`

```powershell
npx tsx scripts/prepare-measurement.ts --dataset calibration-dataset-5y-repaired-v2.json --out reports/new-repaired-run/input.json
python scripts/measure-residual.py --input reports/new-repaired-run/input.json
npx tsx scripts/verify-measurement.ts reports/new-repaired-run
npx tsc -p scripts/tsconfig.measurement.json --noEmit
```

Original [measurement](measurement-2026-09-15.md),
[random-source audit](dataset-spotcheck-2026-09-15.md) and
[protocol with pre-rerun amendment](measurement-protocol.md) remain available.
Large data and generated reports follow the existing ignore rules and remain
local; a checkout needs the matching datasets and response archive to reproduce.
