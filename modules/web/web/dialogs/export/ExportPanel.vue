<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="export-panel-dialog flex h-[min(90vh,42rem)] max-h-[90vh] w-[min(90vw,56rem)] max-w-[min(90vw,56rem)] flex-col gap-4 overflow-hidden p-5"
      :show-close-button="dialogDismissible"
      :dismissible="dialogDismissible"
    >
      <ChoyDialogHeader class="shrink-0 text-start">
        <ChoyDialogTitle>{{ title }}</ChoyDialogTitle>
      </ChoyDialogHeader>
      <ChoyDialogError v-if="bannerError" :message="bannerError" class="mt-1 shrink-0" />
      <ChoyDialogError v-else-if="exportDone" variant="success" class="mt-1 shrink-0">
        <strong>{{ exportSuccessTitle }}</strong>
        <p v-if="exportSuccessSubtitle" class="m-0 mt-1">{{ exportSuccessSubtitle }}</p>
      </ChoyDialogError>

      <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
        <ChoyFormView
          v-if="templateSaveFormStore"
          :key="templateSaveFormKey"
          ref="templateSaveFormViewRef"
          class="export-panel-form flex min-h-0 flex-1 flex-col overflow-hidden"
          :store="templateSaveFormStore"
          :local-store="templateSaveFormStore"
          view-mode="create"
          v-bind="embeddedFormChrome"
          :initial-values="templateSaveFormInitialValues"
          :submit-handler="submitTemplateForm"
          :cancel-handler="cancelHandler"
        >
          <template #default>
            <ExportPathsField
              :store="templateSaveFormStore"
              prop="FieldPaths"
              orientation="vertical"
              buffer-strategy="live"
              :hide-label="true"
              :nodes="fieldTree"
              :loading="fieldsLoading"
              :loading-text="loadingFieldsLabel"
              :empty-text="noFieldsLabel"
              :load-children="loadFieldChildren"
              data-testid="export-panel-field-paths"
            >
              <template #right-toolbar>
                <div
                  v-if="templatesEnabled"
                  class="flex shrink-0 flex-col gap-1"
                  data-testid="export-panel-template-bar"
                >
                  <div class="flex min-h-control min-w-0 items-center gap-1">
                    <template v-if="templateBarMode === 'browse'">
                      <div class="min-w-0 flex-1" data-testid="export-panel-template-select">
                        <ChoySelectionField
                          :store="templateSaveFormStore"
                          prop="SelectedTemplateId"
                          orientation="vertical"
                          buffer-strategy="live"
                          class="min-w-0 w-full"
                          :clearable="true"
                          :hide-label="true"
                          :placeholder="templateSelectPlaceholder"
                        />
                      </div>
                      <!-- Odoo: no selection → save; selected → rename + delete. -->
                      <button
                        v-if="!selectedTemplateId"
                        type="button"
                        class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        data-testid="export-panel-template-save"
                        :aria-label="saveTemplateAriaLabel"
                        :disabled="!canStartTemplateSave || busy"
                        @click="beginTemplateCreate"
                      >
                        <Save class="size-3.5" aria-hidden="true" />
                      </button>
                      <template v-else>
                        <button
                          type="button"
                          class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                          data-testid="export-panel-template-rename"
                          :aria-label="renameTemplateAriaLabel"
                          :disabled="!canManageSelectedTemplate || busy"
                          @click="beginTemplateRename"
                        >
                          <Pencil class="size-3.5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                          data-testid="export-panel-template-delete"
                          :aria-label="deleteTemplateAriaLabel"
                          :disabled="!canManageSelectedTemplate || busy"
                          @click="deleteSelectedTemplate"
                        >
                          <Trash2 class="size-3.5" aria-hidden="true" />
                        </button>
                      </template>
                    </template>
                    <template v-else>
                      <Input
                        v-model="pendingTemplateName"
                        class="min-w-0 flex-1"
                        :placeholder="templateNamePlaceholder"
                        data-testid="export-panel-template-name"
                        :disabled="busy"
                        @keydown.enter.prevent="confirmTemplateNaming"
                        @keydown.escape.prevent="cancelTemplateNaming"
                      />
                      <button
                        type="button"
                        class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        data-testid="export-panel-template-confirm"
                        :aria-label="confirmTemplateAriaLabel"
                        :disabled="!canSaveTemplate || busy"
                        @click="confirmTemplateNaming"
                      >
                        <Check class="size-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        class="inline-flex size-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                        data-testid="export-panel-template-cancel-name"
                        :aria-label="cancelTemplateNameAriaLabel"
                        :disabled="busy"
                        @click="cancelTemplateNaming"
                      >
                        <X class="size-3.5" aria-hidden="true" />
                      </button>
                    </template>
                  </div>
                  <p v-if="exportTemplatesLoadError" class="m-0 text-muted-foreground">
                    {{ exportTemplatesLoadError }}
                  </p>
                </div>
              </template>
            </ExportPathsField>
            <div
              class="export-panel-import-compatible mt-2 shrink-0"
              data-testid="export-panel-import-compatible"
            >
              <ChoyBooleanField
                :store="templateSaveFormStore"
                prop="ImportCompatible"
                :label="importCompatibleLabel"
                widget="switch"
                orientation="horizontal"
                buffer-strategy="live"
              />
            </div>
          </template>
        </ChoyFormView>
      </div>

      <ChoyDialogFooter class="shrink-0 border-t border-border pt-4">
        <ChoyAction v-if="!exportDone" variant="default" :busy="busy" @execute="commitExport">
          {{ exportActionLabel }}
        </ChoyAction>
        <ChoyButton v-else variant="default" @click="visible = false">{{ doneLabel }}</ChoyButton>
      </ChoyDialogFooter>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<style scoped>
