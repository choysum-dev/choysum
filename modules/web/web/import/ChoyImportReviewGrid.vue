<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div class="choy-import-review-grid flex min-h-0 w-full flex-col gap-2" data-testid="choy-import-review-grid">
    <ChoyFormView
      v-if="mappingFormStore"
      ref="mappingFormViewRef"
      class="import-review-mapping-form min-h-0 flex-1"
      :store="mappingFormStore"
      :initial-values="mappingFormInitialValues"
      view-mode="edit"
      v-bind="embeddedFormChrome"
      :cancel-handler="cancelHandler"
      @change="onMappingFormChange"
    >
      <template #default>
        <ChoyTableHost
          class="import-review-table min-h-0"
          :data="tableRows"
          row-key="__rowKey"
          :row-height="32"
          :header-height="64"
          :table-height="tableHeight"
          :virtualize="'auto'"
          :frameless="true"
          :enable-sorting="false"
          :enable-column-resize="true"
          column-fill-mode="embed-auto"
          :store="mappingFormStore"
        >
          <ChoyTableColumn
            v-for="col in columns"
            :key="col.prop"
            :prop="col.dataKey"
            :data-key="col.dataKey"
            :col-key="col.prop"
            :label="col.header"
            :sortable="false"
            :header-interactive="true"
            :width="REVIEW_COL_WIDTH"
            :min-width="REVIEW_COL_MIN_WIDTH"
          >
            <template #header>
              <div
                class="import-review-col-head flex w-full min-w-0 max-w-full flex-col gap-1 overflow-hidden py-0.5"
                :data-import-map-state="isIgnoredHeader(col.header) ? 'ignored' : 'mapped'"
                @click.stop
              >
                <span
                  class="block truncate text-[0.7rem] font-medium leading-4 tracking-wide text-foreground"
                  :title="col.header"
                >
                  {{ col.header }}
                </span>
                <ChoySelectionField
                  :store="mappingFormStore"
                  :prop="col.prop"
                  hide-label
                  orientation="vertical"
                  buffer-strategy="live"
                  clearable
                  :placeholder="resolvedIgnoreLabel"
                  render-mode="inline"
                  class="import-review-map-field w-full min-w-0 max-w-full"
                  :data-testid="`import-review-map-${col.prop}`"
                />
              </div>
            </template>
          </ChoyTableColumn>
        </ChoyTableHost>
      </template>
    </ChoyFormView>
    <ChoyEmpty
      v-else-if="!headers.length"
      data-testid="choy-import-review-grid-empty"
      :title="emptyTitle"
      :description="emptyDescription"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import ChoyEmpty from '@/web/web/components/layout/ChoyEmpty.vue';
import {
  useChoyFormDialogShell,
  type ChoyFormDialogViewApi,
} from '@/web/web/composables/useChoyFormDialogShell';
import { createUiModelStore, type UiModelStore } from '@/web/web/stores/uiModelStore';
import type { SelectionItem } from '@/web/web/stores/modelStore';
import { createTranslate } from '@/web/web/i18n';

defineOptions({ name: 'ChoyImportReviewGrid' });

export type ImportReviewFieldOption = { value: string; label: string };

/** Fixed track: compact sample columns; the portaled option list uses its own min width. */
const REVIEW_COL_WIDTH = 140;
const REVIEW_COL_MIN_WIDTH = 120;

const props = withDefaults(
  defineProps<{
    headers: string[];
    /** Data rows aligned to headers (no header row). */
    sampleRows?: string[][];
    /** Importable field paths (value) with display labels. */
    fieldOptions?: ImportReviewFieldOption[];
    /** Empty string means ignore that CSV column. */
    mapping?: Record<string, string>;
    ignoreLabel?: string;
    tableHeight?: number;
  }>(),
  {
    sampleRows: () => [],
    fieldOptions: () => [],
    mapping: () => ({}),
    ignoreLabel: '',
    tableHeight: 220,
  },
);

