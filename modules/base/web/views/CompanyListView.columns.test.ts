// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, defineComponent, h, ref } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import RealChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import { flushPromises, mountApp, restoreSfc, stubSfc, type MountAppResult } from '@/web/web/__tests__/mountApp';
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

function stubField(Comp: any, renderSlot = true) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'label'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', 'data-prop': props.prop },
          renderSlot ? slots.default?.() : undefined,
        );
    },
  });
}

function stubCompanyListChrome() {
  for (const Comp of stubTargets) stubField(Comp, Comp !== ChoyManyToOneField);
  stubSfc(ChoyListView as any, {
    name: 'ChoyListView',
    props: ['store', 'searchView', 'actionIds'],
    setup(props: any, { slots }: any) {
      const searchName = props.searchView?.name || props.searchView?.__name || '';
      return () =>
        h('div', { 'data-stub': 'ChoyListView', 'data-search-view': searchName }, [slots.default?.()]);
    },
  });
}

function restoreCompanyListChrome() {
  for (const Comp of stubTargets) restoreSfc(Comp);
  restoreSfc(ChoyListView as any);
}

function varcharBinding(initial: unknown, prop: string) {
  const value = ref(initial);
  return {
    env: { isForm: true, isEditMode: false, viewMode: 'display', fieldPrefix: null },
    prop,
    meta: { type: 'varchar' },
    fieldRef: () => value as any,
    fieldRefOf: () => value as any,
    recordRef: () => computed(() => ({})) as any,
    registerFields: () => {},
    store: undefined,
    asView: () => ({ fieldValue: () => value }) as any,
  };
}

test('CompanyListView shows country, currency, and timezone columns', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies', fullPath: '/base/companies', params: {} },
  });
  const store = {
    $id: 'fe-stub-company-list-columns-store',
    storeId: 'company-list-columns',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    stubCompanyListChrome();
    mounted = mountApp(CompanyListView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const props = mounted.qa('[data-prop]').map(el => el.getAttribute('data-prop'));
    expect(props).toContain('CountryId');
    expect(props).toContain('CurrencyId.Code');
    expect(props).not.toContain('CurrencyId');
    expect(mounted.q('[data-prop="CurrencyId.Code"]')?.getAttribute('data-stub')).toBe('ChoyVarcharField');
    expect(props).toContain('Timezone');
    expect(mounted.q('[data-prop=Timezone]')?.getAttribute('data-stub')).toBe('ChoySelectionField');
    expect(mounted.q('[data-stub=ChoyListView]')?.getAttribute('data-search-view')).toBe('CatalogActiveSearchView');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreCompanyListChrome();
  }
});

test('CompanyListView currency column stays registered when ManyToOne ignores its default slot', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies', fullPath: '/base/companies', params: {} },
  });
  const store = {
    $id: 'fe-stub-company-list-currency-slot-store',
    storeId: 'company-list-currency-slot',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    stubCompanyListChrome();
    mounted = mountApp(CompanyListView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const currencyField = mounted.q('[data-prop="CurrencyId.Code"]');
    expect(currencyField?.getAttribute('data-stub')).toBe('ChoyVarcharField');
    expect(mounted.qa('[data-prop]').some(el => el.getAttribute('data-prop') === 'CurrencyId')).toBe(false);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    restoreCompanyListChrome();
  }
});

test('ChoyVarcharField displays a populated CurrencyId.Code value', async () => {
  const mounted = mountApp(ChoyVarcharField as any, {
    props: {
      binding: varcharBinding('CNY', 'CurrencyId.Code'),
      renderMode: 'form',
      label: 'Currency',
    },
  });
  try {
    await flushPromises();
    expect(mounted.text()).toContain('CNY');
    expect(mounted.text()).not.toContain('Chinese Yuan');
  } finally {
    mounted.unmount();
  }
});

test('populated table row shows CurrencyId.Code through the real varchar field', async () => {
  const row = {
    Id: 'c-main',
    Name: 'Main',
    CurrencyId: { Id: 'cur-cny', Code: 'CNY', Name: 'Chinese Yuan' },
  };
  const store = {
    storeId: 'company-list-currency-row',
    metadata: {
      fields: {
        CurrencyId: { type: 'ManyToOne', relationModel: 'base.Currency' },
      },
    },
  };
  stubSfc(RealChoyTableColumn as any, {
    name: 'ChoyTableColumn',
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyTableColumn' }, slots.default?.({ row, $index: 0 }));
    },
  });
  const Host = defineComponent({
    name: 'CompanyCurrencyRowHost',
    setup() {
      useProvideViewScope({ kind: 'List', mode: 'display' });
      return () =>
        h(ChoyVarcharField as any, {
          store,
          prop: 'CurrencyId.Code',
          label: 'Currency',
          renderMode: 'table',
        });
    },
  });
  const mounted = mountApp(Host);
  try {
    await flushPromises();
    expect(mounted.text()).toContain('CNY');
    expect(mounted.text()).not.toContain('Chinese Yuan');
  } finally {
    mounted.unmount();
    restoreSfc(RealChoyTableColumn as any);
  }
});
