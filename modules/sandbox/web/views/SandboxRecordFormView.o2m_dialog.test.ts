// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { h } from 'vue';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { buildPageMountGlobal } from '@choysum/page-mount';
import { ChoyOneToManyField, ChoyOneToManyKanbanField } from '@/web';
import SandboxRecordFormView from './SandboxRecordFormView.vue';

function makeStore() {
  return {
    fullModelName: 'sandbox.SandboxRecord',
    storeId: 'sandbox-form-o2m-' + Math.random().toString(36).slice(2),
    metadata: {
      fields: {
        Lines: { type: 'OneToMany', relation: 'sandbox.SandboxLine' },
        Title: { type: 'varchar' },
      },
    },
    state: {
      current: { Id: 'rec-1', Title: 'Sample', Lines: [] },
      queryState: { keyword: '', appliedFilters: [], appliedGroups: [], keywordFields: [], pagination: { limit: 20, offset: 0 } },
      result: { total: 0 },
      selection: [],
      planCache: new Map(),
    },
    setContext: () => {},
    getContext: () => ({}),
    withContext: async (_c: any, fn: any) => fn(),
    Browse: async () => null,
    FieldsGet: async () => ({}),
  } as any;
}

test('SandboxRecordFormView Lines table tab opens the child line form in a dialog', async () => {
  stubSfc(ChoyOneToManyField as any, {
    name: 'ChoyOneToManyField',
    props: ['store', 'prop', 'formView', 'createDialogTitle', 'editDialogTitle', 'displayDialogTitle'],
    setup(props: any, { slots }: any) {
      return () =>
        h(
          'div',
          {
            'data-testid': 'sandbox-o2m-table',
            'data-prop': props.prop,
            'data-form-view': props.formView?.name || (props.formView ? 'true' : undefined),
            'data-create-title': props.createDialogTitle || undefined,
            'data-edit-title': props.editDialogTitle || undefined,
            'data-display-title': props.displayDialogTitle || undefined,
          },
          typeof slots.default === 'function' ? slots.default() : slots.default,
        );
    },
  } as any);
  stubSfc(ChoyOneToManyKanbanField as any, {
    name: 'ChoyOneToManyKanbanField',
    props: ['store', 'prop', 'formView'],
    setup(props: any) {
      return () =>
        h('div', {
          'data-testid': 'sandbox-o2m-kanban',
          'data-form-view': props.formView?.name || (props.formView ? 'true' : undefined),
        });
    },
  } as any);

  const { plugins } = buildPageMountGlobal({
    route: { path: '/sandbox/records/rec-1', fullPath: '/sandbox/records/rec-1', name: 'SandboxRecordDetail' },
  });
  const mounted = mountApp(SandboxRecordFormView as any, {
    props: {
      store: makeStore(),
      recordId: 'rec-1',
      viewMode: 'edit',
      showHeader: false,
    },
    plugins,
  });
  try {
    await flushPromises();
    const table = mounted.q('[data-testid=sandbox-o2m-table]');
    expect(table).not.toBeNull();
    expect(table?.getAttribute('data-prop')).toBe('Lines');
    expect(table?.getAttribute('data-form-view')).toBeTruthy();
    expect(table?.getAttribute('data-create-title')).toBe('New Line');
    expect(table?.getAttribute('data-edit-title')).toBe('Edit Line');
    expect(table?.getAttribute('data-display-title')).toBe('View Line');
  } finally {
    mounted.unmount();
    restoreSfc(ChoyOneToManyField as any);
    restoreSfc(ChoyOneToManyKanbanField as any);
  }
});
