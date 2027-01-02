// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Base catalog Forms: sheet identity header and audit chrome.
 */

import { h, reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBigintField,
  ChoyBooleanField,
  ChoyCol,
  ChoyDateField,
  ChoyDatetimeField,
  ChoyDecimalField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyTextField,
  ChoyVarcharField,
  ChoyVirtualField,
} from '@/web';
import { ChoyBadge } from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import AddressFormView from './AddressFormView.vue';
import AddressHostCountrySeed from './AddressHostCountrySeed.vue';
import AddressInlineFormView from './AddressInlineFormView.vue';
import BankFormView from './BankFormView.vue';
import CompanyFormView from './CompanyFormView.vue';
import { cityPickerCondition, relationId, statePickerCondition } from './addressPicker';
import {
  clearAddressFormatCache,
  overrideAddressFormatLoader,
} from './addressFormat';
import {
  clearFieldsByStore,
  exportFieldSelection,
} from '@/web/web/query/utils/registry/field';
import CityFormView from './CityFormView.vue';
import CountryFormView from './CountryFormView.vue';
import CurrencyFormView from './CurrencyFormView.vue';
import ExchangeRateFormView from './ExchangeRateFormView.vue';
import SequenceFormView from './SequenceFormView.vue';
import SequenceIdempotencyFormView from './SequenceIdempotencyFormView.vue';
import StateFormView from './StateFormView.vue';
import UoMFormView from './UoMFormView.vue';
import UoMCategoryFormView from './UoMCategoryFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyBooleanField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoyIntField,
  ChoyBigintField,
  ChoyDateField,
  ChoyDatetimeField,
  ChoyDecimalField,
  ChoyJsonField,
  ChoyTextField,
  ChoyTabs,
  ChoyTab,
] as any[];

function stubPassthrough(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    setup(_: unknown, { slots, attrs }: any) {
      return () =>
        h(
          'div',
          { 'data-stub': Comp.name || 'Stub', 'data-prop': attrs.prop, ...attrs },
          slots.default?.(),
        );
    },
  });
}

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
    props: ['emphasizeTitle', 'class'],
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
    props: ['store', 'prop', 'readonly', 'hideLabel', 'placeholder', 'showWordLimit'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          ...attrs,
          'data-hide-label':
            props.hideLabel === true ||
            props.hideLabel === '' ||
            attrs.hideLabel === true ||
            attrs.hideLabel === '' ||
            attrs['hide-label'] === true ||
            attrs['hide-label'] === ''
              ? 'true'
              : '',
          'data-placeholder': props.placeholder || attrs.placeholder || '',
          'data-show-word-limit':
            props.showWordLimit === false || attrs.showWordLimit === false || attrs['show-word-limit'] === false
              ? 'false'
              : '',
        });
    },
  });
}

