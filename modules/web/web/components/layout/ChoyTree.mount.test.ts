// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

/**
 * Non-strict cascade: down writes ids; up is display-only (checked / half).
 */

import { nextTick } from 'vue';
import { flushPromises, mountApp } from '@/web/web/__tests__/mountApp';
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

  test('nav density uses light muted chrome without a persistent focus ring', async () => {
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
    expect(selectedClass).toContain('hover:bg-muted/60');
    expect(selectedClass).toContain('bg-muted/70');
    expect(selectedClass).not.toContain('bg-sidebar-accent');
    expect(selectedClass).not.toContain('ring-1');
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
});
