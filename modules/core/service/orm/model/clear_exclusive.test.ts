// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { clearExclusive } from './clear_exclusive';

test('clearExclusive nulls listed keys only', () => {
  const row = { MetaServiceId: 'svc', MetaModelId: 'mdl', Allow: true };
  clearExclusive(row, ['MetaServiceId', 'MetaModelId']);
  expect(row.MetaServiceId).toBeNull();
  expect(row.MetaModelId).toBeNull();
  expect(row.Allow).toBe(true);
});

test('clearExclusive accepts empty key list', () => {
  const row = { Id: 'x' };
  clearExclusive(row, []);
  expect(row.Id).toBe('x');
});