/*
 * Height chain: dialog body → FormView → form-sheet → <form> → ExportPathsField host → dual-pane.
 * Only RelationTree / ordered list scroll. Do NOT apply flex height-chain styles to nested
 * fields in the template bar (SelectionField) — that caused first-focus layout jump.
 */
.export-panel-form :deep([data-testid='form-sheet']),
.export-panel-form :deep(.choy-form-view__sheet),
.export-panel-form :deep(form) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  overflow: hidden;
}
.export-panel-form :deep(.export-paths-field-host) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  overflow: hidden;
}
.export-panel-form :deep(.export-paths-field-host > [data-slot='field-content']),
.export-panel-form :deep(.export-paths-field-host > [data-slot='field-content'] > .choy-field-base__body),
.export-panel-form
  :deep(
    .export-paths-field-host > [data-slot='field-content'] > .choy-field-base__body > .choy-field-base__edit-wrap
  ),
.export-panel-form
  :deep(
    .export-paths-field-host
      > [data-slot='field-content']
      > .choy-field-base__body
      > .choy-field-base__edit-wrap
      > .choy-field-base__edit-control
  ) {
  display: flex;
  min-height: 0;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  overflow: hidden;
}
.export-panel-form
  :deep(
    .export-paths-field-host > [data-slot='field-content'] > .choy-field-base__body > .choy-field-base__edit-wrap
  ) {
  align-items: stretch;
}
.export-panel-form :deep([data-testid='export-paths-field']) {
  flex: 1 1 auto;
  min-height: 0;
}
.export-panel-form :deep([data-testid='export-panel-template-bar']) {
  overflow-anchor: none;
}
.export-panel-import-compatible :deep(.choy-field-base__label-row),
.export-panel-import-compatible :deep([data-slot='field-label']) {
  white-space: nowrap;
}
</style>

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
import { Check, Pencil, Save, Trash2, X } from 'lucide-vue-next';
import ChoyButton from '@/web/web/components/button/ChoyButton.vue';
import ChoyAction from '@/web/web/components/button/ChoyAction.vue';
import ChoyFormView from '@/web/web/components/view/ChoyFormView.vue';
import ChoySelectionField from '@/web/web/components/field/ChoySelectionField.vue';
import ChoyBooleanField from '@/web/web/components/field/ChoyBooleanField.vue';
import Input from '@/web/web/components/vendor/ui/input/Input.vue';
import ExportPathsField from '@/web/web/dialogs/export/ExportPathsField.vue';
import {
  useChoyFormDialogShell,
  type ChoyFormDialogViewApi,
} from '@/web/web/composables/useChoyFormDialogShell';
import { stripConnectErrorMessage } from '@/web/web/composables/stripConnectErrorMessage';
import { translateCatalogFieldLabel } from '@/web/web/composables/catalogFieldLabel';
import { createUiModelStore, type UiModelStore } from '@/web/web/stores/uiModelStore';
import type { SelectionItem } from '@/web/web/stores/modelStore';
import { createModelStore } from '@/web/web/stores/registry';
import { FIELD_PRESENTATION_FIELDS_GET_ATTRS } from '@/web/web/stores/fieldsGet';
import {
  describeExportFields,
  runExport,
  ExportMode,
  type ExportFieldNode,
} from '@/core/web/export/client';
import { downloadExportCsvBytes, suggestExportFileName } from '@/core/web/export/download_csv';
import { normalizeExportFieldPaths } from '@/core/web/export/field_paths';
import { exportReportErrorText, exportReportHasErrors } from '@/core/web/export/report';
import { createTranslate } from '@/web/web/i18n';
import { useExportTemplates } from '@/web/web/composables/export/useExportTemplates';

