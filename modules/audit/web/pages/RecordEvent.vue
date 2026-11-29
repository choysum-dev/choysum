<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="recordEventStore">
    <RecordEventFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import RecordEventFormView from '../views/RecordEventFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type RecordEvent from '@/audit/service/models/record_event';

defineOptions({ name: 'RecordEventPage' });

const route = useRoute();
const recordEventStore = createModelStore<typeof RecordEvent>('audit.RecordEvent', {
  storeId: `RecordEvent_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
