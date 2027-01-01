<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="formBind"
    title-prop="DisplayName"
    v-on="$attrs"
  >
    <template #default="{ formData }">
      <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="address-inline-form">
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="CountryId"
                hide-label
                :placeholder="_t('Country')"
                :search-view="CountryListView"
                :search-view-title="_t('Select Country')"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="StateId"
                hide-label
                :placeholder="_t('State/Province')"
                :search-view="StateListView"
                :search-view-title="_t('Select State/Province')"
                :condition="statePickerCondition(formData)"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="CityId"
                hide-label
                :placeholder="_t('City')"
                :search-view="CityListView"
                :search-view-title="_t('Select City')"
                :condition="cityPickerCondition(formData)"
              />
            </ChoyCol>
            <ChoyCol :span="3">
              <ChoyVarcharField :store="store" prop="Zip" hide-label :placeholder="_t('ZIP')" />
            </ChoyCol>
            <ChoyCol :span="6">
              <ChoyVarcharField :store="store" prop="Street1" hide-label :placeholder="_t('Address Line 1')" />
            </ChoyCol>
            <ChoyCol :span="6">
              <ChoyVarcharField :store="store" prop="Street2" hide-label :placeholder="_t('Address Line 2')" />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Address from '@/base/service/models/address';
import CountryListView from './CountryListView.vue';
import StateListView from './StateListView.vue';
import CityListView from './CityListView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { cityPickerCondition, statePickerCondition } from './addressPicker';
import {
  ChoyCol,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';

defineOptions({ name: 'AddressInlineFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/AddressInlineFormView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Address>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<Address>;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<Address>;
  }>(),
  { embedded: true },
);

const store = resolvePageStore(props.store, 'AddressInlineFormView');
const formViewRef = ref<{
  submit?: (...args: unknown[]) => unknown;
  getFormData?: () => unknown;
  isDirty?: () => boolean;
  validate?: () => unknown;
  cancel?: (...args: unknown[]) => unknown;
} | null>(null);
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

defineExpose({
  submit: (...args: unknown[]) => formViewRef.value?.submit?.(...args),
  getFormData: () => formViewRef.value?.getFormData?.(),
  isDirty: () => formViewRef.value?.isDirty?.() === true,
  validate: () => formViewRef.value?.validate?.(),
  cancel: (...args: unknown[]) => formViewRef.value?.cancel?.(...args),
});
</script>
