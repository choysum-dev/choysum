<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="export-panel-dialog max-w-2xl gap-5 p-5"
      :show-close-button="false"
      :dismissible="dialogDismissible"
      @open-auto-focus.prevent
    >
      <ChoyDialogHeader class="text-start">
        <ChoyDialogTitle>{{ title }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <ChoyDialogError v-if="bannerError" :message="bannerError" class="mt-1" />
      <ChoyDialogError v-else-if="exportDone" variant="success" class="mt-1">
        <strong>{{ exportSuccessTitle }}</strong>
        <p v-if="exportSuccessSubtitle" class="m-0 mt-1">{{ exportSuccessSubtitle }}</p>
      </ChoyDialogError>

      <div class="flex flex-col gap-3">
        <p class="m-0 text-foreground">{{ scopeSummary }}</p>

        <ChoyFormView
          v-if="templateSaveFormStore"
          :key="templateSaveFormKey"
          ref="templateSaveFormViewRef"
          class="export-panel-form flex flex-col gap-3"
          :store="templateSaveFormStore"
          view-mode="create"
          v-bind="embeddedFormChrome"
          :initial-values="templateSaveFormInitialValues"
          :submit-handler="submitTemplateForm"
          :cancel-handler="cancelHandler"
          @change="syncTemplateStoreFromDraft"
        >
          <template #default>
            <ChoyCollapsible v-model:open="customFieldsOpen" :title="customFieldsLabel">
              <div v-if="templatesEnabled" class="flex flex-col gap-3">
                <div class="flex flex-wrap items-end gap-2">
                  <ChoySelectionField
                    :store="templateSaveFormStore"
                    prop="SelectedTemplateId"
                    orientation="vertical"
                    buffer-strategy="live"
                    class="min-w-[220px] flex-[1_1_220px]"
                    :clearable="true"
                    data-testid="export-panel-template-select"
                  />
                  <ChoyAction variant="outline" :disabled="!selectedTemplateId" :busy="busy" @execute="applySelectedTemplate">
                    {{ loadTemplateLabel }}
                  </ChoyAction>
                  <ChoyAction
                    variant="destructive"
                    :disabled="!selectedTemplateCanDelete"
                    :busy="busy"
                    @execute="deleteSelectedTemplate"
                  >
                    {{ deleteTemplateLabel }}
                  </ChoyAction>
                </div>
                <div class="flex flex-wrap items-end gap-2">
                  <ChoyVarcharField
                    :store="templateSaveFormStore"
                    prop="Name"
                    orientation="vertical"
                    buffer-strategy="live"
                    class="min-w-[180px] flex-[1_1_180px]"
                    :placeholder="templateNameLabel"
                    data-testid="export-panel-template-name"
                  />
                  <ChoyBooleanField
                    :store="templateSaveFormStore"
                    prop="Shared"
                    orientation="horizontal"
                    buffer-strategy="live"
                    data-testid="export-panel-template-shared"
                  />
                  <ChoyAction variant="outline" :disabled="!canSaveTemplate" :busy="busy" @execute="saveCurrentTemplate">
                    {{ saveTemplateLabel }}
                  </ChoyAction>
                </div>
                <p v-if="exportTemplatesLoadError" class="m-0 text-muted-foreground">{{ exportTemplatesLoadError }}</p>
              </div>

              <ChoyChecklistTreeField
                :store="templateSaveFormStore"
                prop="FieldPaths"
                orientation="vertical"
                buffer-strategy="live"
                :nodes="fieldTree"
                :loading="fieldsLoading"
                :loading-text="loadingFieldsLabel"
                :empty-text="noFieldsLabel"
                :default-expand-all="false"
                data-testid="export-panel-field-tree"
              />
            </ChoyCollapsible>
          </template>
        </ChoyFormView>

        <p v-if="previewReport && !exportDone" class="m-0 text-muted-foreground">{{ previewSummary }}</p>
      </div>

      <ChoyDialogFooter class="border-t border-border pt-4">
        <ChoyButton variant="outline" :disabled="busy" @click="onFooterCancel">{{ cancelLabel }}</ChoyButton>
        <ChoyAction v-if="!exportDone" variant="outline" :busy="busy" @execute="runPreview">{{ previewActionLabel }}</ChoyAction>
        <ChoyAction v-if="!exportDone" variant="default" :busy="busy" @execute="commitExport">{{ exportActionLabel }}</ChoyAction>
        <ChoyButton v-else variant="default" @click="visible = false">{{ doneLabel }}</ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, watch } from 'vue';
