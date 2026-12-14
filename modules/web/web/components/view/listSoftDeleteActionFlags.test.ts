// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { resolveListSoftDeleteActionFlags } from './listSoftDeleteActionFlags';

test('resolveListSoftDeleteActionFlags: live list with ACL allows delete, hides restore', () => {
  expect(
    resolveListSoftDeleteActionFlags({
      canDeleteByAcl: true,
      canRestoreByAcl: true,
      deletedSideQuery: false,
      selectionIncludesSoftDeleted: false,
    })
  ).toEqual({ canDelete: true, canRestore: false });
});

test('resolveListSoftDeleteActionFlags: deleted-side query hides delete and shows restore', () => {
  expect(
    resolveListSoftDeleteActionFlags({
      canDeleteByAcl: true,
      canRestoreByAcl: true,
      deletedSideQuery: true,
      selectionIncludesSoftDeleted: false,
    })
  ).toEqual({ canDelete: false, canRestore: true });
});

test('resolveListSoftDeleteActionFlags: mixed soft-deleted selection hides delete and shows restore', () => {
  expect(
    resolveListSoftDeleteActionFlags({
      canDeleteByAcl: true,
      canRestoreByAcl: true,
      deletedSideQuery: false,
      selectionIncludesSoftDeleted: true,
    })
  ).toEqual({ canDelete: false, canRestore: true });
});

test('resolveListSoftDeleteActionFlags: ACL gates both actions', () => {
  expect(
    resolveListSoftDeleteActionFlags({
      canDeleteByAcl: false,
      canRestoreByAcl: false,
      deletedSideQuery: true,
      selectionIncludesSoftDeleted: true,
    })
  ).toEqual({ canDelete: false, canRestore: false });
});