const cases = [
  { Comp: AddressFormView, identity: 'address-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'address-form-audit-tab' },
  { Comp: BankFormView, identity: 'bank-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'bank-form-audit-tab' },
  { Comp: CityFormView, identity: 'city-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'city-form-audit-tab' },
  { Comp: CountryFormView, identity: 'country-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'country-form-audit-tab' },
  { Comp: CurrencyFormView, identity: 'currency-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'currency-form-audit-tab' },
  { Comp: ExchangeRateFormView, identity: 'exchange-rate-form-identity', headerProp: 'DisplayName', titleProp: 'DisplayName', auditTabTestId: 'exchange-rate-form-audit-tab' },
  { Comp: SequenceFormView, identity: 'sequence-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'sequence-form-audit-tab' },
  {
    Comp: SequenceIdempotencyFormView,
    identity: 'sequence-idempotency-form-identity',
    headerProp: 'DisplayName',
    titleProp: 'DisplayName',
    auditTabTestId: 'sequence-idempotency-form-audit-tab',
  },
  { Comp: StateFormView, identity: 'state-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'state-form-audit-tab' },
  { Comp: UoMFormView, identity: 'uom-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'uom-form-audit-tab' },
  { Comp: UoMCategoryFormView, identity: 'uom-category-form-identity', headerProp: 'Name', titleProp: 'Name', auditTabTestId: 'uom-category-form-audit-tab' },
] as const;

for (const item of cases) {
  test(`${(item.Comp as any).name || 'CatalogForm'} uses sheet identity and audit chrome`, async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: {
        path: '/base/records/r1',
        fullPath: '/base/records/r1',
        params: { id: 'r1' },
        meta: { pageKind: 'record' },
      },
    });
    const store = {
      modelName: 'base.Record',
      storeId: 'catalog-form-sheet',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };

    let mounted: MountAppResult | null = null;
    try {
      for (const Comp of stubTargets) stubPassthrough(Comp);
      stubField(ChoyVarcharField);
      stubField(ChoyVirtualField);
      stubSfc(ChoyBadge as any, {
        name: 'ChoyBadge',
        setup(_: unknown, { attrs, slots }: any) {
          return () => h('span', { 'data-stub': 'ChoyBadge', ...attrs }, slots.default?.());
        },
      });
      stubFormSheetHeader();
      stubSfc(ChoyFormView as any, {
        name: 'ChoyFormView',
        props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
        setup(props: any, { slots }: any) {
          return () =>
            h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
        },
      });

      mounted = mountApp(item.Comp as any, {
        props: { store, recordId: 'r1' },
        plugins: [pinia, router as any],
      });
      await flushPromises();

      expect(mounted.q(`[data-testid=${item.identity}]`)).not.toBeNull();
      expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
      expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe(item.titleProp);
      expect(
        mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === item.headerProp),
      ).toBe(true);
      expect(mounted.q('[data-anchor="choy.form.sheet"]')).not.toBeNull();
      expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
      expect(mounted.q(`[data-testid=${item.auditTabTestId}]`)).not.toBeNull();

      mounted.unmount();
      mounted = null;
    } finally {
      mounted?.unmount();
      for (const Comp of stubTargets) restoreSfc(Comp);
      restoreSfc(ChoyVarcharField as any);
      restoreSfc(ChoyVirtualField as any);
      restoreSfc(ChoyBadge as any);
      restoreSfc(ChoyFormSheetHeader as any);
      restoreSfc(ChoyFormView as any);
    }
  });
}

test('AddressFormView create uses Label as the sheet title', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/addresses/new',
      fullPath: '/base/addresses/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-form-create',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'create' }));
      },
    });

    mounted = mountApp(AddressFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const header = mounted.q('[data-testid=choy-form-sheet-title]');
    expect(header?.querySelector('[data-prop="Label"]')).not.toBeNull();
    expect(header?.querySelector('[data-prop="DisplayName"]')).toBeNull();
    expect(
      mounted
        .qa('[data-prop]')
        .map(el => el.getAttribute('data-prop'))
        .filter(prop => prop && prop !== 'Label'),
    ).toEqual(['Street1', 'Street2', 'CityId', 'StateId', 'Zip', 'CountryId']);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('AddressFormView filters state and city pickers by the current country and state', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/addresses/r1',
      fullPath: '/base/addresses/r1',
      params: { id: 'r1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-form-cascade',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubSfc(ChoyManyToOneField as any, {
      name: 'ChoyManyToOneField',
      props: ['store', 'prop', 'condition'],
      setup(props: any) {
        return () =>
          h('div', {
            'data-stub': 'ChoyManyToOneField',
            'data-prop': props.prop,
            'data-condition': props.condition == null ? '' : JSON.stringify(props.condition),
          });
      },
    });
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'edit',
              formData: {
                CountryId: { Id: 'c-cn' },
                StateId: { Id: 's-gd' },
                CityId: { Id: 'city-gz' },
              },
            }),
          );
      },
    });

    mounted = mountApp(AddressFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    const state = mounted.q('[data-prop=StateId]');
    const city = mounted.q('[data-prop=CityId]');
    expect(JSON.parse(state?.getAttribute('data-condition') || 'null')).toEqual(['CountryId', '=', 'c-cn']);
    expect(JSON.parse(city?.getAttribute('data-condition') || 'null')).toEqual({
      And: [
        ['CountryId', '=', 'c-cn'],
        ['StateId', '=', 's-gd'],
      ],
    });

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('AddressFormView page bind leaves route identity chrome unset', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/addresses/r1',
      fullPath: '/base/addresses/r1',
      params: { id: 'r1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-form-route',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      inheritAttrs: false,
      props: [
        'store',
        'recordId',
        'viewMode',
        'embedded',
        'showHeader',
        'showActions',
        'showMessages',
        'resolveRecordIdFromRoute',
        'titleProp',
      ],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            {
              'data-stub': 'ChoyFormView',
              'data-record-id': props.recordId ?? '',
              'data-show-actions': props.showActions === undefined ? 'unset' : String(props.showActions),
              'data-resolve-route':
                props.resolveRecordIdFromRoute === undefined
                  ? 'unset'
                  : String(props.resolveRecordIdFromRoute),
            },
            slots.default?.({ viewMode: 'display' }),
          );
      },
    });

    mounted = mountApp(AddressFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const form = mounted.q('[data-stub=ChoyFormView]');
    expect(form?.getAttribute('data-record-id')).toBe('');
    expect(form?.getAttribute('data-show-actions')).toBe('unset');
    expect(form?.getAttribute('data-resolve-route')).toBe('unset');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('ExchangeRateFormView create shows a composite draft title', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: { CurrencyId: { Code: 'USD' }, Date: '2026-12-31', CompanyId: { Name: 'Acme' } },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent).toContain('USD · 2026-12-31 · Acme');
    expect(mounted.q('[data-testid=exchange-rate-form-display-name]')).toBeNull();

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

test('ExchangeRateFormView create title resolves defaulted relation ids and Date values', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create-ids',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Currency') {
      return {
        Browse: async (id: string) => ({ Id: id, Code: 'EUR', Name: 'Euro' }),
      };
    }
    if (modelName === 'base.Company') {
      return {
        Browse: async (id: string) => ({ Id: id, Name: 'Globex' }),
      };
    }
    return null;
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: {
                CurrencyId: 'cur-eur',
                Date: new Date('2026-12-31T00:00:00.000Z'),
                CompanyId: 'co-globex',
              },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    const title = mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent || '';
    expect(title).toContain('EUR · 2026-12-31 · Globex');
    expect(title).not.toContain('cur-eur');
    expect(title).not.toContain('co-globex');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('ExchangeRateFormView create title keeps Currency and Company labels apart when ids collide', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create-id-collision',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Currency') {
      return {
        Browse: async (id: string) => ({ Id: id, Code: 'EUR', Name: 'Euro' }),
      };
    }
    if (modelName === 'base.Company') {
      return {
        Browse: async (id: string) => ({ Id: id, Name: 'Globex' }),
      };
    }
    return null;
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: {
                CurrencyId: 'shared-id',
                Date: '2026-12-31',
                CompanyId: 'shared-id',
              },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    const title = mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent || '';
    expect(title).toContain('EUR · 2026-12-31 · Globex');
    expect(title).not.toContain('shared-id');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('ExchangeRateFormView create title keeps raw ids out when Browse throws', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create-browse-fail',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = () => ({
    Browse: async () => {
      throw new Error('browse failed');
    },
  });

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: { CurrencyId: 'cur-eur', Date: '2026-12-31', CompanyId: 'co-globex' },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    const title = mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent || '';
    expect(title).toContain('2026-12-31');
    expect(title).not.toContain('cur-eur');
    expect(title).not.toContain('co-globex');
    expect(title).not.toContain('Create Exchange Rate');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('ExchangeRateFormView create title ignores a default date until a currency is chosen', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create-date-only',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: { Date: '2026-12-31', CompanyId: { Name: 'Acme' } },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent).toContain('Create Exchange Rate');
    expect(mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent).not.toContain('2026-12-31');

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

test('ExchangeRateFormView create title falls back when draft fields are empty', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/exchange-rates/new',
      fullPath: '/base/exchange-rates/new',
      params: {},
      meta: { pageKind: 'create' },
    },
  });
  const store = {
    modelName: 'base.ExchangeRate',
    storeId: 'exchange-rate-form-create-empty',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp },
            slots.default?.({
              viewMode: 'create',
              formData: { CurrencyId: {}, Date: 'not-a-date', CompanyId: true },
            }),
          );
      },
    });

    mounted = mountApp(ExchangeRateFormView as any, {
      props: { store },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent).toContain('Create Exchange Rate');
    expect(mounted.q('[data-testid=exchange-rate-form-create-title]')?.textContent).not.toContain('not-a-date');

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

test('address picker helpers keep empty parent matches empty and filter children', () => {
  expect(relationId({ Id: 'c-cn' })).toBe('c-cn');
  expect(relationId('')).toBe('');
  expect(statePickerCondition({})).toEqual(['CountryId', '=', '']);
  expect(cityPickerCondition({ CountryId: { Id: 'c-cn' } })).toEqual(['CountryId', '=', 'c-cn']);
  expect(cityPickerCondition({ CountryId: { Id: 'c-cn' }, StateId: { Id: 's-gd' } })).toEqual({
    And: [
      ['CountryId', '=', 'c-cn'],
      ['StateId', '=', 's-gd'],
    ],
  });
});

test('AddressInlineFormView hosts postal fields without catalog Label or audit chrome', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-form',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    clearAddressFormatCache();
    overrideAddressFormatLoader(async countryId =>
      countryId === 'c-cn'
        ? '%(countryname)s %(statename)s %(cityname)s\n%(street1)s\n%(street2)s\n%(zip)s'
        : '',
    );
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubSfc(ChoyManyToOneField as any, {
      name: 'ChoyManyToOneField',
      props: ['store', 'prop', 'condition', 'hideLabel', 'placeholder'],
      setup(props: any, { attrs }: any) {
        return () =>
          h('div', {
            'data-stub': 'ChoyManyToOneField',
            'data-prop': props.prop,
            'data-condition': props.condition == null ? '' : JSON.stringify(props.condition),
            'data-hide-label':
              props.hideLabel === true ||
              props.hideLabel === '' ||
              attrs.hideLabel === true ||
              attrs.hideLabel === '' ||
              attrs['hide-label'] === true ||
              attrs['hide-label'] === ''
                ? 'true'
                : '',
            'data-placeholder': props.placeholder || attrs.placeholder || '',
          });
      },
    });
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            {
              'data-stub': 'ChoyFormView',
              'data-embedded': String(props.embedded === true),
              'data-show-header': String(props.showHeader === true),
            },
            slots.default?.({
              viewMode: 'edit',
              formData: {
                CountryId: { Id: 'c-cn' },
                StateId: { Id: 's-gd' },
              },
            }),
          );
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: { store, embedded: true },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    expect(mounted.q('[data-testid=address-inline-form]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-embedded')).toBe('true');
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-show-header')).toBe('false');
    expect(mounted.q('[data-testid=address-form-identity]')).toBeNull();
    expect(mounted.q('[data-testid=address-form-audit-tab]')).toBeNull();
    expect(mounted.qa('[data-prop]').map(el => el.getAttribute('data-prop'))).toEqual([
      'CountryId',
      'StateId',
      'CityId',
      'Street1',
      'Street2',
      'Zip',
    ]);
    expect(mounted.qa('[data-prop]').every(el => el.getAttribute('data-hide-label') === 'true')).toBe(true);
    expect(mounted.q('[data-prop=CountryId]')?.getAttribute('data-placeholder')).toBe('Country');
    expect(mounted.q('[data-prop=StateId]')?.getAttribute('data-placeholder')).toBe('State/Province');
    expect(mounted.q('[data-prop=CityId]')?.getAttribute('data-placeholder')).toBe('City');
    expect(mounted.q('[data-prop=Zip]')?.getAttribute('data-placeholder')).toBe('ZIP');
    expect(mounted.q('[data-prop=Street1]')?.getAttribute('data-placeholder')).toBe('Street');
    expect(mounted.q('[data-prop=Street2]')?.getAttribute('data-placeholder')).toBe('Street 2');
    expect(mounted.q('[data-prop=Zip]')?.getAttribute('data-show-word-limit')).toBe('false');
    expect(mounted.q('[data-prop=Street1]')?.getAttribute('data-show-word-limit')).toBe('false');
    expect(JSON.parse(mounted.q('[data-prop=StateId]')?.getAttribute('data-condition') || 'null')).toEqual(['CountryId', '=', 'c-cn']);
    expect(JSON.parse(mounted.q('[data-prop=CityId]')?.getAttribute('data-condition') || 'null')).toEqual({
      And: [
        ['CountryId', '=', 'c-cn'],
        ['StateId', '=', 's-gd'],
      ],
    });

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    overrideAddressFormatLoader(null);
    clearAddressFormatCache();
  }
});

