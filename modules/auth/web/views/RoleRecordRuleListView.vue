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
    :action-ids="{ create: recordRuleActions.create, delete: recordRuleActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="RoleId.Name" :store="store" />
    <ChoySelectionField prop="Kind" :store="store" />
    <ChoyManyToOneIdField prop="MetaApplicationId" :store="store" :empty-display="_t('Global')" />
    <ChoyManyToOneIdField prop="MetaModelId" :store="store" :empty-display="_t('Global')" />
    <ChoyBooleanField prop="PermRead" :store="store" />
    <ChoyBooleanField prop="PermWrite" :store="store" />
    <ChoyBooleanField prop="PermCreate" :store="store" />
    <ChoyBooleanField prop="PermDelete" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleRecordRule from '@/auth/service/models/role_record_rule';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { recordRuleActions } from './role_record_rule_actions';

defineOptions({ name: 'RoleRecordRuleListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleRecordRuleListView' });


const props = defineProps<{ store?: ModelStore<RoleRecordRule> }>();

const store = resolvePageStore(props.store, 'RoleRecordRuleListView');

/**
 * Open the clicked record-rule row in detail view.
 */

const { listRef, expose } = useListViewExpose<RoleRecordRule>();
defineExpose(expose);
</script>
