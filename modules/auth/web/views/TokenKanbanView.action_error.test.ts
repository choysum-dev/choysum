// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import {
  ChoyButton,
  ChoyKanbanView,
  ChoySearchView,
  ChoyViewSwitcher,
  ChoyVirtualField,
} from '@/web';
import TokenKanbanView from './TokenKanbanView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: { push: (to: unknown) => Promise<unknown>; currentRoute: { value: { path: string } } };
};

test('TokenKanbanView onActionError covers load-more/move/default and formatDate empties', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens/kanban',
      fullPath: '/auth/tokens/kanban',
      meta: {
        viewKind: 'kanban',
        viewPaths: {
          list: '/auth/tokens',
          kanban: '/auth/tokens/kanban',
          chart: '/auth/tokens/chart',
        },
      },
    },
  });

  for (const Comp of [
    ChoyKanbanView,
    ChoySearchView,
    ChoyVirtualField,
    ChoyViewSwitcher,
    ChoyButton,
  ] as any[]) {
    stubSfc(Comp, {
      name: Comp.name || 'Stub',
      setup: () => () => h('div', { 'data-stub': Comp.name || 'Stub' }),
    });
  }

  const store = {
    modelName: 'auth.Token',
    storeId: 'token-kanban-action-error',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const mounted = mountApp(TokenKanbanView as any, {
    props: { store, showHeader: false },
    plugins: [pinia, router as any],
  });
  await flushPromises();

  const ss = mounted.setupState() as {
    onActionError: (p: { action: string; error: Error }) => void;
    formatDate: (dt: unknown) => string;
    laneLabel: (lane: { key?: string; label?: string }) => string;
  };
  expect(typeof ss.onActionError).toBe('function');
  ss.onActionError({ action: 'load-more', error: new Error('more boom') });
  ss.onActionError({ action: 'move', error: new Error('move boom') });
  ss.onActionError({ action: 'load', error: new Error('load boom') });

  expect(ss.formatDate(null)).toBe('');
  expect(ss.formatDate('')).toBe('');
  expect(ss.formatDate('not-a-date')).toBe('not-a-date');
  expect(ss.formatDate('2024-01-02T03:04:05Z')).toMatch(/^2024-/);

  expect(ss.laneLabel({ key: 'Revoked=true', label: 'true' })).toBeTruthy();
  expect(ss.laneLabel({ key: 'Revoked=false', label: 'false' })).toBeTruthy();
  expect(ss.laneLabel({ key: 'other', label: '' })).toBe('other');

  mounted.unmount();
  for (const Comp of [
    ChoyKanbanView,
    ChoySearchView,
    ChoyVirtualField,
    ChoyViewSwitcher,
    ChoyButton,
  ] as any[]) {
    restoreSfc(Comp);
  }
});
