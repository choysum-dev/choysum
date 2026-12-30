// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import FolderMoveDialog from './FolderMoveDialog.vue';

type FeStoreHook = (model: string, opts?: unknown) => unknown;

test('FolderMoveDialog submits library root as null parent', async () => {
  const g = globalThis as typeof globalThis & { __choysumFeCreateModelStore?: FeStoreHook };
  const previous = g.__choysumFeCreateModelStore;
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      fullModelName: 'document.Folder',
      Search: async () => [],
    };
  };
  const submitted: Array<string | null> = [];
  const mounted = mountApp(FolderMoveDialog as any, {
    props: { open: true },
    on: {
      onSubmit: (parentId: string | null) => submitted.push(parentId),
    },
  });
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.selectedKey = 'all';
  ss.submit();
  expect(submitted).toEqual([null]);
  ss.selectedKey = 'folder-2';
  ss.submit();
  expect(submitted).toEqual([null, 'folder-2']);
  mounted.unmount();

  const blocked: Array<string | null> = [];
  const moving = mountApp(FolderMoveDialog as any, {
    props: { open: true, folderId: 'folder-1' },
    on: {
      onSubmit: (parentId: string | null) => blocked.push(parentId),
    },
  });
  await flushPromises();
  const movingState = moving.setupState() as any;
  expect(movingState.excludeIds).toEqual(['folder-1']);
  movingState.selectedKey = 'folder-1';
  movingState.submit();
  expect(blocked).toEqual([]);
  moving.unmount();

  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      fullModelName: 'document.Folder',
      Search: async (condition: any) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        if (Array.isArray(leaf) && leaf[0] === 'ParentId' && leaf[1] === 'in') {
          const parents = leaf[2] as string[];
          if (parents.includes('folder-1')) return [{ Id: 'folder-child' }];
        }
        return [];
      },
    };
  };
  const descendants: Array<string | null> = [];
  const withKids = mountApp(FolderMoveDialog as any, {
    props: { open: true, folderId: 'folder-1' },
    on: {
      onSubmit: (parentId: string | null) => descendants.push(parentId),
    },
  });
  await flushPromises();
  const kidsState = withKids.setupState() as any;
  expect(kidsState.excludeIds).toEqual(['folder-1', 'folder-child']);
  kidsState.selectedKey = 'folder-child';
  kidsState.submit();
  expect(descendants).toEqual([]);
  withKids.unmount();

  const offsets: number[] = [];
  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      fullModelName: 'document.Folder',
      Search: async (condition: any, opts?: { offset?: number }) => {
        const leaf = Array.isArray(condition?.And) ? condition.And[0] : condition;
        const parents = Array.isArray(leaf) && leaf[0] === 'ParentId' ? (leaf[2] as string[]) : [];
        if (!parents.includes('folder-1')) return [];
        const offset = Number(opts?.offset || 0);
        offsets.push(offset);
        if (offset === 0) {
          return Array.from({ length: 500 }, (_, i) => ({ Id: `child-${i}` }));
        }
        return [{ Id: 'child-500' }];
      },
    };
  };
  const paged = mountApp(FolderMoveDialog as any, {
    props: { open: true, folderId: 'folder-1' },
  });
  await flushPromises();
  expect(offsets).toEqual([0, 500]);
  expect((paged.setupState() as any).excludeIds).toContain('child-500');
  paged.unmount();

  g.__choysumFeCreateModelStore = (model: string) => {
    if (model !== 'document.Folder') return previous ? previous(model) : null;
    return {
      fullModelName: 'document.Folder',
      Search: async () => {
        throw new Error('subtree failed');
      },
    };
  };
  const failed = mountApp(FolderMoveDialog as any, {
    props: { open: true, folderId: 'folder-1' },
  });
  await flushPromises();
  expect((failed.setupState() as any).excludeIds).toEqual(['folder-1']);
  failed.unmount();

  const opens: boolean[] = [];
  const reopened = mountApp(FolderMoveDialog as any, {
    reactiveProps: true,
    props: { open: false },
    on: {
      'onUpdate:open': (value: boolean) => opens.push(value),
    },
  });
  await flushPromises();
  const reopenedState = reopened.setupState() as any;
  reopenedState.selectedKey = 'folder-9';
  reopened.props.open = true;
  await flushPromises();
  expect(reopenedState.selectedKey).toBe('all');
  reopenedState.onOpen(false);
  expect(opens).toEqual([false]);
  reopened.unmount();
  if (previous === undefined) delete g.__choysumFeCreateModelStore;
  else g.__choysumFeCreateModelStore = previous;
});
