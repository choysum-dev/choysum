// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Meta Forms: DisplayName / ModuleName sheet headers and audit chrome.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToManyField,
  ChoyManyToOneField,
  ChoySection,
  ChoyTab,
  ChoyTableColumn,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
  ChoyVirtualField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import MetaModelDataFormView from './MetaModelDataFormView.vue';
import MetaModuleSourceSnapshotFormView from './MetaModuleSourceSnapshotFormView.vue';
import ModuleCatalogFormView from './ModuleCatalogFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': attrs.prop,
            'data-row-click': attrs.onRowClick || attrs['onRow-click'] ? 'true' : undefined,
            ...attrs,
          },
          slots.default?.(),
        );
    },
  });
}

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
    setup(_: unknown, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyFormSheetHeader', 'data-testid': 'choy-form-sheet-header' }, [
          slots.title
            ? h('div', { 'data-testid': 'choy-form-sheet-title' }, slots.title())
            : null,
        ]);
    },
  });
}

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'hideLabel'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          ...attrs,
        });
    },
  });
}

test('MetaModelDataFormView identity hosts DisplayName and audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/web/external-ids/1', fullPath: '/web/external-ids/1', params: { id: '1' } },
  });
  const store = {
    modelName: 'meta.MetaModelData',
    storeId: 'meta-model-data-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const stubTargets = [ChoyGrid, ChoyCol, ChoySection, ChoyBooleanField, ChoyManyToOneField, ChoyTabs, ChoyTab] as any[];

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
      },
    });

    mounted = mountApp(MetaModelDataFormView as any, {
      props: { store, recordId: '1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=meta-model-data-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('DisplayName');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'DisplayName'),
    ).toBe(true);
    expect(mounted.q('[data-testid=meta-model-data-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('MetaModuleSourceSnapshotFormView identity hosts DisplayName and audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/web/source-snapshots/1', fullPath: '/web/source-snapshots/1', params: { id: '1' } },
  });
  const store = {
    modelName: 'meta.MetaModuleSourceSnapshot',
    storeId: 'meta-module-source-snapshot-form-sheet',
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
  ] as any[];

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
      },
    });

    mounted = mountApp(MetaModuleSourceSnapshotFormView as any, {
      props: { store, recordId: '1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=meta-module-source-snapshot-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('DisplayName');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'DisplayName'),
    ).toBe(true);
    expect(mounted.q('[data-testid=meta-module-source-snapshot-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('ModuleCatalogFormView identity hosts ModuleName, Depends row-click, and audit last', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/meta/modules/core', fullPath: '/meta/modules/core', params: { name: 'core' } },
  });
  const store = {
    modelName: 'meta.MetaModuleCatalog',
    storeId: 'module-catalog-form-sheet',
    state: {
      records: { 'cat-1': { Id: 'cat-1', ModuleName: 'core', Installed: false, Available: true } },
      result: { rows: [] },
    },
    metadata: { fields: {} },
    Browse: async () => ({}),
    Search: async () => [],
  };
  const stubTargets = [
    ChoyGrid,
    ChoyCol,
    ChoySection,
    ChoyBooleanField,
    ChoyDatetimeField,
    ChoyManyToManyField,
    ChoyTab,
    ChoyTableColumn,
    ChoyTabs,
    ChoyTextField,
    ChoyVirtualField,
  ] as any[];

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyManyToManyField as any, {
      name: 'ChoyManyToManyField',
      props: ['store', 'prop'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            {
              'data-stub': 'ChoyManyToManyField',
              'data-prop': props.prop,
            },
            slots.default?.(),
          );
      },
    });
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, [
            slots['statusbar-buttons']?.(),
            slots.default?.({ viewMode: 'display' }),
          ]);
      },
    });

    mounted = mountApp(ModuleCatalogFormView as any, {
      props: { store, recordId: 'cat-1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=module-catalog-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('DisplayName');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'ModuleName'),
    ).toBe(true);
    const m2m = mounted.qa('[data-stub=ChoyManyToManyField]');
    const depends = m2m.find(el => el.getAttribute('data-prop') === 'Depends');
    const dependents = m2m.find(el => el.getAttribute('data-prop') === 'Dependents');
    expect(depends).toBeTruthy();
    expect(dependents).toBeTruthy();
    expect(mounted.q('[data-testid=module-catalog-form-depends]')).not.toBeNull();
    expect(mounted.q('[data-testid=module-catalog-form-dependents]')).not.toBeNull();
    expect(mounted.q('[data-testid=module-catalog-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyManyToManyField as any);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
