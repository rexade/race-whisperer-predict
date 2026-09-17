# Application and experiment status

Updated 2026-09-17.

## Application

- Factory model: V43. Browser-saved settings may select a different model.
- V44: explicitly selectable experimental joint-calibration preset, not a replacement factory default. See [model identity and evidence](v44-joint-2026-09-15.md).
- Coupon planner: exact rectangular prefix allocation at the selected budget and supported stake. See [optimizer](coupon-optimizer-2026-09-16.md).
- Corrected source extraction: preserves scratches, genuine zeros, unknown equipment and consistent units. See [data repairs](dataset-repair-2026-09-15.md).
- Shared coupon settings drive the results and Excel export. See [UI verification](ui-polish-2026-09-16.md) and [Excel verification](excel-export-2026-09-16.md).
- Analysis refreshes market, equipment and scratch data before scoring. Missing
  raw histories are retried per active horse; display estimates cannot enter coupons.
  See [prediction eligibility and replay scope](prediction-eligibility-2026-09-17.md).
- Exact V44 V85 predictions use a separate [probability calibration](v44-probability-calibration-2026-09-17.md).
  Historical probability scores improved slightly; higher full-card hit rates
  are not established. Old reports predate the display-estimate exclusion.

## Offline only

Scripts and dated reports document experiments; they are not enabled app strategies.

- [A/B/C and independent row selection](abc-coupon-2026-09-17.md): exploratory historical comparison only; no production integration.
- [Joint calibration](joint-calibration-2026-09-15.md), [weight signals](weight-signals-2026-09-15.md), [margin experiment](margin-experiment-2026-09-16.md).
- [Coupon audit](coupon-audit-2026-09-15.md) and [coupon diagnostics](coupon-diagnostics-2026-09-16.md).
- STL work is retired; its scripts and docs were removed. Any remaining local STL data is not used by the app.

`reports/`, `outputs/` and calibration datasets are local generated artifacts, excluded from Git. Experiment scripts may require these frozen inputs and are not expected to run from a clean checkout without them. Committed tests should not require private local reports.

## Release checks

Run `npm run test:run`, `npx tsc --noEmit -p tsconfig.app.json` and `npm run build` before publishing changes. Pushing source is not itself verification of a deployed website. Keep model probability estimates distinct from validated live performance and returns.
