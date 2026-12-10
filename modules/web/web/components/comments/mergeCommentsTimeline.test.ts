// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  compareCommentsTimelineEntries,
  foldRecordEventChangeSets,
  mergeCommentsTimeline,
  parseCommentsTimestamp,
} from './mergeCommentsTimeline';

test('parseCommentsTimestamp parses Date, number, and ISO strings', () => {
  expect(parseCommentsTimestamp(new Date('2024-01-01T00:00:00.000Z'))).toBe(
    Date.parse('2024-01-01T00:00:00.000Z'),
  );
  expect(parseCommentsTimestamp(1_704_067_200_000)).toBe(1_704_067_200_000);
  expect(parseCommentsTimestamp(1.5)).toBeNull();
  expect(parseCommentsTimestamp(Number.MAX_SAFE_INTEGER + 1)).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T00:00:00.000Z')).toBe(
    Date.parse('2024-01-01T00:00:00.000Z'),
  );
  // Longer fractional seconds are truncated to milliseconds (ECMA-262).
  expect(parseCommentsTimestamp('2024-01-01T03:04:00.123456Z')).toBe(
    Date.parse('2024-01-01T03:04:00.123Z'),
  );
  // Minute-only and short fractions are normalized before Date.parse.
  expect(parseCommentsTimestamp('2024-01-01T03:04Z')).toBe(
    Date.parse('2024-01-01T03:04:00.000Z'),
  );
  expect(parseCommentsTimestamp('2024-01-01T03:04:00.12Z')).toBe(
    Date.parse('2024-01-01T03:04:00.120Z'),
  );
  // Naive date-time is pinned to UTC (not host-local).
  expect(parseCommentsTimestamp('2024-01-01T03:04:00')).toBe(
    Date.parse('2024-01-01T03:04:00.000Z'),
  );
  // Offset without ISO `:` separator is rejected.
  expect(parseCommentsTimestamp('2024-01-01T03:04:00+0500')).toBeNull();
  // Protobuf JSON int64 epoch ms arrives as a digit string.
  expect(parseCommentsTimestamp('1704067200000')).toBe(1_704_067_200_000);
  expect(parseCommentsTimestamp('-1000')).toBe(-1000);
  // Beyond Number.MAX_SAFE_INTEGER must not coerce with precision loss.
  expect(parseCommentsTimestamp('9007199254740992')).toBeNull();
  // Safe integers outside ECMAScript Date range must be rejected.
  expect(parseCommentsTimestamp(Number.MAX_SAFE_INTEGER)).toBeNull();
  expect(parseCommentsTimestamp(String(Number.MAX_SAFE_INTEGER))).toBeNull();
});

test('parseCommentsTimestamp returns null for empty or invalid values', () => {
  expect(parseCommentsTimestamp(null)).toBeNull();
  expect(parseCommentsTimestamp('')).toBeNull();
  expect(parseCommentsTimestamp('   ')).toBeNull();
  expect(parseCommentsTimestamp(Number.NaN)).toBeNull();
  expect(parseCommentsTimestamp(new Date('invalid'))).toBeNull();
  expect(parseCommentsTimestamp('not-a-date')).toBeNull();
  // Locale / RFC / space-separated forms are engine-dependent; wire uses ISO-8601.
  expect(parseCommentsTimestamp('01/02/2024')).toBeNull();
  expect(parseCommentsTimestamp('Mon, 01 Jan 2024 00:00:00 GMT')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01 00:00:00')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01 00:00:00Z')).toBeNull();
  // Lowercase t/z is not ISO-8601 wire form; keep case consistent with UTC pin.
  expect(parseCommentsTimestamp('2024-01-01t03:04:00')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T03:04:00z')).toBeNull();
  // Impossible calendar days must not roll via Date.parse (Feb 30 → Mar 1).
  expect(parseCommentsTimestamp('2024-02-30T10:00:00Z')).toBeNull();
  expect(parseCommentsTimestamp('2024-02-30T10:00:00+02:00')).toBeNull();
  // Out-of-range time parts are engine-dependent under Date.parse.
  expect(parseCommentsTimestamp('2024-01-01T24:00:00Z')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T99:00:00Z')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T12:60:00Z')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T12:00:60Z')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T12:00:00+99:99')).toBeNull();
  expect(parseCommentsTimestamp('2024-01-01T12:00:00+14:00')).toBe(
    Date.parse('2024-01-01T12:00:00+14:00'),
  );
});

