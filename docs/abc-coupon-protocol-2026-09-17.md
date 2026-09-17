# A/B/C coupon experiment

Protocol fixed before inspecting candidate settlement outcomes. No production changes.

Use all 77 frozen V44 cards (65 V85, 12 V75) from the original coupon audit. Preserve probabilities, horse order and settlement labels. Verify source SHA-256: 0f46b64f85ee21d46e0001b370a8d7689adbcd2366f9dfac7dc185b49b92089c. Reproduce the current exact full-stake prefix baseline against its saved artifact. Budget ceiling 250 SEK, assumed full row cost 0.50 SEK: at most 500 distinct rows for every candidate. No payout, ROI or provider submission compatibility claim.

Assign each horse by probability relative to the highest probability in its leg: A >= 0.65 of the highest, B >= 0.25, C otherwise. These are fixed exploratory thresholds, not learned boundaries. Primary candidate: the most probable 500 complete rows containing at most one C horse. Secondary control: the most probable 500 rows without a group restriction. No minimum number of A horses and no further variants or threshold search.

Use exact top-K dynamic programming retaining K prefixes per C-count state. The planner receives only probabilities; outcomes enter only subsequent scoring. Rank by product probability, assuming independent legs; deterministic lexicographic index tie break. Sum row probabilities, not the product of the union's leg coverage, for reduced-ticket probability. Actual full success requires a purchased complete row matching all settlement winners. Union coverage alone is not a full win. Handle multiple settlement winners without counting the card twice.

Report every card, game-separated full successes, new-only/baseline-only successes, actual row cost, estimated full probability, union-covered legs and cases where the union covers all winners but no purchased row wins. Also report paired exact binomial/McNemar p-values for full-card outcomes, interpreted cautiously with few successes. Same frozen historical data has been inspected in prior experiments: this is exploratory reused-data evaluation, not untouched holdout, live validation or proof of calibrated probability. A/B/C cannot improve the unrestricted top-K objective on these same probabilities.

Verify algorithm against exhaustive enumeration on deterministic small random cases, ties, invalid input, budget limits and settlement/union traps. Run twice and compare deterministic artifacts. Leave the app unchanged regardless of these historical outcomes.
