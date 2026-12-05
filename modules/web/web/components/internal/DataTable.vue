<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    role="grid"
    data-anchor="choy.internal.data-table"
    :aria-multiselectable="enableRowSelection ? 'true' : undefined"
    :aria-rowcount="rows.length ? rows.length + 1 : 2"
    :aria-colcount="table.getVisibleLeafColumns().length"
    :class="
      cn(
        'choy-data-table flex min-h-0 flex-col overflow-hidden rounded-md border border-border bg-background',
        props.class,
      )
    "
    :style="rootHeightStyle"
    @mouseleave="clearHoveredColumn"
  >
    <!-- Shell is relative so the reset control can stick to the visible end while the header scrolls. -->
    <div class="choy-data-table__header-shell relative shrink-0">
      <div
        ref="headerRef"
        role="rowgroup"
        class="choy-data-table__header overflow-x-auto overflow-y-hidden scrollbar-none scroll-contain border-b border-border bg-muted text-sm font-medium text-muted-foreground"
        @scroll.passive="onHeaderScroll"
      >
      <div
        role="row"
        aria-rowindex="1"
        class="grid min-h-list-header"
        :style="{ ...tableTrackStyle, gridTemplateColumns: gridTemplate }"
      >
        <div
          v-for="header in (table.getHeaderGroups().slice(-1)[0]?.headers ?? [])"
          :key="header.id"
          role="columnheader"
          class="group/col relative flex min-h-list-header items-center gap-1 px-2 py-1 transition-colors"
          :class="[
            isSelectColumn(header.column)
              ? 'cursor-pointer justify-center'
              : columnJustifyClass(header.column),
            columnHoverClass(header.column.id),
          ]"
          :data-column-id="header.column.id"
          :data-col-hover="isColumnHovered(header.column.id) ? '' : undefined"
          :data-no-row-click="isSelectColumn(header.column) ? '' : undefined"
          :aria-sort="
            isSelectColumn(header.column) || !header.column.getCanSort()
              ? undefined
              : header.column.getIsSorted() === 'asc'
                ? 'ascending'
                : header.column.getIsSorted() === 'desc'
                  ? 'descending'
                  : 'none'
          "
          @mouseenter="setHoveredColumn(header.column.id)"
          @click="onSelectHeaderClick($event, header.column)"
        >
          <Checkbox
            v-if="header.column.id === '__select'"
            :model-value="allSelected"
            aria-label="Select all"
            @click.stop
            @update:model-value="(v: boolean | 'indeterminate') => table.toggleAllPageRowsSelected(v === true)"
          />
          <div
            v-else-if="isSelectColumn(header.column)"
            class="flex flex-1 items-center justify-center"
          >
            <FlexRender :render="header.column.columnDef.header" :props="header.getContext()" />
          </div>
          <!-- Interactive headers (e.g. Selection in Import Review) must not sit inside a sort button. -->
          <div
            v-else-if="isInteractiveHeader(header.column)"
            class="flex min-w-0 flex-1 items-center gap-1 text-sm font-medium text-muted-foreground"
            :class="columnJustifyClass(header.column)"
            data-interactive-header=""
            @click.stop
          >
            <FlexRender :render="header.column.columnDef.header" :props="header.getContext()" />
          </div>
          <button
            v-else
            type="button"
            class="group flex min-w-0 flex-1 items-center gap-1 border-0 bg-transparent p-0 text-start text-sm font-medium text-muted-foreground hover:text-foreground"
            :class="[
              columnJustifyClass(header.column),
              !header.column.getCanSort() ? 'cursor-default' : 'cursor-pointer',
            ]"
            :disabled="!header.column.getCanSort()"
            @click="onHeaderClick(header.column.id, header.column.getCanSort())"
          >
            <FlexRender :render="header.column.columnDef.header" :props="header.getContext()" />
            <ChevronDown
              v-if="header.column.getIsSorted() === 'desc'"
              class="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <ChevronUp
              v-else-if="header.column.getIsSorted() === 'asc'"
              class="size-3.5 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <!-- Unsorted: hover / keyboard-focus only — avoid ↕ noise on every column. -->
            <ChevronsUpDown
              v-else-if="header.column.getCanSort()"
              class="size-3.5 shrink-0 text-muted-foreground/70 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
              aria-hidden="true"
            />
          </button>
          <div
            v-if="canResizeColumn(header.column)"
            class="choy-data-table__col-resize absolute inset-y-0 end-0 z-10 w-2 cursor-col-resize touch-none"
            role="separator"
            aria-orientation="vertical"
            :aria-label="_t('Resize column')"
            data-testid="choy-data-table-col-resize"
            @pointerdown.stop.prevent="onColumnResizePointerDown($event, header.column)"
            @dblclick.stop.prevent="onColumnResizeReset(header.column.id)"
          >
            <span
              class="pointer-events-none absolute inset-y-1 end-0 w-px bg-border opacity-0 transition-opacity group-hover/col:opacity-100"
              :class="
                resizeState?.columnId === header.column.id ? 'opacity-100! bg-primary' : undefined
              "
              aria-hidden="true"
            />
          </div>
        </div>
      </div>
      </div>
      <button
        v-if="showResetColumnWidths"
        type="button"
        class="absolute end-1 top-1/2 z-20 inline-flex size-7 -translate-y-1/2 items-center justify-center rounded-md border border-border bg-background/95 text-muted-foreground shadow-xs hover:bg-accent hover:text-foreground"
        data-testid="choy-data-table-reset-column-widths"
        :aria-label="_t('Reset column widths')"
        :title="_t('Reset column widths')"
        @click.stop="emit('reset-column-widths')"
      >
        <History class="size-3.5" aria-hidden="true" />
      </button>
    </div>

    <div
      ref="parentRef"
      role="rowgroup"
      class="choy-data-table__body relative min-h-0 flex-1 overflow-auto"
      @scroll.passive="onBodyScroll"
    >
      <div
        role="none"
        :style="
          isVirtualized
            ? {
                height: `${totalSize}px`,
                position: 'relative',
                ...tableTrackStyle,
                ...(tableTrackWidthPx == null ? { width: '100%' } : {}),
              }
            : {
                ...tableTrackStyle,
                ...(tableTrackWidthPx == null ? { width: '100%' } : {}),
              }
        "
      >
        <div
          v-for="item in bodyRows"
          :key="String(item.key)"
          :ref="isVirtualized ? measureRowElement : undefined"
          :data-index="item.index"
          role="row"
          :aria-rowindex="item.index + 2"
          :aria-selected="rowIsSelected(item.row)"
          :data-state="rowIsSelected(item.row) ? 'selected' : undefined"
          :data-row-kind="dataTableRowKind(item.row)"
          tabindex="0"
          class="grid min-h-list-row w-full border-b border-border/60 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :class="[
            item.start != null ? 'absolute start-0' : undefined,
            rowIsSelected(item.row) ? 'bg-muted hover:bg-muted' : undefined,
            dataTableIsGroupLikeRow(item.row) ? 'bg-muted/30' : undefined,
            handleRowClass(item),
          ]"
          :style="{
            gridTemplateColumns: gridTemplate,
            ...(item.start != null
              ? { transform: `translateY(${item.start}px)` }
              : undefined),
          }"
          @click="onRowClick($event, item.row)"
          @keydown="onRowKeydown($event, item.row)"
          @dragover="onHandleRowDragOver(item, $event)"
          @drop="onHandleRowDrop(item, $event)"
        >
          <!-- Group / more rows: one full-width cell (main OVTable RowMerge). -->
          <div
            v-if="dataTableIsGroupLikeRow(item.row)"
            role="gridcell"
            data-slot="group-row"
            class="flex min-h-list-row min-w-0 items-center overflow-hidden px-2"
            style="grid-column: 1 / -1"
          >
            <FlexRender
              v-if="groupLabelBodyCell(item.row)"
              :render="groupLabelBodyCell(item.row)!.column.columnDef.cell"
              :props="groupLabelBodyCell(item.row)!.getContext()"
            />
            <span v-else class="truncate font-medium text-foreground">
              {{ groupRowFallbackLabel(item.row) }}
            </span>
          </div>
          <template v-else>
            <div
              v-for="cell in item.row?.getVisibleCells() ?? []"
              :key="cell.id"
              role="gridcell"
              class="flex min-h-list-row min-w-0 items-center overflow-hidden px-2 transition-colors"
              :class="[
                isSelectColumn(cell.column)
                  ? 'cursor-pointer justify-center'
                  : columnJustifyClass(cell.column),
                columnHoverClass(cell.column.id),
              ]"
              :data-col-hover="isColumnHovered(cell.column.id) ? '' : undefined"
              :data-no-row-click="isSelectColumn(cell.column) ? '' : undefined"
              @mouseenter="setHoveredColumn(cell.column.id)"
              @click="onSelectCellClick($event, cell.column, cell.row)"
            >
              <Checkbox
                v-if="cell.column.id === '__select'"
                :model-value="cell.row.getIsSelected()"
                :aria-label="`Select row ${item.index + 1}`"
                @click.stop
                @update:model-value="(v: boolean | 'indeterminate') => cell.row.toggleSelected(v === true)"
              />
              <FlexRender
                v-else
                :render="cell.column.columnDef.cell"
                :props="cell.getContext()"
              />
            </div>
          </template>
        </div>
      </div>
      <div
        v-if="showEmpty && !rows.length"
        role="row"
        aria-rowindex="2"
        class="flex h-full min-h-[7.5rem] w-full items-center justify-center text-sm text-foreground/50"
      >
        <div role="gridcell" class="w-full max-w-full">
          <slot name="empty">No data</slot>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts" generic="T extends Record<string, unknown>">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  FlexRender,
  getCoreRowModel,
  getSortedRowModel,
  useVueTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState
} from '@tanstack/vue-table';
import { useVirtualizer } from '@tanstack/vue-virtual';
import { ChevronDown, ChevronsUpDown, ChevronUp, History } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import { CHOY_LIST_ROW_HEIGHT } from '../../composables/listDensity';
import {
  LIST_HANDLE_API_KEY,
  type ListHandleReorderApi,
} from '../../composables/useListHandleReorder';
import { cn, type ClassValue } from '../../lib/utils';
import Checkbox from '../vendor/ui/checkbox/Checkbox.vue';
import {
  applyDataTableParentScroll,
  applyDataTableScrollToRow,
  compareDataTableValues,
  dataTableColumnJustifyClass,
  dataTableGridTemplate,
  dataTableIsGroupLikeRow,
  dataTableIsVirtualized,
  createDataTableScrollParentResizeHandler,
  dataTableMaybeMeasure,
  dataTableMeasureRow,
  dataTableRowKind,
  dataTableScrollElement,
  dataTableSelectionIdsEqual,
  dataTableVirtualizerCount,
  decodeDataTableRowKey,
  encodeDataTableRowKey,
  mapDataTableBodyRows,
  mapDataTableSelectionKeys,
  mergeDataTableControlledSelection,
  nextDataTableSort,
  nextServerDataTableSort,
  normalizeDataTableRowId,
  pruneDataTableSelection,
  resolveDataTableEstimateSize,
  resolveDataTableRowId,
  type DataTableRowId,
  type DataTableWidthSpec,
} from './dataTableHelpers';