import {
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogError,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
} from '@/web/web/components/layout/choyDialog';
import ChoyCollapsible from '@/web/web/components/layout/ChoyCollapsible.vue';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoyVarcharField from '@/web/web/components/field/ChoyVarcharField.vue';
import ChoyBooleanField from '@/web/web/components/field/ChoyBooleanField.vue';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import ChoyChecklistTreeField from '@/web/web/components/field/ChoyChecklistTreeField.vue';
import {
  useChoyFormDialogShell,
  type ChoyFormDialogViewApi,
} from '@/web/web/composables/useChoyFormDialogShell';
import { stripConnectErrorMessage } from '@/web/web/composables/stripConnectErrorMessage';
import { createUiModelStore, type UiModelStore } from '@/web/web/stores/uiModelStore';
import type { SelectionItem } from '@/web/web/stores/modelStore';
import { describeExportFields, previewExport, runExport, ExportMode, type ExportFieldNode, type ExportReport } from '@/core/web/export/client';
import { downloadExportCsvBytes, suggestExportFileName } from '@/core/web/export/download_csv';
import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';
import { exportReportErrorText, exportReportHasErrors, exportPreviewSummary } from '@/core/web/export/report';
import { createTranslate } from '@/web/web/i18n';
import { useExportTemplates } from '@/web/web/composables/export/useExportTemplates';

defineOptions({ name: 'ExportPanel' });

const props = defineProps<{
  model: string;
  companyId?: string;
  ids?: string[];
  domain?: string;
  defaultFields?: string[];
  filteredCount?: number;
}>();

const { _t } = createTranslate('web', { scope: 'web/export/ExportPanel' });

const visible = defineModel<boolean>({ default: false });

const title = _t('Export');
const customFieldsLabel = _t('Customize fields…');
const cancelLabel = _t('Cancel');
const previewActionLabel = _t('Preview');
const exportActionLabel = _t('Export CSV');
const doneLabel = _t('Done');
const exportSuccessTitle = _t('Export completed');
const exportArtifactSubtitle = _t('CSV stored as document %ref.');
const loadingFieldsLabel = _t('Loading fields…');
const noFieldsLabel = _t('No exportable fields were returned.');
const templateSelectLabel = _t('Saved templates');
const loadTemplateLabel = _t('Load template');
const saveTemplateLabel = _t('Save template');
const deleteTemplateLabel = _t('Delete');
const templateNameLabel = _t('Template name');
const sharedTemplateLabel = _t('Shared');
const selectedScopeLabel = _t('Export %count selected row(s).');
const filteredScopeLabel = _t('Export %count row(s) matching the current filters.');
const filteredScopeUnknownLabel = _t('Export rows matching the current filters.');

const busy = ref(false);
const customFieldsOpen = ref(false);
const fieldsLoading = ref(false);
const fieldTree = ref<Array<{ path: string; label: string; children?: Array<{ path: string; label: string }> }>>([]);
const previewReport = ref<ExportReport | null>(null);
const exportDone = ref(false);
const exportError = ref('');
const exportSuccessSubtitle = ref('');
const exportTemplates = useExportTemplates(() => props.model);
const {
  templates: exportTemplateItems,
  loadError: exportTemplatesLoadError,
  load: loadExportTemplates,
  apply: applyExportTemplate,
  saveCurrent: saveExportTemplate,
  remove: removeExportTemplate,
} = exportTemplates;
const templateSaveFormViewRef = ref<ChoyFormDialogViewApi | null>(null);
/** Unified export Form store (template + field paths). Kept name for existing tests. */
const templateSaveFormStore = shallowRef<UiModelStore | null>(null);
const templateSaveFormInitialValues = shallowRef<Record<string, unknown>>({
  SelectedTemplateId: null,
  Name: '',
  Shared: false,
  FieldPaths: [],
});
const templateSaveFormKey = ref(0);
const pendingFieldPaths = ref<string[] | null>(null);

const bannerError = computed(() => String(exportError.value || '').trim());

function closeExportPanel(): void {
  visible.value = false;
}

const {
  embeddedFormChrome,
  cancelHandler,
  onFooterCancel,
  dismissible: dialogDismissible,
} = useChoyFormDialogShell({
  onClose: closeExportPanel,
  formViewRef: templateSaveFormViewRef,
  saving: busy,
  skipFormCancel: () => !templateSaveFormStore.value,
});

