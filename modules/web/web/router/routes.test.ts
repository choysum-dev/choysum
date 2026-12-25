// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { menus } from '../menu/menus';
import routes from './routes';
import { NO_LAND_PATH } from './resolveDefaultLandPath';
import { LAND_WAIT_PATH } from './resolveRootRedirect';
import { createPinia, setActivePinia } from 'pinia';
import { createMenuPlugin } from '@/core/web/menu';

test('web routes: root sends guests to login; catch-all uses default land path', () => {
  setActivePinia(createPinia());
  createMenuPlugin().install({
    config: { globalProperties: {} },
    provide() {},
  } as any);
  const root = routes.find(route => route.name === 'Root') as any;
  expect(root).toBeTruthy();
  expect(typeof root.redirect).toBe('function');
  // Unauthenticated (default pinia auth) → guest login, not land path.
  expect(root.redirect()).toEqual({ name: 'login' });

  const catchAll = routes.find(route => route.name === 'CatchAll') as any;
  expect(typeof catchAll.redirect).toBe('function');
  // Unknown path with no grant snapshot waits for land instead of guessing a leaf.
  expect(catchAll.redirect({ path: '/unknown-xyz' })).toBe(LAND_WAIT_PATH);
});

test('web routes: catch-all land readiness errors wait', async () => {
  setActivePinia(createPinia());
  const { useAuthStore } = await import('@/auth/web/stores/auth');
  const auth = useAuthStore();
  auth.tokens = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3_600_000,
    refreshExpiresAt: Date.now() + 7_200_000,
  } as any;
  Object.defineProperty(auth, 'permissionState', {
    configurable: true,
    get() {
      throw new Error('permission down');
    },
  });
  const catchAll = routes.find(route => route.name === 'CatchAll') as any;
  expect(catchAll.redirect({ path: '/unknown-xyz' })).toBe(LAND_WAIT_PATH);
});

test('web routes: registers Error page under GuestLayout and Settings in the shell menus', () => {
  const guest = routes.find(route => route.name === 'GuestLayout') as any;
  const error = guest?.children?.find((route: any) => route.name === 'Error');
  expect(error).toBeTruthy();
  expect(error.path).toBe('error/:code(\\d+)');
  expect(error.meta?.requiresAuth).toBe(false);
  expect(error.meta?.navLoading).toBe('route');
  expect(error.meta?.isAuthPage).toBeUndefined();

  const home = guest?.children?.find((route: any) => route.name === 'Home');
  expect(home).toBeUndefined();
  expect(menus.map((m) => m.id)).toEqual(['web.menu.settings']);
});

test('web routes: GuestLayout and AppLayout use separate shells with expected chrome props', () => {
  const appLayout = routes.find(route => route.name === 'AppLayout') as any;
  expect(appLayout?.props?.showSidebar).toBe(true);
  expect(appLayout?.props?.showFooter).toBe(true);
  expect(appLayout?.props?.showHeader).toBe(true);
  expect(String(appLayout?.component?.toString?.() ?? appLayout?.component)).toContain('ChoyAppShell');

  const guest = routes.find(route => route.name === 'GuestLayout') as any;
  expect(guest?.props?.showFooter).toBe(true);
  expect(guest?.props?.showHeader).toBe(true);
  expect(guest?.props?.showSidebar).toBeUndefined();
  expect(String(guest?.component?.toString?.() ?? guest?.component)).toContain('ChoyGuestShell');
});