defineOptions({ name: 'ExportPanel' });

type ExportTreeNode = {
  path: string;
  label: string;
  children?: ExportTreeNode[];
  isLeaf?: boolean;
  expandable?: boolean;
};

const props = defineProps<{
  model: string;
  companyId?: string;
  ids?: string[];
  domain?: string;
  defaultFields?: string[];
}>();

const { _t } = createTranslate('web', { scope: 'web/dialogs/export/ExportPanel' });

const visible = defineModel<boolean>({ default: false });

const title = _t('Export Data');
const customFieldsLabel = _t('Customize fields…');
const importCompatibleLabel = _t('Import Compatible');
const exportActionLabel = _t('Export');
const doneLabel = _t('Done');
const exportSuccessTitle = _t('Export completed');
const exportArtifactSubtitle = _t('CSV stored as document %ref.');
const exportNoFileLabel = _t('Export returned no file.');
const loadingFieldsLabel = _t('Loading fields…');
const noFieldsLabel = _t('No exportable fields were returned.');
const templateSelectPlaceholder = _t('Select a template…');
const templateNamePlaceholder = _t('Set the template name…');
const saveTemplateAriaLabel = _t('Save template');
const renameTemplateAriaLabel = _t('Rename template');
const deleteTemplateAriaLabel = _t('Delete template');
const confirmTemplateAriaLabel = _t('Confirm template name');
const cancelTemplateNameAriaLabel = _t('Cancel template name');
const externalIdFieldLabel = _t('External ID');
const busy = ref(false);
const fieldsLoading = ref(false);
const fieldTree = ref<ExportTreeNode[]>([]);
/** FieldsGet-translated titles for the active model (root field names). */
const fieldTitleByName = shallowRef<Record<string, string>>({});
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
  rename: renameExportTemplate,
  remove: removeExportTemplate,
} = exportTemplates;
const templateSaveFormViewRef = ref<ChoyFormDialogViewApi | null>(null);
/** Unified export Form store (template select + field paths). Kept name for existing tests. */
const templateSaveFormStore = shallowRef<UiModelStore | null>(null);
const templateSaveFormInitialValues = shallowRef<Record<string, unknown>>({
  SelectedTemplateId: null,
  FieldPaths: [],
  ImportCompatible: false,
});
const templateSaveFormKey = ref(0);
const pendingFieldPaths = ref<string[] | null>(null);
/**
 * Paths present before enabling import-compatible but dropped by the auto-prune.
 * Re-applied when disabling so manual add/remove while ON is preserved.
 */
