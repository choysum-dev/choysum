// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import * as VueRouter from 'vue-router';
import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { encodeForcedCondition, FORCED_QUERY_KEY } from '@/web/web/navigation/forcedConditionQuery';
import ChoyListView from './ChoyListView.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyPagination from './ChoyPagination.vue';
import ListInlineEditScope from '@/web/web/components/view/ListInlineEditScope.vue';

function makeStore() {
  return {
    fullModelName: 'auth.Token',
    storeId: 'list-forced-' + Math.random().toString(36).slice(2),
    metadata: { fields: { Name: { type: 'varchar' } } },
    state: {
      queryState: {
        keyword: '',
        appliedFilters: [],
        appliedGroups: [],
        pagination: { limit: 20, offset: 0 },
      },
      result: { total: 0 },
      selection: [],
      planCache: new Map(),
    },
    setContext: () => {},
    getContext: () => ({}),
    withContext: async (_c: any, fn: any) => fn(),
    Search: fnRecorder(async () => []),
    Count: fnRecorder(async () => 0),
  } as any;
}

function stubListChrome() {
  stubSfc(ChoyTableHost, {
    name: 'ChoyTableHost',
    emits: ['row-click', 'selection-change', 'sort-change'],
    setup(_p: any, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyTableHost' }, [slots.default?.(), slots.empty?.()]);
    },
  });
  stubSfc(ChoyTableColumn, {
    name: 'ChoyTableColumn',
    setup: () => () => h('div', { 'data-stub': 'ChoyTableColumn' }),
  });
  stubSfc(ChoyPagination, {
    name: 'ChoyPagination',
    setup: () => () => h('div', { 'data-stub': 'Pagination' }),
  });
  stubSfc(ListInlineEditScope, {
    name: 'ListInlineEditScope',
    setup(_p: any, { slots }: any) {
      return () => h('div', { 'data-stub': 'inline-scope' }, slots.default?.());
    },
  });
}

describe('ChoyListView forced condition', () => {
  beforeEach(() => stubListChrome());
  afterEach(() => {
    restoreSfc(ChoyTableHost);
    restoreSfc(ChoyTableColumn);
    restoreSfc(ChoyPagination);
    restoreSfc(ListInlineEditScope);
  });

  test('adopts route query condition into store', async () => {
    const cond = encodeForcedCondition(['UserId', '=', 'route-u'] as any)!;
    const { router } = (VueRouter as any).createFeStubRouter({
      route: {
        path: '/auth/tokens',
        fullPath: '/auth/tokens',
        query: { [FORCED_QUERY_KEY]: cond },
      },
    });
    const store = makeStore();
    const mounted = mountApp(ChoyListView as any, {
      props: {
        store,
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
        showPaginate: false,
        deleteAction: false,
      },
      plugins: [router],
    });
    await flushPromises();
    expect(store.state.queryState.forcedCondition).toEqual(['UserId', '=', 'route-u']);
    mounted.unmount();
  });

  test('re-applies search when explicit forcedCondition changes after bootstrap', async () => {
    const store = makeStore();
    const mounted = mountApp(ChoyListView as any, {
      reactiveProps: true,
      props: {
        store,
        forcedCondition: ['UserId', '=', 'a'] as any,
        autoBootstrap: false,
        showHeader: false,
        showActions: false,
        showPaginate: false,
        deleteAction: false,
      },
    });
    await flushPromises();
    const exposed = mounted.root as { bootstrap?: () => Promise<void> };
    await exposed.bootstrap?.();
    await flushPromises();
    const searchesBefore = store.Search.calls.length;
    mounted.props.forcedCondition = ['UserId', '=', 'b'] as any;
    await flushPromises();
    expect(store.Search.calls.length).toBeGreaterThan(searchesBefore);
    mounted.unmount();
  });
});