# A/B/C reduced-row experiment

## Result

One additional historical V85 full-winning card, but no evidence of an A/B/C-specific advantage. Both the primary A/B/C ticket and the unrestricted top-500-row control win the same two cards. Leave production unchanged. This is reused historical evaluation, not independent confirmation, live performance or ROI.

| Game | Policy | Full cards | New-only / baseline-only | Mean cost SEK | Mean model-estimated full probability |
| --- | --- | ---: | ---: | ---: | ---: |
| V85 | Current exact prefix | 1/65 | 0/0 | 240.38 | 4.584% |
| V85 | A/B/C, at most one C | 2/65 | 1/0 | 250.00 | 6.069% |
| V85 | Unrestricted top 500 rows | 2/65 | 1/0 | 250.00 | 6.082% |
| V75 | Current exact prefix | 0/12 | 0/0 | 241.08 | 10.938% |
| V75 | A/B/C, at most one C | 0/12 | 0/0 | 250.00 | 13.710% |
| V75 | Unrestricted top 500 rows | 0/12 | 0/0 | 250.00 | 13.716% |

The original full-winning V85 date is 2025-11-15. Both reduced policies also win 2026-01-03. The paired exact McNemar p-value for 1 new-only versus 0 baseline-only cards is 1.0. One extra historical card does not establish an improvement in future success rates.

All policies share a 250 SEK ceiling, not identical expenditure: reduced tickets use all 500 rows, while rectangular systems usually leave a small remainder. These results do not isolate the effect of using that remainder from the effect of flexible row allocation. Model-estimated probabilities assume independent legs and correct supplied probabilities; they are not measured live hit rates.

## What was tested

Frozen V44 probabilities and all 77 cards from the existing coupon audit. No training, threshold search, new features or changes to V44. Protocol was written before candidate results were inspected: `docs/abc-coupon-protocol-2026-09-17.md`.

Within each leg A means at least 65% of the top horse's probability; B at least 25%; C is the remainder. The primary ticket purchases the 500 highest-probability distinct complete rows with at most one C horse per row. The secondary control purchases the unrestricted 500 highest-probability rows. A/B/C labels alone do not improve horse predictions.

The current prefix optimizer is exact within rectangular systems. The new control permits individual rows and therefore optimizes over a larger space. Its estimated probability is necessarily at least as high at the same ceiling. This mathematical property is not empirical proof of better real-world results.

## Reduction warning

The reduced V85 tickets include the winning horse somewhere in their union in 451/520 legs, versus 331/520 for the baseline. This does NOT mean those winners form a purchased row. On 18 V85 cards, every winning horse is in the union but no purchased row wins fully. V75 has five such cards (74/84 union-covered legs versus 58/84 baseline).

The evaluator scores complete purchased rows against settlement winners, including multiple-winner cases. It never treats the union as a full mathematical system. Saved tickets are experiment artifacts, not a verified ATG import format. Provider submission and payout behavior have not been tested.

## Verification

- All 77 baseline selections and full-card results reproduce the previously frozen exact-prefix artifact.
- Source predictions and baseline artifact pass their expected SHA-256 fingerprints.
- Top-K dynamic programming agrees with exhaustive enumeration on 150 deterministic random small fields, for three C limits each.
- Focused tests also cover grouping boundaries, ties, uniqueness, budget caps, invalid probabilities, dead heats and false union full wins.
- Script TypeScript check passed.
- Initial/replay manifests, summaries and row-level predictions are byte-identical.

Artifacts: `reports/abc-coupons-2026-09-17/initial/` and `replay/`. Each card includes horse groups, probabilities, baseline counts, actual row index selections and subsequent scoring. No app files were changed.

```powershell
npx tsx scripts/evaluate-abc-coupons.ts reports/abc-coupons-2026-09-17/new-run
npx vitest run scripts/__tests__/abc-coupon-data.test.ts
npx tsc --noEmit -p scripts/tsconfig.abc.json
```
