<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: uomCategoryActions.create, edit: uomCategoryActions.edit, copy: uomCategoryActions.copy, delete: uomCategoryActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ viewMode: mode }">
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="uom-category-form-identity">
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
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection v-if="mode && mode !== 'create'">
        <ChoyOneToManyField :store="store" prop="Units" data-testid="uom-category-form-units">
          <ChoyVarcharField :store="store" prop="Units.Name" />
          <ChoyVarcharField :store="store" prop="Units.Symbol" />
          <ChoyBooleanField :store="store" prop="Units.IsReference" />
          <ChoyDecimalField :store="store" prop="Units.Factor" />
        </ChoyOneToManyField>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="uom-category-form-audit-tab" />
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
import type UoMCategory from '@/base/service/models/uom_category';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyOneToManyField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { uomCategoryActions } from './uom_category_actions';

defineOptions({ name: 'UoMCategoryFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/UoMCategoryFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{
    store?: ModelStore<UoMCategory>;
    recordId?: string;
    viewMode?: ViewMode;
  }>(),
  {},
);
const store = resolvePageStore(props.store, 'UoMCategoryFormView');
const { recordId, viewMode } = props;
</script>
