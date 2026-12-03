// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, provide } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import ExportPathsField, { type ExportPathsNode } from './ExportPathsField.vue';

function mountExportPaths(
  initialPaths: string[] = ['Name', 'Email'],
  opts?: {
    nodes?: ExportPathsNode[];
    loadChildren?: (data: ExportPathsNode) => ExportPathsNode[] | Promise<ExportPathsNode[]>;
  },
) {
  const store = createUiModelStore({
    storeId: 'ui-model:export-paths-test',
    fields: [{ name: 'FieldPaths', label: 'Fields', type: 'checklist' }],
    initialValues: { FieldPaths: initialPaths },
  });
  const Host = defineComponent({
    setup(_, { slots }) {
      useProvideViewScope({ kind: 'form', mode: 'edit' });
      provide('form-root', {
        mode: 'edit',
        get draft() {
          return store.getValues();
        },
        getField(path: string) {
          return store.getField(path);
        },
        setField(path: string, value: unknown) {
          store.setField(path, value);
        },
        onChange() {},
      });
      return () => slots.default?.();
    },
  });
  const nodes =
    opts?.nodes ??
    ([
      { path: 'Id', label: 'Id', children: [], isLeaf: true },
      { path: 'Name', label: 'Name', children: [], isLeaf: true },
      { path: 'Email', label: 'Email', children: [], isLeaf: true },
      { path: 'Code', label: 'Code', children: [], isLeaf: true },
      {
        path: 'Parent',
        label: 'Parent',
        expandable: true,
        isLeaf: false,
      },
    ] as ExportPathsNode[]);
  const mounted = mountApp(Host as any, {
    slots: {
      default: () =>
        h(ExportPathsField as any, {
          store,
          prop: 'FieldPaths',
          nodes,
          loadChildren: opts?.loadChildren,
          hideLabel: true,
        }),
    },
  });
  return { mounted, store };
}

describe('ExportPathsField mount', () => {
  test('renders Odoo-style dual panes with search and ordered list', async () => {
    const { mounted } = mountExportPaths(['Name', 'Email'], {
      loadChildren: async () => [{ path: 'Parent/Code', label: 'Parent / Code', children: [], isLeaf: true }],
    });
    await flushPromises();
    expect(mounted.q('[data-testid=export-paths-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-available]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-selected]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-search]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-tree-scroll]')).not.toBeNull();
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(2);
    // Selected Name/Email hide +; Id + Code + Parent remain addable.
    expect(mounted.qa('[data-testid=export-paths-add]').length).toBe(3);
    // Expandable Parent (lazy stub) shows the expand chevron.
    expect(mounted.qa('.choy-relation-tree__expand').length).toBe(1);
    mounted.unmount();
  });

  test('hides + for selected paths; double-click adds; lazy expand loads children', async () => {
    const loads: string[] = [];
    const { mounted, store } = mountExportPaths(['Name'], {
      loadChildren: async data => {
        loads.push(String(data.path || ''));
        return [
          { path: 'Parent/Id', label: 'Parent / Id', children: [], isLeaf: true },
          { path: 'Parent/Code', label: 'Parent / Code', children: [], isLeaf: true },
          { path: 'Parent/Extra', label: 'Parent / Extra', children: [], isLeaf: true },
        ];
      },
    });
    await flushPromises();

    // Name selected → + hidden; Id, Email, Code, Parent still show +.
    expect(mounted.qa('[data-testid=export-paths-add]').length).toBe(4);

    const rows = mounted.qa('.choy-relation-tree__row');
    const parentRow = rows.find(
      el => (el.textContent || '').includes('Parent') && el.querySelector('.choy-relation-tree__expand'),
    );
    expect(parentRow).toBeTruthy();
    const expandClick = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(expandClick, 'detail', { value: 1 });
    parentRow!.dispatchEvent(expandClick);
    await flushPromises();
    await nextTick();
    expect(loads).toEqual(['Parent']);
    expect(parentRow!.querySelector('.choy-relation-tree__expand')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(1);
    // Lazy children include Extra (not only Name/Code).
    const labels = mounted.qa('.choy-relation-tree__row').map(el => String(el.textContent || ''));
    expect(labels.some(t => t.includes('Extra'))).toBe(true);

    const emailRow = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Email'));
    expect(emailRow).toBeTruthy();
    expect(rowHasAdd(emailRow!)).toBe(true);
    emailRow!.dispatchEvent(new Event('dblclick', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(store.getField('FieldPaths')).toEqual(['Name', 'Email']);
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(2);
    const emailRowAfter = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Email'));
    expect(rowHasAdd(emailRowAfter!)).toBe(false);
    mounted.unmount();
  });
});

function rowHasAdd(row: Element): boolean {
  return !!row.querySelector('[data-testid=export-paths-add]');
}
