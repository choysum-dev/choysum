<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <div
    class="choy-import-review-grid flex min-h-0 w-full flex-1 flex-col gap-2"
    data-testid="choy-import-review-grid"
  >
    <!--
      Mapping SelectionFields bind mappingFormStore. ImportPanel wraps this grid in a
      sibling mapping ChoyFormView so form-root matches that store (not the upload form).
      Standalone mounts create a local store and rely on the :store prop (no alien root).
    -->
    <!--
      Fixed outer frame = mapping header + 5 sample rows. Keep virtualize=false
      (content-sized host): virtualize=auto + tableHeight hangs the QuickJS FE host.
    -->
    <div
      v-if="mappingFormStore"
      class="import-review-mapped-frame shrink-0 overflow-hidden rounded-md border border-border"
      data-testid="choy-import-review-grid-mapped-table"
      :style="{ height: `${resolvedMappedTableHeight}px` }"
    >
      <ChoyTableHost
        class="import-review-table import-review-table--mapped border-0"
        :data="tableRows"
        row-key="__rowKey"
        :row-height="REVIEW_ROW_HEIGHT"
        :header-height="REVIEW_MAPPING_HEADER_HEIGHT"
        :virtualize="false"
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
                :key="`${col.prop}:${String(mapping?.[col.header] ?? '')}`"
                :store="mappingFormStore"
                :prop="col.prop"
                hide-label
                orientation="vertical"
                buffer-strategy="live"
                clearable
                :placeholder="resolvedMapPlaceholder"
                render-mode="inline"
                class="import-review-map-field w-full min-w-0 max-w-full"
                :data-testid="`import-review-map-${col.prop}`"
              />
            </div>
          </template>
        </ChoyTableColumn>
        <template #empty>
          <div class="min-h-[4.5rem]" />
        </template>
      </ChoyTableHost>
    </div>
    <p
      v-if="sampleCaption"
      class="import-review-sample-caption shrink-0 text-xs text-muted-foreground"
      data-testid="import-review-sample-caption"
    >
      {{ sampleCaption }}
    </p>
    <!-- No CSV headers yet: keep table chrome so the dialog shell does not look empty. -->
    <ChoyTableHost
      v-else
      class="import-review-table import-review-table--empty min-h-0 flex-1"
      data-testid="choy-import-review-grid-empty-table"
      :data="[]"
      row-key="__rowKey"
      :row-height="REVIEW_ROW_HEIGHT"
      :header-height="REVIEW_EMPTY_HEADER_HEIGHT"
      :table-height="tableHeight"
      :virtualize="false"
      :frameless="true"
      :enable-sorting="false"
      :enable-column-resize="false"
      column-fill-mode="embed-auto"
    >
      <ChoyTableColumn
        prop="__empty"
        data-key="__empty"
        col-key="__empty"
        :label="emptyHeaderHint"
        :sortable="false"
        :header-interactive="true"
      >
        <template #header>
          <span class="text-xs font-normal text-muted-foreground">{{ emptyHeaderHint }}</span>
        </template>
      </ChoyTableColumn>
      <template #empty>
        <!-- At least 5 sample rows tall; grows with the dialog so the drop target can fill. -->
        <div
          class="import-review-empty-body flex w-full min-h-0 flex-1 flex-col items-stretch"
          data-testid="choy-import-review-grid-empty-body"
          :style="{ minHeight: `${EMPTY_BODY_MIN_HEIGHT}px` }"
        >
          <slot name="empty-body">
            <div class="flex flex-1 items-center justify-center px-6 text-center text-sm text-muted-foreground">
              {{ emptyDescription }}
            </div>
          </slot>
        </div>
      </template>
    </ChoyTableHost>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import ChoyTableHost from '@/web/web/components/internal/ChoyTableHost.vue';
import ChoyTableColumn from '@/web/web/components/table/ChoyTableColumn.vue';
import type { UiModelStore } from '@/web/web/stores/uiModelStore';
import type { SelectionItem } from '@/web/web/stores/modelStore';
import { createTranslate } from '@/web/web/i18n';
import {
  buildImportReviewPropByHeader,
  createImportReviewMappingStore,
  type ImportReviewFieldOption,
} from '@/web/web/dialogs/import/importReviewMappingStore';
import { IMPORT_REVIEW_SAMPLE_ROW_LIMIT } from '@/web/web/dialogs/import/peekImportCsv';

