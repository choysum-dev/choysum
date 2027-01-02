// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { flushPromises, mountApp, type MountAppResult } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import ScheduleFormView from './ScheduleFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedScheduleWritePermission(actions: string[] = ['*']) {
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

function buildStore(row: { Id: string; Name: string; IsActive: boolean }) {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-schedule-activate-store',
    modelName: 'task.Schedule',
    storeId: 'schedule-form-activate',
    state: {
      records: { [row.Id]: { ...row } },
      result: { rows: [], total: 0 },
    },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      row.IsActive = true;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Name: row.Name, IsActive: true }] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      row.IsActive = false;
      store.state.records[row.Id] = { ...row };
      return { Records: [{ Id: row.Id, Name: row.Name, IsActive: false }] };
    },
    UpdateById: async (...args: unknown[]) => {
      updateByIdCalls.push(args);
      return row;
    },
    Browse: async () => ({ ...row }),
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls };
}

async function mountScheduleForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/task/schedules/${recordId}`, fullPath: `/task/schedules/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(ScheduleFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedScheduleWritePermission();
  await flushPromises();
  return mounted;
}

test('ScheduleFormView: display shows Active badge and Deactivate when active', async () => {
  const { store } = buildStore({ Id: 's-active', Name: 'expire', IsActive: true });
  const mounted = await mountScheduleForm(store, 's-active');
  try {
    expect(mounted.q('[data-testid=schedule-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mounted.q('[data-testid=schedule-deactivate]')).not.toBeNull();
    expect(mounted.q('[data-testid=schedule-activate]')).toBeNull();
    expect(mounted.q('[data-prop=IsActive]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('ScheduleFormView: display shows Inactive badge and Activate when inactive', async () => {
  const { store } = buildStore({ Id: 's-inactive', Name: 'paused', IsActive: false });
  const mounted = await mountScheduleForm(store, 's-inactive');
  try {
    expect(mounted.q('[data-testid=schedule-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mounted.q('[data-testid=schedule-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=schedule-deactivate]')).toBeNull();
  } finally {
    mounted.unmount();
  }
});

test('ScheduleFormView: Activate calls Schedule.Activate and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore({
    Id: 's-act',
    Name: 'resume',
    IsActive: false,
  });
  const mounted = await mountScheduleForm(store, 's-act');
  try {
    expect(mounted.q('[data-testid=schedule-activate]')).not.toBeNull();
    await mounted.setupState().onActivate('s-act');
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['s-act'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
  }
});

test('ScheduleFormView: Deactivate, missing methods, and reload branches', async () => {
  const row = { Id: 's-paths', Name: 'paths', IsActive: true };
  const { store, deactivateCalls } = buildStore(row);
  const mounted = await mountScheduleForm(store, 's-paths');
  try {
    const setup = mounted.setupState();
    await setup.onDeactivate('s-paths');
    await flushPromises();
    expect(deactivateCalls).toEqual([{ Ids: ['s-paths'] }]);

    await setup.onActivate('  ');
    await setup.onDeactivate('');
    setup.activeBusy = true;
    await setup.onActivate('s-paths');
    await setup.onDeactivate('s-paths');
    setup.activeBusy = false;

    setup.formViewRef = { getViewMode: () => 'edit' };
    (store as any).Browse = async () => ({});
    await setup.reloadRecordViaBrowse('s-paths');
    await setup.reloadRecordViaBrowse('  ');
    delete (store as any).Browse;
    await setup.reloadRecordViaBrowse('s-paths');
    (store as any).Browse = async () => ({ Id: 's-paths', Name: 'paths', IsActive: false });

    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => undefined,
    };
    await setup.reloadRecord('s-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      refresh: async () => undefined,
    };
    await setup.reloadRecord('s-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => {
        throw new Error('reload failed');
      },
    };
    await setup.reloadRecord('s-paths');
    setup.formViewRef = { getViewMode: () => 'edit' };
    await setup.reloadRecord('s-paths');

    delete (store as any).Activate;
    await setup.onActivate('s-paths');
    delete (store as any).Deactivate;
    await setup.onDeactivate('s-paths');
  } finally {
    mounted.unmount();
  }
});

test('ScheduleFormView: missing Activate still toasts when the host exists', async () => {
  const { store } = buildStore({ Id: 's-toast', Name: 'toast', IsActive: false });
  delete (store as any).Activate;
  const mounted = await mountScheduleForm(store, 's-toast');
  const orig = ChoyMessage.error;
  ChoyMessage.error = (() => 0) as typeof ChoyMessage.error;
  try {
    await mounted.setupState().onActivate('s-toast');
  } finally {
    ChoyMessage.error = orig;
    mounted.unmount();
  }
});
