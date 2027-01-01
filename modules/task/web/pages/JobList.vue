<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="jobStore">
    <JobListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import JobListView from '../views/JobListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Job from '@/task/service/models/job';
import { ChoyPage } from '@/web';

defineOptions({ name: 'JobListPage' });

const { _t } = createTranslate('task', { scope: 'web/pages/JobList' });
const pageTitle = computed(() => _t('Jobs'));

const route = useRoute();
const jobStore = createModelStore<typeof Job>('task.Job', {
  storeId: `Job_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
