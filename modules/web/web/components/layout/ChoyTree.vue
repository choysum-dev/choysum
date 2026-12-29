<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    ref="rootEl"
    data-anchor="choy.tree"
    role="tree"
    :tabindex="visibleRows.length ? -1 : 0"
    :aria-label="ariaLabel || undefined"
    :data-density="density"
    :class="cn('choy-tree', navDensity ? 'choy-tree--nav' : '', props.class)"
    @focus="onTreeFocus"
    @keydown="onTreeKeydown"
  >
    <div
      v-if="loading && !visibleRows.length"
      class="choy-tree__status px-2 py-3 text-sm text-muted-foreground"
    >
      {{ loadingText }}
    </div>
    <div
      v-else-if="!visibleRows.length"
      class="choy-tree__status px-2 py-3 text-sm text-muted-foreground"
    >
      {{ emptyTextResolved }}
    </div>
    <ul
      v-else
      class="choy-tree__list m-0 list-none p-0"
    >
      <li
        v-for="row in visibleRows"
        :key="row.key"
        class="choy-tree__item"
        role="treeitem"
        :tabindex="row.key === tabbableKey ? 0 : -1"
        :aria-expanded="row.isLeaf ? undefined : row.expanded ? 'true' : 'false'"
        :aria-selected="
          mode === 'select' && isNodeSelectable(row.data)
            ? row.key === selectedKey
              ? 'true'
              : 'false'
            : undefined
        "
        :data-node-key="row.key"
        :data-focused="row.key === focusedKey ? 'true' : undefined"
        @focus="onRowFocus(row)"
      >
        <div
          class="choy-tree__row relative flex cursor-pointer items-center gap-1 text-sm"
          :class="rowClass(row)"
          :style="rowPadStyle(row)"
          @click="onRowClick(row, $event)"
          @dblclick="onRowDblClick(row, $event)"
        >
          <template v-for="(continues, guideIndex) in row.guides" :key="`${row.key}-guide-${guideIndex}`">
            <span
              v-if="continues || guideIndex === row.guides.length - 1"
              class="choy-tree__guide pointer-events-none absolute top-0 bottom-0"
              :class="{
                'choy-tree__guide--continue': continues,
                'choy-tree__guide--elbow': guideIndex === row.guides.length - 1,
              }"
              :style="guideStyle(guideIndex)"
              aria-hidden="true"
            />
          </template>
          <button
            v-if="!row.isLeaf"
            type="button"
            tabindex="-1"
            class="choy-tree__expand inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground"
            :class="navDensity ? '' : 'hover:bg-muted'"
            :aria-expanded="row.expanded ? 'true' : 'false'"
            :aria-label="row.expanded ? collapseLabel : expandLabel"
            @click.stop="toggleExpanded(row.key)"
          >
            <ChevronRight
              class="choy-tree__expand-icon size-3.5 transition-transform duration-150 ease-in-out"
              :class="row.expanded ? 'rotate-90' : 'rtl:rotate-180'"
              aria-hidden="true"
            />
          </button>
          <span v-else class="inline-block size-5 shrink-0" aria-hidden="true" />
          <Checkbox
            v-if="mode === 'check'"
            class="choy-tree__checkbox"
            tabindex="-1"
            :model-value="checkboxDisplayState(row.data)"
            :disabled="checkboxDisabled"
            @update:model-value="(v) => onCheckboxChange(row, v === true)"
            @click.stop
          />
          <div
            class="choy-tree__label min-w-0 flex-1 truncate"
            :title="row.label"
          >
            <slot name="default" :node="toTreeNodeProxy(row)" :data="row.data">
              {{ row.label }}
            </slot>
          </div>
          <div
            v-if="$slots.actions"
            class="choy-tree__actions shrink-0"
            data-slot="tree-node-actions"
            @click.stop
            @dblclick.stop
            @keydown.stop
          >
            <slot name="actions" :node="toTreeNodeProxy(row)" :data="row.data" />
          </div>
          <span
            v-if="row.loadingChildren"
            class="choy-tree__node-loading shrink-0 text-xs text-muted-foreground"
          >
            …
          </span>
        </div>
      </li>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { cn, type ClassValue } from '../../lib/utils';
import Checkbox from '../vendor/ui/checkbox/Checkbox.vue';
import { createTranslate } from '@/web/web/i18n';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';

