<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="bindingStore">
    <AttachmentBindingListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import AttachmentBindingListView from '../views/AttachmentBindingListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type AttachmentBinding from '@/document/service/models/attachment_binding';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AttachmentBindingListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/AttachmentBindingList' });
const pageTitle = _t('Bindings');

const route = useRoute();
const bindingStore = createModelStore<typeof AttachmentBinding>('document.AttachmentBinding', {
  storeId: `AttachmentBinding_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
