<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="ledgerStore">
    <AttachmentMutationLedgerListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import AttachmentMutationLedgerListView from '../views/AttachmentMutationLedgerListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type AttachmentMutationLedger from '@/document/service/models/attachment_mutation_ledger';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AttachmentMutationLedgerListPage' });

const { _t } = createTranslate('document', { scope: 'web/pages/AttachmentMutationLedgerList' });
const pageTitle = _t('Mutation Ledgers');

const route = useRoute();
const ledgerStore = createModelStore<typeof AttachmentMutationLedger>('document.AttachmentMutationLedger', {
  storeId: `AttachmentMutationLedger_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
