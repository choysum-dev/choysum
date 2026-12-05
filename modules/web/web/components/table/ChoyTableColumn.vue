<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!-- Declares a column without rendering DOM directly. -->
</template>

<script setup lang="ts">
import { h, onMounted, onBeforeUnmount, useSlots, watch, inject, toValue, computed } from 'vue';
import {
  LIST_SHOW_SELECTION_COLUMN_KEY,
  useTableUseColumnRegistry,
  useTableUseBuildContext,
  setTableColumnMeta,
  type Column,
} from '@/web/web/composables/useTable';
import type { TableColumnMeta } from '@/web/web/composables/useTable';
import {
  LIST_HANDLE_API_KEY,
  setListHandleDragImage,
  type ListHandleReorderApi,
} from '@/web/web/composables/useListHandleReorder';
import {
  onTableColumnSignatureChange,
  skipTableColumnReregister,
  tableColumnPropSignature,
} from './choyTableColumnSignature';
import { LIST_INDEX_COLUMN_MIN_WIDTH } from '@/web/web/components/field/listColumnSizeDefaults';

defineOptions({ name: 'ChoyTableColumn' });

let uid = 0;
const genKey = () => `__choytablecol_${++uid}`;

const props = withDefaults(
  defineProps<{
    type?: 'default' | 'selection' | 'index' | 'handle';
    prop?: string;
    dataKey?: string;
    colKey?: string;
    label?: string;
    vColumnProps?: {
      /** Pixel number, or `auto` / `Nfr` / `flex:N` / `%` (percent maps to a relative fr weight). */
      width?: number | string;
      minWidth?: number;
      align?: 'start' | 'center' | 'end' | 'left' | 'right';
      fixed?: 'left' | 'right';
      sortable?: boolean;
    };
    /** Pixel number, or `auto` / `Nfr` / `flex:N` / `%`. Unset → fixed px from size/minWidth. */
    width?: number | string;
    minWidth?: number;
    align?: 'start' | 'center' | 'end' | 'left' | 'right';
    fixed?: 'left' | 'right';
    sortable?: boolean;
    /** Model field type; used by embed-auto to prefer text-like stretch columns. */
    fieldType?: string;
    /** When true, DataTable renders this header outside the sort button so interactive controls work. */
    headerInteractive?: boolean;
  }>(),
  {
    label: '',
    vColumnProps: () => ({}),
    // Vue Boolean props default to false when omitted; keep undefined so
    // vColumnProps.sortable can enable list column sorting.
    sortable: undefined,
    headerInteractive: false,
  }
);

const slots = useSlots();
const reg = useTableUseColumnRegistry();
const ctx = useTableUseBuildContext();
const handleApi = inject<ListHandleReorderApi | null>(LIST_HANDLE_API_KEY, null);
const showSelectionColumn = computed(() => {
  const flag = inject(LIST_SHOW_SELECTION_COLUMN_KEY, true);
  return toValue(flag) !== false;
});

let currentCol: Column | null = null;
let stableKey = props.colKey || props.dataKey || props.prop || genKey();

function unregisterCurrent(): void {
  if (!reg || !currentCol) return;
  const i = reg.columns.value.indexOf(currentCol);
  if (i >= 0) reg.columns.value.splice(i, 1);
  currentCol = null;
}

/**
 * Primitive snapshot so inline `:vColumnProps="{ ... }"` in a parent slot
 * cannot retrigger registration on every host re-render (object identity churn
 * plus columns.splice would otherwise loop until the tab OOMs).
 */
function columnPropSignature(): string {
  return tableColumnPropSignature({
    type: props.type ?? null,
    prop: props.prop ?? null,
    dataKey: props.dataKey ?? null,
    colKey: props.colKey ?? null,
    label: props.label ?? null,
    width: props.width ?? null,
    minWidth: props.minWidth ?? null,
    align: props.align ?? null,
    fixed: props.fixed ?? null,
    sortable: props.sortable ?? null,
    fieldType: props.fieldType ?? null,
    headerInteractive: props.headerInteractive ?? null,
    vColumnProps: props.vColumnProps ?? null,
  });
}

