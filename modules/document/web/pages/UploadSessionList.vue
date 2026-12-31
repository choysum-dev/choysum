<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="sessionStore">
    <UploadSessionListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import UploadSessionListView from '../views/UploadSessionListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type UploadSession from '@/document/service/models/upload_session';
import { ChoyPage } from '@/web';

defineOptions({ name: 'UploadSessionListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/UploadSessionList' });
const pageTitle = computed(() => _t('Upload Sessions'));

const route = useRoute();
const sessionStore = createModelStore<typeof UploadSession>('document.UploadSession', {
  storeId: `UploadSession_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
