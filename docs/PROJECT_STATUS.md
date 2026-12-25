# Application and experiment status

Updated 2026-12-25.

## Application

- Factory model: the field model, since 2026-12-25. A model already saved in the browser or backend
  is kept, so users who once picked V43 stay on it until they choose the field model.
- V44: explicitly selectable experimental joint-calibration preset, not a replacement factory default. See [model identity and evidence](v44-joint-2026-09-15.md).
- Field model (2026-12-25): predicts time and win chance separately. 184/416 first-choice winners on
  later races against 176 for V43 and 171 for V44. The lead over V43 is within uncertainty and prices
  are closing prices; the owner approved it as default on that basis. V43 stays selectable.
  Impossible raw times are now refused for every model. See [evidence and limits](field-model-2026-12-25.md).
- Ranking-model replacements must satisfy the [39% acceptance floor](model-acceptance-2026-09-17.md)
  and strictly beat V43 (`DEFAULT`), V44 and the field model on the same complete evaluation races.
  Passing the offline screen alone is not release approval or a future guarantee.
- Coupon planner: exact rectangular prefix allocation at the selected budget and supported stake. See [optimizer](coupon-optimizer-2026-09-16.md).
- V75 row price (2026-12-25): 60 öre from 28 November 2026, 50 öre for older cards. Cards without
  a date use the current price. Other games are unchanged.
- Coupon goals (2026-09-26): Träffchans (default, the planner above), Balans and Värde. The latter
  two maximize expected payout, pricing win-pool odds against streck, while keeping 1/2 or 1/4 of
  the best hit chance. Not yet evaluated on real settlements. See [payout-aware goals](value-coupon-2026-09-26.md)
  and the [repository review](review-2026-09-26.md).
- Live log (2026-12-25): `scripts/live-log.cmd` saves odds, streck and the coupon for every goal
  60, 10 and 2 minutes before the deadline, then settles them with ATG's payouts and reserves.
  Files stay in `data/live` on the computer that runs it. It places no bets. This is the first
  test on prices a bettor could use; no conclusions until enough cards are settled.
- Corrected source extraction: preserves scratches, genuine zeros, unknown equipment and consistent units. See [data repairs](dataset-repair-2026-09-15.md).
- Shared coupon settings drive the results and Excel export. See [UI verification](ui-polish-2026-09-16.md) and [Excel verification](excel-export-2026-09-16.md).
- Analysis refreshes market, equipment and scratch data before scoring. Missing
  raw histories are retried per active horse; display estimates cannot enter coupons.
  See [prediction eligibility and replay scope](prediction-eligibility-2026-09-17.md).
- Exact V44 V85 predictions use a separate [probability calibration](v44-probability-calibration-2026-09-17.md).
  Historical probability scores improved slightly; higher full-card hit rates
  are not established. Old reports predate the display-estimate exclusion.
- Multi-track games preserve ATG's official leg order, not each track's race-number
  order. See [recent saved-prediction review](recent-round-review-2026-09-17.md);
  those original exports lack model identity and do not establish V44 live results.
- Historical filtering accepts unknown past post positions and combines ATG detail
  and extended results with identity checks and deduplication. The frozen V86
  comparison has full dated-history coverage and V44 176/432 top-1 hits (40.74%);
  fixed-cohort top-3 slightly declines. The later V85 comparison regresses from
  206 to 204/520 first-choice hits (39.23%), so general non-regression is not proven.
  See [implementation and limits](history-channel-fix-2026-09-17.md).
- [V85 and coupon follow-up](v85-history-coupon-validation-2026-09-17.md): all
  5,933 V85 starts gain usable dated history, but V85 fails non-regression.
  At 250 SEK, eight-right counts on paired cards remain unchanged for both
  V85 and V86. Model weights/defaults and coupon parameters are unchanged.

## Offline only

Scripts and dated reports document experiments; they are not enabled app strategies.

- [Payout-aware evaluation](value-coupon-2026-09-26.md#evaluate-on-the-frozen-data): `scripts/evaluate-value-coupons.ts`
  scores log loss, streck-priced value buckets and every coupon goal on frozen data. Not yet run on real data.

- [V86 annual data collection](v86-data-collection-2026-09-17.md): official sources for
  2025-09-17 through 2026-09-16; retrospective inputs, not saved live predictions.
- [History/source investigation](history-source-investigation-2026-09-17.md): all
  V86 starts have prior raw races. Its initial shadow experiment is followed by
  the implemented repair and frozen comparison linked above.
- [A/B/C and independent row selection](abc-coupon-2026-09-17.md): exploratory historical comparison only; no production integration.
- [Joint calibration](joint-calibration-2026-09-15.md), [weight signals](weight-signals-2026-09-15.md), [margin experiment](margin-experiment-2026-09-16.md).
- [Coupon audit](coupon-audit-2026-09-15.md) and [coupon diagnostics](coupon-diagnostics-2026-09-16.md).
- STL work is retired; its scripts and docs were removed. Any remaining local STL data is not used by the app.

`reports/`, `outputs/` and calibration datasets are local generated artifacts, excluded from Git. Experiment scripts may require these frozen inputs and are not expected to run from a clean checkout without them. Committed tests should not require private local reports.

## Release checks

Run `npm run test:run`, `npx tsc --noEmit -p tsconfig.app.json` and `npm run build` before publishing changes. Pushing source is not itself verification of a deployed website. Keep model probability estimates distinct from validated live performance and returns.