test('AddressInlineFormView display renders Country.AddressFormat text', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-display',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    clearAddressFormatCache();
    overrideAddressFormatLoader(async () => '%(countryname)s %(statename)s %(cityname)s\n%(street1)s\n%(street2)s\n%(zip)s');
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp'],
      setup(_props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView' },
            slots.default?.({
              viewMode: 'display',
              formData: {
                Street1: '天河路 2 号',
                Zip: '510000',
                CityId: { Id: 'city-gz', Name: '广州市' },
                StateId: { Id: 's-gd', Name: '广东省' },
                CountryId: { Id: 'c-cn', Name: '中国' },
              },
            }),
          );
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: { store, embedded: true, viewMode: 'display' },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    await flushPromises();

    const display = mounted.q('[data-testid=address-inline-display]')?.textContent || '';
    expect(display).toContain('中国 广东省 广州市');
    expect(display).toContain('天河路 2 号');
    expect(display).toContain('510000');
    expect(mounted.qa('[data-prop]').length).toBe(0);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    overrideAddressFormatLoader(null);
    clearAddressFormatCache();
  }
});

test('AddressInlineFormView registers Browse paths in display mode', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-browse-paths',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    clearFieldsByStore(store.storeId);
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp', 'initialValues'],
      setup(_props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, slots.default?.({ viewMode: 'display', formData: {} }));
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: { store, recordId: 'addr-1', viewMode: 'display', embedded: true },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const paths = exportFieldSelection(store.storeId);
    expect(paths).toContain('Street1');
    expect(paths).toContain('Zip');
    expect(paths).toContain('CountryId');
    expect(paths).toContain('CountryId.Name');
    expect(paths).toContain('StateId.Name');
    expect(paths).toContain('CityId.Name');

    mounted.unmount();
    mounted = null;
    expect(exportFieldSelection(store.storeId)).not.toContain('Street1');
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearFieldsByStore(store.storeId);
  }
});

