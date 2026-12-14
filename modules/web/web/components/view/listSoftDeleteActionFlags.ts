// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * List selection Delete / Restore visibility for soft-delete models.
 * Delete stays off on deleted-side queries and when any selected row is soft-deleted.
 * Restore shows on deleted-side queries or when the selection includes soft-deleted rows.
 */
export function resolveListSoftDeleteActionFlags(opts: {
  canDeleteByAcl: boolean;
  canRestoreByAcl: boolean;
  deletedSideQuery: boolean;
  selectionIncludesSoftDeleted: boolean;
}): { canDelete: boolean; canRestore: boolean } {
  const canDelete =
    opts.canDeleteByAcl && !opts.deletedSideQuery && !opts.selectionIncludesSoftDeleted;
  const canRestore =
    opts.canRestoreByAcl && (opts.deletedSideQuery || opts.selectionIncludesSoftDeleted);
  return { canDelete, canRestore };
}
