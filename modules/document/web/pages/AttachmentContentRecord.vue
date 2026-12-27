<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="contentStore">
    <AttachmentContentFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import AttachmentContentFormView from '../views/AttachmentContentFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type AttachmentContent from '@/document/service/models/attachment_content';

defineOptions({ name: 'AttachmentContentRecordPage' });

const route = useRoute();
const contentStore = createModelStore<typeof AttachmentContent>('document.AttachmentContent', {
  storeId: `AttachmentContent_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