defineOptions({ name: 'ChoyImportReviewGrid' });

export type { ImportReviewFieldOption };

/** Column track sized for translated `label (path)` titles; list portal has its own floor. */
const REVIEW_COL_WIDTH = 200;
const REVIEW_COL_MIN_WIDTH = 160;
const REVIEW_ROW_HEIGHT = 32;
const REVIEW_MAPPING_HEADER_HEIGHT = 64;
const REVIEW_EMPTY_HEADER_HEIGHT = 40;
/** Empty body reserves the same vertical budget as a full sample peek. */
const EMPTY_BODY_MIN_HEIGHT = IMPORT_REVIEW_SAMPLE_ROW_LIMIT * REVIEW_ROW_HEIGHT;
/** Mapped table: mapping header + up to IMPORT_REVIEW_SAMPLE_ROW_LIMIT sample rows. */
const MAPPED_TABLE_HEIGHT =
  REVIEW_MAPPING_HEADER_HEIGHT + IMPORT_REVIEW_SAMPLE_ROW_LIMIT * REVIEW_ROW_HEIGHT;

const props = withDefaults(
  defineProps<{
    headers: string[];
    /** Data rows aligned to headers (no header row). */
    sampleRows?: string[][];
    /** Importable field paths (value) with display labels. */
    fieldOptions?: ImportReviewFieldOption[];
    /** Empty string means ignore that CSV column. */
    mapping?: Record<string, string>;
    /** Unmapped select placeholder (empty selection = ignore). */
    mapPlaceholder?: string;
    /**
     * Optional outer frame height for the mapped table (header + body). Default is
     * the fixed 5-row peek budget so short samples do not stretch with the dialog.
     */
    tableHeight?: number;
    /**
     * Parent-owned mapping UiModelStore (ImportPanel FormView). Omit so this
     * component creates a local store (standalone mounts / unit tests).
     */
    mappingStore?: UiModelStore | null;
    /** Prop-name map paired with a parent-owned mappingStore. */
    mappingPropByHeader?: Record<string, string> | null;
  }>(),
  {
    sampleRows: () => [],
    fieldOptions: () => [],
    mapping: () => ({}),
    mapPlaceholder: '',
    mappingStore: undefined,
    mappingPropByHeader: undefined,
  },
);

/** Prefer an explicit prop; otherwise lock to the 5-row peek budget. */
const resolvedMappedTableHeight = computed(() => {
  const raw = props.tableHeight;
  if (raw != null && Number.isFinite(raw) && raw > 0) return raw;
  return MAPPED_TABLE_HEIGHT;
});

const parentOwnsStore = computed(() => props.mappingStore !== undefined);

const emit = defineEmits<{
  (e: 'update:mapping', mapping: Record<string, string>): void;
  (e: 'mapping-change', mapping: Record<string, string>): void;
}>();

const { _t } = createTranslate('web', { scope: 'web/dialogs/import/ChoyImportReviewGrid' });

const emptyDescription = _t('Upload a file to review column mappings.');
const emptyHeaderHint = _t('Column mapping');
const resolvedMapPlaceholder = computed(
  () => String(props.mapPlaceholder || '').trim() || _t('Select a field…'),
);

const ownedMappingFormStore = shallowRef<UiModelStore | null>(null);
const ownedMappingPropByHeader = ref<Record<string, string>>({});
let mappingStoreSeq = 0;
let suppressEmit = false;
let suppressEmitToken = 0;

/** Active mapping store: parent FormView store when provided, else locally owned. */
const mappingFormStore = computed(() =>
  parentOwnsStore.value ? props.mappingStore ?? null : ownedMappingFormStore.value,
);

const mappingPropByHeader = computed(() => {
  if (parentOwnsStore.value) {
    if (props.mappingPropByHeader && Object.keys(props.mappingPropByHeader).length) {
      return props.mappingPropByHeader;
    }
    if (!props.mappingStore) return {} as Record<string, string>;
    return buildImportReviewPropByHeader(props.headers ?? []);
  }
  return ownedMappingPropByHeader.value;
});

