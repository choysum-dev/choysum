<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage v-if="appSettingStore" :title="pageTitle" :store="appSettingStore">
    <AppSettingListView
      :key="application"
      :application="application"
      :store="appSettingStore"
      :view-switcher-options="viewSwitcherOptions"
    />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AppSettingListView from '@/web/web/views/AppSettingListView.vue';
import { useAppSettingListPage } from '@/web/web/pages/app_setting_list_page';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { ChoyPage } from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { sandboxAppSettingViewSwitcherOptions } from './sandbox_app_setting_list_switcher';

defineOptions({ name: 'SandboxAppSettingListPage' });

const { _t } = createTranslate('sandbox', { scope: 'web/pages/SandboxAppSettingList' });

const { application, pageTitle, appSettingStore } = useAppSettingListPage({
  route: useRoute(),
  scopeManager: useScopeManager().menuScopeManager,
});

const viewSwitcherOptions = computed(() =>
  sandboxAppSettingViewSwitcherOptions({
    settings: _t('Settings View'),
    list: _t('Parameters View'),
  }),
);
</script>
