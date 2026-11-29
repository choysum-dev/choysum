// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { formatChoyUtcIso, formatRecordEventSummary, formatTrackedDisplay, resolveChoyChatterAuthorLabel, resolveChoyChatterInitials } from './chatterHelpers';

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

test('formatTrackedDisplay unwraps envelopes and relation ids', () => {
  expect(formatTrackedDisplay(null)).toBeNull();
  expect(formatTrackedDisplay({ t: 'varchar', v: 'A' })).toBe('A');
  expect(formatTrackedDisplay({ t: 'ManyToOneRef', v: { id: 'co1' } })).toBe('co1');
  expect(formatTrackedDisplay({ t: 'ManyToOne', v: { id: '' } })).toBeNull();
  expect(formatTrackedDisplay({ t: 'jsonobject', v: { a: 1 } })).toBe('{"a":1}');
  // jsonobject values with an id key must keep full JSON, not the relation shortcut.
  expect(formatTrackedDisplay({ t: 'jsonobject', v: { id: 'item-1', status: 'open' } })).toBe(
    '{"id":"item-1","status":"open"}',
  );
  expect(formatTrackedDisplay({ t: 'varchar', v: null })).toBeNull();
  expect(formatTrackedDisplay('plain')).toBe('plain');
  expect(formatTrackedDisplay('')).toBe('');
});

test('formatChoyUtcIso formats finite UTC timestamps', () => {
  expect(formatChoyUtcIso(Date.parse('2024-01-02T03:04:00.000Z'))).toBe('2024-01-02 03:04');
  expect(formatChoyUtcIso(Date.parse('0099-01-01T00:00:00.000Z'))).toBe('0099-01-01 00:00');
  expect(formatChoyUtcIso(Date.UTC(-1, 0, 1, 0, 0))).toBe('-0001-01-01 00:00');
  expect(formatChoyUtcIso(null)).toBe('');
  expect(formatChoyUtcIso(Number.NaN)).toBe('');
});

test('resolveChoyChatterAuthorLabel maps system / you / other', () => {
  expect(resolveChoyChatterAuthorLabel(null)).toBe('System');
  expect(
    resolveChoyChatterAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      currentUserName: 'Ada',
    }),
  ).toBe('Ada');
  expect(
    resolveChoyChatterAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      currentUserName: '',
    }),
  ).toBe('You');
  expect(
    resolveChoyChatterAuthorLabel('usr_other', {
      currentUserId: 'usr_1',
    }),
  ).toBe('usr_other');
  expect(resolveChoyChatterAuthorLabel(null, { systemLabel: 'No author' })).toBe('No author');
  expect(
    resolveChoyChatterAuthorLabel('usr_1', {
      currentUserId: 'usr_1',
      youLabel: 'Me',
    }),
  ).toBe('Me');
});

test('resolveChoyChatterInitials uses two letters, blank fallback, and expansion-safe first chars', () => {
  expect(resolveChoyChatterInitials('')).toBe('?');
  expect(resolveChoyChatterInitials('   ')).toBe('?');
  expect(resolveChoyChatterInitials('Ada Lovelace')).toBe('AL');
  expect(resolveChoyChatterInitials('Bob')).toBe('BO');
  expect(resolveChoyChatterInitials('ß Alice')).toBe('SA');
  expect(resolveChoyChatterInitials('A 😀')).toBe('A😀');
});