const emit = defineEmits<{
  (e: 'update:mapping', mapping: Record<string, string>): void;
  (e: 'mapping-change', mapping: Record<string, string>): void;
}>();

const { _t } = createTranslate('web', { scope: 'web/import/ChoyImportReviewGrid' });

const emptyTitle = _t('No columns');
const emptyDescription = _t('Upload a CSV with at least one header to review mappings.');
const resolvedIgnoreLabel = computed(() => String(props.ignoreLabel || '').trim() || _t('Ignore'));

const mappingFormViewRef = ref<ChoyFormDialogViewApi | null>(null);
const mappingFormStore = shallowRef<UiModelStore | null>(null);
const mappingFormInitialValues = shallowRef<Record<string, unknown>>({});
const mappingPropByHeader = ref<Record<string, string>>({});
let mappingStoreSeq = 0;
let suppressEmit = false;
let suppressEmitToken = 0;

const { embeddedFormChrome, cancelHandler } = useChoyFormDialogShell({
  onClose: () => undefined,
  formViewRef: mappingFormViewRef,
  saving: false,
  skipFormCancel: () => true,
});

type GridColumn = { header: string; prop: string; dataKey: string };

const columns = computed<GridColumn[]>(() => {
  const propBy = mappingPropByHeader.value;
  return props.headers.map(header => {
    const prop = propBy[header] || sanitizeHeaderFieldName(header, new Set());
    return { header, prop, dataKey: header };
  });
});

/** Empty / missing path means the CSV column is ignored for import. */
function isIgnoredHeader(header: string): boolean {
  return String(props.mapping?.[header] ?? '').trim() === '';
}

const tableRows = computed(() => {
  const headers = props.headers;
  return (props.sampleRows ?? []).map((cells, index) => {
    const row: Record<string, unknown> = { __rowKey: `r${index}` };
    for (let i = 0; i < headers.length; i += 1) {
      const key = headers[i]!;
      row[key] = String(cells[i] ?? '');
    }
    return row;
  });
});

/**
 * Prefer catalog options; if DescribeImportFields failed/empty, fall back to CSV
 * headers as identity candidates so round-trip exports remain selectable.
 */
/**
 * Prefer the field path in Review selects so options stay short and match CSV headers
 * (`UpdatedAt` over `Updated At (UpdatedAt)`).
 */
function compactFieldLabel(value: string, _label: string): string {
  return String(value || '').trim();
}

const effectiveFieldOptions = computed<ImportReviewFieldOption[]>(() => {
  const opts = (props.fieldOptions ?? [])
    .map(o => {
      const value = String(o.value ?? '').trim();
      return { value, label: compactFieldLabel(value, String(o.label || o.value || '')) };
    })
    .filter(o => o.value);
  if (opts.length) return opts;
  return (props.headers ?? [])
    .map(h => String(h ?? '').trim())
    .filter(Boolean)
    .map(h => ({ value: h, label: h }));
});

const selectionItems = computed<SelectionItem[]>(() =>
  effectiveFieldOptions.value.map(opt => ({
    value: opt.value,
    label: opt.label || opt.value,
  })),
);

function sanitizeHeaderFieldName(header: string, used: Set<string>): string {
  let base = String(header || '')
    .trim()
    .replace(/[^\w]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_+/g, '_');
  if (!base) base = 'column';
  if (/^\d/.test(base)) base = `c_${base}`;
  let name = base;
  let seq = 2;
  while (used.has(name)) {
    name = `${base}_${seq}`;
    seq += 1;
  }
  used.add(name);
  return name;
}

/** Store null for ignore; parent mapping still uses empty string. */
function storeValueForPath(path: string): string | null {
  const trimmed = String(path ?? '').trim();
  return trimmed || null;
}

function pathFromStoreValue(raw: unknown): string {
  if (raw == null) return '';
  return String(raw).trim();
}