function templateSelectionItems(): SelectionItem[] {
  const items: SelectionItem[] = [{ value: '', label: templateSelectLabel }];
  for (const item of exportTemplateItems.value) {
    const label = item.shared ? `${item.Name} (${sharedTemplateLabel})` : item.Name;
    items.push({ value: item.Id, label });
  }
  return items;
}

function rebuildExportForm(initial: {
  SelectedTemplateId?: string;
  Name?: string;
  Shared?: boolean;
  FieldPaths?: string[];
}): void {
  templateSaveFormKey.value += 1;
  const initialValues = {
    SelectedTemplateId: String(initial.SelectedTemplateId ?? '').trim(),
    Name: String(initial.Name ?? ''),
    Shared: !!initial.Shared,
    FieldPaths: normalizeExportFieldPaths(initial.FieldPaths ?? []),
  };
  templateSaveFormInitialValues.value = { ...initialValues };
  const store = createUiModelStore({
    storeId: `ui-model:export-panel:${templateSaveFormKey.value}`,
    fields: [
      {
        name: 'SelectedTemplateId',
        label: templateSelectLabel,
        type: 'selection',
        selection: templateSelectionItems(),
      },
      { name: 'Name', label: templateNameLabel, type: 'varchar' },
      { name: 'Shared', label: sharedTemplateLabel, type: 'boolean' },
      { name: 'FieldPaths', label: customFieldsLabel, type: 'checklist' },
    ],
    initialValues,
  });
  templateSaveFormStore.value = store;
}

function resetTemplateSaveForm(): void {
  rebuildExportForm({
    SelectedTemplateId: selectedTemplateId.value,
    Name: '',
    Shared: false,
    FieldPaths: selectedFieldPaths.value,
  });
}

const templatesEnabled = computed(() => String(props.model || '').includes('.'));

const selectedTemplateId = computed({
  get(): string {
    return String(templateSaveFormStore.value?.getField('SelectedTemplateId') ?? '').trim();
  },
  set(id: string) {
    templateSaveFormStore.value?.setField('SelectedTemplateId', String(id || '').trim());
  },
});

const selectedFieldPaths = computed({
  get(): string[] {
    const raw = templateSaveFormStore.value?.getField('FieldPaths');
    // Return the live store array so in-place mutations (tests / apply) stick.
    if (Array.isArray(raw)) {
      return raw as string[];
    }
    return [];
  },
  set(paths: string[]) {
    templateSaveFormStore.value?.setField('FieldPaths', normalizeExportFieldPaths(paths));
  },
});

const selectedTemplateCanDelete = computed(() => {
  const id = selectedTemplateId.value;
  if (!id) return false;
  return exportTemplateItems.value.some(item => item.Id === id && item.canDelete);
});

function templateFormValues(): { Name: string; Shared: boolean } {
  const draft = templateSaveFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
  if (draft && typeof draft === 'object') {
    return {
      Name: String(draft.Name ?? ''),
      Shared: !!draft.Shared,
    };
  }
  const values = templateSaveFormStore.value?.getValues() ?? {};
  return {
    Name: String(values.Name ?? ''),
    Shared: !!values.Shared,
  };
}

function syncTemplateStoreFromDraft() {
  const draft = templateSaveFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
  const store = templateSaveFormStore.value;
  if (!draft || typeof draft !== 'object' || !store) return;
  for (const name of store.fieldNames) {
    if (Object.prototype.hasOwnProperty.call(draft, name)) {
      store.setField(name, draft[name]);
    }
  }
}

const canSaveTemplate = computed(() => {
  const name = String(templateSaveFormStore.value?.getValues().Name ?? '').trim();
  return name.length > 0 && effectiveFields.value.length > 0;
});

let sessionToken = 0;
let activeRpcAbort: AbortController | null = null;
let fieldsRpcAbort: AbortController | null = null;

function isAbortError(err: unknown): boolean {
  if (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') {
    return true;
  }
  return err instanceof Error && err.name === 'AbortError';
}

function abortActiveRpc() {
  activeRpcAbort?.abort();
  activeRpcAbort = null;
}

function abortFieldsRpc() {
  fieldsRpcAbort?.abort();
  fieldsRpcAbort = null;
}

