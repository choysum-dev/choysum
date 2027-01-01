<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyPage
    :title="pageTitle"
    :store="recordStore"
    action-import
    action-export
    :action-import-upload-hint="importUploadHint"
  >
    <SandboxRecordKanbanView />
  </ChoyPage>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { ChoyPage } from '@/web';
import SandboxRecordKanbanView from '../views/SandboxRecordKanbanView.vue';
import { createModelStore } from '@/web/web/stores/registry';
import { useScopeManager } from '@/web/web/stores/storeScopeManager';
import { createTranslate } from '@/web/web/i18n';
import type SandboxRecord from '@/sandbox/service/models/sandbox_record';

defineOptions({ name: 'SandboxRecordKanbanPage' });

const { _t } = createTranslate('sandbox', { scope: 'web/pages/SandboxRecordKanban' });
const pageTitle = computed(() => _t('Sandbox Record Kanban'));
const importUploadHint = _t(
  'Upload a UTF-8 CSV with columns such as NameChar, Title, Code, State, IsActive, Sequence.',
);

const recordStore = createModelStore<typeof SandboxRecord>('sandbox.SandboxRecord', {
  storeId: 'SandboxRecord_ListKanban',
  scopeManager: useScopeManager().menuScopeManager,
});
</script>
