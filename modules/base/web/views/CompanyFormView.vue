<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{ create: companyActions.create, edit: companyActions.edit, copy: companyActions.copy, delete: companyActions.delete }"
    v-on="$attrs"
  >
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="company-form-identity">
        <ChoyFormSheetHeader :emphasize-title="false">
          <template #title>
            <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
              <div class="w-[112px] shrink-0" data-testid="company-form-logo">
                <ChoyImageField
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
              <div class="min-w-0 w-full max-w-md flex-1">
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
          <ChoyCol :span="3">
            <ChoyManyToOneField
              :store="store"
              prop="AddressId"
              :search-view="AddressListView"
              :search-view-title="_t('Select Address')"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="company-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Company from '@/base/service/models/company';
import CompanyListView from './CompanyListView.vue';
import CurrencyListView from './CurrencyListView.vue';
import LanguageListView from './LanguageListView.vue';
import CountryListView from './CountryListView.vue';
import AddressListView from './AddressListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { companyActions } from './company_actions';
import {
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyImageField,
  ChoyManyToOneField,
  ChoySection,
  ChoySelectionField,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';

defineOptions({ name: 'CompanyFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CompanyFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);

const props = defineProps<{
    store?: ModelStore<Company>;
    recordId?: string;
    initialValues?: Partial<Company>;
    viewMode?: ViewMode;
}>();

const store = resolvePageStore(props.store, 'CompanyFormView');
const { recordId, viewMode } = props;
const { initialValues } = props;
</script>
