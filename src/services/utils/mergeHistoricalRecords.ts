import type { ATGHistoricalRecord } from '../atgHistoricalApi';

type Channel = 'detail' | 'extended';
type MergeRecord = ATGHistoricalRecord & {
  meta?: {
    source?: string;
    historySources?: Channel[];
    extended?: boolean;
    historyConflicts?: string[];
    [key: string]: unknown;
  };
};

const text = (value: unknown): string => typeof value === 'string' ? value.trim().toLowerCase() : '';
const known = (value: unknown): boolean => value !== undefined && value !== null && value !== '';
const positive = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value > 0;
const id = (record: MergeRecord): string => {
  const value = record.race?.id;
  return typeof value === 'string' && value.trim() && value !== '0' ? value : '';
};

function sameTrack(a: MergeRecord, b: MergeRecord): boolean {
  const aId = (a.track as any)?.id;
  const bId = (b.track as any)?.id;
  if (positive(aId) && positive(bId)) return aId === bId;
  return Boolean(text(a.track?.name) && text(a.track?.name) === text(b.track?.name));
}

function sameEvent(a: MergeRecord, b: MergeRecord): boolean {
  if (!a.date || a.date !== b.date || !Number.isFinite(Date.parse(a.date))) return false;
  const aId = id(a);
  const bId = id(b);
  if (aId && bId) return aId === bId;
  if (!sameTrack(a, b)) return false;

  const aNumber = (a.race as any)?.number;
  const bNumber = (b.race as any)?.number;
  if (positive(aNumber) && positive(bNumber)) return aNumber === bNumber;

  const aTime = a.kmTime;
  const bTime = b.kmTime;
  if (!aTime || !bTime || !('minutes' in aTime) || !('minutes' in bTime)) return false;
  const timeParts = ['minutes', 'seconds', 'tenths'] as const;
  if (!timeParts.every(part => Number.isFinite(aTime[part]) && aTime[part] === bTime[part])) return false;
  if (!(aTime.minutes * 60 + aTime.seconds + aTime.tenths / 10 > 0)) return false;
  if (!positive(a.start?.distance) || a.start.distance !== b.start?.distance) return false;
  if (!text(a.race?.startMethod) || text(a.race?.startMethod) !== text(b.race?.startMethod)) return false;
  if (known(a.place) && known(b.place) && String(a.place) !== String(b.place)) return false;
  return true;
}

function withChannel(record: MergeRecord, channel: Channel): MergeRecord {
  const copy = structuredClone(record);
  const historySources = [...new Set([...(copy.meta?.historySources ?? []), channel])];
  copy.meta = {
    ...copy.meta,
    source: 'results',
    historySources,
    ...(historySources.includes('extended') || copy.meta?.extended ? { extended: true } : {}),
  };
  return copy;
}

function mergeEvent(primary: MergeRecord, secondary: MergeRecord): MergeRecord {
  const conflicts = new Set([...(primary.meta?.historyConflicts ?? []), ...(secondary.meta?.historyConflicts ?? [])]);
  const mergeValue = (a: any, b: any, field: string): any => {
    if (!known(a)) return structuredClone(b);
    if (!known(b)) return structuredClone(a);
    if (field === 'galloped' || field === 'disqualified') {
      if (a !== b) conflicts.add(field);
      return a === true || b === true;
    }
    // Time is atomic: never manufacture a performance from parts of two reports.
    if (field !== 'kmTime' && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      const combined: Record<string, unknown> = {};
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        combined[key] = mergeValue(a[key], b[key], field ? `${field}.${key}` : key);
      }
      return combined;
    }
    if (JSON.stringify(a) !== JSON.stringify(b)) conflicts.add(field);
    return structuredClone(a);
  };
  const merged = {} as MergeRecord;
  for (const field of new Set([...Object.keys(primary), ...Object.keys(secondary)])) {
    if (field === 'meta') continue;
    (merged as any)[field] = mergeValue((primary as any)[field], (secondary as any)[field], field);
  }
  const historySources = [...new Set([...(primary.meta?.historySources ?? []), ...(secondary.meta?.historySources ?? [])])];
  merged.meta = {
    ...secondary.meta,
    ...primary.meta,
    source: 'results',
    historySources,
    ...(historySources.includes('extended') ? { extended: true } : {}),
    ...(conflicts.size ? { historyConflicts: [...conflicts] } : {}),
  };
  return merged;
}

/** Merge only event-level results; snapshots belong to the separate aggregate fallback. */
export function mergeHistoricalRecords(
  detail: ATGHistoricalRecord[],
  extended: ATGHistoricalRecord[]
): ATGHistoricalRecord[] {
  const merged: MergeRecord[] = [];
  for (const [channel, records] of [['detail', detail], ['extended', extended]] as const) {
    for (const original of records) {
      const source = (original as MergeRecord).meta?.source;
      if (source && source !== 'results') continue;
      const incoming = withChannel(original, channel);
      const matches = merged.map((record, index) => sameEvent(record, incoming) ? index : -1).filter(index => index >= 0);
      if (matches.length === 1) {
        const index = matches[0];
        merged[index] = mergeEvent(merged[index], incoming);
      } else if (matches.length > 1) {
        // Ambiguous rows must not invent another start or enrich the wrong event.
        for (const index of matches) {
          const meta = merged[index].meta!;
          meta.historyConflicts = [...new Set([...(meta.historyConflicts ?? []), 'ambiguous-event-match'])];
        }
      } else {
        merged.push(incoming);
      }
    }
  }
  return merged;
}
