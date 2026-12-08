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
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyReferenceField prop="ResId" model-prop="Model" :store="store" />
    <ChoySelectionField prop="Type" :store="store" />
    <ChoyVarcharField prop="FieldName" :store="store" />
    <ChoyManyToOneIdField prop="ActorId" :store="store" :empty-display="systemActorLabel" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RecordEvent from '@/audit/service/models/record_event';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyDatetimeField,
  ChoyReferenceField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { recordEventOpenDetailAction } from './record_event_actions';

defineOptions({ name: 'RecordEventListView', inheritAttrs: true });
const { _t } = createTranslate('audit', { scope: 'web/views/RecordEventListView' });
const systemActorLabel = computed(() => _t('System'));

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
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(recordEventOpenDetailAction);
}

const { listRef, expose } = useListViewExpose<RecordEvent>();
defineExpose(expose);
</script>
