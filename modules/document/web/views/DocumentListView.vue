<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyListView
    ref="listRef"
    class="document-list-view"
    v-bind="$attrs"
    :store="store"
    :searchView="ChoySearchView"
    :forced-condition="forcedCondition"
    :can-open-detail="canOpenDetail"
    :action-ids="{ create: documentActions.create, delete: documentActions.delete }"
  >
    <template #nav>
      <ChoyModelTree
        ref="folderTreeRef"
        model="document.Folder"
        parent-field="ParentId"
        label-field="Name"
        :lazy="false"
        :default-expand-all="true"
        show-all
        :all-label="_t('All folders')"
        :aria-label="_t('Folders')"
        v-model:selected-key="selectedKey"
        @select="onSelect"
      />
    </template>

    <ChoyTableColumn type="selection" :vColumnProps="{ align: 'center' }" />
    <ChoyTableColumn type="index" :vColumnProps="{ align: 'end' }" />
    <ChoyVarcharField :store="store" prop="Name" />
    <ChoyManyToOneField :store="store" prop="FolderId">
      <ChoyVarcharField :store="store" prop="FolderId.Name" :label="_t('Folder')" />
    </ChoyManyToOneField>
    <ChoyManyToOneIdField :store="store" prop="CompanyId" />
    <ChoyDatetimeField prop="UpdatedAt" mode="datetime" :store="store" />
  </ChoyListView>
</template>

<script setup lang="ts">
import { ref } from 'vue';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Document from '@/document/service/models/document';
import { useListViewExpose } from '@/web/web/composables/useListView';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyDatetimeField,
  ChoyListView,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoyModelTree,
  ChoySearchView,
  ChoyTableColumn,
  ChoyVarcharField,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { documentActions, documentOpenDetailAction } from './document_actions';
import { useDocumentFolderNav } from '../composables/useDocumentFolderNav';

defineOptions({ name: 'DocumentListView', inheritAttrs: true });

const { _t } = createTranslate('document', { scope: 'web/views/DocumentListView' });
const props = defineProps<{ store?: ModelStore<Document> }>();
const store = resolvePageStore(props.store, 'DocumentListView');
const { listRef, expose } = useListViewExpose<Document>();
defineExpose(expose);
const { canAction } = usePermission();
const folderTreeRef = ref<{ collectSubtreeIds?: (id: string) => Promise<string[]>; hasKey?: (id: string) => Promise<boolean> } | null>(null);
const { selectedKey, forcedCondition, onSelect } = useDocumentFolderNav(folderTreeRef);

function canOpenDetail() {
  return canAction(documentOpenDetailAction);
}
</script>
