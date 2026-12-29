<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyTree
    ref="treeRef"
    mode="select"
    density="nav"
    node-key="__id"
    :data="treeData"
    :props="treeProps"
    :lazy="lazy"
    :load="loadTreeNode"
    :default-expand-all="defaultExpandAll"
    :default-expanded-keys="defaultExpandedKeys"
    :empty-text="emptyTextResolved"
    :loading="loading"
    :aria-label="ariaLabel || undefined"
    v-model:selected-key="selectedKey"
    @select="onSelect"
    @expand-change="onExpandChange"
  >
    <template #default="{ data }">
      <slot name="node" :row="data?.raw" :label="data?.__label" :id="data?.__id">
        <span>{{ data?.__label }}</span>
      </slot>
    </template>
    <template v-if="$slots['node-actions']" #actions="{ data }">
      <slot name="node-actions" :row="data?.raw" :label="data?.__label" :id="data?.__id" />
    </template>
  </ChoyTree>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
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
    /** Expanded keys applied when `defaultExpandAll` is false. */
    defaultExpandedKeys?: string[];
    fetchLimit?: number;
    emptyText?: string;
    ariaLabel?: string;
    /** Prepend a synthetic "all records" root that is always a leaf. */
    showAll?: boolean;
    allKey?: string;
    allLabel?: string;
    /** Record ids omitted from the tree, including as parents of later loads. */
    excludeIds?: string[];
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
    defaultExpandedKeys: () => [],
    fetchLimit: 5000,
    emptyText: '',
    ariaLabel: '',
    showAll: false,
    allKey: 'all',
    allLabel: '',
    excludeIds: () => [],
  },
);

const selectedKey = defineModel<string | null>('selectedKey', { default: null });

const emit = defineEmits<{
  select: [data: TreeNode | null, info: { key: string; subtreeIds: string[] }];
  'expand-change': [keys: string[]];
}>();

const treeRef = ref<{
  getExpandedKeys?: () => string[];
  setExpandedKeys?: (keys: string[]) => void;
} | null>(null);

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

function excludedIdSet(): Set<string> {
  return new Set((props.excludeIds || []).map(id => String(id || '').trim()).filter(Boolean));
}

function toNode(rowInput: any): TreeNode | null {
  const row = rowInput && typeof rowInput === 'object' ? (rowInput as Record<string, any>) : null;
  if (!row) return null;
  const id = refId(row[props.nodeKeyField] ?? row.Id);
  if (!id || excludedIdSet().has(id)) return null;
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
    } else {
      await markLeafState(roots);
      if (version !== loadVersion) return;
    }
    treeData.value = withAll(roots);
    await nextTick();
    if (version !== loadVersion) return;
    await ensurePath(String(selectedKey.value || ''));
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
  if (props.lazy && children.length) await markLeafState(children);
  return children;
}

function findNode(nodes: TreeNode[] | undefined, id: string): TreeNode | null {
  if (!Array.isArray(nodes)) return null;
  for (const node of nodes) {
    if (node.__id === id) return node;
    const hit = findNode(node.children, id);
    if (hit) return hit;
  }
  return null;
}

/** Mark loaded nodes as leaves or parents with one ParentId-in Search. */
async function markLeafState(nodes: TreeNode[]): Promise<void> {
  const pending = nodes.filter(
    node => node.__id !== props.allKey && node.__leafKnown === undefined && !node.__childrenLoaded,
  );
  if (!pending.length) return;
  const ids = pending.map(node => node.__id);
  try {
    const rows = await searchRows(
      andCondition([[props.parentField, 'in', ids], ...toArray(props.condition)]),
    );
    const parentsWithKids = new Set<string>();
    for (const row of rows) {
      if (!toNode(row)) continue;
      const parentId = refId(row?.[props.parentField]);
      if (parentId) parentsWithKids.add(parentId);
    }
    const truncated = rows.length >= props.fetchLimit;
    for (const node of pending) {
      if (parentsWithKids.has(node.__id)) {
        node.__leafKnown = false;
      } else if (!truncated) {
        node.__leafKnown = true;
      }
    }
  } catch (e) {
    console.warn('[ChoyModelTree] leaf mark failed', e);
  }
}

/** Load ancestor children and expand the path to `id` so a deep link can reveal the node. */
async function ensurePath(id: string): Promise<void> {
  const key = String(id || '').trim();
  if (!key || (props.showAll && key === props.allKey)) return;
  if (excludedIdSet().has(key)) return;
  if (!props.lazy) return;
  const version = loadVersion;
  const seenExpanded = new Set(getExpandedKeys());
  const collapsedDuringLoad = new Set<string>();
  let lastExpanded = new Set(seenExpanded);
  const rememberExpanded = () => {
    const now = new Set(getExpandedKeys());
    for (const key of lastExpanded) {
      if (!now.has(key)) collapsedDuringLoad.add(key);
    }
    for (const key of now) {
      seenExpanded.add(key);
      collapsedDuringLoad.delete(key);
    }
    lastExpanded = now;
  };
  expandWatchers.add(rememberExpanded);
  try {
    const ancestors: string[] = [];
    let current = key;
    const seen = new Set<string>();
    while (!seen.has(current)) {
      seen.add(current);
      const loaded = findNode(treeData.value, current);
      let parentId = loaded?.raw ? refId(loaded.raw[props.parentField]) : '';
      if (!loaded) {
        const rows = await searchRows(
          andCondition([[props.nodeKeyField, '=', current], ...toArray(props.condition)]),
        );
        if (version !== loadVersion) return;
        rememberExpanded();
        if (!rows[0]) return;
        parentId = refId(rows[0]?.[props.parentField]);
      }
      if (!parentId) break;
      ancestors.unshift(parentId);
      current = parentId;
    }
    for (const ancestorId of ancestors) {
      const node = findNode(treeData.value, ancestorId);
      if (!node) return;
      await loadChildrenOf(node);
      if (version !== loadVersion) return;
      rememberExpanded();
    }
    if (!ancestors.length) return;
    await nextTick();
    if (version !== loadVersion) return;
    rememberExpanded();
    const currentExpanded = new Set(getExpandedKeys());
    const next = new Set(currentExpanded);
    for (const ancestorId of ancestors) {
      if (collapsedDuringLoad.has(ancestorId)) continue;
      if (seenExpanded.has(ancestorId) && !currentExpanded.has(ancestorId)) continue;
      next.add(ancestorId);
    }
    setExpandedKeys([...next]);
  } finally {
    expandWatchers.delete(rememberExpanded);
  }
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
    throw e;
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

const expandWatchers = new Set<() => void>();

function onExpandChange(keys: string[]): void {
  emit('expand-change', Array.isArray(keys) ? keys : []);
  for (const watcher of expandWatchers) watcher();
}

function getExpandedKeys(): string[] {
  return treeRef.value?.getExpandedKeys?.() || [];
}

function setExpandedKeys(keys: string[]): void {
  treeRef.value?.setExpandedKeys?.(keys);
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
  () =>
    [props.model, props.parentField, props.orderField, props.lazy, props.showAll, props.condition, props.excludeIds] as const,
  () => {
    void loadRoots();
  },
  { immediate: true, deep: true },
);

watch(
  () => selectedKey.value,
  (key) => {
    void ensurePath(String(key || ''));
  },
);

defineExpose({
  reload: loadRoots,
  collectSubtreeIds,
  hasKey,
  ensurePath,
  getExpandedKeys,
  setExpandedKeys,
});
</script>
