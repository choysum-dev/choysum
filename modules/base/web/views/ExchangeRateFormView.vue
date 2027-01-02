<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="formBind"
    title-prop="DisplayName"
    :action-ids="{ create: exchangeRateActions.create, edit: exchangeRateActions.edit, copy: exchangeRateActions.copy, delete: exchangeRateActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div v-if="!embedded" data-testid="exchange-rate-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <ChoyVarcharField
                v-if="mode !== 'create'"
                :store="store"
                prop="DisplayName"
                hide-label
                hide-help
                :show-word-limit="false"
                readonly
                data-testid="exchange-rate-form-display-name"
              />
              <ExchangeRateCreateTitle
                v-else
                :form-data="formData"
              />
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CurrencyId"
                :search-view="CurrencyListView"
                :search-view-title="_t('Select Currency')"
              />
            </ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="CompanyId"
                :search-view="CompanyListView"
                :search-view-title="_t('Select Company')"
              />
            </ChoyCol>
            <ChoyCol :span="4"><ChoyDateField :store="store" prop="Date" /></ChoyCol>
            <ChoyCol :span="4"><ChoyDecimalField :store="store" prop="Rate" :rules="requiredRules" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection v-if="!embedded">
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="exchange-rate-form-audit-tab" />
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
import type ExchangeRate from '@/base/service/models/exchange_rate';
import CurrencyListView from './CurrencyListView.vue';
import CompanyListView from './CompanyListView.vue';
import ExchangeRateCreateTitle from './ExchangeRateCreateTitle.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyDateField,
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
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import { exchangeRateActions } from './exchange_rate_actions';

defineOptions({ name: 'ExchangeRateFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/ExchangeRateFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{
    store?: ModelStore<ExchangeRate>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<ExchangeRate>;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<ExchangeRate>;
  }>(),
  { embedded: false },
);
const store = resolvePageStore(props.store, 'ExchangeRateFormView');
const formBind = computed(() => ({
  store,
  recordId: props.recordId,
  viewMode: props.viewMode,
  initialValues: props.initialValues,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
  showHeader: props.embedded ? false : undefined,
  showActions: props.embedded ? false : undefined,
  showMessages: props.embedded ? false : undefined,
  resolveRecordIdFromRoute: props.embedded ? false : undefined,
}));
</script>
