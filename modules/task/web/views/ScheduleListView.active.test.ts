// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * ScheduleListView: IsActive is a read-only column; Activate/Deactivate are selection actions.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import ScheduleListView from './ScheduleListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

test('ScheduleListView renders IsActive as a read-only boolean column', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/task/schedules',
      fullPath: '/task/schedules',
      meta: { model: 'task.Schedule', pageKind: 'collection', viewKind: 'list' },
    },
  });

  const boolProps: Array<Record<string, unknown>> = [];
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: ['store', 'searchView', 'actionIds'],
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyListView' }, slots.default?.());
    },
  });
  stubSfc(ChoyTableColumn as any, { name: 'ChoyTableColumn', setup: () => () => null });
  stubSfc(ChoyVarcharField as any, { name: 'ChoyVarcharField', setup: () => () => null });
  stubSfc(ChoyDatetimeField as any, { name: 'ChoyDatetimeField', setup: () => () => null });
  stubSfc(ChoySelectionField as any, { name: 'ChoySelectionField', setup: () => () => null });
  stubSfc(ChoyBooleanField as any, {
    name: 'ChoyBooleanField',
    props: ['store', 'prop', 'widget', 'readonly'],
    setup(props: any) {
      boolProps.push({
        prop: props.prop,
        widget: props.widget,
        readonly: props.readonly,
      });
      return () =>
        h('div', {
          'data-stub': 'ChoyBooleanField',
          'data-prop': props.prop,
          'data-widget': String(props.widget || ''),
        });
    },
  });

  let mounted: { unmount: () => void } | null = null;
  try {
    mounted = mountApp(ScheduleListView as any, {
      props: {
        store: {
          modelName: 'task.Schedule',
          storeId: 'schedule-list-active',
          state: { queryState: {}, result: { rows: [], total: 0 } },
          metadata: { fields: {} },
        },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const isActive = boolProps.find(p => p.prop === 'IsActive');
    expect(isActive).toBeTruthy();
    expect(isActive?.widget).not.toBe('switch');
  } finally {
    mounted?.unmount();
    restoreSfc(ChoyListView as any);
    restoreSfc(ChoyTableColumn as any);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyDatetimeField as any);
    restoreSfc(ChoySelectionField as any);
    restoreSfc(ChoyBooleanField as any);
  }
});

const listStubTargets = [
  ChoyBooleanField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
  ChoyDatetimeField,
] as any[];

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

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.());
    },
  });
}

function buildListStore() {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-schedule-list-activate-store',
    modelName: 'task.Schedule',
    storeId: 'schedule-list-activate',
    state: { records: {}, result: { rows: [], total: 0 }, queryState: {} },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      return { Records: [] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      return { Records: [] };
    },
  };
  return { store, activateCalls, deactivateCalls };
}

async function mountScheduleList(store: unknown, selectedItems: unknown[]): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/task/schedules',
      fullPath: '/task/schedules',
      meta: { model: 'task.Schedule', pageKind: 'collection', viewKind: 'list' },
    },
  });
  for (const Comp of listStubTargets) stubPassthrough(Comp);
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    setup(_: unknown, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyListView' }, [
          slots['selection-actions']?.({ selectedItems }),
          slots.default?.(),
        ]);
    },
  });
  const mounted = mountApp(ScheduleListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  seedScheduleWritePermission();
  await flushPromises();
  return mounted;
}

function restoreScheduleListStubs() {
  for (const Comp of listStubTargets) restoreSfc(Comp);
  restoreSfc(ChoyListView as any);
}

test('ScheduleListView: mixed selection shows Activate and Deactivate', async () => {
  const { store } = buildListStore();
  const mounted = await mountScheduleList(store, [
    { Id: 's-on', IsActive: true },
    { Id: 's-off', IsActive: false },
  ]);
  try {
    expect(mounted.q('[data-testid=schedule-list-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=schedule-list-deactivate]')).not.toBeNull();
    const confirm = mounted.setupState().deactivateConfirm([
      { Id: 's-on', IsActive: true },
      { Id: 's-on-2', IsActive: true },
    ]);
    expect(confirm.title).toMatch(/schedules|计划/);
  } finally {
    mounted.unmount();
    restoreScheduleListStubs();
  }
});

test('ScheduleListView: Activate and Deactivate send matching selected Ids', async () => {
  const { store, activateCalls, deactivateCalls } = buildListStore();
  const selected = [
    { Id: 's-on', IsActive: true },
    { payload: { Id: 's-off', IsActive: false } },
  ];
  const mounted = await mountScheduleList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().onDeactivateSelected(selected);
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['s-off'] }]);
    expect(deactivateCalls).toEqual([{ Ids: ['s-on'] }]);
    mounted.setupState().bulkBusy = true;
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().onDeactivateSelected(selected);
  } finally {
    mounted.unmount();
    restoreScheduleListStubs();
  }
});

test('ScheduleListView: missing Activate method is handled', async () => {
  const { store } = buildListStore();
  delete (store as any).Activate;
  const selected = [{ Id: 's-off', IsActive: false }];
  const mounted = await mountScheduleList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().runScheduleStateChange('Activate', []);
    await flushPromises();
  } finally {
    mounted.unmount();
    restoreScheduleListStubs();
  }
});
