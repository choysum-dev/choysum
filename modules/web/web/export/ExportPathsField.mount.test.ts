// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, provide } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import ExportPathsField from './ExportPathsField.vue';

function mountExportPaths(initialPaths: string[] = ['Name', 'Email']) {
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
  const mounted = mountApp(Host as any, {
    slots: {
      default: () =>
        h(ExportPathsField as any, {
          store,
          prop: 'FieldPaths',
          nodes: [
            { path: 'Name', label: 'Name' },
            { path: 'Email', label: 'Email' },
            { path: 'Code', label: 'Code' },
            {
              path: 'Parent',
              label: 'Parent',
              children: [{ path: 'Parent/Code', label: 'Code' }],
            },
          ],
          hideLabel: true,
        }),
    },
  });
  return { mounted, store };
}

describe('ExportPathsField mount', () => {
  test('renders Odoo-style dual panes with search and ordered list', async () => {
    const { mounted } = mountExportPaths();
    await flushPromises();
    expect(mounted.q('[data-testid=export-paths-field]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-available]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-selected]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-search]')).not.toBeNull();
    expect(mounted.q('[data-testid=export-paths-tree-scroll]')).not.toBeNull();
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(2);
    // Selected Name/Email hide +; Code + Parent remain addable.
    expect(mounted.qa('[data-testid=export-paths-add]').length).toBe(2);
    // Only parent nodes with children show the expand chevron (Odoo-aligned).
    expect(mounted.qa('.choy-relation-tree__expand').length).toBe(1);
    mounted.unmount();
  });

  test('hides + for selected paths; double-click adds; click expands parent', async () => {
    const { mounted, store } = mountExportPaths(['Name']);
    await flushPromises();

    const addButtons = mounted.qa('[data-testid=export-paths-add]');
    // Name selected → + hidden; Email, Code, Parent still show +.
    expect(addButtons.length).toBe(3);

    const rows = mounted.qa('.choy-relation-tree__row');
    const parentRow = rows.find(
      el => (el.textContent || '').includes('Parent') && el.querySelector('.choy-relation-tree__expand'),
    );
    expect(parentRow).toBeTruthy();
    const expandClick = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(expandClick, 'detail', { value: 1 });
    parentRow!.dispatchEvent(expandClick);
    await nextTick();
    expect(parentRow!.querySelector('.choy-relation-tree__expand')?.getAttribute('aria-expanded')).toBe(
      'true',
    );
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(1);

    const emailRow = rows.find(el => (el.textContent || '').trim().startsWith('Email'));
    expect(emailRow).toBeTruthy();
    expect(rowHasAdd(emailRow!)).toBe(true);
    emailRow!.dispatchEvent(new Event('dblclick', { bubbles: true, cancelable: true }));
    await nextTick();
    expect(store.getField('FieldPaths')).toEqual(['Name', 'Email']);
    expect(mounted.qa('[data-testid=export-paths-ordered-row]').length).toBe(2);
    const emailRowAfter = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Email'));
    // Email selected → its + gone; Parent expanded also reveals Parent/Code +.
    expect(rowHasAdd(emailRowAfter!)).toBe(false);
    expect(mounted.qa('[data-testid=export-paths-add]').length).toBe(3);
    mounted.unmount();
  });
});

function rowHasAdd(row: Element): boolean {
  return !!row.querySelector('[data-testid=export-paths-add]');
}
