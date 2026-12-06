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
    <template #edit="{ fieldValue, inputId, inputName, describedBy, invalid }">
      <div class="flex w-full flex-col gap-1.5" data-anchor="choy.dynamic-record-edit">
        <select
          v-if="modelOptions.length > 0"
          class="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
          :value="recordModel"
          data-testid="choy-dynamic-record-model"
          @change="onModelSelectChange(($event.target as HTMLSelectElement).value, fieldValue)"
        >
          <option value="">{{ modelPlaceholder }}</option>
          <option v-for="m in modelOptions" :key="m" :value="m">{{ m }}</option>
        </select>
        <Input
          v-else
          :model-value="recordModel"
          class="h-8"
          :placeholder="modelPlaceholder"
          data-testid="choy-dynamic-record-model"
          @update:model-value="(v: string | number) => onModelTextChange(String(v ?? ''), fieldValue)"
        />
        <RelationCombobox
          :id="inputId"
          :name="inputName"
          :aria-describedby="describedBy || undefined"
          :aria-invalid="invalid ? 'true' : undefined"
          :model-value="comboboxId(fieldValue().value)"
          :selected-option="selectedOptionFor(fieldValue().value)"
          :search="makeRelationSearch"
          :search-key="relationSearchKey"
          :clearable="true"
          :placeholder="recordPlaceholder"
          :disabled="!recordModel"
          :page-size="pageSize"
          @select="(opt) => onComboboxSelect(fieldValue, opt)"
        />
      </div>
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
import { computed, ref, watch, type WritableComputedRef } from 'vue';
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
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import {
  mapNameSearchRows,
  type RelationOption,
} from '@/web/web/components/internal/relationComboboxHelpers';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import Input from '../vendor/ui/input/Input.vue';
import { createTranslate } from '@/web/web/i18n';

/**
 * DynamicRecord field: sibling model column + id column.
 * Display opens the target record; edit picks model then record via NameSearch.
 */
defineOptions({ name: 'ChoyDynamicRecordField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;

const { _t } = createTranslate('web', { scope: 'web/components/field/ChoyDynamicRecordField' });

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
     * Meta `modelField` wins when present.
     */
    modelProp?: string;
    label?: string;
    rules?: RuleItem[];
    formItemProps?: Partial<FormItemProps>;
    orientation?: 'horizontal' | 'vertical';
    vColumnProps?: Record<string, any>;
    required?: FieldStateExpr<T, V>;
    readonly?: FieldStateExpr<T, V>;
    visible?: FieldStateExpr<T, V>;
    cellVisible?: FieldStateExpr<T, V>;
    renderMode?: 'auto' | 'form' | 'table' | 'inline';
    showInlineError?: boolean;
    inlineErrorSpace?: 'collapse' | 'reserve' | 'overlay';
    valueClickable?: boolean | 'auto';
    pageSize?: number;
    agg?: NarrowAggProp<NonNumericAggFns>;
    /** Test/harness override for Browse hydration; product code uses createModelStore. */
    createTargetStore?: (model: string) => {
      Browse: (id: string, fields?: any) => Promise<any>;
      NameSearch?: (q: string, cond?: any, opts?: any) => Promise<any[]>;
      fullModelName?: string;
    };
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
    pageSize: 20,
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

const modelPlaceholder = computed(() => _t('Select model...'));
const recordPlaceholder = computed(() => _t('Select record...'));

const modelOptions = computed(() => {
  const fromMeta = (binding.meta as { selectionModels?: string[] } | undefined)?.selectionModels;
  if (!Array.isArray(fromMeta) || fromMeta.length === 0) return [] as string[];
  return fromMeta.map(x => String(x).trim()).filter(Boolean);
});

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

const relationSearchKey = computed(() => `dynamic-record:${recordModel.value || '_'}`);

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

function comboboxId(val: unknown): string | null {
  const id = normalizeId(val);
  return id || null;
}

function selectedOptionFor(val: unknown): RelationOption | null {
  const id = comboboxId(val);
  if (!id) return null;
  const key = `${recordModel.value}|${id}`;
  const label = hydratedKey.value === key && hydratedLabel.value ? hydratedLabel.value : id;
  return { id, label, raw: typeof val === 'object' ? val : { Id: id, DisplayName: label } };
}

function writeModel(next: string) {
  const rec = binding.recordRef()?.value as Record<string, unknown> | null | undefined;
  if (!rec || typeof rec !== 'object') return;
  rec[resolvedModelProp.value] = next;
}

function clearId(getter: () => WritableComputedRef<V | null>) {
  getter().value = null as any;
  hydratedLabel.value = '';
  hydratedKey.value = '';
}

function onModelSelectChange(next: string, getter: () => WritableComputedRef<V | null>) {
  const trimmed = String(next ?? '').trim();
  if (trimmed === recordModel.value) return;
  writeModel(trimmed);
  clearId(getter);
}

function onModelTextChange(next: string, getter: () => WritableComputedRef<V | null>) {
  const trimmed = String(next ?? '').trim();
  if (trimmed === recordModel.value) return;
  writeModel(trimmed);
  clearId(getter);
}

function onComboboxSelect(getter: () => WritableComputedRef<V | null>, opt: RelationOption | null) {
  if (!opt) {
    clearId(getter);
    return;
  }
  const id = String(opt.id || '').trim();
  getter().value = (id || null) as any;
  if (id) {
    const label = String(opt.label || '').trim() || id;
    hydratedLabel.value = label;
    hydratedKey.value = `${recordModel.value}|${id}`;
  }
}

async function makeRelationSearch(query: string, opts: { limit: number }): Promise<RelationOption[]> {
  const model = recordModel.value;
  if (!model) return [];
  let store: {
    NameSearch?: (q: string, cond?: any, opts?: any) => Promise<any[]>;
  } | null = null;
  try {
    store = props.createTargetStore
      ? props.createTargetStore(model)
      : (createModelStore(model) as ModelStore<any>);
  } catch {
    return [];
  }
  if (!store?.NameSearch) return [];
  const result = await runWithLoading({ silent: true }, async () =>
    store!.NameSearch!(String(query ?? '').trim(), [] as any, {
      fields: ['Id', 'DisplayName'],
      limit: opts.limit ?? props.pageSize ?? 20,
    }),
  );
  return mapNameSearchRows((result as any[]) ?? []);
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
