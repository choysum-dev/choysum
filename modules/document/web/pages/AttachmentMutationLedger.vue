<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="ledgerStore">
    <AttachmentMutationLedgerFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import AttachmentMutationLedgerFormView from '../views/AttachmentMutationLedgerFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type AttachmentMutationLedger from '@/document/service/models/attachment_mutation_ledger';

defineOptions({ name: 'AttachmentMutationLedgerPage' });

const route = useRoute();
const ledgerStore = createModelStore<typeof AttachmentMutationLedger>('document.AttachmentMutationLedger', {
  storeId: `AttachmentMutationLedger_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
