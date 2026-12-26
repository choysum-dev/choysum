// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineAuthActions } from './actions';
import { hashPasswordClient } from './utils';
import { ChoysumError, GrpcCode } from '../../error';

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
    resolve(value: unknown) {
      impl = async () => value;
    },
    reject(error: unknown) {
      impl = async () => {
        throw error;
      };
    },
    returnValue(value: unknown) {
      impl = () => value;
    },
  };
}

function buildMockState() {
  const Login = makeFn();
  const Logout = makeFn();
  const Register = makeFn();
  const CompleteInitialSetup = makeFn();
  const GetInitialSetupState = makeFn();
  const GetPublicAuthPolicy = makeFn();
  const RefreshTokens = makeFn();
  const Browse = makeFn();
  const UpdateById = makeFn();
  const GetPermissionState = makeFn();
  const SwitchCompanyScope = makeFn();
  // Default Ready so initAuth recovery tests do not treat an unset probe as pending.
  GetInitialSetupState.resolve({ Complete: true });
  GetPublicAuthPolicy.resolve({
    AllowSelfRegistration: true,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  });
  return {
    tokens: { value: null as any },
    currentUser: { value: null },
    rememberMe: { value: false },
    loading: { value: false },
    initialized: { value: false },
    identity: { value: null },
    permissionState: { value: null },
    isAuthenticated: { value: false },
    isAccessTokenValid: { value: false },
    isRefreshTokenValid: { value: false },
    shouldRefreshToken: { value: false },
    refreshState: {
      timerId: null as number | null,
      refreshing: false,
      lastRefreshTime: 0,
    },
    authOptions: {
      autoRefresh: false,
      attachDeviceInfo: false,
      refreshThreshold: 30000,
      refreshInterval: 30000,
      defaultRedirect: '/',
    },
    userStore: {
      Login: Login.fn,
      Logout: Logout.fn,
      Register: Register.fn,
      CompleteInitialSetup: CompleteInitialSetup.fn,
      GetInitialSetupState: GetInitialSetupState.fn,
      GetPublicAuthPolicy: GetPublicAuthPolicy.fn,
      RefreshTokens: RefreshTokens.fn,
      Browse: Browse.fn,
      UpdateById: UpdateById.fn,
      GetPermissionState: GetPermissionState.fn,
      SwitchCompanyScope: SwitchCompanyScope.fn,
    },
    _recorders: {
      Login,
      Logout,
      Register,
      CompleteInitialSetup,
      GetInitialSetupState,
      GetPublicAuthPolicy,
      RefreshTokens,
      Browse,
      UpdateById,
      GetPermissionState,
      SwitchCompanyScope,
    },
  };
}

function buildMockHelpers() {
  const resetAuthState = makeFn();
  const updateTokenIdentity = makeFn();
  const setupRefreshTimer = makeFn();
  const clearRefreshTimer = makeFn();
  return {
    resetAuthState: resetAuthState.fn,
    updateTokenIdentity: updateTokenIdentity.fn,
    setupRefreshTimer: setupRefreshTimer.fn,
    clearRefreshTimer: clearRefreshTimer.fn,
    _recorders: { resetAuthState, updateTokenIdentity, setupRefreshTimer, clearRefreshTimer },
  };
}

test('loginImpl: clears auth state before calling the Login RPC', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const clearAuthStorage = makeFn();
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: clearAuthStorage.fn,
  });

  await actions.login('admin', 'secret');

  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
  expect(clearAuthStorage.calls.length).toBeGreaterThan(0);
  expect(mockState._recorders.Login.calls.length).toBe(1);
  expect(actions.isSetupReady()).toBe(true);
});

test('loginImpl: clears auth state even when the access token is still unexpired', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const clearAuthStorage = makeFn();
  mockState.tokens.value = {
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.isAccessTokenValid.value = true;
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: clearAuthStorage.fn,
  });

  await actions.login('admin', 'secret');

  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
  expect(clearAuthStorage.calls.length).toBeGreaterThan(0);
});

test('loginImpl: still logs in successfully when stale tokens exist', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() - 1000,
  };
  mockState.isAccessTokenValid.value = false;
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  await actions.login('admin', 'secret');

  expect(mockState._recorders.Login.calls.length).toBe(1);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('loginImpl: loads permission state before returning so land can use grants', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] },
    } as any;
    return true;
  };
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'alice' });
  mockState._recorders.GetPermissionState.resolve({
    permStateVersion: 1,
    byCompany: {
      c1: { ui: { routes: ['auth.route.user_list'], menus: ['auth.menu.root', 'auth.menu.user_list'], actions: ['auth.action.user_edit'] } },
    },
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  await actions.login('alice', 'secret1');

  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
});

test('loginImpl: joins an in-flight permission load instead of fetching twice', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'], permStateVersion: 1 },
    } as any;
    return true;
  };
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  let resolveBrowse: (value: unknown) => void = () => {};
  mockState.userStore.Browse = (...args: unknown[]) => {
    mockState._recorders.Browse.calls.push({ args });
    return new Promise(resolve => {
      resolveBrowse = resolve;
    });
  };

  let resolvePermission: (value: unknown) => void = () => {};
  mockState._recorders.GetPermissionState.returnValue(
    new Promise(resolve => {
      resolvePermission = resolve;
    }),
  );

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  const loginPromise = actions.login('alice', 'secret1');
  for (let i = 0; i < 20 && !(mockState.identity.value as any)?.userId; i++) {
    await Promise.resolve();
  }
  expect((mockState.identity.value as any)?.userId).toBe('usr_1');

  const watcherLoad = actions.loadPermissionState(false);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);

  resolveBrowse({ Id: 'usr_1', Username: 'alice' });
  resolvePermission({
    permStateVersion: 1,
    byCompany: {
      c1: { ui: { routes: ['auth.route.user_list'], menus: ['auth.menu.root', 'auth.menu.user_list'], actions: ['auth.action.user_edit'] } },
    },
  });

  expect(await watcherLoad).toBe(true);
  await loginPromise;
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
});

test('loginImpl: keeps the session when permission state load fails', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { activeCompanyId: 'c1', enabledCompanyIds: ['c1'] },
    } as any;
    return true;
  };
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'alice' });
  mockState._recorders.GetPermissionState.reject(new Error('permission down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  await actions.login('alice', 'secret1');

  expect(mockState.tokens.value?.accessToken).toBe('new-access');
});

test('loginImpl: sends the trimmed identifier in the login envelope', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  await actions.login('  admin  ', 'secret');

  const payload = mockState._recorders.Login.calls[0].args[0] as {
    UsernameOrEmail: string;
    Password: string;
    IpAddress?: string;
    RememberMe?: boolean;
  };
  expect(payload.UsernameOrEmail).toBe('admin');
  expect(payload.Password).toBe(await hashPasswordClient('secret', 'admin'));
  expect(payload.IpAddress).toBeUndefined();
});

test('loginImpl: forwards rememberMe without sending a client IP', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  await actions.login('admin', 'secret', true);

  const payload = mockState._recorders.Login.calls[0].args[0] as {
    IpAddress?: string;
    RememberMe?: boolean;
  };
  expect(payload.RememberMe).toBe(true);
  expect(payload.IpAddress).toBeUndefined();
});