const { _t } = createTranslate('web', { scope: 'web/components/internal/DataTable' });

/** Optional list/O2M handle reorder API (absent when the host has no handle column). */
const handleApi = inject<ListHandleReorderApi | null>(LIST_HANDLE_API_KEY, null);

/**
 * L3 virtual data table (TanStack Table + virtualizer).
 * Not a public Choy* export — consumed by List and related kit hosts.
 */
const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    columns: ColumnDef<T, unknown>[];
    data: T[];
    rowId?: (row: T) => DataTableRowId;
    /** Controlled selection ids (pairs with update:rowSelection / v-model:rowSelection). */
    rowSelection?: DataTableRowId[] | null;
    height?: number;
    estimateSize?: number;
    /**
     * When false, render every row in normal flow and do not attach a
     * virtualizer ResizeObserver (embedded M2M/O2M tables in overflow-hidden form chrome).
     */
    virtualize?: boolean;
    enableSorting?: boolean;
    /**
     * client: reorder rows in the table.
     * server: header clicks emit sort-change; data order is host-owned.
     */
    sortingMode?: 'client' | 'server';
    /**
     * Controlled sort state (e.g. ListView queryState.orderBy).
     * When set, mirrors into the header chevrons; header clicks still emit sort-change.
     */
    sorting?: SortingState;
    enableRowSelection?: boolean;
    /** When false, host renders its own empty state. */
    showEmpty?: boolean;
    /** Highlight the hovered column (header + body cells) with the row hover. */
    highlightColumnOnHover?: boolean;
    /**
     * `fill` — grid row stretches to host width (List).
     * `fit-max` — width hugs sum of track maxes (few-column embeds); max-width 100%.
     */
    trackWidthMode?: 'fill' | 'fit-max';
    /** Show header drag handles for columns marked `meta.resizable`. */
    enableColumnResize?: boolean;
    /** Table-local control to clear user width overrides (Host-owned). */
    showResetColumnWidths?: boolean;
  }>(),
  {
    height: 280,
    estimateSize: CHOY_LIST_ROW_HEIGHT,
    virtualize: true,
    enableSorting: true,
    sortingMode: 'client',
    enableRowSelection: true,
    showEmpty: true,
    highlightColumnOnHover: true,
    trackWidthMode: 'fill',
    enableColumnResize: false,
    showResetColumnWidths: false,
  },
);

