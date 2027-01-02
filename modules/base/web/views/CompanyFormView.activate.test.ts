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
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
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

test('CompanyFormView: Deactivate, missing methods, helpers, and reload branches', async () => {
  const { store, deactivateCalls } = buildStore({ Id: 'c-paths', Code: 'BR02', IsActive: true, Name: 'Branch' });
  const mounted = await mountCompanyForm(store, 'c-paths');
  try {
    const setup = mounted.setupState();
    expect(setup.hasLogo({ Logo: '  ' })).toBe(false);
    expect(setup.hasLogo({ Logo: 'logo.png' })).toBe(true);
    expect(setup.hasLogo({ Logo: { Id: 'att-1' } })).toBe(true);
    expect(setup.hasLogo({})).toBe(false);
    setup.formViewRef = {
      getFormData: () => ({ Timezone: 'Asia/Shanghai', CurrencyId: 'cur-1', IsActive: true }),
    };
    expect(setup.childDefaultRecord().Timezone).toBe('Asia/Shanghai');
    expect(setup.addressFormViewProps({}).mismatchHint).toBeTruthy();
    expect(setup.addressFormViewProps({ CountryId: 'c-cn' }).defaultCountryId).toBe('c-cn');
    expect(setup.addressFormViewProps({ CountryId: { Id: 'c-cn', DisplayName: '中国' } }).defaultCountry.Id).toBe(
      'c-cn',
    );

    await setup.onDeactivate('c-paths');
    await flushPromises();
    expect(deactivateCalls).toEqual([{ Ids: ['c-paths'] }]);
    await setup.onActivate('  ');
    await setup.onDeactivate('');
    setup.activeBusy = true;
    await setup.onActivate('c-paths');
    await setup.onDeactivate('c-paths');
    setup.activeBusy = false;

    (store as any).Browse = async () => ({});
    await setup.reloadRecordViaBrowse('c-paths');
    await setup.reloadRecordViaBrowse('');
    delete (store as any).Browse;
    await setup.reloadRecordViaBrowse('c-paths');
    (store as any).Browse = async () => ({ Id: 'c-paths', Code: 'BR02', IsActive: false });

    setup.formViewRef = { getViewMode: () => 'display', reloadDisplay: async () => undefined };
    await setup.reloadRecord('c-paths');
    setup.formViewRef = { getViewMode: () => 'display', refresh: async () => undefined };
    await setup.reloadRecord('c-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => {
        throw new Error('reload failed');
      },
    };
    await setup.reloadRecord('c-paths');
    setup.formViewRef = { getViewMode: () => 'edit' };
    await setup.reloadRecord('c-paths');

    delete (store as any).Activate;
    const orig = ChoyMessage.error;
    ChoyMessage.error = (() => 0) as typeof ChoyMessage.error;
    try {
      await setup.onActivate('c-paths');
      delete (store as any).Deactivate;
      await setup.onDeactivate('c-paths');
    } finally {
      ChoyMessage.error = orig;
    }
  } finally {
    mounted.unmount();
  }
});
