<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="import-panel-dialog flex max-h-[90vh] w-[min(92vw,64rem)] max-w-[min(92vw,64rem)] flex-col gap-4 overflow-hidden p-5"
      :class="step === 1 ? 'h-[min(90vh,42rem)]' : 'h-auto'"
      :show-close-button="dialogDismissible"
      :dismissible="dialogDismissible"
      @open-auto-focus.prevent
    >
      <ChoyDialogHeader class="text-start">
        <ChoyDialogTitle>{{ title }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <ChoyDialogError v-if="bannerError" :message="bannerError" class="mt-1" />
      <ChoyDialogError v-else-if="importDone && step === 2" variant="success" class="mt-1">
        <strong>{{ importSuccessTitle }}</strong>
        <p class="m-0 mt-1">{{ importSuccessSubtitle }}</p>
      </ChoyDialogError>
      <ChoyStepper :model-value="stepValue" :steps="stepperSteps" readonly class="import-panel-stepper" />

      <section v-if="step === 0" class="min-h-[180px]">
        <p class="mb-3 text-muted-foreground">{{ resolvedUploadHint }}</p>
        <p v-if="defaultFieldsHint" class="mb-3 text-muted-foreground" data-test="import-default-fields">{{ defaultFieldsHint }}</p>
        <ChoyFormView
          v-if="uploadFormStore"
          ref="uploadFormViewRef"
          class="import-panel-upload-form flex flex-col gap-2"
          :store="uploadFormStore"
          view-mode="create"
          v-bind="embeddedFormChrome"
          :initial-values="uploadFormInitialValues"
          @change="onUploadFormChange"
        >
          <template #default>
            <ChoyBinaryField
              :store="uploadFormStore"
              prop="ImportFile"
              orientation="vertical"
              buffer-strategy="live"
              accept=".csv,text/csv"
              data-testid="import-panel-upload-file"
            />
          </template>
        </ChoyFormView>
      </section>

      <section v-else-if="step === 1" class="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        <ChoyDialogError
          v-if="!hasMappedColumn"
          variant="warning"
          class="shrink-0"
          :message="noMappedBanner"
          data-testid="import-panel-no-mapped-columns"
        />
        <ChoyImportReviewGrid
          v-model:mapping="columnMappingState"
          class="min-h-0 flex-1"
          :headers="headers"
          :sample-rows="sampleRows"
          :field-options="catalogOptions"
          :ignore-label="ignoreLabel"
          @mapping-change="onReviewMappingChange"
        />
        <p
          v-if="showPreviewSummary"
          class="shrink-0 text-muted-foreground"
          data-testid="import-panel-preview-summary"
        >
          {{ previewSummary }}
        </p>
        <div v-if="previewMessages.length" class="min-h-0 max-h-40 shrink-0 overflow-auto">
          <table class="w-full border-collapse text-sm">
            <thead>
              <tr class="border-b border-border text-start">
                <th class="py-1 pr-2 font-medium">{{ rowLabel }}</th>
                <th class="py-1 pr-2 font-medium">{{ fieldLabel }}</th>
                <th class="py-1 pr-2 font-medium">{{ codeLabel }}</th>
                <th class="py-1 font-medium">{{ messageLabel }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(msg, i) in previewMessages" :key="i" class="border-b border-border/60">
                <td class="py-1 pr-2 align-top">{{ msg.row }}</td>
                <td class="py-1 pr-2 align-top">{{ msg.field }}</td>
                <td class="py-1 pr-2 align-top">{{ msg.code }}</td>
                <td class="py-1 align-top">{{ msg.text }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section v-else class="min-h-[180px]">
        <p v-if="!importDone && !bannerError" class="m-0 text-muted-foreground">{{ importActionLabel }}</p>
      </section>

      <ChoyDialogFooter class="shrink-0 border-t border-border pt-4">
        <ChoyButton
          v-if="step === 1"
          variant="outline"
          :disabled="busy"
          data-testid="import-panel-back"
          @click="goBackToUpload"
        >
          {{ backLabel }}
        </ChoyButton>
        <ChoyAction
          v-if="step === 0"
          variant="default"
          :disabled="!canPreview"
          :busy="busy"
          data-testid="import-panel-review-action"
          @execute="uploadAndPreview"
        >
          {{ reviewActionLabel }}
        </ChoyAction>
        <ChoyAction v-else-if="step === 1" variant="default" :disabled="!canImport" :busy="busy" @execute="commitImport">
          {{ importActionLabel }}
        </ChoyAction>
        <ChoyButton v-else-if="importDone" variant="default" @click="finish">{{ doneLabel }}</ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogError,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import { stripConnectErrorMessage } from '@/web/web/composables/stripConnectErrorMessage';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyStepper, { type ChoyStepperStep } from '@/web/web/components/layout/ChoyStepper.vue';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoyBinaryField from '@/web/web/components/field/ChoyBinaryField.vue';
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
import { useImportUploadForm } from '@/web/web/import/useImportUploadForm';
import ChoyImportReviewGrid from '@/web/web/import/ChoyImportReviewGrid.vue';
import { peekImportCsv } from '@/web/web/import/peekImportCsv';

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

const { _t } = createTranslate('web', { scope: 'web/import/ImportPanel' });

const visible = defineModel<boolean>({ default: false });

function closeImportPanel(): void {
  visible.value = false;
}

const title = _t('Import');
const defaultUploadHint = _t('Upload a UTF-8 CSV exported from Choysum, or any CSV whose headers are field paths.');
const importFileLabel = _t('CSV file');
const ignoreLabel = _t('Ignore');
const rowLabel = _t('Row');
const fieldLabel = _t('Field');
const codeLabel = _t('Code');
const messageLabel = _t('Message');
const backLabel = _t('Back');
const reviewActionLabel = _t('Review');
const importActionLabel = _t('Import');
const doneLabel = _t('Done');
const importSuccessTitle = _t('Import completed');
const importSuccessSubtitle = _t('Rows were imported successfully.');
const noMappedBanner = _t(
  'No mapped columns. Map at least one CSV column to an importable field, or re-export with field-path headers.',
);

const resolvedUploadHint = computed(() => String(props.uploadHint || '').trim() || defaultUploadHint);

const step = ref(0);
const stepperSteps = computed<ChoyStepperStep[]>(() => [
  { value: 'upload', label: _t('Upload CSV') },
  { value: 'review', label: _t('Review') },
  { value: 'import', label: _t('Import') },
]);
const stepValue = computed(() => stepperSteps.value[step.value]?.value ?? 'upload');
const busy = ref(false);

const {
  embeddedFormChrome,
  dismissible: dialogDismissible,
} = useChoyFormDialogShell({
  onClose: closeImportPanel,
  formViewRef: ref(null),
  saving: busy,
  skipFormCancel: () => true,
});

const selectedFile = ref<File | null>(null);
const sourceRef = ref('');
const headers = ref<string[]>([]);
const sampleRows = ref<string[][]>([]);
const columnMappingState = ref<Record<string, string>>({});
const catalogFields = ref<ImportFieldNode[]>([]);
const catalogDefaults = ref<string[]>([]);
const catalogError = ref('');
const previewReport = ref<ImportReport | null>(null);
const importDone = ref(false);
const importError = ref('');

const bannerError = computed(() => {
  const catalog = String(catalogError.value || '').trim();
  const importMsg = String(importError.value || '').trim();
  // Keep catalog failures visible on Review — otherwise users only see “no mapped columns”.
  if (step.value === 0 || step.value === 1) return catalog || importMsg;
  if (step.value === 2 && !importDone.value) return importMsg;
  return '';
});

let sessionToken = 0;
let previewAbort: AbortController | null = null;
let catalogAbort: AbortController | null = null;
let repreviewTimer: ReturnType<typeof setTimeout> | null = null;

const previewMessages = computed(() => previewReport.value?.messages ?? []);
const previewSummary = computed(() => {
  const stats = previewReport.value?.stats;
  if (!stats) return '';
  return _t(
    'Preview: %s ok, %s errors, %s total',
    String(stats.ok ?? 0),
    String(stats.error ?? 0),
    String(stats.total ?? 0),
  );
});

const hasMappedColumn = computed(() =>
  Object.values(columnMappingState.value).some(v => String(v ?? '').trim() !== ''),
);

/** Only surface the one-line preview stats when dry-run found errors. */
const showPreviewSummary = computed(() => {
  if (!hasMappedColumn.value || !previewReport.value) return false;
  return (previewReport.value.stats?.error ?? 0) > 0;
});

const canImport = computed(
  () =>
    !!sourceRef.value &&
    hasMappedColumn.value &&
    previewReport.value != null &&
    (previewReport.value.stats?.error ?? 0) === 0,
);

const defaultFieldsHint = computed(() => {
  const fields = catalogDefaults.value.map(v => String(v || '').trim()).filter(Boolean);
  if (!fields.length) return '';
  return _t('Suggested fields: %s', fields.join(', '));
});

const catalogOptions = computed(() => {
  const out: Array<{ value: string; label: string }> = [];
  const walk = (nodes: ImportFieldNode[] | null | undefined) => {
    if (nodes == null) return;
    for (const node of nodes) {
      const path = String(node.path == null ? '' : node.path).trim();
      const children = node.children;
      if (children != null && children.length > 0) {
        walk(children);
        continue;
      }
      if (!path) continue;
      const label = String(node.label || path).trim() || path;
      // Keep labels short in Review header selects; append path only when it differs.
      out.push({ value: path, label: label === path ? path : `${label} (${path})` });
    }
  };
  walk(catalogFields.value);
  return out;
});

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
  if (repreviewTimer) {
    clearTimeout(repreviewTimer);
    repreviewTimer = null;
  }
}

/** Last File that already triggered auto upload→review (dedupe + keep Back from re-jumping). */
let lastAutoPreviewFile: File | null = null;

function clearUploadDerivedState() {
  sourceRef.value = '';
  headers.value = [];
  sampleRows.value = [];
  columnMappingState.value = {};
  previewReport.value = null;
  lastAutoPreviewFile = null;
}

function goBackToUpload(): void {
  if (busy.value) return;
  importError.value = '';
  step.value = 0;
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

// Keep upload helpers reachable from unit tests via setupState.
void applySelectedUploadFile;
void clearUploadFile;
void goBackToUpload;

function flattenPaths(nodes: ImportFieldNode[]): string[] {
  const out: string[] = [];
  const walk = (list: ImportFieldNode[] | null | undefined) => {
    if (list == null) return;
    for (let i = 0; i < list.length; i += 1) {
      const node = list[i]!;
      const path = String(node.path == null ? '' : node.path).trim();
      const children = node.children;
      if (children != null && children.length > 0) {
        walk(children);
        continue;
      }
      if (path !== '') out.push(path);
    }
  };
  walk(nodes);
  return out;
}

function buildInitialMapping(csvHeaders: string[]): Record<string, string> {
  const propMap = props.columnMapping ?? {};
  // Match CSV headers against field-tree leaves and curated defaults (defaults may
  // list paths that are not yet leaves in the returned tree).
  const paths = new Set(flattenPaths(catalogFields.value));
  for (const raw of catalogDefaults.value) {
    const path = String(raw || '').trim();
    if (path) paths.add(path);
  }
  // Catalog + defaults both empty (e.g. DescribeImportFields failed): assume export-style path headers.
  const identityFallback = paths.size === 0;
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
  previewReport.value = null;
  scheduleRepreview();
}

function scheduleRepreview(): void {
  if (step.value !== 1 || !sourceRef.value) return;
  if (repreviewTimer) clearTimeout(repreviewTimer);
  repreviewTimer = setTimeout(() => {
    repreviewTimer = null;
    void runPreviewOnly();
  }, 280);
}

async function loadCatalog() {
  catalogError.value = '';
  catalogFields.value = [];
  catalogDefaults.value = [];
  if (!String(props.model || '').trim()) return;
  const token = sessionToken;
  catalogAbort?.abort();
  const request = new AbortController();
  catalogAbort = request;
  try {
    const resp = await describeImportFields(props.model, request.signal);
    if (!isActiveSession(token) || catalogAbort !== request) return;
    catalogFields.value = resp.fields ?? [];
    catalogDefaults.value = resp.defaultFields ?? [];
  } catch (err) {
    if (!isActiveSession(token) || catalogAbort !== request) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    catalogError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  }
}

function resetState() {
  invalidateSession();
  step.value = 0;
  busy.value = false;
  selectedFile.value = null;
  sourceRef.value = '';
  headers.value = [];
  sampleRows.value = [];
  columnMappingState.value = {};
  previewReport.value = null;
  importDone.value = false;
  importError.value = '';
  catalogError.value = '';
  lastAutoPreviewFile = null;
  disposeUploadForm();
}

function preparePanelOpen() {
  rebuildUploadFormStore(null);
  // Prefetch catalog for suggested-fields hint (errors stay in catalogError).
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

async function runPreviewOnly(): Promise<void> {
  if (!sourceRef.value || !hasMappedColumn.value) {
    previewReport.value = null;
    return;
  }
  const token = sessionToken;
  busy.value = true;
  importError.value = '';
  previewAbort?.abort();
  previewAbort = new AbortController();
  const signal = previewAbort.signal;
  try {
    const previewResp = await previewImport(
      {
        targetModel: props.model,
        sourceRef: sourceRef.value,
        companyId: props.companyId ?? '',
        columnMapping: resolvedMapping.value,
      },
      signal,
    );
    if (!isActiveSession(token)) return;
    previewReport.value = previewResp.report ?? null;
  } catch (err) {
    if (!isActiveSession(token)) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

async function uploadAndPreview() {
  const { pendingFile, existingObjectId, raw } = resolvePreviewSource();
  if (!pendingFile && !existingObjectId && !sourceRef.value) return;

  const token = sessionToken;
  busy.value = true;
  importError.value = '';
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
      headers.value = headerResp.headers ?? [];
      columnMappingState.value = buildInitialMapping(headers.value);
      if (!pendingFile && selectedFile.value) {
        await peekSampleFromFile(selectedFile.value);
      }
    }
    if (!hasMappedColumn.value) {
      previewReport.value = null;
      step.value = 1;
      lastAutoPreviewFile = pendingFile || selectedFile.value || lastAutoPreviewFile;
      return;
    }
    const previewResp = await previewImport(
      {
        targetModel: props.model,
        sourceRef: ref,
        companyId: props.companyId ?? '',
        columnMapping: resolvedMapping.value,
      },
      signal,
    );
    if (!isActiveSession(token)) return;
    previewReport.value = previewResp.report ?? null;
    step.value = 1;
    lastAutoPreviewFile = pendingFile || selectedFile.value || lastAutoPreviewFile;
  } catch (err) {
    if (!isActiveSession(token)) return;
    if (err instanceof DOMException && err.name === 'AbortError') return;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
    step.value = 2;
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

/** Auto-advance Upload → Review once a new CSV File is selected (manual Review remains as retry). */
watch(selectedFile, file => {
  if (step.value !== 0) return;
  if (!(file instanceof File) || busy.value) return;
  if (file === lastAutoPreviewFile) return;
  lastAutoPreviewFile = file;
  void uploadAndPreview();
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
    const errCount = res.report?.stats?.error ?? 0;
    if (errCount > 0) {
      const firstMsg = res.report?.messages?.find(m => m?.text)?.text;
      importError.value = firstMsg || _t('Import failed with %s error(s).', String(errCount));
      step.value = 2;
      return;
    }
    importDone.value = true;
    step.value = 2;
    emit('imported');
  } catch (err) {
    if (!isActiveSession(token)) return;
    importError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err));
    step.value = 2;
  } finally {
    if (isActiveSession(token)) busy.value = false;
  }
}

function finish() {
  visible.value = false;
}

watch(visible, value => {
  if (!value) {
    resetState();
    return;
  }
  preparePanelOpen();
});

onMounted(() => {
  if (visible.value) preparePanelOpen();
});

onBeforeUnmount(() => {
  if (repreviewTimer) clearTimeout(repreviewTimer);
});
</script>

<style scoped>
.import-panel-upload-form :deep([data-testid='form-sheet']),
.import-panel-upload-form :deep(.choy-form-view__sheet),
.import-panel-upload-form :deep(form) {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0;
  border: 0;
  box-shadow: none;
}
</style>
