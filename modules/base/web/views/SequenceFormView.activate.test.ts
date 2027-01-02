// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { useAuthStore } from '@/auth/web/stores/auth';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { flushPromises, mountApp, type MountAppResult } from '@/web/web/__tests__/mountApp';
import SequenceFormView from './SequenceFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function seedSequenceWritePermission(actions: string[] = ['*']) {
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
  const store = {
    $id: 'fe-stub-sequence-activate-store',
    modelName: 'base.Sequence',
    storeId: 'sequence-form-activate',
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
    Browse: async () => ({ ...row }),
  };
  return { store, activateCalls, deactivateCalls };
}

async function mountSequenceForm(store: unknown, recordId: string): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: `/base/sequences/${recordId}`, fullPath: `/base/sequences/${recordId}`, params: { id: recordId } },
  });
  const mounted = mountApp(SequenceFormView as any, {
    props: { store, recordId, viewMode: 'display' },
    plugins: [pinia, router as any],
  });
  seedSequenceWritePermission();
  await flushPromises();
  return mounted;
}

test('SequenceFormView: display shows badge and overflow activate actions', async () => {
  const active = buildStore({ Id: 'seq-on', Code: 'DOC', Name: 'Docs', IsActive: true });
  const mountedOn = await mountSequenceForm(active.store, 'seq-on');
  try {
    expect(mountedOn.q('[data-testid=sequence-form-active-badge]')?.textContent || '').toMatch(/Active|启用/);
    expect(mountedOn.q('[data-testid=sequence-deactivate]')).not.toBeNull();
  } finally {
    mountedOn.unmount();
  }

  const inactive = buildStore({ Id: 'seq-off', Code: 'INV', Name: 'Invoices', IsActive: false });
  const mountedOff = await mountSequenceForm(inactive.store, 'seq-off');
  try {
    expect(mountedOff.q('[data-testid=sequence-form-active-badge]')?.textContent || '').toMatch(/Inactive|停用/);
    expect(mountedOff.q('[data-testid=sequence-activate]')).not.toBeNull();
    await mountedOff.setupState().onActivate('seq-off');
    await flushPromises();
    expect(inactive.activateCalls).toEqual([{ Ids: ['seq-off'] }]);
  } finally {
    mountedOff.unmount();
  }
});

test('SequenceFormView: Deactivate, missing methods, and reload branches', async () => {
  const built = buildStore({ Id: 'seq-paths', Code: 'SO', Name: 'Sales', IsActive: true });
  const mounted = await mountSequenceForm(built.store, 'seq-paths');
  try {
    const setup = mounted.setupState();
    await setup.onDeactivate('seq-paths');
    await flushPromises();
    expect(built.deactivateCalls).toEqual([{ Ids: ['seq-paths'] }]);
    await setup.onActivate('  ');
    await setup.onDeactivate('');
    setup.activeBusy = true;
    await setup.onActivate('seq-paths');
    await setup.onDeactivate('seq-paths');
    setup.activeBusy = false;

    (built.store as any).Browse = async () => ({});
    await setup.reloadRecordViaBrowse('seq-paths');
    await setup.reloadRecordViaBrowse('');
    delete (built.store as any).Browse;
    await setup.reloadRecordViaBrowse('seq-paths');
    (built.store as any).Browse = async () => ({ Id: 'seq-paths', Code: 'SO', Name: 'Sales', IsActive: false });

    setup.formViewRef = { getViewMode: () => 'display', reloadDisplay: async () => undefined };
    await setup.reloadRecord('seq-paths');
    setup.formViewRef = { getViewMode: () => 'display', refresh: async () => undefined };
    await setup.reloadRecord('seq-paths');
    setup.formViewRef = {
      getViewMode: () => 'display',
      reloadDisplay: async () => {
        throw new Error('reload failed');
      },
    };
    await setup.reloadRecord('seq-paths');
    setup.formViewRef = { getViewMode: () => 'edit' };
    await setup.reloadRecord('seq-paths');

    delete (built.store as any).Activate;
    const orig = ChoyMessage.error;
    ChoyMessage.error = (() => 0) as typeof ChoyMessage.error;
    try {
      await setup.onActivate('seq-paths');
      delete (built.store as any).Deactivate;
      await setup.onDeactivate('seq-paths');
    } finally {
      ChoyMessage.error = orig;
    }
  } finally {
    mounted.unmount();
  }
});
