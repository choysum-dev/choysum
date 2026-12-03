// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { clearFieldsByStore, registerFieldPath } from './field';
import { awaitFieldSelection, hasFieldSelection } from './fieldReady';

test('hasFieldSelection: true after clearFieldsByStore seeds injected Id', () => {
  const storeId = 'demo.Task:field-ready-has';
  clearFieldsByStore(storeId);
  expect(hasFieldSelection(storeId)).toBe(true);
  expect(hasFieldSelection({ storeId })).toBe(true);
  clearFieldsByStore(storeId);
});

test('hasFieldSelection: stays true after registerFieldPath adds fields', () => {
  const storeId = 'demo.Task:field-ready-register';
  clearFieldsByStore(storeId);
  registerFieldPath(storeId, 'Name');
  expect(hasFieldSelection(storeId)).toBe(true);
  clearFieldsByStore(storeId);
});

test('awaitFieldSelection: returns paths when selection exists', async () => {
  const storeId = 'demo.Task:field-ready-await';
  clearFieldsByStore(storeId);
  registerFieldPath(storeId, 'Title');
  const paths = await awaitFieldSelection(storeId, { maxTries: 1 });
  expect(paths).toContain('Title');
  expect(paths).toContain('Id');
  clearFieldsByStore(storeId);
});

test('awaitFieldSelection: requireNonEmpty false still returns injected Id without explicit registration', async () => {
  const storeId = 'demo.Task:field-ready-empty';
  clearFieldsByStore(storeId);
  const paths = await awaitFieldSelection(storeId, { maxTries: 1, requireNonEmpty: false });
  expect(paths).toEqual(['Id']);
  clearFieldsByStore(storeId);
});
