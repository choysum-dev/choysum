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
    <template #edit="{ fieldValue, record, inputId, inputName, describedBy, invalid }">
      <div class="flex w-full flex-col gap-1.5" data-anchor="choy.dynamic-record-edit">
        <span
          v-if="isModelFieldReadonly"
          class="text-muted-foreground border-input bg-muted/40 flex h-8 w-full items-center rounded-md border px-2 text-sm"
          data-testid="choy-dynamic-record-model"
          :aria-label="modelPlaceholder"
        >
          {{ modelFromRecord(record) || modelPlaceholder }}
        </span>
        <select
          v-else-if="modelOptions.length > 0"
          class="border-input bg-background h-8 w-full rounded-md border px-2 text-sm"
          :value="modelFromRecord(record)"
          :aria-label="modelPlaceholder"
          data-testid="choy-dynamic-record-model"
          @change="onModelSelectChange(($event.target as HTMLSelectElement).value, fieldValue, record)"
        >
          <option value="">{{ modelPlaceholder }}</option>
          <option v-for="m in modelOptions" :key="m" :value="m">{{ m }}</option>
        </select>
        <Input
          v-else
          :model-value="modelFromRecord(record)"
          class="h-8"
          :placeholder="modelPlaceholder"
          :aria-label="modelPlaceholder"
          data-testid="choy-dynamic-record-model"
          @update:model-value="(v: string | number) => onModelTextChange(String(v ?? ''), fieldValue, record)"
        />
        <RelationCombobox
          :id="inputId"
          :name="inputName"
          :aria-describedby="describedBy || undefined"
          :aria-invalid="invalid ? 'true' : undefined"
          :model-value="comboboxId(fieldValue().value)"
          :selected-option="selectedOptionFor(fieldValue().value, record)"
          :search="(q: string, opts: { limit: number }) => makeRelationSearch(q, opts, record)"
          :search-key="`dynamic-record:${modelFromRecord(record) || '_'}`"
          :clearable="true"
          :placeholder="recordPlaceholder"
          :disabled="!modelFromRecord(record)"
          :page-size="pageSize"
          @select="(opt) => onComboboxSelect(fieldValue, opt, record)"
        />
      </div>
    </template>
    <template #display="{ fieldValue, record }">
      <span
        class="choy-field-display-text break-all whitespace-normal p-0 leading-[inherit]"
        :class="displayTextClass(fieldValue().value, record)"
        :role="isDisplayOpenable(fieldValue().value, record) ? 'button' : undefined"
        :tabindex="isDisplayOpenable(fieldValue().value, record) ? 0 : undefined"
        data-anchor="choy.dynamic-record"
        @click="onDisplayValueClick(fieldValue().value, record, $event)"
        @keydown="onDisplayValueKeydown(fieldValue().value, record, $event)"
      >
        {{ labelFor(record, fieldValue().value) }}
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
import {
  lookupModelDetail,
  syncModelRouteIndexFromRouter,
} from '@/web/web/navigation/modelRouteIndex';
import RelationCombobox from '@/web/web/components/internal/RelationCombobox.vue';
import {
  mapNameSearchRows,
  type RelationOption,
} from '@/web/web/components/internal/relationComboboxHelpers';
import { runWithLoading } from '@/core/web/client/loadingRegistry';
import Input from '../vendor/ui/input/Input.vue';
import { createTranslate } from '@/web/web/i18n';
import { useRouter } from 'vue-router';

/**
 * DynamicRecord field: sibling model column + id column.
 * Display opens the target record; edit picks model then record via NameSearch.
 */
defineOptions({ name: 'ChoyDynamicRecordField', inheritAttrs: false });

type IsAny<T> = 0 extends 1 & T ? true : false;
type SlotRecord = Record<string, unknown> | null | undefined;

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
      metadata?: { fields?: Record<string, unknown> };
      getFieldMeta?: (name: string) => unknown;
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

/** Companion model column may be ACL/meta readonly while the id column stays writable. */
const isModelFieldReadonly = computed(() => {
  const store = props.store ?? (binding as { store?: ModelStore<T> }).store;
  const meta = store?.getFieldMeta?.(resolvedModelProp.value);
  if (meta?.isReadonly === true) return true;
  const staticMeta = store?.metadata?.fields?.[resolvedModelProp.value] as { isReadonly?: boolean } | undefined;
  return staticMeta?.isReadonly === true;
});

