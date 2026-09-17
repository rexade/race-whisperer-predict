# Coupon optimizer, 2026-09-16

## Implemented

The app now finds the maximum independent-leg coverage probability among
prefix selections under the chosen budget, using exact integer-product dynamic
programming. It does not impose a universal shape such as 5-4-4-3-2-1-1-1.
Different cards have different optimal allocations under their model estimates.

Defaults: 250 SEK ceiling, full stake, unrestricted singles. Controls expose
budget, V85 stake/payout share (100/70/50/30%), and the optional odds <= 2 singling
restriction. Unknown/invalid odds do not qualify under that restriction.
The summary shows actual rows, cost, estimated full-card probability and selected
start numbers, in the same ranking order as the race views. Incomplete cards,
unranked starters and infeasible budgets show no coupon, not fabricated singles.
Other supported multi-leg products use their own row price. Single-race winner
and Raket views do not receive a misleading system coupon.

Reduced V85 stake is limited to 4,000 rows under the current rules. It reduces
payout share as well as row price. Full stake remains the default; no bet is
placed, and no stake increase or deployment was performed. Application budget
limit: 10,000 SEK. Weights, preset defaults and probability temperature are
unchanged. V44 remains an explicitly selected experimental preset.

## Frozen Comparison

All 231 original V43/V44/ODDS coupons were replayed, preserving input probabilities,
rankings and settlement winners. These are 65 V85 cards and 12 V75 cards per model.
The original 2026-09-15 report/predictions remain untouched. Its greedy policy
is preserved in scripts/legacy-coupon-policy.ts, never imported by the app.

V44, 65 V85 cards, 250 SEK ceiling:

| Policy | Mean estimated 8-right probability | Observed 8 right | Mean cost |
| --- | ---: | ---: | ---: |
| Old greedy, full stake, restricted | 4.161% | 1/65 | 226.58 SEK |
| Exact, full stake, restricted | 4.218% | 1/65 | 235.03 SEK |
| Exact, full stake, free | 4.584% | 1/65 | 240.38 SEK |
| Exact, half stake, free | 6.439% | 3/65 | 240.50 SEK |

The exact full/free policy improves the modeled objective on 56/65 cards;
full/restricted improves it on 28/65. No full-stake 8-right outcome changed.
Half stake adds two historical hits and loses none relative to the old coupon,
but has a different payout share and does not demonstrate improved ROI.
V75 remains 0/12 full-card hits for every model/policy. All models and miss
distributions are retained in the full report, not only these V44 rows.

These are reused historical closing-price cards with final scratches, not
prospective data. The probability calibration has not been validated live.
Mathematical optimality under the model is not proof of better real performance.
Defaults and comparison variants were specified before scoring these outcomes.

## Verification

- 300 seeded random small cases matched independent exhaustive enumeration.
- 452 TypeScript tests passed, including controls and invalid/infeasible states.
- 231 legacy allocations matched the original frozen outputs exactly.
- 438 app-plan checks matched selected start numbers, counts, costs and probability.
- 657 new policy/card/model comparisons obeyed the budget and nondecreasing
  modeled objective as constraints were relaxed.
- App and coupon-script TypeScript checks passed; production Vite build passed.
- Browser verification used the actual results component with a frozen V44 card
  at desktop 1365x1000 and mobile 390x844 and 320x740. Budget/stake/switch actions
  worked; coupon controls and selections had no horizontal overflow or overlaps.
- Three runs produced identical prediction JSONL, SHA-256:
  9a8ba6dc5aa306e3a1a948416c46d054d419dd7b96ebd009a054f68f78063eff.

Artifacts: reports/coupon-optimizer-2026-09-16/final/{manifest.json,
predictions.jsonl,summary.json,verification.json,report.md}, with final-replay
alongside it. The visual-test fixture in that report directory is not part of
the production build. The existing local dev server is http://127.0.0.1:5184/.

Reproduce into a fresh directory:

```powershell
npx tsx scripts/compare-coupon-optimizer.ts --out reports/coupon-optimizer-new-run
```

Rules and predeclared protocol: coupon-optimizer-protocol-2026-09-16.md.
