# Latest-Win Margin Pilot

Protocol fixed before evaluating target outcomes. This is a retrospective exploratory test on previously inspected data, not a fresh holdout or live validation. No production weights will change.

- Full repaired five-year dataset and existing parity-checked V43 compiled scores.
- Feature: margin in the latest available prior start, only if won within 90 days. A later known start or gallop blocks using an older win. Strictly prior dates, positive horse IDs, exact race and horse identity, official winning place required.
- Margin category: close/photo/dead heat or <1 length = -1; 1 to <3 lengths = 0; >=3 lengths or many lengths = +1. No invented seconds from lengths.
- Missing/unverified margin means no score adjustment, with explicit coverage flags, not an observed narrow win. No qualifying latest win also means no score adjustment.
- Score = unchanged rounded V43 score minus beta times category. Beta grid, in model-score seconds: 0, .025, .05, .1, .2, .4, -.025, -.05, -.1, -.2, -.4. Zero wins tuning ties, then smallest absolute coefficient.
- Reuse the existing chronological outer/inner blocks and pre-cutoff driver snapshots. Select beta by pooled inner-validation winner accuracy only; evaluate once on each outer block. Report older rolling-origin total and previously reused final holdout separately. Fixed positive .1 is a prespecified sensitivity check, not a second chance to pick a favourable result.
- Same races for baseline and candidate, no exclusion based on feature availability. Report top-1 accuracy and disagreements, date-cluster bootstrap uncertainty. This pilot does not estimate calibrated probabilities or perfect-coupon chances.
- Archive fetched sources, hashes, coverage and predictions. Do not treat failed identity links or missing results as verified performances.

Scope: this tests incremental margin in a recent last win, not every possible performance-form feature, opposition strength, losing margins, or a complete all-starts history reconstruction.
