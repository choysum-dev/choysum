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
    :action-ids="{ create: fieldRuleActions.create, delete: fieldRuleActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="RoleId.Name" :store="store" />
    <ChoyManyToOneIdField prop="MetaApplicationId" :store="store" :empty-display="_t('Global')" />
    <ChoyManyToOneIdField prop="MetaModelId" :store="store" :empty-display="_t('Global')" />
    <ChoyManyToOneIdField prop="MetaFieldId" :store="store" :empty-display="_t('Global')" />
    <ChoySelectionField prop="LogicalModelName" :store="store" />
    <ChoySelectionField prop="PermRead" :store="store" />
    <ChoySelectionField prop="PermWrite" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type RoleFieldRule from '@/auth/service/models/role_field_rule';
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
import { fieldRuleActions } from './role_field_rule_actions';

defineOptions({ name: 'RoleFieldRuleListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/RoleFieldRuleListView' });


const props = defineProps<{ store?: ModelStore<RoleFieldRule> }>();

const store = resolvePageStore(props.store, 'RoleFieldRuleListView');

/**
 * Open the clicked field-rule row in detail view.
 */

const { listRef, expose } = useListViewExpose<RoleFieldRule>();
defineExpose(expose);
</script>
