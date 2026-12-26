// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { PermissionState } from '@/auth/web/permission';
import { asyncFnRecorder } from '@/web/web/__tests__/mountApp';
import { authGuard, permissionGuard, registerGuard, setupGuard, type AuthGuardDeps } from './guard';

function depsFor(store: any): AuthGuardDeps {
  return { getAuthStore: () => store };
}

function routesState(routes: string[]): PermissionState {
  return {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes, menus: [], actions: [] } },
    },
  };
}

test('setupGuard sends SetupPending guests to setup', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/login',
      fullPath: '/login?redirect=%2Fauth%2Fusers',
      name: 'login',
      query: { redirect: '/auth/users' },
      meta: { requiresAuth: false, resourceId: 'auth.route.login' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toEqual({
    name: 'setup',
    query: { redirect: '/auth/users' },
    replace: true,
  });
  expect(ensureSetupStateReady.calls.length).toBe(1);
});

test('setupGuard does not probe protected app routes', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/auth/users',
      fullPath: '/auth/users',
      name: 'UserList',
      meta: { requiresAuth: true, resourceId: 'auth.route.user_list' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(ensureSetupStateReady.calls.length).toBe(0);
});

test('setupGuard keeps SetupPending guests on setup', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/setup',
      fullPath: '/setup',
      name: 'setup',
      meta: { requiresAuth: false, resourceId: 'auth.route.setup' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
});

test('setupGuard clears leftover tokens while setup is pending', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const clearAuth = asyncFnRecorder();
  const mockAuthStore = {
    ensureSetupStateReady,
    clearAuth,
    tokens: { refreshToken: 'stale-refresh' },
  };

  const result = await setupGuard(
    {
      path: '/setup',
      fullPath: '/setup',
      name: 'setup',
      meta: { requiresAuth: false, resourceId: 'auth.route.setup' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(clearAuth.calls.length).toBe(1);
});

test('setupGuard keeps a Login that finished while the setup probe was in flight', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const clearAuth = asyncFnRecorder();
  const mockAuthStore = {
    ensureSetupStateReady,
    clearAuth,
    isSetupReady: () => true,
    tokens: { refreshToken: 'fresh-refresh' },
  };

  const result = await setupGuard(
    {
      path: '/setup',
      fullPath: '/setup',
      name: 'setup',
      query: {},
      meta: { requiresAuth: false, resourceId: 'auth.route.setup' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toEqual({ name: 'login', query: {}, replace: true });
  expect(clearAuth.calls.length).toBe(0);
});

test('setupGuard does not send a Ready guest from login back to setup after a stale pending probe', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const clearAuth = asyncFnRecorder();
  const mockAuthStore = {
    ensureSetupStateReady,
    clearAuth,
    isSetupReady: () => true,
    tokens: { refreshToken: 'fresh-refresh' },
  };

  const result = await setupGuard(
    {
      path: '/login',
      fullPath: '/login',
      name: 'login',
      meta: { requiresAuth: false, resourceId: 'auth.route.login' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(clearAuth.calls.length).toBe(0);
});

test('setupGuard sends Ready guests away from setup', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => true);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/setup',
      fullPath: '/setup?redirect=%2Fauth%2Fusers',
      name: 'setup',
      query: { redirect: '/auth/users' },
      meta: { requiresAuth: false, resourceId: 'auth.route.setup' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toEqual({
    name: 'login',
    query: { redirect: '/auth/users' },
    replace: true,
  });
});

test('registerGuard allows setup-pending guests to stay on register', async () => {
  const result = await registerGuard(
    {
      path: '/register',
      fullPath: '/register',
      name: 'register',
      query: {},
      meta: { requiresAuth: false, resourceId: 'auth.route.register' },
    } as any,
    {} as any,
    depsFor({ ensureSetupStateReady: async () => false }),
  );
  expect(result).toBe(true);
});

test('registerGuard sends Ready guests to login when self-registration is off', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => true);
  const loadPublicAuthPolicy = asyncFnRecorder(() => ({
    AllowSelfRegistration: false,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  }));
  const result = await registerGuard(
    {
      path: '/register',
      fullPath: '/register',
      name: 'register',
      query: {},
      meta: { requiresAuth: false, resourceId: 'auth.route.register' },
    } as any,
    {} as any,
    depsFor({ ensureSetupStateReady, loadPublicAuthPolicy })
  );
  expect(result).toEqual({ name: 'login', query: {}, replace: true });
});

test('registerGuard treats /web/register and setup-pending probes as register routes', async () => {
  expect(
    await registerGuard(
      { path: '/web/register/', fullPath: '/web/register', name: 'other', query: {}, meta: {} } as any,
      {} as any,
      depsFor({}),
    ),
  ).toBe(true);
  expect(
    await registerGuard(
      { path: '/register', fullPath: '/register', name: 'register', query: {}, meta: {} } as any,
      {} as any,
      depsFor({
        ensureSetupStateReady: async () => {
          throw new Error('setup probe failed');
        },
      }),
    ),
  ).toBe(true);
  expect(
    await registerGuard(
      { path: '/login', fullPath: '/login', name: 'login', query: {}, meta: {} } as any,
      {} as any,
      depsFor({}),
    ),
  ).toBe(true);
});

test('registerGuard allows register when the public policy probe throws', async () => {
  expect(
    await registerGuard(
      { path: '/register', fullPath: '/register', name: 'register', query: {}, meta: {} } as any,
      {} as any,
      depsFor({
        ensureSetupStateReady: async () => true,
        loadPublicAuthPolicy: async () => {
          throw new Error('policy down');
        },
      }),
    ),
  ).toBe(true);
});

test('registerGuard allows register when self-registration is on', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => true);
  const loadPublicAuthPolicy = asyncFnRecorder(() => ({
    AllowSelfRegistration: true,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  }));
  const result = await registerGuard(
    {
      path: '/register',
      fullPath: '/register',
      name: 'register',
      query: {},
      meta: { requiresAuth: false, resourceId: 'auth.route.register' },
    } as any,
    {} as any,
    depsFor({ ensureSetupStateReady, loadPublicAuthPolicy })
  );
  expect(result).toBe(true);
});

test('setupGuard allows Ready guests on login', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => true);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/login',
      fullPath: '/login',
      name: 'login',
      meta: { requiresAuth: false, resourceId: 'auth.route.login' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
});

