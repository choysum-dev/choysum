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
    <ChoySelectionField prop="Type" :store="store" />
    <ChoyReferenceField prop="ResId" model-prop="Model" :store="store" />
    <ChoyVarcharField prop="FieldName" :store="store" />
    <ChoyManyToOneIdField prop="ActorId" :store="store" :empty-display="systemActorLabel" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, watch } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RecordEvent from '@/audit/service/models/record_event';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { createTranslate } from '@/web/web/i18n';
import { registerFieldPath, unregisterFieldPath } from '@/web/web/query/utils/registry/field';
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

/** Keep DisplayName in Search so open-detail can arm tip/title without a visible column. */
let registeredDisplayNameStoreId = '';
function syncDisplayNameCompanion() {
  const nextStoreId = String((store as { storeId?: string } | undefined)?.storeId || '').trim();
  if (registeredDisplayNameStoreId && registeredDisplayNameStoreId !== nextStoreId) {
    unregisterFieldPath(registeredDisplayNameStoreId, 'DisplayName');
    registeredDisplayNameStoreId = '';
  }
  if (!nextStoreId || registeredDisplayNameStoreId === nextStoreId) return;
  registerFieldPath(nextStoreId, 'DisplayName', { companion: true });
  registeredDisplayNameStoreId = nextStoreId;
}
syncDisplayNameCompanion();
watch(
  () => (store as { storeId?: string } | undefined)?.storeId,
  () => {
    syncDisplayNameCompanion();
  }
);
onBeforeUnmount(() => {
  if (registeredDisplayNameStoreId) {
    unregisterFieldPath(registeredDisplayNameStoreId, 'DisplayName');
    registeredDisplayNameStoreId = '';
  }
});

const { listRef, expose } = useListViewExpose<RecordEvent>();
defineExpose(expose);
</script>
