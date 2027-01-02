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
import BankFormView from './BankFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedBankWritePermission(actions: string[] = ['*']) {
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

function buildStore(row: { Id: string; Code?: string; IsActive: boolean; Name?: string }) {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-bank-activate-store',
    modelName: 'base.Bank',
    storeId: 'bank-form-activate',
    state: {
      records: { [row.Id]: { ...row } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      row.IsActive = true;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Code: row.Code || row.Name || '', IsActive: true }] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      row.IsActive = false;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Code: row.Code || row.Name || '', IsActive: false }] };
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

async function mountBankForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/base/banks/${recordId}`, fullPath: `/base/banks/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(BankFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedBankWritePermission();
  await flushPromises();
  return mounted;
}

test('BankFormView: display shows Active badge and Deactivate when active', async () => {
  const { store } = buildStore({ Id: 'bank-active', Code: 'ICBC', IsActive: true, Name: 'ICBC' });
  const mounted = await mountBankForm(store, 'bank-active');
  try {
    expect(mounted.q('[data-testid=bank-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=bank-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=bank-activate]')).toBeNull();
    expect(mounted.q('[data-testid=form-statusbar-buttons]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('BankFormView: display shows Inactive badge and Activate when inactive', async () => {
  const { store } = buildStore({ Id: 'bank-inactive', IsActive: false, Name: 'Hidden Bank' });
  const mounted = await mountBankForm(store, 'bank-inactive');
  try {
    expect(mounted.q('[data-testid=bank-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mounted.q('[data-testid=bank-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=bank-deactivate]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('BankFormView: Activate calls Bank.Activate and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore({
    Id: 'bank-act',
    IsActive: false,
    Name: 'Activate Me',
  });
  const mounted = await mountBankForm(store, 'bank-act');
  try {
    expect(mounted.q('[data-testid=bank-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('bank-act');
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['bank-act'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
  }
});

test('BankFormView: header hosts the active badge instead of an IsActive switch', async () => {
  const { store } = buildStore({ Id: 'bank-noswitch', IsActive: true, Name: 'ICBC' });
  const mounted = await mountBankForm(store, 'bank-noswitch');
  try {
    const title = mounted.q('[data-testid=choy-form-sheet-title]');
    expect(title).not.toBeNull();
    expect(title?.querySelector('[data-testid=bank-form-active-badge]')).toBeTruthy();
    expect(title?.querySelector('[data-prop=IsActive]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});
