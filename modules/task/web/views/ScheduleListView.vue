<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :action-ids="{ create: scheduleActions.create, delete: scheduleActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="Name" :store="store" />
    <ChoyBooleanField prop="Active" :store="store" />
    <ChoyVarcharField prop="TargetApp" :store="store" />
    <ChoyVarcharField prop="FullMethod" :store="store" />
    <ChoyVarcharField prop="CronExpr" :store="store" />
    <ChoySelectionField prop="Timezone" :store="store" />
    <ChoyDatetimeField prop="NextRunAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Schedule from '@/task/service/models/schedule';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { scheduleActions } from './schedule_actions';

defineOptions({ name: 'ScheduleListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Schedule> }>();
const store = resolvePageStore(props.store, 'ScheduleListView');
const { listRef, expose } = useListViewExpose<Schedule>();
defineExpose(expose);
</script>
