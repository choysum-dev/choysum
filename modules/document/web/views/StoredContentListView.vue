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
    <ChoySelectionField prop="Provider" :store="store" />
    <ChoyManyToOneIdField prop="CompanyId" :store="store" />
    <ChoyDatetimeField prop="CreatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type StoredContent from '@/document/service/models/stored_content';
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
import { storedContentOpenDetailAction } from './stored_content_actions';

defineOptions({ name: 'StoredContentListView', inheritAttrs: true });

const props = defineProps<{ store?: ModelStore<StoredContent> }>();
const store = resolvePageStore(props.store, 'StoredContentListView');
const { listRef, expose } = useListViewExpose<StoredContent>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(storedContentOpenDetailAction);
}
</script>
