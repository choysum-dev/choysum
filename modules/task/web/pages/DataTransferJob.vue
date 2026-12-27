<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="transferStore">
    <DataTransferJobFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import DataTransferJobFormView from '../views/DataTransferJobFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type DataTransferJob from '@/task/service/models/data_transfer_job';

defineOptions({ name: 'DataTransferJobPage' });

const route = useRoute();
const transferStore = createModelStore<typeof DataTransferJob>('task.DataTransferJob', {
  storeId: `DataTransferJob_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
