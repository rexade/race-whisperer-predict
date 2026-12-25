# Script index

These are command-line tools, not browser features. Run from the repository root.
Inspect each script's usage before running it: collectors make network requests
and evaluators often require local datasets, frozen predictions and new output
directories. Git deliberately excludes generated data and reports.

## Application support

- `buildKmTimeData.js`: used by `npm run build`; reads `Kmtime/` and generates
  `public/kmTimeRecords.json`. Keep the source data.
- `predict.ts`: command-line predictions.
- `predict-comment-model.ts`: the frozen experimental odds + AI comment ratings
  + expert ordering predictor. See [setup and usage](../docs/comment-winner-model.md).
- `collect-dataset.ts` and `collect-dataset-cache.ts`: historical source collection.
- `weight-audit.ts`: exposed as `npm run audit:weights`.
- `evaluate-models.ts`: exposed as `npm run evaluate:models`.

## Offline evaluation

| Topic | Entry points | Evidence |
| --- | --- | --- |
| Data repair and measurement | `repair-dataset.ts`, `prepare-measurement.ts`, `verify-measurement.ts` | [Repair](../docs/dataset-repair-2026-09-15.md), [measurement](../docs/measurement-2026-09-15.md) |
| Source spot checks | `spotcheck-dataset.ts`, `analyze-spotcheck.ts` | [Checks](../docs/dataset-spotcheck-2026-09-15.md) |
| Weight signals | `prepare-weight-signals.ts`, `analyze-weight-signals.py` | [Signals](../docs/weight-signals-2026-09-15.md) |
| Joint calibration / V44 | `prepare-joint-calibration.ts`, `fit-joint-calibration.ts`, `evaluate-joint-calibration.ts` | [Calibration](../docs/joint-calibration-2026-09-15.md), [preset](../docs/v44-joint-2026-09-15.md) |
| Field model | `field-model.ts`, `field-model.py` | [Evidence and limits](../docs/field-model-2026-12-25.md) |
| Frozen comment predictor | `rate-race-comments.ts`, `predict-comment-model.ts`, `verify-comment-model.ts` | [222-race research result and limits](../docs/comment-signal-2026-10-31.md) |
| Coupon audit | `fetch-coupon-source.ts`, `evaluate-coupons.ts`, `analyze-coupons.py` | [Audit](../docs/coupon-audit-2026-09-15.md) |
| Prefix optimizer | `compare-coupon-optimizer.ts` | [Comparison](../docs/coupon-optimizer-2026-09-16.md) |
| Coupon misses | `diagnose-coupon-misses.py` | [Diagnostics](../docs/coupon-diagnostics-2026-09-16.md) |
| V44 probabilities | `calibrate-v44-probabilities.ts` | [Temporal comparison](../docs/v44-probability-calibration-2026-09-17.md) |
| A/B/C reduced rows | `evaluate-abc-coupons.ts` | [Experiment, not active](../docs/abc-coupon-2026-09-17.md) |
| Payout-aware coupon goals | `evaluate-value-coupons.ts` | [Design and how to read it](../docs/value-coupon-2026-09-26.md) |
| Historical margins | `fetch-margin-experiment.ts`, `evaluate-margin-experiment.ts` | [Experiment](../docs/margin-experiment-2026-09-16.md) |

`shadow-ticket.ts` is a compatibility entry point for the verified coupon audit.
`legacy-coupon-policy.ts` reproduces the old policy for comparisons; it is not the
current app optimizer. `archive/` contains older one-off experiments.

Both `evaluate-cli.ts` and `evaluate-models.ts` require `--ratings-dataset`
with strictly earlier, disjoint training races, or explicit
`--no-driver-ratings` for an incomplete-model comparison. For example:

```sh
npm run evaluate:models -- holdout.json --ratings-dataset training.json
```

Paths are intentionally stable: dated protocols and source fingerprints refer
to them. Moving scripts without updating those references would compromise
reproducibility. New experiments should have a dated protocol and stay separate
from production imports.

## Checks

```sh
npm run test:run
python -m unittest discover -s scripts -p "test_*.py"
npx tsc --noEmit -p scripts/tsconfig.measurement.json
npx tsc --noEmit -p scripts/tsconfig.joint.json
npx tsc --noEmit -p scripts/tsconfig.coupon.json
npx tsc --noEmit -p scripts/tsconfig.margin.json
npx tsc --noEmit -p scripts/tsconfig.abc.json
npx tsc --noEmit -p scripts/tsconfig.value.json
```

Reproducing an old report requires its original frozen inputs, not a fresh API
response with the same race ID. Historical results do not establish prospective
accuracy, calibration or returns.
