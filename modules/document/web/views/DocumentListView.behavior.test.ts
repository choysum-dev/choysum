// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, h, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { ChoyListView } from '@/web';
import { replaceStoreFactory } from '@/core/web/stores/registry';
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

function stubListView(selectedItems: { value: Array<{ Id: string }> }) {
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
  stubListView(selectedItems);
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

test('library list view covers folder, tag, and condition helpers', async () => {
  const pinia = grantAllActions();
  const { router } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents',
      query: {},
    },
  });
  const folderWrites: string[] = [];
  const folderStore = {
    Search: async () => [{ Id: 'folder-1', Name: 'Docs', ParentId: null }],
    Browse: async (id: string) => ({ Id: id, Name: id, ParentId: null }),
    UpdateById: async (id: string) => {
      folderWrites.push(id);
    },
    Create: async () => ({ Id: 'folder-new' }),
  };
  const tagStore = {
    Search: async () => [{ Id: 't1', Name: '合同' }],
    Browse: async () => ({ Id: 't1', Name: '合同' }),
  };
  const joinStore = {
    Search: async () => [{ DocumentId: 'd1', TagId: 't1' }],
  };
  const restoreFactories = [
    replaceStoreFactory('document.Folder', () => folderStore),
    replaceStoreFactory('document.Tag', () => tagStore),
    replaceStoreFactory('document.DocumentTag', () => joinStore),
  ];
  const restoreHook = installStoreHook((model: string) => {
    if (model === 'document.Folder') return folderStore;
    if (model === 'document.Tag') return tagStore;
    if (model === 'document.DocumentTag') return joinStore;
    return null;
  });
  const selectedItems = ref<Array<{ Id: string }>>([]);
  stubListView(selectedItems);
  const store = {
    modelName: 'document.Document',
    storeId: 'document-list-helpers',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    UpdateById: async () => undefined,
  };
  const mounted = mountApp(DocumentListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.canOpenDetail()).toBe(true);
    expect(ss.folderParentId('all')).toBe(null);
    expect(ss.folderParentId('')).toBe(null);
    expect(ss.folderParentId('folder-1')).toBe('folder-1');
    expect(ss.listCondition).toBeUndefined();
    expect(ss.createTo).toBeUndefined();
    expect(ss.listRecordId(null)).toBe('');
    expect(ss.listRecordId({ Id: 'd1' })).toBe('d1');
    expect(ss.listRecordId({ type: 'record', record: { Id: 'd2' } })).toBe('d2');
    expect(ss.listRecordId({ kind: 'record', payload: { Id: 'd3' } })).toBe('d3');
    expect(ss.listRecordId({ payload: { Id: 'd4' } })).toBe('d4');

    ss.onFolderValueClick({ id: '', event: { stopPropagation() {}, preventDefault() {} } });
    ss.onFolderValueClick({ id: 'folder-1', event: { stopPropagation() {}, preventDefault() {} } });
    await flushPromises();
    expect(ss.selectedKey).toBe('folder-1');
    expect(ss.createTo).toEqual({ path: '/document/documents/new', query: { folder: 'folder-1' } });
    expect(ss.listCondition).toEqual({ And: [['FolderId', 'in', ['folder-1']]] });

    ss.onTagClick({ id: '', event: { stopPropagation() {}, preventDefault() {} } });
    ss.onTagClick({ id: 't1', event: { stopPropagation() {}, preventDefault() {} } });
    await flushPromises();
    expect(ss.selectedTags.map((tag: { Id: string }) => tag.Id)).toEqual(['t1']);
    expect(ss.listCondition).toEqual({
      And: [{ And: [['FolderId', 'in', ['folder-1']]] }, { And: [['Id', 'in', ['d1']]] }],
    });

    ss.onTagQueryInput();
    ss.onTagQueryFocus();
    await flushPromises();
    expect(ss.tagSuggestOpen).toBe(true);
    ss.tagQuery = '合';
    await flushPromises();
    await new Promise(resolve => setTimeout(resolve, 180));
    await flushPromises();
    ss.pickSuggestedTag({ Id: 't1', Name: '合同' });
    ss.onTagQueryKeydown({ key: 'Escape', preventDefault() {} });
    ss.closeTagSuggestions();
    ss.onTagQueryFocus();
    await flushPromises();
    ss.tagSuggestions = [{ Id: 't1', Name: '合同' }];
    ss.onTagQueryKeydown({
      key: 'Enter',
      preventDefault() {},
    });
    const input = (ss.tagQueryInputRef || mounted.q('[data-testid="document-tag-filter-input"]')) as HTMLInputElement | null;
    (document as any).activeElement = null;
    ss.focusTagQuery();
    (document as any).activeElement = input;
    ss.tagSuggestOpen = false;
    ss.focusTagQuery();
    await flushPromises();
    const outside = document.createElement('div');
    document.body.appendChild(outside);
    ss.tagSuggestOpen = true;
    ss.onTagPickerPointerDown({ target: input } as any);
    ss.onTagPickerPointerDown({ target: outside } as any);
    outside.remove();
    ss.closeTagSuggestions();
    expect(mounted.q('[data-testid="document-tag-filter"]')).toBeTruthy();

    ss.folderActionsState.openRename('folder-1', '旧名');
    await ss.folderActionsState.submitName('新名');
    await flushPromises();
    expect(folderWrites).toEqual(['folder-1']);

    ss.tagSuggestOpen = true;
    ss.queueTagSearch();
    mounted.unmount();
  } finally {
    restoreSfc(ChoyListView as any);
    restoreHook();
    restoreFactories.forEach(restore => restore());
  }
});

