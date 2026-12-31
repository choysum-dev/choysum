<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="categoryStore">
    <SandboxCategoryListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import SandboxCategoryListView from '../views/SandboxCategoryListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type SandboxCategory from '@/sandbox/service/models/sandbox_category';
import { ChoyPage } from '@/web';

defineOptions({ name: 'SandboxCategoryListPage' });

const { _t } = createTranslate('sandbox', { scope: 'web/pages/SandboxCategoryList' });
const pageTitle = computed(() => _t('Categories'));

const categoryStore = createModelStore<typeof SandboxCategory>('sandbox.SandboxCategory', {
  storeId: 'SandboxCategory_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
