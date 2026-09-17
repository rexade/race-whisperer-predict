# Horse history and source investigation (2026-09-17)

This document preserves the initial investigation. The subsequent authorized
[implementation and frozen comparison](history-channel-fix-2026-09-17.md) fixes
the filtering, combines both ATG channels and records a later actual AI Harness
browser inspection. The code/harness status described below is historical.

## Conclusion

The frozen V86 year contains prior dated races for every one of its 4,586 active
starts, not just the 4,553 starts with usable processed history. Each has at least
two distinct identified prior races in the captured ATG detail/extended responses;
4,583 have at least three with explicit race IDs. There are also 326 prior detail
rows without race IDs across 82 starts, which must not be mistaken for absent
history. Counting distinct prior dates instead gives 4,585 starts with at least
three dates and one with two. These are counts of starts, not unique horses. This does
not imply that all horses in future meetings have previous starts.

All 33 previously flagged starts can supply processed history in an offline
shadow experiment that removes the historical post-position requirement while
retaining the existing time, date, distance, start-method and result filters.
No missing position was filled with a guessed value. No app code, model weights,
production data or frozen collection artifacts were changed in this investigation.

The requested AI Runtime Harness was not available among connected tools. The
available browser runtime initialized, but returned no connected browsers. Thus
this is a source/API/code investigation with executable offline shadow checks,
not a completed UI or instrumented harness run. The user was asked to connect it.

## Root causes

1. `src/services/atgHistoricalApi.ts` requires historical `start.postPosition`
   alongside date, time, distance, start method and track. However,
   `processHorseKmTimes` passes only time, distance and start method to the
   historical-time normalizer. Missing historical post position unnecessarily
   discards otherwise usable performances.
2. The all-prior fallback retains its rejected candidates only if it also finds
   an accepted record. The eight zero-time cases have old timed races, but no
   accepted rows after the post-position gate. They are not horses without history.
3. Detail and extended endpoints are complementary, not interchangeable. Goodwin
   Zet's detail response contains only same-day/future rows relative to its target
   race and reports `hasMoreRecords: false`. Its captured extended response has
   five prior Finnish races. A pagination flag is not proof of complete history.
   All 4,586 captured detail responses have `hasMoreRecords: false`.
4. The conversion in `kmTimeProcessor.ts` contains a default historical position
   of 1. A proposed optional-position fix must remove that invented default as
   well as update types/display. Current-race post-position requirements are a
   separate concern and must not be relaxed by this change.
5. Extended invalid candidates can be labelled as ordinary `results`, hiding
   which endpoint actually supplied the fallback. Provenance needs its own fix.

## Scope of the candidate

The offline baseline reproduced the stored processed rows and raw base times for
all 4,553 previously covered starts exactly. The shadow keeps the current 90-day
recent window and all-prior fallback; it does not add old rows to a partial recent
window or alter the recent-three averaging rule.

Removing the position gate restores all 33 flagged starts, but also changes
selected history rows for 301 already-covered starts, their base times for 226,
and their consistency values for 202. Base-time changes or restored histories
affect 183 of 432 races. No same-day/future records were admitted.
For 59 already-covered starts, accepted recent records replace an old all-prior
selection under the unchanged window rule. The shadow is not simply appending
rows, and must not silently change that model policy to maximize history counts.

This is a demonstrated coverage improvement, **not a measured improvement in
V44 winner selection**. It must pass a frozen full-field comparison, existing
regression checks and the [39% acceptance requirement](model-acceptance-2026-09-17.md)
before activation. Do not tune on the evaluated year or change denominators by
silently dropping difficult horses/races.

## ATG enrichment pilot

A bounded pilot made 30 public read-only GET requests against race/start IDs
observed in existing history records. It did not change the frozen collection.

- Uristo has an older original race with the same horse ID and a real post
  position: race `2025-07-27_88_6`, horse `786296`, start/post 7.
- Original races also expose possible positions for Newcomer Vici, Rafiki
  Greenwood and Freyr di Venere, but their original payloads lack horse IDs.
  Exact names are useful evidence, not sufficient global identity guarantees.
- Pretty Lil Penny's referenced `2025-10-04_91_7` returns an unrelated horse field.
  A historical race ID alone is therefore insufficient for automatic enrichment.
