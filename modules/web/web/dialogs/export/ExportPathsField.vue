<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
    v-bind="$attrs"
    class="export-paths-field-host"
    :binding="binding"
    :label="label"
    :rules="rules"
    :formItemProps="formItemProps"
    :orientation="orientation"
    :vColumnProps="vColumnProps"
    :toView="toView"
    :fromView="fromView"
    :required="required"
    :readonly="readonly"
    :visible="visible"
    :cellVisible="cellVisible"
    :renderMode="renderMode"
    :showInlineError="showInlineError"
    :inline-error-space="inlineErrorSpace"
    :hide-label="hideLabel"
  >
    <template #edit="{ fieldValue }">
      <!--
        Fill the dialog body (h-full / min-h-0), not a fixed vh box: a taller fixed
        height gets clipped by the dialog overflow:hidden and the lists never scroll.
      -->
      <div
        class="export-paths-field grid h-full min-h-0 w-full min-w-0 grid-cols-2 gap-3 overflow-hidden"
        data-testid="export-paths-field"
      >
        <!-- Left: chrome fixed; only the tree scrolls -->
        <div
          class="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden rounded-md border border-border p-3"
          data-testid="export-paths-available"
        >
          <div class="shrink-0 text-sm font-medium text-foreground">{{ availableTitle }}</div>
          <div class="flex shrink-0 flex-wrap items-end gap-2">
            <Input
              v-model="searchQuery"
              type="search"
              class="min-w-[10rem] flex-1"
              :placeholder="searchPlaceholder"
              data-testid="export-paths-search"
              :disabled="treeReadonly"
            />
            <slot name="left-toolbar" />
          </div>
          <div
            v-if="loading"
            class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-3 text-sm text-muted-foreground"
            data-testid="export-paths-loading"
          >
            {{ loadingText || _t('Loading…') }}
          </div>
          <div
            v-else
            class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
            data-testid="export-paths-tree-scroll"
          >
            <RelationTree
              class="export-paths-field__tree"
              :data="filteredNodes"
              node-key="path"
              :props="treeProps"
              :show-checkbox="false"
              :default-expand-all="false"
              :expand-on-click-node="true"
              :lazy="!!loadChildren"
              :load="loadChildren ? onLazyLoad : undefined"
              :empty-text="emptyText || _t('No fields')"
              @node-dblclick="(data) => addPath(fieldValue, data)"
            >
              <template #default="{ data }">
                <div class="flex min-w-0 flex-1 items-center gap-1 pe-1">
                  <span class="min-w-0 flex-1 truncate">{{ nodeLabel(data) }}</span>
                  <button
                    v-if="canAddPath(fieldValue, data)"
                    type="button"
                    class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                    data-testid="export-paths-add"
                    :aria-label="addAriaLabel"
                    :disabled="treeReadonly"
                    @click.stop="addPath(fieldValue, data)"
                    @dblclick.stop
                  >
                    <Plus class="size-3.5" aria-hidden="true" />
                  </button>
                </div>
              </template>
            </RelationTree>
          </div>
        </div>

        <!-- Right: chrome + template bar fixed; only ordered list scrolls -->
        <div
          class="flex min-h-0 min-w-0 flex-col gap-2 overflow-hidden rounded-md border border-border p-3"
          data-testid="export-paths-selected"
        >
          <div class="shrink-0 text-sm font-medium text-foreground">{{ selectedTitle }}</div>
          <div v-if="$slots['right-toolbar']" class="shrink-0 flex flex-col gap-2">
            <slot name="right-toolbar" />
          </div>
          <ul
            class="export-paths-field__ordered min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain"
            data-testid="export-paths-ordered"
          >
            <li
              v-for="(row, index) in orderedRows(fieldValue)"
              :key="row.path"
              class="flex items-center gap-1 rounded-sm border border-transparent px-1 py-0.5 text-sm hover:border-border"
              :class="{
                'opacity-60': reorder.draggingIndex.value === index,
                'bg-muted/60': reorder.overIndex.value === index,
              }"
              data-testid="export-paths-ordered-row"
              @dragover="reorder.onDragOver(index, $event)"
              @drop="onDrop(fieldValue, index, $event)"
            >
              <button
                type="button"
                class="inline-flex size-6 shrink-0 cursor-grab items-center justify-center rounded-sm text-muted-foreground hover:bg-muted active:cursor-grabbing"
                draggable="true"
                data-testid="export-paths-reorder-handle"
                :aria-label="reorderAriaLabel"
                :disabled="treeReadonly"
                @dragstart="onReorderDragStart(fieldValue, index, $event)"
                @dragend="reorder.onDragEnd"
              >
                <GripVertical class="size-3.5" aria-hidden="true" />
              </button>
              <span class="min-w-0 flex-1 truncate">
                {{ pathLabel(row.path) }}
              </span>
              <button
                type="button"
                class="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                data-testid="export-paths-remove"
                :aria-label="removeAriaLabel"
                :disabled="treeReadonly"
                @click="removePath(fieldValue, row.path)"
              >
                <Trash2 class="size-3.5" aria-hidden="true" />
              </button>
            </li>
            <li
              v-if="orderedRows(fieldValue).length === 0"
              class="px-1 py-3 text-sm text-muted-foreground"
              data-testid="export-paths-ordered-empty"
            >
              {{ selectedEmptyText }}
            </li>
          </ul>
        </div>
      </div>
    </template>
    <template #display="{ fieldValue }">
      <span class="text-sm text-foreground" data-testid="export-paths-display">
        {{ displaySummary(fieldValue().value) }}
      </span>
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import type { RuleItem } from 'async-validator';
import { GripVertical, Plus, Trash2 } from 'lucide-vue-next';
import type { BaseModel } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import type { CommitStrategy } from '@/web/web/composables/useBufferedCommit';
import ChoyFieldBase, {
  type ChoyInlineErrorSpace,
  type FieldStateExpr,
  type FormItemProps,
} from '@/web/web/components/field/ChoyFieldBase.vue';
import RelationTree from '@/web/web/components/internal/RelationTree.vue';
import Input from '@/web/web/components/vendor/ui/input/Input.vue';
import {
  setListHandleDragImage,
  useListHandleReorder,
} from '@/web/web/composables/useListHandleReorder';
import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';
import {
  appendExportPath,
  moveExportPath,
  removeExportPath,
} from '@/web/web/dialogs/export/exportPathsSelection';
import { createTranslate } from '@/web/web/i18n';

