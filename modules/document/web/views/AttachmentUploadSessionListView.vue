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
    <ChoyManyToOneIdField prop="IssuerUserId" :store="store" />
    <ChoyDatetimeField prop="ExpiresAt" mode="datetime" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type AttachmentUploadSession from '@/document/service/models/attachment_upload_session';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoySelectionField,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { attachmentUploadSessionOpenDetailAction } from './attachment_upload_session_actions';

defineOptions({ name: 'AttachmentUploadSessionListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<AttachmentUploadSession> }>();
const store = resolvePageStore(props.store, 'AttachmentUploadSessionListView');
const { listRef, expose } = useListViewExpose<AttachmentUploadSession>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(attachmentUploadSessionOpenDetailAction);
}
</script>
