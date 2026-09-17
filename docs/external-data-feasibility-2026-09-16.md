# External data feasibility

Checked 2026-09-16. This is a source/access investigation, not evidence of predictive lift.
No model weights, coupons or datasets were changed. No subscription or bulk collection started.

## Existing model inputs

`src/services/modernKm/types.ts` already exposes shoes, sulky, shoe changes, horse and
driver statistics, trainer win rate, recent finishes, layoff days, historical gallop risk,
odds and betting percentages. This is a schema check, not proof of complete coverage or
nonzero weights. There are no explicit interview, headgear, training-readiness, tactical
intent or weather fields in ModernNormalizationFactors.

## Verified sources

### Race programmes: strongest content candidate

Read two publicly accessible, text-extractable, 17-page programmes:

- Axevalla 2025-05-13: https://www.axevalla.se/siteassets/banprogram/2025/2505013.pdf
- Axevalla 2026-01-22: https://cdn.travsport.se/racecards/trot/sport/616090.pdf

Both contain named trainer interviews linked to horses and race numbers. The latter
contains information about interrupted preparation before a comeback and explanations
for prior gait breaks involving equipment and surface conditions. The former includes
planned equipment changes and tactical assessments. These are human reports, not verified
objective measurements. They could complement layoff length and raw finishing statistics.

Feasible extraction: match track/date/race/horse against a frozen start list, retain
speaker/source and distinguish planned from confirmed changes. Unknown must remain unknown.
No broad five-year coverage, V85/V86 completeness, publication-version archive or bulk-use
permission was established. Two programmes from one track are not representative coverage.

### SMHI: strongest engineering readiness

Documented current SNOW1gv1 API, JSON point forecasts:
https://www.smhi.se/data/sok-oppna-data-i-utforskaren/meteorologisk-prognos-api

Executed one small unauthenticated request using the documentation's example coordinates,
not a racecourse coordinate:
https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point/lon/16/lat/58/data.json?timeseries=2&parameters=air_temperature,wind_speed

Response parsed successfully with createdTime 2026-09-16T10:45:44Z,
referenceTime 2026-09-16T10:30:00Z and two timeSeries records with numeric temperature/wind.
This verifies transport/schema only, not correct track matching or predictive relevance.

Current published conditions allow reuse with attribution, require documented APIs and
discourage redundant/mass requests:
https://www.smhi.se/data/om-smhis-data/villkor-for-anvandning

Old PMP3gv2 was scheduled for retirement on 2026-03-31; do not build against old examples:
https://www.smhi.se/data/om-smhis-data/uppdateringar-oppna-data/uppdateringar-i-smhis-oppna-data/2025-09-12-nya-apier-for-meteorologiska-prognoser-och-analyser

Historical observations are not historical forecasts. Retrospectively corrected observations
and race-time weather cannot silently stand in for information available at ticket submission.
Weather is shared within a race, so a uniform score offset cannot improve its ranking;
useful effects would need horse-specific interactions or calibrated uncertainty changes.

### Editorial interviews: content exists, access unresolved

Travronden has readable interview examples and points to additional interview/equipment material:
https://www.travronden.se/travsport/allmant/a/han-har-utvecklats-enormt

An independently published race-specific interview article also contains preparation,
tactical and gait-risk reports:
https://www.aftonbladet.se/sportbladet/trav365/a/pBK2mX/v85-intervjuerna-med-v85-tips-axevalla-lordagen-den-18-juli

No supported machine-readable interview feed, complete licensed historical export or
pre-deadline version history was verified. Travnet's category page was discoverable but
subsequent reads failed; it is not a verified ingestion source in this investigation.
Do not count syndicated interviews as independent evidence. Do not bypass paywalls.

## Decision

Pilot structured preparation/tactics/risk statements from programmes first, subject to
source-use terms. Use SMHI as a small, technically straightforward supplementary candidate,
not an assumed improvement. Do not purchase a large archive before checking sample coverage,
identity matching and publication times. Raw tracking/video feeds are not verified here.

For a pilot, freeze the existing model and save new observations before the whole-ticket
deadline with source URL, acquisition time, publication time if known, horse/race identity,
field, value, speaker and extraction confidence. Audit extraction manually before fitting.
Prospective results should compare identical cards/budget/stake and report single-selection
misses, guarded-leg misses, full-card hits and the complete correct-leg distribution.
Missing interviews are not positive form. No untested hard veto on singles.
Even genuine new content may already be represented in market prices; incremental benefit
must be tested against the existing market-aware model.
