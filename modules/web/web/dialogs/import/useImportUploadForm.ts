// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, ref, shallowRef, type Ref, type ShallowRef } from 'vue';
import {
  hasAttachment,
  hasPendingLocalFile,
  resolveFileName,
  resolveObjectId,
} from '@/web/web/components/field/attachmentFieldHelpers';
import { createUiModelStore, type UiModelStore } from '@/web/web/stores/uiModelStore';
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';

export type ImportUploadFile = { raw?: File | null; name?: string };

/**
 * Upload-step Binary Form for ImportPanel: pending File or attachmentObjectId,
 * with Preview-time staging write-back after uploadImportCsv.
 */
export function useImportUploadForm(opts: {
  importFileLabel: string;
  selectedFile: Ref<File | null>;
  sourceRef: Ref<string>;
  busy: Ref<boolean>;
  onInvalidateBusy: () => void;
  clearUploadDerivedState: () => void;
}) {
  const uploadFormViewRef = ref<ChoyFormDialogViewApi | null>(null);
  const uploadFormStore: ShallowRef<UiModelStore | null> = shallowRef(null);
  const uploadFormInitialValues = shallowRef<Record<string, unknown>>({ ImportFile: null });
  let uploadStoreSeq = 0;
  let suppressUploadChange = false;

  function rebuildUploadFormStore(initial: unknown = null): void {
    uploadStoreSeq += 1;
    uploadFormInitialValues.value = { ImportFile: initial ?? null };
    uploadFormStore.value = createUiModelStore({
      storeId: `ui-model:import-upload:${uploadStoreSeq}`,
      fields: [{ name: 'ImportFile', label: opts.importFileLabel, type: 'binary' }],
      initialValues: uploadFormInitialValues.value,
    });
  }

  function readImportFileRaw(): unknown {
    const draft = uploadFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
    if (draft && Object.prototype.hasOwnProperty.call(draft, 'ImportFile')) {
      return draft.ImportFile;
    }
    return uploadFormStore.value?.getField('ImportFile');
  }

  function syncSelectedFileFromStore(): void {
    const raw = readImportFileRaw();
    if (hasPendingLocalFile(raw)) {
      opts.selectedFile.value = ((raw as { file?: File | null }).file as File | null) ?? null;
      return;
    }
    // Remove / clear in BinaryField must drop the bridge File so mapping resets.
    if (!hasAttachment(raw)) {
      opts.selectedFile.value = null;
    }
  }

  function writeImportFileValue(value: unknown): void {
    suppressUploadChange = true;
    try {
      uploadFormStore.value?.setField('ImportFile', value);
      // Keep create-seed in sync so a remounted FormView does not wipe ImportFile back to null.
      uploadFormInitialValues.value = { ImportFile: value ?? null };
    } finally {
      suppressUploadChange = false;
    }
    syncSelectedFileFromStore();
  }

  /** Ensure upload chrome still shows the selected CSV after leaving the upload step. */
  function restoreUploadChromeFromSelection(): void {
    const raw = readImportFileRaw();
    if (hasAttachment(raw)) {
      uploadFormInitialValues.value = { ImportFile: raw };
      return;
    }
    const file = opts.selectedFile.value;
    if (!file) return;
    writeImportFileValue({
      kind: 'set',
      file,
      fileName: file.name,
      mimeType: file.type || 'text/csv',
      sizeBytes: file.size,
    });
  }

  function onUploadFormChange(): void {
    if (suppressUploadChange) return;
    const draft = uploadFormViewRef.value?.getFormData?.() as Record<string, unknown> | undefined;
    const store = uploadFormStore.value;
    if (draft && typeof draft === 'object' && store && Object.prototype.hasOwnProperty.call(draft, 'ImportFile')) {
      store.setField('ImportFile', draft.ImportFile);
    }
    const prev = opts.selectedFile.value;
    syncSelectedFileFromStore();
    if (prev !== opts.selectedFile.value) {
      if (opts.busy.value) {
        opts.onInvalidateBusy();
      }
      opts.clearUploadDerivedState();
    }
  }

  const canPreview = computed(() => {
    const raw = readImportFileRaw();
    if (hasPendingLocalFile(raw) || opts.selectedFile.value) return true;
    if (resolveObjectId(raw)) return true;
    return !!opts.sourceRef.value;
  });

  function applySelectedUploadFile(uploadFile: ImportUploadFile): void {
    const file = uploadFile.raw ?? null;
    if (!file) {
      clearUploadFile();
      return;
    }
    if (opts.busy.value) {
      opts.onInvalidateBusy();
    }
    opts.clearUploadDerivedState();
    if (!uploadFormStore.value) {
      rebuildUploadFormStore({
        kind: 'set',
        file,
        fileName: uploadFile.name || file.name,
      });
    } else {
      writeImportFileValue({
        kind: 'set',
        file,
        fileName: uploadFile.name || file.name,
      });
    }
    opts.selectedFile.value = file;
  }

  function clearUploadFile(): void {
    if (opts.busy.value) {
      opts.onInvalidateBusy();
    }
    opts.clearUploadDerivedState();
    if (uploadFormStore.value) {
      writeImportFileValue(null);
    }
    opts.selectedFile.value = null;
  }

  function resolvePreviewSource(): {
    pendingFile: File | null;
    existingObjectId: string;
    raw: unknown;
  } {
    syncSelectedFileFromStore();
    const raw = readImportFileRaw();
    const pendingFile = hasPendingLocalFile(raw)
      ? (((raw as { file?: File | null }).file as File | null) ?? null)
      : opts.selectedFile.value;
    const existingObjectId = resolveObjectId(raw) || '';
    return { pendingFile, existingObjectId, raw };
  }

  function writeStagedAttachment(sourceRef: string, raw: unknown, pendingFile: File): void {
    // Import staging returns AttachmentContentId. Do not write it as attachmentObjectId —
    // BinaryField / document chrome treat that as AttachmentBindingId and call
    // ResolveDownloadContent (NOT_FOUND). Panel keeps sourceRef separately for Preview/Run.
    // Keep `file` so upload-step chrome still shows the picked CSV after staging / Back.
    void sourceRef;
    writeImportFileValue({
      kind: 'set',
      file: pendingFile,
      fileName: resolveFileName(raw) || pendingFile.name,
      mimeType: pendingFile.type || 'text/csv',
      sizeBytes: pendingFile.size,
    });
  }

  function disposeUploadForm(): void {
    uploadFormStore.value = null;
  }

  return {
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
    syncSelectedFileFromStore,
    restoreUploadChromeFromSelection,
  };
}
