# Payout-aware coupon goals, 2026-09-26

## Implemented

The coupon panel has a new control, **Kupongmål**:

| Goal | What it maximizes | Constraint |
| --- | --- | --- |
| Träffchans (default) | Model chance that every leg is covered | Budget. Identical to the previous planner. |
| Balans | Expected top-tier payout | Keeps at least 1/2 of the best achievable hit chance |
| Värde | Expected top-tier payout | Keeps at least 1/4 of the best achievable hit chance |

Träffchans is unchanged and remains the default, so nothing changes unless a
goal is chosen. The coupon panel, race views and Excel export show, per horse,
the model chance, the win-pool chance and the **value**: win chance divided by
streck. The coupon shows a **value index** per leg and for the whole row.

## Why payout, not only hit chance

V-games are pari-mutuel. A winning row is paid the pool divided by the number
of winning rows, and the public's rows contain each horse in proportion to its
streck. Treating the public's choices as independent across legs, a row's
expected payout relative to the crowd's average row is the product over legs
of `p / streck`. A value index of 1.00 is exactly what the crowd buys.

The previous planner maximized only the hit chance, so it bought the most
probable rows. Those are also the most played rows: when they come in they
pay least. Its objective could not see that difference, and neither could the
all-correct count used to evaluate it (1-4 hits in 65 cards).

## Which probability prices value

Hit chance comes from the model, as before. Value is priced by the **win-pool
odds corrected for the favourite-longshot bias**, `q^1.14478666` normalized
(`src/services/analysis/marketProbability.ts`). Reasons:

- The model's calibrated probabilities are flatter than the market for
  longshots. The market part of the score alone (about 2.2 s per log-odds unit
  in V43/V44) through the coupon temperature (2.869 or 3.073 s) implies
  `p ∝ q^0.72-0.77`. In a visual check with illustrative data, model pricing
  singled a 92-odds horse on a 2.4 % model chance where the odds imply about 1 %.
  Other score components correlate with the market and may offset part of
  this; the evaluation tool compares model and market log loss directly.
- The repository's own measurement found the truth sharper than the win pool:
  the FREE model's fitted log-odds coefficient was 1.14478666
  (docs/measurement-2026-09-15.md). That coefficient is the default exponent.
- Win pool against V-pool is a structural difference that needs no better
  prediction than the market. In the 48 committed snapshot races (median 129
  minutes before post, no outcomes), streck exceeded the win-odds share by
  about 22 % for the two shortest-priced horses and fell short of it by 25-30 %
  below a 10 % win-odds share. That is descriptive, not evidence of profit.

`valueSource: 'model'` remains available to offline tools for comparison.

## Why a hit-chance floor

Pure expected-payout maximization produced lottery tickets on synthetic data:
near-zero chance of all correct, and 0-2 correct legs on most cards. It is
also exactly where the payout estimate fails: for combinations the crowd has
almost no rows on, our own rows would be a large share of the winners and the
real payout is capped by the pool. Each payout goal therefore maximizes
`(1 - w) ln P(all correct) + w ln E[payout]` with the largest `w` that keeps
its floor. The optimal hit chance can only fall as `w` rises, so a binary
search finds it. Streck below 1 % is priced as 1 %.

## Algorithm

`allocateWithHitFloor` in `src/services/analysis/ticketBudget.ts`:

1. Per leg, enumerate every subset (fields up to 16 horses) and keep, per
   subset size, only subsets not beaten on both hit chance and value.
2. For a weight `w`, pick the best subset of each size, then run the existing
   exact integer-product DP over row counts.
3. Binary-search `w` against the hit-chance floor.

The previous prefix allocator is unchanged for Träffchans. The DP now uses
back-pointers instead of copying count arrays, which keeps identical results.
A typical V85 card (8 x 15 horses, 500 rows) takes about 22 ms; 20,000 rows
about 80 ms.

Under **Begränsa spikar**, a payout goal may single a horse only if that horse
itself has odds of at most 2.00. The existing rule for Träffchans is unchanged.

## Verification

- Exhaustive comparison over every rectangular selection on 150 random small
  cards and five weights; equality with the prefix allocator at `w = 0` on
  100 cards; floor, monotonicity and budget checks on 60 cards x 5 floors.
- Plan tests: default unchanged, floors kept, value reported consistently,
  fail closed ('no-market') when any horse lacks win odds or streck.
- UI: component tests for goal switching, selection by set rather than rank
  prefix, and the value badge. Checked in Chromium at 1365x1000 and 390x844
  with no horizontal overflow.
- Excel: goal, value index, per-leg value, model chance, win-pool chance and
  value columns.
- `scripts/evaluate-value-coupons.ts` ran end to end on a synthetic dataset
  with a planted streck bias and recovered it. That checks the mechanics only.

## Not established

Nothing here has been evaluated on real settlements: the session that built
it had no access to ATG or to the frozen local datasets. The goals are a
change of objective, not a demonstrated improvement. Use Balans or Värde for
real money only after the evaluation below supports them.

## Evaluate on the frozen data

```sh
npx tsx scripts/evaluate-value-coupons.ts \
  --dataset calibration-dataset-5y-repaired-v2.json \
  --from 2025-08-30 --through 2026-08-25 --model V44 \
  --cards reports/coupon-audit-2026-09-15/source/manifest.json \
  --out reports/value-coupons-2026-09-26
```

Read, in order:

1. **Sharpened win-pool odds / streck buckets.** If realized return rises
   across buckets and the top buckets stay above 1 with their intervals, the
   market-priced value signal is real on this data. If it is flat, the
   payout goals have nothing to exploit.
2. **Paired leg-return difference** of Balans and Värde against Träffchans.
   Leg returns pool over every leg of every card, far more data than
   all-correct cards. An interval above 0 supports the goal.
3. **Model-priced rows**, to check whether the model prices value better.
4. `rawPayouts` in cards.jsonl carries each game's payout object unchanged, so
   streck-implied returns can be checked against kronor.

These 604 races have been inspected before. A clean test needs cards after
2026-08-25, or coupons saved before the deadline and scored afterwards.
