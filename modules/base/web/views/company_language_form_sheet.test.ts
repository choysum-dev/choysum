// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Company and Language Forms: sheet identity, language format tabs, audit.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyBadge,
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
  ChoyVirtualField,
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
            slots.stats
              ? h('div', { 'data-testid': 'choy-form-sheet-stats' }, slots.stats())
              : null,
          ],
        );
    },
  });
}

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'hideLabel', 'placeholder'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          'data-hide-label': props.hideLabel === true || props.hideLabel === '' ? 'true' : '',
          'data-placeholder': props.placeholder || attrs.placeholder || '',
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
          slots['title-menu']?.({ formData: { IsActive: false }, recordId: 'r1', loading: false }),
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
    stubField(ChoyVirtualField);
    stubSfc(ChoyBadge as any, {
      name: 'ChoyBadge',
      setup(_: unknown, { attrs, slots }: any) {
        return () => h('span', { 'data-stub': 'ChoyBadge', ...attrs }, slots.default?.());
      },
    });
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
    expect(mounted.q('[data-testid=company-form-code]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-title]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-stats]')).toBeNull();
    expect(
      mounted.q('[data-testid=choy-form-sheet-title]')?.querySelector('[data-testid=company-form-active-badge]'),
    ).toBeTruthy();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Name');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Name'),
    ).toBe(true);
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Code'),
    ).toBe(true);
    const codeField = mounted
      .qa('[data-stub=ChoyVarcharField]')
      .find(el => el.getAttribute('data-prop') === 'Code');
    expect(codeField?.getAttribute('data-hide-label')).toBe('true');
    expect(codeField?.getAttribute('data-placeholder')).toBe('Code');
    expect(
      mounted.q('[data-testid=company-form-code]')?.querySelector('[data-prop=Code]'),
    ).toBeTruthy();
    expect(mounted.q('[data-testid=company-form-banks-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-form-branches-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=company-form-audit-tab]')).not.toBeNull();
    const displayBranchO2m = mounted
      .qa('[data-stub=ChoyOneToManyField]')
      .find(el => el.getAttribute('data-prop') === 'ChildCompanies');
    expect(displayBranchO2m).toBeTruthy();
    expect(displayBranchO2m?.getAttribute('form-view')).toBeNull();
    expect(displayBranchO2m?.getAttribute('formView')).toBeNull();
    const tabIds = mounted
      .qa('[data-stub]')
      .map(el => el.getAttribute('data-testid'))
      .filter((id): id is string => !!id && id.endsWith('-tab'));
    expect(tabIds).toEqual([
      'company-form-banks-tab',
      'company-form-branches-tab',
      'company-form-audit-tab',
    ]);
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    const companyProps = mounted.qa('[data-prop]').map(el => el.getAttribute('data-prop'));
    expect(
      mounted.q('[data-testid=choy-form-sheet-title]')?.querySelector('[data-prop=IsActive]'),
    ).toBeNull();
    expect(
      mounted.qa('[data-stub=ChoyVirtualField]').some(el => el.getAttribute('data-prop') === 'IsActive'),
    ).toBe(true);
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
    restoreSfc(ChoyVirtualField as any);
    restoreSfc(ChoyBadge as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});

test('CompanyFormView edit keeps a branch editor so Add does not insert a blank company', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/base/companies/c1', fullPath: '/base/companies/c1', params: { id: 'c1' } },
  });
  const store = {
    modelName: 'base.Company',
    storeId: 'company-form-sheet-edit',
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
    stubField(ChoyVirtualField);
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView' }, [
            slots.default?.({ viewMode: 'edit', formData: {} }),
          ]);
      },
    });
    mounted = mountApp(CompanyFormView as any, {
      props: { store, recordId: 'c1', viewMode: 'edit' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    const editBranchO2m = mounted
      .qa('[data-stub=ChoyOneToManyField]')
      .find(el => el.getAttribute('data-prop') === 'ChildCompanies');
    expect(editBranchO2m).toBeTruthy();
    expect(
      editBranchO2m?.getAttribute('form-view') || editBranchO2m?.getAttribute('formView'),
    ).toBeTruthy();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyBooleanField as any);
    restoreSfc(ChoyManyToOneField as any);
    restoreSfc(ChoyOneToManyField as any);
    restoreSfc(ChoyVirtualField as any);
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
    stubField(ChoyVirtualField);
    stubSfc(ChoyBadge as any, {
      name: 'ChoyBadge',
      setup(_: unknown, { attrs, slots }: any) {
        return () => h('span', { 'data-stub': 'ChoyBadge', ...attrs }, slots.default?.());
      },
    });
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
    expect(
      mounted.qa('[data-stub=ChoyVirtualField]').some(el => el.getAttribute('data-prop') === 'IsActive'),
    ).toBe(true);
    expect(mounted.q('[data-testid=language-form-active-badge]')).not.toBeNull();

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
