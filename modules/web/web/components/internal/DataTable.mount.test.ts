// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';

import { flushPromises, fnRecorder, mountApp } from '@/web/web/__tests__/mountApp';
import { LIST_HANDLE_API_KEY } from '@/web/web/composables/useListHandleReorder';
import DataTable from './DataTable.vue';
import type { DataTableColumnDef } from './dataTableFeatures';

type Row = { Id: string; Name: string };

function mockHandleApi(opts?: { enabled?: boolean; dragging?: number | null; over?: number | null }) {
  return {
    enabled: ref(opts?.enabled ?? true),
    draggingIndex: ref<number | null>(opts?.dragging ?? null),
    overIndex: ref<number | null>(opts?.over ?? null),
    onDragStart: fnRecorder(),
    onDragOver: fnRecorder(),
    onDrop: fnRecorder(async () => undefined),
    onDragEnd: fnRecorder(),
  };
}

const columns: DataTableColumnDef<Row, unknown>[] = [
  { accessorKey: 'Name', header: 'Name', cell: (ctx) => String(ctx.getValue() ?? '') },
];

const rows: Row[] = [
  { Id: '1', Name: 'alpha' },
  { Id: '2', Name: 'beta' },
];

describe('DataTable chrome', () => {
  test('scroll-parent height helpers remasure while preserving scrollTop wiring', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      setScrollParentLastHeight?: (height: number) => void;
      remasureScrollParent?: () => void;
      scrollParentLastHeight?: number;
    };
    expect(typeof ss.setScrollParentLastHeight).toBe('function');
    expect(typeof ss.remasureScrollParent).toBe('function');
    ss.setScrollParentLastHeight?.(240);
    expect(ss.scrollParentLastHeight).toBe(240);
    ss.remasureScrollParent?.();
    mounted.unmount();
  });

  test('widthSpec capped produces minmax px tracks and keeps hard columns fixed', async () => {
    const mixed: DataTableColumnDef<Row, unknown>[] = [
      {
        id: 'sel',
        header: '',
        size: 36,
        cell: () => '',
      },
      {
        accessorKey: 'Name',
        header: 'Name',
        size: 140,
        minSize: 140,
        maxSize: 350,
        meta: { widthSpec: { type: 'capped', max: 350 } },
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
      {
        id: 'Qty',
        header: 'Qty',
        size: 80,
        cell: () => '1',
      },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: mixed,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as { gridTemplate?: string; tableMinWidth?: number };
    expect(ss.gridTemplate).toBe('36px minmax(140px, 350px) 80px');
    expect(ss.tableMinWidth).toBe(256);
    mounted.unmount();
  });

  test('column meta.align end applies justify-end on header and body cells', async () => {
    const numericColumns: DataTableColumnDef<Row, unknown>[] = [
      {
        accessorKey: 'Name',
        header: 'Amount',
        cell: (ctx) => String(ctx.getValue() ?? ''),
        meta: { align: 'end' },
      },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: numericColumns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const header = mounted.q('[role=columnheader]');
    expect(header?.className || '').toContain('justify-end');
    const headerBtn = header?.querySelector('button');
    expect(headerBtn?.className || '').toContain('justify-end');
    const cells = mounted.qa('[role=gridcell]');
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.every((el) => (el.className || '').includes('justify-end'))).toBe(true);
    mounted.unmount();
  });

  test('meta.headerInteractive renders header in a div instead of a sort button', async () => {
    const interactiveColumns: DataTableColumnDef<Row, unknown>[] = [
      {
        accessorKey: 'Name',
        header: () => 'Map Name',
        cell: (ctx) => String(ctx.getValue() ?? ''),
        enableSorting: false,
        meta: { headerInteractive: true },
      },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: interactiveColumns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        enableSorting: false,
      },
    });
    await flushPromises();
    const header = mounted.q('[role=columnheader]');
    expect(header?.querySelector('[data-interactive-header]')).not.toBeNull();
    expect(header?.querySelector('button')).toBeNull();
    expect(mounted.text()).toContain('Map Name');
    mounted.unmount();
  });

  test('selected rows expose data-state and keep dense header/body classes', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: true,
        rowSelection: ['1'],
      },
    });
    await flushPromises();
    const bodyRows = mounted.qa('[data-index]');
    expect(bodyRows.length).toBe(2);
    const selected = bodyRows.filter((el) => el.getAttribute('data-state') === 'selected');
    expect(selected.length).toBe(1);
    expect(selected[0]?.getAttribute('aria-selected')).toBe('true');
    expect(selected[0]?.className || '').toContain('bg-muted');
    expect(selected[0]?.className || '').toContain('min-h-list-row');
    const header = mounted.q('.choy-data-table__header');
    expect(header?.className || '').toContain('text-sm');
    expect(header?.className || '').not.toContain('text-xs');
    mounted.unmount();
  });

  test('host-controlled rowSelection paints selected chrome without built-in select column', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        rowSelection: ['2'],
      },
    });
    await flushPromises();
    const bodyRows = mounted.qa('[data-index]');
    const selected = bodyRows.filter((el) => el.getAttribute('data-state') === 'selected');
    expect(selected.length).toBe(1);
    expect(selected[0]?.getAttribute('data-index')).toBe('1');
    expect(selected[0]?.getAttribute('aria-selected')).toBe('true');
    expect(selected[0]?.className || '').toContain('bg-muted');
    mounted.unmount();
  });

  test('select column cell click toggles selection without emitting row-click', async () => {
    const onRowClick = fnRecorder();
    const onUpdateRowSelection = fnRecorder();
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: true,
        rowSelection: [],
      },
      on: {
        onRowClick,
        'onUpdate:rowSelection': onUpdateRowSelection,
      },
    });
    await flushPromises();
    const selectCell = mounted.qa('[role=gridcell]').find((el) => el.getAttribute('data-no-row-click') != null);
    expect(selectCell).toBeTruthy();
    (selectCell as HTMLElement).click();
    await flushPromises();
    expect(onUpdateRowSelection.calls.length).toBeGreaterThan(0);
    const selCalls = onUpdateRowSelection.calls;
    const next = selCalls[selCalls.length - 1]?.[0] as unknown[];
    expect(Array.isArray(next) && next.length > 0).toBe(true);
    expect(onRowClick.calls.length).toBe(0);
    mounted.unmount();
  });

  test('highlightColumnOnHover marks matching header and body cells', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        highlightColumnOnHover: true,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as {
      setHoveredColumn?: (id: string) => void;
      clearHoveredColumn?: () => void;
    };
    expect(typeof state.setHoveredColumn).toBe('function');
    state.setHoveredColumn!('Name');
    await flushPromises();
    const hovered = mounted.qa('[data-col-hover]');
    expect(hovered.length).toBe(3); // 1 header + 2 body cells
    expect(hovered.every((el) => (el.className || '').includes('bg-muted/40'))).toBe(true);
    state.clearHoveredColumn!();
    await flushPromises();
    expect(mounted.qa('[data-col-hover]').length).toBe(0);
    mounted.unmount();
  });

  test('highlightColumnOnHover=false ignores column hover updates', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        highlightColumnOnHover: false,
      },
    });
    await flushPromises();
    const state = mounted.setupState() as { setHoveredColumn?: (id: string) => void };
    state.setHoveredColumn!('Name');
    await flushPromises();
    expect(mounted.qa('[data-col-hover]').length).toBe(0);
    mounted.unmount();
  });

  test('group and more rows render a single full-width group cell', async () => {
    type GroupRow = {
      kind: 'group' | 'more' | 'record';
      key: string;
      label?: string;
      count?: number;
      remain?: number;
      Name?: string;
    };
    const groupColumns: DataTableColumnDef<GroupRow, unknown>[] = [
      {
        id: '__index__',
        header: '#',
        cell: () => '1',
        size: 40,
      },
      {
        id: '__group_label',
        header: '',
        cell: (ctx) => {
          const row = ctx.row.original;
          if (row.kind === 'group') return `${row.label} (${row.count ?? 0})`;
          if (row.kind === 'more') return `more:${row.remain ?? 0}`;
          return '';
        },
        size: 200,
      },
      {
        accessorKey: 'Name',
        header: 'Name',
        cell: (ctx) => String(ctx.getValue() ?? ''),
        size: 120,
      },
    ];
    const groupRows: GroupRow[] = [
      { kind: 'group', key: 'g1', label: 'Available', count: 3 },
      { kind: 'more', key: 'm1', remain: 2 },
      { kind: 'record', key: 'r1', Name: 'alpha' },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: groupColumns,
        data: groupRows,
        height: 200,
        virtualize: false,
        enableRowSelection: false,
        rowId: (row: GroupRow) => row.key,
      },
    });
    await flushPromises();
    const groupEl = mounted.q('[data-row-kind=group]');
    const moreEl = mounted.q('[data-row-kind=more]');
    const recordEl = mounted.q('[data-row-kind=record]');
    expect(groupEl).toBeTruthy();
    expect(moreEl).toBeTruthy();
    expect(recordEl).toBeTruthy();
    expect(groupEl!.querySelector('[data-slot=group-row]')).toBeTruthy();
    expect(moreEl!.querySelector('[data-slot=group-row]')).toBeTruthy();
    expect(recordEl!.querySelector('[data-slot=group-row]')).toBeFalsy();
    expect(groupEl!.textContent || '').toContain('Available');
    expect(groupEl!.textContent || '').toContain('(3)');
    expect(groupEl!.textContent || '').not.toContain('alpha');
    expect(moreEl!.textContent || '').toContain('more:2');
    expect(recordEl!.textContent || '').toContain('alpha');
    // Group row is one cell spanning the grid; record row keeps per-column cells.
    expect(groupEl!.querySelectorAll('[role=gridcell]').length).toBe(1);
    expect(recordEl!.querySelectorAll('[role=gridcell]').length).toBe(3);
    mounted.unmount();
  });

  test('sorted column header shows a chevron icon instead of text arrows', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        enableSorting: true,
        sortingMode: 'client',
      },
    });
    await flushPromises();
    // Unsorted: no active chevron; neutral ↕ stays opacity-0 until hover/focus.
    expect(mounted.qa('[data-lucide=ChevronUp]').length).toBe(0);
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBe(0);
    const state = mounted.setupState() as { onHeaderClick?: (id: string, canSort: boolean) => void };
    expect(typeof state.onHeaderClick).toBe('function');
    state.onHeaderClick!('Name', true);
    await flushPromises();
    const chevrons =
      mounted.qa('[data-lucide=ChevronUp]').length + mounted.qa('[data-lucide=ChevronDown]').length;
    expect(chevrons).toBeGreaterThan(0);
    expect(mounted.text()).not.toContain('↑');
    expect(mounted.text()).not.toContain('↓');
    mounted.unmount();
  });

  test('controlled sorting prop mirrors active header chevron', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        enableSorting: true,
        sortingMode: 'server',
        sorting: [{ id: 'Name', desc: true }],
      },
      reactiveProps: true,
    });
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBeGreaterThan(0);

    // Prop update path: switch to asc and assert the watcher rewrites local sorting.
    mounted.props.sorting = [{ id: 'Name', desc: false }];
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronUp]').length).toBeGreaterThan(0);

    // Clearing controlled sorting resets the header.
    mounted.props.sorting = undefined;
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronUp]').length).toBe(0);
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBe(0);
    mounted.unmount();
  });

  test('controlled sorting restores when sorted column returns', async () => {
    const amountCol: DataTableColumnDef<Row, unknown> = {
      accessorKey: 'Name',
      id: 'Name',
      header: 'Name',
      cell: (ctx) => String(ctx.getValue() ?? ''),
      enableSorting: true,
    };
    const otherCol: DataTableColumnDef<Row, unknown> = {
      accessorKey: 'Id',
      id: 'Id',
      header: 'Id',
      cell: (ctx) => String(ctx.getValue() ?? ''),
      enableSorting: true,
    };
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: [amountCol],
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        enableSorting: true,
        sortingMode: 'server',
        sorting: [{ id: 'Name', desc: true }],
      },
      reactiveProps: true,
    });
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBeGreaterThan(0);

    mounted.props.columns = [otherCol];
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBe(0);

    mounted.props.columns = [amountCol];
    await flushPromises();
    expect(mounted.qa('[data-lucide=ChevronDown]').length).toBeGreaterThan(0);
    mounted.unmount();
  });

  test('handle reorder helpers skip without api / when disabled / for group rows', async () => {
    const noApi = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const noApiState = noApi.setupState() as {
      handleReorderActive?: () => boolean;
      handleRowClass?: (item: { index: number; row?: unknown }) => string | undefined;
      onHandleRowDragOver?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      onHandleRowDrop?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
    };
    expect(noApiState.handleReorderActive?.()).toBe(false);
    expect(noApiState.handleRowClass?.({ index: 0 })).toBeUndefined();
    const idleEvent = { preventDefault: fnRecorder() } as unknown as DragEvent;
    noApiState.onHandleRowDragOver?.({ index: 0 }, idleEvent);
    noApiState.onHandleRowDrop?.({ index: 0 }, idleEvent);
    noApi.unmount();

    const handleApi = mockHandleApi({ enabled: false, dragging: 0, over: 1 });
    const disabled = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
      provide: { [LIST_HANDLE_API_KEY]: handleApi },
    });
    await flushPromises();
    const disabledState = disabled.setupState() as {
      handleReorderActive?: () => boolean;
      handleRowClass?: (item: { index: number; row?: unknown }) => string | undefined;
      onHandleRowDragOver?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      onHandleRowDrop?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
    };
    expect(disabledState.handleReorderActive?.()).toBe(false);
    expect(disabledState.handleRowClass?.({ index: 1 })).toBeUndefined();
    disabledState.onHandleRowDragOver?.({ index: 1 }, idleEvent);
    disabledState.onHandleRowDrop?.({ index: 1 }, idleEvent);
    expect(handleApi.onDragOver.calls.length).toBe(0);
    expect(handleApi.onDrop.calls.length).toBe(0);
    disabled.unmount();

    const activeApi = mockHandleApi({ enabled: true, dragging: 0, over: 1 });
    const withGroups = mountApp(DataTable as any, {
      props: {
        columns,
        data: [
          { kind: 'group', key: 'g1', label: 'G', count: 1 },
          { Id: '1', Name: 'alpha' },
        ],
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        rowId: (row: { key?: string; Id?: string }) => row.key || row.Id || '',
      },
      provide: { [LIST_HANDLE_API_KEY]: activeApi },
    });
    await flushPromises();
    const groupState = withGroups.setupState() as {
      handleRowClass?: (item: { index: number; row?: unknown }) => string | undefined;
      onHandleRowDragOver?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      onHandleRowDrop?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      rows?: Array<{ original?: unknown }>;
    };
    const groupRow = groupState.rows?.[0];
    expect(groupState.handleRowClass?.({ index: 0, row: groupRow })).toBeUndefined();
    groupState.onHandleRowDragOver?.({ index: 0, row: groupRow }, idleEvent);
    groupState.onHandleRowDrop?.({ index: 0, row: groupRow }, idleEvent);
    expect(activeApi.onDragOver.calls.length).toBe(0);
    expect(activeApi.onDrop.calls.length).toBe(0);
    withGroups.unmount();
  });

  test('handle reorder helpers paint drag chrome and forward dragover/drop', async () => {
    const handleApi = mockHandleApi({ enabled: true, dragging: 0, over: 1 });
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
      provide: { [LIST_HANDLE_API_KEY]: handleApi },
    });
    await flushPromises();
    const state = mounted.setupState() as {
      handleReorderActive?: () => boolean;
      handleRowClass?: (item: { index: number; row?: unknown }) => string | undefined;
      onHandleRowDragOver?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      onHandleRowDrop?: (item: { index: number; row?: unknown }, event: DragEvent) => void;
      rows?: unknown[];
    };
    expect(state.handleReorderActive?.()).toBe(true);
    expect(state.handleRowClass?.({ index: 0, row: state.rows?.[0] })).toBe('opacity-60');
    expect(state.handleRowClass?.({ index: 1, row: state.rows?.[1] })).toBe(
      'bg-accent/40 ring-1 ring-inset ring-primary/30'
    );
    expect(state.handleRowClass?.({ index: 2, row: state.rows?.[0] })).toBeUndefined();

    handleApi.draggingIndex.value = null;
    expect(state.handleRowClass?.({ index: 1, row: state.rows?.[1] })).toBeUndefined();
    handleApi.draggingIndex.value = 0;
    handleApi.overIndex.value = 0;
    expect(state.handleRowClass?.({ index: 0, row: state.rows?.[0] })).toBe('opacity-60');

    const event = { preventDefault: fnRecorder() } as unknown as DragEvent;
    state.onHandleRowDragOver?.({ index: 1, row: state.rows?.[1] }, event);
    expect(handleApi.onDragOver.calls.length).toBe(1);
    expect(handleApi.onDragOver.calls[0]?.[0]).toBe(1);
    expect(handleApi.onDragOver.calls[0]?.[1]).toBe(event);

    state.onHandleRowDrop?.({ index: 1, row: state.rows?.[1] }, event);
    expect(handleApi.onDrop.calls.length).toBe(1);
    expect(handleApi.onDrop.calls[0]?.[0]).toBe(1);
    expect(handleApi.onDrop.calls[0]?.[1]).toBe(event);

    // DOM path: row dragover/drop also forward into handleApi.
    const bodyRows = mounted.qa('[data-index]');
    expect(bodyRows.length).toBe(2);
    bodyRows[1]!.dispatchEvent(new Event('dragover', { bubbles: true }));
    bodyRows[1]!.dispatchEvent(new Event('drop', { bubbles: true }));
    expect(handleApi.onDragOver.calls.length).toBeGreaterThan(1);
    expect(handleApi.onDrop.calls.length).toBeGreaterThan(1);
    mounted.unmount();
  });
});