test('loginImpl: awaits active initInFlight before clearing auth and logging in', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() - 1000,
  };
  mockState.isAccessTokenValid.value = false;
  mockState.shouldRefreshToken.value = true;

  let resolveRefresh: (value: unknown) => void = () => {};
  const refreshDeferred = new Promise(resolve => {
    resolveRefresh = resolve;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  const initPromise = actions.ensureAuthReady();
  await Promise.resolve();
  const loginPromise = actions.login('admin', 'secret');
  await Promise.resolve();

  resolveRefresh({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  await initPromise;
  await loginPromise;

  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
  expect(mockState._recorders.Login.calls.length).toBe(1);
});

test('loginImpl: catches initInFlight failure and still proceeds to login', async () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const mockState = buildMockState();
    const mockHelpers = buildMockHelpers();
    mockState.tokens.value = {
      accessToken: 'stale-access',
      refreshToken: 'stale-refresh',
      expiresAt: Date.now() - 1000,
    };
    mockState.isAccessTokenValid.value = false;
    mockState.shouldRefreshToken.value = true;

    let rejectRefresh: (reason: unknown) => void = () => {};
    const refreshDeferred = new Promise((_resolve, reject) => {
      rejectRefresh = reject;
    });
    mockState._recorders.RefreshTokens.returnValue(refreshDeferred);
    mockState._recorders.Login.resolve({
      accessToken: 'new-access',
      refreshToken: 'new-refresh',
      expiresAt: Date.now() + 3600_000,
    });

    const actions = defineAuthActions(mockState as any, mockHelpers as any, {
      isClient: true,
      clearAuthStorage: () => {},
    });

    const initPromise = actions.ensureAuthReady();
    await Promise.resolve();
    const loginPromise = actions.login('admin', 'secret');
    await Promise.resolve();

    rejectRefresh(new Error('token signature is invalid'));

    await initPromise;
    await loginPromise;

    expect(mockState._recorders.Login.calls.length).toBe(1);
    expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
    expect(mockState.initialized.value).toBe(true);
  } finally {
    console.warn = prevWarn;
  }
});

test('register: trims identity, keeps it authoritative, and maps fullName', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Register.resolve({ UserId: 'usr_reg' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const result = await actions.register('  ada  ', '  ada@example.com  ', 'secret', {
    Username: 'spoof',
    Email: 'spoof@example.com',
    fullName: '  Ada Lovelace  ',
    CompanyId: 'cmp_spoof',
  });

  expect(result).toEqual({ UserId: 'usr_reg' });
  expect(mockState._recorders.Register.calls.length).toBe(1);
  const payload = mockState._recorders.Register.calls[0].args[0] as {
    User: Record<string, unknown>;
    Password: string;
  };
  expect(payload.User.Username).toBe('ada');
  expect(payload.User.Email).toBe('ada@example.com');
  expect(payload.User.FirstName).toBe('Ada Lovelace');
  expect(payload.User.fullName).toBe(undefined);
  expect(payload.User.CompanyId).toBe('cmp_spoof');
  expect(payload.Password).toBe(await hashPasswordClient('secret', 'ada'));
});

test('register: does not overwrite an explicit FirstName from fullName', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Register.resolve({ UserId: 'usr_reg' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  await actions.register('ada', 'ada@example.com', 'secret', {
    FirstName: 'Ann',
    fullName: 'Ada Lovelace',
  });

  const payload = mockState._recorders.Register.calls[0].args[0] as { User: Record<string, unknown> };
  expect(payload.User.FirstName).toBe('Ann');
  expect(payload.User.fullName).toBe(undefined);
});

test('register: rejects a response without a UserId string', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Register.resolve({ UserId: '' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  let caught: any;
  try {
    await actions.register('ada', 'ada@example.com', 'secret');
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('REGISTRATION_FAILED');
});

function setupInput() {
  return {
    Admin: { Username: '  admin  ', Password: 'secret1', LanguageCode: 'zh_CN', Email: 'owner@acme.io' },
    Organization: {
      Name: 'Acme',
      CountryCode: 'CN',
      CurrencyCode: 'CNY',
      Timezone: 'Asia/Shanghai',
    },
  };
}

test('completeInitialSetup: hashes password, sends sections, and marks setup complete', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.CompleteInitialSetup.resolve({ UserId: 'usr_admin' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const result = await actions.completeInitialSetup(setupInput());

  expect(result).toEqual({ UserId: 'usr_admin' });
  expect(actions.isSetupReady()).toBe(true);
  const payload = mockState._recorders.CompleteInitialSetup.calls[0].args[0] as any;
  expect(payload.Admin.Username).toBe('admin');
  expect(payload.Admin.Password).toBe(await hashPasswordClient('secret1', 'admin'));
  expect(payload.Admin.LanguageCode).toBe('zh_CN');
  expect(payload.Admin.Email).toBe('owner@acme.io');
  expect(payload.Organization).toEqual(setupInput().Organization);
  expect(await actions.ensureSetupStateReady()).toBe(true);
  expect(actions.isSetupReady()).toBe(true);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(0);
});

test('completeInitialSetup: rethrows server errors with Field metadata unchanged', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const serverErr = new ChoysumError({ domain: 'auth', code: 'VALIDATION_FAILED', message: 'Username is already taken' }).withMetadata({
    Field: 'Admin.Username',
  });
  mockState._recorders.CompleteInitialSetup.reject(serverErr);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  let caught: any = null;
  try {
    await actions.completeInitialSetup(setupInput());
  } catch (err) {
    caught = err;
  }
  expect(caught).toBe(serverErr);
  expect(caught.metadata.Field).toBe('Admin.Username');
});

test('completeInitialSetup: wraps non-Choysum failures', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.CompleteInitialSetup.reject(new Error('rpc down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  let caught: any = null;
  try {
    await actions.completeInitialSetup(setupInput());
  } catch (err) {
    caught = err;
  }
  expect(caught instanceof ChoysumError).toBe(true);
  expect(String(caught?.code || '')).toBe('UNKNOWN');
});

test('getInitialSetupOptions: reads base.Company options through the injected store', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const options = {
    Countries: [{ Code: 'CN', Name: 'China', DefaultCurrencyCode: 'CNY' }],
    Currencies: [{ Code: 'CNY', Name: 'Chinese Yuan' }],
    Timezones: [{ Value: 'Asia/Shanghai', Label: 'Asia/Shanghai' }],
    Languages: [{ Code: 'zh_CN', Name: '简体中文' }],
    Defaults: {
      OrganizationName: 'My Company',
      CountryCode: 'CN',
      CurrencyCode: 'CNY',
      Timezone: 'Asia/Shanghai',
    },
  };
  const requests: unknown[] = [];
  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createCompanyStore: () => ({
      GetInitialSetupOptions: async (req: Record<string, never>) => {
        requests.push(req);
        return options;
      },
    }),
  });
  expect(await actions.getInitialSetupOptions()).toEqual(options);
  expect(requests).toEqual([{}]);
});

test('getInitialSetupOptions: keeps FailedPrecondition from the setup gate', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const gateErr = new ChoysumError({ domain: 'setupgate', code: 'FAILED_PRECONDITION', message: 'initial setup is not pending' });
  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createCompanyStore: () => ({
      GetInitialSetupOptions: async () => {
        throw gateErr;
      },
    }),
  });
  let caught: unknown = null;
  try {
    await actions.getInitialSetupOptions();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBe(gateErr);
});

test('getInitialSetupOptions: falls back to the store registry for base.Company', async () => {
  // FE unit runs resolve product imports of the store registry to a stub whose stores
  // have no RPC verbs, so the default path surfaces as a wrapped initialization error.
  const actions = defineAuthActions(buildMockState() as any, buildMockHelpers() as any, { isClient: true });
  let caught: ChoysumError | null = null;
  try {
    await actions.getInitialSetupOptions();
  } catch (err) {
    caught = err as ChoysumError;
  }
  expect(caught instanceof ChoysumError).toBe(true);
  expect(String(caught?.code || '')).toBe('INITIALIZATION_FAILED');
});

async function setupOptionsError(GetInitialSetupOptions: () => Promise<unknown>): Promise<ChoysumError | null> {
  const actions = defineAuthActions(buildMockState() as any, buildMockHelpers() as any, {
    isClient: true,
    createCompanyStore: () => ({ GetInitialSetupOptions }) as any,
  });
  try {
    await actions.getInitialSetupOptions();
  } catch (err) {
    return err as ChoysumError;
  }
  return null;
}

