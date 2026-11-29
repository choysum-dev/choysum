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
    detail-path="/audit/field-changes/:id"
    :can-open-detail="canOpenDetail"
  >
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyDatetimeField prop="At" mode="datetime" :store="store" />
    <ChoyVarcharField prop="Model" :store="store" />
    <ChoyCharField prop="ResId" :store="store" />
    <ChoyVarcharField prop="Field" :store="store" />
    <ChoyVarcharField prop="Kind" :store="store" />
    <ChoyCharField prop="ActorUid" :store="store" />
    <ChoyCharField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type FieldChange from '@/audit/service/models/field_change';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyCharField,
  ChoyDatetimeField,
  ChoyListView,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { fieldChangeOpenDetailAction } from './field_change_actions';

defineOptions({ name: 'FieldChangeListView', inheritAttrs: true });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<FieldChange>;
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  },
);

const store = resolvePageStore(props.store, 'FieldChangeListView');
const { showHeader } = props;
const { hasAction } = usePermission();

function canOpenDetail() {
  return hasAction(fieldChangeOpenDetailAction);
}

const { listRef, expose } = useListViewExpose<FieldChange>();
defineExpose(expose);
</script>
