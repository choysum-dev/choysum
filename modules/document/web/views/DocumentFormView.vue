<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId: props.recordId, initialValues: props.initialValues, viewMode: props.viewMode }"
    title-prop="Name"
    :action-ids="{
      create: documentActions.create,
      edit: documentActions.edit,
      copy: documentActions.copy,
      delete: documentActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="document-form-identity">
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
            <ChoyManyToOneField :store="store" prop="FolderId" @value-click="onFolderValueClick" />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyBinaryField :store="store" prop="File" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyManyToManyTagsField
              :store="store"
              prop="Tags"
              :search-list="TagListView"
              :search-view-title="_t('Select Tags')"
              :tag-label-field="['Name', 'Id']"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="document-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
    <template #footer>
      <ChoyComments :store="store" prop="Comments" />
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { useRouter } from 'vue-router';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Document from '@/document/service/models/document';
import type { ValueClickPayload } from '@/web/web/components/field/manyToOneTypes';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
import {
  ChoyBinaryField,
  ChoyCol,
  ChoyComments,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToManyTagsField,
  ChoyManyToOneField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import TagListView from './TagListView.vue';
import { documentActions } from './document_actions';

defineOptions({ name: 'DocumentFormView', inheritAttrs: true });

const { _t } = createTranslate('document', { scope: 'web/views/DocumentFormView' });
const props = defineProps<{
  store?: ModelStore<Document>;
  recordId?: string;
  initialValues?: Partial<Document>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'DocumentFormView');
const router = useRouter();

function onFolderValueClick(payload: ValueClickPayload): void {
  payload.event?.stopPropagation?.();
  payload.event?.preventDefault?.();
  const id = String(payload.id || '').trim();
  if (!id) return;
  void router.push({ path: '/document/documents', query: { folder: id } });
}
</script>