const toView = (raw: any) => (raw ?? null) as V | null;
const fromView = (v: V | null) => (v ?? null) as any;

/** Per model|id DisplayName cache — list cells share one field instance across rows. */
const hydratedLabels = ref<Map<string, string>>(new Map());
const hydrateInflightKeys = ref<Set<string>>(new Set());
/** Keys that failed Browse recently; avoid labelFor/watch retry storms until the key changes. */
const hydrateFailedKeys = ref<Set<string>>(new Set());

const modelPlaceholder = computed(() => _t('Select model...'));
const recordPlaceholder = computed(() => _t('Select record...'));

const modelOptions = computed(() => {
  const fromMeta = (binding.meta as { selectionModels?: string[] } | undefined)?.selectionModels;
  if (!Array.isArray(fromMeta) || fromMeta.length === 0) return [] as string[];
  return fromMeta.map(x => String(x).trim()).filter(Boolean);
});

/** Resolve the row-scoped record (table/form slot) or fall back to the binding root. */
function resolveRecord(record?: SlotRecord | (() => any)): Record<string, unknown> | null {
  let rec: any = record;
  if (typeof rec === 'function') {
    try {
      rec = rec();
    } catch {
      rec = null;
    }
  }
  if (rec && typeof rec === 'object' && 'value' in rec) rec = rec.value;
  if (rec && typeof rec === 'object') return rec as Record<string, unknown>;
  const root = binding.recordRef()?.value as Record<string, unknown> | null | undefined;
  return root && typeof root === 'object' ? root : null;
}

function modelFromRecord(record?: SlotRecord | (() => any)): string {
  const rec = resolveRecord(record);
  if (!rec) return '';
  return String(rec[resolvedModelProp.value] ?? '').trim();
}

function normalizeId(val: unknown): string {
  if (val == null) return '';
  if (typeof val === 'object') return String((val as { Id?: unknown }).Id ?? '').trim();
  return String(val).trim();
}

/**
 * Pick a human label for display. Prefer DisplayName when it is not just the id
 * (BaseModel SqlCompute often falls back to Id when Name is absent); then Name /
 * Title / NameChar; finally the id itself.
 */
function labelFromBrowseRow(row: Record<string, unknown> | null | undefined, id: string): string {
  const candidates = [
    row?.DisplayName,
    row?.Name,
    row?.Title,
    row?.NameChar,
  ];
  for (const raw of candidates) {
    const s = String(raw ?? '').trim();
    if (!s) continue;
    if (s === id) continue;
    return s;
  }
  // DisplayName may equal id when SqlCompute has nothing better; still prefer it over blank.
  const dn = String(row?.DisplayName ?? '').trim();
  return dn || id;
}

function labelFor(record: SlotRecord | (() => any) | undefined, val: unknown): string {
  const id = normalizeId(val);
  if (!id) return '';
  const model = modelFromRecord(record);
  const key = `${model}|${id}`;
  const cached = hydratedLabels.value.get(key);
  if (cached) return cached;
  // Kick hydration for form and table rows; returns id until Browse resolves.
  scheduleHydrate(model, id);
  return id;
}

const formModel = computed(() => modelFromRecord(undefined));
const formId = computed(() => normalizeId(binding.fieldRef().value));
/** Optional per-click override so table rows open the row's model, not only the form root. */
const openModelOverride = ref<string | null>(null);
const targetModel = computed(() => openModelOverride.value || formModel.value || null);

let router: ReturnType<typeof useRouter> | null = null;
try {
  router = useRouter();
} catch {
  router = null;
}

const { hasValueClickListener, tryOpenRelated } = useRelationDisplayOpen({
  targetModel,
  valueClickable: () => (props.valueClickable === 'auto' ? undefined : props.valueClickable),
});

function comboboxId(val: unknown): string | null {
  const id = normalizeId(val);
  return id || null;
}

function selectedOptionFor(val: unknown, record?: SlotRecord | (() => any)): RelationOption | null {
  const id = comboboxId(val);
  if (!id) return null;
  const label = labelFor(record, val) || id;
  return { id, label, raw: typeof val === 'object' ? val : { Id: id, DisplayName: label } };
}

