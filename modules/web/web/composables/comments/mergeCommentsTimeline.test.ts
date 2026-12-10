// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  compareCommentsTimelineEntries,
  mergeCommentsTimeline,
  parseCommentsTimestamp,
} from './mergeCommentsTimeline';

test('parseCommentsTimestamp: parses Date, number, and ISO strings', () => {
  expect(parseCommentsTimestamp(new Date('2024-01-01T00:00:00.000Z'))).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
  expect(parseCommentsTimestamp(1_704_067_200_000)).toBe(1_704_067_200_000);
  expect(parseCommentsTimestamp('2024-01-01T00:00:00.000Z')).toBe(Date.parse('2024-01-01T00:00:00.000Z'));
});

test('parseCommentsTimestamp: returns null for empty or invalid values', () => {
  expect(parseCommentsTimestamp(null)).toBeNull();
  expect(parseCommentsTimestamp('')).toBeNull();
  expect(parseCommentsTimestamp('   ')).toBeNull();
  expect(parseCommentsTimestamp(Number.NaN)).toBeNull();
  expect(parseCommentsTimestamp(new Date('invalid'))).toBeNull();
  expect(parseCommentsTimestamp('not-a-date')).toBeNull();
});

test('mergeCommentsTimeline: merges messages and record events by timestamp ascending', () => {
  const entries = mergeCommentsTimeline(
    [
      { Id: 'm2', Type: 'comment', Body: 'second', AuthorUid: 'u1', CreatedAt: '2024-01-02T00:00:00.000Z' },
      { Id: 'm1', Type: 'comment', Body: 'first', AuthorUid: 'u1', CreatedAt: '2024-01-01T00:00:00.000Z' },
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
    ]
  );

  expect(entries.map(entry => `${entry.kind}:${entry.id}`)).toEqual(['message:m1', 'recordEvent:f1', 'message:m2']);
});

test('mergeCommentsTimeline: skips rows without ids or timestamps', () => {
  const entries = mergeCommentsTimeline(
    [{ Id: '', Body: 'x', CreatedAt: '2024-01-01T00:00:00.000Z' }, { Id: 'm1', Body: 'ok', CreatedAt: '' }],
    [{ Id: 'f1', Type: 'create', CreatedAt: null }]
  );
  expect(entries).toEqual([]);
});

test('mergeCommentsTimeline: normalizes nullable fields and tie-breaks equal timestamps', () => {
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [
      {
        Id: 'm-b',
        Type: '  ',
        Body: null,
        AuthorUid: '  ',
        CreatedAt: at,
      },
    ],
    [
      {
        Id: 'f-a',
        FieldName: '  ',
        Type: '  ',
        OldValue: null,
        NewValue: null,
        ActorId: '  ',
        CreatedAt: at,
      },
    ]
  );

  expect(entries).toEqual([
    {
      kind: 'recordEvent',
      id: 'f-a',
      at: Date.parse(at),
      fieldName: null,
      eventType: 'update',
      action: null,
      oldValue: null,
      newValue: null,
      actorId: null,
      changeSetId: null,
      changes: null,
    },
    {
      kind: 'message',
      id: 'm-b',
      at: Date.parse(at),
      type: 'comment',
      body: '',
      authorUid: null,
    },
  ]);
});

test('mergeCommentsTimeline: accepts Date and numeric timestamps', () => {
  const at = new Date('2024-06-01T00:00:00.000Z');
  const entries = mergeCommentsTimeline(
    [{ Id: 'm1', Body: 'hi', AuthorUid: 'u1', CreatedAt: at.getTime() }],
    [{ Id: 'f1', Type: 'create', CreatedAt: at }]
  );
  expect(entries).toHaveLength(2);
  expect(entries.every(entry => entry.at === at.getTime())).toBe(true);
  expect(entries.find(entry => entry.kind === 'message')).toMatchObject({ authorUid: 'u1' });
});

test('mergeCommentsTimeline: tie-breaks equal timestamps by kind and id', () => {
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [
      { Id: 'm-b', Body: 'b', CreatedAt: at },
      { Id: 'm-a', Body: 'a', CreatedAt: at },
    ],
    []
  );
  expect(entries.map(entry => entry.id)).toEqual(['m-a', 'm-b']);
});

