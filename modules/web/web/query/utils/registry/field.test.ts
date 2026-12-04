// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearFieldsByStore,
  collapseExportDefaultPaths,
  exportFieldSelection,
  exportPrimaryFieldSelection,
  pathsToFieldSelection,
  registerFieldPath,
  unregisterFieldPath,
} from './field';

test('exportFieldSelection keeps bare CurrencyId when nested currency companions are registered', () => {
  const storeId = 'sandbox.SandboxRecord:currency-sel';
  clearFieldsByStore(storeId);

  // Monetary field registers CurrencyId + CurrencyId.DecimalDigits / DisplayName / …
  // ManyToOneRef field also registers CurrencyId and CurrencyId.DisplayName.
  for (const path of [
    'CurrencyId',
    'CurrencyId.DisplayName',
    'CurrencyId.DecimalDigits',
    'CurrencyId.Symbol',
    'CurrencyId.Code',
    'Amount',
  ]) {
    registerFieldPath(storeId, path);
  }

  const paths = exportFieldSelection(storeId).filter(p => p !== 'Id').sort();
  expect(paths).toEqual(
    [
      'Amount',
      'CurrencyId',
      'CurrencyId.Code',
      'CurrencyId.DecimalDigits',
      'CurrencyId.DisplayName',
      'CurrencyId.Symbol',
    ].sort()
  );

  const sel = pathsToFieldSelection(paths)!;
  expect(sel).toContain('CurrencyId');
  expect(sel).toContain('Amount');
  expect(sel.some(x => x && typeof x === 'object' && 'CurrencyId' in (x as object))).toBe(true);

  clearFieldsByStore(storeId);
});

test('exportFieldSelection unregister of nested path does not drop bare parent registration', () => {
  const storeId = 'sandbox.SandboxRecord:currency-unreg';
  clearFieldsByStore(storeId);

  registerFieldPath(storeId, 'CurrencyId');
  registerFieldPath(storeId, 'CurrencyId.DisplayName');
  unregisterFieldPath(storeId, 'CurrencyId.DisplayName');

  expect(exportFieldSelection(storeId).filter(p => p !== 'Id')).toEqual(['CurrencyId']);

  clearFieldsByStore(storeId);
});

test('exportPrimaryFieldSelection keeps list column order and skips companions', () => {
  const storeId = 'base.Company:export-order';
  clearFieldsByStore(storeId);

  // Companion registers first (Many2One setup), then list columns mount in view order.
  registerFieldPath(storeId, 'ParentId.DisplayName', { companion: true });
  registerFieldPath(storeId, 'Name');
  registerFieldPath(storeId, 'Code');
  registerFieldPath(storeId, 'ParentId.Name');
  registerFieldPath(storeId, 'ParentId');
  registerFieldPath(storeId, 'CreatedAt');
  registerFieldPath(storeId, 'UpdatedAt');

  expect(exportPrimaryFieldSelection(storeId)).toEqual([
    'Name',
    'Code',
    'ParentId.Name',
    'ParentId',
    'CreatedAt',
    'UpdatedAt',
  ]);
  expect(collapseExportDefaultPaths(exportPrimaryFieldSelection(storeId))).toEqual([
    'Name',
    'Code',
    'ParentId',
    'CreatedAt',
    'UpdatedAt',
  ]);

  clearFieldsByStore(storeId);
});

test('registerFieldPath companion does not add to primary order', () => {
  const storeId = 'demo.OnlyCompanion';
  clearFieldsByStore(storeId);
  registerFieldPath(storeId, 'PartnerId.DisplayName', { companion: true });
  expect(exportFieldSelection(storeId)).toContain('PartnerId.DisplayName');
  expect(exportPrimaryFieldSelection(storeId)).toEqual([]);
  clearFieldsByStore(storeId);
});

test('collapseExportDefaultPaths prefers bare root segment when nested paths exist', () => {
  expect(collapseExportDefaultPaths(['ParentId.Name', 'ParentId', 'Code'])).toEqual(['ParentId', 'Code']);
});

test('collapseExportDefaultPaths picks shortest nested path when bare root is absent', () => {
  // Same length → localeCompare; Code sorts before Name.
  expect(collapseExportDefaultPaths(['ParentId.Name', 'ParentId.Code', 'Email'])).toEqual([
    'ParentId.Code',
    'Email',
  ]);
});
