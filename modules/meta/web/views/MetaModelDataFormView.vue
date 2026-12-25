<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <!--
    Display-only Form for meta.MetaModelData. Full external id key is Module.Name.
    view-mode is hard-pinned to display; omitting mutating action-ids hides
    Edit/Create/Copy/Delete. Host loaders own the write path.
  -->
  <ChoyFormView
    v-bind="{ store, recordId: props.recordId }"
    view-mode="display"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="meta-model-data-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="meta-model-data-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyVarcharField
              :store="store"
              prop="Module"
              :label="_t('Module')"
              :help="_t('Full key is Module.Name (first dot splits module vs name).')"
            />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Name" :label="_t('Name')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="Application" :label="_t('Application')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="ModelName" :label="_t('Model Name')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyManyToOneField :store="store" prop="ModelId" :label="_t('Model')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyVarcharField :store="store" prop="ResId" :label="_t('Resource Id')" />
          </ChoyCol>
          <ChoyCol :span="6">
            <ChoyBooleanField
              :store="store"
              prop="NoUpdate"
              :label="_t('No Update')"
              widget="switch"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="meta-model-data-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import type { ModelStore } from '@/web/web/stores/modelStore';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createTranslate } from '@/web/web/i18n';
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
} from '@/web';

defineOptions({ name: 'MetaModelDataFormView', inheritAttrs: true });
const { _t } = createTranslate('meta', { scope: 'web/views/MetaModelDataFormView' });

const props = defineProps<{ store?: ModelStore<any>; recordId?: string; }>();

const store = resolvePageStore(props.store, 'MetaModelDataFormView');
</script>
