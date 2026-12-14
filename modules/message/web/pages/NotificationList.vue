<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle">
    <NotificationListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import NotificationListView from '../views/NotificationListView.vue';
import { createTranslate } from '@/web/web/i18n';
import { ChoyPage } from '@/web';

defineOptions({ name: 'NotificationListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/NotificationList' });
const pageTitle = _t('Notifications');
</script>