test('AddressInlineFormView seeds a ManyToOne country object for a new nested address', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/banks/b1',
      fullPath: '/base/banks/b1',
      params: { id: 'b1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-default-country',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  let seenInitial: Record<string, unknown> | undefined;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp', 'initialValues'],
      setup(props: any, { slots }: any) {
        seenInitial = props.initialValues;
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView' },
            slots.default?.({ viewMode: 'create', formData: props.initialValues || {} }),
          );
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: {
        store,
        embedded: true,
        viewMode: 'create',
        defaultCountryId: 'c-cn',
        defaultCountry: { Id: 'c-cn', DisplayName: '中国', Name: '中国' },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(seenInitial?.CountryId).toEqual({ Id: 'c-cn', DisplayName: '中国', Name: '中国' });

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearFieldsByStore(store.storeId);
  }
});

test('AddressInlineFormView keeps an existing nested address country', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-keep-country',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  let seenInitial: Record<string, unknown> | undefined;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp', 'initialValues'],
      setup(props: any, { slots }: any) {
        seenInitial = props.initialValues;
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView' },
            slots.default?.({ viewMode: 'edit', formData: props.initialValues || {} }),
          );
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: {
        store,
        recordId: 'a1',
        embedded: true,
        viewMode: 'edit',
        initialValues: { Id: 'a1', CountryId: { Id: 'c-us', DisplayName: 'United States' } },
        defaultCountryId: 'c-cn',
        defaultCountry: { Id: 'c-cn', DisplayName: '中国', Name: '中国' },
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(relationId(seenInitial?.CountryId)).toBe('c-us');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearFieldsByStore(store.storeId);
  }
});

