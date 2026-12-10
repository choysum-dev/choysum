<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="notificationStore">
    <NotificationFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import NotificationFormView from '../views/NotificationFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Notification from '@/message/service/models/notification';
import { ChoyPage } from '@/web';

defineOptions({ name: 'NotificationPage' });

const route = useRoute();
const notificationStore = createModelStore<typeof Notification>('message.Notification', {
  storeId: `Notification_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
