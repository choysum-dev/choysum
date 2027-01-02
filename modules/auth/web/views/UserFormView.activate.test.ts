// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, mountApp, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import UserFormView from './UserFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedUserWritePermission(actions: string[] = ['*']) {
  const auth = useAuthStore();
  auth.identity = {
    userId: 'admin-session',
    metadata: { activeCompanyId: 'c-main', enabledCompanyIds: ['c-main'] },
  } as any;
  auth.permissionState = {
    permStateVersion: 1,
    byCompany: {
      '*': { ui: { routes: [], menus: [], actions } },
    },
  } as any;
  auth.currentUser = { Id: 'admin-session' } as any;
}

function buildStore(row: { Id: string; Username: string; IsActive: boolean }) {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-user-activate-store',
    modelName: 'auth.User',
    storeId: 'user-form-activate',
    state: {
      records: { [row.Id]: { ...row } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      row.IsActive = true;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Username: row.Username, IsActive: true }] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      row.IsActive = false;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Username: row.Username, IsActive: false }] };
    },
    UpdateById: async (...args: unknown[]) => {
      updateByIdCalls.push(args);
      return row;
    },
    Browse: async () => ({ ...row }),
    ResolveTechnicalPrincipal: async () => ({ Id: 'bot' }),
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls };
}

async function mountUserForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/auth/users/${recordId}`, fullPath: `/auth/users/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(UserFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedUserWritePermission();
  await flushPromises();
  return mounted;
}

test('UserFormView: display shows Active badge and Deactivate when active', async () => {
  const { store } = buildStore({ Id: 'u-active', Username: 'ada', IsActive: true });
  const mounted = await mountUserForm(store, 'u-active');
  try {
    expect(mounted.q('[data-testid=user-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=user-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-activate]')).toBeNull();
    expect(mounted.q('[data-prop=IsActive]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('UserFormView: display shows Inactive badge and Activate when inactive', async () => {
  const { store } = buildStore({ Id: 'u-inactive', Username: 'bob', IsActive: false });
  const mounted = await mountUserForm(store, 'u-inactive');
  try {
    expect(mounted.q('[data-testid=user-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mounted.q('[data-testid=user-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=user-deactivate]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('UserFormView: Activate calls User.Activate and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore({
    Id: 'u-act',
    Username: 'cara',
    IsActive: false,
  });
  const mounted = await mountUserForm(store, 'u-act');
  try {
    expect(mounted.q('[data-testid=user-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('u-act');
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['u-act'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
  }
});

test('UserFormView: Deactivate, missing methods, and reload branches', async () => {
  const { store, deactivateCalls } = buildStore({ Id: 'u-paths', Username: 'drew', IsActive: true });
  const mounted = await mountUserForm(store, 'u-paths');
  try {
    const setup = mounted.setupState();
    await setup.onDeactivate('u-paths');
    await flushPromises();
    expect(deactivateCalls).toEqual([{ Ids: ['u-paths'] }]);
    await setup.onActivate('  ');
    await setup.onDeactivate('');
    setup.activeBusy = true;
    await setup.onActivate('u-paths');
    await setup.onDeactivate('u-paths');
    setup.activeBusy = false;

    (store as any).Browse = async () => ({});
    await setup.reloadRecordViaBrowse('u-paths');
    await setup.reloadRecordViaBrowse('');
    delete (store as any).Browse;
    await setup.reloadRecordViaBrowse('u-paths');
    (store as any).Browse = async () => ({ Id: 'u-paths', Username: 'drew', IsActive: false });

    setup.formViewRef = { getViewMode: () => 'display', reloadDisplay: async () => undefined };
    await setup.reloadRecord('u-paths');
    setup.formViewRef = { getViewMode: () => 'display', refresh: async () => undefined };
    await setup.reloadRecord('u-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => {
        throw new Error('reload failed');
      },
    };
    await setup.reloadRecord('u-paths');
    setup.formViewRef = { getViewMode: () => 'edit' };
    await setup.reloadRecord('u-paths');

    delete (store as any).Activate;
    const orig = ChoyMessage.error;
    ChoyMessage.error = (() => 0) as typeof ChoyMessage.error;
    try {
      await setup.onActivate('u-paths');
      delete (store as any).Deactivate;
      await setup.onDeactivate('u-paths');
    } finally {
      ChoyMessage.error = orig;
    }
  } finally {
    mounted.unmount();
  }
});
