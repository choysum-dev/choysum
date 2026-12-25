// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { createMenuPlugin } from '@/core/web/menu';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { defineComponent, h } from 'vue';
import { NO_LAND_PATH } from './resolveDefaultLandPath';
import {
  hasRuntimeLandReady,
  hasRuntimeRouteGrantSnapshot,
  resolveRuntimeDefaultLandPath,
} from './resolveRuntimeDefaultLandPath';

describe('resolveRuntimeDefaultLandPath', () => {
  test('grant snapshot helpers fail closed without pinia', () => {
    setActivePinia(undefined as any);
    expect(hasRuntimeRouteGrantSnapshot()).toBe(false);
    expect(hasRuntimeLandReady()).toBe(false);
  });

  test('land path falls back when menu lookup throws', () => {
    setActivePinia(createPinia());
    expect(resolveRuntimeDefaultLandPath()).toBe(NO_LAND_PATH);
  });

  test('land path falls back when the installed menu tree throws', () => {
    setActivePinia(createPinia());
    const plugin = createMenuPlugin();
    plugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    const previous = plugin.manager.getMenus.bind(plugin.manager);
    plugin.manager.getMenus = () => {
      throw new Error('menus down');
    };
    try {
      expect(resolveRuntimeDefaultLandPath()).toBe(NO_LAND_PATH);
    } finally {
      plugin.manager.getMenus = previous;
    }
  });

  test('falls back to the Error page without menu injection', () => {
    setActivePinia(createPinia());
    const empty = createMenuPlugin();
    empty.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe(NO_LAND_PATH);
  });

  test('picks first menu leaf and skips route-denied paths via canNavigate', async () => {
    const createFeStubRouter = (await import('vue-router') as any).createFeStubRouter;
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'denied.menu',
      title: 'Denied',
      path: '/denied',
      order: 1,
    } as any);
    menuPlugin.manager.addMenu({
      id: 'ok.menu',
      title: 'Ok',
      path: '/ok',
      order: 2,
    } as any);

    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/', fullPath: '/', meta: {} },
    });
    // FE stub resolve ignores a routes table; map path → resourceId for canRoute.
    const resourceByPath: Record<string, string> = {
      '/denied': 'route.denied',
      '/ok': 'route.ok',
    };
    router.resolve = (to: unknown) => {
      const path = typeof to === 'string' ? to : String((to as any)?.path || '/');
      return {
        path,
        fullPath: path,
        href: path,
        name: undefined,
        query: {},
        params: {},
        matched: [{ path }],
        meta: { resourceId: resourceByPath[path] },
      };
    };

    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).isAuthenticated = true;
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: {
        '*': { ui: { routes: ['route.ok'], menus: ['*'], actions: [] } },
      },
    };
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };

    const Host = defineComponent({
      setup() {
        const path = resolveRuntimeDefaultLandPath();
        return () => h('div', { 'data-path': path });
      },
    });

    const mounted = mountApp(Host as any, {
      plugins: [menuPlugin, pinia, router],
    });
    await flushPromises();
    expect(mounted.q('[data-path]')?.getAttribute('data-path')).toBe('/ok');
    mounted.unmount();
  });

  test('skips leaves when router.resolve throws and continues to next leaf', async () => {
    const createFeStubRouter = (await import('vue-router') as any).createFeStubRouter;
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'boom.menu',
      title: 'Boom',
      path: '/boom',
      order: 1,
    } as any);
    menuPlugin.manager.addMenu({
      id: 'ok.menu',
      title: 'Ok',
      path: '/ok',
      order: 2,
    } as any);

    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/', fullPath: '/', meta: {} },
    });
    router.resolve = (to: unknown) => {
      const path = typeof to === 'string' ? to : String((to as any)?.path || '/');
      if (path === '/boom') throw new Error('resolve failed');
      return {
        path,
        fullPath: path,
        href: path,
        name: undefined,
        query: {},
        params: {},
        matched: [{ path }],
        meta: { resourceId: 'route.ok' },
      };
    };

    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).isAuthenticated = true;
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: { '*': { ui: { routes: ['*'], menus: ['*'], actions: [] } } },
    };
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };

    const Host = defineComponent({
      setup() {
        const path = resolveRuntimeDefaultLandPath();
        return () => h('div', { 'data-path': path });
      },
    });

    const mounted = mountApp(Host as any, {
      plugins: [menuPlugin, pinia, router],
    });
    await flushPromises();
    expect(mounted.q('[data-path]')?.getAttribute('data-path')).toBe('/ok');
    mounted.unmount();
  });

  test('uses installed menu even when the store cannot call useRoute', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'only.menu',
      title: 'Only',
      path: '/only',
      order: 1,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);

    const Host = defineComponent({
      setup() {
        const path = resolveRuntimeDefaultLandPath();
        return () => h('div', { 'data-path': path });
      },
    });

    const mounted = mountApp(Host as any, {
      plugins: [menuPlugin, pinia],
    });
    await flushPromises();
    expect(mounted.q('[data-path]')?.getAttribute('data-path')).toBe('/only');
    mounted.unmount();
  });

  test('reads menus during a router-style callback with no component instance', () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/companies');
  });

  test('does not fail-closed when persist snapshot is empty and useRouter is unavailable', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).isAuthenticated = true;
    (auth as any).permissionState = { permStateVersion: 0, byCompany: {} };
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/companies');
  });

  test('does not fail-closed when persist snapshot is empty even if useRouter works', async () => {
    const createFeStubRouter = (await import('vue-router') as any).createFeStubRouter;
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/', fullPath: '/', meta: {} },
    });
    router.resolve = () => ({
      path: '/base/companies',
      fullPath: '/base/companies',
      href: '/base/companies',
      name: undefined,
      query: {},
      params: {},
      matched: [{ path: '/base/companies' }],
      meta: { resourceId: 'base.route.company_list' },
    });
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).isAuthenticated = true;
    (auth as any).permissionState = { permStateVersion: 0, byCompany: {} };

    const Host = defineComponent({
      setup() {
        const path = resolveRuntimeDefaultLandPath();
        return () => h('div', { 'data-path': path });
      },
    });
    const mounted = mountApp(Host as any, {
      plugins: [menuPlugin, pinia, router],
    });
    await flushPromises();
    expect(mounted.q('[data-path]')?.getAttribute('data-path')).toBe('/base/companies');
    mounted.unmount();
  });

  test('does not fail-closed when grants exist but useRouter has no resolve', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).isAuthenticated = true;
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: { '*': { ui: { routes: ['*'], menus: ['*'], actions: [] } } },
    };
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    // Sync redirect: FE stub useRouter throws; production injects undefined.
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/companies');
  });

  test('lands on first declared leaf even when permission has hidden the tree', () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
      hidden: true,
      meta: { __permBaseHidden: false },
    } as any);
    menuPlugin.manager.addMenu({
      id: 'meta.menu.board',
      title: 'Board',
      path: '/meta/modules',
      order: 2,
      hidden: true,
      meta: { __permBaseHidden: false },
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/companies');
  });

  test('projects unhidden menus from the grant snapshot before DFS', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company_list',
      title: 'Company',
      path: '/base/companies',
      order: 1,
    } as any);
    menuPlugin.manager.addMenu({
      id: 'auth.menu.user_list',
      title: 'Users',
      path: '/auth/users',
      order: 2,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: {
        '*': {
          ui: {
            routes: ['auth.route.user_list'],
            menus: ['auth.menu.user_list'],
            actions: [],
          },
        },
      },
    };
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/auth/users');
  });

  test('skips permission-hidden leaves once a grant snapshot exists', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
      hidden: true,
      meta: { __permBaseHidden: false },
    } as any);
    menuPlugin.manager.addMenu({
      id: 'base.menu.address',
      title: 'Address',
      path: '/base/addresses',
      order: 2,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: { '*': { ui: { routes: ['*'], menus: ['base.menu.address'], actions: [] } } },
    };
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/addresses');
  });

  test('menus-only grant snapshot still respects projected hidden without canRoute', async () => {
    const menuPlugin = createMenuPlugin();
    menuPlugin.manager.addMenu({
      id: 'base.menu.company',
      title: 'Company',
      path: '/base/companies',
      order: 1,
      hidden: true,
      meta: { __permBaseHidden: false },
    } as any);
    menuPlugin.manager.addMenu({
      id: 'base.menu.address',
      title: 'Address',
      path: '/base/addresses',
      order: 2,
    } as any);
    const pinia = createPinia();
    setActivePinia(pinia);
    const { useAuthStore } = await import('@/auth/web/stores/auth');
    const auth = useAuthStore(pinia);
    (auth as any).identity = { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } };
    (auth as any).permissionState = {
      permStateVersion: 1,
      byCompany: { '*': { ui: { routes: [], menus: ['base.menu.address'], actions: [] } } },
    };
    menuPlugin.install({
      config: { globalProperties: {} },
      provide() {},
    } as any);
    expect(resolveRuntimeDefaultLandPath()).toBe('/base/addresses');
  });
});
