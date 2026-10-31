# Comment signal experiment, frozen 31 October 2026

The user wants a stronger signal than V44, including ratings of race comments.
Use the existing isolated research checkout. Do not change production weights.

## Sources and scope

ATG's public horse-betting-info frontend exposes `/api-public/v0/races/{id}/tips-comments`.
It contains pre-race comments keyed by start number and an ordered A/B/C expert
ranking. Join only within the exact official race and active starter number.
Preserve source bytes, URL, acquisition time and hash. A current fetch of an old
article is not a verified archived pre-race version. These are exploratory
historical results, not evidence of live execution or a release decision.
Source QA before fitting found blank duplicate entries and one conflicting
nonempty duplicate. Ignore blank duplicates; mask all conflicting nonempty
comments for that starter, without excluding its horse or race. A 404 means
missing source, not a reason to exclude the official field.

The newer `/extended` and `/start/{number}` endpoints also expose TR Media
comments on previous starts for upcoming cards. Eight historical race probes
contained no such comments. Do not manufacture historical coverage by selecting
horses that happen to be starting today; that would condition on their future.
Archive today's available comments separately, before the first-leg deadline.

## Fixed cohort and chronology

Reuse the full-field, single-winner V44/odds rows in the preparation pilot's
`model-v2/{train,validation,test,live}.json`, without its interview features.
Training: before March 2026 (216 races); validation: March–June (183 races);
final historical check: July–30 October (222 races). Exclude the same three dead
heats. Freeze source and partitions with hashes. The dates have already been
used in other research; the final period is not globally untouched.

## Typed ratings

Pin Jev 1.14.0. Send only the individual comment text, never the horse name,
event date, current prices, expert rank, target result or winner. Ask six
independent Nouls together: an explicit trip excuse, a strong finish, a weak
performance, a readiness concern, a class concern, and a favourable tactical
setup. Criteria must distinguish an observation from a betting recommendation,
and missing evidence must not imply a positive claim. Save first answers;
retry only transport, 429 or server failures. No semantic rerolls.

Before fitting, check synthetic negation/attribution fixtures and manually audit
24 text-only comments sampled without their outcomes. Keep full distributions
as reusable features. No prompt refinement after examining model results.

## Bounded models and controls

Fixed race-softmax anchors: original V44 probabilities, and separately the
normalized inverse odds. Fit linear residuals with L2 penalties 0.01, 0.1, 1;
bound every coefficient to [-1, 1]. No trees, extra interactions or threshold
search. The feature families are:

- coverage: comment-present and complete-expert-ranking-present;
- rank: coverage, negative log active expert rank, A-tier and C-tier indicators;
- text: coverage and the six Noul probabilities;
- rank_text: coverage, rank features and six Noul probabilities.

If the expert ordering is incomplete, reject its rank features for the entire
race; keep the complete official field. Reindex after removing scratches.
Missing comments have zero semantic features and an explicit coverage indicator.
Choose one model per family/anchor by validation log loss, including the
unchanged anchor as a candidate. Select the primary V44 challenger across its
families by the same rule. Refit selected specifications on train+validation,
save coefficients and input/code hashes, then open the final historical period.
Also report the expert's first active pick, without fitting or choosing it by
final outcomes. Compare text+ranking against ranking and availability controls.

Report first-pick wins, MRR, top-three coverage, log loss, Brier, changed picks
and paired whole-date bootstrap intervals (5,000 draws, seed 20261031). Treat
small gains and noisy differences honestly. Do not call an expert-rank gain a
semantic text gain. Save a separate pre-deadline forecast for the 31 October
card before scoring the final historical period, provided its field and status
still match. No bets. No automatic model promotion; DEFAULT and all documented
promotion checks would also be required for that.
