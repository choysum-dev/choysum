// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { applyRecordEventListDefaultOrder } from './recordEventListOrder';

test('applyRecordEventListDefaultOrder sets CreatedAt desc when queryState exists', () => {
  const queryState: { orderBy?: unknown } = {};
  applyRecordEventListDefaultOrder({ state: { queryState } });
  expect(queryState.orderBy).toEqual([{ field: 'CreatedAt', direction: 'desc' }]);
});

test('applyRecordEventListDefaultOrder no-ops without queryState', () => {
  const store = { state: {} };
  applyRecordEventListDefaultOrder(store);
  expect(store.state).toEqual({});
  applyRecordEventListDefaultOrder({} as any);
});
