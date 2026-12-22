// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * RecordEventFormView: DisplayName sheet title, event identity on the sheet,
 * CreatedAt only inside the audit tab.
 */

import { h } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import * as VueRouter from 'vue-router';
import {
  ChoyCharField,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyReferenceField,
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
import RecordEventFormView from './RecordEventFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

const stubTargets = [
  ChoyGrid,
  ChoyCol,
  ChoySection,
  ChoyCharField,
  ChoyDatetimeField,
  ChoyJsonField,
  ChoyManyToOneIdField,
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

test('RecordEventFormView identity hosts DisplayName, event fields, and audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/audit/record-events/e1', fullPath: '/audit/record-events/e1', params: { id: 'e1' } },
  });
  const store = {
    modelName: 'audit.RecordEvent',
    storeId: 'record-event-form-identity',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {}, softDelete: false },
  };

  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubSfc(ChoyVarcharField as any, {
      name: 'ChoyVarcharField',
      props: ['store', 'prop', 'readonly'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoyVarcharField', 'data-prop': props.prop });
      },
    });
    stubSfc(ChoySelectionField as any, {
      name: 'ChoySelectionField',
      props: ['store', 'prop'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoySelectionField', 'data-prop': props.prop });
      },
    });
    stubSfc(ChoyReferenceField as any, {
      name: 'ChoyReferenceField',
      props: ['store', 'prop'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoyReferenceField', 'data-prop': props.prop });
      },
    });
    stubSfc(ChoyDatetimeField as any, {
      name: 'ChoyDatetimeField',
      props: ['store', 'prop'],
      setup(props: any) {
        return () => h('div', { 'data-stub': 'ChoyDatetimeField', 'data-prop': props.prop });
      },
    });
    stubFormSheetHeader();
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, slots.default?.({ viewMode: 'display' }));
      },
    });

    mounted = mountApp(RecordEventFormView as any, {
      props: { store, recordId: 'e1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=record-event-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-sheet-header]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('DisplayName');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'DisplayName'),
    ).toBe(true);
    expect(mounted.q('[data-stub=ChoySelectionField]')?.getAttribute('data-prop')).toBe('Type');
    expect(mounted.q('[data-stub=ChoyReferenceField]')?.getAttribute('data-prop')).toBe('ResId');
    expect(mounted.q('[data-testid=record-event-form-change-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=record-event-form-correlation-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=record-event-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=record-event-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    const auditCreatedAt = mounted
      .q('[data-testid=choy-form-audit-section]')
      ?.querySelectorAll('[data-stub=ChoyDatetimeField]');
    expect(
      Array.from(auditCreatedAt || []).some(el => el.getAttribute('data-prop') === 'CreatedAt'),
    ).toBe(true);
    const sheetCreatedAt = mounted
      .qa('[data-stub=ChoyDatetimeField]')
      .filter(el => el.getAttribute('data-prop') === 'CreatedAt');
    expect(sheetCreatedAt.length).toBe(1);

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoySelectionField as any);
    restoreSfc(ChoyReferenceField as any);
    restoreSfc(ChoyDatetimeField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
