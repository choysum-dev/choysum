<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="userRoleStore">
    <UserRoleFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import UserRoleFormView from '@/auth/web/views/UserRoleFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type UserRole from '@/auth/service/models/user_role';
import { ChoyPage } from '@/web';

const route = useRoute();
const userRoleStore = createModelStore<typeof UserRole>('auth.UserRole', {
  storeId: `UserRole_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
