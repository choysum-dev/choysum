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
    :action-ids="{ create: uiResourceGrantActions.create, delete: uiResourceGrantActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="RoleId.Name" :store="store" />
    <ChoySelectionField prop="Mode" :store="store" />
    <ChoyManyToOneIdField prop="MetaApplicationId" :store="store" :empty-display="_t('Global')" />
    <ChoyManyToOneIdField prop="MetaUiResourceId" :store="store" :empty-display="_t('Global')" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleUiResource from '@/auth/service/models/role_ui_resource';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { uiResourceGrantActions } from './role_ui_resource_actions';

defineOptions({ name: 'RoleUiResourceListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleUiResourceListView' });


const props = defineProps<{ store?: ModelStore<RoleUiResource> }>();

const store = resolvePageStore(props.store, 'RoleUiResourceListView');

/**
 * Open the clicked UI-resource grant row in detail view.
 */

const { listRef, expose } = useListViewExpose<RoleUiResource>();
defineExpose(expose);
</script>
