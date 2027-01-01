<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: countryActions.create, edit: countryActions.edit, copy: countryActions.copy, delete: countryActions.delete }"
    v-on="$attrs"
    @change="onFormChange"
  >
    <template #default="{ formData }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div data-testid="country-form-identity">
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
            <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="PhonePrefix" /></ChoyCol>
            <ChoyCol :span="4">
              <ChoyManyToOneField
                :store="store"
                prop="DefaultCurrencyId"
                :search-view="CurrencyListView"
                :search-view-title="_t('Select Currency')"
              />
              <div
                v-if="inactiveDefaultCurrency(formData)"
                class="mt-1 text-sm text-muted-foreground"
                data-testid="country-form-inactive-currency"
              >
                {{ _t('This default currency is inactive. Saving the country will enable it.') }}
              </div>
            </ChoyCol>
            <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="ZipRequired" /></ChoyCol>
            <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="StateRequired" /></ChoyCol>
            <ChoyCol :span="4"><ChoyBooleanField :store="store" prop="IsActive" widget="switch" /></ChoyCol>
            <ChoyCol :span="12"><ChoyTextField :store="store" prop="AddressFormat" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="country-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Country from '@/base/service/models/country';
import CurrencyListView from './CurrencyListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { createModelStore } from '@/web/web/stores/registry';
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
  ChoyTextField,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { countryActions } from './country_actions';

defineOptions({ name: 'CountryFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CountryFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Country>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'CountryFormView');
const { recordId, viewMode } = props;
const inactiveCurrencyId = ref('');

function defaultCurrencyId(formData: Record<string, unknown> | undefined): string {
  const raw = formData?.DefaultCurrencyId;
  if (raw && typeof raw === 'object') return String((raw as { Id?: unknown }).Id || '');
  return String(raw || '');
}

function inactiveDefaultCurrency(formData: Record<string, unknown> | undefined): boolean {
  const id = defaultCurrencyId(formData);
  return !!id && inactiveCurrencyId.value === id;
}

async function refreshInactiveCurrency(formData: Record<string, unknown> | undefined) {
  const id = defaultCurrencyId(formData);
  inactiveCurrencyId.value = '';
  if (!id) return;
  try {
    const currencyStore = createModelStore('base.Currency', { storeId: 'CountryForm_DefaultCurrency' });
    if (typeof (currencyStore as any).Browse !== 'function') return;
    const row = await (currencyStore as any).Browse(id, ['Id', 'IsActive']);
    if (defaultCurrencyId(formData) !== id) return;
    inactiveCurrencyId.value = row?.IsActive === false ? id : '';
  } catch {
    inactiveCurrencyId.value = '';
  }
}

function onFormChange(payload: { formData?: Record<string, unknown> }) {
  void refreshInactiveCurrency(payload?.formData);
}

watch(
  () => recordId,
  () => {
    inactiveCurrencyId.value = '';
  },
);
</script>
