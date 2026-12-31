<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="companyStore"
    :action-import="true"
    :action-export="true"
  >
    <CompanyListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import CompanyListView from '../views/CompanyListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Company from '@/base/service/models/company';
import { ChoyPage } from '@/web';

defineOptions({ name: 'CompanyListPage' });

const { _t } = createTranslate('base', { scope: 'web/pages/CompanyList' });
const pageTitle = computed(() => _t('Companies'));

const companyStore = createModelStore<typeof Company>('base.Company', {
  storeId: 'Company_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
