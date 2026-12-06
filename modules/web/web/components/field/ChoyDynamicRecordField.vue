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
    <!-- DR-1: edit slot mirrors display (editable combobox lands in DR-3). -->
    <template #edit="{ fieldValue }">
      <span
        class="choy-field-display-text break-all whitespace-normal p-0 leading-[inherit]"
        :class="displayTextClass(fieldValue().value)"
        :role="isDisplayOpenable(fieldValue().value) ? 'button' : undefined"
        :tabindex="isDisplayOpenable(fieldValue().value) ? 0 : undefined"
        data-anchor="choy.dynamic-record"
        @click="onDisplayValueClick(fieldValue().value, $event)"
        @keydown="onDisplayValueKeydown(fieldValue().value, $event)"
      >
        {{ displayLabel }}
      </span>
    </template>
    <template #display="{ fieldValue }">
      <span
        class="choy-field-display-text break-all whitespace-normal p-0 leading-[inherit]"
        :class="displayTextClass(fieldValue().value)"
        :role="isDisplayOpenable(fieldValue().value) ? 'button' : undefined"
        :tabindex="isDisplayOpenable(fieldValue().value) ? 0 : undefined"
        data-anchor="choy.dynamic-record"
        @click="onDisplayValueClick(fieldValue().value, $event)"
        @keydown="onDisplayValueKeydown(fieldValue().value, $event)"
      >
        {{ displayLabel }}
      </span>
    </template>
  </ChoyFieldBase>
</template>

