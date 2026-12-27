// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, ref } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useDocumentFolderNav } from './useDocumentFolderNav';

function documentsFullPath(query: Record<string, string>): string {
  const folder = String(query.folder || '').trim();
  return folder ? `/document/documents?folder=${encodeURIComponent(folder)}` : '/document/documents';
}

function mountNav(
  query: Record<string, string>,
  tree: {
    hasKey?: (id: string) => Promise<boolean>;
    collectSubtreeIds?: (id: string) => Promise<string[]>;
  },
) {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: documentsFullPath(query),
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
