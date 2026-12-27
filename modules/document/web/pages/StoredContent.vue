<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="storedStore">
    <StoredContentFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import StoredContentFormView from '../views/StoredContentFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type StoredContent from '@/document/service/models/stored_content';

defineOptions({ name: 'StoredContentPage' });

const route = useRoute();
const storedStore = createModelStore<typeof StoredContent>('document.StoredContent', {
  storeId: `StoredContent_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
