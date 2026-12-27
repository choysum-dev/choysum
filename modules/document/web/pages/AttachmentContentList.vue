<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="contentStore">
    <AttachmentContentListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import AttachmentContentListView from '../views/AttachmentContentListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type AttachmentContent from '@/document/service/models/attachment_content';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AttachmentContentListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/AttachmentContentList' });
const pageTitle = _t('Attachment Contents');

const route = useRoute();
const contentStore = createModelStore<typeof AttachmentContent>('document.AttachmentContent', {
  storeId: `AttachmentContent_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
