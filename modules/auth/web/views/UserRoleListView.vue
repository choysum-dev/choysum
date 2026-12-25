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
    :action-ids="{ create: userRoleActions.create, delete: userRoleActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />
    <ChoyManyToOneField prop="UserId" :store="store" />
    <ChoyManyToOneField prop="RoleId" :store="store" />
    <ChoyManyToOneIdField prop="GrantCompanyId" :store="store" :empty-display="_t('All companies')" />
    <ChoyBooleanField prop="GrantAllCompanies" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UserRole from '@/auth/service/models/user_role';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoyTableColumn,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { userRoleActions } from './user_role_actions';

defineOptions({ name: 'UserRoleListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/UserRoleListView' });

const props = defineProps<{ store?: ModelStore<UserRole> }>();

const store = resolvePageStore(props.store, 'UserRoleListView');

const { listRef, expose } = useListViewExpose<UserRole>();
defineExpose(expose);
</script>
