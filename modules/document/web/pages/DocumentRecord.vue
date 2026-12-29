<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="documentStore">
    <DocumentFormView v-if="formReady" :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import DocumentFormView from '../views/DocumentFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Document from '@/document/service/models/document';
import { useAuthStore } from '@/auth/web/stores/auth';
import { useDocumentCreateFolderBreadcrumb } from '../composables/useDocumentFolderBreadcrumb';

defineOptions({ name: 'DocumentRecordPage' });

const route = useRoute();
const authStore = useAuthStore();
useDocumentCreateFolderBreadcrumb();
const documentStore = createModelStore<typeof Document>('document.Document', {
  storeId: `Document_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const identityMeta = ((authStore.identity as any)?.metadata ?? {}) as {
  activeCompanyId?: string;
};

function queryFolderId(): string {
  const queryFolder = route.query.folder;
  return String((Array.isArray(queryFolder) ? queryFolder[0] : queryFolder) || '').trim();
}

const folderSeed = ref<{ Id: string; Name?: string } | undefined>(undefined);
const formReady = ref(false);

const initialValues = computed((): Partial<Document> => {
  return {
    CompanyId: String(identityMeta.activeCompanyId ?? '').trim() || undefined,
    FolderId: folderSeed.value as Document['FolderId'],
  };
});

onMounted(async () => {
  const folderId = queryFolderId();
  if (!folderId || folderId === 'all' || route.params.id) {
    formReady.value = true;
    return;
  }
  folderSeed.value = { Id: folderId };
  formReady.value = true;
  try {
    const folderStore = createModelStore('document.Folder');
    const row = (await folderStore.Browse(folderId, ['Id', 'Name'] as any)) as
      | { Id?: string; Name?: string }
      | undefined;
    if (row && String(row.Id || '').trim() === folderId) {
      folderSeed.value = {
        Id: folderId,
        Name: String(row.Name || '').trim() || undefined,
      };
    }
  } catch {
    /* Keep the id seed so create still lands in the selected folder. */
  }
});
</script>
