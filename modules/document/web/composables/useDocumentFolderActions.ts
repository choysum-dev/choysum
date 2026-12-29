// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { computed, reactive, ref, type Ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import { confirmChoyAction, ChoyMessage, stripConnectErrorMessage } from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { useAuthStore } from '@/auth/web/stores/auth';
import { usePermission } from '@/auth/web/composables/usePermission';
import { folderActions } from '../views/folder_actions';
import { clearDocumentFolderCache } from './useDocumentFolderBreadcrumb';

type FolderTreeExpose = {
  reload?: () => Promise<void> | void;
};

/** Folder create / rename / move / delete from the Documents folder tree. */
export function useDocumentFolderActions(opts: {
  treeRef: Ref<FolderTreeExpose | null>;
  onChanged?: () => Promise<void> | void;
}) {
  const { _t } = createTranslate('document', { scope: 'web/composables/useDocumentFolderActions' });
  const { canAction } = usePermission();
  const authStore = useAuthStore();
  const folderStore = createModelStore('document.Folder');

  const nameDialogOpen = ref(false);
  const nameDialogMode = ref<'create' | 'rename'>('create');
  const nameDialogBusy = ref(false);
  const moveDialogOpen = ref(false);
  const moveDialogBusy = ref(false);
  const activeFolderId = ref('');
  const activeFolderName = ref('');
  const createParentId = ref<string | null>(null);

  const canCreate = computed(() => canAction(folderActions.create));
  const canEdit = computed(() => canAction(folderActions.edit));
  const canDelete = computed(() => canAction(folderActions.delete));

  const nameDialogTitle = computed(() =>
    nameDialogMode.value === 'rename' ? _t('Rename folder') : _t('New folder'),
  );
  const nameDialogDescription = computed(() =>
    nameDialogMode.value === 'rename'
      ? _t('Update the folder name.')
      : _t('Create a folder in the selected location.'),
  );

  function companyId(): string | undefined {
    const meta = ((authStore.identity as any)?.metadata ?? {}) as { activeCompanyId?: string };
    return String(meta.activeCompanyId ?? '').trim() || undefined;
  }

  function errorText(error: unknown): string {
    return stripConnectErrorMessage(error) || _t('Folder action failed');
  }

  async function refreshAfterWrite(): Promise<void> {
    clearDocumentFolderCache();
    await opts.treeRef.value?.reload?.();
    await opts.onChanged?.();
  }

  function openCreate(parentId: string | null) {
    if (!canCreate.value) return;
    nameDialogMode.value = 'create';
    createParentId.value = parentId;
    activeFolderId.value = '';
    activeFolderName.value = '';
    nameDialogOpen.value = true;
  }

  function openRename(id: string, name: string) {
    if (!canEdit.value || !id) return;
    nameDialogMode.value = 'rename';
    activeFolderId.value = id;
    activeFolderName.value = name;
    nameDialogOpen.value = true;
  }

  function openMove(id: string) {
    if (!canEdit.value || !id) return;
    activeFolderId.value = id;
    moveDialogOpen.value = true;
  }

  async function submitName(name: string): Promise<void> {
    nameDialogBusy.value = true;
    try {
      if (nameDialogMode.value === 'rename') {
        await folderStore.UpdateById(activeFolderId.value, { Name: name } as any);
      } else {
        await folderStore.Create({
          Name: name,
          ParentId: createParentId.value || undefined,
          CompanyId: companyId(),
        } as any);
      }
      nameDialogOpen.value = false;
      await refreshAfterWrite();
    } catch (error) {
      ChoyMessage.error(errorText(error));
    } finally {
      nameDialogBusy.value = false;
    }
  }

  async function submitMove(parentId: string | null): Promise<void> {
    if (!activeFolderId.value) return;
    moveDialogBusy.value = true;
    try {
      await folderStore.UpdateById(activeFolderId.value, { ParentId: parentId } as any);
      moveDialogOpen.value = false;
      await refreshAfterWrite();
    } catch (error) {
      ChoyMessage.error(errorText(error));
    } finally {
      moveDialogBusy.value = false;
    }
  }

  async function deleteFolder(id: string, name: string): Promise<void> {
    if (!canDelete.value || !id) return;
    try {
      await confirmChoyAction(
        _t('Delete folder "%s"? The folder must be empty.', name || id),
        _t('Delete folder'),
        { destructive: true, confirmText: _t('Delete') },
      );
    } catch {
      return;
    }
    try {
      await folderStore.DeleteById(id);
      await refreshAfterWrite();
    } catch (error) {
      ChoyMessage.error(errorText(error));
    }
  }

  return reactive({
    canCreate,
    canEdit,
    canDelete,
    nameDialogOpen,
    nameDialogBusy,
    nameDialogTitle,
    nameDialogDescription,
    activeFolderName,
    moveDialogOpen,
    moveDialogBusy,
    activeFolderId,
    openCreate,
    openRename,
    openMove,
    submitName,
    submitMove,
    deleteFolder,
  });
}