/** Muted note under the mapped table: local peek only (full-file counts live in Validate). */
const sampleCaption = computed(() => {
  const shown = (props.sampleRows ?? []).length;
  if (!shown || !mappingFormStore.value) return '';
  return _t('Showing first %s sample rows', String(shown));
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
 * Catalog options plus CSV headers as identity candidates. Headers stay selectable
 * even when the catalog is sparse, so export round-trip paths can auto-map and
 * Combobox will not reject the controlled value as an unknown option.
 * Prefer catalog `label (path)` titles from ImportPanel; keep header fallbacks as path.
 */
const effectiveFieldOptions = computed<ImportReviewFieldOption[]>(() => {
  const byValue = new Map<string, ImportReviewFieldOption>();
  for (const o of props.fieldOptions ?? []) {
    const value = String(o.value ?? '').trim();
    if (!value) continue;
    byValue.set(value, {
      value,
      label: String(o.label || o.value || '').trim() || value,
      group: o.group,
    });
  }
  for (const h of props.headers ?? []) {
    const value = String(h ?? '').trim();
    if (!value || byValue.has(value)) continue;
    byValue.set(value, { value, label: value });
  }
  return [...byValue.values()];
});

/** Field options only — empty select means ignore (no dedicated Ignore option). */
const selectionItems = computed<SelectionItem[]>(() =>
  effectiveFieldOptions.value.map(opt => ({
    value: opt.value,
    label: opt.label || opt.value,
    group: opt.group,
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

function pathFromStoreValue(raw: unknown): string {
  if (raw == null) return '';
  return String(raw).trim();
}

function rawStoreKey(raw: unknown): string {
  if (raw == null) return '';
  return String(raw).trim();
}

function selectionValueSet(items: SelectionItem[]): Set<string> {
  return new Set(items.map(item => String(item.value ?? '').trim()).filter(Boolean));
}

/**
 * Resolve the select value for a CSV header. Parent mapping wins; empty / missing path
 * is null (placeholder = ignore). Drop paths no longer in the option list.
 * Without a parent mapping, identity-map only catalog paths (or every header when the
 * catalog is empty and options are header fallbacks).
 */
function desiredStoreValueForHeader(header: string, valid: Set<string>): string | null {
  if (Object.prototype.hasOwnProperty.call(props.mapping ?? {}, header)) {
    const raw = String(props.mapping?.[header] ?? '').trim();
    if (!raw) return null;
    return valid.has(raw) ? raw : null;
  }
  const catalogPaths = new Set(
    (props.fieldOptions ?? []).map(o => String(o.value ?? '').trim()).filter(Boolean),
  );
  if (catalogPaths.size === 0) {
    return valid.has(header) ? header : null;
  }
  return catalogPaths.has(header) && valid.has(header) ? header : null;
}

function readMappingFromStore(): Record<string, string> {
  const values = mappingFormStore.value?.getValues() ?? {};
  const out: Record<string, string> = {};
  for (const header of props.headers) {
    const prop = mappingPropByHeader.value[header];
    if (!prop) {
      out[header] = pathFromStoreValue(desiredStoreValueForHeader(header, selectionValueSet(selectionItems.value)));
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
  // mapping-change first so parents can compare against the pre-v-model value
  // (v-model:mapping would otherwise make equality guards always see a match).
  emit('mapping-change', next);
  emit('update:mapping', next);
}

function applyDesiredMappingToStore(valid: Set<string>): void {
  const store = mappingFormStore.value;
  if (!store) return;
  for (const header of props.headers) {
    const prop = mappingPropByHeader.value[header];
    if (!prop) continue;
    const next = desiredStoreValueForHeader(header, valid);
    if (rawStoreKey(store.getField(prop)) !== rawStoreKey(next)) {
      store.setField(prop, next);
    }
  }
}

function onMappingStoreChange(): void {
  if (suppressEmit) return;
  // Always emit: intentional clears (including the last mapped column → ignore) must
  // reach the parent. Rebuild/option refresh restores via releaseSuppressEmit instead.
  emitMapping(readMappingFromStore());
}

async function releaseSuppressEmit(token: number): Promise<void> {
  await nextTick();
  await nextTick();
  if (token !== suppressEmitToken) return;
  // Combobox mount can wipe selects while we were suppressed — put parent mapping back
  // before listeners see an empty store, without blocking later user clears.
  const parentMapping = props.mapping ?? {};
  if (
    Object.keys(parentMapping).length > 0 &&
    mappingHasMappedColumn(parentMapping) &&
    !mappingHasMappedColumn(readMappingFromStore())
  ) {
    applyDesiredMappingToStore(selectionValueSet(selectionItems.value));
    await nextTick();
    await nextTick();
    if (token !== suppressEmitToken) return;
  }
  suppressEmit = false;
}

function rebuildMappingFormStore(): void {
  if (parentOwnsStore.value) return;
  const headers = props.headers ?? [];
  if (!headers.length) {
    ownedMappingFormStore.value = null;
    ownedMappingPropByHeader.value = {};
    return;
  }
  const token = ++suppressEmitToken;
  suppressEmit = true;
  const built = createImportReviewMappingStore({
    headers,
    fieldOptions: props.fieldOptions,
    mapping: props.mapping,
    storeId: `ui-model:import-review-grid:${++mappingStoreSeq}`,
  });
  ownedMappingPropByHeader.value = built.propByHeader;
  ownedMappingFormStore.value = built.store;
  // Only seed parent when it has no mapping yet. If parent already set identity mapping
  // (ImportPanel buildInitialMapping), emitting here can race and wipe it.
  const parentMapping = props.mapping ?? {};
  if (!Object.keys(parentMapping).length) {
    emitMapping(readMappingFromStore());
  }
  void releaseSuppressEmit(token);
}

watch(
  () =>
    parentOwnsStore.value
      ? ''
      : `${(props.headers ?? []).join('\0')}\n${(props.fieldOptions ?? []).map(o => `${o.value}\0${o.label}`).join('\n')}`,
  () => {
    if (!parentOwnsStore.value) rebuildMappingFormStore();
  },
  { immediate: true },
);

// When parent swaps the mapping store, re-bind suppress and sync from mapping prop.
watch(
  () => (parentOwnsStore.value ? props.mappingStore : null),
  store => {
    if (!parentOwnsStore.value || !store) return;
    const token = ++suppressEmitToken;
    suppressEmit = true;
    applyDesiredMappingToStore(selectionValueSet(selectionItems.value));
    void releaseSuppressEmit(token);
  },
);

watch(
  () => JSON.stringify(props.mapping ?? {}),
  () => {
    const store = mappingFormStore.value;
    if (!store || suppressEmit) return;
    const token = ++suppressEmitToken;
    suppressEmit = true;
    applyDesiredMappingToStore(selectionValueSet(selectionItems.value));
    void releaseSuppressEmit(token);
  },
);

watch(selectionItems, items => {
  const store = mappingFormStore.value;
  if (!store) return;
  const valid = selectionValueSet(items);
  const token = ++suppressEmitToken;
  suppressEmit = true;
  for (const name of store.fieldNames) {
    store.setFieldSelection(name, items);
  }
  applyDesiredMappingToStore(valid);
  void releaseSuppressEmit(token).then(() => {
    if (token !== suppressEmitToken) return;
    emitMapping(readMappingFromStore());
  });
});

watch(
  () => mappingFormStore.value?.getValues(),
  () => {
    onMappingStoreChange();
  },
  { deep: true },
);

defineExpose({
  readMapping: readMappingFromStore,
  rebuildMappingFormStore,
});
</script>

<style scoped>
/* Mapped frame owns the border; drop the inner frameless host outline. */
.import-review-mapped-frame :deep(.choy-table-host) {
  border: 0;
  border-radius: 0;
}

/*
 * Empty host still flex-grows (drop / placeholder). Mapped frame is height-locked
 * to the 5-row peek budget — do not stretch it with the dialog.
 */
.import-review-table--empty {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}
.import-review-table--empty :deep(.relative.min-h-0),
.import-review-table--empty :deep([data-testid='choy-table-host-empty']) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}
.import-review-table--empty :deep(.choy-data-table) {
  flex: 0 0 auto;
}
.import-review-table--empty :deep(.choy-data-table__header) {
  color: var(--muted-foreground);
  font-size: 0.75rem;
  font-weight: 400;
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

<!-- Portaled list is outside the scoped tree; keep a readable floor for nested label (path). -->
<style>
body:has(.import-review-map-field [data-slot='combobox-trigger'][data-state='open'])
  [data-slot='combobox-content'] {
  min-width: 16rem;
  width: max(16rem, var(--reka-combobox-trigger-width, 16rem));
}
</style>