/** Column id under the pointer; drives crosshair column chrome when enabled. */
const hoveredColumnId = ref<string | null>(null);

function setHoveredColumn(columnId: string): void {
  if (!props.highlightColumnOnHover) return;
  if (hoveredColumnId.value === columnId) return;
  hoveredColumnId.value = columnId;
}

function clearHoveredColumn(): void {
  hoveredColumnId.value = null;
}

function isColumnHovered(columnId: string): boolean {
  return props.highlightColumnOnHover && hoveredColumnId.value === columnId;
}

/** Soft column wash; row :hover still owns the stronger band via CSS. */
function columnHoverClass(columnId: string): string | undefined {
  return isColumnHovered(columnId) ? 'bg-muted/40' : undefined;
}

watch(
  () => props.highlightColumnOnHover,
  (enabled) => {
    if (!enabled) clearHoveredColumn();
  },
);

const emit = defineEmits<{
  'update:rowSelection': [ids: DataTableRowId[]];
  'row-click': [row: T];
  'sort-change': [payload: { field: string; direction?: 'asc' | 'desc' }];
  /** Fired once on pointerdown with DOM-measured widths (freeze siblings during drag). */
  'column-resize-start': [
    payload: { columnId: string; width: number; snapshot: Record<string, number> },
  ];
  'column-resize': [payload: { columnId: string; width: number }];
  'column-resize-end': [payload: { columnId: string; width: number }];
  'column-resize-reset': [payload: { columnId: string }];
  'reset-column-widths': [];
}>();

type ColumnResizeState = {
  columnId: string;
  startX: number;
  startWidth: number;
  /** Last width emitted during the drag (used when blur/unmount ends early). */
  lastWidth: number;
  pointerId: number;
  /** +1 LTR / -1 RTL so dragging the end-edge tracks the pointer. */
  axisSign: number;
};

const resizeState = ref<ColumnResizeState | null>(null);

function canResizeColumn(column: { columnDef?: { meta?: unknown }; id?: string }): boolean {
  if (!props.enableColumnResize) return false;
  const meta = column.columnDef?.meta as { resizable?: boolean; selectColumn?: boolean } | undefined;
  if (meta?.selectColumn) return false;
  return meta?.resizable === true;
}

