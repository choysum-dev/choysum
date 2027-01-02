// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { catalogActiveOnlyDefaultFilter } from './catalogSearchDefaults';

test('catalogActiveOnlyDefaultFilter is an unselected IsActive preset', () => {
  const filter = catalogActiveOnlyDefaultFilter();
  expect(filter.name).toBe('Active only');
  expect(filter.query).toEqual(['IsActive', '=', true]);
  expect(filter.selected).toBe(false);
});
