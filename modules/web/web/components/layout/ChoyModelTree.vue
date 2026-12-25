<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyTree
    mode="select"
    density="nav"
    node-key="__id"
    :data="treeData"
    :props="treeProps"
    :lazy="lazy"
    :load="loadTreeNode"
    :default-expand-all="defaultExpandAll"
    :empty-text="emptyTextResolved"
    :loading="loading"
    :aria-label="ariaLabel || undefined"
    v-model:selected-key="selectedKey"
    @select="onSelect"
  >
    <template #default="{ data }">
      <slot name="node" :row="data?.raw" :label="data?.__label" :id="data?.__id">
        <span>{{ data?.__label }}</span>
      </slot>
    </template>
  </ChoyTree>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import { createTranslate } from '@/web/web/i18n';
import ChoyTree from './ChoyTree.vue';

defineOptions({ name: 'ChoyModelTree' });

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyModelTree' });

type QueryCondition = unknown;

type TreeNode = {
  __id: string;
  __label: string;
  __order: number;
  __leafKnown?: boolean;
  __childrenLoaded?: boolean;
  raw: Record<string, any> | null;
  children?: TreeNode[];
};

const props = withDefaults(
  defineProps<{
    /** Fully qualified model name, e.g. sandbox.SandboxCategory. */
    model: string;
    /** Parent ManyToOne field. Defaults to ParentId (covers Company / Category). */
    parentField?: string;
    labelField?: string | string[];
    /** Numeric sibling order field. Omit or leave empty to sort by label. */
    orderField?: string;
    nodeKeyField?: string;
    fields?: string[];
    condition?: QueryCondition | QueryCondition[];
    lazy?: boolean;
    defaultExpandAll?: boolean;
    fetchLimit?: number;
    emptyText?: string;
    ariaLabel?: string;
    /** Prepend a synthetic "all records" root that is always a leaf. */
    showAll?: boolean;
    allKey?: string;
    allLabel?: string;
  }>(),
  {
    parentField: 'ParentId',
    labelField: () => ['Name', 'Title', 'DisplayName', 'Code', 'Id'],
    orderField: '',
    nodeKeyField: 'Id',
    fields: () => [],
    condition: undefined,
    lazy: true,
    defaultExpandAll: false,
    fetchLimit: 5000,
    emptyText: '',
    ariaLabel: '',
    showAll: false,
    allKey: 'all',
    allLabel: '',
  },
);

const selectedKey = defineModel<string | null>('selectedKey', { default: null });

const emit = defineEmits<{
  select: [data: TreeNode | null, info: { key: string; subtreeIds: string[] }];
}>();

const treeProps = { label: '__label', children: 'children', isLeaf: '__leafKnown' } as const;
const treeData = ref<TreeNode[]>([]);
const loading = ref(false);
let loadVersion = 0;

const emptyTextResolved = computed(() => props.emptyText || _t('No data'));
const allLabelResolved = computed(() => props.allLabel || _t('All'));

const labelFields = computed(() => {
  const raw = props.labelField;
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map(x => String(x || '').trim()).filter(Boolean);
});

const loadFields = computed(() => {
  const set = new Set<string>(['Id', props.nodeKeyField, props.parentField]);
  const orderField = String(props.orderField || '').trim();
  if (orderField) set.add(orderField);
  for (const f of labelFields.value) set.add(f);
  for (const f of props.fields || []) {
    const key = String(f || '').trim();
    if (key) set.add(key);
  }
  return Array.from(set).filter(Boolean);
});

function toArray<T>(v: T | T[] | undefined | null): T[] {
  if (v == null) return [];
  return Array.isArray(v) ? v : [v];
}

function refId(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'object') {
    const obj = v as { toEntity?: () => unknown; Id?: unknown };
    if (typeof obj.toEntity === 'function') return refId(obj.toEntity());
    if (obj.Id != null) return String(obj.Id);
  }
  return String(v);
}

function resolveLabel(row: Record<string, any>): string {
  for (const f of labelFields.value) {
    const s = String(row?.[f] ?? '').trim();
    if (s) return s;
  }
  return refId(row?.[props.nodeKeyField]);
}

function toNode(rowInput: any): TreeNode | null {
  const row = rowInput && typeof rowInput === 'object' ? (rowInput as Record<string, any>) : null;
  if (!row) return null;
  const id = refId(row[props.nodeKeyField] ?? row.Id);
  if (!id) return null;
  const orderField = String(props.orderField || '').trim();
  const orderVal = orderField ? Number(row[orderField]) : NaN;
  return {
    __id: id,
    __label: resolveLabel(row),
    __order: Number.isFinite(orderVal) ? orderVal : 0,
    raw: row,
  };
}

function sortNodes(nodes: TreeNode[]): void {
  nodes.sort((a, b) => {
    if (a.__order !== b.__order) return a.__order - b.__order;
    return a.__label.localeCompare(b.__label);
  });
}

