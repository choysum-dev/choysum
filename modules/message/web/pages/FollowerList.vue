<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="followerStore">
    <FollowerListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import FollowerListView from '../views/FollowerListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Follower from '@/message/service/models/follower';
import { ChoyPage } from '@/web';

defineOptions({ name: 'FollowerListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/FollowerList' });
const pageTitle = computed(() => _t('Followers'));

const route = useRoute();
const followerStore = createModelStore<typeof Follower>('message.Follower', {
  storeId: `Follower_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
