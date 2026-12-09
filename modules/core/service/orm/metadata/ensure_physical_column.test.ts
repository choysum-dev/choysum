// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ensurePhysicalColumn } from './ensure_physical_column';

test('ensurePhysicalColumn leaves existing column untouched', () => {
  const field = {
    type: 'decimal',
    column: { scale: 4 },
    storageHints: { scale: 2, precision: 12 },
  } as any;
  expect(ensurePhysicalColumn(field)).toBe(field);
});

test('ensurePhysicalColumn rebuilds size/precision/scale from storageHints', () => {
  const field = {
    type: 'decimal',
    storageHints: { size: 64, precision: 12, scale: 2, required: true, indexed: true },
  } as any;
  expect(ensurePhysicalColumn(field).column).toEqual({
    notNull: true,
    index: true,
    size: 64,
    precision: 12,
    scale: 2,
  });
});

test('ensurePhysicalColumn skips size for translate / companyDependent maps', () => {
  expect(
    ensurePhysicalColumn({
      type: 'varchar',
      translate: true,
      storageHints: { size: 100 },
    } as any).column
  ).toEqual({});
  expect(
    ensurePhysicalColumn({
      type: 'varchar',
      companyDependent: true,
      storageHints: { size: 100 },
    } as any).column
  ).toEqual({});
});