const importCompatibleAutoRemoved = ref<string[] | null>(null);
/** Odoo-style template bar: browse select vs inline name entry. */
const templateBarMode = ref<'browse' | 'naming'>('browse');
/** Naming flow: create a new template or rename the selected one. */
const templateNamingIntent = ref<'create' | 'rename'>('create');
const pendingTemplateName = ref('');

const bannerError = computed(() => String(exportError.value || '').trim());

function closeExportPanel(): void {
  visible.value = false;
}

const {
  embeddedFormChrome,
  cancelHandler,
  dismissible: dialogDismissible,
} = useChoyFormDialogShell({
  onClose: closeExportPanel,
  formViewRef: templateSaveFormViewRef,
  saving: busy,
  skipFormCancel: () => !templateSaveFormStore.value,
});

function templateSelectionItems(): SelectionItem[] {
  return exportTemplateItems.value.map(item => ({
    value: item.Id,
    label: item.Name,
  }));
}

function rebuildExportForm(initial: {
  SelectedTemplateId?: string;
  FieldPaths?: string[];
  ImportCompatible?: boolean;
}): void {
  templateSaveFormKey.value += 1;
  const selectedId = String(initial.SelectedTemplateId ?? '').trim();
  const initialValues = {
    // null (not '') so SelectionField clear/control chrome stays hidden until a template is chosen.
    SelectedTemplateId: selectedId || null,
    FieldPaths: normalizeExportFieldPaths(initial.FieldPaths ?? []),
    ImportCompatible: !!initial.ImportCompatible,
  };
  templateSaveFormInitialValues.value = { ...initialValues };
  const store = createUiModelStore({
    storeId: `ui-model:export-panel:${templateSaveFormKey.value}`,
    fields: [
      {
        name: 'SelectedTemplateId',
        label: templateSelectPlaceholder,
        type: 'selection',
        selection: templateSelectionItems(),
      },
      { name: 'FieldPaths', label: customFieldsLabel, type: 'checklist' },
      {
        name: 'ImportCompatible',
        label: importCompatibleLabel,
        type: 'boolean',
      },
    ],
    initialValues,
  });
  templateSaveFormStore.value = store;
  templateBarMode.value = 'browse';
  templateNamingIntent.value = 'create';
  pendingTemplateName.value = '';
}

function resetTemplateSaveForm(): void {
  rebuildExportForm({
    SelectedTemplateId: selectedTemplateId.value,
    FieldPaths: selectedFieldPaths.value,
    ImportCompatible: importCompatible.value,
  });
}

const templatesEnabled = computed(() => String(props.model || '').includes('.'));

const selectedTemplateId = computed({
  get(): string {
    return String(templateSaveFormStore.value?.getField('SelectedTemplateId') ?? '').trim();
  },
  set(id: string) {
    const next = String(id || '').trim();
    templateSaveFormStore.value?.setField('SelectedTemplateId', next || null);
  },
});

const selectedFieldPaths = computed({
  get(): string[] {
    const raw = templateSaveFormStore.value?.getField('FieldPaths');
    if (Array.isArray(raw)) {
      return raw as string[];
    }
    return [];
  },
  set(paths: string[]) {
    templateSaveFormStore.value?.setField('FieldPaths', normalizeExportFieldPaths(paths));
  },
});

const importCompatible = computed({
  get(): boolean {
    return !!templateSaveFormStore.value?.getField('ImportCompatible');
  },
  set(next: boolean) {
    templateSaveFormStore.value?.setField('ImportCompatible', !!next);
  },
});

const effectiveFields = computed(() => {
  const paths = selectedFieldPaths.value.map(String).filter(Boolean);
  if (paths.length > 0) {
    return paths;
  }
  return [...(props.defaultFields ?? [])];
});

const selectedTemplate = computed(() => {
  const id = selectedTemplateId.value;
  if (!id) return null;
  return exportTemplateItems.value.find(item => item.Id === id) ?? null;
});

