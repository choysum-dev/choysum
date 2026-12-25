<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: currencyActions.create, edit: currencyActions.edit, copy: currencyActions.copy, delete: currencyActions.delete }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="currency-form-identity">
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
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" :rules="requiredRules" /></ChoyCol>
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Symbol" /></ChoyCol>
          <ChoyCol :span="4"><ChoyIntField :store="store" prop="DecimalDigits" /></ChoyCol>
          <ChoyCol :span="4"><ChoyDecimalField :store="store" prop="Rounding" /></ChoyCol>
          <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" widget="switch" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="currency-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { currencyActions } from './currency_actions';

defineOptions({ name: 'CurrencyFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CurrencyFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Currency>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'CurrencyFormView');
const { recordId, viewMode } = props;
</script>
