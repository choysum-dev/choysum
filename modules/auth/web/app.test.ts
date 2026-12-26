// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createAuthInterceptor } from '@/core/web/rpc/interceptors/auth';
import { getTokenProvider, setTokenProvider } from '@/core/web/rpc/providers';
import { setupTokenProvider } from './setup_token_provider';

type Call = { args: unknown[] };

function makeFn() {
  const calls: Call[] = [];
  let impl: ((...args: any[]) => any) | undefined;
  const fn = (...args: any[]) => {
    calls.push({ args });
    return impl ? impl(...args) : undefined;
  };
  return {
    fn,
    calls,
    reject(err: unknown) {
      impl = async () => {
        throw err;
      };
    },
    impl(next: (...args: any[]) => any) {
      impl = next;
    },
  };
}

function buildMockAuthStore(overrides: Record<string, unknown> = {}) {
  return {
    tokens: null as null | { accessToken: string; refreshToken: string; expiresAt: number },
    shouldRefreshToken: false,
    refreshToken: makeFn().fn,
    logout: makeFn().fn,
    isAuthenticated: false,
    identity: null,
    permissionState: null,
    loadPermissionState: makeFn().fn,
    clearAuth: makeFn().fn,
    getCsrfToken: () => null,
    isSetupReady: () => true,
    ...overrides,
  };
}

test('setupTokenProvider: uses console.warn (not console.error) when token refresh fails', async () => {
  setTokenProvider(null);
  const refreshToken = makeFn();
  refreshToken.reject(new Error('token signature is invalid'));
  const mockAuthStore = buildMockAuthStore({
    tokens: { accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: Date.now() + 1000 },
    refreshToken: refreshToken.fn,
  });

  const prevWarn = console.warn;
  const prevError = console.error;
  const warnCalls: unknown[][] = [];
  const errorCalls: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnCalls.push(args);
  };
  console.error = (...args: unknown[]) => {
    errorCalls.push(args);
  };

  try {
    setupTokenProvider(mockAuthStore as any);
    const provider = getTokenProvider();
    expect(provider).toBeTruthy();
    const result = await provider!.refreshToken();
    expect(result).toBe(false);
    expect(warnCalls.length).toBe(1);
    expect(String(warnCalls[0]?.[0])).toContain('[Auth] Token refresh failed:');
    const refreshErrorCalls = errorCalls.filter(args => typeof args[0] === 'string' && String(args[0]).includes('Token refresh failed'));
    expect(refreshErrorCalls.length).toBe(0);
  } finally {
    console.warn = prevWarn;
    console.error = prevError;
    setTokenProvider(null);
  }
});

test('setupTokenProvider: returns false when token refresh fails', async () => {
  setTokenProvider(null);
  const refreshToken = makeFn();
  const mockAuthStore = buildMockAuthStore({
    tokens: { accessToken: 'old-access', refreshToken: 'old-refresh', expiresAt: Date.now() + 1000 },
    refreshToken: refreshToken.fn,
  });
  refreshToken.impl(async () => {
    mockAuthStore.tokens = null;
    throw new Error('token signature is invalid');
  });

  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    setupTokenProvider(mockAuthStore as any);
    const provider = getTokenProvider();
    const result = await provider!.refreshToken();
    expect(result).toBe(false);
  } finally {
    console.warn = prevWarn;
    setTokenProvider(null);
  }
});

test('setupTokenProvider: skips leftover token refresh until setup is Ready', async () => {
  setTokenProvider(null);
  const refreshToken = makeFn();
  const mockAuthStore = buildMockAuthStore({
    tokens: { accessToken: 'stale-access', refreshToken: 'stale-refresh', expiresAt: Date.now() - 1000 },
    shouldRefreshToken: true,
    refreshToken: refreshToken.fn,
    isSetupReady: () => false,
  });

  setupTokenProvider(mockAuthStore as any);
  const provider = getTokenProvider();
  expect(await provider!.getToken()).toBe('stale-access');
  expect(await provider!.shouldRefreshToken?.()).toBe(false);
  expect(await provider!.refreshToken()).toBe(false);
  expect(refreshToken.calls.length).toBe(0);
  setTokenProvider(null);
});

test('setupTokenProvider: attaches the access token after Login even if setup cache was cleared', async () => {
  setTokenProvider(null);
  const mockAuthStore = buildMockAuthStore({
    tokens: { accessToken: 'fresh-access', refreshToken: 'fresh-refresh', expiresAt: Date.now() + 3600_000 },
    shouldRefreshToken: false,
    isSetupReady: () => true,
  });

  setupTokenProvider(mockAuthStore as any);
  const provider = getTokenProvider();
  expect(await provider!.getToken()).toBe('fresh-access');
  setTokenProvider(null);
});

test('setupTokenProvider: setup probe interceptor does not call RefreshTokens while setup is pending', async () => {
  setTokenProvider(null);
  const refreshToken = makeFn();
  const mockAuthStore = buildMockAuthStore({
    tokens: { accessToken: 'stale-access', refreshToken: 'stale-refresh', expiresAt: Date.now() - 1000 },
    shouldRefreshToken: true,
    refreshToken: refreshToken.fn,
    isSetupReady: () => false,
  });
  setupTokenProvider(mockAuthStore as any);

  const interceptor = createAuthInterceptor();
  const headers = {
    map: new Map<string, string>(),
    get(name: string) {
      return this.map.get(String(name).toLowerCase()) ?? null;
    },
    has(name: string) {
      return this.map.has(String(name).toLowerCase());
    },
    set(name: string, value: string) {
      this.map.set(String(name).toLowerCase(), value);
    },
  };
  let nextCalls = 0;
  await interceptor((async () => {
    nextCalls += 1;
    return { ok: true };
  }) as any)({ header: headers } as any);

  expect(nextCalls).toBe(1);
  expect(refreshToken.calls.length).toBe(0);
  expect(headers.get('Authorization')).toBe('Bearer stale-access');
  setTokenProvider(null);
});
