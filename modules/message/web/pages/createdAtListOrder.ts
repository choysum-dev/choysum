// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/** Default list sort for message technical lists (newest first). */
export function applyCreatedAtDescListOrder(store: {
  state?: { queryState?: { orderBy?: unknown } };
}): void {
  const queryState = store.state?.queryState;
  if (queryState) {
    queryState.orderBy = [{ field: 'CreatedAt', direction: 'desc' }];
  }
}