/** Measure visible header cells — TanStack getSize() is the type min for soft columns, not paint width. */
function measureHeaderColumnWidths(fromEl: HTMLElement | null): Record<string, number> {
  const out: Record<string, number> = {};
  const row = fromEl?.closest('[role="row"]');
  if (!row) return out;
  // Query role first, then filter data-column-id (compound attr selectors are
  // unavailable in the FE unit DOM harness).
  row.querySelectorAll<HTMLElement>('[role="columnheader"]').forEach((cell) => {
    const id = cell.getAttribute('data-column-id');
    if (!id) return;
    const w = Math.round(cell.getBoundingClientRect().width);
    if (w > 0) out[id] = w;
  });
  return out;
}

function resizeDeltaPx(state: ColumnResizeState, clientX: number): number {
  return Math.round((clientX - state.startX) * state.axisSign);
}

function clearColumnResizeListeners(): void {
  window.removeEventListener('pointermove', onColumnResizePointerMove);
  window.removeEventListener('pointerup', onColumnResizePointerUp);
  window.removeEventListener('pointercancel', onColumnResizePointerUp);
  window.removeEventListener('blur', onColumnResizeWindowBlur);
}

function endColumnResizeDrag(width: number, columnId: string): void {
  resizeState.value = null;
  clearColumnResizeListeners();
  emit('column-resize-end', { columnId, width });
}

function onColumnResizePointerDown(
  event: PointerEvent,
  column: { id: string; getSize: () => number },
): void {
  if (!canResizeColumn(column as { columnDef?: { meta?: unknown } })) return;
  // Drop a stuck prior drag (lost pointerup) before starting a new one.
  if (resizeState.value) {
    clearColumnResizeListeners();
    resizeState.value = null;
  }
  const handle = event.currentTarget as HTMLElement | null;
  const cell = handle?.closest('[role="columnheader"]') as HTMLElement | null;
  const snapshot = measureHeaderColumnWidths(handle);
  const measured = snapshot[column.id] ?? Math.round(cell?.getBoundingClientRect().width || 0);
  const startWidth = Math.max(1, measured || Math.round(column.getSize() || 0));
  let axisSign = 1;
  try {
    const dir =
      (cell && typeof getComputedStyle === 'function' && getComputedStyle(cell).direction) ||
      (typeof document !== 'undefined' && document.documentElement?.dir) ||
      'ltr';
    if (String(dir).toLowerCase() === 'rtl') axisSign = -1;
  } catch {
    axisSign = 1;
  }
  resizeState.value = {
    columnId: column.id,
    startX: event.clientX,
    startWidth,
    lastWidth: startWidth,
    pointerId: event.pointerId,
    axisSign,
  };
  emit('column-resize-start', {
    columnId: column.id,
    width: startWidth,
    snapshot,
  });
  try {
    handle?.setPointerCapture?.(event.pointerId);
  } catch {
    // ignore
  }
  window.addEventListener('pointermove', onColumnResizePointerMove);
  window.addEventListener('pointerup', onColumnResizePointerUp);
  window.addEventListener('pointercancel', onColumnResizePointerUp);
  window.addEventListener('blur', onColumnResizeWindowBlur);
}

function onColumnResizePointerMove(event: PointerEvent): void {
  const state = resizeState.value;
  if (!state || event.pointerId !== state.pointerId) return;
  const width = state.startWidth + resizeDeltaPx(state, event.clientX);
  state.lastWidth = width;
  emit('column-resize', { columnId: state.columnId, width });
}

function onColumnResizePointerUp(event: PointerEvent): void {
  const state = resizeState.value;
  if (!state || event.pointerId !== state.pointerId) return;
  const width = state.startWidth + resizeDeltaPx(state, event.clientX);
  endColumnResizeDrag(width, state.columnId);
}

function onColumnResizeWindowBlur(): void {
  const state = resizeState.value;
  if (!state) return;
  endColumnResizeDrag(state.lastWidth, state.columnId);
}

function onColumnResizeReset(columnId: string): void {
  emit('column-resize-reset', { columnId });
}

defineSlots<{
  empty?: () => any;
  default?: () => any;
}>();

/** True when the host class tree requests `h-full` (string / array / object forms). */
function classTreeHasToken(cls: ClassValue | undefined, token: string): boolean {
  return cn(cls)
    .split(/\s+/)
    .some(part => part === token);
}

/** Total table height (header + body). Hosts that pass `h-full` size via parent instead. */
const rootHeightStyle = computed(() => {
  if (classTreeHasToken(props.class, 'h-full')) return undefined;
  const h = props.height;
  if (h == null || !Number.isFinite(h) || h <= 0) return undefined;
  return { height: `${h}px` };
});

const sorting = ref<SortingState>(props.sorting !== undefined ? [...props.sorting] : []);
const rowSelection = ref<RowSelectionState>({});
/** TanStack keys are always strings; keep originals for emit typing. */
const idRegistry = new Map<string, DataTableRowId>();

watch(
  () => props.sorting,
  (next) => {
    if (next === undefined) {
      if (sorting.value.length) sorting.value = [];
      return;
    }
    const current = sorting.value;
    const same =
      current.length === next.length &&
      current.every((row, i) => row.id === next[i]?.id && !!row.desc === !!next[i]?.desc);
    if (same) return;
    sorting.value = [...next];
  },
  { deep: true }
);

function isControlledSelection(): boolean {
  return props.rowSelection !== undefined;
}

