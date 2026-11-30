// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { createMenuPlugin } from '@/core/web/menu';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useBreadcrumbStore } from '@/web/web/stores/breadcrumbStore';
import { useMenuStore } from '@/web/web/stores/menuStore';
import { openRelatedRecord } from './openRelatedRecord';
import { useRecordSetStore } from '@/web/web/stores/recordSetStore';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('openRelatedRecord clears the pager session and pushes the target', () => {
  setActivePinia(createPinia());
  const recordSet = useRecordSetStore();
  recordSet.seed({
    key: 'k',
    model: 'base.Company',
    condition: {},
    total: 2,
    index: 0,
    ids: ['a', 'b'],
    windowStart: 0,
  });
  expect(recordSet.hasActive).toBe(true);

  const pushed: unknown[] = [];
  openRelatedRecord({
    router: { push: to => pushed.push(to) },
    to: { name: 'CompanyDetail', params: { id: 'parent' } },
  });

  expect(recordSet.hasActive).toBe(false);
  expect(pushed).toEqual([{ name: 'CompanyDetail', params: { id: 'parent' } }]);
});

test('openRelatedRecord accepts a string path', () => {
  setActivePinia(createPinia());
  const pushed: unknown[] = [];
  openRelatedRecord({
    router: { push: to => pushed.push(to) },
    to: '/auth/roles/r1',
  });
  expect(pushed).toEqual(['/auth/roles/r1']);
});

test('openRelatedRecord still pushes when Pinia is unavailable', () => {
  // Clear any leftover Pinia from prior tests so retain/clear catch paths run.
  setActivePinia(undefined as any);
  const pushed: unknown[] = [];
  openRelatedRecord({
    router: { push: to => pushed.push(to) },
    to: '/auth/roles/r2',
  });
  expect(pushed).toEqual(['/auth/roles/r2']);
});

test('openRelatedRecord swallows rejected navigation promises', async () => {
  setActivePinia(createPinia());
  openRelatedRecord({
    router: { push: () => Promise.reject(new Error('aborted')) },
    to: '/auth/roles/r3',
  });
  await Promise.resolve();
  await Promise.resolve();
  expect(true).toBe(true);
});

function installCrossAppMenus() {
  const menuPlugin = createMenuPlugin();
  menuPlugin.manager.addMenu({
    id: 'settings',
    title: 'Settings',
    children: [
      {
        id: 'audit-app',
        title: 'audit',
        children: [
          { id: 'record-events', title: 'Record Events', path: '/audit/record-events' },
        ],
      },
    ],
  } as any);
  menuPlugin.manager.addMenu({
    id: 'auth',
    title: 'Access Control',
    children: [{ id: 'users', title: 'User List', path: '/auth/users' }],
  } as any);
  return menuPlugin;
}

async function mountMenuShell(path: string) {
  const menuPlugin = installCrossAppMenus();
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path, fullPath: path, meta: { pageTitle: 'Record Event' } },
  });
  const Host = defineComponent({
    setup() {
      useMenuStore().bindRouteFromInjection();
      useBreadcrumbStore();
      return () => h('div');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [menuPlugin, pinia, router] });
  await flushPromises();
  await nextTick();
  return { router, mounted };
}

