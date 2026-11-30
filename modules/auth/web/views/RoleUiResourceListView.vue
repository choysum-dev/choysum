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
    :action-ids="{ create: uiResourceGrantActions.create, delete: uiResourceGrantActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="RoleId.Name" :store="store" />
    <ChoySelectionField prop="Mode" :store="store" />
    <ChoyManyToOneRefField prop="MetaApplicationId" :store="store" />
    <ChoyManyToOneRefField prop="MetaUiResourceId" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleUiResource from '@/auth/service/models/role_ui_resource';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyDatetimeField, ChoyListView, ChoyManyToOneField, ChoySearchView, ChoySelectionField, ChoyTableColumn, ChoyVarcharField, ChoyManyToOneRefField} from '@/web';
import { uiResourceGrantActions } from './role_ui_resource_actions';

defineOptions({ name: 'RoleUiResourceListView', inheritAttrs: true });


const props = withDefaults(
  defineProps<{
    store?: ModelStore<RoleUiResource>;
    showHeader?: boolean;
  }>(),
  {
    showHeader: true,
  }
);

const store = resolvePageStore(props.store, 'RoleUiResourceListView');
const { showHeader } = props;

/**
 * Open the clicked UI-resource grant row in detail view.
 */

const { listRef, expose } = useListViewExpose<RoleUiResource>();
defineExpose(expose);
</script>
