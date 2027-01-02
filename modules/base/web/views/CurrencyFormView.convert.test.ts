// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { runWithRequestContext } from '@/core/rpc/context';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { flushPromises, mountApp, type MountAppResult } from '@/web/web/__tests__/mountApp';
import CurrencyFormView from './CurrencyFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedCurrencyWritePermission() {
  const auth = useAuthStore();
  auth.identity = {
    metadata: { activeCompanyId: 'c-main', enabledCompanyIds: ['c-main'] },
  } as any;
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions: ['*'] } },
    },
  } as any;
}

function buildStore() {
  const convertCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-currency-convert-store',
    modelName: 'base.Currency',
    storeId: 'currency-form-convert',
    state: {
      records: { 'cur-cny': { Id: 'cur-cny', Code: 'CNY', Name: 'Yuan', IsActive: true } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Convert: async (req: unknown) => {
      convertCalls.push(req);
      return { Amount: '7.10' };
    },
    Browse: async () => ({ Id: 'cur-cny', Code: 'CNY', Name: 'Yuan', IsActive: true }),
    Search: async () => [],
  };
  return { store, convertCalls };
}

async function mountCurrencyForm(store: unknown): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/currencies/cur-cny', fullPath: '/base/currencies/cur-cny', params: { id: 'cur-cny' } },
  });
  seedCurrencyWritePermission();
  let mounted: MountAppResult | undefined;
  await runWithRequestContext({ activeCompanyId: 'c-main' }, async () => {
    mounted = mountApp(CurrencyFormView as any, {
      props: { store, recordId: 'cur-cny', viewMode: 'display' },
      plugins: [pinia, router as any],
    });
    await flushPromises();
  });
  if (!mounted) throw new Error('CurrencyFormView did not mount');
  return mounted;
}

test('CurrencyFormView: convert, company rates, and rate defaults', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Currency') {
      return {
        Search: async () => [
          { Id: 'cur-usd', Code: 'USD', Name: 'Dollar' },
          { Id: '', Code: 'SKIP' },
        ],
      };
    }
    if (modelName === 'base.Company') {
      return {
        Browse: async () => ({ Id: 'c-main', CurrencyId: { Id: 'cur-cny' } }),
      };
    }
    if (modelName === 'base.ExchangeRate') {
      return {
        Search: async () => [
          {
            Id: 'rate-1',
            Date: '2026-12-31T00:00:00Z',
            Rate: '7.1',
            CurrencyId: { DisplayName: 'USD' },
            CompanyId: 'Globex',
          },
          { Id: '' },
        ],
      };
    }
    return null;
  };

  const { store, convertCalls } = buildStore();
  const mounted = await mountCurrencyForm(store);
  const orig = ChoyMessage.error;
  const toasts: string[] = [];
  ChoyMessage.error = ((msg: string) => {
    toasts.push(String(msg));
    return 0;
  }) as typeof ChoyMessage.error;
  try {
    const setup = mounted.setupState();
    expect(setup.convertTargets.some((row: { Id: string }) => row.Id === 'cur-usd')).toBe(true);
    expect(setup.isCompanyCurrency).toBe(true);
    expect(setup.companyRates[0]?.Date).toBe('2026-12-31');
    expect(setup.companyRates[0]?.Currency).toBe('USD');
    expect(setup.companyRates[0]?.Company).toBe('Globex');
    expect(setup.formatRateDate('')).toBe('');
    expect(setup.formatRateDate('not-a-date')).toBe('not-a-date');
    expect(setup.relationLabel(null)).toBe('');
    expect(setup.relationLabel(9)).toBe('9');
    expect(setup.relationLabel(true)).toBe('');
    expect(setup.relationLabel({ Code: 'EUR' })).toBe('EUR');

    setup.formViewRef = { getFormData: () => ({}) };
    expect(setup.rateDefaultRecord().CurrencyId.Id).toBe('cur-cny');
    setup.formViewRef = {
      getFormData: () => ({ Id: 'cur-cny', Name: 'Yuan', Code: 'CNY' }),
    };
    expect(setup.rateDefaultRecord().CurrencyId.Id).toBe('cur-cny');

    await setup.runConvert({ Id: 'cur-cny' });
    expect(toasts.length).toBeGreaterThan(0);
    setup.convertToId = 'cur-usd';
    await setup.runConvert({ Id: 'cur-cny' });
    await flushPromises();
    expect(convertCalls.length).toBe(1);
    expect(setup.convertResult).toBe('7.10');

    (store as any).Convert = undefined;
    await setup.runConvert({ Id: 'cur-cny' });
    expect(toasts.some(msg => /unavailable|failed|Convert/i.test(msg))).toBe(true);
  } finally {
    ChoyMessage.error = orig;
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('CurrencyFormView: convert target search failure clears the list', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Currency') {
      return {
        Search: async () => {
          throw new Error('search failed');
        },
      };
    }
    if (modelName === 'base.Company') {
      return {
        Browse: async () => {
          throw new Error('company failed');
        },
      };
    }
    return null;
  };
  const { store } = buildStore();
  const mounted = await mountCurrencyForm(store);
  try {
    expect(mounted.setupState().convertTargets).toEqual([]);
    expect(mounted.setupState().isCompanyCurrency).toBe(false);
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('CurrencyFormView: missing auth store still reads the request company', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Company') {
      return { Browse: async () => ({ Id: 'c-main', CurrencyId: 'cur-cny' }) };
    }
    if (modelName === 'base.ExchangeRate') {
      return { Search: async () => [] };
    }
    return null;
  };
  const { store } = buildStore();
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/currencies/cur-cny', fullPath: '/base/currencies/cur-cny', params: { id: 'cur-cny' } },
  });
  const auth = useAuthStore();
  Object.defineProperty(auth, 'identity', {
    configurable: true,
    get() {
      throw new Error('auth store unavailable');
    },
  });
  let mounted: MountAppResult | undefined;
  try {
    await runWithRequestContext({ activeCompanyId: 'c-main' }, async () => {
      mounted = mountApp(CurrencyFormView as any, {
        props: { store, recordId: 'cur-cny', viewMode: 'display' },
        plugins: [pinia, router as any],
      });
      await flushPromises();
    });
    expect(mounted?.setupState().isCompanyCurrency).toBe(true);
  } finally {
    mounted?.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});

test('CurrencyFormView: company rate search failure clears quoted rates', async () => {
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Company') {
      return { Browse: async () => ({ Id: 'c-main', CurrencyId: 'cur-cny' }) };
    }
    if (modelName === 'base.ExchangeRate') {
      return {
        Search: async () => {
          throw new Error('rates failed');
        },
      };
    }
    return null;
  };
  const { store } = buildStore();
  const mounted = await mountCurrencyForm(store);
  try {
    expect(mounted.setupState().isCompanyCurrency).toBe(true);
    expect(mounted.setupState().companyRates).toEqual([]);
  } finally {
    mounted.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
  }
});
