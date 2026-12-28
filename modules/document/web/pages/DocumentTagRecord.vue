<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="tagStore">
    <TagFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import TagFormView from '../views/TagFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Tag from '@/document/service/models/tag';
import { useAuthStore } from '@/auth/web/stores/auth';

defineOptions({ name: 'DocumentTagPage' });

const route = useRoute();
const authStore = useAuthStore();
const tagStore = createModelStore<typeof Tag>('document.Tag', {
  storeId: `Tag_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const identityMeta = ((authStore.identity as any)?.metadata ?? {}) as {
  activeCompanyId?: string;
};
const initialValues: Partial<Tag> = {
  CompanyId: String(identityMeta.activeCompanyId ?? '').trim() || undefined,
};
</script>