function allNode(): TreeNode {
  return {
    __id: props.allKey,
    __label: allLabelResolved.value,
    __order: -1,
    __leafKnown: true,
    __childrenLoaded: true,
    raw: null,
    children: [],
  };
}

function withAll(roots: TreeNode[]): TreeNode[] {
  return props.showAll ? [allNode(), ...roots] : roots;
}

function modelStore() {
  return createModelStore(props.model);
}

async function searchRows(condition: unknown): Promise<any[]> {
  const store = modelStore();
  const rows = await store.Search(condition as any, {
    fields: loadFields.value as any,
    limit: props.fetchLimit,
  } as any);
  return Array.isArray(rows) ? rows : [];
}

function andCondition(parts: unknown[]): unknown {
  const cleaned = parts.filter(Boolean);
  if (!cleaned.length) return [];
  if (cleaned.length === 1) return cleaned[0];
  return { And: cleaned };
}

async function loadRoots(): Promise<void> {
  const version = ++loadVersion;
  loading.value = true;
  try {
    const condition = andCondition([
      [props.parentField, 'is', null],
      ...toArray(props.condition),
    ]);
    const rows = await searchRows(condition);
    if (version !== loadVersion) return;
    const roots = rows.map(toNode).filter(Boolean) as TreeNode[];
    sortNodes(roots);
    if (!props.lazy) {
      await preloadChildren(roots);
      if (version !== loadVersion) return;
    }
    treeData.value = withAll(roots);
  } catch (e) {
    console.warn('[ChoyModelTree] load roots failed', e);
    treeData.value = withAll([]);
  } finally {
    if (version === loadVersion) loading.value = false;
  }
}

async function loadChildrenOf(node: TreeNode): Promise<TreeNode[]> {
  if (node.__childrenLoaded && Array.isArray(node.children)) return node.children;
  if (node.__id === props.allKey) {
    node.children = [];
    node.__childrenLoaded = true;
    node.__leafKnown = true;
    return [];
  }
  const condition = andCondition([
    [props.parentField, '=', node.__id],
    ...toArray(props.condition),
  ]);
  const rows = await searchRows(condition);
  const children = rows.map(toNode).filter(Boolean) as TreeNode[];
  sortNodes(children);
  node.children = children;
  node.__childrenLoaded = true;
  node.__leafKnown = children.length === 0;
  return children;
}

async function preloadChildren(nodes: TreeNode[]): Promise<void> {
  for (const node of nodes) {
    const children = await loadChildrenOf(node);
    if (children.length) await preloadChildren(children);
  }
}

async function loadTreeNode(node: any, resolve: (rows: TreeNode[]) => void): Promise<void> {
  const data = node?.data as TreeNode | undefined;
  if (!data || !props.lazy) {
    resolve([]);
    return;
  }
  try {
    resolve(await loadChildrenOf(data));
  } catch (e) {
    console.warn('[ChoyModelTree] lazy load failed', e);
    data.children = [];
    data.__childrenLoaded = true;
    data.__leafKnown = true;
    resolve([]);
  }
}

/** True when `id` is the synthetic All node or a record matching nodeKeyField. */
async function hasKey(id: string): Promise<boolean> {
  const key = String(id || '').trim();
  if (!key) return false;
  if (props.showAll && key === props.allKey) return true;
  const rows = await searchRows(
    andCondition([[props.nodeKeyField, '=', key], ...toArray(props.condition)]),
  );
  return rows.length > 0;
}

/** Walk descendants by parentField Search; includes `rootId`. */
async function collectSubtreeIds(rootId: string): Promise<string[]> {
  const ids = [rootId];
  let frontier = [rootId];
  const seen = new Set(ids);
  while (frontier.length) {
    const condition = andCondition([
      [props.parentField, 'in', frontier],
      ...toArray(props.condition),
    ]);
    const rows = await searchRows(condition);
    const next: string[] = [];
    for (const row of rows) {
      const id = refId(row?.[props.nodeKeyField] ?? row?.Id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
      next.push(id);
    }
    frontier = next;
  }
  return ids;
}

async function onSelect(data: TreeNode): Promise<void> {
  const key = String(data?.__id || '');
  if (!key || key === props.allKey) {
    emit('select', data, { key: key || props.allKey, subtreeIds: [] });
    return;
  }
  try {
    const subtreeIds = await collectSubtreeIds(key);
    emit('select', data, { key, subtreeIds });
  } catch (e) {
    console.warn('[ChoyModelTree] collect subtree failed', e);
    emit('select', data, { key, subtreeIds: [key] });
  }
}

watch(
  () => [props.model, props.parentField, props.orderField, props.lazy, props.showAll, props.condition] as const,
  () => {
    void loadRoots();
  },
  { immediate: true, deep: true },
);

defineExpose({
  reload: loadRoots,
  collectSubtreeIds,
  hasKey,
});
</script>
