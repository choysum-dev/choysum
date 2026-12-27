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
    :can-open-detail="canOpenDetail"
  >
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="DisplayName" :store="store" />
    <ChoySelectionField prop="Direction" :store="store" />
    <ChoySelectionField prop="Profile" :store="store" />
    <ChoyVarcharField prop="TargetModel" :store="store" />
    <ChoyManyToOneField prop="JobId" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
    <ChoyIntField prop="ProgressDone" :store="store" />
    <ChoyIntField prop="ProgressTotal" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type DataTransferJob from '@/task/service/models/data_transfer_job';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyIntField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { dataTransferJobOpenDetailAction } from './data_transfer_job_actions';

defineOptions({ name: 'DataTransferJobListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<DataTransferJob> }>();
const store = resolvePageStore(props.store, 'DataTransferJobListView');
const { listRef, expose } = useListViewExpose<DataTransferJob>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(dataTransferJobOpenDetailAction);
}
</script>
