<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="sequenceIdempotencyStore"
    :action-export="true"
  >
    <SequenceIdempotencyListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import SequenceIdempotencyListView from '../views/SequenceIdempotencyListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type SequenceIdempotency from '@/base/service/models/sequence_idempotency';
import { ChoyPage } from '@/web';

defineOptions({ name: 'SequenceIdempotencyListPage' });

const { _t } = createTranslate('base', { scope: 'web/pages/SequenceIdempotencyList' });
const pageTitle = computed(() => _t('Issued Numbers'));

const sequenceIdempotencyStore = createModelStore<typeof SequenceIdempotency>('base.SequenceIdempotency', {
  storeId: 'SequenceIdempotency_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