test('getInitialSetupOptions: rejects a response without Defaults', async () => {
  const err = await setupOptionsError(async () => ({ Countries: [] }));
  expect(err instanceof ChoysumError).toBe(true);
  expect(String(err?.code || '')).toBe('INITIALIZATION_FAILED');
});

test('getInitialSetupOptions: wraps non-Choysum failures', async () => {
  const err = await setupOptionsError(async () => {
    throw new Error('network down');
  });
  expect(err instanceof ChoysumError).toBe(true);
  expect(String(err?.code || '')).toBe('INITIALIZATION_FAILED');
});

test('ensureSetupStateReady: does not cache a pending probe result', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetInitialSetupState.resolve({ Complete: false });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(actions.isSetupReady()).toBe(false);
  expect(await actions.ensureSetupStateReady()).toBe(false);
  expect(actions.isSetupReady()).toBe(false);
  expect(await actions.ensureSetupStateReady()).toBe(false);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(2);
});

test('ensureSetupStateReady: keeps Ready when CompleteInitialSetup finishes during the probe', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  let resolveProbe: (value: unknown) => void = () => {};
  mockState.userStore.GetInitialSetupState = () =>
    new Promise(resolve => {
      resolveProbe = resolve;
    });
  mockState._recorders.CompleteInitialSetup.resolve({ UserId: 'usr_admin' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const probe = actions.ensureSetupStateReady();
  await actions.completeInitialSetup(setupInput());
  resolveProbe({ Complete: false });

  expect(await probe).toBe(true);
  expect(actions.isSetupReady()).toBe(true);
});

test('ensureSetupStateReady: caches Ready and accepts lowercase complete', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetInitialSetupState.resolve({ complete: true });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.ensureSetupStateReady()).toBe(true);
  expect(actions.isSetupReady()).toBe(true);
  expect(await actions.ensureSetupStateReady()).toBe(true);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(1);

  const failing = buildMockState();
  failing._recorders.GetInitialSetupState.reject(new Error('probe down'));
  const failingActions = defineAuthActions(failing as any, buildMockHelpers() as any, { isClient: true });
  let caught: any;
  try {
    await failingActions.ensureSetupStateReady();
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('INITIALIZATION_FAILED');
});

test('ensureSetupStateReady: clearAuth invalidates the cached Ready probe', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetInitialSetupState.resolve({ Complete: true });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  expect(await actions.ensureSetupStateReady()).toBe(true);
  expect(actions.isSetupReady()).toBe(true);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(1);

  actions.clearAuth();
  expect(actions.isSetupReady()).toBe(false);
  mockState._recorders.GetInitialSetupState.resolve({ Complete: false });
  expect(await actions.ensureSetupStateReady()).toBe(false);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(2);
});

test('completeInitialSetup: rejects an invalid response and clears setup cache', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetInitialSetupState.resolve({ Complete: true });
  mockState._recorders.CompleteInitialSetup.resolve({ UserId: '' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.ensureSetupStateReady()).toBe(true);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(1);

  let caught: any;
  try {
    await actions.completeInitialSetup(setupInput());
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('UNKNOWN');

  mockState._recorders.GetInitialSetupState.resolve({ Complete: false });
  expect(await actions.ensureSetupStateReady()).toBe(false);
  expect(mockState._recorders.GetInitialSetupState.calls.length).toBe(2);
});

test('loadPublicAuthPolicy: returns defaults when the probe fails', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetPublicAuthPolicy.reject(new Error('probe down'));
  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.loadPublicAuthPolicy({ force: true })).toEqual({
    AllowSelfRegistration: true,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  });
});

test('loadPublicAuthPolicy: accepts lowercase fields and caches until force', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.GetPublicAuthPolicy.resolve({
    allowSelfRegistration: false,
    passwordMinLength: 8,
    usernameMinLength: 4,
  });
  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.loadPublicAuthPolicy({ force: true })).toEqual({
    AllowSelfRegistration: false,
    PasswordMinLength: 8,
    UsernameMinLength: 4,
  });
  mockState._recorders.GetPublicAuthPolicy.resolve({
    AllowSelfRegistration: true,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  });
  expect(await actions.loadPublicAuthPolicy()).toEqual({
    AllowSelfRegistration: false,
    PasswordMinLength: 8,
    UsernameMinLength: 4,
  });
  expect(await actions.loadPublicAuthPolicy({ force: true })).toEqual({
    AllowSelfRegistration: true,
    PasswordMinLength: 6,
    UsernameMinLength: 3,
  });
});