test('mergeCommentsTimeline merges messages and record events ascending', () => {
  const entries = mergeCommentsTimeline(
    [
      {
        Id: 'm2',
        Type: 'comment',
        Body: 'second',
        AuthorUid: 'u1',
        CreatedAt: '2024-01-02T00:00:00.000Z',
      },
      {
        Id: 'm1',
        Type: 'comment',
        Body: 'first',
        AuthorUid: 'u1',
        CreatedAt: '2024-01-01T00:00:00.000Z',
      },
    ],
    [
      {
        Id: 'f1',
        FieldName: 'Name',
        Type: 'update',
        OldValue: { t: 'varchar', v: 'A' },
        NewValue: { t: 'varchar', v: 'B' },
        ActorId: 'u2',
        CreatedAt: '2024-01-01T12:00:00.000Z',
      },
    ],
  );
  expect(entries.map(entry => `${entry.kind}:${entry.id}`)).toEqual([
    'message:m1',
    'recordEvent:f1',
    'message:m2',
  ]);
});

test('mergeCommentsTimeline skips rows without ids or timestamps', () => {
  const entries = mergeCommentsTimeline(
    [
      { Id: '', Body: 'x', CreatedAt: '2024-01-01T00:00:00.000Z' },
      { Id: 'm1', Body: 'ok', CreatedAt: '' },
    ],
    [{ Id: 'f1', Type: 'create', CreatedAt: null }],
  );
  expect(entries).toEqual([]);
});

test('mergeCommentsTimeline tolerates omitted input lists', () => {
  expect(mergeCommentsTimeline(null, undefined)).toEqual([]);
  expect(mergeCommentsTimeline(undefined, null)).toEqual([]);
  expect(mergeCommentsTimeline(undefined, undefined)).toEqual([]);
});

test('mergeCommentsTimeline keeps a message and record event sharing an id', () => {
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [{ Id: 'dup', Body: 'm', CreatedAt: at }],
    [{ Id: 'dup', Type: 'update', FieldName: 'Name', CreatedAt: at }],
  );
  expect(entries).toHaveLength(2);
  expect(entries.some(entry => entry.kind === 'message')).toBe(true);
  expect(entries.some(entry => entry.kind === 'recordEvent')).toBe(true);
});

test('mergeCommentsTimeline dedupes identical kind:id after sort', () => {
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [
      { Id: 'm1', Body: 'first', CreatedAt: at },
      { Id: 'm1', Body: 'dup', CreatedAt: at },
    ],
    [],
  );
  expect(entries).toHaveLength(1);
  expect(entries[0]!.kind).toBe('message');
  expect(entries[0]!.kind === 'message' ? entries[0]!.body : '').toBe('first');
});

test('mergeCommentsTimeline keeps earliest at when kind:id duplicates differ', () => {
  const entries = mergeCommentsTimeline(
    [
      { Id: 'm1', Body: 'later', CreatedAt: '2024-01-02T00:00:00.000Z' },
      { Id: 'm1', Body: 'earlier', CreatedAt: '2024-01-01T00:00:00.000Z' },
    ],
    [],
  );
  expect(entries).toHaveLength(1);
  expect(entries[0]!.kind === 'message' ? entries[0]!.body : '').toBe('earlier');
  expect(entries[0]!.at).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
});

test('compareCommentsTimelineEntries tie-breaks recordEvent before message', () => {
  const at = Date.parse('2024-01-01T00:00:00.000Z');
  expect(
    compareCommentsTimelineEntries(
      {
        kind: 'recordEvent',
        id: 'f',
        at,
        fieldName: null,
        eventType: 'create',
        action: null,
        oldValue: null,
        newValue: null,
        actorId: null,
        changeSetId: null,
        changes: null,
      },
      {
        kind: 'message',
        id: 'm',
        at,
        type: 'comment',
        body: 'x',
        authorUid: null,
      },
    ),
  ).toBeLessThan(0);
});

