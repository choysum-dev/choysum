// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  formatChoyRelativeTime,
  formatChoyUtcIso,
  formatRecordEventSummary,
  formatTrackedDisplay,
  listRecordEventChanges,
  resolveChoyCommentsAuthorLabel,
  resolveChoyCommentsInitials,
} from './commentsHelpers';

const labels = {
  created: 'Record created',
  unlinked: 'Record removed',
  changed: (field: string, oldValue: string, newValue: string) => `${field}:${oldValue}->${newValue}`,
  action: (name: string) => `Action:${name}`,
  fieldFallback: 'Field',
};

function event(partial: Record<string, unknown>) {
  return {
    kind: 'recordEvent' as const,
    id: '1',
    at: 1,
    fieldName: null,
    eventType: 'update',
    action: null,
    oldValue: null,
    newValue: null,
    actorId: null,
    changeSetId: null,
    changes: null,
    ...partial,
  };
}

test('formatRecordEventSummary formats create, unlink, update, and action types', () => {
  expect(formatRecordEventSummary(event({ eventType: ' create ' }), labels)).toBe('Record created');
  expect(formatRecordEventSummary(event({ eventType: 'unlink' }), labels)).toBe('Record removed');
  expect(
    formatRecordEventSummary(event({ fieldName: 'Name', eventType: 'update', oldValue: 'A', newValue: 'B' }), labels),
  ).toBe('Name:A->B');
  expect(formatRecordEventSummary(event({ eventType: 'action', action: 'confirm' }), labels)).toBe('Action:confirm');
  expect(formatRecordEventSummary(event({ eventType: 'action', action: '' }), labels)).toBe('Action:action');
});

test('formatRecordEventSummary normalizes empty values', () => {
  expect(
    formatRecordEventSummary(event({ fieldName: 'Name', eventType: 'update', oldValue: '', newValue: null }), labels),
  ).toBe('Name:->');
  expect(formatRecordEventSummary(event({ fieldName: null, oldValue: 'A', newValue: 'B' }), labels)).toBe('Field:A->B');
  expect(
    formatRecordEventSummary(event({ fieldName: 'Status', eventType: undefined, oldValue: 'open', newValue: '' }), labels),
  ).toBe('Status:open->');
  expect(
    formatRecordEventSummary(event({ fieldName: '', eventType: null, oldValue: null, newValue: 'done' }), labels),
  ).toBe('Field:->done');
  expect(
    formatRecordEventSummary(event({ fieldName: null, oldValue: 'A', newValue: 'B' }), { ...labels, fieldFallback: '字段' }),
  ).toBe('字段:A->B');
});

test('formatTrackedDisplay covers selection/boolean/number/translate edge cases', () => {
  expect(formatTrackedDisplay({ t: 'selection', v: '  ' })).toBeNull();
  expect(
    formatTrackedDisplay(
      { t: 'selection', v: 'draft' },
      {
        fieldName: 'State',
        selectionLabelsByField: new Map([['Other', new Map([['draft', 'Nope']])]]),
        selectionLabels: new Map([['draft', 'Draft']]),
      },
    ),
  ).toBe('Draft');
  expect(
    formatTrackedDisplay(
      { t: 'selection', v: 'x' },
      { selectionLabels: { x: '  ' } },
    ),
  ).toBe('x');
  expect(formatTrackedDisplay({ t: 'boolean', v: '1' })).toBe('True');
  expect(formatTrackedDisplay({ t: 'boolean', v: 0 }, { booleanFalseLabel: 'No' })).toBe('No');
  expect(formatTrackedDisplay({ t: 'float', v: 1.5 })).toBe('1.5');
  expect(formatTrackedDisplay({ t: 'bigint', v: 9.8 })).toBe('9');
  expect(formatTrackedDisplay({ t: 'integer', v: '42' })).toBe('42');
  expect(formatTrackedDisplay({ t: 'jsonobject', v: 'raw' })).toBe('raw');
  expect(
    formatTrackedDisplay({ t: 'varchar', v: { n: 1, nested: { a: 1 } } }, { lang: 'zh_CN' }),
  ).toBe('{"n":1,"nested":{"a":1}}');
  expect(
    formatTrackedDisplay({ t: 'varchar', v: { zh_CN: '  ', en_US: 'Hi' } }, { lang: 'zh_CN' }),
  ).toBe('Hi');
});