test('register: wraps a Register RPC failure', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Register.reject(new Error('rpc down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  let caught: any;
  try {
    await actions.register('ada', 'ada@example.com', 'secret');
  } catch (err) {
    caught = err;
  }
  expect(String(caught?.code || '')).toBe('REGISTRATION_FAILED');
});

test('switchCompanyScope: sends the company scope envelope', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = { accessToken: 'access', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000 };
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.SwitchCompanyScope.resolve({
    accessToken: 'next-access',
    refreshToken: 'next-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const ok = await actions.switchCompanyScope('cmp_main', null);
  expect(ok).toBe(true);
  expect(mockState._recorders.SwitchCompanyScope.calls[0].args[0]).toEqual({
    ActiveCompanyId: 'cmp_main',
    EnabledCompanyIds: undefined,
  });
});

test('refreshToken: discards a late RefreshTokens result after SwitchCompanyScope', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = { userId: 'usr_1', metadata: { activeCompanyId: 'cmp_a' } } as any;

  let resolveRefresh: (value: unknown) => void = () => {};
  const refreshDeferred = new Promise(resolve => {
    resolveRefresh = resolve;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const refreshPromise = actions.refreshToken(false);

  // Company switch replaces the token pair while refresh is still in flight.
  mockState.tokens.value = {
    accessToken: 'switched-access',
    refreshToken: 'switched-refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = { userId: 'usr_1', metadata: { activeCompanyId: 'cmp_b' } } as any;

  resolveRefresh({
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  const result = await refreshPromise;
  expect(result.refreshToken).toBe('switched-refresh');
  expect(mockState.tokens.value?.refreshToken).toBe('switched-refresh');
  expect(mockHelpers._recorders.updateTokenIdentity.calls.length).toBe(0);
});

test('refreshToken: superseded refresh failure keeps the switched session', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };

  let rejectRefresh: (reason: unknown) => void = () => {};
  const refreshDeferred = new Promise((_resolve, reject) => {
    rejectRefresh = reject;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const refreshPromise = actions.refreshToken(false);

  mockState.tokens.value = {
    accessToken: 'switched-access',
    refreshToken: 'switched-refresh',
    expiresAt: Date.now() + 3600_000,
  };

  rejectRefresh(new Error('refresh aborted'));

  const result = await refreshPromise;
  expect(result.refreshToken).toBe('switched-refresh');
  expect(mockState.tokens.value?.accessToken).toBe('switched-access');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('refreshToken: superseded invalid RefreshTokens response keeps the switched session', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };

  let resolveRefresh: (value: unknown) => void = () => {};
  const refreshDeferred = new Promise(resolve => {
    resolveRefresh = resolve;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const refreshPromise = actions.refreshToken(false);

  mockState.tokens.value = {
    accessToken: 'switched-access',
    refreshToken: 'switched-refresh',
    expiresAt: Date.now() + 3600_000,
  };

  resolveRefresh({ accessToken: '', refreshToken: 'ignored', expiresAt: Date.now() + 3600_000 });

  const result = await refreshPromise;
  expect(result.refreshToken).toBe('switched-refresh');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('loadPermissionState: concurrent non-force calls share one GetPermissionState RPC', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let resolvePermission: (value: unknown) => void = () => {};
  const permissionDeferred = new Promise(resolve => {
    resolvePermission = resolve;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const first = actions.loadPermissionState(false);
  const second = actions.loadPermissionState(false);

  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);

  resolvePermission({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
  });

  expect(await first).toBe(true);
  expect(await second).toBe(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
});

function sequenceGetPermissionState(mockState: ReturnType<typeof buildMockState>, responses: unknown[]) {
  let idx = 0;
  mockState.userStore.GetPermissionState = (...args: any[]) => {
    mockState._recorders.GetPermissionState.calls.push({ args });
    const value = responses[Math.min(idx, responses.length - 1)];
    idx += 1;
    return value;
  };
}

test('loadPermissionState: forced wait recomputes key after A→B→A company bounce', async () => {
  // Without key = permissionFlightKey() after the forced wait, the waiter keeps the
  // pre-wait A key, starts a forced flight tagged as A while identity is B, and the
  // later restore-to-A call joins that flight instead of opening a third RPC.
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  const identityA = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  };
  mockState.identity.value = { ...identityA, metadata: { ...identityA.metadata } } as any;

  let resolveA1: (value: unknown) => void = () => {};
  let resolveB: (value: unknown) => void = () => {};
  let resolveA2: (value: unknown) => void = () => {};
  const a1Deferred = new Promise(resolve => {
    resolveA1 = resolve;
  });
  const bDeferred = new Promise(resolve => {
    resolveB = resolve;
  });
  const a2Deferred = new Promise(resolve => {
    resolveA2 = resolve;
  });
  sequenceGetPermissionState(mockState, [a1Deferred, bDeferred, a2Deferred]);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadA1 = actions.loadPermissionState(false);

  // Forced call shares A's key and waits for the in-flight non-forced RPC.
  const forced = actions.loadPermissionState(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);

  // Bounce to B while the forced waiter is still blocked on A1.
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 2,
      activeCompanyId: 'cmp_b',
      enabledCompanyIds: ['cmp_b'],
    },
  } as any;

  // Complete A1 under B (ownership discards A1). Forced then recomputes key → B and
  // starts the second RPC.
  resolveA1({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['stale-a'], menus: ['*'], actions: ['*'] } } },
  });
  expect(await loadA1).toBe(true);
  expect(mockState.permissionState.value).toBe(null);

  await Promise.resolve();
  await Promise.resolve();
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(2);

  // Keep B's forced flight pending and restore the original A key.
  mockState.identity.value = { ...identityA, metadata: { ...identityA.metadata } } as any;
  const loadA2 = actions.loadPermissionState(false);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(3);

  resolveA2({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['home'], menus: ['*'], actions: ['*'] } } },
  });
  expect(await loadA2).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.ui?.routes?.[0]).toBe('home');

  // Late B settlement from the forced waiter must not clobber the restored A snapshot.
  resolveB({
    permStateVersion: 2,
    byCompany: { cmp_b: { ui: { routes: ['b'], menus: ['*'], actions: ['*'] } } },
  });
  expect(await forced).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.ui?.routes?.[0]).toBe('home');
});

test('loadPermissionState: forced call waits for in-flight non-forced then refreshes', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a', 'cmp_b'],
    },
  } as any;

  let resolveFirst: (value: unknown) => void = () => {};
  const firstDeferred = new Promise(resolve => {
    resolveFirst = resolve;
  });
  sequenceGetPermissionState(mockState, [
    firstDeferred,
    Promise.resolve({
      permStateVersion: 2,
      byCompany: { cmp_a: { ui: { routes: ['home'], menus: ['*'], actions: ['*'] } } },
    }),
  ]);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const unforced = actions.loadPermissionState(false);
  const forced = actions.loadPermissionState(true);

  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);

  resolveFirst({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
  });

  expect(await unforced).toBe(true);
  expect(await forced).toBe(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(2);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(2);
});

test('loadPermissionState: forced wait swallows prior failure then starts refresh', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: 'not-an-array',
    },
  } as any;

  let rejectFirst: (reason: unknown) => void = () => {};
  const firstDeferred = new Promise((_resolve, reject) => {
    rejectFirst = reject;
  });
  sequenceGetPermissionState(mockState, [
    firstDeferred,
    Promise.resolve({
      permStateVersion: 1,
      byCompany: { cmp_a: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
    }),
  ]);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const unforced = actions.loadPermissionState(false);
  const forced = actions.loadPermissionState(true);

  rejectFirst(new Error('first flight failed'));

  let unforcedErr: unknown;
  try {
    await unforced;
  } catch (err) {
    unforcedErr = err;
  }
  expect(Boolean(unforcedErr)).toBe(true);
  expect(await forced).toBe(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(2);
});

test('loadPermissionState: different identity epoch starts a new flight', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let resolveFirst: (value: unknown) => void = () => {};
  const firstDeferred = new Promise(resolve => {
    resolveFirst = resolve;
  });
  sequenceGetPermissionState(mockState, [
    firstDeferred,
    Promise.resolve({
      permStateVersion: 2,
      byCompany: { cmp_b: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
    }),
  ]);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const first = actions.loadPermissionState(false);

  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 2,
      activeCompanyId: 'cmp_b',
      enabledCompanyIds: ['cmp_b'],
    },
  } as any;
  const second = actions.loadPermissionState(false);

  expect(mockState._recorders.GetPermissionState.calls.length).toBe(2);

  resolveFirst({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['stale'], menus: ['*'], actions: ['*'] } } },
  });

  await first.catch(() => undefined);
  expect(await second).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(2);
});

test('clearAuth: detaches in-flight permission load so a later session cannot join it', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let rejectPermission: (reason: unknown) => void = () => {};
  const permissionDeferred = new Promise((_resolve, reject) => {
    rejectPermission = reject;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const stale = actions.loadPermissionState(false);
  actions.clearAuth();

  mockState.tokens.value = {
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState._recorders.GetPermissionState.returnValue({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
  });

  expect(await actions.loadPermissionState(false)).toBe(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(2);

  rejectPermission(new Error('stale session flight'));
  let staleErr: unknown;
  try {
    await stale;
  } catch (err) {
    staleErr = err;
  }
  expect(Boolean(staleErr)).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(1);
});

test('loadPermissionState: concurrent forced calls share one forced flight', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 'not-a-number',
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let resolvePermission: (value: unknown) => void = () => {};
  const permissionDeferred = new Promise(resolve => {
    resolvePermission = resolve;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const first = actions.loadPermissionState(true);
  const second = actions.loadPermissionState(true);

  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);

  resolvePermission({
    permStateVersion: 1,
    byCompany: { cmp_a: { ui: { routes: ['*'], menus: ['*'], actions: ['*'] } } },
  });

  expect(await first).toBe(true);
  expect(await second).toBe(true);
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);
});

test('loadPermissionState: late failure after company switch keeps the newer snapshot', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: {} },
  } as any;

  let rejectPermission: (reason: unknown) => void = () => {};
  const permissionDeferred = new Promise((_resolve, reject) => {
    rejectPermission = reject;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadPromise = actions.loadPermissionState(true);

  // Company switch changes scope while the older permission load is in flight.
  mockState.tokens.value = {
    accessToken: 'switched-access',
    refreshToken: 'switched-refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 2,
      activeCompanyId: 'cmp_b',
      enabledCompanyIds: ['cmp_b'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 2,
    byCompany: { cmp_b: {} },
  } as any;

  rejectPermission(new Error('stale permission load'));

  let caught: unknown;
  try {
    await loadPromise;
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(2);
});

test('loadPermissionState: same-scope failure still clears the permission snapshot', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: {} },
  } as any;
  mockState._recorders.GetPermissionState.reject(new Error('permission down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  let caught: unknown;
  try {
    await actions.loadPermissionState(true);
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect(mockState.permissionState.value).toBe(null);
});

test('loadPermissionState: older same-scope response does not clobber a newer permission version', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let resolvePermission: (value: unknown) => void = () => {};
  const permissionDeferred = new Promise(resolve => {
    resolvePermission = resolve;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadPromise = actions.loadPermissionState(true);

  // Newer permission epoch lands for the same company scope while v1 is in flight.
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 2,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 2,
    byCompany: { cmp_a: { canRead: true } },
  } as any;

  resolvePermission({
    permStateVersion: 1,
    byCompany: { cmp_a: { canRead: false } },
  });

  expect(await loadPromise).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(2);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.canRead).toBe(true);
});

test('loadPermissionState: successful response may advance snapshot past the token version', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 2,
    byCompany: { cmp_a: { canRead: false } },
  } as any;
  mockState._recorders.GetPermissionState.resolve({
    permStateVersion: 3,
    byCompany: { cmp_a: { canRead: true } },
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.loadPermissionState(true)).toBe(true);
  expect((mockState.permissionState.value as any)?.permStateVersion).toBe(3);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.canRead).toBe(true);
});

