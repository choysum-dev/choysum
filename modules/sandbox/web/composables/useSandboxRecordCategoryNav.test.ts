// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import * as VueRouter from 'vue-router';
const createFeStubRouter = (VueRouter as any).createFeStubRouter;
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useSandboxRecordCategoryNav } from './useSandboxRecordCategoryNav';

function recordsFullPath(query: Record<string, string>): string {
  const category = String(query.category || '').trim();
  return category ? `/sandbox/records?category=${encodeURIComponent(category)}` : '/sandbox/records';
}

function mountNav(query: Record<string, string>, tree: {
  hasKey?: (id: string) => Promise<boolean>;
  collectSubtreeIds?: (id: string) => Promise<string[]>;
}) {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: recordsFullPath(query),
      query,
    },
  });
  const Host = defineComponent({
    setup() {
      const treeRef = ref(tree);
      return useSandboxRecordCategoryNav(treeRef);
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  return { mounted, route, router };
}

test('invalid category query falls back to All and clears the query', async () => {
  const { mounted, route } = mountNav(
    { category: 'does-not-exist' },
    {
      hasKey: async (id: string) => id === 'root',
      collectSubtreeIds: async (id: string) => [id],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('all');
  expect(ss.forcedCondition).toBeUndefined();
  expect(route.query.category).toBeUndefined();
  mounted.unmount();
});

test('unchanged category query does not replace the route', async () => {
  const { router } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      query: {},
    },
  });
  let replaceCalls = 0;
  const origReplace = router.replace.bind(router);
  router.replace = ((to: unknown) => {
    replaceCalls += 1;
    return origReplace(to);
  }) as typeof router.replace;
  const Host = defineComponent({
    setup() {
      const treeRef = ref({
        hasKey: async () => true,
        collectSubtreeIds: async (id: string) => [id],
      });
      return useSandboxRecordCategoryNav(treeRef);
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  expect(replaceCalls).toBe(0);
  mounted.unmount();
});

test('valid category query keeps subtree forcedCondition', async () => {
  const { mounted } = mountNav(
    { category: 'root' },
    {
      hasKey: async () => true,
      collectSubtreeIds: async () => ['root', 'child'],
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('root');
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['root', 'child']]] });
  mounted.unmount();
});

test('owner route query change updates selectedKey and forcedCondition', async () => {
  const { mounted, router } = mountNav(
    {},
    {
      hasKey: async () => true,
      collectSubtreeIds: async (id: string) => (id === 'root' ? ['root', 'child'] : [id]),
    },
  );
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('all');

  await router.push({ path: '/sandbox/records', query: { category: 'root' } });
  await flushPromises();
  expect(ss.selectedKey).toBe('root');
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['root', 'child']]] });
  mounted.unmount();
});

test('KeepAlive reactivation adopts the current category query', async () => {
  const { router, route } = createFeStubRouter({
    route: {
      path: '/sandbox/records',
      fullPath: '/sandbox/records',
      query: {},
    },
  });
  const showList = ref(true);
  const tree = {
    hasKey: async () => true,
    collectSubtreeIds: async (id: string) => (id === 'root' ? ['root', 'child'] : [id]),
  };
  const listApi: { current: ReturnType<typeof useSandboxRecordCategoryNav> | null } = {
    current: null,
  };
  const ListPage = defineComponent({
    name: 'CategoryListPage',
    setup() {
      const treeRef = ref(tree);
      const nav = useSandboxRecordCategoryNav(treeRef);
      listApi.current = nav;
      return () => h('div', String(nav.selectedKey.value || ''));
    },
  });
  const Host = defineComponent({
    name: 'CategoryKeepAliveHost',
    setup() {
      return () =>
        h(KeepAlive, null, {
          default: () => (showList.value ? h(ListPage) : h('div', 'other')),
        });
    },
  });
  const mounted = mountApp(Host as any, { plugins: [router] });
  await flushPromises();
  expect(listApi.current?.selectedKey.value).toBe('all');

  showList.value = false;
  await nextTick();
  await router.push({ path: '/sandbox/records/kanban', query: { category: 'root' } });
  await flushPromises();
  expect(listApi.current?.selectedKey.value).toBe('all');
  expect(route.query.category).toBe('root');

  await router.push({ path: '/sandbox/records', query: { category: 'root' } });
  showList.value = true;
  await flushPromises();
  await nextTick();
  expect(listApi.current?.selectedKey.value).toBe('root');
  expect(listApi.current?.forcedCondition.value).toEqual({
    And: [['CategoryId', 'in', ['root', 'child']]],
  });
  mounted.unmount();
});

test('missing tree, collect fallback, and onSelect keep the selected key', async () => {
  const { router } = createFeStubRouter({
    route: { path: '/sandbox/records', fullPath: '/sandbox/records?category=root', query: { category: ['root'] } },
  });
  const treeRef = ref<any>(null);
  const Host = defineComponent({
    setup() {
      return useSandboxRecordCategoryNav(treeRef);
    },
    template: '<div>{{ selectedKey }}</div>',
  });
  const mounted = mountApp(Host, { plugins: [router] });
  await flushPromises();
  const ss = mounted.setupState() as any;
  expect(ss.selectedKey).toBe('root');
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['root']]] });
  ss.onSelect(null, { key: 'root', subtreeIds: null as any });
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['root']]] });

  treeRef.value = {
    hasKey: async () => {
      throw new Error('hasKey failed');
    },
    collectSubtreeIds: async () => {
      throw new Error('collect failed');
    },
  };
  ss.selectedKey = 'root';
  await flushPromises();
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['root']]] });

  treeRef.value = {};
  ss.selectedKey = 'leaf';
  await flushPromises();
  expect(ss.forcedCondition).toEqual({ And: [['CategoryId', 'in', ['leaf']]] });
  mounted.unmount();
});

