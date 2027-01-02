// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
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

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'label'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', 'data-prop': props.prop },
          slots.default?.(),
        );
    },
  });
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
    for (const Comp of stubTargets) stubField(Comp);
    stubSfc(ChoyListView as any, {
      name: 'ChoyListView',
      props: ['store', 'searchView', 'actionIds'],
      setup(props: any, { slots }: any) {
        const searchName = props.searchView?.name || props.searchView?.__name || '';
        return () =>
          h('div', { 'data-stub': 'ChoyListView', 'data-search-view': searchName }, [slots.default?.()]);
      },
    });
    mounted = mountApp(CompanyListView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const props = mounted.qa('[data-prop]').map(el => el.getAttribute('data-prop'));
    expect(props).toContain('CountryId');
    expect(props).toContain('CountryId.Name');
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
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyListView as any);
  }
});
