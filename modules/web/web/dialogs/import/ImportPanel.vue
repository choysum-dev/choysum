<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="import-panel-dialog flex w-full max-w-5xl flex-col gap-4 overflow-hidden p-5"
      :style="{ maxHeight: '90vh', minHeight: 'min(90vh, 28rem)' }"
      :show-close-button="dialogDismissible"
      :dismissible="dialogDismissible"
    >
      <ChoyDialogHeader class="shrink-0 text-start">
        <ChoyDialogTitle>{{ title }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <ChoyDialogError v-if="bannerError" :message="bannerError" class="mt-1 shrink-0" />

      <!--
        Upload FormView (ImportFile) and mapping ReviewGrid are siblings so SelectionField
        does not inherit the upload form-root. Empty drop lives only in the upload view.
      -->
      <div class="import-panel-body flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        <ChoyFormView
          v-if="uploadFormStore"
          ref="uploadFormViewRef"
          class="import-panel-form"
          :class="
            hasUploadSelection
              ? 'import-panel-form--bar shrink-0'
              : 'import-panel-form--drop flex min-h-0 flex-1 flex-col overflow-hidden'
          "
          :store="uploadFormStore"
          :local-store="uploadFormStore"
          view-mode="create"
          v-bind="embeddedFormChrome"
          :initial-values="uploadFormInitialValues"
          @change="onUploadFormChange"
        >
          <template #default>
            <ChoyBinaryField
              v-if="hasUploadSelection"
              :store="uploadFormStore"
              prop="ImportFile"
              hide-label
              orientation="vertical"
              buffer-strategy="live"
              accept=".csv,text/csv"
              class="import-panel-upload-bar shrink-0"
              data-testid="import-panel-upload-file"
            />
            <ChoyBinaryField
              v-else
              :store="uploadFormStore"
              prop="ImportFile"
              hide-label
              :compact="false"
              orientation="vertical"
              buffer-strategy="live"
              accept=".csv,text/csv"
              :upload-drop-text="csvDropLabel"
              class="import-panel-upload-drop w-full min-h-0 flex-1"
              data-testid="import-panel-upload-file"
            />
          </template>
        </ChoyFormView>

        <ChoyDialogError
          v-if="hasUploadSelection && headers.length > 0 && !hasMappedColumn"
          variant="warning"
          class="shrink-0"
          :message="noMappedBanner"
          data-testid="import-panel-no-mapped-columns"
        />

        <ChoyFormView
          v-if="hasUploadSelection && mappingFormStore"
          class="import-panel-mapping-form flex min-h-0 flex-1 flex-col overflow-hidden"
          :store="mappingFormStore"
          :local-store="mappingFormStore"
          view-mode="create"
          embedded
          :resolve-record-id-from-route="false"
        >
          <ChoyImportReviewGrid
            v-model:mapping="columnMappingState"
            class="min-h-0 flex-1"
            :headers="headers"
            :sample-rows="sampleRows"
            :field-options="catalogOptions"
            :map-placeholder="mapFieldPlaceholder"
            :mapping-store="mappingFormStore"
            :mapping-prop-by-header="mappingPropByHeader"
            @mapping-change="onReviewMappingChange"
          />
        </ChoyFormView>

        <div v-if="showValidateSummary" class="flex shrink-0 flex-col gap-2">
          <button
            type="button"
            class="import-panel-preview-summary inline-flex w-fit max-w-full items-center gap-1 text-start text-sm disabled:cursor-default"
            :class="validateSummaryToneClass"
            data-testid="import-panel-preview-summary"
            :disabled="!previewMessages.length"
            :aria-expanded="previewMessagesExpanded"
            :aria-controls="previewMessages.length ? 'import-panel-preview-messages' : undefined"
            @click="togglePreviewMessages"
          >
            <ChevronRight
              v-if="previewMessages.length"
              class="size-3.5 shrink-0 transition-transform"
              :class="previewMessagesExpanded ? 'rotate-90' : ''"
              aria-hidden="true"
            />
            <span class="min-w-0">{{ validateSummary }}</span>
          </button>
          <ul
            v-if="previewMessagesExpanded && previewMessages.length"
            id="import-panel-preview-messages"
            class="import-panel-preview-messages m-0 list-none overflow-auto p-0"
            data-testid="import-panel-preview-messages"
            :style="{ maxHeight: PREVIEW_MESSAGES_MAX_HEIGHT }"
          >
            <li
              v-for="(msg, i) in previewMessages"
              :key="i"
              class="import-panel-preview-messages__item py-0.5 text-sm"
            >
              <span class="tabular-nums">{{ formatPreviewMessageRow(msg.row) }}</span>
              <template v-if="String(msg.field || '').trim()">
                <span> · </span>
                <span>{{ String(msg.field).trim() }}</span>
              </template>
              <template v-if="String(msg.text || '').trim()">
                <span> · </span>
                <span>{{ String(msg.text).trim() }}</span>
              </template>
              <template v-if="String(msg.code || '').trim()">
                <span> · {{ String(msg.code).trim() }}</span>
              </template>
            </li>
          </ul>
        </div>
      </div>

      <ChoyDialogFooter class="shrink-0 items-center border-t border-border pt-4">
        <p
          v-if="footerHint"
          class="import-panel-footer-hint me-auto max-w-[min(100%,22rem)] text-sm"
          data-testid="import-panel-footer-hint"
        >
          {{ footerHint }}
        </p>
        <ChoyAction
          :variant="validateActionVariant"
          :disabled="!canValidate"
          :busy="busy"
          data-testid="import-panel-validate-action"
          @execute="runValidate"
        >
          {{ validateActionLabel }}
        </ChoyAction>
        <ChoyAction
          :variant="importActionVariant"
          :disabled="!canImport"
          :busy="busy"
          data-testid="import-panel-import-action"
          @execute="commitImport"
        >
          {{ importActionLabel }}
        </ChoyAction>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogError,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import { stripConnectErrorMessage } from '@/web/web/composables/stripConnectErrorMessage';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { ChevronRight } from 'lucide-vue-next';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoyBinaryField from '@/web/web/components/field/ChoyBinaryField.vue';
import {
  hasAttachment,
  hasPendingLocalFile,
} from '@/web/web/components/field/attachmentFieldHelpers';
import { useChoyFormDialogShell } from '@/web/web/composables/useChoyFormDialogShell';
import {
  describeImportFields,
  parseHeaders,
  previewImport,
  runImport,
  type ImportFieldNode,
  type ImportReport,
} from '@/core/web/import';
import { uploadImportCsv } from '@/core/web/import/upload_csv';
import { createTranslate } from '@/web/web/i18n';
import { useImportUploadForm } from '@/web/web/dialogs/import/useImportUploadForm';
import { useImportReviewMappingForm } from '@/web/web/dialogs/import/useImportReviewMappingForm';
import ChoyImportReviewGrid from '@/web/web/dialogs/import/ChoyImportReviewGrid.vue';
import {
  IMPORT_EXTERNAL_ID_PATH,
  buildImportCatalogFieldOptions,
} from '@/web/web/dialogs/import/importCatalogOptions';
import { peekImportCsv } from '@/web/web/dialogs/import/peekImportCsv';
import { createModelStore } from '@/web/web/stores/registry';
import { FIELD_PRESENTATION_FIELDS_GET_ATTRS } from '@/web/web/stores/fieldsGet';

defineOptions({ name: 'ImportPanel' });

const props = defineProps<{
  model: string;
  companyId?: string;
  columnMapping?: Record<string, string>;
  uploadHint?: string;
}>();

const emit = defineEmits<{
  (e: 'imported'): void;
}>();

const { _t } = createTranslate('web', { scope: 'web/dialogs/import/ImportPanel' });

const visible = defineModel<boolean>({ default: false });

function closeImportPanel(): void {
  visible.value = false;
}

const title = _t('Import data');
const importFileLabel = _t('CSV file');
const csvDropLabel = _t('Drop a CSV file here, or click to choose');
const mapFieldPlaceholder = _t('Select a field…');
const validateLabel = _t('Validate');
const revalidateLabel = _t('Re-validate');
const importActionLabel = _t('Import');
const noMappedBanner = _t('Map at least one column before importing.');
const validateBeforeImportHint = _t('Validate before importing.');
const mappingChangedHint = _t('Mapping changed. Validate again.');
const externalIdFieldLabel = _t('External ID');
const scalarsGroupLabel = _t('Scalars');
const externalIdGroupLabel = _t('External ID');
const advancedFieldLabel = _t('advanced');

function formatPreviewMessageRow(row: unknown): string {
  const n = String(row ?? '').trim();
  return _t('Row %s', n || '—');
}

/** Cap expanded preview rows so the dialog footer stays on screen. */
const PREVIEW_MESSAGES_MAX_HEIGHT = '12rem';

const busy = ref(false);
/** Preview message rows stay collapsed until the user expands them. */
const previewMessagesExpanded = ref(false);

const selectedFile = ref<File | null>(null);
const sourceRef = ref('');
const headers = ref<string[]>([]);
const sampleRows = ref<string[][]>([]);
const columnMappingState = ref<Record<string, string>>({});
const catalogFields = ref<ImportFieldNode[]>([]);
const catalogDefaults = ref<string[]>([]);
const catalogError = ref('');
const previewReport = ref<ImportReport | null>(null);
const importError = ref('');
/** True after mapping edits clear a prior Validate result. */
const mappingNeedsRevalidate = ref(false);
/** FieldsGet-translated titles for the active model (root field names). */
const fieldTitleByName = shallowRef<Record<string, string>>({});

const bannerError = computed(() => {
  const catalog = String(catalogError.value || '').trim();
  const importMsg = String(importError.value || '').trim();
  return catalog || importMsg;
});

let sessionToken = 0;
let previewAbort: AbortController | null = null;
let catalogAbort: AbortController | null = null;

const previewMessages = computed(() => previewReport.value?.messages ?? []);
const validateFailed = computed(() => (previewReport.value?.stats?.error ?? 0) > 0);
const validateSummary = computed(() => {
  const stats = previewReport.value?.stats;
  if (!stats) return '';
  if ((stats.error ?? 0) > 0) {
    return _t(
      'Validation: %s succeeded, %s failed (%s rows)',
      String(stats.ok ?? 0),
      String(stats.error ?? 0),
      String(stats.total ?? 0),
    );
  }
  return _t('Validated: %s rows', String(stats.total ?? 0));
});
const validateSummaryToneClass = computed(() =>
  validateFailed.value ? 'import-panel-preview-summary--error' : 'import-panel-preview-summary--ok',
);

function togglePreviewMessages(): void {
  if (!previewMessages.value.length) return;
  previewMessagesExpanded.value = !previewMessagesExpanded.value;
}

const hasMappedColumn = computed(() =>
  Object.values(columnMappingState.value).some(v => String(v ?? '').trim() !== ''),
);

/** Show validate outcome after an explicit Validate click (pass or fail). */
const showValidateSummary = computed(
  () => hasMappedColumn.value && previewReport.value != null,
);

const canValidate = computed(() => !!sourceRef.value && hasMappedColumn.value);

/** Import stays gated on a successful explicit Validate. */
const canImport = computed(
  () =>
    !!sourceRef.value &&
    hasMappedColumn.value &&
    previewReport.value != null &&
    (previewReport.value.stats?.error ?? 0) === 0,
);

const validateActionLabel = computed(() =>
  previewReport.value != null ? revalidateLabel : validateLabel,
);

/** Validate is primary until Import becomes available. */
const validateActionVariant = computed(() => (canImport.value ? 'outline' : 'default'));
const importActionVariant = computed(() => (canImport.value ? 'default' : 'outline'));

const footerHint = computed(() => {
  if (!canValidate.value) return '';
  if (mappingNeedsRevalidate.value) return mappingChangedHint;
  if (previewReport.value == null) return validateBeforeImportHint;
  return '';
});

const catalogOptions = computed(() =>
  buildImportCatalogFieldOptions(catalogFields.value, {
    translate: {
      fieldString: name => fieldTitleByName.value[name],
      externalIdLabel: () => externalIdFieldLabel,
    },
    scalarsGroup: scalarsGroupLabel,
    externalIdGroup: externalIdGroupLabel,
    advancedLabel: advancedFieldLabel,
  }),
);

async function refreshFieldTitles(): Promise<void> {
  const model = String(props.model || '').trim();
  if (!model || !model.includes('.')) {
    fieldTitleByName.value = {};
    return;
  }
  try {
    const store = createModelStore(model);
    await store.ensureFieldsGet(undefined, [...FIELD_PRESENTATION_FIELDS_GET_ATTRS]);
    const next: Record<string, string> = {};
    for (const name of Object.keys(store.metadata?.fields ?? {})) {
      const title = store.getFieldsGetTranslatedString(name);
      if (title && String(title).trim()) next[name] = String(title).trim();
    }
    fieldTitleByName.value = next;
  } catch {
    fieldTitleByName.value = {};
  }
}

/** Mapping sent to hub: include empty strings so unknown columns are skipped. */
const resolvedMapping = computed(() => {
  const mapping: Record<string, string> = {};
  for (const header of headers.value) {
    mapping[header] = String(columnMappingState.value[header] ?? '').trim();
  }
  return mapping;
});

function isActiveSession(token: number): boolean {
  return token === sessionToken;
}

function invalidateSession() {
  sessionToken += 1;
  previewAbort?.abort();
  previewAbort = null;
  catalogAbort?.abort();
  catalogAbort = null;
}

/** Last File that already triggered auto upload→parse (dedupe identical picks). */
let lastAutoUploadFile: File | null = null;

function clearUploadDerivedState() {
  sourceRef.value = '';
  headers.value = [];
  sampleRows.value = [];
  columnMappingState.value = {};
  previewReport.value = null;
  mappingNeedsRevalidate.value = false;
  previewMessagesExpanded.value = false;
  lastAutoUploadFile = null;
}

function invalidateImportBusy(): void {
  invalidateSession();
  busy.value = false;
}

const {
  uploadFormViewRef,
  uploadFormStore,
  uploadFormInitialValues,
  canPreview,
  rebuildUploadFormStore,
  onUploadFormChange,
  applySelectedUploadFile,
  clearUploadFile,
  resolvePreviewSource,
  writeStagedAttachment,
  disposeUploadForm,
} = useImportUploadForm({
  importFileLabel,
  selectedFile,
  sourceRef,
  busy,
  onInvalidateBusy: invalidateImportBusy,
  clearUploadDerivedState,
});

const {
  mappingFormStore,
  mappingPropByHeader,
  disposeMappingForm,
} = useImportReviewMappingForm({
  headers,
  fieldOptions: catalogOptions,
  mapping: columnMappingState,
});

const {
  embeddedFormChrome,
  dismissible: dialogDismissible,
} = useChoyFormDialogShell({
  onClose: closeImportPanel,
  formViewRef: uploadFormViewRef,
  saving: busy,
  skipFormCancel: () => true,
});

/** Compact file bar vs empty-table drop target (mutually exclusive BinaryField mounts). */
const hasUploadSelection = computed(() => {
  if (selectedFile.value || String(sourceRef.value || '').trim()) return true;
  const raw = uploadFormStore.value?.getField('ImportFile');
  return hasPendingLocalFile(raw) || hasAttachment(raw);
});

// Keep upload helpers reachable from unit tests via setupState.
void applySelectedUploadFile;
void clearUploadFile;
void canPreview;

function flattenPaths(nodes: ImportFieldNode[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (list: ImportFieldNode[] | null | undefined) => {
    if (list == null) return;
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]!;
      const path = String(node.path == null ? '' : node.path).trim();
      const children = node.children;
      // Include parents too — translated fields are importable at the parent path.
      if (path && !seen.has(path)) {
        seen.add(path);
        out.push(path);
      }
      if (children != null && children.length > 0) walk(children);
    }
  };
  walk(nodes);
  return out;
}