test('mergeCommentsTimeline: keeps jsonobject envelopes with id keys as JSON', () => {
  const entries = mergeCommentsTimeline(
    [],
    [
      {
        Id: 'f1',
        FieldName: 'Payload',
        Type: 'update',
        OldValue: { t: 'jsonobject', v: { id: 'item-1', status: 'draft' } },
        NewValue: { t: 'jsonobject', v: { id: 'item-1', status: 'open' } },
        CreatedAt: '2024-01-01T00:00:00.000Z',
      },
      {
        Id: 'f2',
        FieldName: 'CompanyId',
        Type: 'update',
        OldValue: { t: 'ManyToOneId', v: { id: 'co1' } },
        NewValue: { t: 'ManyToOneId', v: { id: '' } },
        CreatedAt: '2024-01-01T01:00:00.000Z',
      },
      {
        Id: 'f3',
        FieldName: 'Note',
        Type: 'update',
        OldValue: 'plain-old' as any,
        NewValue: 42 as any,
        CreatedAt: '2024-01-01T02:00:00.000Z',
      },
    ]
  );
  expect(entries[0]).toMatchObject({
    oldValue: '{"id":"item-1","status":"draft"}',
    newValue: '{"id":"item-1","status":"open"}',
  });
  expect(entries[1]).toMatchObject({ oldValue: 'co1', newValue: null });
  expect(entries[2]).toMatchObject({ oldValue: 'plain-old', newValue: '42' });
});

test('mergeCommentsTimeline: normalizes actor and field metadata on record-event rows', () => {
  const entries = mergeCommentsTimeline(
    [],
    [
      {
        Id: 'f1',
        FieldName: '  ',
        Type: '  ',
        OldValue: { t: 'varchar', v: 'A' },
        NewValue: { t: 'varchar', v: 'B' },
        ActorId: ' actor ',
        CreatedAt: '2024-01-01T00:00:00.000Z',
      },
    ]
  );
  expect(entries[0]).toMatchObject({
    fieldName: null,
    eventType: 'update',
    actorId: 'actor',
  });
});

test('mergeCommentsTimeline: accepts null timelines and defaults blank types', () => {
  expect(mergeCommentsTimeline(null, null)).toEqual([]);
  expect(mergeCommentsTimeline(undefined, undefined)).toEqual([]);
  const at = '2024-01-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [null as any, { Id: 'm1', Body: 'x', CreatedAt: at }],
    [null as any, { Id: 'f1', CreatedAt: at } as any, { Id: 'f2', Type: undefined as any, FieldName: 'Name', CreatedAt: at }]
  );
  expect(entries.some(entry => entry.kind === 'recordEvent' && entry.id === 'f1')).toBe(true);
  expect(
    entries.some(entry => entry.kind === 'recordEvent' && entry.id === 'f2' && entry.eventType === 'update')
  ).toBe(true);
  expect(entries.some(entry => entry.kind === 'message' && entry.id === 'm1')).toBe(true);
});

test('mergeCommentsTimeline: orders same-timestamp record events before messages in either compare direction', () => {
  const at = '2024-03-01T00:00:00.000Z';
  const entries = mergeCommentsTimeline(
    [
      { Id: 'm-z', Body: 'z', CreatedAt: at },
      { Id: 'm-a', Body: 'a', CreatedAt: at },
    ],
    [
      { Id: 'f-z', Type: 'create', CreatedAt: at },
      { Id: 'f-a', Type: 'create', CreatedAt: at },
    ]
  );
  expect(entries.map(entry => `${entry.kind}:${entry.id}`)).toEqual([
    'recordEvent:f-a',
    'recordEvent:f-z',
    'message:m-a',
    'message:m-z',
  ]);

  const recordEvent = entries[0]!;
  const message = entries[2]!;
  expect(compareCommentsTimelineEntries(recordEvent, message)).toBeLessThan(0);
  expect(compareCommentsTimelineEntries(message, recordEvent)).toBeGreaterThan(0);
  expect(compareCommentsTimelineEntries(message, { ...message, at: message.at + 1 })).toBeLessThan(0);
  expect(compareCommentsTimelineEntries(message, { ...message, id: 'm-b' })).toBeLessThan(0);
});

test('mergeCommentsTimeline: rejects non-finite numeric timestamps', () => {
  expect(parseCommentsTimestamp(Number.POSITIVE_INFINITY)).toBeNull();
  expect(parseCommentsTimestamp(undefined)).toBeNull();
});
