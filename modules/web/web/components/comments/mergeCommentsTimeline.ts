// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type {
  CommentMessageRow,
  CommentsRecordEventChange,
  CommentsRecordEventEntry,
  CommentsRecordEventRow,
  CommentsTimelineEntry,
} from './commentsTypes';
import { formatTrackedDisplay, type FormatTrackedDisplayOpts } from './commentsHelpers';

/**
 * Parses a wire timestamp into epoch ms, or null when unusable.
 */
export function parseCommentsTimestamp(value: unknown): number | null {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isNaN(ms) ? null : ms;
  }
  if (typeof value === 'number') {
    return asValidEpochMs(value);
  }
  const raw = String(value).trim();
  if (!raw) return null;
  // Protobuf JSON serializes int64 timestamps as strings; Date.parse fails on them.
  if (/^-?\d+$/.test(raw)) {
    return asValidEpochMs(Number(raw));
  }
  // Wire contract is ISO-8601 with `T` (or epoch digits above). Reject space
  // separators and locale/RFC forms that Date.parse resolves differently
  // across V8 vs QuickJS. Offset requires the ISO `:` separator.
  if (
    !/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/.test(
      raw,
    )
  ) {
    return null;
  }
  // Date.parse rolls impossible calendar days (e.g. 2024-02-30 → Mar 1);
  // reject those so timeline sort/display cannot use a drifted date.
  const [year, month, day] = raw.slice(0, 10).split('-').map(Number);
  const calendarDate = new Date(0);
  calendarDate.setUTCFullYear(year!, month! - 1, day!);
  calendarDate.setUTCHours(0, 0, 0, 0);
  if (
    calendarDate.getUTCFullYear() !== year ||
    calendarDate.getUTCMonth() !== month! - 1 ||
    calendarDate.getUTCDate() !== day
  ) {
    return null;
  }
  // Regex admits `24:xx` / `99:xx`; engines disagree on Date.parse rollover vs
  // reject, so validate time parts the same way as calendar days.
  const timeMatch = /T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(raw);
  if (timeMatch) {
    const hour = Number(timeMatch[1]);
    const minute = Number(timeMatch[2]);
    const second = timeMatch[3] === undefined ? 0 : Number(timeMatch[3]);
    if (hour > 23 || minute > 59 || second > 59) return null;
  }
  // ISO regex admits out-of-range offsets (e.g. `+99:99`); engines may reject
  // or roll them, so validate offset parts like the time parts above.
  const offsetMatch = /[+-](\d{2}):(\d{2})$/.exec(raw);
  if (offsetMatch) {
    const offsetHour = Number(offsetMatch[1]);
    const offsetMinute = Number(offsetMatch[2]);
    if (offsetHour > 23 || offsetMinute > 59) return null;
  }
  // Naive date-times (no Z/offset) parse as local time and drift by host TZ;
  // pin them to UTC so V8 and QuickJS agree. Date-only forms stay UTC per ES.
  // ECMA-262 only defines millisecond precision; trim longer fractions so
  // engines cannot fall back to implementation-defined parsing.
  // Also pad missing seconds and short fractions — minute-only / 1–2 digit
  // forms are similarly engine-specific under Date.parse.
  const trimmed = raw
    .replace(/(\.\d{3})\d+/, '$1')
    .replace(/\.(\d{1,2})(?=$|Z|[+-])/, (_, frac: string) => `.${frac.padEnd(3, '0')}`);
  const normalized = trimmed.replace(/T(\d{2}:\d{2})(?=$|Z|[+-])/, 'T$1:00');
  const hasTime = normalized.includes('T');
  const hasZone = /(?:Z|[+-]\d{2}:\d{2})$/.test(normalized);
  const parsed = Date.parse(hasTime && !hasZone ? `${normalized}Z` : normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

/** Safe integer that `Date` can represent (ECMAScript TimeClip range). */
function asValidEpochMs(value: number): number | null {
  if (!Number.isSafeInteger(value)) return null;
  // Some safe integers (e.g. Number.MAX_SAFE_INTEGER) are still Invalid Date.
  return Number.isNaN(new Date(value).getTime()) ? null : value;
}

function toRecordEventEntry(
  row: CommentsRecordEventRow,
  displayOpts?: FormatTrackedDisplayOpts,
): CommentsRecordEventEntry | null {
  const id = String(row?.Id || '').trim();
  const at = parseCommentsTimestamp(row?.CreatedAt);
  if (!id || at == null) return null;
  const fieldName =
    row?.FieldName == null || String(row.FieldName).trim() === ''
      ? null
      : String(row.FieldName).trim();
  const valueOpts: FormatTrackedDisplayOpts = {
    ...(displayOpts || {}),
    fieldName,
  };
  return {
    kind: 'recordEvent',
    id,
    at,
    fieldName,
    eventType: String(row?.Type || '').trim() || 'update',
    action: row?.Action == null || String(row.Action).trim() === '' ? null : String(row.Action).trim(),
    oldValue: formatTrackedDisplay(row?.OldValue, valueOpts),
    newValue: formatTrackedDisplay(row?.NewValue, valueOpts),
    actorId:
      row?.ActorId == null || String(row.ActorId).trim() === ''
        ? null
        : String(row.ActorId).trim(),
    changeSetId:
      row?.ChangeSetId == null || String(row.ChangeSetId).trim() === ''
        ? null
        : String(row.ChangeSetId).trim(),
    changes: null,
  };
}

/**
 * Fold update events that share a ChangeSetId into one timeline bubble.
 * create/unlink/action stay as single rows even when ChangeSetId is present.
 */
export function foldRecordEventChangeSets(
  events: CommentsRecordEventEntry[],
): CommentsRecordEventEntry[] {
  const groups = new Map<string, CommentsRecordEventEntry[]>();
  const singles: CommentsRecordEventEntry[] = [];

  for (const entry of events) {
    const changeSetId = entry.changeSetId;
    const isUpdate = String(entry.eventType || '').trim().toLowerCase() === 'update';
    if (!changeSetId || !isUpdate) {
      singles.push(entry);
      continue;
    }
    const bucket = groups.get(changeSetId) || [];
    bucket.push(entry);
    groups.set(changeSetId, bucket);
  }

  const folded: CommentsRecordEventEntry[] = [...singles];
  for (const [changeSetId, bucket] of groups) {
    if (bucket.length === 1) {
      folded.push(bucket[0]!);
      continue;
    }
    bucket.sort(compareCommentsTimelineEntries);
    const head = bucket[0]!;
    const changes: CommentsRecordEventChange[] = bucket.map(item => ({
      fieldName: item.fieldName,
      oldValue: item.oldValue,
      newValue: item.newValue,
    }));
    folded.push({
      kind: 'recordEvent',
      id: `changeset:${changeSetId}`,
      at: head.at,
      fieldName: null,
      eventType: 'update',
      action: null,
      oldValue: null,
      newValue: null,
      actorId: head.actorId,
      changeSetId,
      changes,
    });
  }
  return folded;
}

/**
 * Merges message and record-event rows into a sorted timeline.
 */
export function mergeCommentsTimeline(
  messages: CommentMessageRow[] | null | undefined,
  recordEvents: CommentsRecordEventRow[] | null | undefined,
  displayOpts?: FormatTrackedDisplayOpts,
): CommentsTimelineEntry[] {
  const entries: CommentsTimelineEntry[] = [];

  for (const row of messages || []) {
    const id = String(row?.Id || '').trim();
    const at = parseCommentsTimestamp(row?.CreatedAt);
    if (!id || at == null) continue;
    entries.push({
      kind: 'message',
      id,
      at,
      type: String(row?.Type || 'comment').trim() || 'comment',
      body: String(row?.Body ?? ''),
      authorUid:
        row?.AuthorUid == null || String(row.AuthorUid).trim() === ''
          ? null
          : String(row.AuthorUid).trim(),
    });
  }

  const recordEntries: CommentsRecordEventEntry[] = [];
  for (const row of recordEvents || []) {
    const entry = toRecordEventEntry(row, displayOpts);
    if (entry) recordEntries.push(entry);
  }
  entries.push(...foldRecordEventChangeSets(recordEntries));

  // Collapse duplicates by `kind:id` before sorting so the winner does not
  // depend on sort stability for equal comparator results (QuickJS).
  const byKey = new Map<string, CommentsTimelineEntry>();
  for (const entry of entries) {
    const key = `${entry.kind}:${entry.id}`;
    const existing = byKey.get(key);
    if (!existing || entry.at < existing.at) byKey.set(key, entry);
  }
  return [...byKey.values()].sort(compareCommentsTimelineEntries);
}

/**
 * Ascending by time; recordEvent before message on ties; then id.
 */
export function compareCommentsTimelineEntries(
  left: CommentsTimelineEntry,
  right: CommentsTimelineEntry,
): number {
  if (left.at !== right.at) return left.at - right.at;
  if (left.kind !== right.kind) return left.kind === 'recordEvent' ? -1 : 1;
  // Code-unit order so tie-breaks are locale-independent.
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}
