<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="documentStore">
    <DocumentFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import DocumentFormView from '../views/DocumentFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Document from '@/document/service/models/document';
import { useAuthStore } from '@/auth/web/stores/auth';

defineOptions({ name: 'DocumentRecordPage' });

const route = useRoute();
const authStore = useAuthStore();
const documentStore = createModelStore<typeof Document>('document.Document', {
  storeId: `Document_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const identityMeta = ((authStore.identity as any)?.metadata ?? {}) as {
  activeCompanyId?: string;
};
const initialValues: Partial<Document> = {
  CompanyId: String(identityMeta.activeCompanyId ?? '').trim() || undefined,
};
</script>