test('AddressInlineFormView shows a hint when host and address countries differ', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-inline-country-mismatch',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'showHeader', 'titleProp'],
      setup(_props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView' },
            slots.default?.({
              viewMode: 'display',
              formData: { CountryId: { Id: 'c-us' } },
            }),
          );
      },
    });

    mounted = mountApp(AddressInlineFormView as any, {
      props: {
        store,
        recordId: 'a1',
        embedded: true,
        viewMode: 'display',
        defaultCountryId: 'c-cn',
        mismatchHint: 'The address country differs from the company country.',
      },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=address-inline-country-mismatch]')?.textContent).toContain(
      'The address country differs from the company country.',
    );

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    clearFieldsByStore(store.storeId);
  }
});

test('AddressHostCountrySeed fills an empty address country from the host', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const draft: Record<string, unknown> = {};
  const formRoot = {
    getField(path: string) {
      return draft[path];
    },
    setField(path: string, value: unknown) {
      draft[path] = value;
    },
  };

  let mounted: MountAppResult | null = null;
  try {
    mounted = mountApp(AddressHostCountrySeed as any, {
      props: {
        country: { Id: 'c-cn', DisplayName: '中国' },
        formData: {},
        enabled: true,
      },
      plugins: [pinia],
      provide: { 'form-root': formRoot },
    });
    await flushPromises();

    expect(relationId(draft.CountryId)).toBe('c-cn');

    mounted.unmount();
    mounted = null;

    draft.CountryId = { Id: 'c-us' };
    mounted = mountApp(AddressHostCountrySeed as any, {
      props: {
        country: { Id: 'c-cn', DisplayName: '中国' },
        formData: { Id: 'a1', CountryId: { Id: 'c-us' } },
        recordId: 'a1',
        enabled: true,
      },
      plugins: [pinia],
      provide: { 'form-root': formRoot },
    });
    await flushPromises();

    expect(relationId(draft.CountryId)).toBe('c-us');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
  }
});

