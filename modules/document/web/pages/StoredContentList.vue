<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="storedStore">
    <StoredContentListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import StoredContentListView from '../views/StoredContentListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type StoredContent from '@/document/service/models/stored_content';
import { ChoyPage } from '@/web';

defineOptions({ name: 'StoredContentListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/StoredContentList' });
const pageTitle = computed(() => _t('Stored Contents'));

const route = useRoute();
const storedStore = createModelStore<typeof StoredContent>('document.StoredContent', {
  storeId: `StoredContent_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
