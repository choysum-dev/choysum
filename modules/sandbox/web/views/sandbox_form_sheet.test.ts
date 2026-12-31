// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Sandbox Forms: Tag sheet identity; Record kitchen-sink keeps titled families,
 * Lines notebook last with audit tab. Tags M2M omits detail-to; Lines still use formView.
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
  ChoyManyToManyField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoyOneToManyKanbanField,
  ChoySection,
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
import SandboxTagFormView from './SandboxTagFormView.vue';
import SandboxCategoryFormView from './SandboxCategoryFormView.vue';
import SandboxRecordFormView from './SandboxRecordFormView.vue';

const createFeStubRouter = (VueRouter as any).createFeStubRouter;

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
    props: ['store', 'prop', 'readonly', 'hideLabel', 'formView', 'detailTo'],
    setup(props: any, { attrs }: any) {
      return () =>
        h('div', {
          'data-stub': Comp.name || 'Stub',
          'data-prop': props.prop,
          'data-form-view': props.formView ? 'true' : undefined,
          'data-detail-to': props.detailTo === false ? 'false' : props.detailTo || attrs['detail-to'] || '',
          ...attrs,
        });
    },
  });
}

test('SandboxTagFormView identity hosts Name, switch, and audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/sandbox/tags/t1', fullPath: '/sandbox/tags/t1', params: { id: 't1' } },
  });
  const store = {
    modelName: 'sandbox.SandboxTag',
    storeId: 'sandbox-tag-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const stubTargets = [ChoyGrid, ChoyCol, ChoySection, ChoyBooleanField, ChoyTabs, ChoyTab] as any[];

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

    mounted = mountApp(SandboxTagFormView as any, {
      props: { store, recordId: 't1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=sandbox-tag-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Name');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Name'),
    ).toBe(true);
    expect(mounted.q('[data-testid=sandbox-tag-form-audit-tab]')).not.toBeNull();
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

test('SandboxCategoryFormView identity hosts Name, parent, switch, and audit tab', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/sandbox/categories/c1', fullPath: '/sandbox/categories/c1', params: { id: 'c1' } },
  });
  const store = {
    modelName: 'sandbox.SandboxCategory',
    storeId: 'sandbox-category-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 } },
    metadata: { fields: {} },
  };
  const stubTargets = [ChoyGrid, ChoyCol, ChoySection, ChoyBooleanField, ChoyTabs, ChoyTab, ChoyManyToOneField] as any[];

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

    mounted = mountApp(SandboxCategoryFormView as any, {
      props: { store, recordId: 'c1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=sandbox-category-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Name');
    expect(
      mounted.qa('[data-stub=ChoyVarcharField]').some(el => el.getAttribute('data-prop') === 'Name'),
    ).toBe(true);
    expect(mounted.q('[data-testid=sandbox-category-form-audit-tab]')).not.toBeNull();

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

test('SandboxRecordFormView keeps titled families, header Title, Lines notebook and audit last, Tags open, Lines dialog', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const { router } = createFeStubRouter({
    route: { path: '/sandbox/records/rec-1', fullPath: '/sandbox/records/rec-1', params: { id: 'rec-1' } },
  });
  const store = {
    modelName: 'sandbox.SandboxRecord',
    storeId: 'sandbox-record-form-sheet',
    state: { queryState: {}, result: { rows: [], total: 0 }, current: { Id: 'rec-1', Title: 'Sample' } },
    metadata: { fields: { Tags: { type: 'ManyToMany' }, Lines: { type: 'OneToMany' } } },
    Browse: async () => null,
    FieldsGet: async () => ({}),
    setContext: () => {},
    getContext: () => ({}),
    withContext: async (_c: any, fn: any) => fn(),
  };

  const stubTargets = [ChoyTabs, ChoyTab] as any[];
  let mounted: MountAppResult | null = null;
  try {
    for (const Comp of stubTargets) stubPassthrough(Comp);
    stubFormSheetHeader();
    stubField(ChoyVarcharField);
    stubField(ChoyManyToManyField);
    stubField(ChoyOneToManyField);
    stubField(ChoyOneToManyKanbanField);
    stubSfc(ChoyFormView as any, {
      name: 'ChoyFormView',
      props: ['store', 'recordId', 'viewMode', 'actionIds', 'titleProp'],
      setup(props: any, { slots }: any) {
        return () =>
          h('div', { 'data-stub': 'ChoyFormView', 'data-title-prop': props.titleProp }, [
            slots.default?.({ formData: store.state.current, viewMode: 'display', loading: false }),
            slots.footer?.(),
          ]);
      },
    });

    mounted = mountApp(SandboxRecordFormView as any, {
      props: { store, recordId: 'rec-1' },
      plugins: [pinia, router as any],
    });
    await flushPromises();

    expect(mounted.q('[data-testid=sandbox-record-form-identity]')).not.toBeNull();
    expect(mounted.q('[data-stub=ChoyFormView]')?.getAttribute('data-title-prop')).toBe('Title');
    expect(mounted.text()).toContain('Identity');
    expect(mounted.text()).toContain('Numbers');
    expect(mounted.text()).toContain('Temporal');
    expect(mounted.text()).toContain('Relations');
    expect(mounted.q('[data-testid=sandbox-record-form-lines-table-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=sandbox-record-form-lines-kanban-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=sandbox-record-form-audit-tab]')).not.toBeNull();
    expect(mounted.q('[data-testid=choy-form-audit-section]')).not.toBeNull();
    expect(
      mounted.q('[data-testid=sandbox-record-form-audit-tab]')?.querySelector('[data-testid=choy-form-audit-section]'),
    ).not.toBeNull();
    const tags = mounted.qa('[data-stub=ChoyManyToManyField]').find(el => el.getAttribute('data-prop') === 'Tags');
    expect(tags).toBeTruthy();
    expect(tags?.getAttribute('data-detail-to') || tags?.getAttribute('detail-to')).toBeFalsy();
    const lines = mounted.qa('[data-stub=ChoyOneToManyField]').find(el => el.getAttribute('data-prop') === 'Lines');
    expect(lines?.getAttribute('data-form-view')).toBe('true');
    const sheet = mounted.q('[data-anchor="choy.form.sheet"]');
    const sheetKids = sheet ? Array.from(sheet.children) : [];
    expect(sheetKids[sheetKids.length - 1]?.querySelector('[data-testid=sandbox-record-form-audit-tab]')).not.toBeNull();

    mounted.unmount();
    mounted = null;
  } finally {
    mounted?.unmount();
    for (const Comp of stubTargets) restoreSfc(Comp);
    restoreSfc(ChoyVarcharField as any);
    restoreSfc(ChoyManyToManyField as any);
    restoreSfc(ChoyOneToManyField as any);
    restoreSfc(ChoyOneToManyKanbanField as any);
    restoreSfc(ChoyFormSheetHeader as any);
    restoreSfc(ChoyFormView as any);
  }
});