- Some references return 404; some names differ. Those cases remain unresolved,
  rather than guessed or fuzzy-matched into the dataset.

Recovering optional post positions is less urgent than retaining valid known
times. Enrichment remains useful for truly necessary missing fields, but it must
validate horse identity, date, track, race and start context and keep provenance.

## Alternative sources

### Svensk Travsport / Troperty

Troperty is Svensk Travsport's public examples/schema repository, not an open
production history database. Their documented Statistics package provides all
form rows for Swedish-trained horses, but only recent rows for foreign-trained
horses. [Data packages](https://developer.travsport.se/plans/trot)

The schema makes historical `postPosition` optional. In the public XML example,
all nine Norwegian rows lack it; eight still have numeric km times. The whole
sample has 247 rows, including six on the target date, so date filtering remains
necessary. This sample is not a coverage measurement of current customer data.
[Schema](https://raw.githubusercontent.com/Troperty/sportdata-xml/master/schemas/Common.xsd),
[sample](https://raw.githubusercontent.com/Troperty/sportdata-xml/master/xml/RaceDayStatsHorses-1.xml)

Production access requires an agreement and subscription credentials. No public
price, guaranteed retention interval or complete foreign-history guarantee was
established. No credentials were requested from or sent to an API in this study.
[Access](https://developer.travsport.se/develop/overview),
[authentication](https://developer.travsport.se/develop/authentication)

Message Broker 2.0 supports JSON events, a resumable event cursor and filtered
historical queries. It is a candidate for durable ingestion after access is
arranged, not evidence that an unlimited free backfill exists. The on-demand
horse API's public documentation is not yet available.
[MB2](https://developer.travsport.se/develop/mb2),
[on-demand](https://developer.travsport.se/plans/rest)

### ATG partner feed

ATG also describes AIS/XML and historical race-field bulk files for certified
international partners. Eligibility and terms for this project are unverified;
this is a procurement option, not an available replacement endpoint.
[Partner offer](https://www.swedishhorseracing.com/for-partners/offer-and-solution/)

## Recommended implementation order

1. Make only historical post position optional. Keep unknown values unknown and
   retain mandatory date/time/distance/start-method validation and strict cutoff.
2. Distinguish collected history, valid timed performances and model eligibility.
   Show actual prior races even when some fields cannot support a model feature.
3. Use detail plus extended fallback with explicit provenance and deduplication.
   Do not equate current API responses with frozen pre-deadline information.
4. Cache a source-versioned history per verified horse identity, with race/start
   identifiers and field-level provenance. Prefer registration/UELN mappings for
   cross-provider joins; never assume ATG and ST IDs share a namespace.
5. Trial ST Statistics on known problem cases after access is arranged. Compare
   additional valid races, required-field completeness and identity conflicts
   before choosing a broader ingestion path.
6. Run unchanged V44 and DEFAULT against the same frozen races before promoting
   any changed processing. More history is not a guarantee of a higher hit rate.

## Evidence

Local generated artifacts are under
`reports/v86-source-investigation-2026-09-17/` and excluded from Git:

- `history-rejection-audit-v2.json`: all 33 problem starts with captured prior rows.
- `all-history-shadow-impact-v3.json`: all 4,586 starts, zero baseline mismatches,
  zero date violations, per-start impacts and separate ID/date coverage counts.
- `audit-history.ts` and `audit-all-history.ts`: read-only reproducible shadow checks.
- `history-audit-findings.md`: per-horse details and exact production-code references.
- `atg-probes/`: request plans, captured responses and bounded probe reports.
- `troperty/capture.json`: nine public source URLs, timestamps and byte hashes.
- `troperty/summary.json`: structured XML counts, optional fields and access evidence.
- `troperty/capture-evidence.mjs --verify`: offline source-hash/XML verification.

The original V86 dataset remains at SHA-256
`d70dcc5c8760431bbd13685af2e7061d310216ed35903b70a55a9e85dfaa7e53`.
Root verification also confirmed all collection/processing code hashes from the
original manifest are unchanged and independently reran the nine-source
Troperty hash/XML verification successfully. The ATG pilot retained 20 HTTP 200
and 10 HTTP 404 responses; HTTP 404 cases are not treated as recovered data.
Both offline audit scripts passed their dedicated TypeScript check using
`reports/v86-source-investigation-2026-09-17/tsconfig.audit.json`.
