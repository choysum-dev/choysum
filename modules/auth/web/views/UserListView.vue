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
    :action-ids="{ create: userActions.create, delete: userActions.delete, restore: userActions.restore }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'right' }" />

    <ChoyImageField
      v-if="isUserAvatarFieldVisible(collaborationCaps)"
      prop="Avatar"
      :store="store"
      data-testid="user-list-avatar"
    />
    <ChoyVarcharField prop="Username" :store="store" />
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
    <ChoyVarcharField prop="Email" :store="store" />
    <ChoyVarcharField prop="Phone" :store="store" />
    <ChoyVarcharField prop="FullName" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type User from '@/auth/service/models/user/user';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyDatetimeField, ChoyImageField, ChoyListView, ChoyManyToOneField, ChoySearchView, ChoyTableColumn, ChoyVarcharField, ChoyManyToOneIdField} from '@/web';
import { useReactiveCollaborationCaps } from '@/web/web/platform/collaborationCaps';
import { isUserAvatarFieldVisible } from './user_avatar_visibility';
import { userActions } from './user_actions';


defineOptions({ name: 'UserListView', inheritAttrs: true });
const { _t } = createTranslate('auth', { scope: 'web/views/UserListView' });
const collaborationCaps = useReactiveCollaborationCaps();

const props = defineProps<{ store?: ModelStore<User> }>();

const store = resolvePageStore(props.store, 'UserListView');

/**
 * Open the clicked user record in detail view.
 */

const { listRef, expose } = useListViewExpose<User>();
defineExpose(expose);
</script>
