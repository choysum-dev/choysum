// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import {
  ChoyButton,
  ChoyKanbanView,
  ChoyMessage,
  ChoySearchView,
  ChoyViewSwitcher,
  ChoyVirtualField,
} from '@/web';
import TokenKanbanView from './TokenKanbanView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: { push: (to: unknown) => Promise<unknown>; currentRoute: { value: { path: string } } };
};

const stubTargets = [
  ChoyKanbanView,
  ChoySearchView,
  ChoyVirtualField,
  ChoyViewSwitcher,
  ChoyButton,
] as any[];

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

  const errors: string[] = [];
  const origError = ChoyMessage.error.bind(ChoyMessage);
  ChoyMessage.error = ((msg: string, ...rest: unknown[]) => {
    errors.push(String(msg));
    return (origError as any)(msg, ...rest);
  }) as typeof ChoyMessage.error;

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) {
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
    mounted = mountApp(TokenKanbanView as any, {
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
    expect(errors).toEqual([
      'Failed to load more tokens',
      'Move failed; refreshed to recover',
      'Failed to load kanban',
    ]);

    expect(ss.formatDate(null)).toBe('');
    expect(ss.formatDate('')).toBe('');
    // Invalid Date: current fallback is the raw input (sliced), not empty string.
    expect(ss.formatDate('not-a-date')).toBe('not-a-date');
    expect(ss.formatDate('2024-01-02T03:04:05.000Z')).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

    expect(ss.laneLabel({ key: 'Revoked=true', label: 'true' })).toBe('Revoked');
    expect(ss.laneLabel({ key: 'Revoked=false', label: 'false' })).toBe('Not Revoked');
    expect(ss.laneLabel({ key: 'other', label: '' })).toBe('other');

    mounted.unmount();
    mounted = null;
  } finally {
    ChoyMessage.error = origError;
    mounted?.unmount();
    for (const Comp of stubTargets) {
      restoreSfc(Comp);
    }
  }
});