export type ChoyTreeMode = 'select' | 'check';
/** `default` is compact form/dialog chrome; `nav` is lighter collection-tree chrome. */
export type ChoyTreeDensity = 'default' | 'nav';

export type ChoyTreePropsMap = {
  label?: string;
  children?: string;
  isLeaf?: string;
  /** Node field that is false when the row is a folder, not a select target. */
  selectable?: string;
};

/** Return false to treat the node as a folder: click toggles expand and does not select. */
export type ChoyTreeSelectableFn = (data: any) => boolean;

export type ChoyTreeLoadFn = (
  node: ChoyTreeNodeProxy,
  resolve: (children: any[]) => void,
) => void | Promise<void>;

/** Lazy tree node surface used by relation fields and model trees. */
export type ChoyTreeNodeProxy = {
  level: number;
  data: any;
  expanded: boolean;
  expand: () => void;
  collapse: () => void;
};

type VisibleRow = {
  key: string;
  data: any;
  label: string;
  depth: number;
  level: number;
  expanded: boolean;
  isLeaf: boolean;
  loadingChildren: boolean;
  /** Ancestor guide columns; true when that ancestor still has later siblings. */
  guides: boolean[];
};

type CheckboxDisplayState = boolean | 'indeterminate';

type TreeKeyEvent = {
  key: string;
  preventDefault?: () => void;
  target?: EventTarget | null;
};

defineOptions({ name: 'ChoyTree' });

const { _t } = createTranslate('web', { scope: 'web/components/layout/ChoyTree' });

/**
 * Presentational tree: expand/lazy-load, select or checkbox.
 * Does not fetch model records; hosts supply `data` and optional `load`.
 *
 * Check mode: `checkedSet` is the stored selection.
 * When checkStrictly=false, checking a node cascades down into descendants.
 * Upward parent state is display-only and never invents a parent id.
 *
 * Keyboard: Tab enters a treeitem; arrows move / expand / collapse; Enter selects a selectable node
 * or toggles a folder. Changing selectedKey expands that node's ancestor path.
 * Lazy mode loads children when a node expands, when expanded keys are restored, and
 * when a selected path is revealed. Already-expanded nodes with unknown children still load.
 * Collapse still hides a selected descendant.
 * Selectable defaults to every node; folders skip selectedKey and toggle expand on row click.
 */
const props = withDefaults(
  defineProps<{
    class?: ClassValue;
    data?: any[];
    nodeKey?: string;
    props?: ChoyTreePropsMap;
    lazy?: boolean;
    load?: ChoyTreeLoadFn;
    /** `select` highlights one node; `check` shows checkboxes. */
    mode?: ChoyTreeMode;
    checkStrictly?: boolean;
    defaultExpandAll?: boolean;
    /** Node keys expanded on first paint and whenever `data` is replaced. */
    defaultExpandedKeys?: string[];
    expandOnClickNode?: boolean;
    /**
     * When set, only nodes that return true can become selectedKey.
     * Folder nodes (false) toggle expand on row click and keep the current selection.
     */
    isSelectable?: ChoyTreeSelectableFn;
    emptyText?: string;
    loading?: boolean;
    /** When true, checkboxes render current state but cannot be toggled. */
    checkboxDisabled?: boolean;
    ariaLabel?: string;
    /**
     * `default` keeps compact rows for field/dialog trees.
     * `nav` uses lighter collection-tree chrome, distinct from sidebar menu rows.
     */
    density?: ChoyTreeDensity;
  }>(),
  {
    data: () => [],
    nodeKey: '__id',
    props: () => ({ label: '__label', children: 'children', isLeaf: '__leafKnown' }),
    lazy: false,
    mode: 'select',
    checkStrictly: true,
    defaultExpandAll: false,
    defaultExpandedKeys: () => [],
    expandOnClickNode: false,
    emptyText: '',
    loading: false,
    checkboxDisabled: false,
    ariaLabel: '',
    density: 'default',
  },
);

const selectedKey = defineModel<string | null>('selectedKey', { default: null });

const emit = defineEmits<{
  check: [
    data: any,
    info: { checkedKeys: string[]; checkedNodes: any[]; halfCheckedKeys: string[] },
  ];
  select: [data: any, node: ChoyTreeNodeProxy, event: MouseEvent];
  'node-click': [data: any, node: ChoyTreeNodeProxy, treeNode: null, event: MouseEvent];
  'node-dblclick': [data: any, node: ChoyTreeNodeProxy, treeNode: null, event: MouseEvent];
  /** Current expanded node keys after expand, collapse, or `setExpandedKeys`. */
  'expand-change': [keys: string[]];
}>();

