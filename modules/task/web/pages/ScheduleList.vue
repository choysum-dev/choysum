<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="scheduleStore">
    <ScheduleListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import ScheduleListView from '../views/ScheduleListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Schedule from '@/task/service/models/schedule';
import { ChoyPage } from '@/web';

defineOptions({ name: 'ScheduleListPage' });

const { _t } = createTranslate('task', { scope: 'web/pages/ScheduleList' });
const pageTitle = computed(() => _t('Schedules'));

const route = useRoute();
const scheduleStore = createModelStore<typeof Schedule>('task.Schedule', {
  storeId: `Schedule_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
