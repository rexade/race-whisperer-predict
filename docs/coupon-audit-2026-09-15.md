# Whole-Card Coupon Audit

The current app's coupon calculation was reproduced on the repaired dataset,
with ATG game IDs, complete leg membership and actual **game-pool results**.
This did not optimize new weights, temperature or spik rules.

## Result

Same V85 budget ceiling: 250 SEK / 500 rows, 65 complete games.

| Strategy | 8 correct | 7 correct | 6 correct | Mean cost SEK |
|---|---:|---:|---:|---:|
| V43 | 1/65 | 7/65 | 15/65 | 226.17 |
| V44 | 1/65 | 8/65 | 15/65 | 226.58 |
| Odds | 1/65 | 11/65 | 18/65 | 228.46 |

All three got the same game entirely right: `V85_2025-11-15_14_3`.
Each missed every other game somewhere. V44/V43 selected different systems on
49 of 65 games; there was no exclusive full-card success for either model.
The 12 V75 games are separate: all strategies got 0/12 entirely right.

The observed V85 rate is 1.54%, with an exact binomial 95% interval of
0.04%-8.28% under independent-card assumptions. Exact paired p = 1 does not
establish equivalence. With zero discordant successes, the empirical paired
bootstrap is degenerate and provides no informative interval for the advantage.

V44's estimated V85 full-card probability averaged 4.16%, against 1.54%
observed. That estimate is not evidence of improved coupons. Its per-leg
coverage was 63.65%, versus V43 62.88% and odds 65.19%; these are descriptive,
not new selection criteria. Budget ceilings match, actual costs do not exactly.

## Source Findings

154 newly fetched calendar/game responses establish 77 games and 604 races.
Three races require distinguishing betting settlement from finish-order labels:

| Race | Stored finish-order winner | Paid winner numbers |
|---|---|---|
| 2025-09-27_6_5 | 10 | 7 |
| 2025-12-31_8_7 | 6 | 7 |
| 2026-06-21_19_11 | 1 | 1 and 9 |

Game-pool and win-pool results agree in each case. The last is a dead heat.
The audit retains these games and scores a leg as covered when any paid winner
is selected. Original labels and both winner sets remain in the records.
Excluding the three affected games leaves the same full-card conclusion:
1/63 for each V85 strategy and 0/11 for each V75 strategy.

The rule amendment was documented before calculating any coupon outcomes.
No dataset or previous report was overwritten. Reconciled original-label top-1
counts remain V43 237/604, V44 240/604, odds 230/604. Using pool winner sets adds
one correct first choice to each strategy; that is a label change, not an
improvement in the predictions.

## Implementation And Verification

- The app and evaluator now share `allocateCouponCoverage`, including the
  existing odds > 2.0 minimum-two-horse rule and unchanged temperature 2.869.
- The old `shadow-ticket.ts` now delegates to the new audit instead of reading
  the unrepaired dataset and its unversioned, incomplete-policy cache.
- 1,208 full production race runs, 13,798 exact horse-score parity checks and
  154 coupon/app allocation checks per run.
- Python independently checks sources, probabilities, selections, costs,
  dead-heat handling and actual outcomes.
- Initial run/replay and final report run/replay produce identical selections;
  the final report replaces zero-width bootstrap display with an explicit
  warning. All earlier audit artifacts are preserved.
- 443 TypeScript tests and 27 Python tests pass; app and coupon-script type
  checks pass. No production weights, thresholds or ranking rules changed.

These are reused historical closing prices and final scratches, not information
frozen before the first leg. No prospective performance or ROI is established.
More full-card successes, or genuinely new validation data, are required before
claiming that a V44 coupon policy improves the chance of all correct.

## Artifacts

- [Protocol and source amendment](coupon-audit-protocol-2026-09-15.md)
- [Final report](../reports/coupon-audit-2026-09-15/final/report.md)
- [Full statistics](../reports/coupon-audit-2026-09-15/final/summary.json)
- [Per-card selections](../reports/coupon-audit-2026-09-15/final/predictions.jsonl)
- [Source responses and hashes](../reports/coupon-audit-2026-09-15/source/manifest.json)

```powershell
npx tsx scripts/evaluate-coupons.ts --out reports/new-coupon-run
python scripts/analyze-coupons.py --run reports/new-coupon-run
```
