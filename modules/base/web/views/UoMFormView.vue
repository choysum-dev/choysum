<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: uomActions.create, edit: uomActions.edit, copy: uomActions.copy, delete: uomActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData }">
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="uom-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="Name"
              :rules="requiredRules"
              hide-label
              hide-help
              :show-word-limit="false"
              fit-width
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Symbol" /></ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="CategoryId" :search-view="UoMCategoryListView" :search-view-title="_t('Select Category')" />
          </ChoyCol>
          <ChoyCol :span="3"><ChoyBooleanField :store="store" prop="IsReference" /></ChoyCol>
          <ChoyCol :span="3"><ChoyDecimalField :store="store" prop="Factor" /></ChoyCol>
          <ChoyCol :span="3"><ChoyDecimalField :store="store" prop="Rounding" /></ChoyCol>
        </ChoyGrid>
        <UoMFactorPreview :form-data="formData" />
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="uom-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type UoM from '@/base/service/models/uom';
import UoMCategoryListView from './UoMCategoryListView.vue';
import UoMFactorPreview from './UoMFactorPreview.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { uomActions } from './uom_actions';

defineOptions({ name: 'UoMFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/UoMFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<UoM>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'UoMFormView');
const { recordId, viewMode } = props;
</script>
