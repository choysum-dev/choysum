// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { ChoyBooleanField, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField } from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import RoleListView from './RoleListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [ChoyBooleanField, ChoySearchView, ChoyTableColumn, ChoyVarcharField] as any[];

function seedRoleWritePermission() {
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
  const store = {
    $id: 'fe-stub-role-list-activate-store',
    modelName: 'auth.Role',
    storeId: 'role-list-activate',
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
  };
  return { store, activateCalls, deactivateCalls };
}

async function mountRoleList(store: unknown, selectedItems: unknown[]): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/auth/roles', fullPath: '/auth/roles', params: {} },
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
  const mounted = mountApp(RoleListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  seedRoleWritePermission();
  await flushPromises();
  return mounted;
}

function restoreListStubs() {
  for (const Comp of stubTargets) restoreSfc(Comp);
  restoreSfc(ChoyListView as any);
}

test('RoleListView: selection actions activate and deactivate matching Ids', async () => {
  const { store, activateCalls, deactivateCalls } = buildStore();
  const selected = [
    { Id: 'r-on', IsActive: true },
    { record: { Id: 'r-off', IsActive: false } },
  ];
  const mounted = await mountRoleList(store, selected);
  try {
    expect(mounted.q('[data-testid=role-list-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=role-list-deactivate]')).not.toBeNull();
    expect(mounted.setupState().deactivateConfirm([{ Id: 'r-on', IsActive: true }]).title).toMatch(/role|角色/);
    expect(
      mounted.setupState().deactivateConfirm([
        { Id: 'r-on', IsActive: true },
        { Id: 'r-on-2', IsActive: true },
      ]).title,
    ).toMatch(/roles|角色/);
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().onDeactivateSelected(selected);
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['r-off'] }]);
    expect(deactivateCalls).toEqual([{ Ids: ['r-on'] }]);
    mounted.setupState().bulkBusy = true;
    await mounted.setupState().onActivateSelected(selected);
    delete (store as any).Activate;
    mounted.setupState().bulkBusy = false;
    await mounted.setupState().onActivateSelected([{ Id: 'r-off', IsActive: false }]);
    await mounted.setupState().runRoleStateChange('Activate', []);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});
