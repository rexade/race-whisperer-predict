# Comment ratings: a promising secondary result, no model promotion

For the published standalone predictor, see [setup and usage](comment-winner-model.md).
The protocol and original study artifacts below describe the isolated research
run. Committed weights and aggregate evidence are in `models/comment-winner-*.json`;
the private corpus and original research tools remain local.

Rating ATG's pre-race comments produced a useful research lead. A prespecified
odds-anchored model with text ratings and the expert ordering picked **90/222
winners (40.54%)**, compared with **83/222 for V44**, **85/222 for DEFAULT** and
**86/222 for the odds favourite**. Its improvement is statistically uncertain
and it fails the existing winner-top-three coverage requirement. Keep the
production models unchanged.

The primary experiment, adding text ratings directly to V44, tied V44's 83
winners and slightly worsened probability accuracy. The 90-win result belongs
to a planned secondary comparison; it was frozen before the later historical
check, but must not be presented as success of the primary V44 experiment.

| Model, same 222 complete races | First-pick wins | Win rate | Winner MRR | Winner in top three | Log loss |
| --- | ---: | ---: | ---: | ---: | ---: |
| V44 | 83 | 37.39% | 0.57795 | 74.77% | 1.788540 |
| DEFAULT | 85 | 38.29% | 0.58125 | 73.87% | Not calculated |
| Odds favourite / normalized inverse odds | 86 | 38.74% | 0.58687 | 73.42% | 1.766763 |
| V44 + text, primary | 83 | 37.39% | 0.57804 | 74.32% | 1.790810 |
| Odds + expert ordering | 86 | 38.74% | 0.58608 | 72.07% | 1.762382 |
| Odds + text | 89 | 40.09% | 0.59120 | 72.52% | 1.766212 |
| Odds + text + expert ordering | 90 | 40.54% | 0.58890 | 72.07% | 1.765168 |

The combined secondary model changed 16 of the odds favourite's picks: six
became winners, two lost a winner, and eight changed between losing horses.
Against V44 it gained 18 winners and lost 11 over 58 disagreements. A paired
bootstrap over whole race dates gives a 95% interval of **−0.45 to +4.46
percentage points versus odds**, and **−2.27 to +8.48 points versus V44**.
Both include no improvement. These descriptive intervals do not account for
all previous research on the same historical dates.

Probability improvements over odds were very small. The combined model's
Brier score was 0.749218, versus 0.748994 for odds, where lower is better.
The ranking-only model had better log loss than the combined model. The new
text therefore has a modest first-pick lead, not broad evidence of superior
forecast quality.

## Additional rank diagnostics

Following the user's question about MAE and sorting, the saved predictions were
scored again without fitting or changing any model. **Rank MAE is essentially
unchanged versus V44, and broader ordering is not consistently better.**

| Metric | V44 | Odds | Odds + text + expert ordering |
| --- | ---: | ---: | ---: |
| Rank MAE, lower is better | 2.72862 | 2.70665 | 2.72565 |
| Correct ordering of known finisher pairs | 67.67% | 67.29% | 67.08% |
| Winner MRR, higher is better | 0.57795 | 0.58687 | 0.58890 |
| Mean predicted position of the winner, lower is better | 2.91892 | 2.93243 | 2.96847 |
| Winner in predicted top three | 74.77% | 73.42% | 72.07% |

The combined model reduces V44's rank MAE by only 0.00297 positions. The paired
whole-date 95% bootstrap interval for that difference is [−0.05266, +0.04684],
which includes zero. Against odds alone its rank MAE increases by 0.01900.
Correct pair ordering is 0.586 percentage points worse than V44, also with an
uncertainty interval including zero. Its slightly better MRR can coexist with
a worse mean winner position because MRR gives greater weight to improvements
near the top. These results concentrate the observed gain in first-pick hits.

MAE follows `scripts/evaluate-models.ts`: keep every active horse's predicted
position, score only positive known actual placings, and compress those actual
placings to ranks. Tied actual placings retain predicted order for this MAE,
matching the repository's stable sorting policy. Pairwise accuracy excludes
tied actual placings. There are 1,684 scored finishers and 5,629 comparable pairs
across the 222 races; 885 of the 2,569 runners lack a positive exact placing.
Only nine fields have positive placings for every runner, so these metrics do
not establish accuracy of the entire finishing order for all runners.

Time MAE is not applicable: this model predicts win probabilities and rankings,
not kilometre times. The diagnostics are saved in `model/ranking-diagnostics.json`.
`scripts/analyze_comment_ranking.py` preserves input hashes and records zero
fits or prediction changes. Four focused tests passed, and a separate NumPy
calculation independently reproduced the MAE and pair-order figures for V44,
odds and the combined model.

## What the ratings measured

Jev 1.14.0 supplied six independent probabilities per comment: explicit past
trip disadvantage, strong recent effort, weak recent effort, current readiness
concern, class concern and favourable likely race position. No horse identity,
target date, price, expert rank or result was supplied outside the source text.
The requests and first responses are cached, and all 7,175 final responses
passed structural validation.

The fixed model is a race softmax of `log(normalized inverse odds)` plus learned
linear corrections. It is not a manually chosen percentage multiplier on V44.
The largest semantic coefficients in the combined secondary model were:

| Reported observation | Learned coefficient |
| --- | ---: |
| Weak recent effort | −0.33346 |
| Favourable tactical setup | +0.29794 |
| Current readiness concern | +0.18367 |
| Strong recent effort | +0.17069 |
| Past trip excuse | +0.02943 |
| Class concern | +0.00531 |

