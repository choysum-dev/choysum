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
    <ChoySelectionField prop="Status" :store="store" />
    <ChoyVarcharField prop="OwnerModel" :store="store" />
    <ChoyVarcharField prop="FieldName" :store="store" />
    <ChoyManyToOneField prop="AttachmentContentId" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentBinding from '@/document/service/models/attachment_binding';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { attachmentBindingOpenDetailAction } from './attachment_binding_actions';

defineOptions({ name: 'AttachmentBindingListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<AttachmentBinding> }>();
const store = resolvePageStore(props.store, 'AttachmentBindingListView');
const { listRef, expose } = useListViewExpose<AttachmentBinding>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(attachmentBindingOpenDetailAction);
}
</script>
