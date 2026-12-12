<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="channelStore">
    <ChannelFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import ChannelFormView from '../views/ChannelFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Channel from '@/message/service/models/channel';
import { ChoyPage } from '@/web';

defineOptions({ name: 'ChannelPage' });

const route = useRoute();
const channelStore = createModelStore<typeof Channel>('message.Channel', {
  storeId: `Channel_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