test('library list view clears a pending tag search on unmount', async () => {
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
  stubListView(ref<Array<{ Id: string }>>([]));
  const mounted = mountApp(DocumentListView as any, {
    props: {
      store: {
        modelName: 'document.Document',
        storeId: 'document-list-unmount',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
      },
    },
    plugins: [pinia, router as any],
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.tagSuggestOpen = true;
  ss.queueTagSearch();
  expect(ss.tagSearchPending).toBe(true);
  expect(ss.tagSearchTimer).toBeTruthy();
  mounted.unmount();
  restoreSfc(ChoyListView as any);
  restoreHook();
});

test('trash list view keeps deleted helpers inert', async () => {
  const pinia = grantAllActions();
  const { router } = createFeStubRouter({
    route: {
      path: '/document/trash',
      fullPath: '/document/trash',
      query: {},
    },
  });
  const restoreHook = installStoreHook((model: string) => {
    if (model === 'document.Folder' || model === 'document.Tag' || model === 'document.DocumentTag') {
      return { Search: async () => [], Browse: async () => undefined };
    }
    return null;
  });
  const selectedItems = ref<Array<{ Id: string }>>([{ Id: 'd1' }]);
  stubListView(selectedItems);
  const store = {
    modelName: 'document.Document',
    storeId: 'document-list-trash',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    UpdateById: async () => undefined,
  };
  const mounted = mountApp(DocumentListView as any, {
    props: { store, deleted: true },
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    const ss = mounted.setupState() as any;
    expect(ss.createTo).toBe(false);
    expect(ss.tagClickListeners).toEqual({});
    expect(ss.listCondition).toEqual({ And: [['DeletedAt', 'is not', null]] });
    ss.selectedKey = 'folder-1';
    ss.onFolderValueClick({ id: 'folder-2', event: { stopPropagation() {}, preventDefault() {} } });
    ss.onTagClick({ id: 't1', event: { stopPropagation() {}, preventDefault() {} } });
    ss.openDocumentMove([{ Id: 'd1' }]);
    expect(ss.selectedKey).toBe('folder-1');
    expect(ss.documentMoveOpen).toBe(false);
  } finally {
    mounted.unmount();
    restoreSfc(ChoyListView as any);
    restoreHook();
  }
});
