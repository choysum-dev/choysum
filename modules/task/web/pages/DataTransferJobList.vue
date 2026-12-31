<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="transferStore">
    <DataTransferJobListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import DataTransferJobListView from '../views/DataTransferJobListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type DataTransferJob from '@/task/service/models/data_transfer_job';
import { ChoyPage } from '@/web';

defineOptions({ name: 'DataTransferJobListPage' });

const { _t } = createTranslate('task', { scope: 'web/pages/DataTransferJobList' });
const pageTitle = computed(() => _t('Data Transfer Jobs'));

const route = useRoute();
const transferStore = createModelStore<typeof DataTransferJob>('task.DataTransferJob', {
  storeId: `DataTransferJob_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