function buildInitialMapping(csvHeaders: string[]): Record<string, string> {
  const propMap = props.columnMapping ?? {};
  // Match CSV headers against catalog paths (header ≡ path), including the reserved
  // ExternalId slot and expanded M2O lookup children.
  const paths = new Set(flattenPaths(catalogFields.value));
  paths.add(IMPORT_EXTERNAL_ID_PATH);
  for (const opt of catalogOptions.value) {
    const path = String(opt.value || '').trim();
    if (path) paths.add(path);
  }
  for (const raw of catalogDefaults.value) {
    const path = String(raw || '').trim();
    if (path) paths.add(path);
  }
  // Catalog + defaults both empty (e.g. DescribeImportFields failed): assume export-style path headers.
  const identityFallback = paths.size <= 1 && !catalogFields.value.length;
  const mapping: Record<string, string> = {};
  for (const header of csvHeaders) {
    if (Object.prototype.hasOwnProperty.call(propMap, header)) {
      mapping[header] = String(propMap[header] ?? '').trim();
      continue;
    }
    mapping[header] = paths.has(header) || identityFallback ? header : '';
  }
  return mapping;
}

function mappingsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (String(a[key] ?? '') !== String(b[key] ?? '')) return false;
  }
  return true;
}

function onReviewMappingChange(next: Record<string, string>): void {
  const normalized = { ...next };
  if (mappingsEqual(columnMappingState.value, normalized)) {
    return;
  }
  columnMappingState.value = normalized;
  // Drop in-flight Validate so a stale preview cannot arm Import for the new mapping.
  previewAbort?.abort();
  previewAbort = null;
  // Mapping edits invalidate prior Validate; user must click Validate again.
  if (previewReport.value != null) {
    mappingNeedsRevalidate.value = true;
  }
  previewReport.value = null;
  previewMessagesExpanded.value = false;
}

