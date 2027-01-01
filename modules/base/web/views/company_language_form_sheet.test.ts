// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Company and Language Forms: sheet identity, language format tabs, audit.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import {
  flushPromises,
  mountApp,
  restoreSfc,
  stubSfc,
  type MountAppResult,
} from '@/web/web/__tests__/mountApp';
import CompanyFormView from './CompanyFormView.vue';
import LanguageFormView from './LanguageFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyBooleanField,
  ChoyManyToOneField,
  ChoySelectionField,
  ChoyTabs,
  ChoyTab,
  ChoyImageField,
  ChoyOneToManyField,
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
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': 'ChoyFormSheetHeader',
            'data-testid': 'choy-form-sheet-header',
            'data-emphasize': props.emphasizeTitle === false ? 'false' : 'true',
          },
          [
            slots.title
              ? h('div', { 'data-testid': 'choy-form-sheet-title' }, slots.title())
              : null,
          ],
        );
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

function stubFormView() {
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
    setup(props: any, { slots }: any) {
      return () =>
        h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, [
          slots['statusbar-buttons']?.({ formData: { IsActive: false }, recordId: 'r1', loading: false }),
          slots.default?.({ viewMode: props.viewMode || 'display', formData: {} }),
        ]);
    },
  });
}

test('CompanyFormView identity hosts Logo and Name with audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies/c1', fullPath: '/base/companies/c1', params: { id: 'c1' } },
  });
  const store = {
    modelName: 'base.Company',
    storeId: 'company-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubField(ChoyBooleanField);
    stubField(ChoyManyToOneField);
    stubField(ChoyOneToManyField);
    stubFormSheetHeader();
    stubFormView();
    mounted = mountApp(CompanyFormView as any, {
      props: { store, recordId: 'c1', viewMode: 'display' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=company-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')?.getAttribute('data-emphasize')).toBe('true');
    expect(mounted.q('[data-testid=company-form-logo]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Name');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Name'),
    ).toBe(true);
    expect(mounted.q('[data-testid=company-form-branches-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-form-banks-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    const companyProps = mounted.qa('[data-prop]').map(el => el.getAttribute('data-prop'));
    expect(companyProps.includes('IsActive')).toBe(true);
    expect(companyProps.includes('LanguageId')).toBe(true);
    expect(companyProps.includes('CountryId')).toBe(true);
    expect(companyProps.includes('AddressId')).toBe(true);
    expect(companyProps.includes('Phone')).toBe(true);
    expect(companyProps.includes('Email')).toBe(true);
    expect(companyProps.includes('Vat')).toBe(true);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyBooleanField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyOneToManyField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('LanguageFormView identity hosts Name, format tabs, and audit last', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/languages/l1', fullPath: '/base/languages/l1', params: { id: 'l1' } },
  });
  const store = {
    modelName: 'base.Language',
    storeId: 'language-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 }, records: {} },
    metadata: { fields: {} },
    Browse: async () => ({ Id: 'l1', Code: 'en_US', IsActive: false, Name: 'English' }),
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubField(ChoyVarcharField);
    stubFormSheetHeader();
    stubFormView();
    mounted = mountApp(LanguageFormView as any, {
      props: { store, recordId: 'l1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=language-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Name');
    expect(mounted.q('[data-testid=language-form-number]')).not.toBeNull();
    expect(mounted.q('[data-testid=language-form-datetime]')).not.toBeNull();
    expect(mounted.q('[data-testid=language-form-currency-name]')).not.toBeNull();
    expect(mounted.q('[data-testid=language-form-audit-tab]')).not.toBeNull();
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
