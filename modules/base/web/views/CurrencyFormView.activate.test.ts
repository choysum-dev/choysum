// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  flushPromises,
  mountApp,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import CurrencyFormView from './CurrencyFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedCurrencyWritePermission(actions: string[] = ['*']) {
  const auth = useAuthStore();
  auth.identity = {
    metadata: { activeCompanyId: 'c-main', enabledCompanyIds: ['c-main'] },
  } as any;
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions } },
    },
  } as any;
}

function buildStore(row: { Id: string; Code: string; IsActive: boolean; Name?: string }) {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-currency-activate-store',
    modelName: 'base.Currency',
    storeId: 'currency-form-activate',
    state: {
      records: { [row.Id]: { ...row } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      row.IsActive = true;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Code: row.Code, IsActive: true }] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      row.IsActive = false;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Code: row.Code, IsActive: false }] };
    },
    UpdateById: async (...args: unknown[]) => {
      updateByIdCalls.push(args);
      return row;
    },
    Browse: async () => ({ ...row }),
    Search: async () => [],
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls };
}

async function mountCurrencyForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/base/currencies/${recordId}`, fullPath: `/base/currencies/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(CurrencyFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedCurrencyWritePermission();
  await flushPromises();
  return mounted;
}

test('CurrencyFormView: display shows Active badge and Deactivate when active', async () => {
  const { store } = buildStore({ Id: 'cur-active', Code: 'CNY', IsActive: true, Name: 'Yuan' });
  const mounted = await mountCurrencyForm(store, 'cur-active');
  try {
    expect(mounted.q('[data-testid=currency-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=currency-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=currency-activate]')).toBeNull();
    expect(mounted.q('[data-testid=form-statusbar-buttons]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('CurrencyFormView: display shows Inactive badge and Activate when inactive', async () => {
  const { store } = buildStore({ Id: 'cur-inactive', Code: 'USD', IsActive: false, Name: 'Dollar' });
  const mounted = await mountCurrencyForm(store, 'cur-inactive');
  try {
    expect(mounted.q('[data-testid=currency-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mounted.q('[data-testid=currency-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=currency-deactivate]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('CurrencyFormView: Activate calls Currency.Activate and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore({
    Id: 'cur-act',
    Code: 'EUR',
    IsActive: false,
    Name: 'Euro',
  });
  const mounted = await mountCurrencyForm(store, 'cur-act');
  try {
    expect(mounted.q('[data-testid=currency-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('cur-act');
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['cur-act'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
  }
});

test('CurrencyFormView: header hosts the active badge instead of an IsActive switch', async () => {
  const { store } = buildStore({ Id: 'cur-noswitch', Code: 'CNY', IsActive: true, Name: 'Yuan' });
  const mounted = await mountCurrencyForm(store, 'cur-noswitch');
  try {
    const title = mounted.q('[data-testid=choy-form-sheet-title]');
    expect(title).not.toBeNull();
    expect(title?.querySelector('[data-testid=currency-form-active-badge]')).toBeTruthy();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(title?.querySelector('[data-prop=IsActive]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});
