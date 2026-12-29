// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { ChoyListView } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { useAuthStore } from '@/auth/web/stores/auth';
import DocumentListView from './DocumentListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

type FeStoreHook = (model: string, opts?: unknown) => unknown;

function installStoreHook(factory: FeStoreHook): () => void {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = factory;
  return () => {
    if (previous === undefined) delete g.__choysumFeCreateModelStore;
    else g.__choysumFeCreateModelStore = previous;
  };
}

function grantAllActions() {
  const pinia = createPinia();
  setActivePinia(pinia);
  const auth = useAuthStore();
  auth.identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } } as any;
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } },
    },
  } as any;
  return pinia;
}

test('partial document move keeps only the failed rows selected', async () => {
  const pinia = grantAllActions();
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents',
      query: {},
    },
  });
  const restoreHook = installStoreHook((model: string) => {
    if (model === 'document.Folder' || model === 'document.Tag' || model === 'document.DocumentTag') {
      return { Search: async () => [], Browse: async () => undefined };
    }
    return null;
  });
  const selectedItems = ref<Array<{ Id: string }>>([{ Id: 'd1' }, { Id: 'd2' }]);
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    setup(_: unknown, { expose, slots }: any) {
      expose({
        selectedItems,
        selectedItem: computed(() => selectedItems.value[0] || null),
        load: async () => undefined,
        refresh: async () => undefined,
        clearSelection: () => {
          selectedItems.value = [];
        },
        onSelectionChange: (rows: Array<{ Id: string }>) => {
          selectedItems.value = rows;
        },
      });
      return () =>
        h('div', { 'data-stub': 'ChoyListView' }, [
          slots['selection-actions']?.({ selectedItems: selectedItems.value }),
          slots.nav?.(),
          slots.default?.(),
        ]);
    },
  });

  const updates: string[] = [];
  const store = {
    modelName: 'document.Document',
    storeId: 'document-list-move',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    UpdateById: async (id: string) => {
      updates.push(id);
      if (id === 'd2') throw new Error('move failed');
    },
  };

  const mounted = mountApp(DocumentListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.openDocumentMove([{ Id: 'd1' }, { Id: 'd2' }]);
    await ss.submitDocumentMove('folder-2');
    await flushPromises();
    expect(updates).toEqual(['d1', 'd2']);
    expect(ss.pendingMoveIds).toEqual(['d2']);
    expect(selectedItems.value).toEqual([{ Id: 'd2' }]);

    selectedItems.value = [{ Id: 'd1' }];
    ss.pendingMoveIds = ['d2'];
    await ss.submitDocumentMove('folder-2');
    await flushPromises();
    expect(selectedItems.value).toEqual([]);

    selectedItems.value = [{ Id: 'd2' }];
    ss.pendingMoveIds = ['d2'];
    store.UpdateById = async (id: string) => {
      updates.push(id);
    };
    await ss.submitDocumentMove('folder-2');
    await flushPromises();
    expect(ss.pendingMoveIds).toEqual([]);
    expect(selectedItems.value).toEqual([]);
    expect(ss.documentMoveOpen).toBe(false);
  } finally {
    mounted.unmount();
    restoreSfc(ChoyListView as any);
    restoreHook();
  }
});
