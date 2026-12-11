<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="channelMemberStore">
    <ChannelMemberFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import ChannelMemberFormView from '../views/ChannelMemberFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type ChannelMember from '@/message/service/models/channel_member';
import { ChoyPage } from '@/web';

defineOptions({ name: 'ChannelMemberPage' });

const route = useRoute();
const channelMemberStore = createModelStore<typeof ChannelMember>('message.ChannelMember', {
  storeId: `ChannelMember_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
