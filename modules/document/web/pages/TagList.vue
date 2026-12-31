<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="tagStore">
    <TagListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import TagListView from '../views/TagListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Tag from '@/document/service/models/tag';
import { ChoyPage } from '@/web';

defineOptions({ name: 'TagListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/TagList' });
const pageTitle = computed(() => _t('Tags'));

const tagStore = createModelStore<typeof Tag>('document.Tag', {
  storeId: 'Tag_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
