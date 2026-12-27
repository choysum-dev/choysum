<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="jobStore">
    <JobFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import JobFormView from '../views/JobFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Job from '@/task/service/models/job';

defineOptions({ name: 'JobPage' });

const route = useRoute();
const jobStore = createModelStore<typeof Job>('task.Job', {
  storeId: `Job_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const initialValues: Partial<Job> = {
  PayloadJson: {},
  MaxAttempts: 1,
  TimeoutMs: 0,
  RunAfter: new Date(),
};
</script>
