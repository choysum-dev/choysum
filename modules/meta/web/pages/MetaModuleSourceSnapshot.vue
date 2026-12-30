<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage v-if="metaModuleSourceSnapshotStore" :store="metaModuleSourceSnapshotStore">
    <MetaModuleSourceSnapshotFormView :store="metaModuleSourceSnapshotStore" />
  </ChoyPage>
</template>

<script setup lang="ts">
import MetaModuleSourceSnapshotFormView from '../views/MetaModuleSourceSnapshotFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { ChoyPage } from '@/web';
import { useMetaModuleSourceSnapshotDetailPage } from './meta_module_source_snapshot_detail_page';

defineOptions({ name: 'MetaModuleSourceSnapshotPage' });

const { metaModuleSourceSnapshotStore } = useMetaModuleSourceSnapshotDetailPage({
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
