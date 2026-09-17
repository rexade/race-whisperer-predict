# Saved prediction review, 2026-09-17

## Scope and provenance

Compared original Downloads Excel exports with official ATG settlements for four
recent rounds. No prediction was recomputed and no weight, probability parameter
or default model was changed using these outcomes.

The exports' filesystem creation and modification dates precede their races.
Their workbook core timestamps are empty, however, and filesystem dates are not
immutable audit records. Model identity, weights, prediction input timestamps,
budget and actual played coupon are absent from the original exports. The older
`Win %` column is historical horse win rate, not model win probability.

Consequently these are **saved-ranking diagnostics, not verified V44 performance
or played-coupon results**. The three August/early-September exports also predate
the dated V44 preset. Do not merge different rounds or model versions into a
claimed V44 live hit rate.

## Results

Ranks are the literal saved ranks. No scratched runner is retrospectively removed
and no duplicate export is counted as another race.

| Round | Winner ranks in official leg order | First-choice wins | Top-three coverage |
| --- | --- | ---: | ---: |
| V86 2026-09-16 | 1, 2, 3, 8, 1, 6, 1, 4 | 3/8 | 5/8 |
| V85 2026-09-06 | 2, 2, 5, 3, 5, 2, 8, 3 | 0/8 | 5/8 |
| V64 2026-09-01 | 4, 1, 4, 1, 3, 8 | 2/6 | 3/6 |
| V85 2026-08-29 | 3, 1, 2, 4, 3, 2, 2, 1 | 2/8 | 7/8 |

These four selected exports contain 334 runner rows across 30 races. Every
exported number/name pair matches its official race uniquely; no active runner
at settlement is absent. All 30 exported legs agree with official game order.
Both original V86 exports give the same winning ranks; the later copy is a
duplicate observation, not eight additional test races.

Official sources: [V86 September 16](https://www.atg.se/services/racinginfo/v1/api/games/V86_2026-09-16_40_1),
[V85 September 6](https://www.atg.se/services/racinginfo/v1/api/games/V85_2026-09-06_7_5),
[V64 September 1](https://www.atg.se/services/racinginfo/v1/api/games/V64_2026-09-01_14_4),
[V85 August 29](https://www.atg.se/services/racinginfo/v1/api/games/V85_2026-08-29_9_5).

## V86 diagnosis

- Leg 2: winner #7 Raidhour Newport was second. First choice #3 Global History
  had raw time 74.5 s/km and score 68.5, versus 73.3 and 71.9 for the winner.
  The feature adjustments reversed the raw-time order and produced a 3.4-point
  gap. Exact component attribution is impossible without saved factors/weights.
- Leg 4: #3 Who's in Charge was eighth, 4.8 score seconds behind the first
  choice in the first export (4.7 in the second). This is a substantial ranking
  miss, not merely too few selections around the highest-ranked horses.
- Leg 6: #2 Mellby Orkide was sixth. First choice #5 Dixie Dynamite, #8
  Show Me Heaven and #11 Magnification were scratched at settlement; #8 was
  already absent from the export. Scratch announcement times relative to the
  morning exports are unknown. Original rank is retained.
- Leg 8: #2 Tiberius Victory was fourth, 4.4 score seconds behind #6 Ultimus.

The separate application/export verification sample documented in
[Excel verification](excel-export-2026-09-16.md) used 150.50 kr budget, cost
144 kr, and 576 rows. It directly selected winners in four legs, missing 2, 4, 6
and 8. It is not proof of the user's played coupon; reserve substitutions and
actual payout are not evaluated. Its estimated all-correct probability was
2.0345%, not a validated probability or guarantee.

## Confirmed code fix

`fetchRaceDataForGame` previously sorted the response by each track's local
race number, discarding official game-leg order. This can swap legs on
multi-track V86 cards. The function now preserves `gameInfo.raceIds` order;
`Promise.allSettled` already preserves input order regardless of completion.

The regression uses eight interleaved races from two tracks and deliberately
completes requests in reverse order. It failed before the fix and passes after.
Yesterday's actual race-number sequence was already nondecreasing, so this bug
does **not** explain yesterday's misses. No other reviewed export was affected.

## Follow-up hypotheses, not enabled changes

1. Dampen historical win/place proportions and recent-form signals by their
   actual sample sizes. Current percentage adjustments do not receive a start
   count; perfect recent form from one race can match five wins. This is a code
   property, not proof that it caused Global History's exact score.
2. Evaluate a V86-specific probability calibration. The new exact-V44 profile
   applies to V85 only; V86 still uses legacy temperature 2.869. The summed
   normalized score is a ranking signal, not a validated absolute finishing
   time, and a large score gap alone does not establish a reliable single.
3. Preserve immutable pre-race run records with model/weights, feature inputs,
   acquisition times, probability profile, budget, coupon, scratches and ordered
   race IDs. The existing backend upsert replaces earlier per-race predictions
   and is insufficient to establish which coupon was actually played.

These hypotheses are informed by this review. These rounds must therefore be
marked reviewed/exploratory, not presented later as untouched validation for the
resulting changes. Fit candidates on older chronological training data and use
a separate later validation period; measure ranking, probability calibration and
coupon coverage separately at fixed budgets. Do not tune specifically to make
these four known outcomes win.

## Local evidence and checks

- `reports/v86-review-2026-09-16/`: original cells and workbook hashes, official
  raw responses and request/hash manifest, extraction/capture/scoring scripts,
  `review.json` and `review.md`. Original files were not changed.
- `reports/recent-export-review-2026-09-17/`: the three other exports, official
  raw responses, manifest, scoring script and detailed review.
- 43 focused tests passed across calendar API, day games, race tabs, coupon
  planning and Excel export. Application TypeScript check passed.
- The complete frontend test suite passed: 539 tests in 65 files. Production
  build passed with existing browser-data, chunk-size and driver-import warnings.

Local generated reports are excluded from Git. No commit, push or deployment is
part of this review.