function defaultFieldPath(header: string): string | null {
  if (Object.prototype.hasOwnProperty.call(props.mapping ?? {}, header)) {
    return storeValueForPath(String(props.mapping?.[header] ?? ''));
  }
  const paths = new Set(effectiveFieldOptions.value.map(o => o.value));
  if (paths.has(header)) return header;
  return null;
}

function mappingFormValues(): Record<string, unknown> {
  const draft = mappingFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
  const storeValues = mappingFormStore.value?.getValues() ?? {};
  if (!draft || typeof draft !== 'object') return storeValues;
  // Prefer draft when it actually carries field keys; empty create frames must not
  // shadow store/initialValues before FormView finishes seeding.
  for (const name of mappingFormStore.value?.fieldNames ?? []) {
    if (Object.prototype.hasOwnProperty.call(draft, name)) {
      return { ...storeValues, ...draft };
    }
  }
  return storeValues;
}

function syncStoreFromDraft(): void {
  const draft = mappingFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
  const store = mappingFormStore.value;
  if (!draft || typeof draft !== 'object' || !store) return;
  for (const name of store.fieldNames) {
    if (!Object.prototype.hasOwnProperty.call(draft, name)) continue;
    store.setField(name, draft[name]);
  }
}

function readMappingFromStore(): Record<string, string> {
  const values = mappingFormValues();
  const out: Record<string, string> = {};
  for (const header of props.headers) {
    const prop = mappingPropByHeader.value[header];
    if (!prop) {
      out[header] = pathFromStoreValue(defaultFieldPath(header));
      continue;
    }
    out[header] = pathFromStoreValue(values[prop]);
  }
  return out;
}

function mappingHasMappedColumn(mapping: Record<string, string>): boolean {
  return Object.values(mapping).some(v => String(v ?? '').trim() !== '');
}

function emitMapping(next: Record<string, string>): void {
  emit('update:mapping', next);
  emit('mapping-change', next);
}

function onMappingFormChange(): void {
  if (suppressEmit) return;
  syncStoreFromDraft();
  const next = readMappingFromStore();
  // Guard against FormView/Combobox mount frames that briefly report empty drafts
  // after parent already holds a valid identity mapping from Preview.
  const parentMapping = props.mapping ?? {};
  if (
    Object.keys(parentMapping).length > 0 &&
    mappingHasMappedColumn(parentMapping) &&
    !mappingHasMappedColumn(next)
  ) {
    return;
  }
  emitMapping(next);
}

async function releaseSuppressEmit(token: number): Promise<void> {
  await nextTick();
  await nextTick();
  if (token !== suppressEmitToken) return;
  suppressEmit = false;
}

function rebuildMappingFormStore(): void {
  const headers = props.headers ?? [];
  if (!headers.length) {
    mappingFormStore.value = null;
    mappingFormInitialValues.value = {};
    mappingPropByHeader.value = {};
    return;
  }
  const used = new Set<string>();
  const propByHeader: Record<string, string> = {};
  const selection = selectionItems.value;
  const fields = headers.map(header => {
    const prop = sanitizeHeaderFieldName(header, used);
    propByHeader[header] = prop;
    return {
      name: prop,
      label: header,
      type: 'selection' as const,
      selection,
    };
  });
  const initialValues: Record<string, unknown> = {};
  for (const header of headers) {
    const prop = propByHeader[header]!;
    initialValues[prop] = defaultFieldPath(header);
  }
  const token = ++suppressEmitToken;
  suppressEmit = true;
  mappingPropByHeader.value = propByHeader;
  mappingFormInitialValues.value = initialValues;
  mappingFormStore.value = createUiModelStore({
    storeId: `ui-model:import-review-grid:${++mappingStoreSeq}`,
    fields,
    initialValues,
  });
  // Only seed parent when it has no mapping yet. If parent already set identity mapping
  // (ImportPanel buildInitialMapping), emitting here can race and wipe it to Ignore.
  const parentMapping = props.mapping ?? {};
  if (!Object.keys(parentMapping).length) {
    emitMapping(readMappingFromStore());
  }
  void releaseSuppressEmit(token);
}

