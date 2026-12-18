<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="UserSearchView"
    :action-ids="{ create: userActions.create, delete: userActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />

    <ChoyImageField
      v-if="isUserAvatarFieldVisible(collaborationCaps)"
      prop="Avatar"
      :store="store"
      empty-glyph="user"
      data-testid="user-list-avatar"
    />
    <ChoyVarcharField prop="Username" :store="store" />
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
    <ChoyVarcharField prop="Email" :store="store" />
    <ChoyVarcharField prop="Phone" :store="store" />
    <ChoyVarcharField prop="FullName" :store="store" />
    <ChoyBooleanField :store="store" prop="IsActive" widget="switch" data-testid="user-list-active" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type User from '@/auth/service/models/user/user';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyDatetimeField,
  ChoyImageField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import UserSearchView from './UserSearchView.vue';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from './user_avatar_visibility';
import { userActions } from './user_actions';

defineOptions({ name: 'UserListView', inheritAttrs: true });
const collaborationCaps = useReactiveCollaborationCaps();

const props = defineProps<{ store?: ModelStore<User> }>();

const store = resolvePageStore(props.store, 'UserListView');

/**
 * Open the clicked user record in detail view.
 */

const { listRef, expose } = useListViewExpose<User>();
defineExpose(expose);
</script>
