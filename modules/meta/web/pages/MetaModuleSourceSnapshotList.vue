<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage v-if="metaModuleSourceSnapshotStore" :title="pageTitle" :store="metaModuleSourceSnapshotStore">
    <MetaModuleSourceSnapshotListView :store="metaModuleSourceSnapshotStore" />
  </ChoyPage>
</template>

<script setup lang="ts">
import MetaModuleSourceSnapshotListView from '../views/MetaModuleSourceSnapshotListView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { ChoyPage } from '@/web';
import { useMetaModuleSourceSnapshotListPage } from './meta_module_source_snapshot_list_page';

defineOptions({ name: 'MetaModuleSourceSnapshotListPage' });

const { pageTitle, metaModuleSourceSnapshotStore } = useMetaModuleSourceSnapshotListPage({
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