async function expandCatalogLookups(
  nodes: ImportFieldNode[],
  signal: AbortSignal,
): Promise<ImportFieldNode[]> {
  const out: ImportFieldNode[] = [];
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i]!;
    const path = String(node.path ?? '').trim();
    if (!path || node.expandable !== true) {
      out.push(node);
      continue;
    }
    try {
      const childResp = await describeImportFields(props.model, signal, path);
      out.push({
        ...node,
        children: childResp.fields ?? [],
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err;
      // Keep expandable stub so mapping still lists the bare FK path.
      out.push(node);
    }
  }
  return out;
}

async function loadCatalog() {
  catalogError.value = '';
  catalogFields.value = [];
  catalogDefaults.value = [];
  fieldTitleByName.value = {};
  if (!String(props.model || '').trim()) return;
  const token = sessionToken;
  catalogAbort?.abort();
  const request = new AbortController();
  catalogAbort = request;
  try {
    await refreshFieldTitles();
    if (!isActiveSession(token) || catalogAbort !== request) return;
    const resp = await describeImportFields(props.model, request.signal);
    if (!isActiveSession(token) || catalogAbort !== request) return;
    const root = resp.fields ?? [];
    catalogFields.value = await expandCatalogLookups(root, request.signal);
    if (!isActiveSession(token) || catalogAbort !== request) return;
    catalogDefaults.value = resp.defaultFields ?? [];
  } catch (err) {
    if (!isActiveSession(token) || catalogAbort !== request) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    catalogError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  }
}

