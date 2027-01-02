// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  ChoyFormView,
  ChoyManyToManyField,
  ChoyTab,
  ChoyTabs,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import RoleFormView from './RoleFormView.vue';
import RoleGrantUsersField from './RoleGrantUsersField.vue';
import RoleDataRulesField from './RoleDataRulesField.vue';
import RoleUiAccessField from './RoleUiAccessField.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedRoleWritePermission(actions: string[] = ['*']) {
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

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || Comp.__name || 'Stub',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.());
    },
  });
}

function buildStore(row: { Id: string; Code: string; Name: string; IsActive: boolean }) {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-role-activate-store',
    modelName: 'auth.Role',
    storeId: 'role-form-activate',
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
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls, row };
}

async function mountRoleForm(store: unknown, row: Record<string, unknown>, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/auth/roles/${recordId}`, fullPath: `/auth/roles/${recordId}`, params: { id: recordId } },
  });
  stubPassthrough(RoleGrantUsersField);
  stubPassthrough(RoleDataRulesField);
  stubPassthrough(RoleUiAccessField);
  stubPassthrough(ChoyManyToManyField);
  stubPassthrough(ChoyTabs);
  stubPassthrough(ChoyTab);
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    setup(_: unknown, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyFormView' }, [
          slots['title-menu']?.({ formData: row, recordId, loading: false }),
          slots.default?.({ formData: row, viewMode: 'display', loading: false, recordId }),
        ]);
    },
  });
  const mounted = mountApp(RoleFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedRoleWritePermission();
  await flushPromises();
  return mounted;
}

function restoreRoleFormStubs() {
  restoreSfc(RoleGrantUsersField as any);
  restoreSfc(RoleDataRulesField as any);
  restoreSfc(RoleUiAccessField as any);
  restoreSfc(ChoyManyToManyField as any);
  restoreSfc(ChoyTabs as any);
  restoreSfc(ChoyTab as any);
  restoreSfc(ChoyFormView as any);
}

test('RoleFormView: display shows Active badge and Deactivate when active', async () => {
  const built = buildStore({ Id: 'r-active', Code: 'SALES', Name: 'Sales', IsActive: true });
  const mounted = await mountRoleForm(built.store, built.row, 'r-active');
  try {
    expect(mounted.q('[data-testid=role-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=role-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-activate]')).toBeNull();
  } finally {
    mounted.unmount();
    restoreRoleFormStubs();
  }
});

test('RoleFormView: Activate calls Role.Activate and does not UpdateById', async () => {
  const built = buildStore({
    Id: 'r-act',
    Code: 'OPS',
    Name: 'Ops',
    IsActive: false,
  });
  const mounted = await mountRoleForm(built.store, built.row, 'r-act');
  try {
    expect(mounted.q('[data-testid=role-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('r-act');
    await flushPromises();
    expect(built.activateCalls).toEqual([{ Ids: ['r-act'] }]);
    expect(built.updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
    restoreRoleFormStubs();
  }
});

test('RoleFormView: Deactivate, missing methods, and reload branches', async () => {
  const built = buildStore({ Id: 'r-paths', Code: 'QA', Name: 'QA', IsActive: true });
  const mounted = await mountRoleForm(built.store, built.row, 'r-paths');
  try {
    const setup = mounted.setupState();
    await setup.onDeactivate('r-paths');
    await flushPromises();
    expect(built.deactivateCalls).toEqual([{ Ids: ['r-paths'] }]);
    await setup.onActivate('  ');
    await setup.onDeactivate('');
    setup.activeBusy = true;
    await setup.onActivate('r-paths');
    await setup.onDeactivate('r-paths');
    setup.activeBusy = false;

    (built.store as any).Browse = async () => ({});
    await setup.reloadRecordViaBrowse('r-paths');
    await setup.reloadRecordViaBrowse('');
    delete (built.store as any).Browse;
    await setup.reloadRecordViaBrowse('r-paths');
    (built.store as any).Browse = async () => ({ Id: 'r-paths', Code: 'QA', Name: 'QA', IsActive: false });

    setup.formViewRef = { getViewMode: () => 'display', reloadDisplay: async () => undefined };
    await setup.reloadRecord('r-paths');
    setup.formViewRef = { getViewMode: () => 'display', refresh: async () => undefined };
    await setup.reloadRecord('r-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => {
        throw new Error('reload failed');
      },
    };
    await setup.reloadRecord('r-paths');
    setup.formViewRef = { getViewMode: () => 'edit' };
    await setup.reloadRecord('r-paths');

    delete (built.store as any).Activate;
    const orig = ChoyMessage.error;
    ChoyMessage.error = (() => 0) as typeof ChoyMessage.error;
    try {
      await setup.onActivate('r-paths');
      delete (built.store as any).Deactivate;
      await setup.onDeactivate('r-paths');
    } finally {
      ChoyMessage.error = orig;
    }
  } finally {
    mounted.unmount();
    restoreRoleFormStubs();
  }
});