const presentKeys = computed(() => {
  const keys = new Set<string>();
  props.data.forEach((row, index) => {
    let key: string;
    try {
      key = encodeDataTableRowKey(resolveDataTableRowId(row, props.rowId));
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // Name the offending row so hosts can fix `rowId` instead of debugging a blank table.
      throw new Error(`DataTable: row ${index} has no usable Id/id (${reason})`);
    }
    if (keys.has(key)) {
      throw new Error(`DataTable: duplicate row id ${key} at index ${index}`);
    }
    keys.add(key);
  });
  return keys;
});

function presentKeysFromData(): Set<string> {
  return presentKeys.value;
}

function registerSelectionKey(key: string, id?: DataTableRowId): void {
  if (!idRegistry.has(key)) {
    idRegistry.set(key, id ?? decodeDataTableRowKey(key));
  }
}

// Mirror an externally controlled selection without re-emitting identical state.
// Only on-page ids enter TanStack state; off-page ids stay parent-owned.
watch(
  [() => props.rowSelection, presentKeys],
  ([ids]) => {
    if (ids === undefined) {
      return;
    }
    // Nullable v-model hosts may pass null; treat as an empty controlled selection.
    const list = ids ?? [];
    const present = presentKeysFromData();
    const next: RowSelectionState = {};
    for (const raw of list) {
      const id = normalizeDataTableRowId(raw);
      if (id === null) {
        continue;
      }
      const key = encodeDataTableRowKey(id);
      if (!present.has(key)) {
        continue;
      }
      idRegistry.set(key, id);
      next[key] = true;
    }
    const currentKeys = Object.keys(rowSelection.value).filter((key) => rowSelection.value[key]);
    const nextKeys = Object.keys(next);
    if (
      currentKeys.length === nextKeys.length &&
      nextKeys.every((key) => rowSelection.value[key] === true)
    ) {
      return;
    }
    rowSelection.value = next;
  },
  { immediate: true, deep: true },
);

const selectColumn = computed<ColumnDef<T, unknown>[]>(() => {
  if (!props.enableRowSelection) {
    return [];
  }
  return [
    {
      id: '__select',
      size: 44,
      enableSorting: false,
      header: () => '',
      cell: () => '',
    },
  ];
});

const resolvedColumns = computed<ColumnDef<T, unknown>[]>(() => [
  ...selectColumn.value,
  ...props.columns,
]);

const defaultColumn = {
  sortingFn: (
    rowA: { getValue: (columnId: string) => unknown },
    rowB: { getValue: (columnId: string) => unknown },
    columnId: string,
  ) => compareDataTableValues(rowA.getValue(columnId), rowB.getValue(columnId)),
};

const table = useVueTable({
  get data() {
    return props.data;
  },
  get columns() {
    return resolvedColumns.value;
  },
  state: {
    get sorting() {
      return sorting.value;
    },
    get rowSelection() {
      return rowSelection.value;
    },
  },
  get enableRowSelection() {
    return props.enableRowSelection;
  },
  get enableSorting() {
    return props.enableSorting;
  },
  get manualSorting() {
    return props.sortingMode === 'server';
  },
  defaultColumn,
  getCoreRowModel: getCoreRowModel(),
  getSortedRowModel: getSortedRowModel(),
  onSortingChange: (updater) => {
    sorting.value = typeof updater === 'function' ? updater(sorting.value) : updater;
  },
  onRowSelectionChange: (updater) => {
    const proposed = typeof updater === 'function' ? updater(rowSelection.value) : updater;
    for (const key of Object.keys(proposed)) {
      if (proposed[key]) {
        registerSelectionKey(key);
      }
    }
    const visibleIds = mapDataTableSelectionKeys(
      Object.keys(proposed).filter((key) => proposed[key]),
      idRegistry,
    );
    if (isControlledSelection()) {
      const present = presentKeysFromData();
      const controlledIds = (props.rowSelection ?? [])
        .map(normalizeDataTableRowId)
        .filter((id): id is DataTableRowId => id !== null);
      const nextIds = mergeDataTableControlledSelection(controlledIds, visibleIds, present);
      if (!dataTableSelectionIdsEqual(controlledIds, nextIds)) {
        emit('update:rowSelection', nextIds);
      }
      // Prop remains authoritative; wait for the parent to accept the update.
      return;
    }
    rowSelection.value = proposed;
  },
  getRowId: (row) => {
    const original = resolveDataTableRowId(row, props.rowId);
    const key = encodeDataTableRowKey(original);
    idRegistry.set(key, original);
    return key;
  },
});

const parentRef = ref<HTMLElement | null>(null);
const headerRef = ref<HTMLElement | null>(null);
const rows = computed(() => table.getRowModel().rows);

// Data swaps can drop rows; prune only when selection is uncontrolled.
watch(rows, (current) => {
  const present = new Set(current.map((row) => row.id));
  for (const key of [...idRegistry.keys()]) {
    if (!present.has(key)) {
      idRegistry.delete(key);
    }
  }
  if (isControlledSelection()) {
    return;
  }
  const pruned = pruneDataTableSelection(rowSelection.value, present);
  if (pruned) {
    rowSelection.value = pruned;
  }
});

const isVirtualized = computed(() =>
  dataTableIsVirtualized(props.virtualize, rows.value.length),
);

