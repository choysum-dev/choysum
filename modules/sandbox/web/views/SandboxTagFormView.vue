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
      <div data-testid="sandbox-tag-form-identity">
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
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="IsActive" widget="switch" />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="sandbox-tag-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import type SandboxTag from '@/sandbox/service/models/sandbox_tag';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { sandboxTagActions } from './sandbox_tag_actions';

defineOptions({ name: 'SandboxTagFormView', inheritAttrs: true });

const props = defineProps<{
    store?: ModelStore<SandboxTag>;
    recordId?: string;
    initialValues?: Partial<SandboxTag>;
    viewMode?: ViewMode;
}>();

const tagActions = sandboxTagActions;
const store = resolvePageStore(props.store, 'SandboxTagFormView');
const { recordId, initialValues, viewMode } = props;
</script>