test('setupGuard ignores probe failures', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => {
    throw new Error('unavailable');
  });
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/login',
      fullPath: '/login',
      name: 'login',
      meta: { requiresAuth: false },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
});

test('setupGuard skips /web/error routes without probing', async () => {
  const ensureSetupStateReady = asyncFnRecorder(() => false);
  const mockAuthStore = { ensureSetupStateReady };

  const result = await setupGuard(
    {
      path: '/web/error/403',
      fullPath: '/web/error/403',
      name: 'error',
      meta: { requiresAuth: false },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(ensureSetupStateReady.calls.length).toBe(0);
});

test('setupGuard allows shell when ensureSetupStateReady is missing', async () => {
  const result = await setupGuard(
    {
      path: '/login',
      fullPath: '/login',
      name: 'login',
      meta: { requiresAuth: false },
    } as any,
    {} as any,
    depsFor({})
  );

  expect(result).toBe(true);
});

test('authGuard allows authenticated users on public error routes', async () => {
  const ensureAuthReady = asyncFnRecorder();
  const mockAuthStore = {
    ensureAuthReady,
    isAuthenticated: true,
  };

  const result = await authGuard(
    {
      path: '/error/403',
      fullPath: '/error/403?from=/auth/users',
      meta: { requiresAuth: false },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(ensureAuthReady.calls.length).toBe(0);
});

test('authGuard redirects unauthenticated users to login', async () => {
  const ensureAuthReady = asyncFnRecorder();
  const mockAuthStore = {
    ensureAuthReady,
    isAuthenticated: false,
  };

  const result = await authGuard(
    {
      path: '/auth/users',
      fullPath: '/auth/users?page=1',
      meta: { requiresAuth: true },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(ensureAuthReady.calls.length).toBe(1);
  expect(result).toEqual({
    path: '/login',
    query: { redirect: '/auth/users?page=1' },
    replace: true,
  });
});

test('permissionGuard redirects to 403 when resource is not allowed', async () => {
  const loadPermissionState = asyncFnRecorder();
  const mockAuthStore = {
    isAuthenticated: true,
    loadPermissionState,
    permissionState: routesState([]),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/auth/users',
      fullPath: '/auth/users',
      meta: { requiresAuth: true, resourceId: 'auth.route.user_list' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(loadPermissionState.calls).toEqual([[false]]);
  expect(result).toEqual({
    path: '/error/403',
    query: {
      reason: 'permission',
      message: 'PermissionDenied',
      from: '/auth/users',
    },
    replace: true,
  });
});

test('permissionGuard allows route when no resource id is declared', async () => {
  const loadPermissionState = asyncFnRecorder();
  const mockAuthStore = {
    isAuthenticated: true,
    loadPermissionState,
    permissionState: routesState([]),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/public/help',
      fullPath: '/public/help',
      meta: { requiresAuth: true },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(loadPermissionState.calls.length).toBe(0);
});

test('permissionGuard bypasses /error/** routes to avoid redirect loop', async () => {
  const loadPermissionState = asyncFnRecorder();
  const mockAuthStore = {
    isAuthenticated: false,
    loadPermissionState,
    permissionState: null,
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/error/403',
      fullPath: '/error/403?from=/auth/users',
      meta: { requiresAuth: true, resourceId: 'auth.route.user_list' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(loadPermissionState.calls.length).toBe(0);
});

test('permissionGuard bypasses public route when requiresAuth=false', async () => {
  const loadPermissionState = asyncFnRecorder();
  const mockAuthStore = {
    isAuthenticated: true,
    loadPermissionState,
    permissionState: routesState([]),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/login',
      fullPath: '/login',
      meta: { requiresAuth: false, resourceId: 'auth.route.login' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(loadPermissionState.calls.length).toBe(0);
});

test('permissionGuard delegates unauthenticated case to authGuard path', async () => {
  const loadPermissionState = asyncFnRecorder();
  const mockAuthStore = {
    isAuthenticated: false,
    loadPermissionState,
    permissionState: routesState([]),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/auth/users',
      fullPath: '/auth/users',
      meta: { requiresAuth: true, resourceId: 'auth.route.user_list' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toBe(true);
  expect(loadPermissionState.calls.length).toBe(0);
});

test('permissionGuard sends denied routes to Error (no /home soft-land)', async () => {
  const mockAuthStore = {
    isAuthenticated: true,
    loadPermissionState: asyncFnRecorder(),
    permissionState: routesState(['auth.route.user_list']),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/meta/modules',
      fullPath: '/meta/modules',
      meta: { requiresAuth: true, resourceId: 'meta.route.module_board' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toEqual({
    path: '/error/403',
    query: {
      reason: 'permission',
      message: 'PermissionDenied',
      from: '/meta/modules',
    },
    replace: true,
  });
});

test('permissionGuard denied create-only grant still goes to Error without soft-land', async () => {
  const mockAuthStore = {
    isAuthenticated: true,
    loadPermissionState: asyncFnRecorder(),
    permissionState: routesState(['auth.route.field_rule_create']),
    identity: { metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] } },
  };

  const result = await permissionGuard(
    {
      path: '/auth/users',
      fullPath: '/auth/users',
      meta: { requiresAuth: true, resourceId: 'auth.route.user_list' },
    } as any,
    {} as any,
    depsFor(mockAuthStore)
  );

  expect(result).toEqual({
    path: '/error/403',
    query: {
      reason: 'permission',
      message: 'PermissionDenied',
      from: '/auth/users',
    },
    replace: true,
  });
});
