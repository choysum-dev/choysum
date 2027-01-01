// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

type OrderableListStore = {
  state?: { queryState?: { orderBy?: unknown } | null } | null;
};

function isEmptyOrderBy(orderBy: unknown): boolean {
  return orderBy == null || (Array.isArray(orderBy) && orderBy.length === 0);
}

/** Default list sort for message technical lists (newest first). */
export function applyCreatedAtDescListOrder(store: OrderableListStore): void {
  const state = store.state;
  if (!state) return;
  if (!state.queryState) {
    state.queryState = { orderBy: undefined };
  }
  if (!isEmptyOrderBy(state.queryState.orderBy)) return;
  state.queryState.orderBy = [{ field: 'CreatedAt', direction: 'desc' }];
}