test('mergeCommentsTimeline folds update rows that share ChangeSetId', () => {
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [],
    [
      {
        Id: 'f1',
        FieldName: 'Name',
        Type: 'update',
        OldValue: { t: 'varchar', v: 'A' },
        NewValue: { t: 'varchar', v: 'B' },
        ActorId: 'u1',
        ChangeSetId: 'cs1',
        CreatedAt: at,
      },
      {
        Id: 'f2',
        FieldName: 'Code',
        Type: 'update',
        OldValue: { t: 'varchar', v: 'x' },
        NewValue: { t: 'varchar', v: 'y' },
        ActorId: 'u1',
        ChangeSetId: 'cs1',
        CreatedAt: at,
      },
      {
        Id: 'f3',
        Type: 'create',
        ChangeSetId: 'cs1',
        CreatedAt: at,
      },
    ],
  );
  expect(entries.map(entry => `${entry.kind}:${entry.id}`)).toEqual([
    'recordEvent:changeset:cs1',
    'recordEvent:f3',
  ]);
  const folded = entries.find(entry => entry.id === 'changeset:cs1');
  expect(folded?.kind === 'recordEvent' ? folded.changes : null).toEqual([
    { fieldName: 'Name', oldValue: 'A', newValue: 'B' },
    { fieldName: 'Code', oldValue: 'x', newValue: 'y' },
  ]);
  expect(foldRecordEventChangeSets([])).toEqual([]);
});

test('foldRecordEventChangeSets keeps single-update ChangeSet rows unfolded', () => {
  const folded = foldRecordEventChangeSets([
    {
      kind: 'recordEvent',
      id: 'f1',
      at: 1,
      fieldName: 'Name',
      eventType: 'update',
      action: null,
      oldValue: 'A',
      newValue: 'B',
      actorId: 'u1',
      changeSetId: 'solo',
      changes: null,
    },
  ]);
  expect(folded).toHaveLength(1);
  expect(folded[0]?.id).toBe('f1');
  expect(folded[0]?.changes).toBeNull();
});

test('mergeCommentsTimeline applies displayOpts to relation envelopes', () => {
  const entries = mergeCommentsTimeline(
    [],
    [
      {
        Id: 'r1',
        FieldName: 'CompanyId',
        Type: 'update',
        OldValue: { t: 'ManyToOneId', v: { id: 'co1' } },
        NewValue: { t: 'ManyToOneId', v: { id: 'co2' } },
        CreatedAt: '2024-01-01T00:00:00.000Z',
      },
    ],
    { relationLabels: new Map([['co1', 'Acme'], ['co2', 'Beta']]) },
  );
  expect(entries).toHaveLength(1);
  expect(entries[0]?.kind === 'recordEvent' ? entries[0].oldValue : null).toBe('Acme');
  expect(entries[0]?.kind === 'recordEvent' ? entries[0].newValue : null).toBe('Beta');
});

test('compareCommentsTimelineEntries tie-breaks equal kind by id', () => {
  const at = Date.parse('2024-01-01T00:00:00.000Z');
  expect(
    compareCommentsTimelineEntries(
      {
        kind: 'message',
        id: 'm-a',
        at,
        type: 'comment',
        body: 'a',
        authorUid: null,
      },
      {
        kind: 'message',
        id: 'm-b',
        at,
        type: 'comment',
        body: 'b',
        authorUid: null,
      },
    ),
  ).toBeLessThan(0);
  expect(
    compareCommentsTimelineEntries(
      {
        kind: 'message',
        id: 'm-b',
        at,
        type: 'comment',
        body: 'b',
        authorUid: null,
      },
      {
        kind: 'message',
        id: 'm-a',
        at,
        type: 'comment',
        body: 'a',
        authorUid: null,
      },
    ),
  ).toBeGreaterThan(0);
});
