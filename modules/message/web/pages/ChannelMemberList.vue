<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="channelMemberStore">
    <ChannelMemberListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import ChannelMemberListView from '../views/ChannelMemberListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type ChannelMember from '@/message/service/models/channel_member';
import { ChoyPage } from '@/web';
import { applyCreatedAtDescListOrder } from './createdAtListOrder';

defineOptions({ name: 'ChannelMemberListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/ChannelMemberList' });
const pageTitle = computed(() => _t('Channel Members'));

const route = useRoute();
const channelMemberStore = createModelStore<typeof ChannelMember>('message.ChannelMember', {
  storeId: `ChannelMember_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
applyCreatedAtDescListOrder(channelMemberStore);
</script>
