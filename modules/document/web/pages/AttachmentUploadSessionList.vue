<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="sessionStore">
    <AttachmentUploadSessionListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import AttachmentUploadSessionListView from '../views/AttachmentUploadSessionListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type AttachmentUploadSession from '@/document/service/models/attachment_upload_session';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AttachmentUploadSessionListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/AttachmentUploadSessionList' });
const pageTitle = _t('Upload Sessions');

const route = useRoute();
const sessionStore = createModelStore<typeof AttachmentUploadSession>('document.AttachmentUploadSession', {
  storeId: `AttachmentUploadSession_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