test('formatTrackedDisplay unwraps envelopes and relation ids', () => {
  expect(formatTrackedDisplay(null)).toBeNull();
  expect(formatTrackedDisplay({ t: 'varchar', v: 'A' })).toBe('A');
  expect(formatTrackedDisplay({ t: 'ManyToOneId', v: { id: 'co1' } })).toBe('co1');
  expect(formatTrackedDisplay({ t: 'ManyToOne', v: { id: '' } })).toBeNull();
  expect(formatTrackedDisplay({ t: 'jsonobject', v: { a: 1 } })).toBe('{"a":1}');
  // jsonobject values with an id key must keep full JSON, not the relation shortcut.
  expect(formatTrackedDisplay({ t: 'jsonobject', v: { id: 'item-1', status: 'open' } })).toBe(
    '{"id":"item-1","status":"open"}',
  );
  expect(formatTrackedDisplay({ t: 'varchar', v: null })).toBeNull();
  expect(formatTrackedDisplay('plain')).toBe('plain');
  expect(formatTrackedDisplay('')).toBe('');
  expect(formatTrackedDisplay({ t: 'boolean', v: true })).toBe('True');
  expect(formatTrackedDisplay({ t: 'boolean', v: false })).toBe('False');
  expect(
    formatTrackedDisplay(
      { t: 'selection', v: 'open' },
      { selectionLabels: { open: 'Open' } },
    ),
  ).toBe('Open');
  expect(
    formatTrackedDisplay(
      { t: 'selection', v: 'draft' },
      {
        fieldName: 'State',
        selectionLabels: { draft: 'Wrong' },
        selectionLabelsByField: new Map([['State', new Map([['draft', 'Draft']])]]),
      },
    ),
  ).toBe('Draft');
  expect(
    formatTrackedDisplay(
      { t: 'boolean', v: true },
      { booleanTrueLabel: 'Yes', booleanFalseLabel: 'No' },
    ),
  ).toBe('Yes');
  expect(formatTrackedDisplay({ t: 'integer', v: 48 })).toBe('48');
  expect(
    formatTrackedDisplay(
      { t: 'varchar', v: { en_US: 'Hello', zh_CN: '你好' } },
      { lang: 'zh_CN' },
    ),
  ).toBe('你好');
  expect(
    formatTrackedDisplay(
      { t: 'ManyToOneId', v: { id: 'co1' } },
      { relationLabels: { co1: 'Acme' } },
    ),
  ).toBe('Acme');
  expect(
    formatTrackedDisplay(
      { t: 'ManyToManyIds', v: ['co1', 'co2'] },
      { relationLabels: { co1: 'Acme', co2: 'Beta' } },
    ),
  ).toBe('Acme, Beta');
  expect(formatTrackedDisplay({ t: 'ManyToManyIds', v: [] })).toBeNull();
  expect(formatTrackedDisplay({ t: 'ManyToManyIds', v: ['  ', 'co1'] }, { relationLabels: { co1: 'Acme' } })).toBe(
    'Acme',
  );
});

test('formatRecordEventSummary folds multi-field ChangeSet lines', () => {
  expect(
    formatRecordEventSummary(
      {
        kind: 'recordEvent',
        id: 'changeset:cs1',
        at: 1,
        fieldName: null,
        eventType: 'update',
        action: null,
        oldValue: null,
        newValue: null,
        actorId: 'u1',
        changeSetId: 'cs1',
        changes: [
          { fieldName: 'Name', oldValue: 'A', newValue: 'B' },
          { fieldName: 'Code', oldValue: 'x', newValue: 'y' },
        ],
      },
      labels,
      field => (field === 'Name' ? '名称' : field),
    ),
  ).toBe('名称:A->B\nCode:x->y');
});

test('resolveChoyCommentsAuthorLabel uses cached user labels', () => {
  expect(
    resolveChoyCommentsAuthorLabel('usr_other', {
      currentUserId: 'usr_1',
      userLabels: { usr_other: 'Bob' },
    }),
  ).toBe('Bob');
});

test('formatChoyUtcIso formats finite timestamps in the given zone', () => {
  expect(formatChoyUtcIso(Date.parse('2024-01-02T03:04:00.000Z'), 'UTC')).toBe('2024-01-02 03:04');
  expect(formatChoyUtcIso(Date.parse('2024-01-02T03:04:00.000Z'), 'Asia/Shanghai')).toBe(
    '2024-01-02 11:04',
  );
  expect(formatChoyUtcIso(Date.parse('0099-01-01T00:00:00.000Z'), 'UTC')).toBe('0099-01-01 00:00');
  expect(formatChoyUtcIso(Date.UTC(-1, 0, 1, 0, 0), 'UTC')).toBe('-0001-01-01 00:00');
  expect(formatChoyUtcIso(null)).toBe('');
  expect(formatChoyUtcIso(Number.NaN)).toBe('');
});

