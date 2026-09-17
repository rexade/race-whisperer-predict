# Historical filtering and combined ATG channels (2026-09-17)

Later follow-up: [V85 and coupon validation](v85-history-coupon-validation-2026-09-17.md)
found a V85 regression (206 to 204/520 top-1 hits), despite full history coverage.
The initial V85 limitation below has since been addressed for the fixed 65-card
cohort. Do not generalize this document's V86 improvement to V85 or full coupons.

Follow-up implementation to the [source investigation](history-source-investigation-2026-09-17.md).
Model weights, factory model, coupon allocation and the recent-three/90-day
raw-time policy are unchanged. This is an input-data repair, not a new model.

## Changes

- A missing historical post position no longer rejects an otherwise usable
  performance. Unknown positions remain unknown, not a fabricated position 1.
  Current-race positions and position-specific feature requirements are unchanged.
- The per-start detail response and one shared extended response per race are
  combined before filtering. Dated results take priority over aggregate fallbacks.
- Matching requires compatible race/start identity and horse identity. Conflicting
  positive horse IDs are rejected; missing IDs require normalized exact names.
  A matching program number cannot override a horse-ID conflict.
- Verified duplicate events count once. Missing-ID matching requires date and
  track plus a compatible race number or performance. Ambiguous matches are not
  added as invented starts. Separate dates/tracks/heats survive downstream dedupe.
- Missing fields can be filled from the other channel; known conflicting values
  retain detail priority and explicit conflict metadata. A numeric time is atomic,
  and an observed gallop or disqualification cannot be cleared by merging.
- Each processed row retains channel provenance. Extended real results are not
  mislabeled as statistics; invalid-time fallback provenance follows its source.
- Extended success responses expire after five minutes. Temporary failures are
  not cached indefinitely. Processed raw-time cache schema advances from 8 to 9.

Historical replay still rejects same-day/future and untrustworthy undated rows,
and excludes aggregate snapshots. Existing gallop, disqualification and other
time-quality rules remain. The all-prior fallback does not fill a partially
populated recent window with old performances merely to increase record counts.

## Frozen V86 comparison

Period: 2025-09-17 through 2026-09-16, 54 games, 432 races, 4,586 active starts.
Only processed raw histories changed. Race inputs, final scratches, official
winner sets (including dead heats), model weights and pre-period driver ratings
were held fixed. Original captures and dataset were not overwritten; 398 missing
extended responses were captured into a separate overlay, with 34 reused captures.

All 4,586 starts now have a valid prior dated time, versus 4,553 before. Invalid-time
fallbacks fall from 25 to zero and zero-time starts from eight to zero. All 432
fields are now complete and have dated history for every active contender.
Within the unchanged selection window, 546 starts have one usable performance,
837 have two, and 3,203 have at least three. The 19,505 selected valid rows all
precede their target race. Raw source history is more extensive than this
filtered selection; these counts are starts, not distinct horses.

The metric below is the percentage of races whose **first-ranked horse wins**,
not full-coupon success, predicted probability, return or saved live performance.

| Fixed evaluation cohort | V44 before | V44 after | DEFAULT before | DEFAULT after |
| --- | --- | --- | --- | --- |
| All 432 races; incomplete fields receive no hit credit | 168/432 (38.89%) | 176/432 (40.74%) | 166/432 (38.43%) | 174/432 (40.28%) |
| Same 424 previously complete fields | 168/424 (39.62%) | 172/424 (40.57%) | 166/424 (39.15%) | 170/424 (40.09%) |
| Same 403 previously complete, strictly dated fields | 160/403 (39.70%) | 162/403 (40.20%) | 158/403 (39.21%) | 161/403 (39.95%) |

There are eight additional top-1 hits for each model and no lost top-1 hits in
this comparison. Four gains come from newly complete fields, four from the fixed
424-field cohort. Both candidate models exceed the exact 39% floor on all 432
races. No weights were fitted to this year.

Not every ranking measure improves: on the same 424 fields V44 top-3 changes
316 to 315 and top-5 changes 379 to 378. DEFAULT top-3 changes 317 to 316 and
top-5 remains 380. This does not establish better coupon coverage or profitability.
Mean reciprocal winner rank on these 424 fields improves from 0.599389 to
0.602622 for V44 and from 0.596836 to 0.601064 for DEFAULT.
It is not a statistical or future-performance guarantee. Inputs remain
retrospective, including closing markets and final scratches; the strict history
cutoff does not turn these into independently saved pre-deadline predictions.

## V85 limitation

Running the new code on unchanged processed V85 inputs produces byte-identical
predictions to the frozen baseline. The existing V85 collection lacks the full
per-start detail and extended captures needed to replay this history change.
Therefore its effect on V85 accuracy is **not measured** here.

The same-input current V85 baseline is V44 206/518 (39.77%) and DEFAULT 202/518
(39.00% rounded, 38.9961% unrounded). An older V44 report recorded 207/518; the
one-hit difference is an already-existing tie-break at `2025-12-30_78_8`, not this
history repair. Numeric scores and official winner sets match that archive.

## AI Runtime Harness

The installed MCP was started using its exported interfaces and an isolated free
port, without modifying its source/global configuration or another session's
server. Its actual browser tools opened atg.se, read the DOM/accessibility tree,
took screenshots and rejected optional cookies through the visible dialog.

The ATG application then remained empty/loading. No ATG application runtime was
registered with the harness, so its runtime-only network tool was unavailable.
Horse search, history pagination and network traces were not verified via the UI.
Own MCP/browser processes were closed after inspection.

## Verification and evidence

- Full Vitest suite: 72 files, 697 tests passed.
- TypeScript: application, collection scripts and evaluation scripts passed.
- Production build passed; existing chunk-size/browser-data warnings remain.
- Independent code review found no blocking identity, cutoff or dedupe issue.
- Scoring on unchanged V86 and V85 inputs produced byte-identical predictions
  before and after the code change, isolating the history-input effect.

Local generated evidence is under `reports/history-fix-2026-09-17/`:
`summary.md`, `comparison-v2.json` (including secondary metrics and integrity
assertions), frozen baseline/candidate predictions and bundles,
`candidate-dataset/`, `source-overlay/`, and `harness/README.md` with MCP calls and
screenshots. These local reports/datasets remain Git-ignored; unit tests do not
depend on them. No source commit, push or deployed-site verification is implied.