export type ExportPathsNode = {
  path: string;
  label: string;
  children?: ExportPathsNode[];
  isLeaf?: boolean;
  expandable?: boolean;
};

export type ExportPathsLoadChildren = (
  data: ExportPathsNode,
) => ExportPathsNode[] | Promise<ExportPathsNode[]>;

type PathRow = { path: string; Sequence: number };

const { _t } = createTranslate('web', { scope: 'web/dialogs/export/ExportPathsField' });

defineOptions({ name: 'ExportPathsField', inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<BaseModel> | null;
    prop?: string;
    binding?: UseField<BaseModel, string[]>;
    label?: string;
    rules?: RuleItem[];
    formItemProps?: FormItemProps;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, unknown>;
    toView?: (v: string[]) => unknown;
    fromView?: (v: unknown) => string[];
    required?: FieldStateExpr<BaseModel, string[]>;
    readonly?: FieldStateExpr<BaseModel, string[]>;
    visible?: FieldStateExpr<BaseModel, string[]>;
    cellVisible?: FieldStateExpr<BaseModel, string[]>;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    inlineErrorSpace?: ChoyInlineErrorSpace;
    bufferStrategy?: CommitStrategy;
    hideLabel?: boolean;
    nodes?: ExportPathsNode[];
    loading?: boolean;
    loadingText?: string;
    emptyText?: string;
    availableTitle?: string;
    selectedTitle?: string;
    selectedEmptyText?: string;
    searchPlaceholder?: string;
    /** When set, expandable nodes load children via RelationTree lazy expand. */
    loadChildren?: ExportPathsLoadChildren;
  }>(),
  {
    orientation: 'vertical',
    nodes: () => [],
    loading: false,
    prop: 'FieldPaths',
  },
);

const binding = (props.binding ??
  useField({
    store: props.store as any,
    prop: props.prop as any,
  })) as UseField<BaseModel, string[]>;

const searchQuery = ref('');
const treeProps = { label: 'label', children: 'children', isLeaf: 'isLeaf' };
const loadChildren = computed(() => props.loadChildren);

const availableTitle = computed(() => props.availableTitle || _t('Available fields'));
const selectedTitle = computed(() => props.selectedTitle || _t('Fields to export'));
const selectedEmptyText = computed(() => props.selectedEmptyText || _t('Add fields with +'));
const searchPlaceholder = computed(() => props.searchPlaceholder || _t('Search…'));
const addAriaLabel = computed(() => _t('Add field'));
const removeAriaLabel = computed(() => _t('Remove field'));
const reorderAriaLabel = computed(() => _t('Reorder field'));

const treeReadonly = computed(() => props.readonly === true);

