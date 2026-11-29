<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage :store="fieldChangeStore">
    <FieldChangeFormView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router';
import { createModelStore } from '@/web/web/stores/registry';
import { ChoyPage } from '@/web';
import FieldChangeFormView from '../views/FieldChangeFormView.vue';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import type FieldChange from '@/audit/service/models/field_change';

defineOptions({ name: 'FieldChangePage' });

const route = useRoute();
const fieldChangeStore = createModelStore<typeof FieldChange>('audit.FieldChange', {
  storeId: `FieldChange_${route.fullPath}`,
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
