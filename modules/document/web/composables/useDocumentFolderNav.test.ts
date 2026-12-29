// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, ref } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useDocumentFolderNav } from './useDocumentFolderNav';

function documentsFullPath(query: Record<string, string | string[]>): string {
  const folder = Array.isArray(query.folder) ? query.folder[0] : query.folder;
  const key = String(folder || '').trim();
  return key ? `/document/documents?folder=${encodeURIComponent(key)}` : '/document/documents';
}

function mountNav(
  query: Record<string, string | string[]>,
  tree: {
    hasKey?: (id: string) => Promise<boolean>;
    collectSubtreeIds?: (id: string) => Promise<string[]>;
  } | null,
  path = '/document/documents',
) {
  const { router, route } = createFeStubRouter({
    route: {
      path,
      fullPath: path === '/document/documents' ? documentsFullPath(query) : path,
      query,
    },
  });
  const Host = defineComponent({
    setup() {
      const treeRef = ref(tree);
      return useDocumentFolderNav(treeRef);
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  return { mounted, route, router };
}

test('invalid folder query falls back to All and clears the query', async () => {
  const { mounted, route } = mountNav(
    { folder: 'does-not-exist' },
    {
      hasKey: async (id: string) => id === 'root',
      collectSubtreeIds: async (id: string) => [id],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('all');
  expect(ss.forcedCondition).toBeUndefined();
  expect(route.query.folder).toBeUndefined();
  mounted.unmount();
});

test('valid folder query keeps subtree forcedCondition', async () => {
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ['root', 'child'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('root');
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'child']]] });
  mounted.unmount();
});

test('array folder query uses the first value', async () => {
  const { mounted } = mountNav(
    { folder: ['root', 'other'] },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ['root'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('root');
  mounted.unmount();
});

test('folder switch ignores a stale subtree from the previous key', async () => {
  let release: ((ids: string[]) => void) | undefined;
  let startedA = false;
  const pending = new Promise<string[]>(resolve => {
    release = resolve;
  });
  const { mounted } = mountNav(
    { folder: 'a' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async (id: string) => {
        if (id === 'a') {
          startedA = true;
          return pending;
        }
        return ['b', 'b-child'];
      },
    },
  );
  const ss = mounted.setupState() as any;
  await flushPromises();
  expect(startedA).toBe(true);
  ss.selectedKey = 'b';
  await flushPromises();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['b', 'b-child']]] });
  release?.(['a', 'a-child']);
  await flushPromises();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['b', 'b-child']]] });
  mounted.unmount();
});

test('failed subtree refresh keeps the previous descendant ids', async () => {
  let fail = false;
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => {
        if (fail) throw new Error('collect failed');
        return ['root', 'child'];
      },
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'child']]] });
  fail = true;
  await ss.refreshSubtree();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'child']]] });
  mounted.unmount();
});

test('failed subtree collection falls back to the current key', async () => {
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => {
        throw new Error('collect failed');
      },
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  mounted.unmount();
});

test('missing collectSubtreeIds falls back to the selected key', async () => {
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  mounted.unmount();
});

test('null tree falls back to the selected key', async () => {
  const { mounted } = mountNav({ folder: 'root' }, null);
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  mounted.unmount();
});

test('hasKey failure still collects the subtree', async () => {
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => {
        throw new Error('hasKey failed');
      },
      collectSubtreeIds: async () => ['root', 'child'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'child']]] });
  mounted.unmount();
});

test('onSelect ignores a stale key and keeps matching subtree ids', async () => {
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ['root'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  ss.onSelect(null, { key: 'other', subtreeIds: ['other'] });
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  ss.onSelect(null, { key: 'root', subtreeIds: ['root', 'leaf'] });
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'leaf']]] });
  mounted.unmount();
});

test('disabled folder nav ignores and clears a folder query', async () => {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/document/trash',
      fullPath: '/document/trash?folder=root',
      query: { folder: 'root' },
    },
  });
  const Host = defineComponent({
    setup() {
      const treeRef = ref({
        hasKey: async () => true,
        collectSubtreeIds: async (id: string) => [id],
      });
      return useDocumentFolderNav(treeRef, { enabled: false });
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('all');
  expect(ss.forcedCondition).toBeUndefined();
  expect(route.query.folder).toBeUndefined();
  mounted.unmount();
});

test('refreshSubtree ignores a late lookup from before the write', async () => {
  let releaseFirst: ((ids: string[]) => void) | undefined;
  let calls = 0;
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => {
        calls += 1;
        if (calls === 1) {
          return new Promise<string[]>(resolve => {
            releaseFirst = resolve;
          });
        }
        return ['root'];
      },
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  await ss.refreshSubtree();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  releaseFirst?.(['root', 'child']);
  await flushPromises();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  mounted.unmount();
});

test('refreshSubtree recollects the selected folder after a write', async () => {
  let ids = ['root', 'child'];
  const { mounted } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ids,
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root', 'child']]] });
  ids = ['root'];
  await ss.refreshSubtree();
  expect(ss.forcedCondition).toEqual({ And: [['FolderId', 'in', ['root']]] });
  mounted.unmount();
});

test('leaving the documents route does not adopt another path query', async () => {
  const { mounted, route } = mountNav(
    { folder: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ['root'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  route.path = '/document/folders';
  route.query = { folder: 'other' };
  await flushPromises();
  expect(ss.selectedKey).toBe('root');
  mounted.unmount();
});
