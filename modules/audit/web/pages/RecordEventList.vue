<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="recordEventStore">
    <RecordEventListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import RecordEventListView from '../views/RecordEventListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type RecordEvent from '@/audit/service/models/record_event';
import { ChoyPage } from '@/web';
import { applyRecordEventListDefaultOrder } from './recordEventListOrder';

defineOptions({ name: 'RecordEventListPage' });

const { _t } = createTranslate('audit', { scope: 'web/pages/RecordEventList' });
const pageTitle = computed(() => _t('Record Events'));

const route = useRoute();
const recordEventStore = createModelStore<typeof RecordEvent>('audit.RecordEvent', {
  storeId: `RecordEvent_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
applyRecordEventListDefaultOrder(recordEventStore);
</script>
