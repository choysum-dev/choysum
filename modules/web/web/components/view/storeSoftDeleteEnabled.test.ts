// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { storeSoftDeleteEnabled } from './storeSoftDeleteEnabled';

test('storeSoftDeleteEnabled defaults on unless metadata opts out', () => {
  expect(storeSoftDeleteEnabled(null)).toBe(true);
  expect(storeSoftDeleteEnabled({})).toBe(true);
  expect(storeSoftDeleteEnabled({ metadata: {} })).toBe(true);
  expect(storeSoftDeleteEnabled({ metadata: { softDelete: true } })).toBe(true);
  expect(storeSoftDeleteEnabled({ metadata: { softDelete: false } })).toBe(false);
});
