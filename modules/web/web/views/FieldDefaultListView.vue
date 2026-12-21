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
    :create-to="createTo"
    :action-ids="actionIds"
    :detail-to="detailToForRow"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField
      :store="store"
      prop="Model"
      :label="_t('Model')"
    />
    <ChoyVarcharField
      :store="store"
      prop="Field"
      :label="_t('Field')"
    />
    <ChoyVarcharField
      :store="store"
      prop="UserId"
      :label="_t('User Id')"
    />
    <ChoyVarcharField
      :store="store"
      prop="CompanyId"
      :label="_t('Company Id')"
    />
    <ChoyJsonField
      :store="store"
      prop="Value"
      :label="_t('Value')"
    />
  </ChoyListView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyJsonField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { deriveModelOpActionId } from '@/web/web/components/view/resolveViewActionIds';

defineOptions({ name: 'FieldDefaultListView', inheritAttrs: true });
const { _t } = createTranslate('web', { scope: 'web/views/FieldDefaultListView' });

const props = defineProps<{
  store?: ModelStore<any>;
  application: string;
}>();

const application = computed(() => String(props.application || '').trim());
const actionIds = computed(() => ({
  create: deriveModelOpActionId(`${application.value}.FieldDefault`, 'create'),
  delete: deriveModelOpActionId(`${application.value}.FieldDefault`, 'delete'),
}));
const store = resolvePageStore(props.store, 'FieldDefaultListView');
const createTo = computed(() => {
  const app = application.value;
  return app ? `/web/field-defaults/${app}/new` : false;
});


function detailToForRow(row: Record<string, unknown>) {
  const id = String(row?.Id ?? '').trim();
  const app = application.value;
  if (!id || !app) return null;
  return `/web/field-defaults/${app}/${id}`;
}

const { listRef, expose } = useListViewExpose<any>();
defineExpose(expose);
</script>
