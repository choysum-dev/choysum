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
    :action-ids="{ create: methodAccessActions.create, delete: methodAccessActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="RoleId.Name" :store="store" />
    <ChoySelectionField prop="Mode" :store="store" />
    <ChoyManyToOneIdField prop="MetaApplicationId" :store="store" :empty-display="_t('Global')" />
    <ChoyManyToOneIdField prop="MetaModelId" :store="store" :empty-display="_t('Global')" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleMethodAccess from '@/auth/service/models/role_method_access';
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
import { methodAccessActions } from './role_method_access_actions';

defineOptions({ name: 'RoleMethodAccessListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleMethodAccessListView' });


const props = defineProps<{ store?: ModelStore<RoleMethodAccess> }>();

const store = resolvePageStore(props.store, 'RoleMethodAccessListView');

/**
 * Open the clicked method-access row in detail view.
 */

const { listRef, expose } = useListViewExpose<RoleMethodAccess>();
defineExpose(expose);
</script>