<script setup lang="ts" generic="T extends BaseModel, P extends FieldPath<T, string | null | undefined>, V = FieldPathType<T, P>">
import { computed, ref, watch } from 'vue';
import type { RuleItem } from 'async-validator';
import type { BaseModel, FieldPath, FieldPathType } from '@/core/rpc';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { createModelStore } from '@/web/web/stores/registry';
import { useField } from '@/web/web/composables/useField';
import type { UseField } from '@/web/web/composables/useField';
import type { NarrowAggProp, NonNumericAggFns } from '@/web/web/composables/useField';
import ChoyFieldBase, { type FieldStateExpr, type FormItemProps } from './ChoyFieldBase.vue';
import type { ValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
import { useRelationDisplayOpen } from '@/web/web/composables/useRelationDisplayOpen';

/**
 * Readonly DynamicRecord display: id column + sibling model column.
 * Opens the target record via model-route index (same path as ManyToOneRef).
 */
defineOptions({ name: 'ChoyDynamicRecordField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

const emit = defineEmits<{
  (e: 'value-click', payload: ValueClickPayload<any>): void;
}>();

const props = withDefaults(
  defineProps<{
    store?: ModelStore<T>;
    /** Id column (e.g. ResId / OwnerRecordId). */
    prop?: P | (IsAny<T> extends true ? string : never);
    binding?: UseField<T, V>;
    /**
     * Sibling field holding the technical model name (e.g. Model / OwnerModel).
     * Meta `modelField` wins when present (DR-2); this prop is the DR-1 path.
     */
    modelProp?: string;
    label?: string;
    rules?: RuleItem[];
    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, any>;
    required?: FieldStateExpr;
    readonly?: FieldStateExpr;
    visible?: FieldStateExpr;
    cellVisible?: FieldStateExpr;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    valueClickable?: boolean | 'auto';
    agg?: NarrowAggProp<NonNumericAggFns>;
    /** Test/harness override for Browse hydration; product code uses createModelStore. */
    createTargetStore?: (model: string) => { Browse: (id: string, fields?: any) => Promise<any> };
  }>(),
  {
    rules: () => [],
    formItemProps: () => ({}),
    vColumnProps: () => ({}),
    modelProp: 'Model',
    required: false,
    readonly: false,
    visible: true,
    cellVisible: true,
    renderMode: 'auto',
    showInlineError: false,
    valueClickable: 'auto',
  },
);

const binding = (props.binding ??
  useField<T, P, V>({
    store: props.store as ModelStore<T>,
    prop: props.prop as P,
    agg: props.agg,
  })) as UseField<T, V>;

const resolvedModelProp = computed(() => {
  const fromMeta = String((binding.meta as { modelField?: string } | undefined)?.modelField || '').trim();
  if (fromMeta) return fromMeta;
  return String(props.modelProp || 'Model').trim() || 'Model';
});

binding.registerFields(resolvedModelProp.value);

const toView = (raw: any) => (raw ?? null) as V | null;
const fromView = (v: V | null) => (v ?? null) as any;

const hydratedLabel = ref('');
const hydratedKey = ref('');

const recordModel = computed(() => {
  const rec = binding.recordRef()?.value as Record<string, unknown> | null | undefined;
  if (!rec || typeof rec !== 'object') return '';
  return String(rec[resolvedModelProp.value] ?? '').trim();
});

const recordId = computed(() => {
  const val = binding.fieldRef().value;
  if (val == null) return '';
  if (typeof val === 'object') return String((val as { Id?: unknown }).Id ?? '').trim();
  return String(val).trim();
});

const targetModel = computed(() => recordModel.value || null);

const { isValueClickable, hasValueClickListener, tryOpenRelated } = useRelationDisplayOpen({
  targetModel,
  valueClickable: () => (props.valueClickable === 'auto' ? undefined : props.valueClickable),
});

const displayLabel = computed(() => {
  const id = recordId.value;
  if (!id) return '';
  const key = `${recordModel.value}|${id}`;
  if (hydratedKey.value === key && hydratedLabel.value) return hydratedLabel.value;
  return id;
});

function normalizeId(val: unknown): string {
  if (val == null) return '';
  if (typeof val === 'object') return String((val as { Id?: unknown }).Id ?? '').trim();
  return String(val).trim();
}

function isDisplayOpenable(val: unknown): boolean {
  return isValueClickable.value && !!normalizeId(val) && !!recordModel.value;
}

function displayTextClass(val: unknown): string {
  return isDisplayOpenable(val)
    ? 'choy-field-display-text--clickable cursor-pointer text-primary transition-colors hover:text-primary-dark focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-muted'
    : 'text-foreground';
}

function onDisplayValueClick(val: unknown, event: MouseEvent) {
  if (!isValueClickable.value) return;
  const id = normalizeId(val);
  if (!id || !recordModel.value) return;
  emit('value-click', {
    id,
    item: { Id: id, DisplayName: displayLabel.value },
    label: displayLabel.value,
    source: 'display',
    event,
  });
  if (hasValueClickListener.value) return;
  tryOpenRelated(id, { Id: id });
}

function onDisplayValueKeydown(val: unknown, event: KeyboardEvent) {
  if (!isValueClickable.value) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onDisplayValueClick(val, event as unknown as MouseEvent);
}

watch(
  [recordModel, recordId],
  ([model, id]) => {
    const key = `${model}|${id}`;
    if (!model || !id) {
      hydratedLabel.value = '';
      hydratedKey.value = '';
      return;
    }
    if (hydratedKey.value === key && hydratedLabel.value) return;
    let store: { Browse: (id: string, fields?: any) => Promise<any> } | null = null;
    try {
      store = props.createTargetStore
        ? props.createTargetStore(model)
        : (createModelStore(model) as ModelStore<any>);
    } catch {
      hydratedLabel.value = '';
      hydratedKey.value = key;
      return;
    }
    store
      .Browse(id, ['Id', 'DisplayName'] as any)
      .then((row: any) => {
        if (`${recordModel.value}|${recordId.value}` !== key) return;
        const label = String(row?.DisplayName ?? row?.Name ?? row?.Title ?? '').trim();
        hydratedLabel.value = label || id;
        hydratedKey.value = key;
      })
      .catch(() => {
        if (`${recordModel.value}|${recordId.value}` !== key) return;
        hydratedLabel.value = id;
        hydratedKey.value = key;
      });
  },
  { immediate: true },
);
</script>