const rootEl = ref<HTMLElement | null>(null);
const focusedKey = ref('');

const labelKey = computed(() => String(props.props?.label || '__label'));
const childrenKey = computed(() => String(props.props?.children || 'children'));
const isLeafKey = computed(() => String(props.props?.isLeaf || '__leafKnown'));
const selectableKey = computed(() => String(props.props?.selectable || '').trim());
const keyField = computed(() => String(props.nodeKey || '__id'));
const emptyTextResolved = computed(() => props.emptyText || _t('No data'));
const loadingText = computed(() => _t('Loading…'));
const expandLabel = computed(() => _t('Expand'));
const collapseLabel = computed(() => _t('Collapse'));
const navDensity = computed(() => props.density === 'nav');

const TREE_INDENT_PX = 20;
const TREE_GUIDE_CENTER_PX = 10;
const TREE_ELBOW_PX = TREE_INDENT_PX - TREE_GUIDE_CENTER_PX;

/** Nav rows pad 8px plus one indent per depth; compact rows only indent. */
function rowPadStyle(row: VisibleRow): Record<string, string> {
  if (navDensity.value) {
    return {
      paddingInlineStart: `${8 + row.depth * TREE_INDENT_PX}px`,
      paddingInlineEnd: '8px',
    };
  }
  return { paddingInlineStart: `${row.depth * TREE_INDENT_PX}px` };
}

/** Place a guide under the expand chevron of the ancestor at `guideIndex`. */
function guideStyle(guideIndex: number): Record<string, string> {
  const base = navDensity.value ? 8 : 0;
  return {
    insetInlineStart: `${base + guideIndex * TREE_INDENT_PX + TREE_GUIDE_CENTER_PX}px`,
    marginInlineStart: '-0.5px',
    '--choy-tree-elbow': `${TREE_ELBOW_PX}px`,
  };
}

/** True unless the host marks the node as a non-selectable folder. */
function isNodeSelectable(data: any): boolean {
  if (typeof props.isSelectable === 'function') {
    return props.isSelectable(data) !== false;
  }
  const key = selectableKey.value;
  if (key && data && typeof data === 'object' && key in data) {
    return (data as Record<string, unknown>)[key] !== false;
  }
  return true;
}

/** Hover / selected chrome for the current density. Compact trees keep the persistent focus ring. */
function rowClass(row: VisibleRow): Record<string, boolean> {
  const selected =
    props.mode === 'select' && isNodeSelectable(row.data) && row.key === selectedKey.value;
  if (navDensity.value) {
    return {
      'h-7 rounded-sm': true,
      'hover:bg-muted/50': !selected,
      'bg-muted font-medium text-foreground hover:bg-muted': selected,
    };
  }
  return {
    'rounded-sm py-0.5 hover:bg-muted': true,
    'bg-muted font-medium': selected,
    'ring-1 ring-ring': row.key === focusedKey.value,
  };
}

const expandedSet = reactive(new Set<string>());
/** Explicit selection written by the host / user (M2M values). */
const checkedSet = reactive(new Set<string>());
const loadingChildKeys = reactive(new Set<string>());
/** Children injected by lazy `load` when the host has not written them onto `data` yet. */
const lazyChildren = ref<Record<string, any[]>>({});
const childLoadInflight = new Map<string, Promise<void>>();
const failedChildKeys = new Set<string>();
let hydrateQueue: Promise<void> = Promise.resolve();
/** True while `defaultExpandAll` should keep opening newly loaded lazy parents. */
let allowExpandAll = false;
/** Bumped on collapse / explicit key replace so a stale selected-path reveal cannot reopen nodes. */
let revealEpoch = 0;
/** Bumped when `data` is replaced so a stale lazy load cannot rewrite expansion. */
let dataEpoch = 0;

function nodeKeyOf(data: any): string {
  const raw = data?.[keyField.value];
  return raw == null ? '' : String(raw);
}

function nodeLabelOf(data: any): string {
  const raw = data?.[labelKey.value];
  return raw == null ? nodeKeyOf(data) : String(raw);
}

function childrenOf(data: any): any[] | undefined {
  const key = nodeKeyOf(data);
  if (key && Object.prototype.hasOwnProperty.call(lazyChildren.value, key)) {
    return lazyChildren.value[key];
  }
  const raw = data?.[childrenKey.value];
  return Array.isArray(raw) ? raw : undefined;
}

