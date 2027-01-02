// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  companyRowFields,
  companyRowMatchesId,
  companyRowOverrideFields,
  isCompanyActiveValue,
  mergeCompanyFormFields,
  resolveCompanyCurrentRow,
  selectedCompanyIdsForActive,
} from './companyFormHelpers';

test('companyFormHelpers: unwraps RecordRow payload and matches id', () => {
  expect(companyRowFields({ payload: { Id: 'c1', IsActive: false } })).toEqual({ Id: 'c1', IsActive: false });
  expect(
    resolveCompanyCurrentRow({
      recordId: 'c1',
      records: { c1: { kind: 'record', key: 'c1', payload: { Id: 'c1', IsActive: false } } },
    }),
  ).toEqual({ Id: 'c1', IsActive: false });
});

test('companyFormHelpers: override and merge stay scoped to the current record', () => {
  expect(companyRowOverrideFields({ id: 'c1', fields: { IsActive: false } }, 'c1')).toEqual({ IsActive: false });
  expect(companyRowOverrideFields({ id: 'c1', fields: { IsActive: false } }, 'c2')).toBeNull();
  expect(
    mergeCompanyFormFields({
      recordId: 'c1',
      fromStore: { Id: 'c1', IsActive: true },
      formData: { Id: 'c1', IsActive: false },
    }),
  ).toEqual({ Id: 'c1', IsActive: false });
  expect(
    mergeCompanyFormFields({
      recordId: 'c1',
      fromStore: { Id: 'c1', IsActive: true },
      formData: { Id: 'c2', IsActive: false },
    }),
  ).toEqual({ Id: 'c1', IsActive: true });
  expect(
    mergeCompanyFormFields({
      recordId: 'c1',
      fromStore: { Id: 'c1', IsActive: true },
      formData: { Id: 'c1', Name: 'Main', IsActive: undefined },
    }),
  ).toEqual({ Id: 'c1', Name: 'Main', IsActive: true });
});

test('companyFormHelpers: missing IsActive counts as active', () => {
  expect(isCompanyActiveValue(undefined)).toBe(true);
  expect(isCompanyActiveValue(true)).toBe(true);
  expect(isCompanyActiveValue(false)).toBe(false);
});

test('companyFormHelpers: selected ids split by active flag', () => {
  const selected = [
    { Id: 'c-on', IsActive: true },
    { payload: { Id: 'c-off', IsActive: false } },
    { record: { Id: 'c-missing' } },
    { Id: 'c-on', IsActive: true },
  ];
  expect(selectedCompanyIdsForActive(selected, true)).toEqual(['c-on', 'c-missing']);
  expect(selectedCompanyIdsForActive(selected, false)).toEqual(['c-off']);
});

test('companyFormHelpers: row match uses RecordRow key or payload Id', () => {
  expect(companyRowMatchesId(null, 'c1')).toBe(false);
  expect(companyRowMatchesId({ key: 'c1' }, 'c1')).toBe(true);
  expect(companyRowMatchesId({ payload: { Id: 'c1' } }, 'c1')).toBe(true);
  expect(companyRowMatchesId({ Id: 'other' }, 'c1')).toBe(false);
});
