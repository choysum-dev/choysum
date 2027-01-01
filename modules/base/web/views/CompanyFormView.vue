<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{ create: companyActions.create, edit: companyActions.edit, copy: companyActions.copy, delete: companyActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div data-testid="company-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <div class="flex flex-col gap-4 sm:flex-row sm:items-center">
                <div class="w-[112px] shrink-0" data-testid="company-form-logo">
                  <img
                    v-if="mode === 'display' && !hasLogo(formData)"
                    :src="defaultLogoUrl"
                    alt=""
                    class="h-[112px] w-[112px] rounded-xl object-cover"
                    data-testid="company-form-logo-default"
                  />
                  <ChoyImageField
                    v-else
                    :store="store"
                    prop="Logo"
                    :width="112"
                    :height="112"
                    fit="cover"
                    radius="xl"
                    :drag="false"
                    hide-label
                    hide-help
                  />
                </div>
                <div class="min-w-0 w-full flex-1">
                  <ChoyVarcharField
                    :store="store"
                    prop="Name"
                    :rules="requiredRules"
                    hide-label
                    hide-help
                    :show-word-limit="false"
                    fit-width
                  />
                </div>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="3">
              <ChoyVarcharField :store="store" prop="Code" :rules="requiredRules" />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoySelectionField
                :store="store"
                prop="Timezone"
                :rules="requiredRules"
                :placeholder="_t('Select a time zone')"
                :select-props="{ filterable: true, allowCreate: false }"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="CurrencyId"
                :rules="requiredRules"
                :search-view="CurrencyListView"
                :search-view-title="_t('Select Currency')"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="ParentId"
                :search-view="CompanyListView"
                :search-view-title="_t('Select Parent Company')"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyBooleanField :store="store" prop="IsActive" />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="LanguageId"
                :search-view="LanguageListView"
                :search-view-title="_t('Select Language')"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="CountryId"
                :search-view="CountryListView"
                :search-view-title="_t('Select Country')"
              />
            </ChoyCol>
            <ChoyCol :span="12">
              <ChoyManyToOneField
                :store="store"
                prop="AddressId"
                :search-view="AddressListView"
                :search-view-title="_t('Select Address')"
                :form-view="AddressInlineFormView"
                form-presentation="inline"
              />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Phone" /></ChoyCol>
            <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Email" /></ChoyCol>
            <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Website" /></ChoyCol>
            <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Vat" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs :default-value="mode === 'create' ? 'audit' : 'branches'">
            <ChoyTab
              v-if="mode !== 'create'"
              :label="_t('Branches')"
              value="branches"
              data-testid="company-form-branches-tab"
            >
              <ChoyOneToManyField
                :store="store"
                prop="ChildCompanies"
                hide-label
                :form-view="CompanyChildFormView"
                :default-record="childDefaultRecord"
                :create-dialog-title="_t('New Branch')"
                :edit-dialog-title="_t('Edit Branch')"
                :display-dialog-title="_t('Branch')"
              >
                <ChoyVarcharField :store="store" prop="ChildCompanies.Name" />
                <ChoyVarcharField :store="store" prop="ChildCompanies.Code" />
                <ChoyBooleanField :store="store" prop="ChildCompanies.IsActive" />
              </ChoyOneToManyField>
            </ChoyTab>
            <ChoyTab
              v-if="mode !== 'create'"
              :label="_t('Bank Accounts')"
              value="banks"
              data-testid="company-form-banks-tab"
            >
              <ChoyOneToManyField
                :store="store"
                prop="BankAccounts"
                hide-label
                :form-view="CompanyBankAccountFormView"
                :default-record="{ IsActive: true }"
                :create-dialog-title="_t('New Bank Account')"
                :edit-dialog-title="_t('Edit Bank Account')"
                :display-dialog-title="_t('Bank Account')"
              >
                <ChoyManyToOneField :store="store" prop="BankAccounts.BankId" />
                <ChoyVarcharField :store="store" prop="BankAccounts.AccountName" />
                <ChoyVarcharField :store="store" prop="BankAccounts.AccountNoMasked" />
                <ChoyBooleanField :store="store" prop="BankAccounts.IsActive" />
              </ChoyOneToManyField>
            </ChoyTab>
            <ChoyFormAuditTab :store="store" data-testid="company-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Company from '@/base/service/models/company';
import CompanyListView from './CompanyListView.vue';
import CurrencyListView from './CurrencyListView.vue';
import LanguageListView from './LanguageListView.vue';
import CountryListView from './CountryListView.vue';
import AddressListView from './AddressListView.vue';
import AddressInlineFormView from './AddressInlineFormView.vue';
import CompanyChildFormView from './CompanyChildFormView.vue';
import CompanyBankAccountFormView from './CompanyBankAccountFormView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { companyActions } from './company_actions';
import { resolveCompanyLogoUrl } from '@/web/web/utils/resolveCompanyLogoUrl';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'CompanyFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CompanyFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const defaultLogoUrl = resolveCompanyLogoUrl(null);

const props = defineProps<{
    store?: ModelStore<Company>;
    recordId?: string;
    initialValues?: Partial<Company>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'CompanyFormView');
const { recordId, viewMode } = props;
const { initialValues } = props;
const formViewRef = ref<{ getFormData?: () => Record<string, unknown> } | null>(null);

function childDefaultRecord() {
  const draft = formViewRef.value?.getFormData?.() || {};
  return {
    Timezone: draft.Timezone || 'UTC',
    CurrencyId: draft.CurrencyId,
    LanguageId: draft.LanguageId,
    CountryId: draft.CountryId,
    IsActive: true,
  };
}

function hasLogo(formData: Record<string, unknown> | undefined): boolean {
  const logo = formData?.Logo;
  if (logo == null || logo === '') return false;
  if (typeof logo === 'string') return !!logo.trim();
  return true;
}
</script>
