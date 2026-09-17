# V86 data collection (2026-09-17)

## Scope and source

Requested annual window: 2025-09-17 through 2026-09-16, inclusive.
Every calendar day was queried, not just Wednesdays. The ATG racinginfo API
returned 54 settled V86 games, 432 unique races and 4,586 active starts.
The source also retains 281 scratched starts, for 4,867 starts in total.

Local artifacts (excluded from Git):

- `reports/v86-year-2026-09-17/source/manifest.json`
- `reports/v86-year-2026-09-17/source/calendar/`: all 365 calendar days.
- `reports/v86-year-2026-09-17/source/games/`: 54 full game payloads.
- `reports/v86-year-2026-09-17/source/races/`: 432 full race payloads.
- `reports/v86-year-2026-09-17/source/history/`: per-start history payloads.
- `reports/v86-year-2026-09-17/source/extended/`: requested fallback payloads.

The 851 calendar/game/race captures completed without fetch failures. A second
cached source-validation run independently confirmed dates, identities, race
membership, eight-leg completeness, winners and payload checksums:
`source/run-2026-09-17T07-44-53-782Z.json`.

Captures retain the exact decoded JSON payload, endpoint, request/receipt times,
HTTP status and SHA-256 of serialized payload data. These are not raw HTTP-byte
archives. Existing captures are hash-checked and never replaced on resume.

## History and outcomes

History processing uses the app's historical mode and rejects processed history
dates on or after the race date. Every active start remains in the dataset,
including missing histories and explicitly flagged invalid-record fallbacks.
Collection completion must not be confused with complete usable history coverage.

Game leg order follows the official calendar, including multi-track games.
Outcomes are kept separately from prediction inputs. Official V86 winner sets
are retained, including both dead-heat winners in race `2025-10-22_11_6`.
Positive official placings take precedence over sequential finish order.
Unknown/disqualified result codes are preserved without inventing placings.
Across the source, 4,195 active starts have an ordinary finish order; 386 are
disqualified and five have unknown placings. All official winners are known.
These non-finishers remain in the prediction fields and raw outcome sidecars.

`result.finalOdds` is a decimal price; pool odds are hundredths and can have
different payout semantics in a dead heat. Derived odds identify their source
and unit; unknown-unit fields are not guessed. Missing horse IDs use scoped
race/start keys and name checks, not a shared zero-ID identity.
There are 280 such active starts, all at Bjerke across 28 races on seven dates.

## Completed collection

The full run completed on 2026-09-17 at 08:04:00 UTC without acquisition or
processing errors. All 54 games and 432 races remain in the dataset.

| Coverage | Count |
| --- | ---: |
| Active starts retained | 4,586 |
| Usable processed histories with valid prior-dated records | 4,553 |
| Explicit invalid-record time fallbacks | 25 |
| No usable processed time | 8 |
| Races with valid dated history for the whole active field | 403 / 432 |
| Races with a positive processed time for the whole active field | 424 / 432 |
| Eight-leg games with wholly valid dated history | 32 / 54 |
| Official winner sets matching processed results | 432 / 432 |
| Failed games / acquisition failures / processing errors | 0 / 0 / 0 |

The positive-time count includes the 25 flagged invalid-record fallbacks, so it
must not be used as a clean-history denominator. Missing processed time does not
mean missing raw history in these eight cases: all have prior numeric times,
but their records lack start positions and are outside the initial 90-day window.
The current processor cannot use those old, incomplete records. No positions or
times were invented to fill the gaps.

| Horse | Target race | Start | Latest timed prior race | Raw km time |
| --- | --- | ---: | --- | --- |
| Uristo | 2026-02-18_5_9 | 6 | 2025-09-27 | 1:13.7 |
| Newcomer Vici | 2026-03-25_5_9 | 9 | 2025-11-23 | 1:13.3 |
| Fantastica Doda | 2026-04-15_5_8 | 3 | 2025-09-21 | 1:13.3 |
| Pretty Lil Penny | 2026-04-29_5_9 | 12 | 2025-10-04 | 1:12.5 |
| Gagu Jet | 2026-05-06_5_10 | 3 | 2026-01-15 | 1:14.8 |
| Rafiki Greenwood | 2026-05-27_12_8 | 8 | 2025-10-19 | 1:15.4 |
| UnbelievableTalis. | 2026-06-03_29_5 | 9 | 2025-08-02 | 1:15.3 |
| Freyr di Venere | 2026-07-01_21_9 | 2 | 2026-03-07 | 1:11.9 |

The 33 flagged starts affect 29 races across 22 games. These are data-quality
flags, not grounds to remove individual contenders from a scored field silently.

Final artifacts:

- `reports/v86-year-2026-09-17/dataset/manifest.json`: coverage and outcome sidecars.
- `reports/v86-year-2026-09-17/dataset/calibration-dataset.json`: all retained inputs
  and separately keyed actual results, suitable for a scoped retrospective replay.
- `reports/v86-year-2026-09-17/dataset/games/`: immutable per-game processing outputs
  and source-request provenance.

Dataset SHA-256:
`d70dcc5c8760431bbd13685af2e7061d310216ed35903b70a55a9e85dfaa7e53`.

## Reproduction

```powershell
npx tsx scripts/fetch-v86-source.ts --from 2025-09-17 --to 2026-09-16 --out reports/v86-year-2026-09-17/source
npx tsx scripts/collect-v86-history.ts --source reports/v86-year-2026-09-17/source --out reports/v86-year-2026-09-17/dataset --workers 2 --delay 150
```

The history collector binds its output to source-manifest and processing-code
hashes. Changed scope or code requires another derived output directory; raw
source captures can be reused. Failed attempts remain separate and are retried
on resume. A complete manifest is emitted only after all selected games finish
without acquisition or processing errors. Per-horse quality is reported separately.

## Interpretation

This is a retrospective collection, not saved pre-race V44 predictions. Closing
markets, final scratches and aggregate horse/driver statistics are not verified
pre-deadline snapshots. A historical date cutoff alone does not make all features
point-in-time clean. Do not label a replay as live performance or future accuracy.

No model scoring, fitting, weight changes or promotion are part of this collection.
The [39% replacement requirement](model-acceptance-2026-09-17.md) remains unchanged.

## Checks

- `npm run test:run`: 642 tests passed in 69 files.
- `node scripts/check-script-types.mjs`: all seven offline-tool configurations passed.
- Focused tests cover immutable capture/resume, source allowlisting, historical
  cutoffs, raw-time validity, dead heats, unknown outcomes and explicit odds units.
- A cache-only replay completed with an identical dataset SHA-256.
- Independent verification passed: 54 per-game hashes, 5,471 unique source
  captures, 6,443 request-provenance rows and 39,748 processed history dates.
  All dates precede the target race; all 280 ID-less history names match exactly.
  Results match all 432 official V86 winner sets, including the dead heat.
- Independent report:
  `reports/v86-year-2026-09-17/independent-verification-2026-09-17T08-04-30-038Z.json`.
  Its verifier imports no collector or app code and records per-horse, per-race
  and per-game gaps. Verification succeeded with zero errors.
