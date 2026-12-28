<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="attachmentStore">
    <AttachmentFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import AttachmentFormView from '../views/AttachmentFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Attachment from '@/document/service/models/attachment';

defineOptions({ name: 'AttachmentRecordPage' });

const route = useRoute();
const attachmentStore = createModelStore<typeof Attachment>('document.Attachment', {
  storeId: `Attachment_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