const canManageSelectedTemplate = computed(() => !!selectedTemplate.value?.canDelete);

const canStartTemplateSave = computed(() => effectiveFields.value.length > 0);

const canSaveTemplate = computed(() => {
  if (pendingTemplateName.value.trim().length === 0) return false;
  if (templateNamingIntent.value === 'rename') return !!selectedTemplateId.value;
  return effectiveFields.value.length > 0;
});

const canRunExport = computed(() => effectiveFields.value.length > 0);

function setPendingTemplateName(name: string): void {
  pendingTemplateName.value = String(name ?? '');
}

function beginTemplateCreate(): void {
  if (!canStartTemplateSave.value || busy.value) return;
  templateNamingIntent.value = 'create';
  setPendingTemplateName('');
  templateBarMode.value = 'naming';
}

/** @deprecated Prefer beginTemplateCreate; kept for existing tests. */
function beginTemplateNaming(): void {
  beginTemplateCreate();
}

function beginTemplateRename(): void {
  if (!canManageSelectedTemplate.value || busy.value) return;
  const current = selectedTemplate.value;
  if (!current) return;
  templateNamingIntent.value = 'rename';
  setPendingTemplateName(current.Name);
  templateBarMode.value = 'naming';
}

function cancelTemplateNaming(): void {
  setPendingTemplateName('');
  templateNamingIntent.value = 'create';
  templateBarMode.value = 'browse';
}

async function confirmTemplateNaming(): Promise<void> {
  if (!canSaveTemplate.value || busy.value) return;
  if (templateNamingIntent.value === 'rename') {
    await renameCurrentTemplate();
    return;
  }
  await saveCurrentTemplate();
}

