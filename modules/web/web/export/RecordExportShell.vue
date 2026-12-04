<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ExportPanel
    v-model="open"
    :model="model"
    :company-id="resolvedCompanyId"
    :ids="ids"
    :domain="domain"
    :default-fields="defaultFields"
  />
</template>

<script setup lang="ts">
import { computed } from 'vue';
import ExportPanel from './ExportPanel.vue';
import {
  useRecordExportScope,
  type RecordExportListRef
} from '@/web/web/composables/useRecordExportScope';

defineOptions({ name: 'RecordExportShell' });

const props = defineProps<{
  model: string;
  store: { storeId?: string; state?: { result?: { total?: number } } };
  /** Current list view instance (template ref value). */
  listRef?: RecordExportListRef;
  companyId?: string;
}>();

const open = defineModel<boolean>('open', { default: false });

/** Re-read storeId/state from props so defaults track the live page store. */
const scopeStore = {
  get storeId() {
    return props.store?.storeId;
  },
  get state() {
    return props.store?.state;
  },
};

const scope = useRecordExportScope({
  store: scopeStore,
  getListRef: () => props.listRef ?? null,
});

const resolvedCompanyId = computed(() => props.companyId?.trim() || scope.companyId.value);
const ids = scope.ids;
const domain = scope.domain;
const defaultFields = scope.defaultFields;
</script>
