// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Web admin Forms: sheet identity header and audit chrome.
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
  ChoyJsonField,
  ChoyPropertiesDefinitionField,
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
import AppSettingFormView from './AppSettingFormView.vue';
import FieldDefaultFormView from './FieldDefaultFormView.vue';
import PropertyDefinitionFormView from './PropertyDefinitionFormView.vue';
import TranslationTermFormView from './TranslationTermFormView.vue';
import ExportTemplateFormView from './ExportTemplateFormView.vue';
import UserFilterFormView from './UserFilterFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyBooleanField,
  ChoyJsonField,
  ChoyPropertiesDefinitionField,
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

const cases = [
  {
    Comp: AppSettingFormView,
    identity: 'app-setting-form-identity',
    headerProp: 'DisplayName',
    titleProp: 'DisplayName',
    props: { application: 'web' },
    auditTabTestId: 'app-setting-form-audit-tab',
  },
  {
    Comp: FieldDefaultFormView,
    identity: 'field-default-form-identity',
    headerProp: 'DisplayName',
    titleProp: 'DisplayName',
    props: { application: 'web' },
    auditTabTestId: 'field-default-form-audit-tab',
  },
  {
    Comp: PropertyDefinitionFormView,
    identity: 'property-definition-form-identity',
    headerProp: 'DisplayName',
    titleProp: 'DisplayName',
    props: { application: 'web' },
    auditTabTestId: 'property-definition-form-audit-tab',
  },
  {
    Comp: TranslationTermFormView,
    identity: 'translation-term-form-identity',
    headerProp: 'DisplayName',
    titleProp: 'DisplayName',
    props: { application: 'web' },
    auditTabTestId: 'translation-term-form-audit-tab',
  },
  {
    Comp: ExportTemplateFormView,
    identity: 'export-template-form-identity',
    headerProp: 'Name',
    titleProp: 'Name',
    props: {},
    auditTabTestId: 'export-template-form-audit-tab',
  },
  {
    Comp: UserFilterFormView,
    identity: 'user-filter-form-identity',
    headerProp: 'Name',
    titleProp: 'Name',
    props: {},
    auditTabTestId: 'user-filter-form-audit-tab',
  },
] as const;

for (const item of cases) {
  test(`${(item.Comp as any).name || 'AdminForm'} uses sheet identity and audit chrome`, async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const { router } = createFeStubRouter({
      route: { path: '/web/records/r1', fullPath: '/web/records/r1', params: { id: 'r1' } },
    });
    const store = {
      modelName: 'web.Record',
      storeId: 'admin-form-sheet',
      state: { queryState: {}, result: { rows: [], total: 0 } },
      metadata: { fields: {}, softDelete: false },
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
            h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
        },
      });

      mounted = mountApp(item.Comp as any, {
        props: { store, recordId: 'r1', ...item.props },
        plugins: [pinia, router as any],
      });
      await flushPromises();

      expect(mounted.q(`[data-testid=${item.identity}]`)).not.toBeNull();
      expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
      expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe(item.titleProp);
      expect(
        mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === item.headerProp),
      ).toBe(true);
      expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
      expect(mounted.q(`[data-testid=${item.auditTabTestId}]`)).not.toBeNull();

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
}
