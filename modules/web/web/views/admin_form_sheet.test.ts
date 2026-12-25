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

function flagOn(value: unknown): boolean {
  return value === true || value === '' || value === 'true';
}

function stubField(Comp: any) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop', 'readonly', 'hideLabel', 'hideHelp'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop || attrs.prop,
          'data-hide-label': flagOn(props.hideLabel) || flagOn(attrs.hideLabel) || flagOn(attrs['hide-label']) ? '1' : '0',
          'data-hide-help': flagOn(props.hideHelp) || flagOn(attrs.hideHelp) || flagOn(attrs['hide-help']) ? '1' : '0',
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
      for (const Comp of stubTargets) {
        if (Comp === ChoyJsonField || Comp === ChoyTextField) stubField(Comp);
        else stubPassthrough(Comp);
      }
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

      const view = mounted;
      if (!view) {
        throw new Error('admin form sheet did not mount');
      }
      expect(view.q(`[data-testid=${item.identity}]`)).not.toBeNull();
      expect(view.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
      expect(view.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe(item.titleProp);
      expect(
        view.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === item.headerProp),
      ).toBe(true);
      expect(view.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
      expect(view.q(`[data-testid=${item.auditTabTestId}]`)).not.toBeNull();
      if ((item.Comp as any).name === 'FieldDefaultFormView') {
        const valueField = view.qa('[data-stub=ChoyJsonField]').find(el => el.getAttribute('data-prop') === 'Value');
        expect(valueField?.getAttribute('data-hide-label')).toBe('0');
      }
      if ((item.Comp as any).name === 'TranslationTermFormView') {
        const varchar = (prop: string) =>
          view.qa('[data-stub=ChoyVarcharField]').find(el => el.getAttribute('data-prop') === prop);
        const text = (prop: string) =>
          view.qa('[data-stub=ChoyTextField]').find(el => el.getAttribute('data-prop') === prop);
        expect(varchar('Module')?.getAttribute('data-hide-help')).toBe('1');
        expect(varchar('Lang')?.getAttribute('data-hide-help')).toBe('0');
        expect(text('Src')?.getAttribute('data-hide-help')).toBe('1');
        expect(text('Value')?.getAttribute('data-hide-help')).toBe('0');
      }
      if ((item.Comp as any).name === 'PropertyDefinitionFormView') {
        expect(view.q('[data-testid=property-definition-form-definition-caption]')).not.toBeNull();
      }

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