function isLeafOf(data: any): boolean {
  const flag = data?.[isLeafKey.value];
  if (flag === true) return true;
  if (flag === false) return false;
  const kids = childrenOf(data);
  if (Array.isArray(kids)) return kids.length === 0 && !props.lazy;
  return !props.lazy;
}

function collectKeys(nodes: any[] | undefined, out: string[]): void {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    const k = nodeKeyOf(n);
    if (k) out.push(k);
    collectKeys(childrenOf(n), out);
  }
}

/** Collapse a node and keep focus on it even when the selected descendant is hidden. */
function collapseKey(key: string): void {
  allowExpandAll = false;
  revealEpoch += 1;
  expandedSet.delete(key);
  focusRow(key);
  notifyExpanded();
}

function findPath(
  nodes: any[] | undefined,
  target: string,
  ancestors: Array<{ key: string; data: any; level: number }>,
): Array<{ key: string; data: any; level: number }> | null {
  if (!Array.isArray(nodes)) return null;
  for (const data of nodes) {
    const key = nodeKeyOf(data);
    if (!key) continue;
    const level = ancestors.length + 1;
    if (key === target) return [...ancestors, { key, data, level }];
    const found = findPath(childrenOf(data), target, [...ancestors, { key, data, level }]);
    if (found) return found;
  }
  return null;
}

function parentKeyOf(key: string): string | null {
  const path = findPath(props.data, key, []);
  if (!path || path.length < 2) return null;
  return path[path.length - 2]?.key || null;
}

/**
 * Display checkbox state for a node.
 * Strict mode: only explicit checkedSet.
 * Non-strict: derive parent checked / indeterminate from loaded children without
 * adding parent keys to checkedSet.
 */
function checkboxDisplayState(data: any): CheckboxDisplayState {
  const key = nodeKeyOf(data);
  if (!key) return false;
  if (props.checkStrictly) {
    return checkedSet.has(key);
  }
  if (checkedSet.has(key)) return true;

  const kids = childrenOf(data);
  if (!Array.isArray(kids) || kids.length === 0) {
    return false;
  }

  let anyOn = false;
  let allOn = true;
  for (const child of kids) {
    const state = checkboxDisplayState(child);
    if (state === true) {
      anyOn = true;
    } else if (state === 'indeterminate') {
      anyOn = true;
      allOn = false;
    } else {
      allOn = false;
    }
  }
  if (allOn && anyOn) return true;
  if (anyOn) return 'indeterminate';
  return false;
}

function collectHalfCheckedKeys(nodes: any[] | undefined, out: string[]): void {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    const k = nodeKeyOf(n);
    if (k && checkboxDisplayState(n) === 'indeterminate') out.push(k);
    collectHalfCheckedKeys(childrenOf(n), out);
  }
}

function expandedKeysSnapshot(): string[] {
  return [...expandedSet];
}

function notifyExpanded(): void {
  emit('expand-change', expandedKeysSnapshot());
}

function getExpandedKeys(): string[] {
  return expandedKeysSnapshot();
}

/** Replace the expanded set with `keys` and leave other nodes collapsed. */
function replaceExpandedKeys(keys: string[]): void {
  const want = new Set((keys || []).map(raw => String(raw || '').trim()).filter(Boolean));
  for (const key of [...expandedSet]) {
    if (!want.has(key)) expandedSet.delete(key);
  }
  for (const key of want) expandedSet.add(key);
}

function setExpandedKeys(keys: string[]): void {
  allowExpandAll = false;
  revealEpoch += 1;
  replaceExpandedKeys(keys);
  notifyExpanded();
  void hydrateExpanded();
}

function expandAllFromData(): void {
  const keys: string[] = [];
  collectKeys(props.data, keys);
  replaceExpandedKeys(keys);
}

/** Expand the caller-supplied keys without opening the rest of the tree. */
function applyDefaultExpandedKeys(): void {
  replaceExpandedKeys(props.defaultExpandedKeys || []);
}

async function revealSelectedPath(target: string): Promise<void> {
  const key = String(target || '').trim();
  if (!key) return;
  const epoch = revealEpoch;
  await hydrateExpanded();
  if (epoch !== revealEpoch) return;
  const path = findPath(props.data, key, []);
  if (!path || path.length < 2) return;
  for (let i = 0; i < path.length - 1; i += 1) {
    if (epoch !== revealEpoch) return;
    const node = path[i]!;
    await expandKey(node.key, node.data, node.level);
  }
}

