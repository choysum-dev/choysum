// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import LanguageListView from './LanguageListView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyBooleanField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
] as any[];

function seedLanguageWritePermission(actions: string[] = ['*']) {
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
  const store = {
    $id: 'fe-stub-language-list-activate-store',
    modelName: 'base.Language',
    storeId: 'language-list-activate',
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

async function mountLanguageList(store: unknown, selectedItems: unknown[]): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/languages', fullPath: '/base/languages', params: {} },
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
  const mounted = mountApp(LanguageListView as any, {
    props: { store },
    plugins: [pinia, router as any],
  });
  seedLanguageWritePermission();
  await flushPromises();
  return mounted;
}

function restoreListStubs() {
  for (const Comp of stubTargets) restoreSfc(Comp);
  restoreSfc(ChoyListView as any);
}

test('LanguageListView: mixed selection shows Activate and Deactivate', async () => {
  const { store } = buildStore();
  const mounted = await mountLanguageList(store, [
    { Id: 'lang-on', IsActive: true },
    { Id: 'lang-off', IsActive: false },
  ]);
  try {
    expect(mounted.q('[data-testid=language-list-activate]')).not.toBeNull();
    expect(mounted.q('[data-testid=language-list-deactivate]')).not.toBeNull();
    const confirm = mounted.setupState().deactivateConfirm([
      { Id: 'lang-on', IsActive: true },
      { Id: 'lang-on-2', IsActive: true },
    ]);
    expect(confirm.title).toMatch(/languages|语言/);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('LanguageListView: Activate and Deactivate send matching selected Ids', async () => {
  const { store, activateCalls, deactivateCalls } = buildStore();
  const selected = [
    { Id: 'lang-on', IsActive: true },
    { payload: { Id: 'lang-off', IsActive: false } },
  ];
  const mounted = await mountLanguageList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().onDeactivateSelected(selected);
    await flushPromises();
    expect(activateCalls).toEqual([{ Ids: ['lang-off'] }]);
    expect(deactivateCalls).toEqual([{ Ids: ['lang-on'] }]);
    mounted.setupState().bulkBusy = true;
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().onDeactivateSelected(selected);
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});

test('LanguageListView: missing Activate method is handled', async () => {
  const { store } = buildStore();
  delete (store as any).Activate;
  const selected = [{ Id: 'lang-off', IsActive: false }];
  const mounted = await mountLanguageList(store, selected);
  try {
    await mounted.setupState().onActivateSelected(selected);
    await mounted.setupState().runLanguageStateChange('Activate', []);
    await flushPromises();
  } finally {
    mounted.unmount();
    restoreListStubs();
  }
});