const virtualizer = useVirtualizer({
  get count() {
    return dataTableVirtualizerCount(isVirtualized.value, rows.value.length);
  },
  // Skip the observer when virtualization is off or the row set is empty.
  getScrollElement: () =>
    dataTableScrollElement(isVirtualized.value, parentRef.value as Element | null),
  estimateSize: () => resolveDataTableEstimateSize(props.estimateSize, CHOY_LIST_ROW_HEIGHT),
  // Keep measurements attached to the logical row so sorting does not reuse stale heights.
  getItemKey: (index) => rows.value[index]?.id ?? index,
  overscan: 8,
});

/**
 * Embedded O2M/M2M tables often flip virtualize on after layout (capped height) or
 * leave `display:none` force-mounted tabs. Remeasure after paint so the first
 * window is not empty until the user scrolls.
 */
function scheduleVirtualMeasure(): void {
  if (!isVirtualized.value) return;
  dataTableMaybeMeasure(true, virtualizer.value);
  void nextTick(() => {
    dataTableMaybeMeasure(isVirtualized.value, virtualizer.value);
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        dataTableMaybeMeasure(isVirtualized.value, virtualizer.value);
      });
    }
  });
}

let scrollParentObserver: ResizeObserver | null = null;
let scrollParentLastHeight = 0;

function setScrollParentLastHeight(height: number): void {
  scrollParentLastHeight = height;
}

function remasureScrollParent(): void {
  dataTableMaybeMeasure(true, virtualizer.value);
}

function bindScrollParentObserver(el: HTMLElement | null): void {
  scrollParentObserver?.disconnect();
  scrollParentObserver = null;
  if (!el || typeof ResizeObserver === 'undefined') return;
  scrollParentLastHeight = el.clientHeight;
  const onResize = createDataTableScrollParentResizeHandler({
    isVirtualized: () => isVirtualized.value,
    getLastHeight: () => scrollParentLastHeight,
    setLastHeight: setScrollParentLastHeight,
    getElement: () => el,
    remasure: remasureScrollParent,
  });
  scrollParentObserver = new ResizeObserver(onResize);
  scrollParentObserver.observe(el);
}

watch(parentRef, (el) => {
  bindScrollParentObserver(el as HTMLElement | null);
  if (el && isVirtualized.value) {
    scheduleVirtualMeasure();
  }
});

watch(isVirtualized, (on) => {
  if (on) {
    scheduleVirtualMeasure();
  }
});

watch(
  () => props.height,
  () => {
    if (isVirtualized.value) {
      scheduleVirtualMeasure();
    }
  },
);

onMounted(() => {
  bindScrollParentObserver(parentRef.value as HTMLElement | null);
  if (isVirtualized.value) {
    scheduleVirtualMeasure();
  }
});

onBeforeUnmount(() => {
  scrollParentObserver?.disconnect();
  scrollParentObserver = null;
  const state = resizeState.value;
  if (state) {
    endColumnResizeDrag(state.lastWidth, state.columnId);
  }
});

// Cached heights win over `estimateSize`; drop them when the estimate changes.
watch(
  () => props.estimateSize,
  () => {
    dataTableMaybeMeasure(isVirtualized.value, virtualizer.value);
  },
);

// Data swaps (paging) must reset offset/heights, but a host that rebuilds an equal
// array must not jump the user back to the top.
watch(
  () => [...presentKeys.value].join('\0'),
  () => {
    if (parentRef.value) {
      parentRef.value.scrollTop = 0;
    }
    if (isVirtualized.value) {
      scheduleVirtualMeasure();
    }
  },
);

// Swapping columns (e.g. another entity) can leave a sort id with no matching column.
// Controlled sorting re-applies from props when the column set changes so a returning
// column restores the header; uncontrolled sorting only clears stale ids.
watch(
  () => props.columns,
  () => {
    if (props.sorting !== undefined) {
      sorting.value = props.sorting.filter((sort) => !!table.getColumn(sort.id));
      return;
    }
    if (sorting.value.some((sort) => !table.getColumn(sort.id))) {
      sorting.value = [];
    }
  },
);

const virtualRows = computed(() => virtualizer.value.getVirtualItems());
const totalSize = computed(() => virtualizer.value.getTotalSize());

const bodyRows = computed(() =>
  mapDataTableBodyRows({
    virtualized: isVirtualized.value,
    rows: rows.value,
    virtualItems: virtualRows.value,
  }),
);

function measureRowElement(el: Element | null): void {
  dataTableMeasureRow(el, isVirtualized.value, virtualizer.value);
}
const gridLayout = computed(() => {
  const cols = table.getVisibleLeafColumns().map((col) => {
    const meta = col.columnDef.meta as { widthSpec?: DataTableWidthSpec } | undefined;
    return {
      size: col.getSize(),
      minSize: col.columnDef.minSize,
      widthSpec: meta?.widthSpec,
    };
  });
  return dataTableGridTemplate(cols);
});
const gridTemplate = computed(() => gridLayout.value.gridTemplate);
const tableMinWidth = computed(() => gridLayout.value.tableMinWidth);
const tableMaxWidth = computed(() => gridLayout.value.tableMaxWidth);
/** When fit-max, pin track cluster width; otherwise stretch with the host. */
const tableTrackWidthPx = computed(() => {
  if (props.trackWidthMode !== 'fit-max') return null;
  const max = tableMaxWidth.value;
  return typeof max === 'number' && max > 0 ? max : null;
});
const tableTrackStyle = computed(() => {
  const fit = tableTrackWidthPx.value;
  if (fit == null) {
    return { minWidth: `${tableMinWidth.value}px` };
  }
  return {
    minWidth: `${tableMinWidth.value}px`,
    width: `${fit}px`,
    maxWidth: '100%',
  };
});