let lastSignature = '';

onMounted(() => registerOrReplace());
onBeforeUnmount(() => {
  unregisterCurrent();
});

watch(showSelectionColumn, () => {
  lastSignature = '';
  registerOrReplace();
});

watch(columnPropSignature, (signature) => {
  onTableColumnSignatureChange(signature, lastSignature, registerOrReplace);
}, { immediate: true });

function mergeColumnProps(raw: any) {
  const flat = {
    // Only pass numeric widths into Column; keep string widths in metadata.
    width: typeof raw?.width === 'number' ? raw?.width : undefined,
    minWidth: raw?.minWidth,
    align: raw?.align,
    fixed: raw?.fixed,
    // Omit when unset so vColumnProps.sortable is not overwritten by Vue's
    // Boolean-prop false default on the top-level `sortable` prop.
    sortable: raw?.sortable === true || raw?.sortable === false ? raw.sortable : undefined,
  };
  const base = raw?.vColumnProps || {};
  const flatClean = Object.fromEntries(Object.entries(flat).filter(([, v]) => v !== undefined));
  const baseClean = {
    ...base,
    ...(typeof base.width === 'number' ? { width: base.width } : {}), // Numeric widths only.
  };
  return { ...baseClean, ...flatClean };
}

function parseWidthSpec(
  w: unknown
): { type: 'percent'; ratio: number } | { type: 'flex'; weight: number } | { type: 'auto' } | { type: 'px'; value: number } | null {
  if (typeof w === 'number' && isFinite(w) && w > 0) return { type: 'px', value: w };
  if (typeof w !== 'string') return null;
  const s = w.trim().toLowerCase();
  if (!s) return null;
  if (s === 'auto') return { type: 'auto' };
  if (s.endsWith('%')) {
    const n = parseFloat(s.slice(0, -1));
    if (isFinite(n) && n > 0) return { type: 'percent', ratio: Math.min(Math.max(n / 100, 0), 1) };
  }
  // 1fr / 2fr / flex:2
  const fr = s.match(/^(\d+(?:\.\d+)?)fr$/);
  if (fr) return { type: 'flex', weight: Math.max(parseFloat(fr[1]), 0) || 1 };
  const fx = s.match(/^flex:(\d+(?:\.\d+)?)$/);
  if (fx) return { type: 'flex', weight: Math.max(parseFloat(fx[1]), 0) || 1 };
  return null;
}

function getWidthSpecFromProps(): ReturnType<typeof parseWidthSpec> {
  const p = props as any;
  return parseWidthSpec(p.width ?? p.vColumnProps?.width);
}

function getByPath(obj: any, path?: string) {
  if (!obj || !path) return undefined;
  const segs = String(path).split('.').filter(Boolean);
  let cur = obj;
  for (const s of segs) {
    if (cur == null) return undefined;
    cur = cur[s];
  }
  return cur;
}

function registerOrReplace() {
  if (!reg) return;
  // Relation Search more: click-to-select without a leading checkbox column.
  if (props.type === 'selection' && !showSelectionColumn.value) {
    unregisterCurrent();
    lastSignature = '';
    return;
  }
  const signature = columnPropSignature();
  if (skipTableColumnReregister(!!currentCol, signature, lastSignature)) return;
  lastSignature = signature;
  const nextCol = buildColumn();
  if (!currentCol) {
    reg.columns.value.push(nextCol);
  } else {
    const i = reg.columns.value.indexOf(currentCol);
    if (i >= 0) reg.columns.value.splice(i, 1, nextCol);
    else reg.columns.value.push(nextCol);
  }
  currentCol = nextCol;
}

