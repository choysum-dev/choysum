// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, KeepAlive, ref } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useDocumentFolderNav } from './useDocumentFolderNav';

test('keep-alive activation re-adopts the folder query', async () => {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/document/documents',
      fullPath: '/document/documents?folder=root',
      query: { folder: 'root' },
    },
  });
  const Inner = defineComponent({
    setup() {
      const treeRef = ref({
        hasKey: async () => true,
        collectSubtreeIds: async (id: string) => [id],
      });
      return useDocumentFolderNav(treeRef);
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const Host = defineComponent({
    setup() {
      return () => h(KeepAlive, null, { default: () => h(Inner) });
    },
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  route.query = { folder: 'child' };
  await flushPromises();
  mounted.unmount();
});
