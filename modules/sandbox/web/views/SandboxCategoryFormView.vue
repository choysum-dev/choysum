<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: categoryActions.create,
      edit: categoryActions.edit,
      copy: categoryActions.copy,
      delete: categoryActions.delete,
    }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="sandbox-category-form-identity">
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
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Code" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyManyToOneField
              :store="store"
              prop="ParentId"
              :searchView="SandboxCategoryListView"
              :search-view-title="_t('Select Parent')"
            >
              <ChoyVarcharField :store="store" prop="ParentId.Name" />
            </ChoyManyToOneField>
          </ChoyCol>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="sandbox-category-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxCategory from '@/sandbox/service/models/sandbox_category';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { createTranslate } from '@/web/web/i18n';
import { categoryActions } from './sandbox_category_actions';
import SandboxCategoryListView from './SandboxCategoryListView.vue';

defineOptions({ name: 'SandboxCategoryFormView', inheritAttrs: true });

const { _t } = createTranslate('sandbox', { scope: 'web/views/SandboxCategoryFormView' });

const props = defineProps<{
  store?: ModelStore<SandboxCategory>;
  recordId?: string;
  initialValues?: Partial<SandboxCategory>;
  viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'SandboxCategoryFormView');
const { recordId, initialValues, viewMode } = props;
</script>
