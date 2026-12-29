// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Non-strict cascade: down writes ids; up is display-only (checked / half).
 */

import { h, nextTick } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import ChoyTree from './ChoyTree.vue';

const treeData = [
  {
    __id: 'root',
    __label: 'Root',
    __leafKnown: false,
    children: [
      { __id: 'a', __label: 'A', __leafKnown: true, children: [] },
      { __id: 'b', __label: 'B', __leafKnown: true, children: [] },
    ],
  },
];

describe('ChoyTree cascade selection', () => {
  test('checkStrictly=false: checking parent writes parent and descendants', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: false,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const rootRow = { key: 'root', data: treeData[0] };
    ss.onCheckboxChange(rootRow, true);
    await nextTick();
    const keys = ss.getCheckedKeys() as string[];
    expect(keys.sort()).toEqual(['a', 'b', 'root']);
    m.unmount();
  });

  test('checkStrictly=false: all children selected shows parent checked without writing parent id', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: false,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.setCheckedKeys(['a', 'b']);
    await nextTick();

    expect(ss.getCheckedKeys().sort()).toEqual(['a', 'b']);
    expect(ss.checkboxDisplayState(treeData[0])).toBe(true);
    expect(ss.getHalfCheckedKeys()).toEqual([]);
    m.unmount();
  });

  test('checkStrictly=false: partial children yields indeterminate parent', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: false,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.setCheckedKeys(['a']);
    await nextTick();

    expect(ss.checkboxDisplayState(treeData[0])).toBe('indeterminate');
    expect(ss.getHalfCheckedKeys()).toEqual(['root']);
    expect(ss.getCheckedKeys()).toEqual(['a']);
    m.unmount();
  });

  test('unchecking a display-only full parent clears descendants without inventing parent id', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: false,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.setCheckedKeys(['a', 'b']);
    expect(ss.checkboxDisplayState(treeData[0])).toBe(true);

    const rootRow = { key: 'root', data: treeData[0] };
    ss.onCheckboxChange(rootRow, false);
    await flushPromises();
    expect(ss.getCheckedKeys()).toEqual([]);
    expect(ss.checkboxDisplayState(treeData[0])).toBe(false);
    m.unmount();
  });

  test('checkStrictly=true does not cascade or derive parent state', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: true,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.onCheckboxChange({ key: 'root', data: treeData[0] }, true);
    expect(ss.getCheckedKeys()).toEqual(['root']);
    ss.setCheckedKeys(['a', 'b']);
    expect(ss.checkboxDisplayState(treeData[0])).toBe(false);
    expect(ss.getHalfCheckedKeys()).toEqual([]);
    m.unmount();
  });

  test('non-lazy: missing/empty children are leaves (no expand control)', async () => {
    const data = [
      { __id: 'leaf-missing', __label: 'Leaf missing children' },
      { __id: 'leaf-empty', __label: 'Leaf empty', children: [] },
      {
        __id: 'branch',
        __label: 'Branch',
        children: [{ __id: 'child', __label: 'Child', children: [] }],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        lazy: false,
        mode: 'select',
        props: { label: '__label', children: 'children', isLeaf: '__leafKnown' },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const rows = ss.visibleRows as Array<{ key: string; isLeaf: boolean }>;
    expect(rows.find(r => r.key === 'leaf-missing')?.isLeaf).toBe(true);
    expect(rows.find(r => r.key === 'leaf-empty')?.isLeaf).toBe(true);
    expect(rows.find(r => r.key === 'branch')?.isLeaf).toBe(false);
    expect(m.qa('.choy-tree__expand').length).toBe(1);
    const rowClass = String(m.q('.choy-tree__row')?.className || '');
    expect(rowClass).toContain('hover:bg-muted');
    ss.focusedKey = 'leaf-missing';
    await nextTick();
    expect(String(m.q('.choy-tree__row')?.className || '')).toContain('ring-1');
    m.unmount();
  });

  test('nav density distinguishes selected muted chrome from lighter hover', async () => {
    const data = [
      { __id: 'all', __label: 'All', __leafKnown: true, children: [] },
      {
        __id: 'root',
        __label: 'Root',
        children: [
          { __id: 'child-a', __label: 'Child A', children: [] },
          { __id: 'child-b', __label: 'Child B', children: [] },
        ],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        density: 'nav',
        selectedKey: 'all',
        defaultExpandAll: true,
        props: { label: '__label', children: 'children', isLeaf: '__leafKnown' },
      },
    });
    await nextTick();
    const tree = m.q('.choy-tree');
    expect(tree?.getAttribute('data-density')).toBe('nav');
    const selected = m.q('.choy-tree__row');
    const selectedClass = String(selected?.className || '');
    expect(selectedClass).toContain('bg-muted');
    expect(selectedClass).toContain('text-foreground');
    expect(selectedClass).toContain('hover:bg-muted');
    expect(selectedClass).not.toContain('bg-primary/10');
    expect(selectedClass).not.toContain('text-primary');
    expect(selectedClass).not.toContain('hover:bg-muted/50');
    expect(selectedClass).not.toContain('bg-sidebar-accent');
    expect(selectedClass).not.toContain('ring-1');
    const unselectedClass = String(
      m.q('[data-node-key="root"]')?.querySelector('.choy-tree__row')?.className || '',
    );
    expect(unselectedClass).toContain('hover:bg-muted/50');
    expect(unselectedClass).not.toContain('bg-muted font-medium');
    const ss = m.setupState() as { focusedKey: string };
    ss.focusedKey = 'all';
    await nextTick();
    expect(String(m.q('.choy-tree__row')?.className || '')).not.toContain('ring-1');
    expect((selected as HTMLElement | null)?.style.paddingInlineStart).toBe('8px');
    const childA = m.q('[data-node-key="child-a"]');
    const childB = m.q('[data-node-key="child-b"]');
    expect(childA?.querySelectorAll('.choy-tree__guide').length).toBe(1);
    expect(childB?.querySelectorAll('.choy-tree__guide').length).toBe(1);
    expect(String(childA?.querySelector('.choy-tree__guide')?.className || '')).toContain('choy-tree__guide--continue');
    expect(String(childA?.querySelector('.choy-tree__guide')?.className || '')).toContain('choy-tree__guide--elbow');
    expect(String(childB?.querySelector('.choy-tree__guide')?.className || '')).not.toContain('choy-tree__guide--continue');
    expect(String(childB?.querySelector('.choy-tree__guide')?.className || '')).toContain('choy-tree__guide--elbow');
    m.unmount();
  });

  test('expandOnClickNode expands on detail=1 and emits node-dblclick', async () => {
    const dblclicks: string[] = [];
    const data = [
      {
        __id: 'branch',
        __label: 'Branch',
        children: [{ __id: 'child', __label: 'Child', children: [] }],
      },
      { __id: 'leaf', __label: 'Leaf', children: [] },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        lazy: false,
        mode: 'select',
        expandOnClickNode: true,
        props: { label: '__label', children: 'children', isLeaf: '__leafKnown' },
      },
      on: {
        onNodeDblclick: (nodeData: { __id?: string }) => {
          dblclicks.push(String(nodeData?.__id || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const branch = (ss.visibleRows as Array<{ key: string; isLeaf: boolean; data: any }>).find(
      r => r.key === 'branch',
    );
    expect(branch).toBeTruthy();
    ss.onRowClick(branch, { detail: 1, target: null });
    await nextTick();
    expect(m.q('.choy-tree__expand')?.getAttribute('aria-expanded')).toBe('true');
    ss.onRowClick(branch, { detail: 2, target: null });
    await nextTick();
    expect(m.q('.choy-tree__expand')?.getAttribute('aria-expanded')).toBe('true');
    ss.onRowDblClick(branch, { detail: 2, target: null });
    await nextTick();
    expect(dblclicks).toEqual(['branch']);
    m.unmount();
  });

  test('lazy: missing children are expandable stubs, not leaves', async () => {
    const data = [{ __id: 'lazy-parent', __label: 'Lazy parent' }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        lazy: true,
        mode: 'select',
        props: { label: '__label', children: 'children', isLeaf: '__leafKnown' },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const rows = ss.visibleRows as Array<{ key: string; isLeaf: boolean }>;
    expect(rows.find(r => r.key === 'lazy-parent')?.isLeaf).toBe(false);
    expect(m.qa('.choy-tree__expand').length).toBe(1);
    m.unmount();
  });

  test('select mode highlights the clicked node', async () => {
    const data = [{ __id: 'leaf', __label: 'Leaf', children: [] }];
    const selected: string[] = [];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        selectedKey: null,
      },
      on: {
        'onUpdate:selectedKey': (key: string) => {
          selected.push(String(key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const leaf = (ss.visibleRows as Array<{ key: string; data: any }>).find(r => r.key === 'leaf');
    ss.onRowClick(leaf, { detail: 1, target: null });
    await nextTick();
    expect(selected).toEqual(['leaf']);
    m.unmount();
  });

  test('collapsing an ancestor hides a selected descendant and keeps selectedKey', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        selectedKey: 'a',
        defaultExpandAll: true,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    ss.toggleExpanded('root');
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root']);
    expect(m.q('.choy-tree__expand')?.getAttribute('aria-expanded')).toBe('false');
    expect(ss.selectedKey).toBe('a');
    expect(ss.focusedKey).toBe('root');
    ss.toggleExpanded('root');
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    expect(m.q('[data-node-key="a"]')?.getAttribute('aria-selected')).toBe('true');
    m.unmount();
  });

  test('ArrowLeft collapses a parent even when a descendant is selected', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        selectedKey: 'a',
        defaultExpandAll: true,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'root';
    ss.onTreeKeydown({ key: 'ArrowLeft', preventDefault() {} });
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root']);
    expect(ss.selectedKey).toBe('a');
    expect(ss.focusedKey).toBe('root');
    m.unmount();
  });

  test('changing selectedKey re-expands a collapsed ancestor path', async () => {
    const m = mountApp(ChoyTree as any, {
      reactiveProps: true,
      props: {
        data: treeData,
        mode: 'select',
        selectedKey: 'a',
        defaultExpandAll: true,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.toggleExpanded('root');
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root']);
    m.props.selectedKey = 'b';
    await nextTick();
    await flushPromises();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    expect(m.q('[data-node-key="b"]')?.getAttribute('aria-selected')).toBe('true');
    m.unmount();
  });

  test('selectedKey expands collapsed ancestors', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        selectedKey: 'a',
        defaultExpandAll: false,
      },
    });
    await nextTick();
    await flushPromises();
    const ss = m.setupState() as any;
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    m.unmount();
  });

  test('non-selectable parent click toggles expand and keeps the selected leaf', async () => {
    const selected: string[] = [];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        selectedKey: 'a',
        defaultExpandAll: true,
        isSelectable: (data: { __leafKnown?: boolean }) => data?.__leafKnown === true,
      },
      on: {
        'onUpdate:selectedKey': (key: string) => {
          selected.push(String(key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const root = (ss.visibleRows as Array<{ key: string; data: any }>).find(r => r.key === 'root');
    ss.onRowClick(root, { detail: 1, target: null });
    await nextTick();
    expect(selected).toEqual([]);
    expect(ss.selectedKey).toBe('a');
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root']);
    expect(m.q('[data-node-key="root"]')?.getAttribute('aria-selected')).toBeNull();
    ss.onRowClick(root, { detail: 1, target: null });
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    expect(m.q('[data-node-key="a"]')?.getAttribute('aria-selected')).toBe('true');
    m.unmount();
  });

  test('selectable parent still selects on click without toggling expand', async () => {
    const selected: string[] = [];
    const data = [
      {
        __id: 'root',
        __label: 'Root',
        children: [{ __id: 'child', __label: 'Child', children: [] }],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        selectedKey: null,
        defaultExpandAll: true,
      },
      on: {
        'onUpdate:selectedKey': (key: string) => {
          selected.push(String(key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const root = (ss.visibleRows as Array<{ key: string; data: any }>).find(r => r.key === 'root');
    ss.onRowClick(root, { detail: 1, target: null });
    await nextTick();
    expect(selected).toEqual(['root']);
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'child']);
    m.unmount();
  });

  test('props.selectable false marks a folder that Enter toggles instead of selecting', async () => {
    const selected: string[] = [];
    const data = [
      {
        __id: 'folder',
        __label: 'Folder',
        __selectable: false,
        children: [{ __id: 'leaf', __label: 'Leaf', __selectable: true, children: [] }],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        selectedKey: 'leaf',
        defaultExpandAll: true,
        props: {
          label: '__label',
          children: 'children',
          isLeaf: '__leafKnown',
          selectable: '__selectable',
        },
      },
      on: {
        'onUpdate:selectedKey': (key: string) => {
          selected.push(String(key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'Enter', preventDefault() {} });
    await nextTick();
    expect(selected).toEqual([]);
    expect(ss.selectedKey).toBe('leaf');
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['folder']);
    m.unmount();
  });

  test('keyboard arrows move focus and Enter selects', async () => {
    const selected: string[] = [];
    const data = [
      { __id: 'one', __label: 'One', children: [] },
      { __id: 'two', __label: 'Two', children: [] },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        selectedKey: 'one',
      },
      on: {
        'onUpdate:selectedKey': (key: string) => {
          selected.push(String(key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    expect(m.q('[data-node-key="one"]')?.getAttribute('tabindex')).toBe('0');
    expect(m.q('.choy-tree__expand')).toBeNull();
    ss.onTreeKeydown({ key: 'ArrowDown', preventDefault() {} });
    await nextTick();
    expect(ss.focusedKey).toBe('two');
    ss.onTreeKeydown({ key: 'Enter', preventDefault() {} });
    await nextTick();
    expect(selected).toEqual(['two']);
    m.unmount();
  });

  test('defaultExpandedKeys opens only the listed parents', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        defaultExpandAll: false,
        defaultExpandedKeys: ['root'],
      },
    });
    await nextTick();
    await flushPromises();
    const ss = m.setupState() as any;
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    m.unmount();
  });

  test('ArrowRight expands and ArrowLeft collapses a parent without a selected descendant', async () => {
    const data = [
      {
        __id: 'branch',
        __label: 'Branch',
        children: [{ __id: 'child', __label: 'Child', children: [] }],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data,
        mode: 'select',
        selectedKey: null,
        defaultExpandAll: false,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'branch';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['branch', 'child']);
    ss.onTreeKeydown({ key: 'ArrowLeft', preventDefault() {} });
    await nextTick();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['branch']);
    m.unmount();
  });

  test('Home/End/ArrowLeft and leafOnly keys cover keyboard and checked leaves', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        checkStrictly: false,
        defaultExpandAll: true,
        mode: 'check',
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.setCheckedKeys(['a', 'ghost']);
    expect(ss.getCheckedKeys(true).sort()).toEqual(['a', 'ghost']);
    ss.focusedKey = 'b';
    ss.onTreeKeydown({ key: 'Home', preventDefault() {} });
    await nextTick();
    expect(ss.focusedKey).toBe('root');
    ss.onTreeKeydown({ key: 'End', preventDefault() {} });
    await nextTick();
    expect(ss.focusedKey).toBe('b');
    ss.onTreeKeydown({ key: 'ArrowLeft', preventDefault() {} });
    await nextTick();
    expect(ss.focusedKey).toBe('root');
    ss.onTreeKeydown({ key: 'ArrowUp', preventDefault() {} });
    const focusRoot = ((ss.rootEl && (ss.rootEl.value || ss.rootEl)) ||
      m.q('[data-anchor="choy.tree"]')) as HTMLElement | null;
    ss.onTreeFocus({ target: focusRoot });
    if (focusRoot && typeof focusRoot.dispatchEvent === 'function') {
      const focusEvent = new Event('focus');
      Object.defineProperty(focusEvent, 'target', { configurable: true, value: focusRoot });
      focusRoot.dispatchEvent(focusEvent);
    }
    m.unmount();
  });

  test('empty data clears focusedKey', async () => {
    const m = mountApp(ChoyTree as any, {
      props: { data: treeData, mode: 'select', defaultExpandAll: true },
      reactiveProps: true,
    });
    await nextTick();
    (m.props as any).data = [];
    await nextTick();
    const ss = m.setupState() as any;
    expect(ss.focusedKey).toBe('');
    m.unmount();
  });

  test('checkbox click, expanded proxy, and ArrowRight move into an expanded child', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'check',
        checkStrictly: false,
        defaultExpandAll: true,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const row = (ss.visibleRows as Array<{ key: string; data: unknown }>).find((r) => r.key === 'root');
    ss.onCheckboxChange(row, true);
    await nextTick();
    const proxy = ss.toTreeNodeProxy({ key: 'root', data: treeData[0], level: 1 });
    expect(typeof proxy.expanded).toBe('boolean');
    proxy.expanded = false;
    proxy.expand();
    proxy.collapse();
    ss.focusedKey = 'root';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await nextTick();
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await nextTick();
    const treeRoot = ((ss.rootEl && (ss.rootEl.value || ss.rootEl)) ||
      m.q('[data-anchor="choy.tree"]')) as HTMLElement | null;
    ss.onTreeFocus({ target: treeRoot });
    ss.onTreeFocus({ target: document.createElement('div') });
    ss.onTreeKeydown({ key: ' ', preventDefault() {} });
    ss.setCheckedKeys(['root']);
    expect(Array.isArray(ss.getCheckedKeys(true))).toBe(true);
    expect(ss.rowElement('missing')).toBeNull();
    m.unmount();
  });

  test('lazy collapse proxy runs after a parent expands', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (_node: unknown, resolve: (rows: unknown[]) => void) => {
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    const proxy = ss.toTreeNodeProxy({ key: 'folder', data: lazyData[0], level: 1 });
    proxy.expand();
    proxy.expanded = false;
    expect(proxy.expanded).toBe(false);
    m.unmount();
  });

  test('lazy load proxy collapse and tree focus move onto the current row', async () => {
    const loadProxy: { current: { collapse?: () => void } | null } = { current: null };
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (node: { collapse?: () => void }, resolve: (rows: unknown[]) => void) => {
          loadProxy.current = node;
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    loadProxy.current?.collapse?.();
    const root = ((ss.rootEl && (ss.rootEl.value || ss.rootEl)) ||
      m.q('[data-anchor="choy.tree"]')) as HTMLElement | null;
    ss.onTreeFocus({ target: root });
    if (root && typeof root.dispatchEvent === 'function') {
      const focusEvent = new Event('focus');
      Object.defineProperty(focusEvent, 'target', { configurable: true, value: root });
      root.dispatchEvent(focusEvent);
    }
    await nextTick();
    expect(ss.focusedKey).toBeTruthy();
    m.unmount();
  });

  test('nested indeterminate children keep the parent half-checked', async () => {
    const nested = [
      {
        __id: 'root',
        __label: 'Root',
        children: [
          {
            __id: 'branch',
            __label: 'Branch',
            children: [
              { __id: 'a', __label: 'A', __leafKnown: true, children: [] },
              { __id: 'b', __label: 'B', __leafKnown: true, children: [] },
            ],
          },
          { __id: 'c', __label: 'C', __leafKnown: true, children: [] },
        ],
      },
    ];
    const m = mountApp(ChoyTree as any, {
      props: { data: nested, checkStrictly: false, defaultExpandAll: true, mode: 'check' },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.setCheckedKeys(['a', 'c']);
    await nextTick();
    expect(ss.checkboxDisplayState(nested[0])).toBe('indeterminate');
    m.unmount();
  });

  test('actions slot renders per node and does not change selection on click', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        defaultExpandAll: true,
        mode: 'select',
      },
      slots: {
        actions: ({ data }: any) => data?.__label,
      },
    });
    await nextTick();
    const actions = m.qa('[data-slot="tree-node-actions"]');
    expect(actions.length).toBeGreaterThan(0);
    expect(m.text()).toContain('Root');
    const ss = m.setupState() as any;
    const before = ss.selectedKey;
    (actions[0] as HTMLElement).dispatchEvent(new Event('click', { bubbles: true }));
    await nextTick();
    expect(ss.selectedKey).toBe(before);
    m.unmount();
  });

  test('getExpandedKeys and setExpandedKeys replace the open node set', async () => {
    const changed: string[][] = [];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        defaultExpandAll: true,
        mode: 'select',
      },
      on: {
        onExpandChange: (keys: string[]) => changed.push([...keys]),
      },
    });
    await nextTick();
    const ss = m.setupState() as {
      getExpandedKeys: () => string[];
      setExpandedKeys: (keys: string[]) => void;
      visibleRows: Array<{ key: string }>;
    };
    expect(ss.getExpandedKeys()).toEqual(['root', 'a', 'b']);
    expect(changed).toEqual([]);
    ss.setExpandedKeys(['root']);
    await nextTick();
    expect(ss.getExpandedKeys()).toEqual(['root']);
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root', 'a', 'b']);
    expect(changed[changed.length - 1]).toEqual(['root']);
    ss.setExpandedKeys([]);
    await nextTick();
    expect(ss.getExpandedKeys()).toEqual([]);
    expect(m.qa('[data-node-key]').map(node => node.getAttribute('data-node-key'))).toEqual(['root']);
    m.unmount();
  });

  test('collapsing a parent keeps a selected descendant hidden after expand keys echo back', async () => {
    const props: Record<string, unknown> = {
      data: treeData,
      mode: 'select',
      selectedKey: 'a',
      defaultExpandAll: true,
      defaultExpandedKeys: [],
    };
    const m = mountApp(ChoyTree as any, {
      reactiveProps: true,
      props,
      on: {
        onExpandChange: (keys: string[]) => {
          m.props.defaultExpandAll = false;
          m.props.defaultExpandedKeys = [...keys];
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as { visibleRows: Array<{ key: string }> };
    const rootItem = m.q('[data-node-key="root"]');
    const expand = rootItem?.querySelector('.choy-tree__expand') as HTMLElement | null;
    expect(expand).toBeTruthy();
    expand!.click();
    await nextTick();
    await flushPromises();
    expect((ss.visibleRows as Array<{ key: string }>).map(r => r.key)).toEqual(['root']);
    m.unmount();
  });

  test('lazy restore of expanded keys loads missing children', async () => {
    const loads: string[] = [];
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        defaultExpandAll: false,
        defaultExpandedKeys: ['folder'],
        load: (node: { data?: { __id?: string } }, resolve: (rows: unknown[]) => void) => {
          loads.push(String(node?.data?.__id || ''));
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await flushPromises();
    const ss = m.setupState() as { visibleRows: Array<{ key: string }> };
    expect(loads).toEqual(['folder']);
    expect(ss.visibleRows.map(r => r.key)).toEqual(['folder', 'child']);
    m.unmount();
  });

  test('lazy setExpandedKeys loads children even when the key is already expanded', async () => {
    const loads: string[] = [];
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        defaultExpandAll: false,
        load: (node: { data?: { __id?: string } }, resolve: (rows: unknown[]) => void) => {
          loads.push(String(node?.data?.__id || ''));
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await flushPromises();
    const ss = m.setupState() as {
      setExpandedKeys: (keys: string[]) => void;
      visibleRows: Array<{ key: string }>;
    };
    ss.setExpandedKeys(['folder']);
    await flushPromises();
    expect(loads).toEqual(['folder']);
    expect(ss.visibleRows.map(r => r.key)).toEqual(['folder', 'child']);
    m.unmount();
  });

  test('lazy proxy can expand a collapsed parent', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (_node: unknown, resolve: (rows: unknown[]) => void) => {
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const proxy = ss.toTreeNodeProxy({ key: 'folder', data: lazyData[0], level: 1 });
    proxy.expanded = true;
    expect(proxy.expanded).toBe(true);
    m.unmount();
  });

  test('lazy defaultExpandAll expands newly loaded parents', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        defaultExpandAll: true,
        load: (node: { data?: { __id?: string } }, resolve: (rows: unknown[]) => void) => {
          if (node?.data?.__id === 'folder') {
            resolve([{ __id: 'child', __label: 'Child', __leafKnown: false }]);
            return;
          }
          resolve([]);
        },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = m.setupState() as { visibleRows: Array<{ key: string }> };
    expect(ss.visibleRows.map(r => r.key)).toEqual(['folder', 'child']);
    m.unmount();
  });

  test('lazy load failure leaves the node retryable on the next expansion', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    let attempts = 0;
    const errors: string[] = [];
    const origError = ChoyMessage.error;
    ChoyMessage.error = ((msg: string) => {
      errors.push(String(msg || ''));
    }) as typeof ChoyMessage.error;
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (_node: unknown, resolve: (rows: unknown[]) => void) => {
          attempts += 1;
          if (attempts === 1) throw new Error('load failed');
          resolve([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    expect(attempts).toBe(1);
    expect(errors).toEqual(['Failed to load']);
    expect(ss.visibleRows.map((r: { key: string }) => r.key)).toEqual(['folder']);
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    expect(attempts).toBe(2);
    expect(ss.visibleRows.map((r: { key: string }) => r.key)).toEqual(['folder', 'child']);
    m.unmount();
    ChoyMessage.error = origError;
  });

  test('failed lazy load keeps focus on another row', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [
      { __id: 'a', __label: 'A', __leafKnown: false },
      { __id: 'b', __label: 'B', __leafKnown: true, children: [] },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (node: { data?: { __id?: string } }) => {
          if (node?.data?.__id === 'a') {
            return new Promise((_resolve, reject) => {
              rejectLoad = reject;
            });
          }
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'a';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    const other = m.q('[data-node-key="b"]') as HTMLElement | null;
    other?.focus();
    ss.focusedKey = 'b';
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(ss.focusedKey).toBe('b');
    expect(ss.getExpandedKeys()).not.toContain('a');
    m.unmount();
  });

  test('failed lazy load leaves focus on another row action', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [
      { __id: 'a', __label: 'A', __leafKnown: false },
      { __id: 'b', __label: 'B', __leafKnown: true, children: [] },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (node: { data?: { __id?: string } }) => {
          if (node?.data?.__id === 'a') {
            return new Promise((_resolve, reject) => {
              rejectLoad = reject;
            });
          }
        },
      },
      slots: {
        actions: ({ data }: any) =>
          h('button', { type: 'button', 'data-testid': `action-${data?.__id}` }, 'Rename'),
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'a';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    const action = m.q('[data-testid="action-b"]') as HTMLElement | null;
    expect(action).toBeTruthy();
    action?.focus();
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(document.activeElement).toBe(action);
    expect(ss.getExpandedKeys()).not.toContain('a');
    m.unmount();
  });

  test('failed lazy load does not stop expand-all on sibling branches', async () => {
    const lazyData = [
      { __id: 'a', __label: 'A', __leafKnown: false },
      { __id: 'b', __label: 'B', __leafKnown: false },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        defaultExpandAll: true,
        load: (node: { data?: { __id?: string } }, resolve: (rows: unknown[]) => void) => {
          if (node?.data?.__id === 'a') throw new Error('load failed');
          if (node?.data?.__id === 'b') {
            resolve([{ __id: 'b-child', __label: 'B child', __leafKnown: false }]);
            return;
          }
          resolve([{ __id: 'grand', __label: 'Grand', __leafKnown: true }]);
        },
      },
    });
    await flushPromises();
    await flushPromises();
    const ss = m.setupState() as { visibleRows: Array<{ key: string }>; getExpandedKeys: () => string[] };
    expect(ss.getExpandedKeys()).not.toContain('a');
    expect(ss.visibleRows.map(r => r.key)).toEqual(['a', 'b', 'b-child', 'grand']);
    m.unmount();
  });

  test('stale lazy load failure does not collapse a replacement node', async () => {
    let rejectFirst: ((error: Error) => void) | undefined;
    let loads = 0;
    const props: Record<string, unknown> = {
      data: [{ __id: 'folder', __label: 'Folder', __leafKnown: false }],
      mode: 'select',
      lazy: true,
      defaultExpandedKeys: ['folder'],
      load: () => {
        loads += 1;
        if (loads === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return new Promise(() => {});
      },
    };
    const m = mountApp(ChoyTree as any, { reactiveProps: true, props });
    await flushPromises();
    m.props.data = [{ __id: 'folder', __label: 'Folder next', __leafKnown: false }];
    await flushPromises();
    rejectFirst?.(new Error('stale load failed'));
    await flushPromises();
    const ss = m.setupState() as { getExpandedKeys: () => string[] };
    expect(ss.getExpandedKeys()).toContain('folder');
    m.unmount();
  });

  test('stale lazy load cleanup keeps the replacement load pending', async () => {
    let rejectFirst: ((error: Error) => void) | undefined;
    let loads = 0;
    const props: Record<string, unknown> = {
      data: [{ __id: 'folder', __label: 'Folder', __leafKnown: false }],
      mode: 'select',
      lazy: true,
      defaultExpandedKeys: ['folder'],
      load: () => {
        loads += 1;
        if (loads === 1) {
          return new Promise((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return new Promise(() => {});
      },
    };
    const m = mountApp(ChoyTree as any, { reactiveProps: true, props });
    await flushPromises();
    const next = [{ __id: 'folder', __label: 'Folder next', __leafKnown: false }];
    m.props.data = next;
    await flushPromises();
    await flushPromises();
    const ss = m.setupState() as {
      loadingChildKeys: Set<string>;
      getExpandedKeys: () => string[];
    };
    expect(loads).toBe(2);
    rejectFirst?.(new Error('stale load failed'));
    await flushPromises();
    expect(ss.getExpandedKeys()).toContain('folder');
    expect(ss.loadingChildKeys.has('folder')).toBe(true);
    expect(m.q('[data-node-key="folder"]')?.textContent || '').toContain('…');
    expect(loads).toBe(2);
    m.unmount();
  });

  test('overlapping lazy loads wait for the in-flight request', async () => {
    let release: ((rows: unknown[]) => void) | undefined;
    let loads = 0;
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (_node: unknown, resolve: (rows: unknown[]) => void) => {
          loads += 1;
          return new Promise(resolveWait => {
            release = (rows: unknown[]) => {
              resolve(rows);
              resolveWait(rows);
            };
          });
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    const proxy = ss.toTreeNodeProxy({ key: 'folder', data: lazyData[0], level: 1 });
    proxy.expand();
    proxy.expand();
    await flushPromises();
    expect(loads).toBe(1);
    release?.([{ __id: 'child', __label: 'Child', __leafKnown: true }]);
    await flushPromises();
    expect(ss.visibleRows.map((r: { key: string }) => r.key)).toEqual(['folder', 'child']);
    m.unmount();
  });

  test('lazy expand without a loader leaves the node empty', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.toTreeNodeProxy({ key: 'folder', data: lazyData[0], level: 1 }).expand();
    await flushPromises();
    expect(ss.visibleRows.map((r: { key: string }) => r.key)).toEqual(['folder']);
    m.unmount();
  });

  test('failed lazy load restores focus from focusedKey when DOM focus is idle', async () => {
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: () => {
          throw new Error('load failed');
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    (document.activeElement as HTMLElement | null)?.blur?.();
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    expect(ss.getExpandedKeys()).not.toContain('folder');
    expect(ss.focusedKey).toBe('folder');
    m.unmount();
  });

  test('failed lazy load keeps an idle focusedKey on another row', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [
      { __id: 'a', __label: 'A', __leafKnown: false },
      { __id: 'b', __label: 'B', __leafKnown: true, children: [] },
    ];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: () =>
          new Promise((_resolve, reject) => {
            rejectLoad = reject;
          }),
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'a';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    (document.activeElement as HTMLElement | null)?.blur?.();
    ss.focusedKey = 'b';
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(ss.focusedKey).toBe('b');
    expect(ss.getExpandedKeys()).not.toContain('a');
    m.unmount();
  });

  test('failed lazy load leaves focus outside the tree', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const outside = document.createElement('button');
    outside.setAttribute('data-testid', 'outside-tree');
    document.body.appendChild(outside);
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: () =>
          new Promise((_resolve, reject) => {
            rejectLoad = reject;
          }),
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    outside.focus();
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(document.activeElement).toBe(outside);
    outside.remove();
    m.unmount();
  });

  test('failed lazy load ignores a matching row in another tree', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const first = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: () =>
          new Promise((_resolve, reject) => {
            rejectLoad = reject;
          }),
      },
    });
    const second = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: (_node: unknown, resolve: (rows: unknown[]) => void) => resolve([]),
      },
    });
    await nextTick();
    const firstState = first.setupState() as any;
    firstState.focusedKey = 'folder';
    firstState.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    const secondFolder = second.q('[data-node-key="folder"]') as HTMLElement | null;
    secondFolder?.focus();
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(document.activeElement).toBe(secondFolder);
    expect(firstState.focusIsInSubtree('folder')).toBe(false);
    first.unmount();
    second.unmount();
  });

  test('failed lazy load leaves focus on the tree root', async () => {
    let rejectLoad: ((error: Error) => void) | undefined;
    const lazyData = [{ __id: 'folder', __label: 'Folder', __leafKnown: false }];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: lazyData,
        mode: 'select',
        lazy: true,
        load: () =>
          new Promise((_resolve, reject) => {
            rejectLoad = reject;
          }),
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'folder';
    ss.onTreeKeydown({ key: 'ArrowRight', preventDefault() {} });
    await flushPromises();
    const root = m.q('.choy-tree') as HTMLElement | null;
    root?.focus();
    rejectLoad?.(new Error('load failed'));
    await flushPromises();
    expect(document.activeElement).toBe(root);
    expect(ss.rowKeyOfNode(root)).toBe('');
    const folder = m.q('[data-node-key="folder"]') as HTMLElement | null;
    expect(ss.rowKeyOfNode(folder)).toBe('folder');
    expect(ss.focusIsInSubtree('folder')).toBe(false);
    const ownedFolder = ss.rowElement('folder') as HTMLElement | null;
    (document as any).activeElement = ownedFolder;
    expect(ss.focusIsInSubtree('folder')).toBe(true);
    m.unmount();
  });

  test('focusIsInSubtree treats a focused descendant as inside the parent', async () => {
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        defaultExpandAll: true,
      },
    });
    await flushPromises();
    const ss = m.setupState() as any;
    const child = ss.rowElement('a') as HTMLElement | null;
    expect(child).toBeTruthy();
    (document as any).activeElement = child;
    expect(ss.focusIsInSubtree('root')).toBe(true);
    expect(ss.focusIsInSubtree('a')).toBe(true);
    expect(ss.focusIsInSubtree('b')).toBe(false);
    (document as any).activeElement = ss.rootEl;
    expect(ss.focusIsInSubtree('a')).toBe(false);
    expect(ss.focusIsInSubtree('root')).toBe(false);
    m.unmount();
  });

  test('action-slot Enter does not activate the tree row', async () => {
    const selected: string[] = [];
    const m = mountApp(ChoyTree as any, {
      props: {
        data: treeData,
        mode: 'select',
        defaultExpandAll: true,
      },
      slots: {
        actions: () => h('button', { type: 'button', 'data-testid': 'tree-action' }, 'Rename'),
      },
      on: {
        onSelect: (_data: unknown, proxy: { key?: string }) => {
          selected.push(String(proxy?.key || ''));
        },
      },
    });
    await nextTick();
    const ss = m.setupState() as any;
    ss.focusedKey = 'a';
    const button = m.q('[data-testid="tree-action"]') as HTMLButtonElement | null;
    expect(button).toBeTruthy();
    ss.onTreeKeydown({
      key: 'Enter',
      preventDefault() {},
      target: button,
    });
    ss.onTreeKeydown({
      key: ' ',
      preventDefault() {},
      target: button,
    });
    button?.dispatchEvent(new Event('click', { bubbles: true }));
    await nextTick();
    expect(selected).toEqual([]);
    m.unmount();
  });
});

