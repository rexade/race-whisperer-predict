# Latest-Win Margin Experiment

## Outcome

The tested winning-margin feature did not improve V43 winner selection. This does not establish that all margin or performance-form features lack signal. No application weights were changed, and coupon outcomes were not tested.

| Evaluation | V43 | V43 + fitted margin | Difference |
| --- | --- | --- | --- |
| Five older rolling-origin blocks | 478/1,189 (40.20%) | 473/1,189 (39.78%) | -5 winners; -0.42 pp |
| Previously reused final holdout | 237/604 (39.24%) | 235/604 (38.91%) | -2 winners; -0.33 pp |

Older-period 95% date-cluster bootstrap interval: [-0.93, +0.08] pp. Final reused-holdout interval: [-1.32, +0.50] pp. Neither comparison establishes a significant difference. These pointwise intervals do not account for the broader history of experiments on this dataset; fitted fold models are held fixed during resampling.

The final holdout contains 21 disagreements: margin model correct 3, V43 correct 5, neither correct 13. Exact McNemar p=0.7266. The older blocks contain 14 disagreements: margin model correct 2, V43 correct 7, neither correct 5; p=0.1797. Only a small number of predictions changed.

The prespecified fixed positive coefficient +0.1 also failed to improve accuracy: 475/1,189 on older periods and 237/604 on the reused holdout. This is a sensitivity result, not a model selected using the holdout.

## Data Actually Collected

- 6,569 requested prior race IDs, selected from the repaired dataset's raw histories before evaluating target outcomes.
- 1,327 available cached sources, including the prior random spot check.
- 5,242 fresh race requests: 5,215 successful; 27 HTTP 404 after three attempts.
- 6,542 saved sources total (99.59% of requested IDs), with timestamps and SHA256 checks.
- Evaluation corpus: 2,765 eligible races and 31,874 horse-starts, matching the existing complete-odds V43 audit policy.
- 6,354 eligible horse-starts had a qualifying latest available win; 6,154 had a verified usable winning margin (96.85% of qualifying wins; 19.31% of all horse-starts).
- The remaining 200 qualifying occurrences could not supply a verified feature: 107 unmatched/missing race-horse links, 17 not verified as official winners, 76 missing margin labels.

The collection request universe included raw-history entries beyond the eligible active evaluation field, so the requested unique-race count and qualifying target horse-start count have different denominators. All source files are retained for future controlled experiments. Historical-start occurrences are not independent samples.

## What Was Tested

The feature applies only when the latest available prior start was a win within 90 days. A later known start or gallop blocks use of an older win. Race dates must precede the target date; race IDs and positive horse IDs must match; the full race result must identify that horse as an official winner.

Margin categories were fixed in advance: photo/tight wins or under one length = -1; one to under three lengths = 0; at least three lengths or many lengths = +1. These categories do not pretend that lengths are exact time differences. V43's existing rounded score is adjusted by minus coefficient times category. Missing data means no adjustment, not a measured tight win.

The coefficient was chosen by winner accuracy on two earlier validation blocks for each test block, from a fixed grid including zero and both signs. Zero wins ties, followed by the smallest absolute coefficient. All other V43 weights remain unchanged. Earlier driver snapshots and canonical ranking ties are reused.

| Block | Selected coefficient | Change in correct winners |
| --- | --- | --- |
| Older 1 | -0.2 | -2 |
| Older 2 | 0 | 0 |
| Older 3 | +0.4 | -4 |
| Older 4 | 0 | 0 |
| Older 5 | -0.025 | +1 |
| Reused final | +0.4 | -2 |

Unstable selected signs and these outcomes do not support adding this simple bonus to production. This is not a test of opposition-adjusted dominance, margins when losing, several recent starts jointly, or V44. The underlying timing history is still filtered, not an independently reconstructed complete all-starts record. Closing-price historical data and as-of publication limitations still apply.

## Reproduction And Verification

Protocol: `docs/margin-experiment-protocol-2026-09-16.md`.

```powershell
npx tsx scripts/fetch-margin-experiment.ts
npx tsx scripts/evaluate-margin-experiment.ts reports/margin-form-2026-09-16/new-run
npx tsx scripts/verify-margin-experiment.ts reports/margin-form-2026-09-16/new-run
npx tsc --noEmit -p scripts/tsconfig.margin.json
npx vitest run
```

The fetcher resumes existing files and retries missing IDs. A later fetch can change coverage, so use the saved original manifest/source hashes when reproducing this result. Evaluators require a new output directory.

Artifacts: `reports/margin-form-2026-09-16/experiment` contains source/input hashes, all horse features, 1,793 outer-test predictions, coefficient-selection grids, paired uncertainty estimates and verification. The baseline matches all 1,793 previously independently verified V43 production predictions. Zero-coefficient parity also passes for 5,569 race-context instances, including validation blocks.

Prediction SHA256: `af43fe11117e83601b024eb265cfacd262fe58ce494060bab2ca816a9f371b28`.
Summary SHA256: `384e2f2bde159d0c4318b076ff06b371c645761b852bcb0ac39e2e81505c2eb6`.

TypeScript check passes. Full Vitest run: 477 tests in 58 files pass.

A second complete evaluation in `experiment-replay` produced byte-identical features, predictions and summary, and passed the same independent baseline verification.
