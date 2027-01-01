<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="cityStore"
    :action-import="true"
    :action-export="true"
  >
    <CityListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import CityListView from '../views/CityListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type City from '@/base/service/models/city';
import { ChoyPage } from '@/web';

defineOptions({ name: 'CityListPage' });

const { _t } = createTranslate('base', { scope: 'web/pages/CityList' });
const pageTitle = computed(() => _t('Cities'));

const cityStore = createModelStore<typeof City>('base.City', {
  storeId: 'City_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