watch(
  () =>
    `${(props.headers ?? []).join('\0')}\n${(props.fieldOptions ?? []).map(o => `${o.value}\0${o.label}`).join('\n')}`,
  () => {
    rebuildMappingFormStore();
  },
  { immediate: true },
);

watch(
  () => JSON.stringify(props.mapping ?? {}),
  () => {
    const store = mappingFormStore.value;
    if (!store || suppressEmit) return;
    suppressEmit = true;
    for (const header of props.headers) {
      const prop = mappingPropByHeader.value[header];
      if (!prop) continue;
      const next = Object.prototype.hasOwnProperty.call(props.mapping ?? {}, header)
        ? storeValueForPath(String(props.mapping?.[header] ?? ''))
        : defaultFieldPath(header);
      const current = pathFromStoreValue(store.getField(prop));
      const nextPath = pathFromStoreValue(next);
      if (current !== nextPath) {
        store.setField(prop, next);
      }
    }
    suppressEmit = false;
  },
);

watch(selectionItems, items => {
  const store = mappingFormStore.value;
  if (!store) return;
  const valid = new Set(items.map(item => String(item.value ?? '')));
  for (const name of store.fieldNames) {
    store.setFieldSelection(name, items);
    const current = pathFromStoreValue(store.getField(name));
    if (current && !valid.has(current)) {
      store.setField(name, null);
    }
  }
});

defineExpose({
  readMapping: readMappingFromStore,
  rebuildMappingFormStore,
});
</script>

<style scoped>
.import-review-mapping-form :deep([data-testid='form-sheet']),
.import-review-mapping-form :deep(.choy-form-view__sheet),
.import-review-mapping-form :deep(form) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0;
  padding: 0;
  border: 0;
  box-shadow: none;
}

/* Clip header controls to the column track so adjacent selects cannot paint over each other. */
.import-review-table :deep(.choy-data-table__header [role='columnheader']) {
  overflow: hidden;
  min-width: 0;
}
.import-review-table :deep(.choy-data-table__header [data-interactive-header]) {
  min-width: 0;
  overflow: hidden;
}

/*
 * Inline Selection defaults to inline-flex (shrink-to-label). Force full column width so
 * the trigger — and the portaled list that mirrors --reka-combobox-trigger-width — stay readable.
 */
.import-review-map-field,
.import-review-map-field :deep(.choy-field-base__inline),
.import-review-map-field :deep(.choy-field-base__inline-wrap),
.import-review-map-field :deep(.choy-selection-field),
.import-review-map-field :deep([data-slot='combobox-anchor']),
.import-review-map-field :deep([data-slot='combobox-trigger']) {
  display: flex;
  width: 100%;
  max-width: 100%;
  min-width: 0;
}
.import-review-map-field :deep([data-slot='combobox-trigger']) {
  height: 1.75rem;
  overflow: hidden;
  padding-inline: 0.5rem;
  font-size: 0.75rem;
  line-height: 1.25rem;
  cursor: pointer;
  /* Opaque so table-header muted chrome does not show through. */
  background-color: var(--background);
  transition: border-color 120ms ease;
}
.import-review-map-field :deep([data-slot='combobox-trigger']:hover:not(:disabled)),
.import-review-map-field :deep([data-slot='combobox-trigger'][data-state='open']) {
  border-color: var(--color-ring);
  background-color: var(--background);
}
</style>

<!-- Portaled list is outside the scoped tree; keep a readable floor wider than the column. -->
<style>
body:has(.import-review-map-field [data-slot='combobox-trigger'][data-state='open'])
  [data-slot='combobox-content'] {
  min-width: 14rem;
  width: max(14rem, var(--reka-combobox-trigger-width, 14rem));
}
</style>