function beginActiveRpc(): AbortSignal | undefined {
  abortActiveRpc();
  try {
    activeRpcAbort = new AbortController();
    return activeRpcAbort.signal;
  } catch {
    activeRpcAbort = null;
    return undefined;
  }
}

function beginFieldsRpc(): AbortSignal | undefined {
  abortFieldsRpc();
  try {
    fieldsRpcAbort = new AbortController();
    return fieldsRpcAbort.signal;
  } catch {
    fieldsRpcAbort = null;
    return undefined;
  }
}

function endActiveRpc(signal: AbortSignal | undefined) {
  if (signal != null && activeRpcAbort?.signal === signal) {
    activeRpcAbort = null;
  }
}

function endFieldsRpc(signal: AbortSignal | undefined) {
  if (signal != null && fieldsRpcAbort?.signal === signal) {
    fieldsRpcAbort = null;
  }
}

function shouldIgnoreRpcError(token: number, err: unknown): boolean {
  return !isActiveSession(token) || isAbortError(err);
}

function setExportError(err: unknown) {
  exportError.value = stripConnectErrorMessage(err) || (err instanceof Error ? err.message : String(err ?? ''));
}

const scopeSummary = computed(() => {
  const selected = (props.ids ?? []).filter(Boolean);
  if (selected.length > 0) {
    return selectedScopeLabel.replace('%count', String(selected.length));
  }
  const count = Number(props.filteredCount ?? 0);
  if (count > 0) {
    return filteredScopeLabel.replace('%count', String(count));
  }
  return filteredScopeUnknownLabel;
});

const effectiveFields = computed(() => {
  const paths = selectedFieldPaths.value.map(String).filter(Boolean);
  if (paths.length > 0) {
    return paths;
  }
  return [...(props.defaultFields ?? [])];
});

const previewSummary = computed(() => exportPreviewSummary(previewReport.value));

function buildRunInput() {
  const ids = (props.ids ?? []).filter(Boolean);
  return {
    model: props.model,
    companyId: props.companyId,
    fields: normalizeExportFieldPaths(effectiveFields.value),
    ids: ids.length > 0 ? ids : [],
    domain: ids.length > 0 ? '' : props.domain ?? '',
    mode: ExportMode.DATA,
  };
}

function mapFieldNodes(
  nodes: ExportFieldNode[],
): Array<{ path: string; label: string; children?: Array<{ path: string; label: string }> }> {
  return (nodes ?? [])
    .filter(node => String(node.path ?? '').trim())
    .map(node => ({
      path: node.path,
      label: node.label || node.path,
      children: node.children?.length ? mapFieldNodes(node.children) : undefined,
    }));
}

function isActiveSession(token: number): boolean {
  return token === sessionToken;
}

function invalidateSession() {
  abortActiveRpc();
  abortFieldsRpc();
  sessionToken += 1;
  busy.value = false;
}

async function loadFields() {
  const token = sessionToken;
  const signal = beginFieldsRpc();
  fieldsLoading.value = true;
  try {
    const resp = await describeExportFields(props.model, signal);
    if (!isActiveSession(token)) {
      return;
    }
    fieldTree.value = mapFieldNodes(resp.fields);
    const defaults = (props.defaultFields?.length ? props.defaultFields : resp.defaultFields) ?? [];
    const paths = pendingFieldPaths.value ?? defaults;
    pendingFieldPaths.value = null;
    selectedFieldPaths.value = normalizeExportFieldPaths(paths);
    await nextTick();
  } catch (err) {
    if (shouldIgnoreRpcError(token, err)) {
      return;
    }
    setExportError(err);
  } finally {
    endFieldsRpc(signal);
    if (isActiveSession(token)) {
      fieldsLoading.value = false;
    }
  }
}

function applyFieldPaths(paths: string[]) {
  selectedFieldPaths.value = normalizeExportFieldPaths(paths);
  invalidateSession();
  previewReport.value = null;
}

function applySelectedTemplate() {
  const id = selectedTemplateId.value;
  const template = exportTemplateItems.value.find(item => item.Id === id);
  if (!template) return;
  const paths = applyExportTemplate(template);
  if (fieldsLoading.value || fieldTree.value.length === 0) {
    pendingFieldPaths.value = paths;
    selectedFieldPaths.value = normalizeExportFieldPaths(paths);
    return;
  }
  applyFieldPaths(paths);
}

