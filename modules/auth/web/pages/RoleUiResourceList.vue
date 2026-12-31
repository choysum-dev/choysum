<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="uiResourceGrantStore"
    :action-import="true"
    :action-export="true"
  >
    <RoleUiResourceListView selection-mode="multiple" />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import RoleUiResourceListView from '@/auth/web/views/RoleUiResourceListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type RoleUiResource from '@/auth/service/models/role_ui_resource';
import { ChoyPage } from '@/web';

const { _t } = createTranslate('auth', { scope: 'web/pages/RoleUiResourceList' });
const pageTitle = computed(() => _t('UI Resources'));

const uiResourceGrantStore = createModelStore<typeof RoleUiResource>('auth.RoleUiResource', {
  storeId: 'RoleUiResource_List',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