test('loadPermissionState: invalid response resets the owned snapshot', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: { canRead: true } },
  } as any;
  mockState._recorders.GetPermissionState.resolve({ permStateVersion: 1 });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  expect(await actions.loadPermissionState(true)).toBe(true);
  expect(mockState.permissionState.value).toEqual({ permStateVersion: 0, byCompany: {} });
});

test('loadPermissionState: invalid response leaves a replaced snapshot alone', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: {} },
  } as any;

  let resolvePermission: (value: unknown) => void = () => {};
  const permissionDeferred = new Promise(resolve => {
    resolvePermission = resolve;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadPromise = actions.loadPermissionState(true);

  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: { canRead: true } },
  } as any;

  resolvePermission(null);

  expect(await loadPromise).toBe(true);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.canRead).toBe(true);
});

test('loadPermissionState: failure does not clear a snapshot replaced while in flight', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  const originalSnapshot = {
    permStateVersion: 1,
    byCompany: { cmp_a: {} },
  };
  mockState.permissionState.value = originalSnapshot as any;

  let rejectPermission: (reason: unknown) => void = () => {};
  const permissionDeferred = new Promise((_resolve, reject) => {
    rejectPermission = reject;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadPromise = actions.loadPermissionState(true);

  mockState.permissionState.value = {
    permStateVersion: 1,
    byCompany: { cmp_a: { canRead: true } },
  } as any;

  rejectPermission(new Error('stale failure'));

  let caught: unknown;
  try {
    await loadPromise;
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.canRead).toBe(true);
});

test('loadPermissionState: routine refresh-token rotation still applies the result', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;

  let resolvePermission: (value: unknown) => void = () => {};
  const permissionDeferred = new Promise(resolve => {
    resolvePermission = resolve;
  });
  mockState._recorders.GetPermissionState.returnValue(permissionDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const loadPromise = actions.loadPermissionState(true);

  // Token rotation without company-scope change must not discard the result.
  mockState.tokens.value = {
    accessToken: 'rotated-access',
    refreshToken: 'rotated-refresh',
    expiresAt: Date.now() + 3600_000,
  };

  resolvePermission({
    permStateVersion: 1,
    byCompany: { cmp_a: { canRead: true } },
  });

  expect(await loadPromise).toBe(true);
  expect((mockState.permissionState.value as any)?.byCompany?.cmp_a?.canRead).toBe(true);
});

test('refreshToken: failure after this refresh installs tokens still clears auth', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: { userVersion: 1, permStateVersion: 1 },
  } as any;
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { userVersion: 2, permStateVersion: 1 },
    } as any;
    throw new Error('identity boom');
  };

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  let caught: unknown;
  try {
    await actions.refreshToken(false);
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('refreshToken: discards a late RefreshTokens result after logout', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.calls.push({ args: [] });
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };

  let resolveRefresh: (value: unknown) => void = () => {};
  const refreshDeferred = new Promise(resolve => {
    resolveRefresh = resolve;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const refreshPromise = actions.refreshToken(false);
  actions.clearAuth();

  resolveRefresh({
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  await refreshPromise;
  expect(mockState.tokens.value).toBe(null);
  expect(mockHelpers._recorders.updateTokenIdentity.calls.length).toBe(0);
});

test('refreshToken: late refresh failure after logout does not reinstall tokens', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.calls.push({ args: [] });
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };

  let rejectRefresh: (reason: unknown) => void = () => {};
  const refreshDeferred = new Promise((_resolve, reject) => {
    rejectRefresh = reject;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const refreshPromise = actions.refreshToken(false);
  actions.clearAuth();
  rejectRefresh(new Error('refresh aborted'));

  await refreshPromise;
  expect(mockState.tokens.value).toBe(null);
});

test('refreshToken: keeps the refreshed session when profile Browse is temporarily down', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: { userVersion: 1, permStateVersion: 1 },
  } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { userVersion: 2, permStateVersion: 1 },
    } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.reject(new Error('browse down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  const result = await actions.refreshToken(false);
  expect(result.refreshToken).toBe('refreshed-refresh');
  expect(mockState.tokens.value?.refreshToken).toBe('refreshed-refresh');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('refreshToken: clears auth when profile Browse is Unauthenticated after refresh', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: { userVersion: 1, permStateVersion: 1 },
  } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { userVersion: 2, permStateVersion: 1 },
    } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.reject(
    new ChoysumError({
      domain: 'api',
      code: 'UNKNOWN',
      message: '[unauthenticated] invalid token',
    }).withGrpcCode(GrpcCode.Unauthenticated)
  );

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  let caught: unknown;
  try {
    await actions.refreshToken(false);
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('refreshToken: keeps the refreshed session when permission load is temporarily down', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      userVersion: 1,
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: {
        userVersion: 1,
        permStateVersion: 2,
        activeCompanyId: 'cmp_a',
        enabledCompanyIds: ['cmp_a'],
      },
    } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.GetPermissionState.reject(new Error('permission down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  const result = await actions.refreshToken(false);
  expect(result.refreshToken).toBe('refreshed-refresh');
  expect(mockState.tokens.value?.refreshToken).toBe('refreshed-refresh');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('refreshToken: clears auth when permission load is Unauthenticated after refresh', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh-before',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: {
      userVersion: 1,
      permStateVersion: 1,
      activeCompanyId: 'cmp_a',
      enabledCompanyIds: ['cmp_a'],
    },
  } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: {
        userVersion: 1,
        permStateVersion: 2,
        activeCompanyId: 'cmp_a',
        enabledCompanyIds: ['cmp_a'],
      },
    } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'refreshed-access',
    refreshToken: 'refreshed-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.GetPermissionState.reject(
    new ChoysumError({
      domain: 'api',
      code: 'UNKNOWN',
      message: '[unauthenticated] invalid token',
    }).withGrpcCode(GrpcCode.Unauthenticated)
  );

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  let caught: unknown;
  try {
    await actions.refreshToken(false);
  } catch (err) {
    caught = err;
  }
  expect(Boolean(caught)).toBe(true);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('logout: sends the logout envelope', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState._recorders.Logout.resolve(true);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const ok = await actions.logout('access-token', true, { label: 'device-1' });
  expect(ok).toBe(true);
  expect(mockState._recorders.Logout.calls[0].args[0]).toEqual({
    Token: 'access-token',
    AllDevices: true,
    DeviceInfo: { label: 'device-1' },
  });
});

test('loadUser: applies LanguageId via injected language store', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.Browse.resolve({
    Id: 'usr_1',
    Username: 'ada',
    Email: 'ada@example.com',
    LanguageId: 'lang_zh',
    Theme: 'dark',
    Density: 'compact',
    ActiveCompanyId: 'cmp_main',
    EnabledCompanyIds: ['cmp_main'],
  });
  const langBrowse = makeFn();
  langBrowse.resolve({ Code: 'zh_CN' });
  const setLang = makeFn();
  setLang.resolve(undefined);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: langBrowse.fn,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: setLang.fn,
        lang: 'en_US',
      }),
    }),
  });

  const ok = await actions.loadUser(true);
  expect(ok).toBe(true);
  expect(mockState._recorders.Browse.calls[0].args[1]).toEqual([
    'Id',
    'Username',
    'Email',
    'FirstName',
    'LastName',
    'FullName',
    'Avatar',
    'LanguageId',
    'Timezone',
    'Theme',
    'Density',
    'ActiveCompanyId',
    'EnabledCompanyIds',
  ]);
  expect((mockState.currentUser.value as any)?.LanguageId).toBe('lang_zh');
  expect(langBrowse.calls.length).toBe(1);
  expect(setLang.calls[0].args[0]).toBe('zh_CN');
});

