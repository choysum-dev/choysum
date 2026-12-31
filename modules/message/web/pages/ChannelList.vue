<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="channelStore">
    <ChannelListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import ChannelListView from '../views/ChannelListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Channel from '@/message/service/models/channel';
import { ChoyPage } from '@/web';
import { applyCreatedAtDescListOrder } from './createdAtListOrder';

defineOptions({ name: 'ChannelListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/ChannelList' });
const pageTitle = computed(() => _t('Channels'));

const route = useRoute();
const channelStore = createModelStore<typeof Channel>('message.Channel', {
  storeId: `Channel_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
applyCreatedAtDescListOrder(channelStore);
</script>
