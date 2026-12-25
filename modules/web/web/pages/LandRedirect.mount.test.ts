// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { createI18n } from 'vue-i18n';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { useAuthStore } from '@/auth/web/stores/auth';
import LandRedirect from './LandRedirect.vue';
import { NO_LAND_PATH } from '@/web/web/router/resolveDefaultLandPath';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function mountLand(setup: (auth: ReturnType<typeof useAuthStore>, router: any) => void) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { name: 'land', path: '/land', fullPath: '/land', params: {}, query: {}, meta: {} },
  });
  const replaced: unknown[] = [];
  router.replace = async (to: unknown) => {
    replaced.push(to);
  };
  const auth = useAuthStore(pinia);
  setup(auth, router);
  const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: {} } });
  const mounted = mountApp(LandRedirect as any, { plugins: [pinia, router, i18n] });
  return { mounted, replaced, auth };
}

test('LandRedirect sends guests to login', async () => {
  const { mounted, replaced } = mountLand((auth) => {
    (auth as any).ensureAuthReady = async () => {};
    (auth as any).isAuthenticated = false;
  });
  await flushPromises();
  expect(replaced).toEqual([{ name: 'login' }]);
  mounted.unmount();
});

test('LandRedirect replaces with the runtime land path or the empty land page', async () => {
  const { mounted, replaced } = mountLand((auth) => {
    (auth as any).ensureAuthReady = async () => {};
    auth.tokens = {
      accessToken: 'access',
      refreshToken: 'refresh',
      expiresAt: Date.now() + 3_600_000,
      refreshExpiresAt: Date.now() + 7_200_000,
    } as any;
    (auth as any).loadPermissionState = async () => {};
    (auth as any).permissionState = { permStateVersion: 0, byCompany: {} };
  });
  await flushPromises();
  expect(replaced.length).toBe(1);
  mounted.unmount();
});

test('LandRedirect falls back when auth readiness throws', async () => {
  const { mounted, replaced } = mountLand((auth) => {
    (auth as any).ensureAuthReady = async () => {
      throw new Error('auth down');
    };
  });
  await flushPromises();
  expect(replaced).toEqual([NO_LAND_PATH]);
  mounted.unmount();
});
