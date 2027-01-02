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
import CompanyFormView from './CompanyFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedCompanyWritePermission(actions: string[] = ['*']) {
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
    $id: 'fe-stub-company-activate-store',
    modelName: 'base.Company',
    storeId: 'company-form-activate',
    state: {
      records: { [row.Id]: { ...row } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      row.IsActive = true;
      store.state.records[row.Id] = { ...row };
      return { Id: row.Id, Code: row.Code, IsActive: true };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      row.IsActive = false;
      store.state.records[row.Id] = { ...row };
      return { Id: row.Id, Code: row.Code, IsActive: false };
    },
    UpdateById: async (...args: unknown[]) => {
      updateByIdCalls.push(args);
      return row;
    },
    Browse: async () => ({ ...row }),
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls };
}

async function mountCompanyForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/base/companies/${recordId}`, fullPath: `/base/companies/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(CompanyFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedCompanyWritePermission();
  await flushPromises();
  return mounted;
}

test('CompanyFormView: display shows Active badge and Deactivate when active', async () => {
  const { store } = buildStore({ Id: 'c-active', Code: 'MAIN', IsActive: true, Name: 'Main' });
  const mounted = await mountCompanyForm(store, 'c-active');
  try {
    expect(mounted.q('[data-testid=company-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=company-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-activate]')).toBeNull();
    expect(mounted.q('[data-testid=form-statusbar-buttons]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('CompanyFormView: display shows Inactive badge and Activate when inactive', async () => {
  const { store } = buildStore({ Id: 'c-inactive', Code: 'GZBR', IsActive: false, Name: 'Branch' });
  const mounted = await mountCompanyForm(store, 'c-inactive');
  try {
    expect(mounted.q('[data-testid=company-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mounted.q('[data-testid=company-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-deactivate]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('CompanyFormView: Activate calls Company.Activate and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore({
    Id: 'c-act',
    Code: 'BR01',
    IsActive: false,
    Name: 'Branch',
  });
  const mounted = await mountCompanyForm(store, 'c-act');
  try {
    expect(mounted.q('[data-testid=company-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('c-act');
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['c-act'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
  }
});

test('CompanyFormView: header hosts the active badge instead of an IsActive switch', async () => {
  const { store } = buildStore({ Id: 'c-noswitch', Code: 'MAIN', IsActive: true, Name: 'Main' });
  const mounted = await mountCompanyForm(store, 'c-noswitch');
  try {
    const title = mounted.q('[data-testid=choy-form-sheet-title]');
    expect(title).not.toBeNull();
    expect(title?.querySelector('[data-testid=company-form-active-badge]')).toBeTruthy();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(title?.querySelector('[data-prop=IsActive]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});
