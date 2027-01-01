<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="userRoleStore"
    :action-import="true"
    :action-export="true"
  >
    <UserRoleListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import UserRoleListView from '@/auth/web/views/UserRoleListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type UserRole from '@/auth/service/models/user_role';
import { ChoyPage } from '@/web';

const { _t } = createTranslate('auth', { scope: 'web/pages/UserRoleList' });
const pageTitle = computed(() => _t('Role Grants'));

const userRoleStore = createModelStore<typeof UserRole>('auth.UserRole', {
  storeId: 'UserRole_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