test('AddressHostCountrySeed follows host country on a new address until the user overrides it', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const draft: Record<string, unknown> = {};
  const formRoot = {
    getField(path: string) {
      return draft[path];
    },
    setField(path: string, value: unknown) {
      draft[path] = value;
    },
  };

  let mounted: MountAppResult | null = null;
  try {
    mounted = mountApp(AddressHostCountrySeed as any, {
      props: {
        country: { Id: 'c-cn', DisplayName: '中国' },
        formData: draft,
        enabled: true,
      },
      plugins: [pinia],
      provide: { 'form-root': formRoot },
      reactiveProps: true,
    });
    await flushPromises();
    expect(relationId(draft.CountryId)).toBe('c-cn');

    mounted.props.country = { Id: 'c-au', DisplayName: '澳大利亚' };
    mounted.props.formData = { ...draft };
    await flushPromises();
    expect(relationId(draft.CountryId)).toBe('c-au');

    draft.CountryId = { Id: 'c-at' };
    mounted.props.formData = { ...draft };
    await flushPromises();

    mounted.props.country = { Id: 'c-jp', DisplayName: '日本' };
    mounted.props.formData = { ...draft };
    await flushPromises();
    expect(relationId(draft.CountryId)).toBe('c-at');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
  }
});

test('AddressFormView draft change and explicit route-identity bind', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/addresses/r1',
      fullPath: '/base/addresses/r1',
      params: { id: 'r1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = {
    modelName: 'base.Address',
    storeId: 'address-form-draft',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      inheritAttrs: false,
      props: ['store', 'recordId', 'viewMode', 'resolveRecordIdFromRoute'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            {
              'data-stub': 'ChoyFormView',
              'data-resolve-route': String(props.resolveRecordIdFromRoute),
            },
            slots.default?.({ viewMode: 'display', formData: { CountryId: 'c-cn' } }),
          );
      },
    });
    mounted = mountApp(AddressFormView as any, {
      props: { store, resolveRecordIdFromRoute: false },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-resolve-route')).toBe('false');
    mounted.setupState().onDraftChange({ formData: { CountryId: 'c-us', Street1: 'Main' } });
    mounted.setupState().onCountryId('c-jp');
    expect(mounted.setupState().draft.CountryId).toBe('c-jp');
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('AddressHostCountrySeed fills a saved address that still has an empty country', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const draft: Record<string, unknown> = { Id: 'a-empty' };
  const formRoot = {
    getField(path: string) {
      return draft[path];
    },
    setField(path: string, value: unknown) {
      draft[path] = value;
    },
  };
  const mounted = mountApp(AddressHostCountrySeed as any, {
    props: {
      country: { Id: 'c-cn', DisplayName: '中国' },
      formData: { Id: 'a-empty' },
      recordId: 'a-empty',
      enabled: true,
    },
    plugins: [pinia],
    provide: { 'form-root': formRoot },
  });
  try {
    await flushPromises();
    expect(relationId(draft.CountryId)).toBe('c-cn');
  } finally {
    mounted.unmount();
  }
});

test('AddressHostCountrySeed records the host when the address already matches it', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const draft: Record<string, unknown> = { CountryId: { Id: 'c-cn' } };
  const formRoot = {
    getField(path: string) {
      return draft[path];
    },
    setField(path: string, value: unknown) {
      draft[path] = value;
    },
  };
  const mounted = mountApp(AddressHostCountrySeed as any, {
    props: {
      country: { Id: 'c-cn' },
      formData: draft,
      enabled: true,
    },
    plugins: [pinia],
    provide: { 'form-root': formRoot },
    reactiveProps: true,
  });
  try {
    await flushPromises();
    mounted.props.formData = { ...draft };
    await flushPromises();
    expect(relationId(draft.CountryId)).toBe('c-cn');
  } finally {
    mounted.unmount();
  }
});

