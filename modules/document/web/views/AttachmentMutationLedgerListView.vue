<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :can-open-detail="canOpenDetail"
  >
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField prop="DisplayName" :store="store" />
    <ChoySelectionField prop="Action" :store="store" />
    <ChoyVarcharField prop="MutationId" :store="store" />
    <ChoySelectionField prop="Status" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentMutationLedger from '@/document/service/models/attachment_mutation_ledger';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { attachmentMutationLedgerOpenDetailAction } from './attachment_mutation_ledger_actions';

defineOptions({ name: 'AttachmentMutationLedgerListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<AttachmentMutationLedger> }>();
const store = resolvePageStore(props.store, 'AttachmentMutationLedgerListView');
const { listRef, expose } = useListViewExpose<AttachmentMutationLedger>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(attachmentMutationLedgerOpenDetailAction);
}
</script>