The useful next hypothesis is whether weak-effort warnings and likely race
position help resolve close selections. A generic trip-excuse bonus received
little weight here. The positive readiness-concern coefficient is a reason
for caution about interpreting these correlated features. Coefficients are
conditional associations, not causal effects or independently verified gains
for each individual feature. The complete model, including expert-rank and
coverage coefficients, is in `model/frozen-model.json`.

## Source coverage and chronology

ATG's public frontend identifies the horse-betting-info service. Its
[`tips-comments` response](https://horse-betting-info.prod.c1.atg.cloud/api-public/v0/races/2026-10-31_78_5/tips-comments)
contains individual pre-race analyst comments and an A/B/C ordering. The
[ATG startlist guide](https://atg-extern.kb.kundo.se/guide/ny-vy-pa-startlistan-faq?category=hast)
also describes comment controls in the startlist.

The historical corpus contains comments for **7,093 of 7,126 active runners**
across 621 races. Expert rankings are complete for 618 races. Blank duplicates
were ignored; one conflicting nonempty duplicate was masked. Missing sources
and incomplete rankings never caused horses or races to be dropped. The expert's
first active pick, on the 220 final-period races with complete rankings, won 81
times versus V44's 82 and odds' 85 on those same fields.

Training used 216 races before March 2026; validation used 183 races from
March–June; the later check used 222 races from July–24 October. The same three
dead heats as the preceding pilot were excluded. Each of four feature families
was fitted against V44 and odds anchors, with three fixed L2 penalties and an
unchanged-anchor option: 26 distinct validation trials. Every coefficient was
bounded to [−1, 1]. Selection used validation log loss, followed by refitting
through June 27. No later-period result changed the ratings or weights.

The weights were frozen at **11:40:36 Stockholm time on October 31**, and the
separate current-card forecast at **11:40:44**, before scoring the later
historical period. Today's field was recaptured after the withdrawal of
Tripsson Ø.K., leaving 82 active runners. All eight saved variants selected
the same first picks as the new V44 snapshot: **3, 2, 6, 9, 4, 3, 3, 10**.
The first-leg deadline was 15:00 Stockholm time. No bet was placed.

Detailed independent comments on previous starts were also found in the newer
`extended` feed. They covered 67 of today's 82 active horses and were saved
before the deadline in `sources/live-trip-comments.json`. Eight sampled old
race cards contained none. These observations do not establish a full historical
archive; current entrants were not used to backfill earlier training races,
which would condition the sample on horses' future activity.

Historical analyst pages were acquired after their races. Their original
publication versions were not independently archived or timestamp-verified.
Historical numeric inputs use closing prices. These dates have already been
used in other experiments. This is exploratory evidence, not a globally
untouched evaluation, proof of live superiority or a profit claim.

## Checks and artifacts

The first semantic rubric made scope and gallop errors. Before fitting any
weights, a second version added concrete positive and negative criteria.
It matched 136/139 unambiguous judgments in 24 text-only audit comments and
59/60 synthetic checks. Five ambiguous audit judgments were excluded from
that count. One fixture's gold label was corrected before fitting because it
explicitly described the horse having no energy left. Both rubric versions,
all first answers and the gold correction are retained. This small development
audit is not an independent general accuracy estimate.

Five new TypeScript tests and ten Python tests passed. TypeScript compilation,
ESLint and whitespace checks passed. Independent arithmetic replay checked
637 source responses, 7,175 rated texts, all 629 complete historical/current
fields, 25,690 probabilities, the current prior-race comments and DEFAULT's
metrics. DEFAULT was recomputed with the same strictly past driver training;
the simultaneous V44 replay matched every active field's original ordering.

The project's actual promotion checker rejects the two comment-enhanced odds
variants for winner-top-three regression against both V44 and DEFAULT. The
90-win variant has 72.07% coverage versus V44's 74.77%, a drop of 2.70 percentage
points, exceeding the one-point allowance. No variant was promoted.

Artifacts are under `reports/comment-signal-2026-10-31/`:

- `sources/manifest.json`: source URLs, status, acquisition times and hashes.
- `ratings-v2/ratings.json`: reusable semantic probabilities and first-answer hashes.
- `model/frozen-model.json`: fixed specifications, coefficients and selection evidence.
- `model/evaluation.json`: later-period metrics and date-bootstrap comparisons.
- `model/evaluation-predictions.json`: every historical forecast.
- `model/prospective-prediction.json`: the separate pre-deadline current forecast.
- `model/baseline-default.json` and `model/promotion-screening.json`: matched DEFAULT replay and guardrails.
- `model/verification-complete.json`: independent final verification.

There were 7,219 TypeSafe requests including rubric development and fixtures,
11,309,347 input tokens and 830,185 output tokens. At the
[published input price](https://docs.typesafe.ai/models), the estimate is $0.475;
actual billing is unknown. The key stayed server-side and was loaded explicitly
from the main checkout's `.env.local`.

The standalone publication exposes `predict-comment-model.ts` for future
V85 cards and `verify-comment-model.ts` for replaying the original saved
predictions without refitting. `rate-race-comments.ts` takes `--input`, `--out`
and optional `--ids`; load the server environment with Node's `--env-file` option.
Use fresh output destinations; completed forecasts are never overwritten.
The local original research pipeline's preparation, selection, prospective
freeze and historical evaluation phases are recorded in the saved manifests.
The protocol is [comment-signal-protocol-2026-10-31.md](comment-signal-protocol-2026-10-31.md).