test('AddressInlineFormView rebinds Browse paths when the store id changes', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });
  const store = reactive({
    modelName: 'base.Address',
    storeId: 'address-inline-store-a',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  });
  const previousHook = (globalThis as any).__choysumFeCreateModelStore;
  (globalThis as any).__choysumFeCreateModelStore = (modelName: string) => {
    if (modelName === 'base.Country') {
      return {
        Browse: async (id: string) => ({ Id: id, Name: '中国', DisplayName: '中国', Code: 'CN' }),
      };
    }
    return null;
  };
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyManyToOneField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'embedded', 'initialValues'],
      setup(_props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, slots.default?.({ viewMode: 'create', formData: {} }));
      },
    });
    mounted = mountApp(AddressInlineFormView as any, {
      props: {
        store,
        embedded: true,
        viewMode: 'create',
        defaultCountryId: 'c-cn',
        defaultCountry: { Id: 'c-cn' },
      },
      plugins: [pinia, router as any],
      reactiveProps: true,
    });
    await flushPromises();
    mounted.setupState().onDraftChange({ formData: { CountryId: 'c-cn' } });
    store.storeId = 'address-inline-store-b';
    await flushPromises();
    expect(exportFieldSelection('address-inline-store-b')).toContain('Street1');
    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
    (globalThis as any).__choysumFeCreateModelStore = previousHook;
    clearFieldsByStore('address-inline-store-a');
    clearFieldsByStore('address-inline-store-b');
  }
});

