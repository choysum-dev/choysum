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
    :show-header="showHeader"
    :has-action="hasAction"
    detail-path="/audit/record-events/:id"
    :can-open-detail="canOpenDetail"
  >
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyCharField prop="ResId" :store="store" />
    <ChoySelectionField prop="Type" :store="store" />
    <ChoyVarcharField prop="FieldName" :store="store" />
    <ChoyManyToOneRefField prop="ActorId" :store="store" />
    <ChoyManyToOneRefField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RecordEvent from '@/audit/service/models/record_event';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyCharField,
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneRefField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { recordEventOpenDetailAction } from './record_event_actions';

defineOptions({ name: 'RecordEventListView', inheritAttrs: true });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<RecordEvent>;
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  },
);

const store = resolvePageStore(props.store, 'RecordEventListView');
const { showHeader } = props;
const { hasAction } = usePermission();

function canOpenDetail() {
  return hasAction(recordEventOpenDetailAction);
}

const { listRef, expose } = useListViewExpose<RecordEvent>();
defineExpose(expose);
</script>