/** Write the sibling model field on the active row/draft record. */
function writeModel(next: string, record?: SlotRecord | (() => any)) {
  const rec = resolveRecord(record);
  if (!rec) return;
  rec[resolvedModelProp.value] = next;
}

function clearId(getter: () => WritableComputedRef<V | null>, record?: SlotRecord | (() => any)) {
  const prevId = normalizeId(getter().value);
  const prevModel = modelFromRecord(record);
  getter().value = null as any;
  if (prevId && prevModel) {
    const key = `${prevModel}|${prevId}`;
    if (hydratedLabels.value.has(key)) {
      const next = new Map(hydratedLabels.value);
      next.delete(key);
      hydratedLabels.value = next;
    }
  }
}

function onModelSelectChange(
  next: string,
  getter: () => WritableComputedRef<V | null>,
  record?: SlotRecord | (() => any),
) {
  const trimmed = String(next ?? '').trim();
  if (trimmed === modelFromRecord(record)) return;
  writeModel(trimmed, record);
  clearId(getter, record);
}

function onModelTextChange(
  next: string,
  getter: () => WritableComputedRef<V | null>,
  record?: SlotRecord | (() => any),
) {
  const trimmed = String(next ?? '').trim();
  if (trimmed === modelFromRecord(record)) return;
  writeModel(trimmed, record);
  clearId(getter, record);
}

function onComboboxSelect(
  getter: () => WritableComputedRef<V | null>,
  opt: RelationOption | null,
  record?: SlotRecord | (() => any),
) {
  if (!opt) {
    clearId(getter, record);
    return;
  }
  const id = String(opt.id || '').trim();
  getter().value = (id || null) as any;
  if (id) {
    const label = String(opt.label || '').trim() || id;
    const key = `${modelFromRecord(record)}|${id}`;
    const next = new Map(hydratedLabels.value);
    next.set(key, label);
    hydratedLabels.value = next;
  }
}

async function makeRelationSearch(
  query: string,
  opts: { limit: number },
  record?: SlotRecord | (() => any),
): Promise<RelationOption[]> {
  const model = modelFromRecord(record);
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
  try {
    const result = await runWithLoading({ silent: true }, () =>
      store!.NameSearch!(String(query ?? '').trim(), [] as any, {
        fields: ['Id', 'DisplayName'],
        limit: opts.limit ?? props.pageSize ?? 20,
      }),
    );
    return mapNameSearchRows((result as any[]) ?? []);
  } catch {
    return [];
  }
}

function isDisplayOpenable(val: unknown, record?: SlotRecord | (() => any)): boolean {
  const id = normalizeId(val);
  const model = modelFromRecord(record);
  if (!id || !model) return false;
  if (props.valueClickable === false) return false;
  if (props.valueClickable === true || hasValueClickListener.value) return true;
  if (!router) return false;
  syncModelRouteIndexFromRouter(router);
  return lookupModelDetail(model) != null;
}

function displayTextClass(val: unknown, record?: SlotRecord | (() => any)): string {
  return isDisplayOpenable(val, record)
    ? 'choy-field-display-text--clickable cursor-pointer text-primary transition-colors hover:text-primary-dark focus-visible:rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-muted'
    : 'text-foreground';
}

function onDisplayValueClick(val: unknown, record: SlotRecord | (() => any) | undefined, event: MouseEvent) {
  if (!isDisplayOpenable(val, record)) return;
  const id = normalizeId(val);
  const model = modelFromRecord(record);
  if (!id || !model) return;
  const label = labelFor(record, val);
  emit('value-click', {
    id,
    item: { Id: id, DisplayName: label },
    label,
    source: 'display',
    event,
  });
  if (hasValueClickListener.value) return;
  openModelOverride.value = model;
  try {
    tryOpenRelated(id, { Id: id });
  } finally {
    openModelOverride.value = null;
  }
}

function onDisplayValueKeydown(
  val: unknown,
  record: SlotRecord | (() => any) | undefined,
  event: KeyboardEvent,
) {
  if (!isDisplayOpenable(val, record)) return;
  if (event.key !== 'Enter' && event.key !== ' ') return;
  event.preventDefault();
  onDisplayValueClick(val, record, event as unknown as MouseEvent);
}