test('CompanyFormView and BankFormView pass host-country defaults into the nested address', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path: '/base/companies/c1',
      fullPath: '/base/companies/c1',
      params: { id: 'c1' },
      meta: { pageKind: 'record' },
    },
  });

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyVirtualField);
    stubField(ChoyBooleanField);
    stubField(ChoyOneToManyField);
    stubField(ChoyImageField);
    stubField(ChoySelectionField);
    stubSfc(ChoyManyToOneField as any, {
      name: 'ChoyManyToOneField',
      props: ['store', 'prop', 'formViewProps'],
      setup(props: any) {
        return () =>
          h('div', {
            'data-stub': 'ChoyManyToOneField',
            'data-prop': props.prop,
            'data-form-view-props': props.formViewProps ? JSON.stringify(props.formViewProps) : '',
          });
      },
    });
    stubSfc(ChoyBadge as any, {
      name: 'ChoyBadge',
      setup(_: unknown, { attrs, slots }: any) {
        return () => h('span', { 'data-stub': 'ChoyBadge', ...attrs }, slots.default?.());
      },
    });
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h(
            'div',
            { 'data-stub': 'ChoyFormView' },
            slots.default?.({
              viewMode: 'edit',
              formData: { CountryId: { Id: 'c-cn', DisplayName: '中国' } },
            }),
          );
      },
    });

    const companyStore = {
      modelName: 'base.Company',
      storeId: 'company-form-address-country-default',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    mounted = mountApp(CompanyFormView as any, {
      props: { store: companyStore, recordId: 'c1', viewMode: 'edit' },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    const companyAddress = mounted
      .qa('[data-stub=ChoyManyToOneField]')
      .find(el => el.getAttribute('data-prop') === 'AddressId');
    const companyProps = JSON.parse(companyAddress?.getAttribute('data-form-view-props') || '{}');
    expect(companyProps.defaultCountryId).toBe('c-cn');
    expect(companyProps.mismatchHint).toBe('The address country differs from the company country.');
    mounted.unmount();
    mounted = null;

    const bankStore = {
      modelName: 'base.Bank',
      storeId: 'bank-form-address-country-default',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {} },
    };
    mounted = mountApp(BankFormView as any, {
      props: { store: bankStore, recordId: 'b1', viewMode: 'edit' },
      plugins: [pinia, router as any],
    });
    await flushPromises();
    const bankAddress = mounted
      .qa('[data-stub=ChoyManyToOneField]')
      .find(el => el.getAttribute('data-prop') === 'AddressId');
    const bankProps = JSON.parse(bankAddress?.getAttribute('data-form-view-props') || '{}');
    expect(bankProps.defaultCountryId).toBe('c-cn');
    expect(bankProps.mismatchHint).toBe('The address country differs from the bank country.');

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyVirtualField as any);
    restoreSfc(ChoyBooleanField as any);
    restoreSfc(ChoyOneToManyField as any);
    restoreSfc(ChoyImageField as any);
    restoreSfc(ChoySelectionField as any);
    restoreSfc(ChoyBadge as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