test('loadUser: swallows i18n apply failures', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.Browse.resolve({ Id: 'usr_1', LanguageId: 'lang_zh' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => {
        throw new Error('browse down');
      },
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: null,
      }),
    }),
  });

  const ok = await actions.loadUser(true);
  expect(ok).toBe(true);
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_1');
});

test('loadUser: still applies language when the language store is missing', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.Browse.resolve({
    Id: 'usr_1',
    LanguageId: 'lang_zh',
  });
  const setLang = makeFn();
  setLang.resolve(undefined);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => {
      throw new Error('registry down');
    },
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: setLang.fn,
        lang: 'en_US',
      }),
    }),
  });

  const ok = await actions.loadUser(true);
  expect(ok).toBe(true);
  expect(setLang.calls.length).toBe(0);
});

test('loadUser: exercises default i18nStore and Language registry imports', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.Browse.resolve({
    Id: 'usr_1',
    Username: 'ada',
    LanguageId: 'lang_zh',
    Theme: 'light',
    Density: 'comfortable',
  });

  // No createLanguageStore / importI18nStore — hit the production dynamic-import branches.
  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const ok = await actions.loadUser(true);
  expect(ok).toBe(true);
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_1');
});

test('persistLanguagePreference: writes LanguageId and refreshes tokens', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.isAuthenticated.value = true;
  mockState.currentUser.value = { Id: 'usr_1', LanguageId: null } as any;
  mockState.tokens.value = { accessToken: 'a', refreshToken: 'r', expiresAt: Date.now() + 3600_000 };
  mockState._recorders.UpdateById.resolve({ Id: 'usr_1', LanguageId: 'lang_en' });
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'a2',
    refreshToken: 'r2',
    expiresAt: Date.now() + 3600_000,
  });
  const langSearch = makeFn();
  langSearch.resolve([{ Id: 'lang_en' }]);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: langSearch.fn,
    }),
  });

  await actions.persistLanguagePreference('en_US');
  expect(langSearch.calls.length).toBe(1);
  expect(mockState._recorders.UpdateById.calls[0].args[1]).toEqual({ LanguageId: 'lang_en' });
  expect((mockState.currentUser.value as any).LanguageId).toBe('lang_en');
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(1);
});

test('persistLanguagePreference: no-ops when anonymous or language missing', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => {
        throw new Error('should not search');
      },
    }),
  });
  await actions.persistLanguagePreference('en_US');
  expect(mockState._recorders.UpdateById.calls.length).toBe(0);

  mockState.isAuthenticated.value = true;
  mockState.currentUser.value = { Id: 'usr_1' } as any;
  const actions2 = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
  });
  await actions2.persistLanguagePreference('en_US');
  expect(mockState._recorders.UpdateById.calls.length).toBe(0);
});

test('persistLanguagePreference: no-ops when language lookup throws', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.isAuthenticated.value = true;
  mockState.currentUser.value = { Id: 'usr_1' } as any;
  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => {
        throw new Error('registry down');
      },
    }),
  });
  await actions.persistLanguagePreference('en_US');
  expect(mockState._recorders.UpdateById.calls.length).toBe(0);
});

test('initAuth: hydrates currentUser from Browse after recovering persisted tokens', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.shouldRefreshToken.value = false;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockState._recorders.Browse.resolve({
    Id: 'usr_1',
    Username: 'admin',
    Email: 'admin@example.com',
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: 'en_US',
      }),
    }),
  });

  await actions.ensureAuthReady();

  expect(mockState.initialized.value).toBe(true);
  expect(mockState._recorders.Browse.calls.length).toBe(1);
  expect((mockState.currentUser.value as any)?.Username).toBe('admin');
  expect(mockState._recorders.GetPermissionState.calls.length).toBe(1);
});

test('initAuth: keeps session when profile Browse fails', async () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const mockState = buildMockState();
    const mockHelpers = buildMockHelpers();
    mockState.tokens.value = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
    };
    mockState.shouldRefreshToken.value = false;
    mockHelpers.updateTokenIdentity = () => {
      mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
      return true;
    };
    mockState._recorders.Browse.reject(new Error('browse down'));

    const actions = defineAuthActions(mockState as any, mockHelpers as any, {
      isClient: true,
      clearAuthStorage: () => {},
    });

    await actions.ensureAuthReady();

    expect(mockState.initialized.value).toBe(true);
    expect(mockState.tokens.value?.refreshToken).toBe('refresh');
    expect(mockState.currentUser.value).toBeNull();
    expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
  } finally {
    console.warn = prevWarn;
  }
});

test('initAuth: clears stale tokens without RefreshTokens while setup is pending', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() - 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockState._recorders.GetInitialSetupState.resolve({ Complete: false });
  let cleared = false;

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {
      cleared = true;
    },
  });

  await actions.ensureAuthReady();

  expect(mockState.initialized.value).toBe(true);
  expect(cleared).toBe(true);
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(0);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('login parses a JSON DeviceInfo override and ignores invalid JSON', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.authOptions.attachDeviceInfo = false;
  mockState._recorders.Login.resolve({
    accessToken: 'new-access',
    refreshToken: 'new-refresh',
    expiresAt: Date.now() + 3600_000,
  });
  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  await actions.login('admin', 'secret', false, '{"label":"desk"}');
  await actions.login('admin', 'secret', false, '["nope"]');
  await actions.login('admin', 'secret', false, 'not-json');
  expect(mockState._recorders.Login.calls.length).toBe(3);
});


test('loadPublicAuthPolicy reuses an in-flight probe', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  const pending: { release: ((value: unknown) => void) | null } = { release: null };
  mockState.userStore.GetPublicAuthPolicy = () =>
    new Promise((resolve) => {
      pending.release = resolve;
    });
  const actions = defineAuthActions(mockState as any, mockHelpers as any, { isClient: true });
  const first = actions.loadPublicAuthPolicy({ force: true });
  const second = actions.loadPublicAuthPolicy({ force: true });
  pending.release?.({ AllowSelfRegistration: true, PasswordMinLength: 6, UsernameMinLength: 3 });
  expect(await first).toEqual(await second);
});

test('initAuth: clears the session when profile Browse is Unauthenticated', async () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const mockState = buildMockState();
    const mockHelpers = buildMockHelpers();
    mockState.tokens.value = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
    };
    mockState.shouldRefreshToken.value = false;
    mockHelpers.updateTokenIdentity = () => {
      mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
      return true;
    };
    mockState._recorders.Browse.reject(
      new ChoysumError({
        domain: 'api',
        code: 'UNKNOWN',
        message: 'token signature is invalid',
      }).withGrpcCode(GrpcCode.Unauthenticated)
    );

    const actions = defineAuthActions(mockState as any, mockHelpers as any, {
      isClient: true,
      clearAuthStorage: () => {},
    });

    await actions.ensureAuthReady();

    expect(mockState.initialized.value).toBe(true);
    expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
    expect(mockState._recorders.GetPermissionState.calls.length).toBe(0);
  } finally {
    console.warn = prevWarn;
  }
});

