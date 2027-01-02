// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  activeRowFields,
  activeRowMatchesId,
  activeRowOverrideFields,
  isActiveValue,
  mergeActiveFormFields,
  resolveActiveCurrentRow,
  selectedActiveIds,
  shouldPreferBrowseReloadAfterActiveAction,
  unwrapActiveListRecord,
} from './active_state_helpers';

test('active_state_helpers: unwraps rows and matches ids', () => {
  expect(activeRowFields(null)).toBeNull();
  expect(activeRowFields({ payload: { Id: 'u1' } })).toEqual({ Id: 'u1' });
  expect(activeRowFields({ raw: { Id: 'u2' } })).toEqual({ Id: 'u2' });
  expect(activeRowMatchesId(null, 'u1')).toBe(false);
  expect(activeRowMatchesId({ key: 'u1' }, 'u1')).toBe(true);
  expect(activeRowMatchesId({ payload: { Id: 'u1' } }, 'u1')).toBe(true);
  expect(unwrapActiveListRecord({ record: { Id: 'u3', IsActive: false } })).toEqual({
    Id: 'u3',
    IsActive: false,
  });
  expect(unwrapActiveListRecord('x')).toBeNull();
});

test('active_state_helpers: resolve, override, merge, and browse reload', () => {
  expect(
    resolveActiveCurrentRow({
      recordId: 'u1',
      records: { u1: { payload: { Id: 'u1', IsActive: false } } },
    }),
  ).toEqual({ Id: 'u1', IsActive: false });
  expect(
    resolveActiveCurrentRow({
      recordId: 'u1',
      records: {},
      rows: [{ key: 'u1', payload: { Id: 'u1', IsActive: true } }],
    }),
  ).toEqual({ Id: 'u1', IsActive: true });
  expect(activeRowOverrideFields({ id: 'u1', fields: { IsActive: false } }, 'u1')).toEqual({ IsActive: false });
  expect(
    mergeActiveFormFields({
      recordId: 'u1',
      fromStore: { Id: 'u1', IsActive: true },
      formData: { Id: 'u1', IsActive: undefined },
    }),
  ).toEqual({ Id: 'u1', IsActive: true });
  expect(shouldPreferBrowseReloadAfterActiveAction('edit')).toBe(true);
  expect(isActiveValue(undefined)).toBe(true);
  expect(isActiveValue(false)).toBe(false);
});

test('active_state_helpers: selected ids split by active flag', () => {
  expect(selectedActiveIds(null, true)).toEqual([]);
  expect(
    selectedActiveIds(
      [
        { Id: 'on', IsActive: true },
        { record: { Id: 'off', IsActive: false } },
        { key: 'missing' },
        { Id: 'on', IsActive: true },
        null,
      ],
      true,
    ),
  ).toEqual(['on', 'missing']);
  expect(
    selectedActiveIds(
      [{ Id: 'on', IsActive: true }, { record: { payload: { Id: 'off', IsActive: false } } }],
      false,
    ),
  ).toEqual(['off']);
});
