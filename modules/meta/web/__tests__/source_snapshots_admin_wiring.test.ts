// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import { metaSettingsAppMenu } from '../menu/menus';
import { metaRoutes } from '../route/routes';
import { getRouteActionsFromMeta } from '@/core/web/resource';
import { canShowDeclaredAction } from '@/web/web/components/view/actionVisibility';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoySection,
  ChoyTab,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import MetaModuleSourceSnapshotFormView from '../views/MetaModuleSourceSnapshotFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub' }, slots.default?.());
    },
  });
}

/**
 * Nail Owner=meta Source Snapshots ledger invariants:
 * Settings → meta only; auth.admin; list + detail; no /new; not Modules app.
 */
test('Settings → meta mounts Source Snapshots for auth.admin only', () => {
  const ids = metaSettingsAppMenu.children?.map(c => c.id) ?? [];
  expect(ids).toContain('meta.menu.source_snapshots');

  const item = metaSettingsAppMenu.children?.find(c => c.id === 'meta.menu.source_snapshots') as any;
  expect(item?.path).toBe('/web/source-snapshots');
  expect(item?.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
});

test('Source Snapshots routes are Owner-meta list+detail only (no /new, no :application)', () => {
  const list = metaRoutes.find(r => r.name === 'MetaModuleSourceSnapshotList') as any;
  const detail = metaRoutes.find(r => r.name === 'MetaModuleSourceSnapshotDetail') as any;
  expect(list).toBeTruthy();
  expect(detail).toBeTruthy();

  expect(list.path).toBe('web/source-snapshots');
  expect(detail.path).toBe('web/source-snapshots/:id');
  expect(list.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(detail.meta?.resource?.defaultRoles).toEqual(['auth.admin']);
  expect(getRouteActionsFromMeta(list.meta)).toEqual([]);
  expect(getRouteActionsFromMeta(detail.meta)).toEqual([]);

  for (const r of [list, detail]) {
    expect(String(r.path)).not.toContain(':application');
    expect(String(r.path)).not.toContain('/new');
  }

  expect(metaRoutes.some(r => String(r.path).includes('source-snapshots/new'))).toBe(false);
});

test('Source Snapshots Form omits mutating action-ids so Edit/Create/Copy/Delete stay hidden', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/web/source-snapshots/1', fullPath: '/web/source-snapshots/1', params: { id: '1' } },
  });
  const store = {
    modelName: 'meta.MetaModuleSourceSnapshot',
    storeId: 'meta-module-source-snapshot-form-wiring',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const stubTargets = [
    ChoyGrid,
    ChoyCol,
    ChoySection,
    ChoyBooleanField,
    ChoyDatetimeField,
    ChoyJsonField,
    ChoyTabs,
    ChoyTab,
    ChoyTextField,
    ChoyVarcharField,
    ChoyFormSheetHeader,
  ] as any[];

  let captured: { viewMode?: string; actionIds?: unknown } = {};
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'titleProp', 'actionIds'],
      setup(props: any, { slots }: any) {
        captured = { viewMode: props.viewMode, actionIds: props.actionIds };
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-view-mode': props.viewMode }, slots.default?.({ viewMode: 'display' }));
      },
    });

    mounted = mountApp(MetaModuleSourceSnapshotFormView as any, {
      props: { store, recordId: '1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-stub=ChoyFormView]')).not.toBeNull();
    expect(captured.viewMode).toBe('display');
    expect(captured.actionIds == null || Object.keys(captured.actionIds as object).length === 0).toBe(true);
    expect(canShowDeclaredAction((captured.actionIds as any)?.edit, () => true)).toBe(false);
    expect(canShowDeclaredAction((captured.actionIds as any)?.create, () => true)).toBe(false);
    expect(canShowDeclaredAction((captured.actionIds as any)?.copy, () => true)).toBe(false);
    expect(canShowDeclaredAction((captured.actionIds as any)?.delete, () => true)).toBe(false);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyFormView as any);
  }
});
