// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import CountryFormView from './CountryFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('CountryFormView: inactive default currency hint follows Browse', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/countries/cn', fullPath: '/base/countries/cn', params: { id: 'cn' } },
  });
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Currency') {
      return {
        Browse: async (id: string) => ({ Id: id, IsActive: id === 'cur-off' ? false : true }),
      };
    }
    return null;
  };
  const store = {
    modelName: 'base.Country',
    storeId: 'country-form-inactive-currency',
    state: { records: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const mounted = mountApp(CountryFormView as any, {
    props: { store, recordId: 'cn', viewMode: 'display' },
    plugins: [pinia, router as any],
    reactiveProps: true,
  });
  try {
    await flushPromises();
    const setup = mounted.setupState();
    await setup.refreshInactiveCurrency({});
    expect(setup.inactiveCurrencyId).toBe('');
    await setup.refreshInactiveCurrency({ DefaultCurrencyId: { Id: 'cur-off' } });
    expect(setup.inactiveCurrencyId).toBe('cur-off');
    expect(setup.inactiveDefaultCurrency({ DefaultCurrencyId: 'cur-off' })).toBe(true);
    await setup.refreshInactiveCurrency({ DefaultCurrencyId: 'cur-on' });
    expect(setup.inactiveCurrencyId).toBe('');
    setup.onFormChange({ formData: { DefaultCurrencyId: 'cur-off' } });
    await flushPromises();

    (globalThis as any).__choysumFeCreateModelStore = () => ({});
    await setup.refreshInactiveCurrency({ DefaultCurrencyId: 'cur-off' });
    (globalThis as any).__choysumFeCreateModelStore = () => ({
      Browse: async () => {
        throw new Error('browse failed');
      },
    });
    await setup.refreshInactiveCurrency({ DefaultCurrencyId: 'cur-off' });
    expect(setup.inactiveCurrencyId).toBe('');
    setup.inactiveCurrencyId = 'cur-off';
    mounted.props.recordId = 'us';
    await flushPromises();
    expect(setup.inactiveCurrencyId).toBe('');
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});
