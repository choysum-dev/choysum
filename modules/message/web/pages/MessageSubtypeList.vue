<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="subtypeStore">
    <MessageSubtypeListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import MessageSubtypeListView from '../views/MessageSubtypeListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type MessageSubtype from '@/message/service/models/message_subtype';
import { ChoyPage } from '@/web';

defineOptions({ name: 'MessageSubtypeListPage' });

const { _t } = createTranslate('message', { scope: 'web/pages/MessageSubtypeList' });
const pageTitle = computed(() => _t('Subtypes'));

const subtypeStore = createModelStore<typeof MessageSubtype>('message.MessageSubtype', {
  storeId: 'MessageSubtype_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