async function saveCurrentTemplate(): Promise<boolean> {
  if (busy.value) return false;
  const values = templateFormValues();
  busy.value = true;
  exportError.value = '';
  try {
    const saved = await saveExportTemplate({
      name: String(values.Name ?? ''),
      shared: !!values.Shared,
      fields: effectiveFields.value,
    });
    if (saved) {
      selectedTemplateId.value = saved.Id;
      resetTemplateSaveForm();
      return true;
    }
    return false;
  } catch (err) {
    setExportError(err);
    return false;
  } finally {
    busy.value = false;
  }
}

async function submitTemplateForm() {
  const ok = await saveCurrentTemplate();
  if (!ok) {
    throw new Error(exportError.value || 'Failed to save export template');
  }
  return { handled: true, skipSuccessMessage: true };
}

async function deleteSelectedTemplate() {
  const id = selectedTemplateId.value;
  if (!id || busy.value) return;
  busy.value = true;
  exportError.value = '';
  try {
    await removeExportTemplate(id);
    selectedTemplateId.value = '';
  } catch (err) {
    setExportError(err);
  } finally {
    busy.value = false;
  }
}

function preparePanelOpen() {
  invalidateSession();
  busy.value = false;
  exportError.value = '';
  exportDone.value = false;
  previewReport.value = null;
  customFieldsOpen.value = false;
  pendingFieldPaths.value = null;
  rebuildExportForm({
    SelectedTemplateId: '',
    Name: '',
    Shared: false,
    FieldPaths: props.defaultFields ?? [],
  });
  void loadFields().catch(() => {});
}

watch(customFieldsOpen, open => {
  if (open && templatesEnabled.value) {
    void loadExportTemplates();
  }
});

watch(
  exportTemplateItems,
  () => {
    const store = templateSaveFormStore.value;
    if (!store) return;
    try {
      store.setFieldSelection('SelectedTemplateId', templateSelectionItems());
    } catch {
      // Store may briefly lack selection meta while remounting.
    }
  },
  { deep: true },
);

function resetState() {
  invalidateSession();
  busy.value = false;
  exportDone.value = false;
  exportError.value = '';
  previewReport.value = null;
  fieldTree.value = [];
  selectedFieldPaths.value = [];
  selectedTemplateId.value = '';
  templateSaveFormStore.value = null;
  pendingFieldPaths.value = null;
  customFieldsOpen.value = false;
}

async function runPreview() {
  const token = sessionToken;
  const signal = beginActiveRpc();
  busy.value = true;
  exportError.value = '';
  try {
    const resp = await previewExport(buildRunInput(), signal);
    if (!isActiveSession(token)) {
      return;
    }
    previewReport.value = resp.report ?? null;
  } catch (err) {
    if (shouldIgnoreRpcError(token, err)) {
      return;
    }
    setExportError(err);
  } finally {
    endActiveRpc(signal);
    if (isActiveSession(token)) {
      busy.value = false;
    }
  }
}

async function commitExport() {
  const token = sessionToken;
  const signal = beginActiveRpc();
  busy.value = true;
  exportError.value = '';
  try {
    const resp = await runExport(buildRunInput(), signal);
    if (!isActiveSession(token)) {
      return;
    }
    const report = resp.report ?? null;
    if (exportReportHasErrors(report)) {
      exportError.value = exportReportErrorText(report);
      return;
    }
    const stats = report?.stats;
    exportSuccessSubtitle.value = stats ? `${stats.ok ?? 0} row(s) exported.` : '';
    if (resp.csvData?.length) {
      downloadExportCsvBytes(resp.csvData, suggestExportFileName(props.model));
    } else if (report?.artifactRef) {
      exportSuccessSubtitle.value = exportArtifactSubtitle.replace('%ref', report.artifactRef);
    }
    exportDone.value = true;
  } catch (err) {
    if (shouldIgnoreRpcError(token, err)) {
      return;
    }
    setExportError(err);
  } finally {
    endActiveRpc(signal);
    if (isActiveSession(token)) {
      busy.value = false;
    }
  }
}

watch(
  () => props.defaultFields,
  value => {
    if (Array.isArray(value) && value.length > 0 && selectedFieldPaths.value.length === 0) {
      selectedFieldPaths.value = normalizeExportFieldPaths(value);
    }
  },
  { immediate: true },
);

watch(visible, open => {
  if (!open) {
    resetState();
    return;
  }
  preparePanelOpen();
});

onMounted(() => {
  if (visible.value) {
    preparePanelOpen();
  }
});
</script>