function applyExpandDefaults(): void {
  allowExpandAll = !!props.defaultExpandAll;
  if (props.defaultExpandAll) {
    expandAllFromData();
  } else {
    applyDefaultExpandedKeys();
  }
}

async function applyExpandDefaultsAndHydrate(revealSelected: boolean): Promise<void> {
  const epoch = revealEpoch;
  applyExpandDefaults();
  await hydrateExpanded();
  if (revealSelected && epoch === revealEpoch) {
    await revealSelectedPath(String(selectedKey.value || ''));
  }
}

watch(
  () => props.data,
  () => {
    dataEpoch += 1;
    failedChildKeys.clear();
    lazyChildren.value = {};
    childLoadInflight.clear();
    loadingChildKeys.clear();
    hydrateQueue = Promise.resolve();
    void applyExpandDefaultsAndHydrate(true);
  },
  { immediate: true },
);

watch(
  () => [props.defaultExpandAll, props.defaultExpandedKeys] as const,
  () => {
    void applyExpandDefaultsAndHydrate(false);
  },
  { deep: true },
);

watch(
  () => selectedKey.value,
  (key) => {
    const next = String(key || '');
    if (next) focusedKey.value = next;
    void revealSelectedPath(next);
  },
  { immediate: true },
);

const visibleRows = computed<VisibleRow[]>(() => {
  const out: VisibleRow[] = [];
  const walk = (nodes: any[] | undefined, depth: number, guides: boolean[]) => {
    if (!Array.isArray(nodes)) return;
    const keyed = nodes.filter((data) => !!nodeKeyOf(data));
    keyed.forEach((data, index) => {
      const key = nodeKeyOf(data);
      const expanded = expandedSet.has(key);
      const kids = childrenOf(data);
      const leaf = isLeafOf(data);
      const isLast = index === keyed.length - 1;
      const rowGuides = depth === 0 ? [] : [...guides, !isLast];
      out.push({
        key,
        data,
        label: nodeLabelOf(data),
        depth,
        level: depth + 1,
        expanded,
        isLeaf: leaf,
        loadingChildren: loadingChildKeys.has(key),
        guides: rowGuides,
      });
      if (expanded && Array.isArray(kids) && kids.length) {
        walk(kids, depth + 1, rowGuides);
      }
    });
  };
  walk(props.data, 0, []);
  return out;
});

const tabbableKey = computed(() => {
  const rows = visibleRows.value;
  if (!rows.length) return '';
  if (focusedKey.value && rows.some((r) => r.key === focusedKey.value)) return focusedKey.value;
  const selected = String(selectedKey.value || '');
  if (selected && rows.some((r) => r.key === selected)) return selected;
  return rows[0]!.key;
});

watch(visibleRows, (rows) => {
  if (!rows.length) {
    focusedKey.value = '';
    return;
  }
  if (focusedKey.value && rows.some((r) => r.key === focusedKey.value)) return;
  focusedKey.value = tabbableKey.value;
});

function toTreeNodeProxy(row: VisibleRow): ChoyTreeNodeProxy {
  return {
    level: row.level,
    data: row.data,
    get expanded() {
      return expandedSet.has(row.key);
    },
    set expanded(v: boolean) {
      if (v) {
        expandedSet.add(row.key);
        notifyExpanded();
      } else collapseKey(row.key);
    },
    expand: () => {
      void expandKey(row.key, row.data, row.level);
    },
    collapse: () => {
      collapseKey(row.key);
    },
  };
}

