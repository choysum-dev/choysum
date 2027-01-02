// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyOneToManyField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
import UoMCategoryFormView from './UoMCategoryFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyBooleanField,
  ChoyCol,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyGrid,
  ChoyOneToManyField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () => h('div', { 'data-stub': Comp.name || 'Stub', ...attrs }, slots.default?.());
    },
  });
}

async function mountCategoryForm(viewMode: string | undefined): Promise<MountAppResult> {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/uom-categories/r1', fullPath: '/base/uom-categories/r1', params: { id: 'r1' } },
  });
  for (const Comp of stubTargets) stubPassthrough(Comp);
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyFormView' }, slots.default?.({ viewMode }));
    },
  });
  const mounted = mountApp(UoMCategoryFormView as any, {
    props: {
      store: {
        modelName: 'base.UoMCategory',
        storeId: 'uom-category-form-units',
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
      },
      recordId: viewMode === 'create' ? undefined : 'r1',
    },
    plugins: [pinia, router as any],
  });
  await flushPromises();
  return mounted;
}

function restoreCategoryForm() {
  for (const Comp of stubTargets) restoreSfc(Comp);
  restoreSfc(ChoyFormView as any);
}

test('UoMCategoryFormView hides Units on create and shows them on an existing record', async () => {
  let mounted: MountAppResult | null = null;
  try {
    mounted = await mountCategoryForm('create');
    expect(mounted.q('[data-testid=uom-category-form-units]')).toBeNull();
    mounted.unmount();
    mounted = null;
    restoreCategoryForm();

    mounted = await mountCategoryForm('display');
    expect(mounted.q('[data-testid=uom-category-form-units]')).not.toBeNull();
    mounted.unmount();
    mounted = null;
    restoreCategoryForm();

    mounted = await mountCategoryForm(undefined);
    expect(mounted.q('[data-testid=uom-category-form-units]')).toBeNull();
  } finally {
    mounted?.unmount();
    restoreCategoryForm();
  }
});
