<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="tagStore">
    <SandboxTagListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import SandboxTagListView from '../views/SandboxTagListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type SandboxTag from '@/sandbox/service/models/sandbox_tag';
import { ChoyPage } from '@/web';

defineOptions({ name: 'SandboxTagListPage' });

const { _t } = createTranslate('sandbox', { scope: 'web/pages/SandboxTagList' });
const pageTitle = computed(() => _t('Tags'));

const tagStore = createModelStore<typeof SandboxTag>('sandbox.SandboxTag', {
  storeId: 'SandboxTag_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
