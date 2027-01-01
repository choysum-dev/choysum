<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="formBind"
    title-prop="AccountName"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <ChoySection>
        <ChoyGrid :cols="12">
          <ChoyCol :span="6">
            <ChoyManyToOneField
              :store="store"
              prop="BankId"
              :rules="requiredRules"
              :search-view="BankListView"
              :search-view-title="_t('Select Bank')"
            />
          </ChoyCol>
          <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="AccountName" :rules="requiredRules" /></ChoyCol>
          <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="AccountNo" :rules="requiredRules" /></ChoyCol>
          <ChoyCol :span="6"><ChoyVarcharField :store="store" prop="AccountNoMasked" readonly /></ChoyCol>
          <ChoyCol :span="4"><ChoySelectionField :store="store" prop="AccountType" /></ChoyCol>
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="IBAN" /></ChoyCol>
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="RoutingCode" /></ChoyCol>
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="BranchName" /></ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField
              :store="store"
              prop="CurrencyId"
              :search-view="CurrencyListView"
              :search-view-title="_t('Select Currency')"
            />
          </ChoyCol>
          <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" widget="switch" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type CompanyBankAccount from '@/base/service/models/company_bank_account';
import BankListView from './BankListView.vue';
import CurrencyListView from './CurrencyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';

defineOptions({ name: 'CompanyBankAccountFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CompanyBankAccountFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = withDefaults(
  defineProps<{
    store?: ModelStore<CompanyBankAccount>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<CompanyBankAccount>;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<CompanyBankAccount>;
  }>(),
  { embedded: false },
);

const store = resolvePageStore(props.store, 'CompanyBankAccountFormView');
const formBind = computed(() => ({
  store,
  recordId: props.recordId,
  viewMode: props.viewMode,
  initialValues: props.initialValues,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
  showHeader: false,
  showActions: false,
  showMessages: false,
  resolveRecordIdFromRoute: false,
}));
</script>
