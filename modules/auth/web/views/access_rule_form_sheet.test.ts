// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Access Rules standalone forms: DisplayName sheet title + identity fields + readonly audit fields.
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
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import RoleFieldRuleFormView from './RoleFieldRuleFormView.vue';
import RoleMethodAccessFormView from './RoleMethodAccessFormView.vue';
import RoleRecordRuleFormView from './RoleRecordRuleFormView.vue';
import RoleRecordRuleAudienceHints from './RoleRecordRuleAudienceHints.vue';
import RoleUiResourceFormView from './RoleUiResourceFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoySection,
  ChoyGrid,
  ChoyCol,
  ChoyBooleanField,
  ChoySelectionField,
  ChoyJsonField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyVarcharField,
  ChoyTab,
  ChoyTabs,
] as any[];

type CapturedField = { stub: string; prop: string };

function stubPassthrough(Comp: any, captured?: CapturedField[]) {
  stubSfc(Comp, {
    name: Comp.name || 'Stub',
    props: ['store', 'prop'],
    setup(props: any, { slots, attrs }: any) {
      if (captured && typeof props.prop === 'string' && props.prop) {
        captured.push({ stub: String(Comp.name || 'Stub'), prop: props.prop });
      }
      return () =>
        h(
          'div',
          {
            'data-stub': Comp.name || 'Stub',
            'data-prop': props.prop != null ? String(props.prop) : undefined,
            ...attrs,
          },
          typeof slots.default === 'function' ? slots.default() : slots.default,
        );
    },
  });
}