async function ensureChildrenLoaded(key: string, data: any, level: number): Promise<void> {
  const existing = childrenOf(data);
  if (Array.isArray(existing)) return;
  if (!props.lazy || typeof props.load !== 'function') {
    return;
  }
  const pending = childLoadInflight.get(key);
  if (pending) {
    await pending;
    return;
  }

  const epoch = dataEpoch;
  const task = (async () => {
    loadingChildKeys.add(key);
    try {
      const proxy = {
        level,
        data,
        expanded: true,
        expand: () => {},
        collapse: () => {
          collapseKey(key);
        },
      } satisfies ChoyTreeNodeProxy;
      const children = await new Promise<any[]>((resolve, reject) => {
        try {
          void Promise.resolve(props.load!(proxy, (rows) => resolve(Array.isArray(rows) ? rows : []))).catch(
            reject,
          );
        } catch (error) {
          reject(error);
        }
      });
      if (epoch !== dataEpoch) return;
      failedChildKeys.delete(key);
      lazyChildren.value = { ...lazyChildren.value, [key]: children };
      if (data && typeof data === 'object' && !Array.isArray(data[childrenKey.value])) {
        data[childrenKey.value] = children;
      }
    } catch {
      if (epoch !== dataEpoch) return;
      failedChildKeys.add(key);
      collapseFailedLoad(key);
      ChoyMessage.error(_t('Failed to load'));
    } finally {
      if (epoch === dataEpoch) {
        loadingChildKeys.delete(key);
        childLoadInflight.delete(key);
      }
    }
  })();
  childLoadInflight.set(key, task);
  await task;
}

async function expandKey(key: string, data: any, level: number): Promise<void> {
  failedChildKeys.delete(key);
  if (!expandedSet.has(key)) {
    expandedSet.add(key);
    notifyExpanded();
  }
  await ensureChildrenLoaded(key, data, level);
  await hydrateExpanded();
}

/** Load children for expanded lazy nodes; expand-all keeps walking newly loaded parents. */
async function hydrateExpandedNow(): Promise<void> {
  const epoch = dataEpoch;
  for (let pass = 0; pass < 40; pass += 1) {
    if (epoch !== dataEpoch) return;
    let progressed = false;
    const walk = async (nodes: any[] | undefined, level: number): Promise<void> => {
      if (!Array.isArray(nodes)) return;
      for (const data of nodes) {
        if (epoch !== dataEpoch) return;
        const key = nodeKeyOf(data);
        if (!key) continue;
        if (failedChildKeys.has(key)) continue;
        if (allowExpandAll && props.defaultExpandAll && !isLeafOf(data) && !expandedSet.has(key)) {
          expandedSet.add(key);
          progressed = true;
        }
        if (!expandedSet.has(key)) continue;
        const before = childrenOf(data);
        if (props.lazy && !Array.isArray(before)) {
          await ensureChildrenLoaded(key, data, level);
          progressed = true;
        }
        await walk(childrenOf(data), level + 1);
      }
    };
    await walk(props.data, 1);
    if (!props.defaultExpandAll || !progressed) return;
  }
}

function hydrateExpanded(): Promise<void> {
  const run = hydrateQueue.then(() => hydrateExpandedNow());
  hydrateQueue = run.catch(() => {});
  return run;
}

function toggleExpanded(key: string): void {
  const row = visibleRows.value.find((r) => r.key === key);
  if (!row) return;
  if (expandedSet.has(key)) {
    collapseKey(key);
    return;
  }
  void expandKey(key, row.data, row.level);
}

function rowElement(key: string): HTMLElement | null {
  const root = rootEl.value;
  if (!root) return null;
  const nodes = root.querySelectorAll('[data-node-key]');
  for (const node of Array.from(nodes)) {
    if ((node as HTMLElement).getAttribute('data-node-key') === key) {
      return node as HTMLElement;
    }
  }
  return null;
}

function focusRow(key: string): void {
  focusedKey.value = key;
  void nextTick(() => {
    rowElement(key)?.focus();
  });
}

function nodeContains(root: unknown, node: unknown): boolean {
  let current = node as { parentNode?: unknown; parentElement?: unknown } | null;
  while (current) {
    if (current === root) return true;
    current = (current.parentNode || current.parentElement || null) as typeof current;
  }
  return false;
}

function rowKeyOfNode(node: unknown): string {
  let current = node as {
    getAttribute?: (name: string) => string | null;
    parentNode?: unknown;
    parentElement?: unknown;
  } | null;
  while (current) {
    const key = typeof current.getAttribute === 'function' ? current.getAttribute('data-node-key') : '';
    if (key) return key;
    current = (current.parentNode || current.parentElement || null) as typeof current;
  }
  return '';
}

function focusIsInSubtree(key: string): boolean {
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  const row = rowElement(key);
  if (row && active && nodeContains(row, active)) return true;
  const body = typeof document !== 'undefined' ? document.body : null;
  const root = rootEl.value;
  if (active && active !== body) {
    if (!root || !nodeContains(root, active)) return false;
    const holderKey = rowKeyOfNode(active);
    if (!holderKey) return false;
    if (holderKey === key) return true;
    const path = findPath(props.data, holderKey, []);
    return Boolean(path?.some(item => item.key === key));
  }
  const focused = focusedKey.value;
  if (!focused) return false;
  if (focused === key) return true;
  const path = findPath(props.data, focused, []);
  return Boolean(path?.some(item => item.key === key));
}

