<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="folderStore">
    <FolderFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import FolderFormView from '../views/FolderFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Folder from '@/document/service/models/folder';
import { useAuthStore } from '@/auth/web/stores/auth';

defineOptions({ name: 'FolderPage' });

const route = useRoute();
const authStore = useAuthStore();
const folderStore = createModelStore<typeof Folder>('document.Folder', {
  storeId: `Folder_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const identityMeta = ((authStore.identity as any)?.metadata ?? {}) as {
  activeCompanyId?: string;
};
const initialValues: Partial<Folder> = {
  CompanyId: String(identityMeta.activeCompanyId ?? '').trim() || undefined,
};
</script>
