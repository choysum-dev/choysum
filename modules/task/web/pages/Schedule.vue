<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="scheduleStore">
    <ScheduleFormView :initial-values="initialValues" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import ScheduleFormView from '../views/ScheduleFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Schedule from '@/task/service/models/schedule';

defineOptions({ name: 'SchedulePage' });

const route = useRoute();
const scheduleStore = createModelStore<typeof Schedule>('task.Schedule', {
  storeId: `Schedule_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});

const initialValues: Partial<Schedule> = {
  IsActive: true,
  Timezone: 'UTC',
  CronExpr: '0 * * * *',
  TimeoutMs: 0,
  PayloadTemplateJson: {},
};
</script>
