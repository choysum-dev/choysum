<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="subtypeStore">
    <MessageSubtypeFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import MessageSubtypeFormView from '../views/MessageSubtypeFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type MessageSubtype from '@/message/service/models/message_subtype';
import { ChoyPage } from '@/web';

defineOptions({ name: 'MessageSubtypePage' });

const route = useRoute();
const subtypeStore = createModelStore<typeof MessageSubtype>('message.MessageSubtype', {
  storeId: `MessageSubtype_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
