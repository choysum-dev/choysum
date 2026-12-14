// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { buildBrowseContext } from './context';
import {
  clearBrowseWithDeletedFlash,
  markBrowseWithDeleted,
} from './utils/softDeleteScope';

afterEach(() => {
  clearBrowseWithDeletedFlash();
});

test('buildBrowseContext: withDeleted from queryState.softDeleteScope', () => {
  const store = {
    storeId: 'auth:User',
    state: { queryState: { softDeleteScope: 'withDeleted' } },
  } as any;
  const ctx = buildBrowseContext(store, 'u1');
  expect(ctx.options?.withDeleted).toBe(true);
});

test('buildBrowseContext: withDeleted from one-shot flash', () => {
  const store = {
    storeId: 'auth:User',
    state: { queryState: {} },
  } as any;
  markBrowseWithDeleted('u2');
  const ctx = buildBrowseContext(store, 'u2');
  expect(ctx.options?.withDeleted).toBe(true);
  // Flash consumed — second browse without scope is live-only.
  const ctx2 = buildBrowseContext(store, 'u2');
  expect(ctx2.options?.withDeleted).toBeUndefined();
});

test('buildBrowseContext: consumes flash even when softDeleteScope already withDeleted', () => {
  const store = {
    storeId: 'auth:User',
    state: { queryState: { softDeleteScope: 'withDeleted' } },
  } as any;
  markBrowseWithDeleted('u4');
  expect(buildBrowseContext(store, 'u4').options?.withDeleted).toBe(true);
  // Scope cleared later; flash must already be gone.
  store.state.queryState.softDeleteScope = null;
  expect(buildBrowseContext(store, 'u4').options?.withDeleted).toBeUndefined();
});

test('buildBrowseContext: default has no withDeleted', () => {
  const store = {
    storeId: 'auth:User',
    state: { queryState: { softDeleteScope: null } },
  } as any;
  const ctx = buildBrowseContext(store, 'u3');
  expect(ctx.options?.withDeleted).toBeUndefined();
});
