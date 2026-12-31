<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="categoryStore">
    <SandboxCategoryFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import SandboxCategoryFormView from '../views/SandboxCategoryFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type SandboxCategory from '@/sandbox/service/models/sandbox_category';

defineOptions({ name: 'SandboxCategoryPage' });

const route = useRoute();
const categoryStore = createModelStore<typeof SandboxCategory>('sandbox.SandboxCategory', {
  storeId: `SandboxCategory_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const initialValues: Partial<SandboxCategory> = {
  IsActive: true,
};
</script>
