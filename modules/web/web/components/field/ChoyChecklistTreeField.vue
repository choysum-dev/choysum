<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFieldBase
    v-bind="$attrs"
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
  >
    <template #edit="{ fieldValue }">
      <div
        class="choy-checklist-tree-field w-full min-w-0"
        data-testid="choy-checklist-tree-field"
        :style="{ maxHeight: maxHeight || undefined }"
      >
        <div
          v-if="loading"
          class="px-2 py-3 text-sm text-muted-foreground"
          data-testid="choy-checklist-tree-loading"
        >
          {{ loadingText || _t('Loading…') }}
        </div>
        <RelationTree
          v-else
          ref="treeRef"
          class="choy-checklist-tree-field__tree max-h-64 overflow-y-auto"
          :data="normalizedNodes"
          node-key="path"
          :props="treeProps"
          :show-checkbox="true"
          :check-strictly="true"
          :default-expand-all="defaultExpandAll"
          :lazy="false"
          :empty-text="emptyText || _t('No fields')"
          :checkbox-disabled="treeReadonly"
          @check="(_data, info) => onCheck(fieldValue, info)"
        />
      </div>
    </template>
    <template #display="{ fieldValue }">
      <span class="text-sm text-foreground" data-testid="choy-checklist-tree-display">
        {{ displaySummary(fieldValue().value) }}
      </span>
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, any>, V = FieldPathType<T, P>">
import { computed, nextTick, ref, watch } from 'vue';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import type { CommitStrategy } from '@/web/web/composables/useBufferedCommit';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import RelationTree from '@/web/web/components/internal/RelationTree.vue';
import { createTranslate } from '@/web/web/i18n';

export type ChecklistTreeNode = {
  path: string;
  label: string;
  children?: ChecklistTreeNode[];
};

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyChecklistTreeField' });

defineOptions({ name: 'ChoyChecklistTreeField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;
    label?: string;
    rules?: RuleItem[];
    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, unknown>;
    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    /** Accepted for field API parity; checklist tree always commits on check. */
    bufferStrategy?: CommitStrategy;
    /** Tree nodes; path is the checklist value key. */
    nodes?: ChecklistTreeNode[];
    loading?: boolean;
    loadingText?: string;
    emptyText?: string;
    maxHeight?: string;
    defaultExpandAll?: boolean;
  }>(),
  {
    rules: () => [],
    orientation: 'vertical',
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    renderMode: 'auto',
    showInlineError: false,
    bufferStrategy: 'live',
    nodes: () => [],
    loading: false,
    loadingText: '',
    emptyText: '',
    maxHeight: '',
    defaultExpandAll: false,
  },
);

const binding = (props.binding ??
  useField<T, P, V>({ store: props.store as ModelStore<T>, prop: props.prop as P })) as UseField<T, V>;

const treeRef = ref<{ setCheckedKeys: (keys: string[]) => void; getCheckedKeys: (leafOnly?: boolean) => string[] } | null>(
  null,
);
const syncing = ref(false);

const treeProps = { label: 'label', children: 'children' };

const treeReadonly = computed(() => {
  // FieldBase resolves readonly into the edit slot only when editable; keep checkboxes off when prop says so.
  return props.readonly === true;
});

function normalizeNode(node: ChecklistTreeNode | null | undefined): ChecklistTreeNode | null {
  if (!node || typeof node !== 'object') return null;
  const path = String(node.path || '').trim();
  if (!path) return null;
  const label = String(node.label || path).trim() || path;
  const children = Array.isArray(node.children)
    ? node.children.map(normalizeNode).filter((n): n is ChecklistTreeNode => !!n)
    : undefined;
  return { path, label, children: children?.length ? children : undefined };
}

const normalizedNodes = computed(() => {
  const out: ChecklistTreeNode[] = [];
  for (const node of props.nodes || []) {
    const n = normalizeNode(node);
    if (n) out.push(n);
  }
  return out;
});

function asPathList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const path = String(item ?? '').trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

function displaySummary(raw: unknown): string {
  const paths = asPathList(raw);
  if (!paths.length) return '';
  if (paths.length <= 3) return paths.join(', ');
  return `${paths.slice(0, 3).join(', ')} (+${paths.length - 3})`;
}

const toView = (raw: any) => asPathList(raw);
const fromView = (v: any) => asPathList(v) as unknown as V;

function syncTreeFromValue(raw: unknown): void {
  if (syncing.value) return;
  syncing.value = true;
  try {
    treeRef.value?.setCheckedKeys(asPathList(raw));
  } finally {
    syncing.value = false;
  }
}

function onCheck(fieldValue: () => { value: unknown }, info: { checkedKeys?: string[] }): void {
  if (syncing.value) return;
  const fromTree = treeRef.value?.getCheckedKeys(false);
  const keys = Array.isArray(fromTree)
    ? fromTree
    : Array.isArray(info?.checkedKeys)
      ? info.checkedKeys
      : [];
  const next = asPathList(keys);
  const current = fieldValue();
  current.value = next as any;
}

watch(
  () => [binding.fieldRef?.()?.value, normalizedNodes.value] as const,
  async () => {
    await nextTick();
    syncTreeFromValue(binding.fieldRef?.()?.value);
  },
  { immediate: true, deep: true },
);
</script>
