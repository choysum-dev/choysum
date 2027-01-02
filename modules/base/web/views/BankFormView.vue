<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: bankActions.create, edit: bankActions.edit, copy: bankActions.copy, delete: bankActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData }">
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="bank-form-identity">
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
          <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="BIC" /></ChoyCol>
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="CountryId" :search-view="CountryListView" :search-view-title="_t('Select Country')" />
          </ChoyCol>
          <ChoyCol :span="12">
            <ChoyManyToOneField
              :store="store"
              prop="AddressId"
              :search-view="AddressListView"
              :search-view-title="_t('Select Address')"
              :form-view="AddressInlineFormView"
              :form-view-props="addressFormViewProps(formData)"
              form-presentation="inline"
            />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="bank-form-audit-tab" />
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
import type Bank from '@/base/service/models/bank';
import CountryListView from './CountryListView.vue';
import AddressListView from './AddressListView.vue';
import AddressInlineFormView from './AddressInlineFormView.vue';
import { relationId } from './addressPicker';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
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
import type { ChoyViewMode as ViewMode } from '@/web';
import { bankActions } from './bank_actions';

defineOptions({ name: 'BankFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/BankFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Bank>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'BankFormView');
const { recordId, viewMode } = props;

/** Pass the host country into a nested address and a mismatch hint when they differ. */
function addressFormViewProps(formData: Record<string, unknown> | undefined) {
  const mismatchHint = _t('The address country differs from the bank country.');
  const country = formData?.CountryId;
  const countryId = relationId(country);
  if (!countryId) return { mismatchHint };
  return country && typeof country === 'object'
    ? { defaultCountryId: countryId, defaultCountry: country, mismatchHint }
    : { defaultCountryId: countryId, mismatchHint };
}
</script>
