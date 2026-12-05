// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { ref } from 'vue';
import { fnRecorder } from '@/web/web/__tests__/mountApp';
import { useImportUploadForm } from './useImportUploadForm';

describe('useImportUploadForm', () => {
  function mountForm() {
    const selectedFile = ref<File | null>(null);
    const sourceRef = ref('');
    const busy = ref(false);
    const onInvalidateBusy = fnRecorder();
    const clearUploadDerivedState = fnRecorder();
    const api = useImportUploadForm({
      importFileLabel: 'Import file',
      selectedFile,
      sourceRef,
      busy,
      onInvalidateBusy,
      clearUploadDerivedState,
    });
    return { api, selectedFile, sourceRef, busy, onInvalidateBusy, clearUploadDerivedState };
  }

  test('rebuildUploadFormStore creates binary store with initial value', () => {
    const { api } = mountForm();
    api.rebuildUploadFormStore({ kind: 'set', file: null, fileName: 'a.csv' });
    expect(api.uploadFormStore.value).toBeTruthy();
    expect(api.uploadFormInitialValues.value.ImportFile).toEqual({
      kind: 'set',
      file: null,
      fileName: 'a.csv',
    });
  });

  test('canPreview is true for pending file, object id, or sourceRef', () => {
    const { api, selectedFile, sourceRef } = mountForm();
    expect(api.canPreview.value).toBe(false);
    selectedFile.value = new File(['x'], 'x.csv');
    expect(api.canPreview.value).toBe(true);
    selectedFile.value = null;
    sourceRef.value = 'att-1';
    expect(api.canPreview.value).toBe(true);
    api.rebuildUploadFormStore({ kind: 'set', attachmentObjectId: 'att-2', fileName: 'b.csv' });
    expect(api.canPreview.value).toBe(true);
  });

  test('applySelectedUploadFile rebuilds store and clears derived state when busy', () => {
    const { api, busy, onInvalidateBusy, clearUploadDerivedState, selectedFile } = mountForm();
    const file = new File(['1'], 'pick.csv');
    busy.value = true;
    api.applySelectedUploadFile({ raw: file, name: 'pick.csv' });
    expect(onInvalidateBusy.calls.length).toBe(1);
    expect(clearUploadDerivedState.calls.length).toBe(1);
    expect(selectedFile.value?.name).toBe('pick.csv');
    expect(api.uploadFormStore.value?.getField('ImportFile')).toMatchObject({ fileName: 'pick.csv' });
  });

  test('clearUploadFile resets store field and selectedFile', () => {
    const { api, selectedFile } = mountForm();
    const file = new File(['1'], 'pick.csv');
    api.applySelectedUploadFile({ raw: file });
    api.clearUploadFile();
    expect(selectedFile.value).toBeNull();
    expect(api.uploadFormStore.value?.getField('ImportFile')).toBeNull();
  });

  test('onUploadFormChange syncs draft and clears derived state when file changes', () => {
    const { api, clearUploadDerivedState, selectedFile } = mountForm();
    api.rebuildUploadFormStore(null);
    const file = new File(['1'], 'draft.csv');
    api.uploadFormViewRef.value = {
      getFormData: () => ({ ImportFile: { kind: 'set', file, fileName: 'draft.csv' } }),
    } as any;
    selectedFile.value = null;
    api.onUploadFormChange();
    expect((selectedFile.value as File | null)?.name).toBe('draft.csv');
    expect(clearUploadDerivedState.calls.length).toBe(1);
  });

  test('onUploadFormChange clears selectedFile and derived state when BinaryField removes file', () => {
    const { api, clearUploadDerivedState, selectedFile } = mountForm();
    const file = new File(['1'], 'gone.csv');
    api.applySelectedUploadFile({ raw: file });
    expect(clearUploadDerivedState.calls.length).toBe(1);
    api.uploadFormViewRef.value = {
      getFormData: () => ({ ImportFile: null }),
    } as any;
    api.onUploadFormChange();
    expect(selectedFile.value).toBeNull();
    expect(clearUploadDerivedState.calls.length).toBe(2);
  });

  test('resolvePreviewSource prefers draft pending file and writeStagedAttachment', () => {
    const { api } = mountForm();
    const file = new File(['1'], 'stage.csv');
    api.rebuildUploadFormStore({ kind: 'set', file, fileName: 'stage.csv' });
    const resolved = api.resolvePreviewSource();
    expect(resolved.pendingFile?.name).toBe('stage.csv');
    api.writeStagedAttachment('obj-9', resolved.raw, file);
    // Content ids must not be written as attachmentObjectId (that id is Binding-shaped).
    // Keep pending File so upload chrome still shows the CSV after staging / Back.
    expect(api.uploadFormStore.value?.getField('ImportFile')).toMatchObject({
      fileName: 'stage.csv',
      file,
    });
    expect(api.uploadFormInitialValues.value.ImportFile).toMatchObject({
      fileName: 'stage.csv',
      file,
    });
    expect(
      (api.uploadFormStore.value?.getField('ImportFile') as { attachmentObjectId?: string } | null)
        ?.attachmentObjectId,
    ).toBeUndefined();
  });

  test('restoreUploadChromeFromSelection rehydrates empty ImportFile from selectedFile', () => {
    const { api, selectedFile } = mountForm();
    const file = new File(['1'], 'kept.csv');
    api.rebuildUploadFormStore(null);
    selectedFile.value = file;
    api.restoreUploadChromeFromSelection();
    expect(api.uploadFormStore.value?.getField('ImportFile')).toMatchObject({
      fileName: 'kept.csv',
      file,
    });
    expect(api.uploadFormInitialValues.value.ImportFile).toMatchObject({
      fileName: 'kept.csv',
      file,
    });
  });

  test('disposeUploadForm drops store reference', () => {
    const { api } = mountForm();
    api.rebuildUploadFormStore(null);
    api.disposeUploadForm();
    expect(api.uploadFormStore.value).toBeNull();
  });

  test('onUploadFormChange invalidates busy session when selected file changes', () => {
    const { api, busy, onInvalidateBusy, clearUploadDerivedState } = mountForm();
    api.rebuildUploadFormStore(null);
    busy.value = true;
    const file = new File(['1'], 'busy.csv');
    api.uploadFormViewRef.value = {
      getFormData: () => ({ ImportFile: { kind: 'set', file, fileName: 'busy.csv' } }),
    } as any;
    api.onUploadFormChange();
    expect(onInvalidateBusy.calls.length).toBe(1);
    expect(clearUploadDerivedState.calls.length).toBe(1);
  });

  test('applySelectedUploadFile with empty raw clears upload like remove', () => {
    const { api, selectedFile } = mountForm();
    api.applySelectedUploadFile({ raw: new File(['x'], 'x.csv') });
    api.applySelectedUploadFile({ raw: null });
    expect(selectedFile.value).toBeNull();
  });

  test('clearUploadFile invalidates when import is busy', () => {
    const { api, busy, onInvalidateBusy } = mountForm();
    api.applySelectedUploadFile({ raw: new File(['1'], 'a.csv') });
    busy.value = true;
    api.clearUploadFile();
    expect(onInvalidateBusy.calls.length).toBe(1);
  });

  test('restoreUploadChromeFromSelection keeps an existing attachment and ignores an empty selection', () => {
    const { api, selectedFile } = mountForm();
    api.rebuildUploadFormStore(null);
    selectedFile.value = null;
    api.restoreUploadChromeFromSelection();
    expect(api.uploadFormStore.value?.getField('ImportFile')).toBeNull();

    const attached = { kind: 'set', attachmentObjectId: 'att-9', fileName: 'kept.csv' };
    api.rebuildUploadFormStore(attached);
    selectedFile.value = new File(['1'], 'other.csv');
    api.restoreUploadChromeFromSelection();
    expect(api.uploadFormInitialValues.value.ImportFile).toEqual(attached);
    expect(api.uploadFormStore.value?.getField('ImportFile')).toEqual(attached);
    expect(selectedFile.value?.name).toBe('other.csv');
  });
});