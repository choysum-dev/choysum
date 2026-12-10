<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="messageStore">
    <MessageFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import MessageFormView from '../views/MessageFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Message from '@/message/service/models/message';
import { ChoyPage } from '@/web';

defineOptions({ name: 'MessageRecordPage' });

const route = useRoute();
const messageStore = createModelStore<typeof Message>('message.Message', {
  storeId: `Message_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
