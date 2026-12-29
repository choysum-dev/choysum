<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="documentStore">
    <DocumentListView selection-mode="multiple" deleted />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import DocumentListView from '../views/DocumentListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate, getGlobalComposer } from '@/web/web/i18n';
import type Document from '@/document/service/models/document';
import { ChoyPage } from '@/web';

defineOptions({ name: 'DocumentTrashPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/DocumentTrash' });
const pageTitle = computed(() => {
  getGlobalComposer();
  return _t('Trash');
});

const documentStore = createModelStore<typeof Document>('document.Document', {
  storeId: 'Document_Trash',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
