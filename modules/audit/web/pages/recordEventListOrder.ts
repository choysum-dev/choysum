// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

function isEmptyOrderBy(orderBy: unknown): boolean {
  return orderBy == null || (Array.isArray(orderBy) && orderBy.length === 0);
}

/** Default list sort for audit.RecordEvent (newest first). */
export function applyRecordEventListDefaultOrder(store: {
  state?: { queryState?: { orderBy?: unknown } };
}): void {
  const queryState = store.state?.queryState;
  if (!queryState) return;
  if (!isEmptyOrderBy(queryState.orderBy)) return;
  queryState.orderBy = [{ field: 'CreatedAt', direction: 'desc' }];
}
