# Exact coupon allocation

Protocol fixed before measuring the new policy's settled outcomes. No weights,
ranking, probability temperature, source fields or outcome labels will be fitted.

## Objective and defaults

Maximize the product of each leg's covered probability at a fixed budget, using
only prefixes of the existing model ranking. This assumes independent legs and
valid probabilities; it is not an ROI objective or a guaranteed live hit rate.
Exact integer-product dynamic programming replaces the greedy heuristic.

Default: 250 SEK, full stake, no odds-based singling restriction. The old odds
threshold becomes an explicit opt-in; unknown odds do not qualify for a single
in this restricted mode. Incomplete fields/cards produce no coupon. The budget
is a ceiling, not a target that must be spent.

V85 stake options: 100%, 70%, 50%, 30%, with the same share of any payout.
Reduced stakes apply only to mathematical V85 systems. Current row cap: 4,000.
Full stake remains default because changing payout share is a user choice.
The planner accepts budgets up to 10,000 SEK to bound interactive computation;
this is an application limit, not a statement of ATG's maximum stake.

Sources checked 2026-09-16:
- https://atg-extern.kb.kundo.se/guide/spela-v85-med-sankt-insats
- https://atg-extern.kb.kundo.se/guide/vilka-spelformer-finns-och-hur-hogt-ar-radpriset

## Verification

- Compare DP with exhaustive enumeration on 300 deterministic random small fields.
- Test budget floors, invalid data, missing legs, prices, reduced stakes and UI.
- Preserve the prior greedy audit policy under scripts only. Its original frozen
  report and predictions remain untouched; it no longer represents the app.
- Replay ALL 231 frozen V43, V44 and ODDS coupons from
  reports/coupon-audit-2026-09-15/final/predictions.jsonl (SHA-256
  0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c).
- Compare old greedy/full/restricted with exact/full/restricted, exact/full/free,
  and (V85 only) exact/50%/free. Use the frozen per-horse probabilities and pool
  settlement winners, not refreshed data. No selection of favorable dates.
- Verify every selected prefix against the production coupon planner using the
  frozen model scores. Report estimated and observed full-card success separately,
  split V75 and V85. These reused historical outcomes cannot establish a live
  gain. The half-stake comparison is hypothetical, not historical payout or ROI.
- Save new artifacts to a new directory, hash inputs/code, verify reproducibility.