test('formatChoyRelativeTime covers just now, minutes ago, same-day clock, and absolute', () => {
  const now = Date.parse('2024-01-02T12:00:00.000Z');
  expect(formatChoyRelativeTime(null)).toEqual({ relative: '', absolute: '' });
  expect(
    formatChoyRelativeTime(now - 15_000, {
      now,
      tz: 'UTC',
      labels: { justNow: '刚刚' },
    }),
  ).toEqual({ relative: '刚刚', absolute: '2024-01-02 11:59' });
  expect(
    formatChoyRelativeTime(now - 5 * 60_000, {
      now,
      tz: 'UTC',
      labels: { minutesAgo: n => `${n}m` },
    }),
  ).toEqual({ relative: '5m', absolute: '2024-01-02 11:55' });
  expect(
    formatChoyRelativeTime(now - 3 * 3_600_000, { now, tz: 'UTC' }),
  ).toEqual({ relative: '09:00', absolute: '2024-01-02 09:00' });
  expect(
    formatChoyRelativeTime(now - 48 * 3_600_000, { now, tz: 'UTC' }),
  ).toEqual({ relative: '2023-12-31 12:00', absolute: '2023-12-31 12:00' });
  expect(formatChoyRelativeTime(now + 60_000, { now, tz: 'UTC' }).relative).toBe(
    '2024-01-02 12:01',
  );
  expect(formatChoyRelativeTime(now, { now: Number.NaN, tz: 'UTC' }).relative).toBe(
    '2024-01-02 12:00',
  );
});

test('formatRecordEvent listRecordEventChanges resolves field labels for single and folded rows', () => {
  expect(
    listRecordEventChanges(
      event({ fieldName: 'Name', oldValue: 'A', newValue: 'B' }),
      'Field',
      name => (name === 'Name' ? '名称' : name),
    ),
  ).toEqual([{ field: '名称', oldValue: 'A', newValue: 'B' }]);
  expect(
    listRecordEventChanges(
      event({ fieldName: 'Name', oldValue: null, newValue: null }),
      'Field',
      () => '  ',
    ),
  ).toEqual([{ field: 'Name', oldValue: '', newValue: '' }]);
  expect(
    listRecordEventChanges({
      kind: 'recordEvent',
      id: 'changeset:cs1',
      at: 1,
      fieldName: null,
      eventType: 'update',
      action: null,
      oldValue: null,
      newValue: null,
      actorId: null,
      changeSetId: 'cs1',
      changes: [
        { fieldName: 'Name', oldValue: 'A', newValue: 'B' },
        { fieldName: null, oldValue: 'x', newValue: 'y' },
      ],
    }),
  ).toEqual([
    { field: 'Name', oldValue: 'A', newValue: 'B' },
    { field: 'Field', oldValue: 'x', newValue: 'y' },
  ]);
});

test('resolveChoyCommentsAuthorLabel maps system / self name / other', () => {
  expect(resolveChoyCommentsAuthorLabel(null)).toBe('System');
  expect(
    resolveChoyCommentsAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      currentUserName: 'Ada',
    }),
  ).toBe('Ada');
  expect(
    resolveChoyCommentsAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      currentUserName: '',
    }),
  ).toBe('usr_1');
  expect(
    resolveChoyCommentsAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      currentUserName: '',
      userLabels: { usr_1: 'Ada From Cache' },
    }),
  ).toBe('Ada From Cache');
  expect(
    resolveChoyCommentsAuthorLabel('usr_other', {
      currentUserId: 'usr_1',
    }),
  ).toBe('usr_other');
  expect(resolveChoyCommentsAuthorLabel(null, { systemLabel: 'No author' })).toBe('No author');
});

test('resolveChoyCommentsInitials matches sidebar: ASCII pair, else first grapheme', () => {
  expect(resolveChoyCommentsInitials('')).toBe('?');
  expect(resolveChoyCommentsInitials('   ')).toBe('?');
  expect(resolveChoyCommentsInitials('Ada Lovelace')).toBe('AL');
  expect(resolveChoyCommentsInitials('Bob')).toBe('B');
  expect(resolveChoyCommentsInitials('系统')).toBe('系');
  expect(resolveChoyCommentsInitials('admin')).toBe('A');
  expect(resolveChoyCommentsInitials('A 😀')).toBe('A');
});
