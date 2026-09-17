# Joint V43 weight calibration: frozen protocol

Written before running the joint search. This is one bounded historical
experiment, not a search continued until the latest 604 races look better.
No production configuration will be changed automatically.

## Data and chronology

- Repaired dataset SHA256:
  `f464cae584b91d034c9eaf5e7d78e8b283b9e3e35c1961211cfc58f37f5adf30`.
- Keep every non-scratched horse. Require one source winner and a complete
  active field with finite odds >1.00, exactly as in the previous audit.
- Latest 20% of dates: the same reused 604-race audit set. Its features and
  outcomes are written to a separate file which the fitting CLI never opens.
- On the older data: five expanding outer tests, after an initial 45% of dates.
  Two expanding inner validation blocks follow an initial 60% of each training
  period. All boundaries are whole dates and match the preceding weight audit.
- Training empirical-driver features use strictly earlier dates. Validation
  and test ratings are frozen before their blocks, using the production rating
  service. Test-block results never update their own features.

## Candidate procedure

- Fit the existing V43 weights **together**, including currently-zero weights.
  Bounds are [0, 7], the existing optimizer's bounds. Raw-time policy and
  post-position curves remain unchanged.
- Keep `raceDistanceAdjustment` at 1.556: it shifts all horses equally and must
  not be optimized by exploiting rounding ties. Any other transform with no
  within-race training variation also stays at its configured value.
- Primary training objective is directly:
  `-winner_accuracy + lambda * mean((weight - V43_weight)^2)`
  over the active weight dimensions. No MRR or placing-order likelihood.
- Lambdas: `[0.1, 0.01, 0.001, 0]`. Also include unchanged V43 as a candidate.
- For each lambda and training window, use two fixed seeded searches:
  20260915 starts at V43; 20260916 starts with bounded uniform +/-0.75 jitter.
  Select the seed by penalized TRAINING accuracy, never validation/test accuracy.
- Each search: 800 simulated-annealing steps, temperature 0.05 to 0.003.
  Proposal width uses the repository's `saStepSize`. Change 1, 3 or 6 distinct
  coordinates with probabilities 0.6, 0.3 and 0.1, respectively. Then coordinate
  descent at steps `[1, .5, .2, .1, .05]`, at most two passes per step.
- Equal training objectives prefer smaller squared distance from V43. Equal
  inner-validation winner counts prefer unchanged V43, then stronger lambda.
- Select the candidate by total winner hits across the two inner validation
  blocks. Refit its procedure on the whole older training prefix. Do not combine
  independently selected single-weight results from the previous audit.
- Freeze all five outer candidates and the final candidate to a checksummed
  artifact before evaluating any outer predictions. Only the selected candidate,
  unchanged V43 and odds are evaluated on the latest 604 races.

## Exact scoring and verification

The search caches production-calculator components for speed. The cached scorer
retains the actual grouping/sum order, weighted start-point and earnings caps,
tenth-second conversion, uncertainty penalty and canonical tie breakers.
Production-versus-cache parity is tested with jointly varied weights, not just
one weight at a time. Reject unsupported or invalid times rather than drop a horse.
Every selected outer prediction is then independently rerun through the full
production pipeline. All artifacts are created without overwriting earlier runs.

## Endpoints and interpretation

- Winner accuracy and paired disagreements versus V43 and odds, on identical races.
- Report per-fold results, training/validation performance and the selected weights.
- Pointwise 95% whole-date bootstrap intervals and two-sided whole-date sign-flip
  p-values, 20,000 draws, seed 20260915, reusing the previous audit's tested code.
- Exact McNemar p is descriptive; it assumes independent race pairs.
- Holm adjustment across four planned endpoints: two references times two
  reported partitions (older rolling total and final reused audit set).
- A higher historical percentage is not sufficient for a deployment decision.
  These data, including the 604 races, were already inspected. V43 was developed
  using historical data too. This protocol does not erase that selection history.
- Closing prices and historical aggregate inputs lack pre-deadline capture
  timestamps. The experiment cannot establish live validity or profitability.
- A failure of this finite search does not prove 39.2% is an optimal ceiling.
  Joint additive weight fitting also does not exhaust nonlinear feature interactions.
