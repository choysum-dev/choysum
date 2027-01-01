<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="attachmentStore">
    <AttachmentListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import AttachmentListView from '../views/AttachmentListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Attachment from '@/document/service/models/attachment';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AttachmentListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/AttachmentList' });
const pageTitle = computed(() => _t('Attachments'));

const route = useRoute();
const attachmentStore = createModelStore<typeof Attachment>('document.Attachment', {
  storeId: `Attachment_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
