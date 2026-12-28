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
    :action-ids="{ create: folderActions.create, delete: folderActions.delete }"
  >
    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyManyToOneField :store="store" prop="ParentId">
      <ChoyVarcharField :store="store" prop="ParentId.Name" :label="_t('Parent')" />
    </ChoyManyToOneField>
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
  </ChoyListView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Folder from '@/document/service/models/folder';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { folderActions, folderOpenDetailAction } from './folder_actions';

defineOptions({ name: 'FolderListView', inheritAttrs: true });

const { _t } = createTranslate('document', { scope: 'web/views/FolderListView' });
const props = defineProps<{ store?: ModelStore<Folder> }>();
const store = resolvePageStore(props.store, 'FolderListView');
const { listRef, expose } = useListViewExpose<Folder>();
defineExpose(expose);
const { canAction } = usePermission();

function canOpenDetail() {
  return canAction(folderOpenDetailAction);
}
</script>