function resetState() {
  invalidateSession();
  busy.value = false;
  selectedFile.value = null;
  sourceRef.value = '';
  headers.value = [];
  sampleRows.value = [];
  columnMappingState.value = {};
  previewReport.value = null;
  mappingNeedsRevalidate.value = false;
  importError.value = '';
  catalogError.value = '';
  lastAutoUploadFile = null;
  disposeUploadForm();
  disposeMappingForm();
}

function preparePanelOpen() {
  rebuildUploadFormStore(null);
  // Prefetch catalog so mapping can resolve as soon as headers arrive.
  void loadCatalog();
}

async function peekSampleFromFile(file: File | null): Promise<void> {
  if (!file) {
    sampleRows.value = [];
    return;
  }
  try {
    const peeked = await peekImportCsv(file);
    sampleRows.value = peeked.rows;
  } catch {
    sampleRows.value = [];
  }
}

/** Explicit full-file dry-run; required before Import. */
async function runValidate(): Promise<void> {
  if (!sourceRef.value || !hasMappedColumn.value) {
    previewReport.value = null;
    return;
  }
  const token = sessionToken;
  const mappingAtStart = { ...resolvedMapping.value };
  busy.value = true;
  importError.value = '';
  mappingNeedsRevalidate.value = false;
  previewMessagesExpanded.value = false;
  previewAbort?.abort();
  previewAbort = new AbortController();
  const signal = previewAbort.signal;
  try {
    const previewResp = await previewImport(
      {
        targetModel: props.model,
        sourceRef: sourceRef.value,
        companyId: props.companyId ?? '',
        columnMapping: mappingAtStart,
      },
      signal,
    );
    if (!isActiveSession(token)) return;
    // Mapping may have changed (and aborted) while preview was in flight.
    if (!mappingsEqual(resolvedMapping.value, mappingAtStart)) return;
    previewReport.value = previewResp.report ?? null;
  } catch (err) {
    if (!isActiveSession(token)) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    if (!mappingsEqual(resolvedMapping.value, mappingAtStart)) return;
    previewReport.value = null;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

/** Upload CSV + parse headers/sample only — does not run dry-run Validate. */
async function uploadSelectedCsv() {
  const { pendingFile, existingObjectId, raw } = resolvePreviewSource();
  if (!pendingFile && !existingObjectId && !sourceRef.value) return;

  const token = sessionToken;
  busy.value = true;
  importError.value = '';
  previewReport.value = null;
  mappingNeedsRevalidate.value = false;
  previewMessagesExpanded.value = false;
  previewAbort?.abort();
  previewAbort = new AbortController();
  const signal = previewAbort.signal;
  try {
    // Always retry when the field tree is empty (do not stick on a prior catalogError).
    if (!catalogFields.value.length) {
      catalogError.value = '';
      await loadCatalog();
      if (!isActiveSession(token)) return;
    }
    let ref = sourceRef.value;
    if (!ref) {
      if (existingObjectId && !pendingFile) {
        ref = existingObjectId;
      } else if (pendingFile) {
        ref = await uploadImportCsv({
          ownerModel: props.model,
          file: pendingFile,
        });
        if (!isActiveSession(token)) return;
        writeStagedAttachment(ref, raw, pendingFile);
        await peekSampleFromFile(pendingFile);
      } else {
        return;
      }
      if (!isActiveSession(token)) return;
      sourceRef.value = ref;
      const headerResp = await parseHeaders(ref, signal);
      if (!isActiveSession(token)) return;
      const nextHeaders = headerResp.headers ?? [];
      // Mapping before headers so the grid rebuild sees identity values on first paint.
      columnMappingState.value = buildInitialMapping(nextHeaders);
      headers.value = nextHeaders;
      if (!pendingFile && selectedFile.value) {
        await peekSampleFromFile(selectedFile.value);
      }
    } else if (headers.value.length === 0) {
      // File chrome / sourceRef can exist while headers never landed (failed first pass).
      const headerResp = await parseHeaders(ref, signal);
      if (!isActiveSession(token)) return;
      const nextHeaders = headerResp.headers ?? [];
      columnMappingState.value = buildInitialMapping(nextHeaders);
      headers.value = nextHeaders;
      if (selectedFile.value) await peekSampleFromFile(selectedFile.value);
    }
    lastAutoUploadFile = pendingFile || selectedFile.value || lastAutoUploadFile;
  } catch (err) {
    if (!isActiveSession(token)) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

/** Auto-run upload→parse once a new CSV File is selected (Validate stays explicit). */
watch(selectedFile, file => {
  if (!(file instanceof File) || busy.value) return;
  if (file === lastAutoUploadFile) return;
  lastAutoUploadFile = file;
  void uploadSelectedCsv();
});

async function commitImport() {
  if (!sourceRef.value || !canImport.value) return;
  const token = sessionToken;
  busy.value = true;
  importError.value = '';
  try {
    const res = await runImport({
      targetModel: props.model,
      sourceRef: sourceRef.value,
      companyId: props.companyId ?? '',
      columnMapping: resolvedMapping.value,
    });
    if (!isActiveSession(token)) return;
    const stats = res.report?.stats;
    const errCount = stats?.error ?? 0;
    if (errCount > 0) {
      const firstMsg = res.report?.messages?.find(m => m?.text)?.text;
      importError.value = firstMsg || _t('Import failed with %s error(s).', String(errCount));
      return;
    }
    const ok = String(stats?.ok ?? 0);
    const error = String(stats?.error ?? 0);
    const total = String(stats?.total ?? 0);
    ChoyMessage.success(_t('Import finished: %s ok, %s errors (%s total)', ok, error, total));
    emit('imported');
    visible.value = false;
  } catch (err) {
    if (!isActiveSession(token)) return;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

watch(previewReport, () => {
  previewMessagesExpanded.value = false;
});

watch(
  visible,
  value => {
    if (!value) {
      resetState();
      return;
    }
    preparePanelOpen();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  previewAbort?.abort();
  catalogAbort?.abort();
});
</script>

<style scoped>
.import-panel-form,
.import-panel-mapping-form {
  flex: 1 1 auto;
  min-height: 0;
}

/*
  Selected-file bar must not grow: shared .import-panel-form { flex: 1 }
  would stretch the Attachment card into a tall empty bordered shell under
  the filename row (especially visible after Replace).
*/
.import-panel-form--bar {
  flex: 0 0 auto;
  min-height: 0;
}

.import-panel-form :deep([data-testid='form-sheet']),
.import-panel-form :deep(.choy-form-view__sheet),
.import-panel-form :deep(form),
.import-panel-mapping-form :deep([data-testid='form-sheet']),
.import-panel-mapping-form :deep(.choy-form-view__sheet),
.import-panel-mapping-form :deep(form),
.import-panel-mapping-form :deep(.choy-view-base__sheet),
.import-panel-mapping-form :deep(.choy-view-base__body) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 0.75rem;
  padding: 0;
  border: 0;
  box-shadow: none;
}

.import-panel-form--bar :deep([data-slot='view-container']),
.import-panel-form--bar :deep([data-slot='view-body']),
.import-panel-form--bar :deep([data-testid='form-sheet']),
.import-panel-form--bar :deep(.choy-form-view__sheet),
.import-panel-form--bar :deep(.choy-view-base__sheet),
.import-panel-form--bar :deep(.choy-view-base__body),
.import-panel-form--bar :deep(form) {
  flex: 0 0 auto;
  height: auto;
  min-height: 0;
  overflow: visible;
}

/* Flat toolbar row — not an input card (kit Attachment defaults border + shadow). */
.import-panel-upload-bar :deep([data-slot='attachment'].choy-attachment-current) {
  width: 100%;
  height: auto;
  min-height: var(--choy-control-height, 2rem);
  flex-wrap: nowrap;
  align-self: stretch;
  border-color: transparent;
  border-width: 0;
  background: transparent;
  box-shadow: none;
}

/* Empty-state drop: fill the dialog body under the title (not nested in ReviewGrid). */
.import-panel-form--drop :deep([data-testid='form-sheet']),
.import-panel-form--drop :deep(.choy-view-base__sheet),
.import-panel-form--drop :deep(.choy-view-base__body) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
}
.import-panel-upload-drop {
  display: flex !important;
  height: 100%;
  min-height: 100%;
  flex: 1 1 auto;
  flex-direction: column;
}
.import-panel-upload-drop :deep([data-slot='field-content']),
.import-panel-upload-drop :deep(.choy-field-base__content),
.import-panel-upload-drop :deep(.choy-field-base__body),
.import-panel-upload-drop :deep(.choy-field-base__edit-wrap),
.import-panel-upload-drop :deep(.choy-field-base__edit-control),
.import-panel-upload-drop :deep(.choy-binary-field),
.import-panel-upload-drop :deep(label.choy-binary-upload) {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 100%;
  flex: 1 1 auto;
  flex-direction: column;
  align-items: stretch;
  gap: 0;
}
.import-panel-upload-drop :deep(.choy-attachment-upload--drag) {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 100% !important; /* override kit min-h-32 */
  flex: 1 1 auto;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius);
  border-style: dashed;
  border-width: 1px;
  border-color: color-mix(in oklab, var(--border) 85%, var(--primary));
  background: color-mix(in oklab, var(--muted) 35%, transparent);
  box-shadow: none;
}
.import-panel-upload-drop :deep(label.choy-binary-upload:hover .choy-attachment-upload--drag),
.import-panel-upload-drop :deep(label.choy-binary-upload:focus-within .choy-attachment-upload--drag) {
  border-color: var(--primary);
  background: color-mix(in oklab, var(--primary) 8%, transparent);
}

.import-panel-footer-hint {
  margin: 0;
  line-height: 1.25;
  color: color-mix(in oklab, var(--muted-foreground) 90%, var(--background));
}

/* Validate outcome line — not a toast card. */
.import-panel-preview-summary {
  cursor: default;
  border: 0;
  background: transparent;
  padding: 0;
}
.import-panel-preview-summary--error {
  cursor: pointer;
  color: var(--destructive);
}
.import-panel-preview-summary--error:hover:not(:disabled) span {
  text-decoration: underline;
  text-underline-offset: 2px;
}
.import-panel-preview-summary--ok {
  color: var(--muted-foreground);
}
.import-panel-preview-summary:disabled {
  cursor: default;
}

.import-panel-preview-messages {
  overflow: auto;
  /* Prefer scoped tokens — Tailwind muted utilities can be missing at runtime. */
  padding-inline-start: 1.25rem;
  color: color-mix(in oklab, var(--muted-foreground) 85%, var(--background));
}
.import-panel-preview-messages__item {
  word-break: break-word;
}
</style>
