<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :title="pageTitle" :store="fieldChangeStore">
    <FieldChangeListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import FieldChangeListView from '../views/FieldChangeListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type FieldChange from '@/audit/service/models/field_change';
import { ChoyPage } from '@/web';

defineOptions({ name: 'FieldChangeListPage' });

const { _t } = createTranslate('audit', { scope: 'web/pages/FieldChangeList' });
const pageTitle = _t('Field Changes');

const route = useRoute();
const fieldChangeStore = createModelStore<typeof FieldChange>('audit.FieldChange', {
  storeId: `FieldChange_List_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
const queryState = fieldChangeStore.state?.queryState;
if (queryState) {
  queryState.orderBy = [{ field: 'At', direction: 'desc' }];
}
</script>