// After column width changes, re-lock header to body (RTL scrollLeft zero point can drift).
watch(tableMinWidth, () => {
  void nextTick(() => {
    syncHorizontalScroll(parentRef.value, headerRef.value);
  });
});

watch(
  rowSelection,
  (state) => {
    if (isControlledSelection()) {
      return;
    }
    const keys = Object.keys(state).filter((key) => state[key]);
    emit('update:rowSelection', mapDataTableSelectionKeys(keys, idRegistry));
  },
  { deep: true },
);

/** Host-controlled rowSelection ids encoded once for O(1) selected chrome lookup. */
const selectedRowKeySet = computed(() => {
  const keys = new Set<string>();
  const ids = props.rowSelection;
  if (ids == null) return keys;
  for (const raw of ids) {
    const normalized = normalizeDataTableRowId(raw);
    if (normalized != null) keys.add(encodeDataTableRowKey(normalized));
  }
  return keys;
});

/** Selected chrome: TanStack selection and/or host-controlled rowSelection ids (List path). */
function rowIsSelected(row: { getIsSelected?: () => boolean; id?: string } | null | undefined): boolean {
  if (!row) return false;
  if (typeof row.getIsSelected === 'function' && row.getIsSelected()) {
    return true;
  }
  if (row.id == null) return false;
  return selectedRowKeySet.value.has(row.id);
}

function onHeaderClick(columnId: string, canSort: boolean): void {
  if (!canSort || !props.enableSorting || columnId === '__select') {
    return;
  }
  const current =
    sorting.value[0] != null
      ? { id: sorting.value[0].id, desc: !!sorting.value[0].desc }
      : null;
  if (props.sortingMode === 'server') {
    // Same cycle as client sort (none → asc → desc → none); host owns row order.
    const next = nextServerDataTableSort(current, columnId);
    sorting.value = next.sorting;
    emit('sort-change', { field: next.field, direction: next.direction });
    return;
  }
  const next = nextDataTableSort(current, columnId);
  sorting.value = next ? [{ id: next.id, desc: next.desc }] : [];
}

function scrollToRow(index: number, align?: 'start' | 'center' | 'end' | 'auto'): void {
  applyDataTableScrollToRow({
    index,
    align,
    virtualized: isVirtualized.value,
    parent: parentRef.value,
    estimateSize: props.estimateSize,
    virtualizer: virtualizer.value,
    setScrollTop: (top) => {
      applyDataTableParentScroll(parentRef.value, top);
    },
  });
}

defineExpose({ scrollToRow, onHeaderClick });

const allSelected = computed(() => {
  if (table.getIsAllPageRowsSelected()) {
    return true;
  }
  if (table.getIsSomePageRowsSelected()) {
    return 'indeterminate' as const;
  }
  return false;
});

/**
 * Keep header/body horizontal scroll locked together. Under dir=rtl, scrollLeft
 * may be 0 or negative depending on the engine; copying the raw value still
 * aligns both panes when they share the same direction and minWidth grid.
 * Clear the re-entrancy flag synchronously after the assignment so a second
 * scroll in the same frame (header↔body) is not dropped until the next paint.
 */
let syncingHorizontalScroll = false;

function syncHorizontalScroll(
  source: { scrollLeft: number } | null | undefined,
  target: { scrollLeft: number } | null | undefined,
): void {
  if (!source || !target || syncingHorizontalScroll || source.scrollLeft === target.scrollLeft) {
    return;
  }
  syncingHorizontalScroll = true;
  target.scrollLeft = source.scrollLeft;
  syncingHorizontalScroll = false;
}

function onBodyScroll(): void {
  syncHorizontalScroll(parentRef.value, headerRef.value);
}

function onHeaderScroll(): void {
  syncHorizontalScroll(headerRef.value, parentRef.value);
}

const interactiveRowClickSelector =
  'a,button,input,textarea,select,label,[role="button"],[role="checkbox"],[role="switch"],[role="menuitem"],[role="menuitemcheckbox"],[role="link"],[role="option"],[role="combobox"],[role="slider"],[contenteditable="true"],[data-no-row-click]';

function isInteractiveRowClickTarget(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest(interactiveRowClickSelector);
}

/** Skip row-click when the event originated from an interactive cell control. */
function onRowClick(event: MouseEvent, row: (typeof rows.value)[number] | undefined): void {
  if (!row || isInteractiveRowClickTarget(event.target)) {
    return;
  }
  emit('row-click', row.original);
}

function handleReorderActive(): boolean {
  return Boolean(handleApi?.enabled?.value);
}

/** Source / drop-target chrome while a list handle drag is in progress. */
function handleRowClass(item: { index: number; row?: (typeof rows.value)[number] }): string | undefined {
  if (!handleReorderActive() || dataTableIsGroupLikeRow(item.row)) return undefined;
  const dragging = handleApi?.draggingIndex?.value;
  const over = handleApi?.overIndex?.value;
  if (dragging == null) return undefined;
  if (dragging === item.index) return 'opacity-60';
  if (over === item.index && over !== dragging) {
    return 'bg-accent/40 ring-1 ring-inset ring-primary/30';
  }
  return undefined;
}

