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
    :action-ids="{ create: roleActions.create, delete: roleActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyVarcharField prop="Name" :store="store" />
    <ChoyVarcharField prop="Code" :store="store" />
    <ChoyVarcharField prop="Description" :store="store" />
    <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
    <!-- Built-in (IsSystem): read-only; column label comes from the field string. -->
    <ChoyBooleanField
      :store="store"
      prop="IsSystem"
      widget="checkbox"
      :readonly="true"
      data-testid="role-list-builtin"
    />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Role from '@/auth/service/models/role';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyBooleanField, ChoyDatetimeField, ChoyListView, ChoySearchView, ChoyTableColumn, ChoyVarcharField } from '@/web';
import { roleActions } from './role_actions';

defineOptions({ name: 'RoleListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Role> }>();

const store = resolvePageStore(props.store, 'RoleListView');

/**
 * Open the clicked role record in detail view.
 */

const { listRef, expose } = useListViewExpose<Role>();
defineExpose(expose);
</script>