async function renameCurrentTemplate(): Promise<boolean> {
  if (busy.value) return false;
  const id = selectedTemplateId.value;
  const name = pendingTemplateName.value.trim();
  if (!id || !name) return false;
  busy.value = true;
  exportError.value = '';
  try {
    const renamed = await renameExportTemplate(id, name);
    if (renamed) {
      selectedTemplateId.value = renamed.Id;
      cancelTemplateNaming();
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

async function deleteSelectedTemplate(): Promise<void> {
  if (!canManageSelectedTemplate.value || busy.value) return;
  const id = selectedTemplateId.value;
  if (!id) return;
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

function buildRunInput(mode: ExportMode = ExportMode.DATA) {
  const ids = (props.ids ?? []).filter(Boolean);
  return {
    model: props.model,
    companyId: props.companyId,
    fields: normalizeExportFieldPaths(effectiveFields.value),
    ids: ids.length > 0 ? ids : [],
    domain: ids.length > 0 ? '' : props.domain ?? '',
    mode,
    importCompatible: importCompatible.value,
  };
}

function catalogLabelTranslate() {
  return {
    fieldString: (name: string) => fieldTitleByName.value[name],
    externalIdLabel: () => externalIdFieldLabel,
  };
}

function mapFieldNodes(nodes: ExportFieldNode[]): ExportTreeNode[] {
  const translate = catalogLabelTranslate();
  return (nodes ?? [])
    .filter(node => String(node.path ?? '').trim())
    .map(node => {
      const expandable = node.expandable === true;
      const path = String(node.path ?? '').trim();
      const mapped: ExportTreeNode = {
        path,
        label: translateCatalogFieldLabel(node.label || path, path, translate),
        expandable,
        isLeaf: !expandable && !(node.children?.length),
      };
      if (node.children?.length) {
        mapped.children = mapFieldNodes(node.children);
      } else if (!expandable) {
        // Empty array marks a loaded leaf; omit children for expandable stubs so lazy load runs.
        mapped.children = [];
      }
      return mapped;
    });
}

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
    const names = Object.keys(store.metadata?.fields ?? {});
    for (const name of names) {
      const title = store.getFieldsGetTranslatedString(name);
      if (title && String(title).trim()) next[name] = String(title).trim();
    }
    fieldTitleByName.value = next;
  } catch {
    fieldTitleByName.value = {};
  }
}

/** Flatten catalog paths (including loaded relation children) for selection pruning. */
function collectCatalogPaths(nodes: ExportTreeNode[] | undefined): Set<string> {
  const out = new Set<string>();
  const walk = (list: ExportTreeNode[] | undefined) => {
    for (const node of list ?? []) {
      const path = String(node.path ?? '').trim();
      if (path) out.add(path);
      walk(node.children);
    }
  };
  walk(nodes);
  return out;
}

/** Lazy-load related-model fields when an expandable Many2One row is expanded. */
async function loadFieldChildren(data: { path?: string } | null | undefined): Promise<ExportTreeNode[]> {
  const path = String(data?.path ?? '').trim();
  if (!path) return [];
  const token = sessionToken;
  try {
    const resp = await describeExportFields(props.model, undefined, path, importCompatible.value);
    if (!isActiveSession(token)) return [];
    return mapFieldNodes(resp.fields ?? []);
  } catch (err) {
    if (shouldIgnoreRpcError(token, err)) return [];
    setExportError(err);
    return [];
  }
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

/** Soft reload keeps the current tree visible so import-compatible toggles do not flash. */
async function loadFields(opts?: {
  soft?: boolean;
  preserveSelection?: boolean;
  /** When set, replace selection after reload (used to undo import-compatible prune). */
  restoreSelection?: string[] | null;
}) {
  const token = sessionToken;
  const signal = beginFieldsRpc();
  const soft = !!opts?.soft && fieldTree.value.length > 0;
  const preserveSelection = !!opts?.preserveSelection;
  const restoreSelection = opts?.restoreSelection ?? null;
  const previousPaths = preserveSelection ? [...selectedFieldPaths.value] : null;
  const pruneToCatalog = preserveSelection && importCompatible.value && !restoreSelection;
  if (!soft) {
    fieldsLoading.value = true;
  }
  try {
    await refreshFieldTitles();
    if (!isActiveSession(token)) {
      return;
    }
    const resp = await describeExportFields(props.model, signal, undefined, importCompatible.value);
    if (!isActiveSession(token)) {
      return;
    }
    fieldTree.value = mapFieldNodes(resp.fields);
    if (restoreSelection) {
      selectedFieldPaths.value = normalizeExportFieldPaths(restoreSelection);
    } else if (preserveSelection && previousPaths) {
      // Import-compatible: drop selected paths that left the writable catalog (readonly).
      const kept = pruneToCatalog
        ? previousPaths.filter(path => collectCatalogPaths(fieldTree.value).has(path))
        : previousPaths;
      selectedFieldPaths.value = normalizeExportFieldPaths(kept);
    } else {
      // Seed selection from the host list columns (same as one-click export).
      const defaults = [...(props.defaultFields ?? [])];
      const paths = pendingFieldPaths.value ?? defaults;
      pendingFieldPaths.value = null;
      selectedFieldPaths.value = normalizeExportFieldPaths(paths);
    }
    await nextTick();
  } catch (err) {
    if (shouldIgnoreRpcError(token, err)) {
      return;
    }
    setExportError(err);
  } finally {
    endFieldsRpc(signal);
    if (isActiveSession(token) && !soft) {
      fieldsLoading.value = false;
    }
  }
}

function applyFieldPaths(paths: string[]) {
  selectedFieldPaths.value = normalizeExportFieldPaths(paths);
  invalidateSession();
}

function applySelectedTemplate() {
  const id = selectedTemplateId.value;
  if (!id) return;
  const template = exportTemplateItems.value.find(item => item.Id === id);
  if (!template) return;
  importCompatible.value = !!template.ImportCompatible;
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
  const name = pendingTemplateName.value.trim();
  if (!name || effectiveFields.value.length === 0) return false;
  busy.value = true;
  exportError.value = '';
  try {
    const saved = await saveExportTemplate({
      name,
      fields: effectiveFields.value,
      importCompatible: importCompatible.value,
    });
    if (saved) {
      selectedTemplateId.value = saved.Id;
      cancelTemplateNaming();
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
  const ok =
    templateNamingIntent.value === 'rename'
      ? await renameCurrentTemplate()
      : await saveCurrentTemplate();
  if (!ok) {
    throw new Error(exportError.value || 'Failed to save export template');
  }
  return { handled: true, skipSuccessMessage: true };
}

function preparePanelOpen() {
  invalidateSession();
  busy.value = false;
  exportError.value = '';
  exportDone.value = false;
  pendingFieldPaths.value = null;
  importCompatibleAutoRemoved.value = null;
  fieldTitleByName.value = {};
  rebuildExportForm({
    SelectedTemplateId: undefined,
    FieldPaths: props.defaultFields ?? [],
    ImportCompatible: false,
  });
  if (templatesEnabled.value) {
    void loadExportTemplates();
  }
  void loadFields().catch(() => {});
}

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

// Selecting a saved template applies its field paths immediately (no separate Load).
watch(selectedTemplateId, (id, prev) => {
  if (!id || id === prev) return;
  applySelectedTemplate();
});

// Import-compatible toggles the catalog skip rules; soft-reload keeps layout stable.
// Enabling records auto-pruned paths; disabling re-adds only those (keeps manual edits while ON).
watch(importCompatible, (next, prev) => {
  if (next === prev || !visible.value) return;
  if (next) {
    const before = [...selectedFieldPaths.value];
    void loadFields({ soft: true, preserveSelection: true })
      .then(() => {
        if (!visible.value || !importCompatible.value) return;
        const after = new Set(selectedFieldPaths.value);
        importCompatibleAutoRemoved.value = before.filter(path => !after.has(path));
      })
      .catch(() => {});
    return;
  }
  const readd = importCompatibleAutoRemoved.value ?? [];
  importCompatibleAutoRemoved.value = null;
  const merged = normalizeExportFieldPaths([...selectedFieldPaths.value, ...readd]);
  void loadFields({ soft: true, preserveSelection: true, restoreSelection: merged }).catch(() => {});
});

function resetState() {
  invalidateSession();
  busy.value = false;
  exportDone.value = false;
  exportError.value = '';
  fieldTree.value = [];
  selectedFieldPaths.value = [];
  selectedTemplateId.value = '';
  templateSaveFormStore.value = null;
  pendingFieldPaths.value = null;
  importCompatibleAutoRemoved.value = null;
  fieldTitleByName.value = {};
  templateBarMode.value = 'browse';
  templateNamingIntent.value = 'create';
  pendingTemplateName.value = '';
}

async function runExportWithMode(mode: ExportMode) {
  const token = sessionToken;
  const signal = beginActiveRpc();
  busy.value = true;
  exportError.value = '';
  try {
    const resp = await runExport(buildRunInput(mode), signal);
    if (!isActiveSession(token)) {
      return;
    }
    const report = resp.report ?? null;
    if (exportReportHasErrors(report)) {
      exportError.value = exportReportErrorText(report);
      return;
    }
    if (resp.csvData?.length) {
      downloadExportCsvBytes(resp.csvData, suggestExportFileName(props.model));
      closeExportPanel();
      return;
    }
    if (report?.artifactRef) {
      exportSuccessSubtitle.value = exportArtifactSubtitle.replace('%ref', report.artifactRef);
      exportDone.value = true;
      return;
    }
    exportError.value = exportNoFileLabel;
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
  await runExportWithMode(ExportMode.DATA);
}

watch(
  () => props.defaultFields,
  value => {
    if (!Array.isArray(value) || value.length === 0) {
      return;
    }
    // List columns may register after the panel opens; fill an empty selection then.
    if (templateSaveFormStore.value && selectedFieldPaths.value.length === 0) {
      selectedFieldPaths.value = normalizeExportFieldPaths(value);
    }
  },
  { deep: true },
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