/** Collapse a failed lazy node without turning off expand-all or stealing unrelated focus. */
function collapseFailedLoad(key: string): void {
  const restoreFocus = focusIsInSubtree(key);
  expandedSet.delete(key);
  notifyExpanded();
  if (restoreFocus) focusRow(key);
}

function currentRow(): VisibleRow | undefined {
  const rows = visibleRows.value;
  if (!rows.length) return undefined;
  const key = focusedKey.value || String(selectedKey.value || '');
  return rows.find((r) => r.key === key) || rows[0];
}

function onTreeFocus(event: FocusEvent): void {
  if (event.target !== rootEl.value) return;
  const row = currentRow();
  if (row) focusRow(row.key);
}

function onRowFocus(row: VisibleRow): void {
  focusedKey.value = row.key;
}

function onRowClick(row: VisibleRow, event: MouseEvent): void {
  focusedKey.value = row.key;
  const proxy = toTreeNodeProxy(row);
  emit('node-click', row.data, proxy, null, event);
  const selectable = isNodeSelectable(row.data);
  if (props.mode === 'select' && selectable) {
    selectedKey.value = row.key;
    emit('select', row.data, proxy, event);
  }
  const folderToggle = !selectable && !row.isLeaf;
  if (!folderToggle && (!props.expandOnClickNode || row.isLeaf)) return;
  if (event.detail !== 1) return;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.choy-tree__checkbox')) return;
  toggleExpanded(row.key);
}

function onRowDblClick(row: VisibleRow, event: MouseEvent): void {
  emit('node-dblclick', row.data, toTreeNodeProxy(row), null, event);
}

function activateRow(row: VisibleRow): void {
  const proxy = toTreeNodeProxy(row);
  if (props.mode === 'select') {
    if (!isNodeSelectable(row.data)) {
      if (!row.isLeaf) toggleExpanded(row.key);
      return;
    }
    selectedKey.value = row.key;
    emit('select', row.data, proxy, { detail: 0 } as MouseEvent);
    return;
  }
  const checked = checkboxDisplayState(row.data) !== true;
  onCheckboxChange(row, checked);
}

function onTreeKeydown(event: TreeKeyEvent): void {
  const target = event.target as { closest?: (selector: string) => unknown } | null | undefined;
  if (target && typeof target.closest === 'function' && target.closest('[data-slot="tree-node-actions"]')) {
    return;
  }
  const rows = visibleRows.value;
  if (!rows.length) return;
  const row = currentRow();
  if (!row) return;
  const index = rows.findIndex((r) => r.key === row.key);
  const key = event.key;

  if (key === 'ArrowDown') {
    event.preventDefault?.();
    const next = rows[Math.min(index + 1, rows.length - 1)];
    if (next) focusRow(next.key);
    return;
  }
  if (key === 'ArrowUp') {
    event.preventDefault?.();
    const prev = rows[Math.max(index - 1, 0)];
    if (prev) focusRow(prev.key);
    return;
  }
  if (key === 'Home') {
    event.preventDefault?.();
    focusRow(rows[0]!.key);
    return;
  }
  if (key === 'End') {
    event.preventDefault?.();
    focusRow(rows[rows.length - 1]!.key);
    return;
  }
  if (key === 'ArrowRight') {
    event.preventDefault?.();
    if (!row.isLeaf && !row.expanded) {
      void expandKey(row.key, row.data, row.level);
      return;
    }
    const child = rows[index + 1];
    if (row.expanded && child && child.depth === row.depth + 1) {
      focusRow(child.key);
    }
    return;
  }
  if (key === 'ArrowLeft') {
    event.preventDefault?.();
    if (!row.isLeaf && row.expanded) {
      collapseKey(row.key);
      return;
    }
    const parent = parentKeyOf(row.key);
    if (parent) focusRow(parent);
    return;
  }
  if (key === 'Enter' || key === ' ') {
    event.preventDefault?.();
    activateRow(row);
  }
}

