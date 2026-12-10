<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="notificationStore">
    <NotificationListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import NotificationListView from '../views/NotificationListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Notification from '@/message/service/models/notification';
import { ChoyPage } from '@/web';
import { applyCreatedAtDescListOrder } from './createdAtListOrder';

defineOptions({ name: 'NotificationListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/NotificationList' });
const pageTitle = _t('Notifications');

const route = useRoute();
const notificationStore = createModelStore<typeof Notification>('message.Notification', {
  storeId: `Notification_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
applyCreatedAtDescListOrder(notificationStore);
</script>