test('revalidateSession: clears leftover tokens the server rejects', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.shouldRefreshToken.value = false;
  mockState.currentUser.value = { Id: 'usr_1', Username: 'admin' } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockState._recorders.Browse.reject(
    new ChoysumError({
      domain: 'api',
      code: 'UNKNOWN',
      message: '[unauthenticated] invalid token',
    }).withGrpcCode(GrpcCode.Unauthenticated)
  );

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(false);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('revalidateSession: keeps the session when Browse is temporarily down', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.isAuthenticated.value = true;
  mockState.shouldRefreshToken.value = false;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockState._recorders.Browse.reject(new Error('browse down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(true);
  expect(mockState.tokens.value?.refreshToken).toBe('refresh');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('initAuth: clears the session when permission-state load is Unauthenticated', async () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const mockState = buildMockState();
    const mockHelpers = buildMockHelpers();
    mockState.tokens.value = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
    };
    mockState.shouldRefreshToken.value = false;
    mockHelpers.updateTokenIdentity = () => {
      mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
      return true;
    };
    mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'admin' });
    mockState._recorders.GetPermissionState.reject(
      new ChoysumError({
        domain: 'api',
        code: 'UNKNOWN',
        message: '[unauthenticated] invalid token',
      }).withGrpcCode(GrpcCode.Unauthenticated)
    );

    const actions = defineAuthActions(mockState as any, mockHelpers as any, {
      isClient: true,
      clearAuthStorage: () => {},
    });

    await actions.ensureAuthReady();

    expect(mockState.initialized.value).toBe(true);
    expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
  } finally {
    console.warn = prevWarn;
  }
});

test('revalidateSession: drops the session when the access token is missing', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockHelpers.updateTokenIdentity = () => false;

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(false);
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(0);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('revalidateSession: drops the session when no refresh token remains', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.isAuthenticated.value = true;

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(false);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('revalidateSession: drops the session when token identity cannot be restored', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockHelpers.updateTokenIdentity = () => false;
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(false);
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(1);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('revalidateSession: refreshes a near-expiry token and keeps a live session', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'admin' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: 'en_US',
      }),
    }),
  });

  expect(await actions.revalidateSession()).toBe(true);
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(1);
  expect(mockState.tokens.value?.accessToken).toBe('access-2');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('revalidateSession: keeps the session when refresh profile Browse is temporarily down', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockState.identity.value = {
    userId: 'usr_1',
    metadata: { userVersion: 1, permStateVersion: 1 },
  } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: 'usr_1',
      metadata: { userVersion: 2, permStateVersion: 1 },
    } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.reject(new Error('browse down'));

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(true);
  expect(mockState.tokens.value?.refreshToken).toBe('refresh-2');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('revalidateSession: drops the session when refresh returns no refresh token', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.calls.push({ args: [] });
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'access-2',
    refreshToken: '',
    expiresAt: Date.now() + 3600_000,
  });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  expect(await actions.revalidateSession()).toBe(false);
  expect(mockState.tokens.value).toBe(null);
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBeGreaterThan(0);
});

test('revalidateSession: does not restore tokens after logout during refresh', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.calls.push({ args: [] });
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };

  let resolveRefresh: (value: unknown) => void = () => {};
  const refreshDeferred = new Promise(resolve => {
    resolveRefresh = resolve;
  });
  mockState._recorders.RefreshTokens.returnValue(refreshDeferred);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });
  const probe = actions.revalidateSession();
  actions.clearAuth();
  resolveRefresh({
    accessToken: 'stale-access',
    refreshToken: 'stale-refresh',
    expiresAt: Date.now() + 3600_000,
  });

  expect(await probe).toBe(false);
  expect(mockState.tokens.value).toBe(null);
});

test('revalidateSession: does not clear a newer login after a stale Browse rejection', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.shouldRefreshToken.value = false;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  let releaseBrowse: ((err: unknown) => void) | undefined;
  mockState.userStore.Browse = () =>
    new Promise((_, reject) => {
      releaseBrowse = reject;
    });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
  });

  const pending = actions.revalidateSession();
  await Promise.resolve();
  mockState.tokens.value = {
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.isAuthenticated.value = true;
  releaseBrowse?.(
    new ChoysumError({
      domain: 'api',
      code: 'UNKNOWN',
      message: '[unauthenticated] invalid token',
    }).withGrpcCode(GrpcCode.Unauthenticated)
  );

  expect(await pending).toBe(true);
  expect(mockState.tokens.value?.refreshToken).toBe('refresh-b');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('revalidateSession: refreshes a malformed access token before treating the session as live', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'bad-access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.shouldRefreshToken.value = false;
  let identityCalls = 0;
  mockHelpers.updateTokenIdentity = () => {
    identityCalls += 1;
    if (identityCalls === 1) {
      throw new Error('malformed access token');
    }
    mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
    return true;
  };
  mockState._recorders.RefreshTokens.resolve({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });
  mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'admin' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: 'en_US',
      }),
    }),
  });

  expect(await actions.revalidateSession()).toBe(true);
  expect(mockState._recorders.RefreshTokens.calls.length).toBe(1);
  expect(mockState.tokens.value?.accessToken).toBe('access-2');
  expect(mockHelpers._recorders.resetAuthState.calls.length).toBe(0);
});

test('revalidateSession: does not adopt a newer login after a stale refresh', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 1000,
  };
  mockState.shouldRefreshToken.value = true;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: mockState.tokens.value?.refreshToken === 'refresh-b' ? 'usr_2' : 'usr_1',
      tokenId: 'tok_1',
    } as any;
    return true;
  };
  let releaseRefresh: ((value: unknown) => void) | undefined;
  mockState.userStore.RefreshTokens = () =>
    new Promise(resolve => {
      releaseRefresh = resolve;
    });
  mockState._recorders.Login.resolve({
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  });
  let browseCalls = 0;
  mockState.userStore.Browse = async () => {
    browseCalls += 1;
    if (browseCalls === 1) return { Id: 'usr_2', Username: 'newer' };
    throw new ChoysumError({
      domain: 'api',
      code: 'UNKNOWN',
      message: '[unauthenticated] invalid token',
    }).withGrpcCode(GrpcCode.Unauthenticated);
  };

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: 'en_US',
      }),
    }),
  });

  const pending = actions.revalidateSession();
  await Promise.resolve();
  await actions.login('newer', 'secret');
  releaseRefresh?.({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });

  expect(await pending).toBe(true);
  expect(mockState.tokens.value?.refreshToken).toBe('refresh-b');
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_2');
});

test('revalidateSession: keeps a newer login when a malformed token refresh is superseded', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'bad-access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.shouldRefreshToken.value = false;
  mockHelpers.updateTokenIdentity = () => {
    if (mockState.tokens.value?.refreshToken === 'refresh-b') {
      mockState.identity.value = { userId: 'usr_2', tokenId: 'tok_2' } as any;
      return true;
    }
    throw new Error('malformed access token');
  };
  let releaseRefresh: ((value: unknown) => void) | undefined;
  mockState.userStore.RefreshTokens = () =>
    new Promise(resolve => {
      releaseRefresh = resolve;
    });
  mockState._recorders.Login.resolve({
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  });
  mockState.userStore.Browse = async () => ({ Id: 'usr_2', Username: 'newer' });

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async () => null,
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async () => undefined,
        lang: 'en_US',
      }),
    }),
  });

  const pending = actions.revalidateSession();
  await Promise.resolve();
  await actions.login('newer', 'secret');
  releaseRefresh?.({
    accessToken: 'access-2',
    refreshToken: 'refresh-2',
    expiresAt: Date.now() + 3600_000,
  });

  expect(await pending).toBe(true);
  expect(mockState.tokens.value?.refreshToken).toBe('refresh-b');
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_2');
});