describe('DataTable virtualize', () => {
  test('virtualize=false renders every row in document flow', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const bodyRows = mounted.qa('[data-index]');
    expect(bodyRows.length).toBe(2);
    expect((bodyRows[0]?.getAttribute('class') || '').includes('absolute')).toBe(false);
    expect(mounted.text().includes('alpha')).toBe(true);
    expect(mounted.text().includes('beta')).toBe(true);
    mounted.unmount();
  });

  test('non-virtualized scrollToRow uses measured row offsets', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: rows,
        height: 120,
        virtualize: false,
        estimateSize: 40,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const body = mounted.q('.choy-data-table__body') as HTMLElement | null;
    const row = mounted.qa('[data-index]')[1] as HTMLElement | undefined;
    expect(body).toBeTruthy();
    expect(row).toBeTruthy();
    Object.defineProperty(row, 'offsetTop', { configurable: true, value: 80 });
    Object.defineProperty(row, 'offsetHeight', { configurable: true, value: 40 });
    Object.defineProperty(body, 'clientHeight', { configurable: true, value: 100 });
    mounted.root?.scrollToRow?.(1, 'start');
    expect(body!.scrollTop).toBe(80);
    mounted.root?.scrollToRow?.(1, 'center');
    expect(body!.scrollTop).toBe(50);
    mounted.root?.scrollToRow?.(1, 'end');
    expect(body!.scrollTop).toBe(20);
    mounted.root?.scrollToRow?.(99, 'start');
    mounted.setupState()?.measureRowElement?.(mounted.qa('[data-index]')[0] || null);
    mounted.setupState()?.measureRowElement?.(null);
    expect(mounted.qa('[data-index]').length).toBe(2);
    mounted.unmount();
  });

  test('object-form h-full class skips fixed root height', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        class: { 'h-full': true, 'min-h-0': true },
        columns,
        data: rows,
        height: 280,
        virtualize: false,
        enableRowSelection: false,
      },
    });
    await flushPromises();
    const root = mounted.q('.choy-data-table') as HTMLElement | null;
    expect(root).toBeTruthy();
    expect((root!.style?.height || '').trim()).toBe('');
    expect((root!.getAttribute('class') || '').split(/\s+/)).toContain('h-full');
    mounted.unmount();
  });

  test('empty non-virtual table shows rows after data arrives', async () => {
    const mounted = mountApp(DataTable as any, {
      props: {
        columns,
        data: [],
        height: 120,
        virtualize: false,
        enableRowSelection: false,
      },
      reactiveProps: true,
    });
    await flushPromises();
    expect(mounted.qa('[data-index]').length).toBe(0);
    mounted.props.data = rows;
    mounted.props.estimateSize = 40;
    await flushPromises();
    expect(mounted.qa('[data-index]').length).toBe(2);
    expect(mounted.text().includes('alpha')).toBe(true);
    mounted.root?.scrollToRow?.(-1);
    mounted.root?.scrollToRow?.(Number.NaN);
    mounted.unmount();
  });

  test('column resize pointer drag emits start/move/end and cleans up on blur', async () => {
    const resizableColumns: DataTableColumnDef<Row, unknown>[] = [
      {
        id: 'Name',
        accessorKey: 'Name',
        header: 'Name',
        size: 160,
        minSize: 140,
        meta: { resizable: true, widthSpec: { type: 'capped', max: 350 } },
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
      {
        id: 'Id',
        accessorKey: 'Id',
        header: 'Id',
        size: 80,
        meta: { resizable: false },
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
    ];
    const onStart = fnRecorder();
    const onMove = fnRecorder();
    const onEnd = fnRecorder();
    const onReset = fnRecorder();
    const onResetAll = fnRecorder();
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: resizableColumns,
        data: rows,
        height: 160,
        virtualize: false,
        enableRowSelection: false,
        enableColumnResize: true,
        showResetColumnWidths: true,
      },
      on: {
        onColumnResizeStart: onStart,
        onColumnResize: onMove,
        onColumnResizeEnd: onEnd,
        onColumnResizeReset: onReset,
        onResetColumnWidths: onResetAll,
      },
    });
    await flushPromises();

    const ss = mounted.setupState() as {
      canResizeColumn?: (col: {
        columnDef?: { meta?: unknown };
        id?: string;
        getSize?: () => number;
      }) => boolean;
      onColumnResizePointerDown?: (event: any, column: any) => void;
      onColumnResizePointerMove?: (event: any) => void;
      onColumnResizePointerUp?: (event: any) => void;
      onColumnResizeWindowBlur?: () => void;
      onColumnResizeReset?: (columnId: string) => void;
    };
    expect(ss.canResizeColumn?.({ columnDef: { meta: { resizable: true } } })).toBe(true);
    expect(ss.canResizeColumn?.({ columnDef: { meta: { selectColumn: true } } })).toBe(false);
    expect(ss.canResizeColumn?.({ columnDef: { meta: { resizable: false } } })).toBe(false);

    const handle = mounted.q('[data-testid=choy-data-table-col-resize]') as HTMLElement | null;
    expect(handle).toBeTruthy();
    const headerCell = handle!.closest('[role=columnheader]') as HTMLElement;
    Object.defineProperty(headerCell, 'getBoundingClientRect', {
      configurable: true,
      value: () => ({
        width: 180,
        height: 32,
        top: 0,
        left: 0,
        right: 180,
        bottom: 32,
        x: 0,
        y: 0,
        toJSON() {},
      }),
    });

    const column = {
      id: 'Name',
      getSize: () => 160,
      columnDef: { meta: { resizable: true } },
    };
    const pointerDown = (pointerId: number, clientX: number) =>
      ss.onColumnResizePointerDown?.(
        {
          clientX,
          pointerId,
          currentTarget: handle,
          preventDefault() {},
          stopPropagation() {},
        },
        column,
      );

    pointerDown(7, 200);
    expect(onStart.calls.length).toBe(1);

    // getComputedStyle throw keeps LTR axisSign.
    const realGcs = globalThis.getComputedStyle;
    (globalThis as any).getComputedStyle = () => {
      throw new Error('style unavailable');
    };
    try {
      pointerDown(71, 200);
      expect(onStart.calls.length).toBe(2);
      ss.onColumnResizePointerUp?.({ clientX: 200, pointerId: 71 });
    } finally {
      (globalThis as any).getComputedStyle = realGcs;
    }

    // Re-entry while a drag is active should replace the stuck state.
    pointerDown(8, 200);
    expect(onStart.calls.length).toBe(3);

    ss.onColumnResizePointerMove?.({ clientX: 260, pointerId: 8 });
    expect(onMove.calls.length).toBeGreaterThan(0);

    ss.onColumnResizePointerUp?.({ clientX: 280, pointerId: 8 });
    expect(onEnd.calls.length).toBeGreaterThan(0);

    // Blur ends an in-flight drag.
    pointerDown(9, 200);
    ss.onColumnResizeWindowBlur?.();
    expect(onEnd.calls.length).toBeGreaterThan(1);

    ss.onColumnResizeReset?.('Name');
    expect(onReset.calls.length).toBe(1);

    const resetBtn = mounted.q(
      '[data-testid=choy-data-table-reset-column-widths]',
    ) as HTMLElement | null;
    expect(resetBtn).toBeTruthy();
    resetBtn!.click();
    expect(onResetAll.calls.length).toBe(1);

    // Unmount mid-drag clears listeners via endColumnResizeDrag.
    pointerDown(10, 200);
    mounted.unmount();
  });

  test('trackWidthMode fit-max pins table track width from capped max', async () => {
    const cols: DataTableColumnDef<Row, unknown>[] = [
      {
        accessorKey: 'Name',
        header: 'Name',
        size: 140,
        minSize: 140,
        maxSize: 350,
        meta: { widthSpec: { type: 'capped', max: 350 } },
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: cols,
        data: rows,
        height: 120,
        virtualize: false,
        enableRowSelection: false,
        trackWidthMode: 'fit-max',
      },
    });
    await flushPromises();
    const ss = mounted.setupState() as {
      tableTrackWidthPx?: number | null;
      tableTrackStyle?: Record<string, string>;
    };
    expect(ss.tableTrackWidthPx).toBe(350);
    expect(ss.tableTrackStyle?.width).toBe('350px');
    mounted.unmount();
  });

  test('RTL resize inverts pointer axis sign', async () => {
    const prevDir = document.documentElement.dir;
    document.documentElement.dir = 'rtl';
    try {
      const cols: DataTableColumnDef<Row, unknown>[] = [
        {
          id: 'Name',
          accessorKey: 'Name',
          header: 'Name',
          size: 160,
          meta: { resizable: true },
          cell: (ctx) => String(ctx.getValue() ?? ''),
        },
      ];
      const onEnd = fnRecorder();
      const mounted = mountApp(DataTable as any, {
        props: {
          columns: cols,
          data: rows,
          height: 120,
          virtualize: false,
          enableRowSelection: false,
          enableColumnResize: true,
        },
        on: { onColumnResizeEnd: onEnd },
      });
      await flushPromises();
      const ss = mounted.setupState() as {
        onColumnResizePointerDown?: (event: any, column: any) => void;
        onColumnResizePointerUp?: (event: any) => void;
      };
      const handle = mounted.q('[data-testid=choy-data-table-col-resize]') as HTMLElement;
      expect(handle).toBeTruthy();
      const headerCell = handle.closest('[role=columnheader]') as HTMLElement;
      Object.defineProperty(headerCell, 'getBoundingClientRect', {
        configurable: true,
        value: () => ({
          width: 160,
          height: 32,
          top: 0,
          left: 0,
          right: 160,
          bottom: 32,
          x: 0,
          y: 0,
          toJSON() {},
        }),
      });
      ss.onColumnResizePointerDown?.(
        {
          clientX: 100,
          pointerId: 1,
          currentTarget: handle,
          preventDefault() {},
          stopPropagation() {},
        },
        { id: 'Name', getSize: () => 160, columnDef: { meta: { resizable: true } } },
      );
      ss.onColumnResizePointerUp?.({ clientX: 80, pointerId: 1 });
      expect(onEnd.calls.length).toBe(1);
      const payload = onEnd.calls[0]?.[0] as { width?: number };
      // RTL: moving left (clientX decreases) grows the column.
      expect(Number(payload?.width)).toBeGreaterThan(160);
      mounted.unmount();
    } finally {
      document.documentElement.dir = prevDir;
    }
  });

  test('header and body horizontal scrollLeft stay locked', async () => {
    const wideColumns: DataTableColumnDef<Row, unknown>[] = [
      {
        accessorKey: 'Name',
        header: 'Name',
        size: 900,
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
      {
        accessorKey: 'Id',
        header: 'Id',
        size: 900,
        cell: (ctx) => String(ctx.getValue() ?? ''),
      },
    ];
    const mounted = mountApp(DataTable as any, {
      props: {
        columns: wideColumns,
        data: rows,
        height: 160,
        virtualize: false,
        enableRowSelection: false,
      },
      reactiveProps: true,
    });
    await flushPromises();
    const header = mounted.q('.choy-data-table__header') as HTMLElement | null;
    const body = mounted.q('.choy-data-table__body') as HTMLElement | null;
    expect(header).toBeTruthy();
    expect(body).toBeTruthy();
    // Force overflow metrics for the QuickJS layout harness.
    Object.defineProperty(body!, 'clientWidth', { configurable: true, get: () => 320 });
    Object.defineProperty(body!, 'scrollWidth', { configurable: true, get: () => 1800 });
    Object.defineProperty(header!, 'clientWidth', { configurable: true, get: () => 320 });
    Object.defineProperty(header!, 'scrollWidth', { configurable: true, get: () => 1800 });

    body!.scrollLeft = 120;
    body!.dispatchEvent(new Event('scroll'));
    expect(header!.scrollLeft).toBe(120);

    // Equal values short-circuit without rewriting.
    body!.dispatchEvent(new Event('scroll'));
    expect(header!.scrollLeft).toBe(120);

    header!.scrollLeft = 40;
    header!.dispatchEvent(new Event('scroll'));
    expect(body!.scrollLeft).toBe(40);

    // Column width change re-locks via tableMinWidth watch.
    mounted.props.columns = [
      { ...wideColumns[0], size: 1000 },
      { ...wideColumns[1], size: 1000 },
    ];
    await flushPromises();
    expect(header!.scrollLeft).toBe(body!.scrollLeft);
    mounted.unmount();
  });
});
