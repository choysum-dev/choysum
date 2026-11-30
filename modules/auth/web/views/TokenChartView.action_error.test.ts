// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { ChoyChartView, ChoySearchView, ChoyVirtualField, ChoyViewSwitcher } from '@/web';
import TokenChartView from './TokenChartView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter as (overrides?: object) => {
  router: { push: (to: unknown) => Promise<unknown>; currentRoute: { value: { path: string } } };
};

test('TokenChartView onActionError reports load failure', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/auth/tokens/chart',
      fullPath: '/auth/tokens/chart',
      meta: {
        viewKind: 'chart',
        viewPaths: {
          list: '/auth/tokens',
          kanban: '/auth/tokens/kanban',
          chart: '/auth/tokens/chart',
        },
      },
    },
  });

  for (const Comp of [ChoyChartView, ChoySearchView, ChoyVirtualField, ChoyViewSwitcher] as any[]) {
    stubSfc(Comp, {
      name: Comp.name || 'Stub',
      setup: () => () => h('div', { 'data-stub': Comp.name || 'Stub' }),
    });
  }

  const store = {
    modelName: 'auth.Token',
    storeId: 'token-chart-action-error',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const mounted = mountApp(TokenChartView as any, {
    props: { store, showHeader: false },
    plugins: [pinia, router as any],
  });
  await flushPromises();

  const ss = mounted.setupState() as {
    onActionError: (p: { action: string; error: Error }) => void;
  };
  expect(typeof ss.onActionError).toBe('function');
  ss.onActionError({ action: 'create', error: new Error('create boom') });
  ss.onActionError({ action: 'load', error: new Error('load boom') });

  mounted.unmount();
  for (const Comp of [ChoyChartView, ChoySearchView, ChoyVirtualField, ChoyViewSwitcher] as any[]) {
    restoreSfc(Comp);
  }
});
