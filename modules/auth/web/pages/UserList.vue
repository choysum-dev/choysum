<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="userStore"
    :action-import="canManageUsers"
    :action-export="canManageUsers"
  >
    <UserListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import UserListView from '@/auth/web/views/UserListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type User from '@/auth/service/models/user/user';
import { ChoyPage } from '@/web';
import { usePermission } from '@/auth/web/composables/usePermission';
import { userActions } from '@/auth/web/views/user_actions';

const { _t } = createTranslate('auth', { scope: 'web/pages/UserList' });
const pageTitle = computed(() => _t('Users'));
const { canAction } = usePermission();
const canManageUsers = computed(() => canAction(userActions.create));

const userStore = createModelStore<typeof User>('auth.User', {
  storeId: 'User_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
