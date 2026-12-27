<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: tagActions.create,
      edit: tagActions.edit,
      copy: tagActions.copy,
      delete: tagActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="tag-form-identity">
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
            <ChoyManyToOneIdField :store="store" prop="CompanyId" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="tag-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Tag from '@/document/service/models/tag';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneIdField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { tagActions } from './tag_actions';

defineOptions({ name: 'TagFormView', inheritAttrs: true });

const props = defineProps<{
  store?: ModelStore<Tag>;
  recordId?: string;
  initialValues?: Partial<Tag>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'TagFormView');
const { recordId, initialValues, viewMode } = props;
</script>
