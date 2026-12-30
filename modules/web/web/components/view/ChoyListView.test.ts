// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Dense QJS subset of ListView behaviors. Main suite mocked createListController
 * and drove table emits; here we use a real controller + stubbed table chrome
 * and assert expose/action-target / handle visibility contracts.
 */

import { defineComponent, h, reactive } from 'vue';
import { buildPageMountGlobal } from '@choysum/page-mount';

import { flushPromises, fnRecorder, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { providePageContext } from '@/web/web/composables/usePageContext';
import ChoyListView from './ChoyListView.vue';
import ChoyPagination from './ChoyPagination.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ListInlineEditScope from '@/web/web/components/view/ListInlineEditScope.vue';

function makeStore(extra?: Record<string, unknown>) {
  return {
    fullModelName: 'partner.Partner',
    storeId: 'list-main-' + Math.random().toString(36).slice(2),
    metadata: { fields: { Name: { type: 'varchar' }, Sequence: { type: 'integer' } } },
    state: {
      queryState: {
        keyword: '',
        appliedFilters: [],
        appliedGroups: [],
        keywordFields: [],
        pagination: { limit: 20, offset: 0 }
      },
      result: { total: 0 },
      selection: [],
      planCache: new Map(),
      orderBy: undefined
    },
    setContext: () => {},
    getContext: () => ({}),
    withContext: async (_c: any, fn: any) => fn(),
    Search: async () => [],
    Count: async () => 0,
    UpdateById: fnRecorder(async () => ({})),
    ...extra
  } as any;
}

function stubListChrome() {
  stubSfc(ChoyTableHost, {
    name: 'ChoyTableHost',
    emits: ['row-click', 'selection-change', 'sort-change'],
    setup(_p: any, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyTableHost' }, [slots.default?.(), slots.empty?.()]);
    }
  });
  stubSfc(ChoyTableColumn, {
    name: 'ChoyTableColumn',
    setup: () => () => h('div', { 'data-stub': 'ChoyTableColumn' })
  });
  stubSfc(ChoyPagination, {
    name: 'ChoyPagination',
    setup: () => () => h('div', { 'data-stub': 'Pagination' })
  });
  stubSfc(ListInlineEditScope, {
    name: 'ListInlineEditScope',
    setup(_p: any, { slots }: any) {
      return () => h('div', { 'data-stub': 'inline-scope' }, slots.default?.());
    }
  });
}

function restoreListChrome() {
  restoreSfc(ChoyTableHost);
  restoreSfc(ChoyTableColumn);
  restoreSfc(ChoyPagination);
  restoreSfc(ListInlineEditScope);
}

describe('ListView', () => {
  beforeEach(() => {
    stubListChrome();
  });

  afterEach(() => {
    restoreListChrome();
  });

  test('hides handle column when not editable', async () => {
    const { plugins } = buildPageMountGlobal();
    const { unmount, qa, root } = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        editable: false,
        showHandle: true,
        showPaginate: false,
        showRefresh: false,
        deleteAction: false
      },
      plugins
    });
    await flushPromises();
    expect(root).toBeTruthy();
    // Handle ChoyTableColumn is gated by showHandleColumn; without editable it should not mount.
    expect(qa('[data-stub="ChoyTableColumn"]').length).toBe(0);
    unmount();
  });

  test('exposes load and selectedItems', async () => {
    const { plugins } = buildPageMountGlobal();
    const { unmount, root } = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        showPaginate: false,
        showRefresh: false,
        deleteAction: false
      },
      plugins
    });
    await flushPromises();
    expect(typeof root.load).toBe('function');
    expect(Array.isArray(root.selectedItems)).toBe(true);
    unmount();
  });

  test('seeds queryState.orderBy from controlled props and syncs prop updates', async () => {
    const store = makeStore({
      metadata: {
        orderBy: [{ field: 'Sequence', order: 'asc' }],
        fields: { Name: { type: 'varchar' }, Sequence: { type: 'integer' } },
      },
    });
    const { plugins } = buildPageMountGlobal();
    const mounted = mountApp(ChoyListView as any, {
      props: {
        store,
        orderBy: [{ field: 'Name', direction: 'desc' }],
        showPaginate: false,
        showRefresh: false,
        deleteAction: false,
        showHeader: false,
      },
      plugins,
      reactiveProps: true,
    });
    await flushPromises();
    expect(store.state.queryState.orderBy).toEqual([{ field: 'Name', direction: 'desc' }]);

    mounted.props.orderBy = [{ field: 'Sequence', direction: 'desc' }];
    await flushPromises();
    expect(store.state.queryState.orderBy).toEqual([{ field: 'Sequence', direction: 'desc' }]);

    // Removing the controlled prop re-applies; listController reseeds metadata.orderBy (asc).
    mounted.props.orderBy = undefined;
    await flushPromises();
    expect(store.state.queryState.orderBy).toEqual([{ field: 'Sequence', direction: 'asc' }]);
    mounted.unmount();
  });

  test('handleEnabled follows sole Sequence asc and rejects multi-column sorts', async () => {
    const store = makeStore({
      metadata: {
        fields: {
          Name: { type: 'varchar' },
          Sequence: { type: 'integer' },
        },
      },
    });
    store.state = reactive({
      ...store.state,
      queryState: {
        ...store.state.queryState,
        orderBy: [{ field: 'Sequence', direction: 'asc' }],
      },
    });
    const { plugins } = buildPageMountGlobal();
    const mounted = mountApp(ChoyListView as any, {
      props: {
        store,
        editable: true,
        showHandle: true,
        handleField: 'Sequence',
        showPaginate: false,
        showRefresh: false,
        deleteAction: false,
        showHeader: false,
      },
      plugins,
    });
    await flushPromises();
    expect(mounted.setupState().showHandleColumn).toBe(true);
    expect(mounted.setupState().handleEnabled).toBe(true);

    store.state.queryState.orderBy = [
      { field: 'Sequence', direction: 'asc' },
      { field: 'Name', direction: 'asc' },
    ];
    await flushPromises();
    expect(mounted.setupState().handleEnabled).toBe(false);

    store.state.queryState.orderBy = [{ field: 'Sequence', direction: 'desc' }];
    await flushPromises();
    expect(mounted.setupState().handleEnabled).toBe(false);
    mounted.unmount();
  });


  test('selection change and clearSelection update selectedItems', async () => {
    const { plugins } = buildPageMountGlobal();
    const { unmount, root } = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        showPaginate: false,
        showRefresh: false,
        deleteAction: true
      },
      plugins
    });
    await flushPromises();
    expect(typeof root.onSelectionChange).toBe('function');
    expect(typeof root.clearSelection).toBe('function');
    // Cover group-tree / record-row id extraction paths.
    root.onSelectionChange([
      { type: 'record', record: { Id: 'r1' } },
      { kind: 'record', payload: { Id: 'r2' } },
      { Id: 'r3', Name: 'plain' },
    ]);
    await flushPromises();
    expect(root.selectedItems.length).toBe(3);
    root.clearSelection();
    await flushPromises();
    expect(root.selectedItems.length).toBe(0);
    unmount();
  });

  test('keepChromeOnSelection keeps Search and New while rows are selected', async () => {
    const { plugins } = buildPageMountGlobal();
    const searchView = defineComponent({
      setup: () => () => h('div', { 'data-testid': 'list-search' }, 'Search'),
    });
    const findNew = (el: HTMLElement) =>
      Array.from(el.querySelectorAll('button')).find(button => (button.textContent || '').includes('New'));

    const hidden = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        showPaginate: false,
        showRefresh: false,
        deleteAction: true,
        createTo: '/partner/new',
        searchView,
        actionIds: { create: 'test.action.create', delete: 'test.action.delete' },
        canAction: () => true,
      },
      plugins,
    });
    await flushPromises();
    hidden.root.onSelectionChange([{ Id: 'r1' }]);
    await flushPromises();
    expect(hidden.q('[data-testid=list-search]')).toBeNull();
    expect(findNew(hidden.el)).toBeUndefined();
    hidden.unmount();

    const kept = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        showPaginate: false,
        showRefresh: false,
        deleteAction: true,
        createTo: '/partner/new',
        searchView,
        keepChromeOnSelection: true,
        actionIds: { create: 'test.action.create', delete: 'test.action.delete' },
        canAction: () => true,
      },
      plugins,
    });
    await flushPromises();
    kept.root.onSelectionChange([{ Id: 'r1' }]);
    await flushPromises();
    expect(kept.q('[data-testid=list-selection-actions]')).not.toBeNull();
    expect(kept.q('[data-testid=list-search]')).not.toBeNull();
    expect(findNew(kept.el)).toBeTruthy();
    kept.unmount();
  });

  test('selection tray separator shows when Delete and selection-actions slot are present', async () => {
    const { plugins } = buildPageMountGlobal();
    const { unmount, root, q } = mountApp(ChoyListView as any, {
      props: {
        store: makeStore(),
        showPaginate: false,
        showRefresh: false,
        deleteAction: true,
        actionIds: { delete: 'test.action.delete' },
        canAction: () => true,
      },
      plugins,
      slots: {
        'selection-actions': () => h('button', { type: 'button', 'data-testid': 'bulk' }, 'Bulk'),
      },
    });
    await flushPromises();
    root.onSelectionChange([{ Id: 'r1' }]);
    await flushPromises();
    expect(q('[data-testid=list-selection-actions]')).not.toBeNull();
    expect(q('[data-testid=list-selection-actions-sep]')).not.toBeNull();
    expect(q('[data-testid=bulk]')).not.toBeNull();
    unmount();
  });

  test('auto-registers selectedItems and refresh when omitted registerActionTarget stays undefined', async () => {
    const store = makeStore();
    let ctx: ReturnType<typeof providePageContext> | null = null;
    const Host = defineComponent({
      setup(_, { slots }) {
        ctx = providePageContext({ store });
        return () => h('div', slots.default?.());
      }
    });
    const { plugins } = buildPageMountGlobal();
    const { unmount } = mountApp(Host, {
      plugins,
      slots: {
        default: () =>
          h(ChoyListView as any, {
            showHeader: false,
            showActions: false,
            showPaginate: false,
            showRefresh: false,
            deleteAction: false
          })
      }
    });
    await flushPromises();
    const target = ctx!.actionTarget.value;
    expect(target).toBeTruthy();
    expect(target!.selectedItems).toEqual([]);
    const search = store.Search as any;
    // Search may already have run on mount; clear by replacing.
    const callsBefore = typeof search.calls === 'object' ? search.calls.length : 0;
    store.Search = fnRecorder(async () => []);
    await target!.refresh?.();
    await flushPromises();
    expect((store.Search as ReturnType<typeof fnRecorder>).calls.length).toBeGreaterThan(0);
    void callsBefore;
    unmount();
  });

});
