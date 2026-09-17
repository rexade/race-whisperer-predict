# V85 history validation and coupon analysis

Completed 2026-09-17 after the history repair in `6b09e75` was pushed at the
user's request to prioritize publishing before the credit limit.

## Decision

The repair improves historical coverage, but **does not pass V85 non-regression**.
V44 remains above 39% first-choice accuracy, yet loses two winner selections.
DEFAULT remains below 39%. No weights, factory default or coupon parameters were
changed. This result must not be described as an approved general model improvement.
The pushed input-data correction is not automatically gated by the offline model
promotion screen; that screen neither reverted the repair nor changed app defaults.

## V85 comparison

Fixed cohort: 65 accepted V85 cards, 520 races and 5,933 active starts, from
2025-10-25 through 2026-08-25. Later V85 rounds are not included. Their planned
separate source inventory was interrupted and is not claimed as completed.

Captured 6,453 detail/extended responses, zero failures. Both processors replayed
the same immutable captures, retaining identical race data, official winners,
scratches, model weights and driver ratings trained through 2025-08-26. The old
processor was reconstructed from `fd10887` and first reproduced the original
V86 dataset byte-for-byte. Its V85 metrics on new captures also exactly match
the frozen original metrics, so the regression is not explained by source drift.

| Model and fixed cohort | Before | After |
| --- | --- | --- |
| V44, all 520; incomplete fields earn no hit credit | 206/520 (39.6154%) | 204/520 (39.2308%) |
| V44, same 518 complete fields | 206/518 (39.7683%) | 204/518 (39.3822%) |
| DEFAULT, all 520 | 202/520 (38.8462%) | 200/520 (38.4615%) |

V44 gains `2025-12-06_6_8` and loses `2026-02-07_5_10`,
`2026-04-04_85_11` and `2026-07-28_7_5`. On the same 518 fields, winner top-3
falls 381 to 379, top-5 falls 447 to 444, and MRR falls 0.589241 to 0.587062.
On the same 483 strictly dated fields, V44 top-1 falls 191 to 190.

Valid prior dated history increases from 5,889 to all 5,933 starts. The 42 invalid
fallbacks and two zero-time starts disappear. Candidate counts within the unchanged
selection window: 657 starts with one valid time, 1,010 with two, 4,266 with three
or more. All retained dates and active identities were checked. Original frozen
data includes scratched horses' raw rows; those were verified as declared scratches
and excluded from active-field comparisons, not silently counted as missing starters.

## Coupon comparison

Protocol was declared before outcomes: actual unchanged `buildCouponPlan`, V44
primary, DEFAULT as context, 250 SEK primary budget, full stake, unrestricted
singles. Sensitivities: 100 and 500 SEK. Official leg order, winner sets, model
identity and the existing date-gated V85 probability calibration were verified.
No outcome labels enter allocation; no budget or parameter was selected by results.

Paired complete cards, V44 at 250 SEK:

| Product | Same cards | Exactly 8 before/after | Exactly 7 | Exactly 6 | At least 6 |
| --- | --- | --- | --- | --- | --- |
| V85 | 63 | 1 / 1 | 5 / 5 | 21 / 22 | 27 / 28 |
| V86 | 46 | 4 / 4 | 9 / 9 | 15 / 17 | 28 / 30 |

V85: three cards gain a covered leg, two lose one, 58 are unchanged. Mean cost
changes 240.51 to 240.89 SEK. Missed singles fall 87/165 to 83/163, but 55/63
cards still contain a missed single. Ten cards change their allocation counts.

V86: three cards improve, one regresses, 42 are unchanged. Mean cost changes
242.13 to 242.28 SEK. Missed singles remain 38, from 89 versus 91 singles.
Eleven cards change their allocation counts.

Coverage expands from 63 to 65 usable V85 cards and 46 to 54 V86 cards. The two
new V85 cards add no eight-right hit; the eight new V86 cards add one. These are
additional eligible cards, not gains on the same previously playable population.
The strict-history paired subsets contain 45 V85 and 32 V86 cards; detailed
separate results are retained in the machine reports.

Sensitivity, same paired cards, V44 exactly-eight counts before/after:

| Budget | V85 | V86 |
| --- | --- | --- |
| 100 SEK | 1 / 1 | 1 / 1 |
| 250 SEK | 1 / 1 | 4 / 4 |
| 500 SEK | 3 / 4 | 4 / 5 |

Larger budgets spend more and are not demonstrated to improve returns. At 100
SEK, V85 has one improved versus four regressed cards, and V86 exactly-seven
cards fall ten to eight. The repair is not better under every setting.

## What to investigate next

1. Singles and probability calibration: on the paired V85 candidate coupons,
   83 of 182 missed legs are singles. Their observed failure rate remains high.
   Test any revised single-selection policy on separate later data, not these
   outcomes, and preserve the current budget while comparing.
2. Ranking depth: 116/182 V85 missed legs have the winner ranked fourth or lower;
   66 have the winner ranked second or third. Better singles alone cannot fix all
   misses. For V86 the corresponding counts are 68/99 and 31/99.
3. Investigate the three lost V85 top choices and validate on later rounds before
   promoting a model replacement. Do not tune specifically to recover these races
   and then report them as independent validation.

These are retrospective coverage counts using closing markets and final scratches,
not paid bets, payout/ROI evidence, independent prospective validation or a guarantee
of future 39% accuracy. No bet was placed. Improved data correctness and higher
V86 top-1 accuracy do not establish improved V85 accuracy or full-coupon results.

## Verification and artifacts

705 TypeScript tests, 32 analysis Python tests, 53 backend tests, application and
all offline TypeScript checks, lint and build pass. GitHub CI for `6b09e75` passed
frontend, backend and analysis jobs. No application code changed during these
V85/coupon runs; this follow-up adds evidence and corrects status documentation.

Local immutable sources, pinned executable bundles and comparison evidence:
`reports/v85-history-fix-2026-09-17/`, especially `comparison.json`.
Coupon protocol, executable bundle, full per-card selections and summaries:
`reports/history-coupon-analysis-2026-09-17/{v85-same-source,v85-frozen,v86}/`.
These generated artifacts remain local and Git-ignored; this summary is committed.