test('openRelatedRecord pushes the target page under the source menu leaf', async () => {
  const { router, mounted } = await mountMenuShell('/audit/record-events/e1');
  const menuStore = useMenuStore();
  const crumbs = useBreadcrumbStore();
  expect(menuStore.activeMenu?.id).toBe('record-events');

  openRelatedRecord({
    router,
    to: { path: '/auth/users/u1', meta: { pageTitle: 'User' } },
  });
  await flushPromises();
  await nextTick();

  expect(router.currentRoute.value.path).toBe('/auth/users/u1');
  expect(menuStore.activeMenu?.id).toBe('record-events');
  expect(crumbs.breadcrumbStack.map((item) => item.kind)).toEqual([
    'app',
    'folder',
    'menu',
    'page',
    'page',
  ]);
  expect(crumbs.breadcrumbStack[0]?.menuId).toBe('settings');
  expect(crumbs.breadcrumbStack[2]?.menuId).toBe('record-events');
  expect(crumbs.breadcrumbStack[crumbs.breadcrumbStack.length - 1]?.path).toBe('/auth/users/u1');
  expect(crumbs.breadcrumbStack.map((item) => item.title)).not.toContain('Access Control');

  // A later plain navigation follows the destination menu again.
  await router.push('/auth/users');
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');
  expect(crumbs.breadcrumbStack.map((item) => item.menuId)).toEqual(['auth', 'users']);

  mounted.unmount();
});

test('openRelatedRecord clears an unconsumed retain when push succeeds without a path change', async () => {
  const { router, mounted } = await mountMenuShell('/audit/record-events/e1');
  const menuStore = useMenuStore();
  menuStore.setActiveMenu(menuStore.getMenu('record-events')!);
  expect(menuStore.activeMenu?.id).toBe('record-events');

  openRelatedRecord({
    router,
    to: { path: '/audit/record-events/e1', query: { tab: 'details' } },
  });
  await flushPromises();
  await nextTick();

  // Path unchanged → retain must not leak into the next navigation.
  await router.push('/auth/users');
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');

  mounted.unmount();
});

test('openRelatedRecord cancels retain when router.push throws synchronously', async () => {
  const { router, mounted } = await mountMenuShell('/audit/record-events/e1');
  const menuStore = useMenuStore();
  menuStore.setActiveMenu(menuStore.getMenu('record-events')!);

  const push = router.push.bind(router);
  router.push = () => {
    throw new Error('No match for UserDetail');
  };
  expect(() =>
    openRelatedRecord({
      router,
      to: { name: 'UserDetail', params: { id: 'u1' } },
    }),
  ).toThrow(/UserDetail/);

  router.push = push;
  await router.push('/auth/users');
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');

  mounted.unmount();
});

test('openRelatedRecord overlapping opens cancel only their own retain attempt', async () => {
  const { router, mounted } = await mountMenuShell('/audit/record-events/e1');
  const menuStore = useMenuStore();
  menuStore.setActiveMenu(menuStore.getMenu('record-events')!);

  let resolveFirst: ((v?: unknown) => void) | undefined;
  const firstPush = new Promise(resolve => {
    resolveFirst = resolve;
  });
  const push = router.push.bind(router);
  let call = 0;
  router.push = (to: unknown) => {
    call += 1;
    if (call === 1) return firstPush;
    return push(to);
  };

  openRelatedRecord({ router, to: '/auth/users/u1' });
  openRelatedRecord({ router, to: '/auth/users/u2' });
  await flushPromises();
  expect(router.currentRoute.value.path).toBe('/auth/users/u2');
  expect(menuStore.activeMenu?.id).toBe('record-events');

  resolveFirst?.();
  await flushPromises();
  // Settling the superseded first open must not unlock the consumed second retain.
  expect(menuStore.activeMenu?.id).toBe('record-events');

  router.push = push;
  await router.push('/auth/users');
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');

  mounted.unmount();
});

test('openRelatedRecord does not pin the source menu when navigation fails', async () => {
  const { router, mounted } = await mountMenuShell('/audit/record-events/e1');
  const menuStore = useMenuStore();
  expect(menuStore.activeMenu?.id).toBe('record-events');

  const push = router.push.bind(router);
  router.push = () => Promise.reject(new Error('aborted'));
  openRelatedRecord({
    router,
    to: '/auth/users/u1',
  });
  await flushPromises();
  expect(menuStore.activeMenu?.id).toBe('record-events');
  expect(router.currentRoute.value.path).toBe('/audit/record-events/e1');

  router.push = push;
  await router.push('/auth/users/u1');
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');

  mounted.unmount();
});