test('loadUser: drops a stale profile after a newer login', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: mockState.tokens.value?.refreshToken === 'refresh-b' ? 'usr_2' : 'usr_1',
    } as any;
    return true;
  };
  let releaseBrowse: ((user: unknown) => void) | undefined;
  let browseCalls = 0;
  mockState.userStore.Browse = () => {
    browseCalls += 1;
    if (browseCalls === 1) {
      return new Promise(resolve => {
        releaseBrowse = resolve;
      });
    }
    return Promise.resolve({ Id: 'usr_2', Username: 'newer', LanguageId: 'lang_en' });
  };
  mockState._recorders.Login.resolve({
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  });
  const setLang = makeFn();
  setLang.resolve(undefined);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async () => ({ Code: 'en_US' }),
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: setLang.fn,
        lang: 'en_US',
      }),
    }),
  });

  const pending = actions.loadUser(true);
  await Promise.resolve();
  await actions.login('newer', 'secret');
  releaseBrowse?.({ Id: 'usr_1', Username: 'stale', LanguageId: 'lang_zh' });

  expect(await pending).toBe(true);
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_2');
  expect(setLang.calls.some(call => call.args[0] === 'zh_CN')).toBe(false);
});

test('loadUser: skips stale appearance and language writes after logout', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockState._recorders.Browse.resolve({
    Id: 'usr_1',
    Username: 'ada',
    LanguageId: 'lang_zh',
    Theme: 'dark',
    Density: 'compact',
  });
  let releaseI18n: ((value: any) => void) | undefined;
  const setLang = makeFn();
  setLang.resolve(undefined);

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async () => ({ Code: 'zh_CN' }),
      Search: async () => [],
    }),
    importI18nStore: () =>
      new Promise(resolve => {
        releaseI18n = resolve;
      }),
  });

  const pending = actions.loadUser(true);
  await Promise.resolve();
  await Promise.resolve();
  actions.clearAuth();
  releaseI18n?.({
    useI18nStore: () => ({
      setLang: setLang.fn,
      lang: 'en_US',
    }),
  });

  expect(await pending).toBe(true);
  expect(setLang.calls.length).toBe(0);
});

test('loadUser: skips a stale language write after lookup finishes post-login', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: mockState.tokens.value?.refreshToken === 'refresh-b' ? 'usr_2' : 'usr_1',
    } as any;
    return true;
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.fn();
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };
  mockState.userStore.Browse = async (userId: string) =>
    userId === 'usr_2'
      ? { Id: 'usr_2', Username: 'newer', LanguageId: 'lang_en' }
      : { Id: 'usr_1', Username: 'stale', LanguageId: 'lang_zh' };
  mockState._recorders.Login.resolve({
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  });
  let releaseLang: ((row: { Code: string }) => void) | undefined;
  let langBrowseCalls = 0;
  const applied: string[] = [];
  let lang = 'en_US';

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async (id: string) => {
        langBrowseCalls += 1;
        if (langBrowseCalls === 1) {
          return await new Promise<{ Code: string }>(resolve => {
            releaseLang = resolve;
          });
        }
        return { Code: id === 'lang_zh' ? 'zh_CN' : 'en_US' };
      },
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async (next: string) => {
          applied.push(next);
          lang = next;
        },
        get lang() {
          return lang;
        },
      }),
    }),
  });

  const pending = actions.loadUser(true);
  for (let i = 0; i < 40 && typeof releaseLang !== 'function'; i += 1) {
    await Promise.resolve();
  }
  expect(typeof releaseLang).toBe('function');
  await actions.login('newer', 'secret');
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_2');
  releaseLang?.({ Code: 'zh_CN' });

  expect(await pending).toBe(true);
  expect(applied.includes('zh_CN')).toBe(false);
  expect(lang).toBe('en_US');
});

test('loadUser: restores the newer session language after a stale setLang finishes', async () => {
  const mockState = buildMockState();
  const mockHelpers = buildMockHelpers();
  mockState.tokens.value = {
    accessToken: 'access',
    refreshToken: 'refresh',
    expiresAt: Date.now() + 3600_000,
  };
  mockState.identity.value = { userId: 'usr_1' } as any;
  mockHelpers.updateTokenIdentity = () => {
    mockState.identity.value = {
      userId: mockState.tokens.value?.refreshToken === 'refresh-b' ? 'usr_2' : 'usr_1',
    } as any;
    return true;
  };
  mockHelpers.resetAuthState = () => {
    mockHelpers._recorders.resetAuthState.fn();
    mockState.tokens.value = null;
    mockState.identity.value = null;
    mockState.currentUser.value = null;
  };
  mockState.userStore.Browse = async (userId: string) =>
    userId === 'usr_2'
      ? { Id: 'usr_2', Username: 'newer', LanguageId: 'lang_en' }
      : { Id: 'usr_1', Username: 'stale', LanguageId: 'lang_zh' };
  mockState._recorders.Login.resolve({
    accessToken: 'access-b',
    refreshToken: 'refresh-b',
    expiresAt: Date.now() + 3600_000,
  });
  let releaseSetLang: (() => void) | undefined;
  let setLangCalls = 0;
  const applied: string[] = [];
  let lang = 'en_US';

  const actions = defineAuthActions(mockState as any, mockHelpers as any, {
    isClient: true,
    clearAuthStorage: () => {},
    createLanguageStore: () => ({
      Browse: async (id: string) => ({ Code: id === 'lang_zh' ? 'zh_CN' : 'en_US' }),
      Search: async () => [],
    }),
    importI18nStore: async () => ({
      useI18nStore: () => ({
        setLang: async (next: string) => {
          setLangCalls += 1;
          if (setLangCalls === 1) {
            await new Promise<void>(resolve => {
              releaseSetLang = resolve;
            });
          }
          applied.push(next);
          lang = next;
        },
        get lang() {
          return lang;
        },
      }),
    }),
  });

  const pending = actions.loadUser(true);
  for (let i = 0; i < 40 && typeof releaseSetLang !== 'function'; i += 1) {
    await Promise.resolve();
  }
  expect(typeof releaseSetLang).toBe('function');
  await actions.login('newer', 'secret');
  expect((mockState.currentUser.value as any)?.Id).toBe('usr_2');
  releaseSetLang?.();

  expect(await pending).toBe(true);
  expect(applied[applied.length - 1]).toBe('en_US');
  expect(lang).toBe('en_US');
});

test('initAuth: keeps session when permission-state load fails', async () => {
  const prevWarn = console.warn;
  console.warn = () => {};
  try {
    const mockState = buildMockState();
    const mockHelpers = buildMockHelpers();
    mockState.tokens.value = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3600_000,
    };
    mockState.shouldRefreshToken.value = false;
    mockHelpers.updateTokenIdentity = () => {
      mockState.identity.value = { userId: 'usr_1', tokenId: 'tok_1' } as any;
      return true;
    };
    mockState._recorders.Browse.resolve({ Id: 'usr_1', Username: 'admin' });
    mockState._recorders.GetPermissionState.reject(new Error('perm down'));
    const actions = defineAuthActions(mockState as any, mockHelpers as any, {
      isClient: true,
      clearAuthStorage: () => {},
    });
    await actions.ensureAuthReady();
    expect(mockState.initialized.value).toBe(true);
    expect(mockState.tokens.value?.refreshToken).toBe('refresh');
  } finally {
    console.warn = prevWarn;
  }
});

