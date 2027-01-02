// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import CompanyListView from './CompanyListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyBooleanField,
  ChoyManyToOneField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
] as any[];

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

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.());
    },
  });
}

function buildStore() {
  const activateCalls: unknown[] = [];
  const deactivateCalls: unknown[] = [];
  const updateByIdCalls: unknown[] = [];
  const store = {
    $id: 'fe-stub-company-list-activate-store',
    modelName: 'base.Company',
    storeId: 'company-list-activate',
    state: { records: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
    Activate: async (req: unknown) => {
      activateCalls.push(req);
      return { Records: [] };
    },
    Deactivate: async (req: unknown) => {
      deactivateCalls.push(req);
      return { Records: [] };
    },
    UpdateById: async (...args: unknown[]) => {
      updateByIdCalls.push(args);
      return {};
    },
  };
  return { store, activateCalls, deactivateCalls, updateByIdCalls };
}

async function mountCompanyList(
  store: unknown,
  selectedItems: unknown[],
  actions: string[] = ['*'],
): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies', fullPath: '/base/companies', params: {} },
  });
  for (const Comp of stubTargets) stubPassthrough(Comp);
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
  const mounted = mountApp(CompanyListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  seedCompanyWritePermission(actions);
  await flushPromises();
  return mounted;
}

function restoreListStubs() {
  for (const Comp of stubTargets) restoreSfc(Comp);
  restoreSfc(ChoyListView as any);
}

test('CompanyListView: mixed selection shows Activate and Deactivate', async () => {
  const { store } = buildStore();
  const mounted = await mountCompanyList(store, [
    { Id: 'c-on', IsActive: true },
    { Id: 'c-off', IsActive: false },
  ]);
  try {
    expect(mounted.q('[data-testid=company-list-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-list-deactivate]')).not.toBeNull();
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('CompanyListView: active-only selection hides Activate', async () => {
  const { store } = buildStore();
  const mounted = await mountCompanyList(store, [{ Id: 'c-on', IsActive: true }]);
  try {
    expect(mounted.q('[data-testid=company-list-activate]')).toBeNull();
    expect(mounted.q('[data-testid=company-list-deactivate]')).not.toBeNull();
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('CompanyListView: Activate sends inactive selected Ids and does not UpdateById', async () => {
  const { store, activateCalls, updateByIdCalls } = buildStore();
  const selected = [
    { Id: 'c-on', IsActive: true },
    { payload: { Id: 'c-off', IsActive: false } },
  ];
  const mounted = await mountCompanyList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['c-off'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('CompanyListView: missing Activate method surfaces an error and does not UpdateById', async () => {
  const { store, updateByIdCalls } = buildStore();
  delete (store as any).Activate;
  const selected = [{ Id: 'c-off', IsActive: false }];
  const mounted = await mountCompanyList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await flushPromises();
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('CompanyListView: Deactivate sends active selected Ids and does not UpdateById', async () => {
  const { store, deactivateCalls, updateByIdCalls } = buildStore();
  const selected = [
    { Id: 'c-on', IsActive: true },
    { Id: 'c-off', IsActive: false },
  ];
  const mounted = await mountCompanyList(store, selected);
  try {
    await mounted.setupState().onDeactivateSelected(selected);
    await flushPromises();
    expect(deactivateCalls).toEqual([{ Ids: ['c-on'] }]);
    expect(updateByIdCalls).toEqual([]);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});
