<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="addressStore"
    :action-import="true"
    :action-export="true"
  >
    <AddressListView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import AddressListView from '../views/AddressListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type Address from '@/base/service/models/address';
import { ChoyPage } from '@/web';

defineOptions({ name: 'AddressListPage' });

const { _t } = createTranslate('base', { scope: 'web/pages/AddressList' });
const pageTitle = computed(() => _t('Addresses'));

const addressStore = createModelStore<typeof Address>('base.Address', {
  storeId: 'Address_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
