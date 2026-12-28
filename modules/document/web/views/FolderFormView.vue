<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: folderActions.create,
      edit: folderActions.edit,
      copy: folderActions.copy,
      delete: folderActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="folder-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyManyToOneField :store="store" prop="ParentId" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="folder-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Folder from '@/document/service/models/folder';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { folderActions } from './folder_actions';

defineOptions({ name: 'FolderFormView', inheritAttrs: true });

const props = defineProps<{
  store?: ModelStore<Folder>;
  recordId?: string;
  initialValues?: Partial<Folder>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'FolderFormView');
const { recordId, initialValues, viewMode } = props;
</script>
