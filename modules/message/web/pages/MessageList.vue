<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="messageStore">
    <MessageListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import MessageListView from '../views/MessageListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Message from '@/message/service/models/message';
import { ChoyPage } from '@/web';
import { applyCreatedAtDescListOrder } from './createdAtListOrder';

defineOptions({ name: 'MessageListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/MessageList' });
const pageTitle = computed(() => _t('Messages'));

const route = useRoute();
const messageStore = createModelStore<typeof Message>('message.Message', {
  storeId: `Message_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
applyCreatedAtDescListOrder(messageStore);
</script>
