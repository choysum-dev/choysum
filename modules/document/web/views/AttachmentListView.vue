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
    <ChoyVarcharField prop="MimeType" :store="store" />
    <ChoyBigintField prop="SizeBytes" :store="store" />
    <ChoyVarcharField prop="OwnerModel" :store="store" />
    <ChoyVarcharField prop="FieldName" :store="store" />
    <ChoyManyToOneField prop="StoredContentId" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Attachment from '@/document/service/models/attachment';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyBigintField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { attachmentOpenDetailAction } from './attachment_actions';

defineOptions({ name: 'AttachmentListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<Attachment> }>();
const store = resolvePageStore(props.store, 'AttachmentListView');
const { listRef, expose } = useListViewExpose<Attachment>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(attachmentOpenDetailAction);
}
</script>
