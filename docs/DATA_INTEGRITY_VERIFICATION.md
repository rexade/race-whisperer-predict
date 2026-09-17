# Data identity and integrity

Updated 2026-09-17. This replaces the older guide that described matching solely
by horse ID or post position and claimed all calculations were correct.

## Current contract

- `src/services/horseIdentity.ts` defines the canonical horse key: a valid real
  horse ID when available, otherwise a race/start-number fallback.
- `src/components/v75/utils/horseResultIdentity.ts` preserves `horseKey`, or
  constructs one from race ID, horse ID and start number (post position is only
  the fallback when start number is absent).
- `horseResultProcessor.ts` matches raw times using the shared identity helpers,
  not array order or an unconditional horse-ID-only lookup. Explicitly scratched horses are excluded
  before field-relative calculations. Missing odds do not imply a scratch.
- `v75CalendarApi.ts` supplies shared source extraction for the enhanced API:
  genuine zero values are preserved, earnings retain their source units, and
  unreported equipment remains unknown.

## Evidence and limits

See [source repairs and checks](dataset-repair-2026-09-15.md) and
[sample audit](dataset-spotcheck-2026-09-15.md) for the measured scope and limits.
These checks are not a guarantee that every historical input is correct or was
available before the betting deadline.

Relevant regression tests live in:

- `src/components/v75/utils/__tests__/horseResultIdentity.test.ts`
- `src/components/v75/utils/__tests__/horseResultProcessor.test.ts`
- `src/components/v75/utils/__tests__/inputIntegrity.test.ts`
- `src/services/__tests__/v75CalendarApi.test.ts`
- `src/services/__tests__/atgHistoricalApi.test.ts`

Run `npm run test:run` and `npx tsc --noEmit -p tsconfig.app.json` after changing
extraction or identity handling. Do not replace stable keys with horse names,
array indices or starting-gate position.
