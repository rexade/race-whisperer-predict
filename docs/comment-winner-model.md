# Frozen odds + comments + expert predictor

This is the standalone experimental predictor discussed on 31 October 2026.
Its coefficients are frozen in
[`models/comment-winner-2026-10-31.json`](../models/comment-winner-2026-10-31.json).
It is available through a command-line runner. The application's factory model,
weight presets and coupon ordering are unchanged.

The model starts with normalized inverse win odds, adds the ATG expert ordering
and six ratings extracted from the horse's pre-race analyst comment, and applies
a race softmax. TypeSafe Jev 1.14.0 judges the comment's reported observations;
the fixed numerical coefficients determine the probabilities. Ratings concern
past trip trouble, strong or weak efforts, current readiness concerns, difficult
opposition and a favourable tactical setup. They are evidence probabilities,
not direct estimates of the horse's chance of winning.

## Run a current V85 prediction

Install the normal Node dependencies with `npm ci`. Create a local `.env.local`
containing `TYPESAFE_API_KEY`. It is ignored by Git. The environment variable has
no `VITE_` prefix and is only read by server-side code.

```powershell
node --env-file=.env.local --import tsx scripts/predict-comment-model.ts --game V85_YYYY-MM-DD_TRACK_FIRST --out reports/comment-forecast-unique
```

Replace the game ID with the complete official V85 identifier and use a fresh
output directory. The runner requires all eight races to be upcoming, complete
active fields, valid win odds and an unexpired first-race deadline. The command
does not place bets. It writes `prediction.json`, including all runners'
probabilities, source acquisition times and hashes, and the captured source
responses. Reports and the local rating cache are ignored by Git.

The default cache is `reports/comment-rating-cache`. The key is only needed when
a new comment must be rated. To require saved ratings and prohibit AI calls:

```powershell
node --import tsx scripts/predict-comment-model.ts --game V85_YYYY-MM-DD_TRACK_FIRST --out reports/comment-forecast-unique --cache reports/comment-rating-cache --cache-only
```

Each cached response is tied to its exact text, pinned rating model and question
hash. The first response is retained. Invalid semantic responses are not retried;
transport, rate-limit and server failures have bounded retries. A fresh source
comment with an API failure aborts prediction rather than silently presenting
an incomplete AI model as the full predictor.

Missing published comments remain missing, with explicit coverage features.
Conflicting nonempty comments for the same race/start number are masked. The
expert ordering is reindexed after scratches; a partial ordering is masked for
the entire race. No runner is dropped to improve the model's score. The official
field and open status are checked again after rating; a changed field aborts
the forecast. Offset-free start times are interpreted in Europe/Stockholm.

The code accepts the public feed's missing foreign horse IDs. Exact official
race ID, start number and horse name identify each active starter. A probability
tie uses a supplied reference rank when available, otherwise start number.

## Verify the frozen package

The published package was replayed against every probability and first pick
from the original 222-race evaluation: 2,569 probabilities matched to within
1e-12, and the count remained 90 winners. The parser also matched all 629 saved
historical/current fields. No fitting or new AI calls were involved.

If the original private report directory is available locally:

```powershell
node --import tsx scripts/verify-comment-model.ts --report PATH_TO_ORIGINAL_COMMENT_REPORT --out reports/comment-package-verification-unique.json
```

The raw ATG corpus and caches are deliberately local. Aggregate evidence and
source artifact hashes are committed in
[`models/comment-winner-evidence-2026-10-31.json`](../models/comment-winner-evidence-2026-10-31.json).
The complete historical report is
[comment-signal-2026-10-31.md](comment-signal-2026-10-31.md).

On the reused later historical cohort, this secondary variant picked 90/222
winners versus V44's 83, DEFAULT's 85 and odds' 86. The uncertainty intervals
include no improvement. Rank MAE barely changed and winner-top-three coverage
fell beyond the existing acceptance allowance. It has not been promoted to
the default. Historical inputs used closing odds and original pre-race text
versions were not independently timestamp-verified.

The original fitting, collection and diagnostic scripts remain in the isolated
research workspace. This publication contains only the tested frozen variant,
its rating pipeline, standalone runner, replay verifier, tests and evidence;
it does not require those other research experiments to run.