const labelByPath = computed(() => {
  const map = new Map<string, string>();
  const walk = (nodes: ExportPathsNode[] | undefined) => {
    if (!nodes) return;
    for (const node of nodes) {
      const path = String(node.path ?? '').trim();
      if (path) map.set(path, String(node.label || path));
      walk(node.children);
    }
  };
  walk(props.nodes);
  return map;
});

function nodeLabel(data: ExportPathsNode | null | undefined): string {
  if (!data) return '';
  return String(data.label || data.path || '');
}

function pathLabel(path: string): string {
  return labelByPath.value.get(path) || path;
}

function pathOf(data: ExportPathsNode | null | undefined): string {
  return String(data?.path ?? '').trim();
}

/** Show + only when the path is present and not already in the ordered selection. */
function canAddPath(
  fieldValue: () => { value: unknown },
  data: ExportPathsNode | null | undefined,
): boolean {
  const path = pathOf(data);
  if (!path) return false;
  return !readPaths(fieldValue().value).includes(path);
}

function filterNodes(nodes: ExportPathsNode[], query: string): ExportPathsNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const out: ExportPathsNode[] = [];
  for (const node of nodes) {
    const selfMatch =
      String(node.label || '')
        .toLowerCase()
        .includes(q) ||
      String(node.path || '')
        .toLowerCase()
        .includes(q);
    const children = node.children?.length ? filterNodes(node.children, query) : [];
    if (selfMatch || children.length) {
      out.push({
        ...node,
        // Keep undefined children for expandable stubs so lazy load still works.
        ...(children.length ? { children } : node.children !== undefined ? { children: node.children } : {}),
      });
    }
  }
  return out;
}

const filteredNodes = computed(() => filterNodes(props.nodes || [], searchQuery.value));

function onLazyLoad(
  node: { data?: ExportPathsNode },
  resolve: (children: ExportPathsNode[]) => void,
): void {
  const loader = props.loadChildren;
  if (!loader) {
    resolve([]);
    return;
  }
  void Promise.resolve(loader(node.data as ExportPathsNode))
    .then(rows => resolve(Array.isArray(rows) ? rows : []))
    .catch(() => resolve([]));
}

function readPaths(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return normalizeExportFieldPaths(raw.map(String));
}

const toView = (raw: any) => readPaths(raw);
const fromView = (v: any) => readPaths(v);

function orderedRows(fieldValue: () => { value: unknown }): PathRow[] {
  return readPaths(fieldValue().value).map((path, index) => ({ path, Sequence: index + 1 }));
}

function writePaths(fieldValue: () => { value: unknown }, paths: string[]) {
  const normalized = normalizeExportFieldPaths(paths);
  fieldValue().value = normalized as any;
  // Keep explicit store in sync when the host also passed :store (wizard UiModel).
  const store = props.store as { setField?: (name: string, value: unknown) => void } | null;
  if (store?.setField && props.prop) {
    store.setField(String(props.prop), normalized);
  }
}

function addPath(fieldValue: () => { value: unknown }, data: ExportPathsNode | null | undefined) {
  const path = String(data?.path ?? '').trim();
  if (!path || treeReadonly.value) return;
  writePaths(fieldValue, appendExportPath(readPaths(fieldValue().value), path));
}

function removePath(fieldValue: () => { value: unknown }, path: string) {
  if (treeReadonly.value) return;
  writePaths(fieldValue, removeExportPath(readPaths(fieldValue().value), path));
}

const reorderRows = ref<PathRow[]>([]);
const reorderEnabled = ref(true);

const reorder = useListHandleReorder<PathRow>({
  rows: () => reorderRows.value,
  enabled: reorderEnabled,
  handleField: 'Sequence',
  onReorder(rows) {
    reorderRows.value = rows;
  },
});

function onReorderDragStart(fieldValue: () => { value: unknown }, index: number, event: DragEvent) {
  if (treeReadonly.value) {
    event.preventDefault();
    return;
  }
  reorderRows.value = orderedRows(fieldValue);
  reorder.onDragStart(index, event);
  // Ghost the whole ordered row (not just the grip) so drop targets feel stable.
  setListHandleDragImage(event);
}

async function onDrop(fieldValue: () => { value: unknown }, index: number, event: DragEvent) {
  if (treeReadonly.value) {
    reorder.onDragEnd();
    return;
  }
  const from = reorder.draggingIndex.value;
  event.preventDefault();
  reorder.onDragEnd();
  if (from == null || from === index) return;
  writePaths(fieldValue, moveExportPath(readPaths(fieldValue().value), from, index));
}

function displaySummary(raw: unknown): string {
  const paths = readPaths(raw);
  if (!paths.length) return _t('No fields selected');
  if (paths.length <= 3) return paths.map(pathLabel).join(', ');
  return _t('%count fields').replace('%count', String(paths.length));
}
</script>
