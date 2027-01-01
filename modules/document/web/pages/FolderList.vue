<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="folderStore">
    <FolderListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import FolderListView from '../views/FolderListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Folder from '@/document/service/models/folder';
import { ChoyPage } from '@/web';

defineOptions({ name: 'FolderListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/FolderList' });
const pageTitle = computed(() => _t('Folders'));

const folderStore = createModelStore<typeof Folder>('document.Folder', {
  storeId: 'Folder_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