function onHandleRowDragOver(
  item: { index: number; row?: (typeof rows.value)[number] },
  event: DragEvent,
): void {
  if (!handleReorderActive() || dataTableIsGroupLikeRow(item.row)) return;
  handleApi?.onDragOver(item.index, event);
}

function onHandleRowDrop(
  item: { index: number; row?: (typeof rows.value)[number] },
  event: DragEvent,
): void {
  if (!handleReorderActive() || dataTableIsGroupLikeRow(item.row)) return;
  void handleApi?.onDrop(item.index, event);
}

type TableColumnLike = {
  id: string;
  columnDef?: { meta?: { selectColumn?: boolean; align?: unknown; headerInteractive?: boolean } };
  getCanSort?: () => boolean;
};

/** Built-in TanStack select column or List host `ChoyTableColumn type="selection"`. */
function isSelectColumn(column: TableColumnLike | undefined): boolean {
  if (!column) return false;
  if (column.id === '__select' || column.id === '__selection__') return true;
  return column.columnDef?.meta?.selectColumn === true;
}

/** Custom header content that must not be wrapped in a sort button (Combobox / Selection). */
function isInteractiveHeader(column: TableColumnLike | undefined): boolean {
  if (!column) return false;
  if (column.columnDef?.meta?.headerInteractive === true) return true;
  // Non-sortable columns with no interactive flag keep the disabled sort button for layout parity.
  return false;
}

function columnJustifyClass(column: TableColumnLike | undefined): string | undefined {
  return dataTableColumnJustifyClass(column?.columnDef?.meta?.align);
}

type BodyRowLike = NonNullable<(typeof rows.value)[number]>;

function groupLabelBodyCell(row: BodyRowLike | undefined) {
  if (!row) return null;
  const cells = row.getVisibleCells();
  return cells.find((c) => c.column.id === '__group_label') ?? null;
}

function groupRowFallbackLabel(row: BodyRowLike | undefined): string {
  const o = row?.original as { label?: unknown; remain?: unknown; kind?: unknown; type?: unknown } | undefined;
  if (!o) return '';
  const k = o.kind ?? o.type;
  if (k === 'more') {
    const remain = Number(o.remain ?? 0);
    return `Load more (${Number.isFinite(remain) ? Math.max(0, remain) : 0})`;
  }
  return o.label == null ? '' : String(o.label);
}

function clickSelectCheckboxIn(event: MouseEvent): void {
  const target = event.target;
  if (target instanceof Element && target.closest('input[type="checkbox"],[role="checkbox"]')) {
    return;
  }
  const host = event.currentTarget;
  if (!(host instanceof HTMLElement)) return;
  const input = host.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
  input?.click();
}

/** Expand checkbox hit target to the whole select column cell (padding clicks). */
function onSelectCellClick(
  event: MouseEvent,
  column: TableColumnLike,
  row: (typeof rows.value)[number] | undefined,
): void {
  if (!isSelectColumn(column)) {
    return;
  }
  event.stopPropagation();
  if (column.id === '__select') {
    if (!row || !props.enableRowSelection || !row.getCanSelect()) {
      return;
    }
    row.toggleSelected();
    return;
  }
  // List host selection column: toggle via the rendered native checkbox.
  clickSelectCheckboxIn(event);
}

function onSelectHeaderClick(event: MouseEvent, column: TableColumnLike): void {
  if (!isSelectColumn(column)) {
    return;
  }
  event.stopPropagation();
  if (column.id === '__select') {
    if (!props.enableRowSelection) {
      return;
    }
    table.toggleAllPageRowsSelected(!(allSelected.value === true));
    return;
  }
  clickSelectCheckboxIn(event);
}

function onRowKeydown(event: KeyboardEvent, row: (typeof rows.value)[number] | undefined): void {
  if (!row || isInteractiveRowClickTarget(event.target)) {
    return;
  }
  if (event.key === ' ') {
    if (!props.enableRowSelection || !row.getCanSelect()) {
      return;
    }
    // ARIA grids toggle the row selection with Space; Enter activates the row.
    event.preventDefault();
    row.toggleSelected();
    return;
  }
  if (event.key !== 'Enter') {
    return;
  }
  event.preventDefault();
  emit('row-click', row.original);
}
</script>

<style>
/*
 * Inherit html[dir] so header/body share the same scrollLeft coordinate space
 * under RTL (engines disagree when one pane is treated as LTR).
 */
.choy-data-table__header,
.choy-data-table__body {
  direction: inherit;
}

/* Virtual spacer remounts must not let the engine nudge scrollTop. */
.choy-data-table__body {
  overflow-anchor: none;
}

/* Keep overflow-x for scroll sync with the body; hide the duplicate track. */
.choy-data-table__header {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.choy-data-table__header::-webkit-scrollbar {
  display: none;
}

/* Crosshair: deepen the cell where row hover meets the hovered column. */
.choy-data-table__body [role='row']:hover > [data-col-hover] {
  background-color: color-mix(in oklab, var(--muted) 55%, transparent);
}

/* Field overlay errors sit under the control; unclip those cells so the message is readable. */
.choy-data-table__body [role='gridcell']:has(> .choy-field-base__cell-item[data-error]) {
  position: relative;
  overflow: visible;
  z-index: 2;
}
</style>