function emitCheck(data: any): void {
  const checkedKeys = Array.from(checkedSet);
  const checkedNodes: any[] = [];
  const halfCheckedKeys: string[] = [];
  const walk = (nodes: any[] | undefined) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      const k = nodeKeyOf(n);
      if (k && checkedSet.has(k)) checkedNodes.push(n);
      walk(childrenOf(n));
    }
  };
  walk(props.data);
  if (!props.checkStrictly) {
    collectHalfCheckedKeys(props.data, halfCheckedKeys);
  }
  emit('check', data, { checkedKeys, checkedNodes, halfCheckedKeys });
}

function onCheckboxChange(row: VisibleRow, checked: boolean): void {
  if (props.checkboxDisabled) return;
  if (checked) checkedSet.add(row.key);
  else checkedSet.delete(row.key);

  if (!props.checkStrictly) {
    const kids = childrenOf(row.data) || [];
    const cascade = (nodes: any[]) => {
      for (const n of nodes) {
        const k = nodeKeyOf(n);
        if (!k) continue;
        if (checked) checkedSet.add(k);
        else checkedSet.delete(k);
        cascade(childrenOf(n) || []);
      }
    };
    cascade(kids);
  }
  emitCheck(row.data);
}

function setCheckedKeys(keys: string[] | null | undefined, _leafOnly?: boolean): void {
  checkedSet.clear();
  for (const k of keys || []) {
    const id = String(k || '').trim();
    if (id) checkedSet.add(id);
  }
}

function isLeafNode(data: any): boolean {
  const kids = childrenOf(data);
  if (Array.isArray(kids) && kids.length > 0) return false;
  return isLeafOf(data);
}

function getCheckedKeys(leafOnly?: boolean): string[] {
  if (!leafOnly) return Array.from(checkedSet);
  const leaves: string[] = [];
  const walk = (nodes: any[] | undefined) => {
    if (!Array.isArray(nodes)) return;
    for (const n of nodes) {
      const k = nodeKeyOf(n);
      if (k && checkedSet.has(k) && isLeafNode(n)) leaves.push(k);
      walk(childrenOf(n));
    }
  };
  walk(props.data);
  for (const k of checkedSet) {
    if (!leaves.includes(k)) {
      let found = false;
      const find = (nodes: any[] | undefined) => {
        if (!Array.isArray(nodes) || found) return;
        for (const n of nodes) {
          if (nodeKeyOf(n) === k) {
            found = true;
            return;
          }
          find(childrenOf(n));
        }
      };
      find(props.data);
      if (!found) leaves.push(k);
    }
  }
  return leaves;
}

function getHalfCheckedKeys(): string[] {
  if (props.checkStrictly) return [];
  const out: string[] = [];
  collectHalfCheckedKeys(props.data, out);
  return out;
}

defineExpose({
  setCheckedKeys,
  getCheckedKeys,
  getHalfCheckedKeys,
  getExpandedKeys,
  setExpandedKeys,
});
</script>

<style scoped>
.choy-tree:focus {
  outline: none;
}
.choy-tree__item:focus {
  outline: none;
}
.choy-tree:not(.choy-tree--nav) .choy-tree__list > .choy-tree__item:first-child > .choy-tree__row {
  min-height: var(--choy-control-height, 2rem);
  padding-top: 0;
  padding-bottom: 0;
}
.choy-tree__guide {
  z-index: 1;
  width: 1px;
}
.choy-tree__guide::before {
  content: '';
  position: absolute;
  top: 0;
  inset-inline-start: 0;
  width: 1px;
  height: calc(50% + 0.5px);
  background-color: var(--color-border, var(--border));
}
.choy-tree__guide--continue::before {
  height: 100%;
}
.choy-tree__guide--elbow::after {
  content: '';
  position: absolute;
  top: 50%;
  inset-inline-start: 0;
  width: var(--choy-tree-elbow, 10px);
  border-top: 1px solid var(--color-border, var(--border));
}
.choy-tree--nav .choy-tree__item:focus-visible > .choy-tree__row {
  outline: none;
  background-color: color-mix(in oklab, var(--color-muted, var(--muted)) 50%, transparent);
  box-shadow: 0 0 0 1px color-mix(in oklab, var(--color-ring, var(--ring)) 50%, transparent);
}
.choy-tree--nav .choy-tree__item[aria-selected='true']:focus-visible > .choy-tree__row {
  background-color: color-mix(in oklab, var(--color-primary, var(--primary)) 15%, transparent);
}
</style>
