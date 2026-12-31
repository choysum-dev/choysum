// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { categoryActions } from './sandbox_category_actions';
import { sandboxRecordActions, sandboxRecordOpenDetailAction } from './sandbox_record_actions';
import { sandboxTagActions } from './sandbox_tag_actions';

test('sandbox view action wiring: shared sandbox_record_actions yields CRUD ids', () => {
  expect(sandboxRecordActions.create).toBe('sandbox.action.sandbox_record_create');
  expect(sandboxRecordActions.edit).toBe('sandbox.action.sandbox_record_edit');
  expect(sandboxRecordActions.copy).toBe('sandbox.action.sandbox_record_copy');
  expect(sandboxRecordActions.delete).toBe('sandbox.action.sandbox_record_delete');
  expect(sandboxRecordActions.restore).toBe('sandbox.action.sandbox_record_restore');
});

test('sandbox view action wiring: shared sandbox_record_actions yields open_detail id', () => {
  expect(sandboxRecordOpenDetailAction).toBe('sandbox.action.sandbox_record_open_detail');
});

test('sandbox view action wiring: shared sandbox_tag_actions yields CRUD ids', () => {
  expect(sandboxTagActions.create).toBe('sandbox.action.sandbox_tag_create');
  expect(sandboxTagActions.edit).toBe('sandbox.action.sandbox_tag_edit');
  expect(sandboxTagActions.copy).toBe('sandbox.action.sandbox_tag_copy');
  expect(sandboxTagActions.delete).toBe('sandbox.action.sandbox_tag_delete');
  expect(sandboxTagActions.restore).toBe('sandbox.action.sandbox_tag_restore');
});

test('sandbox view action wiring: shared categoryActions yields CRUD ids', () => {
  expect(categoryActions.create).toBe('sandbox.action.sandbox_category_create');
  expect(categoryActions.edit).toBe('sandbox.action.sandbox_category_edit');
  expect(categoryActions.copy).toBe('sandbox.action.sandbox_category_copy');
  expect(categoryActions.delete).toBe('sandbox.action.sandbox_category_delete');
  expect(categoryActions.restore).toBe('sandbox.action.sandbox_category_restore');
});
