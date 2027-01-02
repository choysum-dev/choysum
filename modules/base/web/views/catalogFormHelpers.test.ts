// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  catalogRowFields,
  isCatalogActiveValue,
  mergeCatalogFormFields,
  selectedCatalogIdsForActive,
} from './catalogFormHelpers';

test('catalogFormHelpers: unwraps payload and treats missing IsActive as active', () => {
  expect(catalogRowFields({ payload: { Id: 'b1', IsActive: false } })).toEqual({ Id: 'b1', IsActive: false });
  expect(isCatalogActiveValue(undefined)).toBe(true);
  expect(isCatalogActiveValue(false)).toBe(false);
});

test('catalogFormHelpers: merge keeps store IsActive when the draft omits it', () => {
  expect(
    mergeCatalogFormFields({
      recordId: 'b1',
      fromStore: { Id: 'b1', IsActive: true },
      formData: { Id: 'b1', Name: 'Bank', IsActive: undefined },
    }),
  ).toEqual({ Id: 'b1', Name: 'Bank', IsActive: true });
});

test('catalogFormHelpers: selected Ids split by active flag', () => {
  expect(
    selectedCatalogIdsForActive(
      [{ Id: 'on', IsActive: true }, { payload: { Id: 'off', IsActive: false } }, { Id: 'on', IsActive: true }],
      true,
    ),
  ).toEqual(['on']);
  expect(
    selectedCatalogIdsForActive(
      [{ Id: 'on', IsActive: true }, { payload: { Id: 'off', IsActive: false } }],
      false,
    ),
  ).toEqual(['off']);
});
