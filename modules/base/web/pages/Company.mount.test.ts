// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import CompanyPage from './Company.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('Company create page copies defaults from the active company', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies/new', fullPath: '/base/companies/new', params: {} },
  });
  const auth = useAuthStore();
  auth.identity = { metadata: { activeCompanyId: 'c-main' } } as any;

  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    $id: 'company-page-store',
    modelName: 'base.Company',
    storeId: 'Company_/base/companies/new',
    state: { records: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Browse: async () => ({
      Id: 'c-main',
      Timezone: 'Asia/Shanghai',
      CurrencyId: 'cur-cny',
      LanguageId: 'lang-zh',
      CountryId: 'c-cn',
    }),
  });

  const mounted = mountApp(CompanyPage as any, {
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    expect(mounted.setupState().ready).toBe(true);
    expect(mounted.setupState().initialValues.Timezone).toBe('Asia/Shanghai');
    expect(mounted.setupState().initialValues.CurrencyId).toBe('cur-cny');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('Company create page keeps the browser timezone when Browse fails', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies/new', fullPath: '/base/companies/new', params: {} },
  });
  const auth = useAuthStore();
  auth.identity = { metadata: { activeCompanyId: 'c-main' } } as any;
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    $id: 'company-page-store-fail',
    Browse: async () => {
      throw new Error('browse failed');
    },
  });
  const mounted = mountApp(CompanyPage as any, {
    plugins: [pinia, router as any],
  });
  try {
    await flushPromises();
    expect(mounted.setupState().ready).toBe(true);
    expect(String(mounted.setupState().initialValues.Timezone || '').length).toBeGreaterThan(0);
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});