function installAuthBaseMenus() {
  const menuPlugin = createMenuPlugin();
  menuPlugin.manager.addMenu({
    id: 'auth',
    title: 'Access Control',
    children: [{ id: 'users', title: 'User List', path: '/auth/users' }],
  } as any);
  menuPlugin.manager.addMenu({
    id: 'base',
    title: 'Master Data',
    children: [
      { id: 'company', title: 'Company', path: '/base/companies' },
      { id: 'currency', title: 'Currency', path: '/base/currencies' },
    ],
  } as any);
  return menuPlugin;
}

async function mountAuthBaseShell(path: string, pageTitle = 'Details') {
  const menuPlugin = installAuthBaseMenus();
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path, fullPath: path, meta: { pageTitle } },
  });
  const Host = defineComponent({
    setup() {
      useMenuStore().bindRouteFromInjection();
      useBreadcrumbStore();
      return () => h('div');
    },
  });
  const mounted = mountApp(Host as any, { plugins: [menuPlugin, pinia, router] });
  await flushPromises();
  await nextTick();
  return { router, mounted };
}

test('in-trail breadcrumb/back keeps source leaf after cross-menu related opens', async () => {
  const { router, mounted } = await mountAuthBaseShell('/auth/users/u1', 'User');
  const menuStore = useMenuStore();
  const crumbs = useBreadcrumbStore();
  expect(menuStore.activeMenu?.id).toBe('users');

  openRelatedRecord({
    router,
    to: { path: '/base/companies/c1', meta: { pageTitle: 'Company' } },
  });
  await flushPromises();
  await nextTick();
  openRelatedRecord({
    router,
    to: { path: '/base/currencies/cur1', meta: { pageTitle: 'Currency' } },
  });
  await flushPromises();
  await nextTick();

  expect(menuStore.activeMenu?.id).toBe('users');
  expect(crumbs.breadcrumbStack.map((item) => item.path)).toEqual([
    '',
    '/auth/users',
    '/auth/users/u1',
    '/base/companies/c1',
    '/base/currencies/cur1',
  ]);

  // Plain path navigation to a middle trail page (breadcrumb / Back) must not
  // rematch Master Data → Company.
  await router.push('/base/companies/c1');
  await flushPromises();
  await nextTick();

  expect(router.currentRoute.value.path).toBe('/base/companies/c1');
  expect(menuStore.activeMenu?.id).toBe('users');
  expect(crumbs.breadcrumbStack.map((item) => item.kind)).toEqual([
    'app',
    'menu',
    'page',
    'page',
  ]);
  expect(crumbs.breadcrumbStack[0]?.menuId).toBe('auth');
  expect(crumbs.breadcrumbStack[1]?.menuId).toBe('users');
  expect(crumbs.breadcrumbStack.map((item) => item.path)).toEqual([
    '',
    '/auth/users',
    '/auth/users/u1',
    '/base/companies/c1',
  ]);
  expect(crumbs.breadcrumbStack.map((item) => item.title)).not.toContain('Master Data');

  mounted.unmount();
});

test('plain navigation off the related-record trail rematches the destination menu', async () => {
  const { router, mounted } = await mountAuthBaseShell('/auth/users/u1', 'User');
  const menuStore = useMenuStore();
  const crumbs = useBreadcrumbStore();

  openRelatedRecord({
    router,
    to: { path: '/base/companies/c1', meta: { pageTitle: 'Company' } },
  });
  await flushPromises();
  await nextTick();
  expect(menuStore.activeMenu?.id).toBe('users');

  // Company list is not on the trail (only /base/companies/c1 is) → unlock.
  await router.push('/base/companies');
  await flushPromises();
  await nextTick();

  expect(menuStore.activeMenu?.id).toBe('company');
  expect(crumbs.breadcrumbStack.map((item) => item.menuId)).toEqual(['base', 'company']);

  mounted.unmount();
});