function stubFormSheetHeader() {
  stubSfc(ChoyFormSheetHeader as any, {
    name: 'ChoyFormSheetHeader',
    props: ['emphasizeTitle'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            'data-stub': 'ChoyFormSheetHeader',
            'data-testid': 'choy-form-sheet-header',
            'data-emphasize': String(props.emphasizeTitle !== false),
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

function stubDatetimeCapture(captured: Array<Record<string, unknown>>) {
  stubSfc(ChoyDatetimeField as any, {
    name: 'ChoyDatetimeField',
    props: ['store', 'prop', 'readonly'],
    setup(props: any) {
      captured.push({ prop: props.prop, readonly: props.readonly });
      return () => h('div', { 'data-stub': 'ChoyDatetimeField', 'data-prop': props.prop });
    },
  });
}

async function mountRuleForm(Comp: any, path: string, model: string, storeId: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: {
      path,
      fullPath: path,
      meta: { model, pageKind: 'record' },
    },
  });
  const fieldProps: CapturedField[] = [];
  for (const t of stubTargets) stubPassthrough(t, fieldProps);
  stubFormSheetHeader();
  stubSfc(RoleRecordRuleAudienceHints as any, {
    name: 'RoleRecordRuleAudienceHints',
    setup: () => () => h('div', { 'data-stub': 'RoleRecordRuleAudienceHints' }),
  });
  stubSfc(ChoyFormView as any, {
    name: 'ChoyFormView',
    props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
    setup(_: unknown, { slots }: any) {
      return () => h('div', { 'data-stub': 'ChoyFormView' }, slots.default?.());
    },
  });
  const datetimeProps: Array<Record<string, unknown>> = [];
  stubDatetimeCapture(datetimeProps);

  const mounted = mountApp(Comp, {
    props: {
      store: {
        modelName: model,
        storeId,
        state: { queryState: {}, result: { rows: [], total: 0 } },
        metadata: { fields: {} },
      },
      recordId: 'r1',
    },
    plugins: [pinia, router as any],
  });
  await flushPromises();
  return { mounted, datetimeProps, fieldProps };
}

function restoreAll() {
  for (const t of stubTargets) restoreSfc(t);
  restoreSfc(ChoyFormSheetHeader as any);
  restoreSfc(RoleRecordRuleAudienceHints as any);
  restoreSfc(ChoyFormView as any);
  restoreSfc(ChoyDatetimeField as any);
}

const cases = [
  {
    Comp: RoleRecordRuleFormView,
    path: '/auth/record-rules/r1',
    model: 'auth.RoleRecordRule',
    sheet: 'record-rule-form-sheet',
    identity: 'record-rule-form-identity',
    identityProps: ['RoleId', 'Kind'],
    displayNameTestId: 'record-rule-form-display-name',
    auditTabTestId: 'record-rule-form-audit-tab',
  },
  {
    Comp: RoleFieldRuleFormView,
    path: '/auth/field-rules/r1',
    model: 'auth.RoleFieldRule',
    sheet: 'field-rule-form-sheet',
    identity: 'field-rule-form-identity',
    identityProps: ['RoleId', 'Op', 'Allow'],
    displayNameTestId: 'field-rule-form-display-name',
    auditTabTestId: 'field-rule-form-audit-tab',
  },
  {
    Comp: RoleMethodAccessFormView,
    path: '/auth/method-accesses/r1',
    model: 'auth.RoleMethodAccess',
    sheet: 'method-access-form-sheet',
    identity: 'method-access-form-identity',
    identityProps: ['RoleId', 'Allow', 'Source'],
    displayNameTestId: 'method-access-form-display-name',
    auditTabTestId: 'method-access-form-audit-tab',
  },
  {
    Comp: RoleUiResourceFormView,
    path: '/auth/ui-resource-grants/r1',
    model: 'auth.RoleUiResource',
    sheet: 'ui-resource-form-sheet',
    identity: 'ui-resource-form-identity',
    identityProps: ['RoleId', 'Allow'],
    displayNameTestId: 'ui-resource-form-display-name',
    auditTabTestId: 'ui-resource-form-audit-tab',
  },
] as const;

for (const { Comp, path, model, sheet, identity, identityProps, displayNameTestId, auditTabTestId } of cases) {
  test(`${(Comp as any).name || Comp} uses DisplayName sheet title and readonly audit fields`, async () => {
    let mounted: { unmount: () => void; q: (s: string) => Element | null } | null = null;
    try {
      const result = await mountRuleForm(Comp, path, model, `access-rule-${sheet}`);
      mounted = result.mounted as any;
      expect(mounted!.q(`[data-testid=${sheet}]`)).not.toBeNull();
      expect(mounted!.q(`[data-testid=${identity}]`)).not.toBeNull();
      const header = mounted!.q('[data-testid=choy-form-sheet-header]');
      expect(header).not.toBeNull();
      expect(header?.getAttribute('data-emphasize')).toBe('true');
      const title = mounted!.q('[data-testid=choy-form-sheet-title]');
      expect(title).not.toBeNull();
      expect(mounted!.q(`[data-testid=${displayNameTestId}]`)).not.toBeNull();
      expect(title!.querySelector('[data-prop="DisplayName"]')).not.toBeNull();
      for (const prop of identityProps) {
        expect(title!.querySelector(`[data-prop="${prop}"]`)).toBeNull();
        expect(result.fieldProps.some((f) => f.prop === prop)).toBe(true);
      }
      expect(result.fieldProps.some((f) => f.prop === 'DisplayName')).toBe(true);
      const created = result.datetimeProps.find((p) => p.prop === 'CreatedAt');
      const updated = result.datetimeProps.find((p) => p.prop === 'UpdatedAt');
      const deleted = result.datetimeProps.find((p) => p.prop === 'DeletedAt');
      expect(created?.readonly).toBe(true);
      expect(updated?.readonly).toBe(true);
      expect(deleted?.readonly).toBe(true);
      expect(result.fieldProps.some((f) => f.prop === 'CreatedUid')).toBe(true);
      expect(result.fieldProps.some((f) => f.prop === 'UpdatedUid')).toBe(true);
      expect(result.fieldProps.some((f) => f.prop === 'DeletedUid')).toBe(true);
      expect(mounted!.q(`[data-testid=${auditTabTestId}]`)).not.toBeNull();
      expect(mounted!.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
      expect(
        mounted!.q(`[data-testid=${auditTabTestId}]`)?.querySelector('[data-testid=choy-form-audit-section]'),
      ).not.toBeNull();
    } finally {
      mounted?.unmount();
      restoreAll();
    }
  });
}
