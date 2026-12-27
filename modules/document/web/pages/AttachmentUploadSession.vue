<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="sessionStore">
    <AttachmentUploadSessionFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import AttachmentUploadSessionFormView from '../views/AttachmentUploadSessionFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type AttachmentUploadSession from '@/document/service/models/attachment_upload_session';

defineOptions({ name: 'AttachmentUploadSessionPage' });

const route = useRoute();
const sessionStore = createModelStore<typeof AttachmentUploadSession>('document.AttachmentUploadSession', {
  storeId: `AttachmentUploadSession_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
