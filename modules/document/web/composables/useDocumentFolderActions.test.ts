// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useAuthStore } from '@/auth/web/stores/auth';
import { resolveConfirmChoy } from '@/web/web/composables/confirmChoyAction';
import { useDocumentFolderActions } from './useDocumentFolderActions';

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

describe('useDocumentFolderActions', () => {
  let restoreHook: (() => void) | undefined;

  afterEach(() => {
    resolveConfirmChoy('dismiss');
    restoreHook?.();
    restoreHook = undefined;
  });

  test('creates a folder under the selected parent and reloads the tree', async () => {
    const pinia = grantAllActions();
    const created: any[] = [];
    let reloaded = 0;
    restoreHook = installStoreHook((model: string) => {
      if (model !== 'document.Folder') return null;
      return {
        Create: async (value: any) => {
          created.push(value);
          return { Id: 'new-folder' };
        },
        UpdateById: async () => undefined,
        DeleteById: async () => 1,
      };
    });

    const Host = defineComponent({
      setup() {
        const treeRef = ref({
          reload: async () => {
            reloaded += 1;
          },
        });
        return useDocumentFolderActions({ treeRef });
      },
      template: '<div />',
    });
    const mounted = mountApp(Host, { plugins: [pinia] });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.openCreate('parent-1');
    expect(ss.nameDialogOpen).toBe(true);
    await ss.submitName('Contracts');
    expect(created).toEqual([{ Name: 'Contracts', ParentId: 'parent-1', CompanyId: 'c1' }]);
    expect(reloaded).toBe(1);
    expect(ss.nameDialogOpen).toBe(false);
    mounted.unmount();
  });

  test('renames and moves a folder through UpdateById', async () => {
    const pinia = grantAllActions();
    const updates: Array<{ id: string; values: any }> = [];
    restoreHook = installStoreHook((model: string) => {
      if (model !== 'document.Folder') return null;
      return {
        Create: async () => ({ Id: 'x' }),
        UpdateById: async (id: string, values: any) => {
          updates.push({ id, values });
        },
        DeleteById: async () => 1,
      };
    });

    const Host = defineComponent({
      setup() {
        const treeRef = ref({ reload: async () => undefined });
        return useDocumentFolderActions({ treeRef });
      },
      template: '<div />',
    });
    const mounted = mountApp(Host, { plugins: [pinia] });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.openRename('f1', 'Old');
    await ss.submitName('New');
    ss.openMove('f1');
    expect(ss.activeFolderId).toBe('f1');
    await ss.submitMove(null);
    expect(updates).toEqual([
      { id: 'f1', values: { Name: 'New' } },
      { id: 'f1', values: { ParentId: null } },
    ]);
    mounted.unmount();
  });

  test('deletes a folder after confirm', async () => {
    const pinia = grantAllActions();
    const deleted: string[] = [];
    restoreHook = installStoreHook((model: string) => {
      if (model !== 'document.Folder') return null;
      return {
        Create: async () => ({ Id: 'x' }),
        UpdateById: async () => undefined,
        DeleteById: async (id: string) => {
          deleted.push(id);
          return 1;
        },
      };
    });

    const Host = defineComponent({
      setup() {
        const treeRef = ref({ reload: async () => undefined });
        return useDocumentFolderActions({ treeRef });
      },
      template: '<div />',
    });
    const mounted = mountApp(Host, { plugins: [pinia] });
    await flushPromises();
    const ss = mounted.setupState() as any;
    const pending = ss.deleteFolder('f1', 'Inbox');
    await flushPromises();
    resolveConfirmChoy('confirm');
    await pending;
    expect(deleted).toEqual(['f1']);
    mounted.unmount();
  });

  test('write failures and dismissed delete keep the current folder state', async () => {
    const pinia = grantAllActions();
    restoreHook = installStoreHook((model: string) => {
      if (model !== 'document.Folder') return null;
      return {
        Create: async () => {
          throw new Error('create failed');
        },
        UpdateById: async () => {
          throw new Error('update failed');
        },
        DeleteById: async () => {
          throw new Error('delete failed');
        },
      };
    });

    const Host = defineComponent({
      setup() {
        const treeRef = ref({ reload: async () => undefined });
        return useDocumentFolderActions({ treeRef });
      },
      template: '<div />',
    });
    const mounted = mountApp(Host, { plugins: [pinia] });
    await flushPromises();
    const ss = mounted.setupState() as any;
    ss.openCreate(null);
    await ss.submitName('Broken');
    expect(ss.nameDialogOpen).toBe(true);
    ss.openMove('f1');
    await ss.submitMove('parent');
    expect(ss.moveDialogOpen).toBe(true);
    const pending = ss.deleteFolder('f1', 'Inbox');
    await flushPromises();
    resolveConfirmChoy('dismiss');
    await pending;
    const failing = ss.deleteFolder('f1', 'Inbox');
    await flushPromises();
    resolveConfirmChoy('confirm');
    await failing;
    mounted.unmount();
  });
});
