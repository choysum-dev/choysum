// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  currencyRowFields,
  currencyRowMatchesId,
  currencyRowOverrideFields,
  isCurrencyActiveValue,
  mergeCurrencyFormFields,
  resolveCurrencyCurrentRow,
  selectedCurrencyIdsForActive,
} from './currencyFormHelpers';

test('currencyFormHelpers: unwraps RecordRow payload and matches id', () => {
  expect(currencyRowFields({ payload: { Id: 'cur-1', IsActive: false } })).toEqual({ Id: 'cur-1', IsActive: false });
  expect(
    resolveCurrencyCurrentRow({
      recordId: 'cur-1',
      records: { 'cur-1': { kind: 'record', key: 'cur-1', payload: { Id: 'cur-1', IsActive: false } } },
    }),
  ).toEqual({ Id: 'cur-1', IsActive: false });
});

test('currencyFormHelpers: override and merge stay scoped to the current record', () => {
  expect(currencyRowOverrideFields({ id: 'cur-1', fields: { IsActive: false } }, 'cur-1')).toEqual({ IsActive: false });
  expect(currencyRowOverrideFields({ id: 'cur-1', fields: { IsActive: false } }, 'cur-2')).toBeNull();
  expect(
    mergeCurrencyFormFields({
      recordId: 'cur-1',
      fromStore: { Id: 'cur-1', IsActive: true },
      formData: { Id: 'cur-1', IsActive: false },
    }),
  ).toEqual({ Id: 'cur-1', IsActive: false });
  expect(
    mergeCurrencyFormFields({
      recordId: 'cur-1',
      fromStore: { Id: 'cur-1', IsActive: true },
      formData: { Id: 'cur-2', IsActive: false },
    }),
  ).toEqual({ Id: 'cur-1', IsActive: true });
  expect(
    mergeCurrencyFormFields({
      recordId: 'cur-1',
      fromStore: { Id: 'cur-1', IsActive: true },
      formData: { Id: 'cur-1', Name: 'Yuan', IsActive: undefined },
    }),
  ).toEqual({ Id: 'cur-1', Name: 'Yuan', IsActive: true });
});

test('currencyFormHelpers: missing IsActive counts as active', () => {
  expect(isCurrencyActiveValue(undefined)).toBe(true);
  expect(isCurrencyActiveValue(true)).toBe(true);
  expect(isCurrencyActiveValue(false)).toBe(false);
});

test('currencyFormHelpers: selected ids split by active flag', () => {
  const selected = [
    { Id: 'cur-on', IsActive: true },
    { payload: { Id: 'cur-off', IsActive: false } },
    { Id: 'cur-missing' },
    { Id: 'cur-on', IsActive: true },
  ];
  expect(selectedCurrencyIdsForActive(selected, true)).toEqual(['cur-on', 'cur-missing']);
  expect(selectedCurrencyIdsForActive(selected, false)).toEqual(['cur-off']);
});

test('currencyFormHelpers: row match uses RecordRow key or payload Id', () => {
  expect(currencyRowMatchesId(null, 'cur-1')).toBe(false);
  expect(currencyRowMatchesId({ key: 'cur-1' }, 'cur-1')).toBe(true);
  expect(currencyRowMatchesId({ payload: { Id: 'cur-1' } }, 'cur-1')).toBe(true);
});
