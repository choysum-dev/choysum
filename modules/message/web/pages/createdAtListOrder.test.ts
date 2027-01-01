// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { applyCreatedAtDescListOrder } from './createdAtListOrder';

test('applyCreatedAtDescListOrder keeps an existing user sort', () => {
  const store = { state: { queryState: { orderBy: [{ field: 'Name', direction: 'asc' }] } } };
  applyCreatedAtDescListOrder(store);
  expect(store.state.queryState.orderBy).toEqual([{ field: 'Name', direction: 'asc' }]);
});

test('applyCreatedAtDescListOrder sets CreatedAt desc when orderBy is empty', () => {
  const store = { state: { queryState: { orderBy: [] as unknown[] } } };
  applyCreatedAtDescListOrder(store);
  expect(store.state.queryState.orderBy).toEqual([{ field: 'CreatedAt', direction: 'desc' }]);
});

test('applyCreatedAtDescListOrder creates queryState when missing', () => {
  const store: { state: { queryState?: { orderBy?: unknown } | null } } = { state: {} };
  applyCreatedAtDescListOrder(store);
  expect(store.state.queryState?.orderBy).toEqual([{ field: 'CreatedAt', direction: 'desc' }]);
});

test('applyCreatedAtDescListOrder no-ops without state', () => {
  const store: { state?: { queryState?: { orderBy?: unknown } } } = {};
  applyCreatedAtDescListOrder(store);
  expect(store.state).toBeUndefined();
});
