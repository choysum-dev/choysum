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
    :action-ids="{ create: jobActions.create, delete: jobActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="DisplayName" :store="store" />
    <ChoySelectionField prop="Status" :store="store" />
    <ChoyVarcharField prop="TargetApp" :store="store" />
    <ChoyVarcharField prop="FullMethod" :store="store" />
    <ChoyDatetimeField prop="RunAfter" mode="datetime" :store="store" />
    <ChoyManyToOneIdField prop="SchedulerUserId" :store="store" />
    <ChoyManyToOneIdField prop="TriggeredByUserId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Job from '@/task/service/models/job';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { jobActions } from './job_actions';

defineOptions({ name: 'JobListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Job> }>();
const store = resolvePageStore(props.store, 'JobListView');
const { listRef, expose } = useListViewExpose<Job>();
defineExpose(expose);
</script>