function buildColumn(): Column {
  const p = props as any;
  const colProps = mergeColumnProps(p);
  const type = p.type ?? 'default';
  const title = p.label ?? '';
  stableKey = p.colKey || stableKey;
  const dataKey = p.dataKey || p.prop || (type !== 'default' ? `__${type}__` : stableKey);

  const headerVNode = slots.header
    ? () => slots.header!({ label: title, prop: p.prop }) as any
    : () => h('span', null, type === 'index' && !title ? '#' : title);

  // Parse width semantics.
  const widthSpec = getWidthSpecFromProps();
  // Apply pixel widths immediately; percent/flex/auto stay in metadata.
  if (widthSpec?.type === 'px') colProps.width = widthSpec.value;

  // Build the column definition.
  let col: Column;
  if (type === 'selection') {
    const width = colProps.width ?? 36;
    const api = ctx.selectionApi;
    const getRows = ctx.getRows ?? (() => []);
    const singleMode = api?.mode?.value === 'single';

    col = {
      key: dataKey,
      dataKey,
      title,
      width,
      align: 'center',
      sortable: false,
      ...colProps,
      headerCellRenderer: () => {
        if (singleMode) {
          // Hide the select-all checkbox in single-selection mode.
          return h('span', { style: 'display:inline-block;width:100%;height:1px;' });
        }
        const rows = getRows() || [];
        const allSel = rows.length > 0 && rows.every(r => api?.isSelected(r));
        const someSel = rows.some(r => api?.isSelected(r));
        // Label + DataTable select-cell click expand the hit target; keep the
        // checkbox optically centered in the narrow selection column.
        return h(
          'label',
          {
            class: 'choy-table-select-hit flex w-full cursor-pointer items-center justify-center',
            'data-no-row-click': '',
            onClick: (e: Event) => e.stopPropagation(),
          },
          [
            h('input', {
              type: 'checkbox',
              checked: allSel,
              indeterminate: !allSel && someSel,
              onChange: (e: Event) => api?.toggleAll(rows, !!(e.target as HTMLInputElement).checked),
            }),
          ],
        );
      },
      cellRenderer: ({ rowData }: any) =>
        h(
          'label',
          {
            class: 'choy-table-select-hit flex w-full cursor-pointer items-center justify-center',
            'data-no-row-click': '',
            onClick: (e: Event) => e.stopPropagation(),
          },
          [
            h('input', {
              type: 'checkbox',
              checked: api?.isSelected(rowData) ?? false,
              onChange: (e: Event) => api?.toggleRow(rowData, !!(e.target as HTMLInputElement).checked),
            }),
          ],
        ),
    };
  } else if (type === 'index') {
    // Floor matches PropertiesDefinition `w-11`; digit budget may raise in columnAdapter.
    const width = colProps.width ?? LIST_INDEX_COLUMN_MIN_WIDTH;
    const indexClass = 'tabular-nums text-muted-foreground';
    const indexHeader = slots.header
      ? headerVNode
      : () => h('span', { class: indexClass }, title || '#');
    col = {
      key: dataKey,
      dataKey,
      title: title || '#',
      width,
      align: 'end',
      sortable: false,
      ...colProps,
      // Keep type after spread so prop/dataKey keys still classify as index chrome.
      type: 'index',
      headerCellRenderer: indexHeader,
      cellRenderer: ({ rowData, rowIndex }: any) => {
        // Group detail rows prefer the per-group index (positive only).
        const gi = (rowData as any)?.groupIndex;
        if (typeof gi === 'number' && Number.isFinite(gi) && gi > 0) {
          return h('span', { class: indexClass }, String(Math.floor(gi)));
        }
        // Other rows fall back to the global row index with pagination offset.
        const raw = (ctx as any).baseIndex;
        const baseRaw = typeof raw === 'number' ? raw : Number(raw?.value ?? 1);
        const base =
          Number.isFinite(baseRaw) && baseRaw > 0 ? Math.floor(baseRaw) : 1;
        return h('span', { class: indexClass }, String(base + rowIndex));
      },
    };
  } else if (type === 'handle') {
    const width = colProps.width ?? 36;
    col = {
      key: dataKey,
      dataKey,
      title: title || '',
      width,
      align: 'center',
      sortable: false,
      ...colProps,
      headerCellRenderer: headerVNode,
      cellRenderer: ({ rowData, rowIndex }: any) => {
        const api = handleApi;
        const disabled = !api?.enabled?.value;
        return h(
          'span',
          {
            class: ['choy-list-handle inline-flex cursor-grab items-center justify-center text-muted-foreground select-none', disabled ? 'choy-list-handle--disabled pointer-events-none cursor-default opacity-35' : ''],
            draggable: disabled ? 'false' : 'true',
            title: disabled ? '' : 'Drag to reorder',
            onDragstart: (e: DragEvent) => {
              e.stopPropagation();
              // No API / disabled: cancel the drag; do not set a drag image.
              if (!api || !api.enabled.value) {
                e.preventDefault();
                return;
              }
              api.onDragStart(rowIndex, e);
              setListHandleDragImage(e);
            },
            onDragover: (e: DragEvent) => {
              e.stopPropagation();
              api?.onDragOver(rowIndex, e);
            },
            onDrop: (e: DragEvent) => {
              e.stopPropagation();
              void api?.onDrop(rowIndex, e);
            },
            onDragend: (e: DragEvent) => {
              e.stopPropagation();
              api?.onDragEnd();
            },
            onClick: (e: Event) => e.stopPropagation(),
          },
          [h('span', { class: 'choy-list-handle__grip text-sm leading-none tracking-tighter', 'aria-hidden': 'true' }, '⠿')]
        );
      },
    };
  } else {
    const cellSlot = typeof slots.default === 'function' ? slots.default : null;
    col = {
      key: dataKey,
      dataKey,
      title: title || '',
      ...colProps,
      headerCellRenderer: headerVNode,
      cellRenderer: ({ rowData, rowIndex, column }: any) => {
        if (cellSlot) return cellSlot({ row: rowData, column, $index: rowIndex, store: ctx.store }) as any;
        const path = p.prop || p.dataKey;
        let v = path ? getByPath(rowData, path) : undefined;

        // Grouped or aggregated rows may not carry raw field values, so fall back to metrics aliases.
        if (v == null && path && rowData) {
          const metrics = (rowData as any)?.metrics;
          if (metrics && typeof metrics === 'object') {
            // 1) Direct key match when the registered alias equals the field path.
            if (metrics[path] != null) v = metrics[path];
            // 2) Match a unique path__* alias or the special __count alias.
            if (v == null) {
              const candidates = Object.keys(metrics).filter(k => k === '__count' || k.startsWith(path + '__'));
              if (candidates.length === 1 && metrics[candidates[0]] != null) {
                v = metrics[candidates[0]];
              }
            }
          }
          // 3) Top-level mirrored aliases promoted by the executor, such as FinalAmount__sum.
          if (v == null) {
            const SUFFIXES = ['__sum', '__avg', '__min', '__max', '__count', '__count_distinct'];
            for (const suf of SUFFIXES) {
              const aliasKey = path + suf;
              if ((rowData as any)[aliasKey] != null) {
                v = (rowData as any)[aliasKey];
                break;
              }
            }
          }
        }

        const text = v == null ? '' : String(v);
        return h('span', { class: 'choy-vcell__text', title: text }, text);
      },
    };
  }

  // Persist explicit flex/auto/percent only; unset width stays fixed px via adapter size.
  const meta: TableColumnMeta = {};
  if (widthSpec && widthSpec.type !== 'px') {
    meta.widthSpec =
      widthSpec.type === 'percent'
        ? { type: 'percent' as const, ratio: widthSpec.ratio }
        : widthSpec.type === 'flex'
          ? { type: 'flex' as const, weight: widthSpec.weight }
          : { type: 'auto' as const };
  }
  const ft = String(props.fieldType || '').trim();
  if (ft) meta.fieldType = ft;
  if (props.headerInteractive) meta.headerInteractive = true;
  if (meta.widthSpec || meta.fieldType || meta.headerInteractive) {
    setTableColumnMeta(col, meta);
  }

  return col;
}
</script>

