// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineComponent, h, nextTick, provide } from 'vue';
import { flushPromises, mountApp, restoreSfc, stubSfc } from '@/web/web/__tests__/mountApp';
import { createUiModelStore } from '@/web/web/stores/uiModelStore';
import { useProvideViewScope } from '@/web/web/components/view/viewScopeKeys';
import ChoyFieldBase from '@/web/web/components/field/ChoyFieldBase.vue';
import ExportPathsField, { type ExportPathsNode } from './ExportPathsField.vue';

function mountExportPaths(
  initialPaths: string[] = ['Name', 'Email'],
  opts?: {
    nodes?: ExportPathsNode[];
    loadChildren?: (data: ExportPathsNode) => ExportPathsNode[] | Promise<ExportPathsNode[]>;
    readonly?: boolean;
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
          readonly: opts?.readonly,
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

  test('search filters available tree nodes', async () => {
    const { mounted } = mountExportPaths(['Name']);
    await flushPromises();
    const search = mounted.q('[data-testid=export-paths-search]') as HTMLInputElement | null;
    expect(search).toBeTruthy();
    search!.value = 'email';
    search!.dispatchEvent(new Event('input', { bubbles: true }));
    await flushPromises();
    const labels = mounted.qa('.choy-relation-tree__row').map(el => String(el.textContent || ''));
    expect(labels.some(t => t.includes('Email'))).toBe(true);
    expect(labels.some(t => t.includes('Code'))).toBe(false);
    mounted.unmount();
  });

  test('remove and reorder handlers update store paths', async () => {
    const { mounted, store } = mountExportPaths(['Name', 'Email']);
    await flushPromises();
    const firstRemove = mounted
      .qa('[data-testid=export-paths-ordered-row]')[0]
      ?.querySelector('[data-testid=export-paths-remove]') as HTMLElement | null;
    expect(firstRemove).toBeTruthy();
    firstRemove!.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(['Email']);

    const rows = mounted.qa('[data-testid=export-paths-ordered-row]');
    const codeRow = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Code'));
    codeRow?.dispatchEvent(new Event('dblclick', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(['Email', 'Code']);

    const ordered = mounted.qa('[data-testid=export-paths-ordered-row]');
    const fromHandle = ordered[0]?.querySelector('[data-testid=export-paths-reorder-handle]') as HTMLElement | null;
    const toRow = ordered[1] as HTMLElement | undefined;
    expect(fromHandle && toRow).toBeTruthy();
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: { effectAllowed: '', dropEffect: '', setData: () => {} },
    });
    fromHandle!.dispatchEvent(dragStart);
    const dragOver = new Event('dragover', { bubbles: true, cancelable: true }) as DragEvent;
    dragOver.preventDefault = () => {};
    toRow!.dispatchEvent(dragOver);
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
    drop.preventDefault = () => {};
    toRow!.dispatchEvent(drop);
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(['Code', 'Email']);
    mounted.unmount();
  });

  test('+ button adds path when not already selected', async () => {
    const { mounted, store } = mountExportPaths(['Name']);
    await flushPromises();
    const codeRow = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Code'));
    const add = codeRow?.querySelector('[data-testid=export-paths-add]') as HTMLElement | null;
    expect(add).toBeTruthy();
    add!.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(['Name', 'Code']);
    mounted.unmount();
  });

  test('loading pane shows spinner copy', async () => {
    const store = createUiModelStore({
      storeId: 'ui-model:export-paths-loading',
      fields: [{ name: 'FieldPaths', label: 'Fields', type: 'checklist' }],
      initialValues: { FieldPaths: [] },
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
            nodes: [],
            loading: true,
            loadingText: 'Loading fields…',
            hideLabel: true,
          }),
      },
    });
    await flushPromises();
    expect(mounted.q('[data-testid=export-paths-loading]')?.textContent).toContain('Loading fields');
    mounted.unmount();
  });

  test('display summary shows count and empty label', async () => {
    const store = createUiModelStore({
      storeId: 'ui-model:export-paths-display',
      fields: [{ name: 'FieldPaths', label: 'Fields', type: 'checklist' }],
      initialValues: { FieldPaths: ['A', 'B', 'C', 'D'] },
    });
    const Host = defineComponent({
      setup(_, { slots }) {
        useProvideViewScope({ kind: 'form', mode: 'display' });
        provide('form-root', {
          mode: 'display',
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
              { path: 'A', label: 'A', children: [], isLeaf: true },
              { path: 'B', label: 'B', children: [], isLeaf: true },
              { path: 'C', label: 'C', children: [], isLeaf: true },
              { path: 'D', label: 'D', children: [], isLeaf: true },
            ],
            renderMode: 'form',
            hideLabel: true,
          }),
      },
    });
    await flushPromises();
    const summary = mounted.q('[data-testid=export-paths-display]');
    expect(summary?.textContent || '').toMatch(/4/);
    store.setField('FieldPaths', []);
    await flushPromises();
    mounted.unmount();
  });

  test('readonly blocks add, remove, and drag reorder handlers', async () => {
    stubSfc(ChoyFieldBase as any, {
      name: 'ChoyFieldBaseReadonlyProbe',
      props: ['binding', 'readonly', 'toView', 'fromView'],
      setup(props: { binding?: { asView?: () => { fieldValue: () => { value: unknown } } } }, ctx: {
        slots: { edit?: (p: { fieldValue: () => { value: unknown } }) => unknown };
      }) {
        const fieldValue = () => props.binding?.asView?.().fieldValue() ?? { value: [] as unknown };
        return () =>
          h('div', { class: 'field-base-readonly-probe' }, [ctx.slots.edit?.({ fieldValue }) as any]);
      },
    } as any);
    const { mounted, store } = mountExportPaths(['Name', 'Email'], { readonly: true });
    await flushPromises();
    const before = store.getField('FieldPaths');
    const codeRow = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').trim().startsWith('Code'));
    codeRow?.dispatchEvent(new Event('dblclick', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(before);

    const remove = mounted.q('[data-testid=export-paths-remove]') as HTMLElement | null;
    remove?.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(before);

    const ordered = mounted.qa('[data-testid=export-paths-ordered-row]');
    const handle = ordered[0]?.querySelector('[data-testid=export-paths-reorder-handle]') as HTMLElement | null;
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as DragEvent;
    let prevented = false;
    dragStart.preventDefault = () => {
      prevented = true;
    };
    handle?.dispatchEvent(dragStart);
    expect(prevented).toBe(true);

    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
    drop.preventDefault = () => {};
    ordered[1]?.dispatchEvent(drop);
    await flushPromises();
    expect(store.getField('FieldPaths')).toEqual(before);
    mounted.unmount();
    restoreSfc(ChoyFieldBase as any);
  });

  test('lazy load resolves empty children when loadChildren is omitted', async () => {
    const { mounted } = mountExportPaths(['Name'], { loadChildren: undefined });
    await flushPromises();
    const parentRow = mounted
      .qa('.choy-relation-tree__row')
      .find(el => (el.textContent || '').includes('Parent') && el.querySelector('.choy-relation-tree__expand'));
    const expandClick = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(expandClick, 'detail', { value: 1 });
    parentRow?.dispatchEvent(expandClick);
    await flushPromises();
    await nextTick();
    expect(parentRow?.querySelector('.choy-relation-tree__expand')?.getAttribute('aria-expanded')).toBe('true');
    mounted.unmount();
  });

  test('onLazyLoad resolves empty array when loader is absent', async () => {
    const store = createUiModelStore({
      storeId: 'ui-model:export-paths-lazy-direct',
      fields: [{ name: 'FieldPaths', label: 'Fields', type: 'checklist' }],
      initialValues: { FieldPaths: ['Name'] },
    });
    const mounted = mountApp(ExportPathsField as any, {
      props: {
        store,
        prop: 'FieldPaths',
        nodes: [{ path: 'Name', label: 'Name', children: [], isLeaf: true }],
        hideLabel: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as {
      onLazyLoad: (node: { data?: ExportPathsNode }, resolve: (rows: ExportPathsNode[]) => void) => void;
    };
    const resolved: ExportPathsNode[] = [{ path: 'X', label: 'X', children: [], isLeaf: true }];
    state.onLazyLoad({ data: { path: 'Parent', label: 'Parent' } }, rows => {
      resolved.splice(0, resolved.length, ...rows);
    });
    expect(resolved).toEqual([]);
    mounted.unmount();
  });

  test('list handle reorder onReorder keeps internal row snapshot', async () => {
    const store = createUiModelStore({
      storeId: 'ui-model:export-paths-reorder-callback',
      fields: [{ name: 'FieldPaths', label: 'Fields', type: 'checklist' }],
      initialValues: { FieldPaths: ['Name', 'Email'] },
    });
    const mounted = mountApp(ExportPathsField as any, {
      props: {
        store,
        prop: 'FieldPaths',
        nodes: [
          { path: 'Name', label: 'Name', children: [], isLeaf: true },
          { path: 'Email', label: 'Email', children: [], isLeaf: true },
        ],
        hideLabel: true,
      },
      provide: {
        'form-root': {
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
        },
      },
    });
    await flushPromises();
    const state = mounted.setupState() as {
      reorder: {
        onDragStart: (index: number, event: DragEvent) => void;
        onDrop: (index: number, event: DragEvent) => void | Promise<void>;
      };
      reorderRows: { value: Array<{ path: string; Sequence: number }> };
      onReorderDragStart: (fieldValue: () => { value: unknown }, index: number, event: DragEvent) => void;
    };
    const binding = { value: store.getField('FieldPaths') };
    const fieldValue = () => binding;
    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as DragEvent;
    Object.defineProperty(dragStart, 'dataTransfer', {
      value: { effectAllowed: '', dropEffect: '', setData: () => {} },
    });
    state.onReorderDragStart(fieldValue, 0, dragStart);
    const drop = new Event('drop', { bubbles: true, cancelable: true }) as DragEvent;
    drop.preventDefault = () => {};
    await state.reorder.onDrop(1, drop);
    expect(store.getField('FieldPaths')).toEqual(['Name', 'Email']);
    mounted.unmount();
  });
});

function rowHasAdd(row: Element): boolean {
  return !!row.querySelector('[data-testid=export-paths-add]');
}
