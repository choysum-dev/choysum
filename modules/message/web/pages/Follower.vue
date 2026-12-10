<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="followerStore">
    <FollowerFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import FollowerFormView from '../views/FollowerFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type Follower from '@/message/service/models/follower';
import { ChoyPage } from '@/web';

defineOptions({ name: 'FollowerPage' });

const route = useRoute();
const followerStore = createModelStore<typeof Follower>('message.Follower', {
  storeId: `Follower_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
