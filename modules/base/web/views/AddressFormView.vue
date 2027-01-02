<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="formBind"
    title-prop="DisplayName"
    :action-ids="{ create: addressActions.create, edit: addressActions.edit, copy: addressActions.copy, delete: addressActions.delete }"
    v-on="$attrs"
    @change="onDraftChange"
  >
    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <div v-if="!embedded" data-testid="address-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <ChoyVarcharField
                v-if="mode === 'create'"
                :store="store"
                prop="Label"
                hide-label
                hide-help
                :show-word-limit="false"
                :placeholder="_t('Label')"
              />
              <ChoyVarcharField
                v-else
                :store="store"
                prop="DisplayName"
                hide-label
                hide-help
                :show-word-limit="false"
                fit-width
                readonly
              />
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12" :responsive="false">
            <ChoyCol v-if="showBodyLabel(mode)" :span="3"><ChoyVarcharField :store="store" prop="Label" /></ChoyCol>
            <AddressFormatFields
              :store="store"
              :form-data="formData"
              :rows="formatRows"
              :first-row-lead="showBodyLabel(mode) ? 3 : 0"
              @country-id="onCountryId"
            />
          </ChoyGrid>
        </ChoySection>
        <ChoySection v-if="!embedded">
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="address-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import AddressFormatFields from './AddressFormatFields.vue';
import { formatCountryId, parseAddressFormat, useCountryAddressFormat } from './addressFormat';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Address from '@/base/service/models/address';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import { addressActions } from './address_actions';

defineOptions({ name: 'AddressFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/AddressFormView' });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Address>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<Address>;
    embedded?: boolean;
    showHeader?: boolean;
    showActions?: boolean;
    showMessages?: boolean;
    resolveRecordIdFromRoute?: boolean;
    submitHandler?: FormSubmitHandler<Address>;
  }>(),
  {
    embedded: false,
    // Keep omitted chrome flags unset; Vue boolean props otherwise default to false.
    showHeader: undefined,
    showActions: undefined,
    showMessages: undefined,
    resolveRecordIdFromRoute: undefined,
  }
);

const store = resolvePageStore(props.store, 'AddressFormView');
const draft = ref<Record<string, unknown>>({});
const countryId = computed(() => formatCountryId(draft.value));
const addressFormat = useCountryAddressFormat(countryId);
const formatRows = computed(() => parseAddressFormat(addressFormat.value));

function onDraftChange(payload: { formData?: Record<string, unknown> }) {
  if (payload?.formData) draft.value = payload.formData;
}

function onCountryId(nextCountryId: string) {
  draft.value = { ...draft.value, CountryId: nextCountryId };
}

/** Create keeps Label in the sheet title; browse and nested hosts show it on the grid. */
function showBodyLabel(mode: string | undefined): boolean {
  return props.embedded || mode !== 'create';
}

const formViewRef = ref<{
  submit?: (...args: unknown[]) => unknown;
  getFormData?: () => unknown;
  isDirty?: () => boolean;
  validate?: () => unknown;
  cancel?: (...args: unknown[]) => unknown;
} | null>(null);
/** Omit unset chrome flags so the page Form still resolves the route id. */
const formBind = computed(() => {
  const bind: Record<string, unknown> = {
    store,
    embedded: props.embedded,
  };
  if (props.recordId !== undefined) bind.recordId = props.recordId;
  if (props.viewMode !== undefined) bind.viewMode = props.viewMode;
  if (props.initialValues !== undefined) bind.initialValues = props.initialValues;
  if (props.showHeader !== undefined) bind.showHeader = props.showHeader;
  if (props.showActions !== undefined) bind.showActions = props.showActions;
  if (props.showMessages !== undefined) bind.showMessages = props.showMessages;
  if (props.resolveRecordIdFromRoute !== undefined) {
    bind.resolveRecordIdFromRoute = props.resolveRecordIdFromRoute;
  }
  if (props.submitHandler !== undefined) bind.submitHandler = props.submitHandler;
  return bind;
});

defineExpose({
  submit: (...args: unknown[]) => formViewRef.value?.submit?.(...args),
  getFormData: () => formViewRef.value?.getFormData?.(),
  isDirty: () => formViewRef.value?.isDirty?.() === true,
  validate: () => formViewRef.value?.validate?.(),
  cancel: (...args: unknown[]) => formViewRef.value?.cancel?.(...args),
});
</script>