function markInflight(key: string, on: boolean) {
  if (on === hydrateInflightKeys.value.has(key)) return;
  const next = new Set(hydrateInflightKeys.value);
  if (on) next.add(key);
  else next.delete(key);
  hydrateInflightKeys.value = next;
}

function browseLabelFields(store: {
  metadata?: { fields?: Record<string, unknown> };
  getFieldMeta?: (name: string) => unknown;
}): string[] {
  const candidates = ['Id', 'DisplayName', 'Name', 'Title', 'NameChar'] as const;
  const fields = store.metadata?.fields;
  // Without metadata (test stubs), keep the full candidate list.
  if (!fields || typeof fields !== 'object') return [...candidates];
  const out: string[] = [];
  for (const name of candidates) {
    if (fields[name] != null || store.getFieldMeta?.(name) != null) out.push(name);
  }
  // Always ask for Id so Browse still returns a row shape; DisplayName when known.
  if (!out.includes('Id')) out.unshift('Id');
  return out;
}

async function runHydrate(model: string, id: string, key: string) {
  if (hydratedLabels.value.has(key) || hydrateFailedKeys.value.has(key)) {
    markInflight(key, false);
    return;
  }
  // Trigger dependents once for the reserved inflight set (deferred off render).
  hydrateInflightKeys.value = new Set(hydrateInflightKeys.value);
  let store: {
    Browse: (id: string, fields?: any) => Promise<any>;
    metadata?: { fields?: Record<string, unknown> };
    getFieldMeta?: (name: string) => unknown;
  } | null = null;
  try {
    store = props.createTargetStore
      ? props.createTargetStore(model)
      : (createModelStore(model) as ModelStore<any>);
  } catch {
    markInflight(key, false);
    hydrateFailedKeys.value = new Set(hydrateFailedKeys.value).add(key);
    return;
  }
  try {
    const row = await store.Browse(id, browseLabelFields(store) as any);
    // Drop stale completions only when a newer label already landed for this key.
    if (hydratedLabels.value.has(key)) {
      markInflight(key, false);
      return;
    }
    const label = labelFromBrowseRow(row as Record<string, unknown> | null | undefined, id);
    const nextLabels = new Map(hydratedLabels.value);
    nextLabels.set(key, label);
    hydratedLabels.value = nextLabels;
    if (hydrateFailedKeys.value.has(key)) {
      const nextFailed = new Set(hydrateFailedKeys.value);
      nextFailed.delete(key);
      hydrateFailedKeys.value = nextFailed;
    }
    markInflight(key, false);
  } catch {
    // Remember the failure so render/watch does not immediately re-storm Browse.
    // Changing model/id clears the key via the watcher below.
    if (hydratedLabels.value.has(key)) {
      markInflight(key, false);
      return;
    }
    hydrateFailedKeys.value = new Set(hydrateFailedKeys.value).add(key);
    markInflight(key, false);
  }
}

function scheduleHydrate(model: string, id: string) {
  const key = `${model}|${id}`;
  if (!model || !id) return;
  if (hydratedLabels.value.has(key)) return;
  if (hydrateFailedKeys.value.has(key)) return;
  // Avoid re-entrancy while a Browse for this key is already in flight (labelFor + watch).
  if (hydrateInflightKeys.value.has(key)) return;
  // Reserve the key synchronously so parallel labelFor calls dedupe before the async job runs.
  hydrateInflightKeys.value.add(key);
  runHydrate(model, id, key);
}


watch(
  [formModel, formId],
  ([model, id], [prevModel, prevId]) => {
    const prevKey = `${prevModel || ''}|${prevId || ''}`;
    if (prevKey && prevKey !== '|' && hydrateFailedKeys.value.has(prevKey)) {
      const next = new Set(hydrateFailedKeys.value);
      next.delete(prevKey);
      hydrateFailedKeys.value = next;
    }
    // Returning to a previously failed target must retry once (not stick on raw id).
    const nextKey = `${model || ''}|${id || ''}`;
    if (nextKey !== '|' && hydrateFailedKeys.value.has(nextKey)) {
      const next = new Set(hydrateFailedKeys.value);
      next.delete(nextKey);
      hydrateFailedKeys.value = next;
    }
    scheduleHydrate(model, id);
  },
  { immediate: true },
);
</script>
