// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { applyRecordEventListDefaultOrder } from './recordEventListOrder';

test('applyRecordEventListDefaultOrder sets CreatedAt desc when orderBy is empty', () => {
  const queryState: { orderBy?: unknown } = {};
  applyRecordEventListDefaultOrder({ state: { queryState } });
  expect(queryState.orderBy).toEqual([{ field: 'CreatedAt', direction: 'desc' }]);
});

test('applyRecordEventListDefaultOrder keeps an existing user sort', () => {
  const queryState = { orderBy: [{ field: 'Name', direction: 'asc' }] };
  applyRecordEventListDefaultOrder({ state: { queryState } });
  expect(queryState.orderBy).toEqual([{ field: 'Name', direction: 'asc' }]);
});

test('applyRecordEventListDefaultOrder no-ops without queryState', () => {
  const store = { state: {} };
  applyRecordEventListDefaultOrder(store);
  expect(store.state).toEqual({});
  applyRecordEventListDefaultOrder({} as any);
});
