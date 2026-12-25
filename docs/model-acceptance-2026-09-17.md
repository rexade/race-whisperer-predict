# Model acceptance floor

User requirement, 2026-09-17: do not replace the model with a worse one; require
at least 39% winner accuracy and improvement over the incumbent.

## Metric and rule

The 39% refers to **first-choice winner accuracy per race**, not the chance of
an entire coupon winning, top-three coverage, return on stake or a model's own
probability estimate. No reported result may be rounded up or clamped to 39%.

For a ranking-model replacement, a candidate must:

1. Achieve an unrounded `wins / races >= 0.39` on the declared evaluation set.
2. Have strictly more first-choice wins than `DEFAULT` (V43), the frozen V44
   reference and, since 2026-12-25, the field model that is now the factory
   default, evaluated on those same races and inputs.
   Meeting 39% is not enough if the incumbent is better; ties retain incumbents.
3. Score every declared race with the complete active field and a unique known
   winner. Missing, estimated or invalid predictions exclude the whole race and
   block acceptance on that declared set. Do not silently compare different
   subsets or remove difficult races after observing outcomes.
4. Retain the existing secondary checks against both references: no decrease in
   winner MRR; at most 1 percentage point lower winner top-three coverage and
   at most 3 points lower winner top-five/top-pick-place coverage.
5. Use the complete driver-enabled model with ratings derived only from dates
   strictly before the evaluation period.

The numeric floor is inclusive. For example, 39/100 can pass the numeric
screen only if both references score below 39/100. A candidate at 40/100 still
fails if either reference scores 40/100 or better.

## Implementation and limits

`scripts/model-promotion.ts` implements the numeric screening. The existing
`scripts/evaluate-models.ts` report now uses it, protecting both V44 and DEFAULT.
It verifies unique, identical race IDs, exact hit counts, finite metrics and
driver mode; it records exclusions and rejection reasons. Whole-field checks
reject incomplete active fields before calculating metrics. Offline scoring
does not write over saved pre-race analyses.

Reports use new timestamped files with exclusive creation and include dataset,
driver-data and model-configuration hashes. Displayed percentages and separate
metric leaders are descriptive, not acceptance decisions.

**Passing this screen is necessary, not sufficient for release.** It does not
automatically change weights or defaults, lock manual browser settings, prove
that a supplied dataset is untouched, or validate the candidate's training
history. The legacy evaluator and fitting scripts are diagnostic tools and
cannot authorize a model replacement.

Before replacement, record the frozen candidate, feature code, source data,
training boundary, predefined eligible race IDs and test protocol. Select
parameters only on training/validation data. Review paired results, uncertainty
and separate later validation without changing the candidate after seeing its
results. The rounds already inspected in
[the recent review](recent-round-review-2026-09-17.md) are not untouched tests.

The archived V44 240/604 and V43 237/604 results are historical evidence, not
fixed comparison scores for a different evaluation set or current implementation.
Always rerun both protected references on the identical declared inputs.

No finite evaluation can guarantee at least 39% on every future batch or prove
that future performance will never deteriorate. The enforceable promise is to
retain the current model unless a replacement satisfies the acceptance process,
and to report observed regressions honestly.

## Verification

- Unit tests cover the exact 39% boundary, rounded underflow, improvement against
  both references, missing/duplicate populations, malformed metrics and disabled
  driver ratings.
- Scorer tests cover whole-field eligibility, canonical ranking, explicit
  scratches, missing/dead-heat winners and processing failures, without analysis
  persistence.
- No weight fitting, model promotion or live-accuracy claim is made by this change.
