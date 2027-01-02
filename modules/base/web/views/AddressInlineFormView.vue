<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    :key="formKey"
    ref="formViewRef"
    v-bind="formBind"
    title-prop="DisplayName"
    v-on="$attrs"
    @change="onDraftChange"
  >
    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full" data-testid="address-inline-form">
        <ChoySection>
          <div
            v-if="isDisplayMode(mode)"
            class="whitespace-pre-line"
            data-testid="address-inline-display"
          >
            <AddressFormatFields
              :store="store"
              :form-data="formData"
              :rows="formatRows"
              watch-only
              @country-id="onCountryId"
            />
            {{ displayText(formData) }}
          </div>
          <ChoyGrid v-else :cols="12" :responsive="false">
            <AddressHostCountrySeed
              :country="defaultCountryRow || props.defaultCountry || props.defaultCountryId"
              :form-data="formData"
              :record-id="props.recordId"
              :enabled="!isDisplayMode(mode)"
            />
            <AddressFormatFields
              :store="store"
              :form-data="formData"
              :rows="formatRows"
              hide-label
              @country-id="onCountryId"
            />
          </ChoyGrid>
          <p
            v-if="countryMismatchHint(formData)"
            class="mt-2 text-sm text-muted-foreground"
            role="status"
            data-testid="address-inline-country-mismatch"
          >
            {{ props.mismatchHint }}
          </p>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Address from '@/base/service/models/address';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import AddressFormatFields from './AddressFormatFields.vue';
import AddressHostCountrySeed from './AddressHostCountrySeed.vue';
import { relationId } from './addressPicker';
import {
  addressFormatValues,
  formatCountryId,
  parseAddressFormat,
  registerAddressFormBrowseFields,
  renderAddressFormat,
  unregisterAddressFormBrowseFields,
  useCountryAddressFormat,
} from './addressFormat';
import { ChoyFormView, ChoyGrid, ChoySection } from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';

defineOptions({ name: 'AddressInlineFormView', inheritAttrs: true });

const props = withDefaults(
  defineProps<{
    store?: ModelStore<Address>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<Address>;
    defaultCountryId?: string;
    defaultCountry?: Record<string, unknown> | string;
    mismatchHint?: string;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<Address>;
  }>(),
  { embedded: true },
);

const store = resolvePageStore(props.store, 'AddressInlineFormView');
const draft = ref<Record<string, unknown>>({});
const formatRows = computed(() => parseAddressFormat(addressFormat.value));
const defaultCountryRow = ref<Record<string, unknown> | null>(null);
const formViewRef = ref<{
  submit?: (...args: unknown[]) => unknown;
  getFormData?: () => unknown;
  isDirty?: () => boolean;
  validate?: () => unknown;
  cancel?: (...args: unknown[]) => unknown;
} | null>(null);

let registeredStoreId = '';

/** Keep nested Browse selection registered even when display mounts no inputs. */
function syncBrowseRegistration(nextStoreId: string) {
  const id = String(nextStoreId || '').trim();
  if (registeredStoreId && registeredStoreId !== id) {
    unregisterAddressFormBrowseFields(registeredStoreId);
    registeredStoreId = '';
  }
  if (!id || registeredStoreId === id) return;
  registerAddressFormBrowseFields(id);
  registeredStoreId = id;
}

syncBrowseRegistration(String((store as { storeId?: string }).storeId || ''));
watch(
  () => String((store as { storeId?: string }).storeId || ''),
  next => syncBrowseRegistration(next),
);
onBeforeUnmount(() => {
  if (registeredStoreId) unregisterAddressFormBrowseFields(registeredStoreId);
  registeredStoreId = '';
});

const defaultCountrySeedId = computed(
  () => relationId(props.defaultCountry) || relationId(props.defaultCountryId),
);

watch(
  defaultCountrySeedId,
  async id => {
    if (!id) {
      defaultCountryRow.value = null;
      return;
    }
    const host = props.defaultCountry;
    if (host && typeof host === 'object' && relationId(host) === id) {
      defaultCountryRow.value = { ...(host as Record<string, unknown>), Id: id };
      if (String((host as { DisplayName?: unknown; Name?: unknown }).DisplayName || (host as { Name?: unknown }).Name || '').trim()) {
        return;
      }
    } else {
      defaultCountryRow.value = { Id: id };
    }
    try {
      const countryStore = createModelStore('base.Country', { storeId: 'address-inline-default-country' });
      const row = await countryStore.Browse(id, ['Id', 'Name', 'DisplayName', 'Code'] as any);
      if (relationId(row) === id) defaultCountryRow.value = row as Record<string, unknown>;
    } catch {
      defaultCountryRow.value = { Id: id };
    }
  },
  { immediate: true },
);

const mergedInitialValues = computed(() => {
  const initial = { ...(props.initialValues || {}) } as Record<string, unknown>;
  if (!relationId(initial.CountryId) && defaultCountryRow.value) {
    initial.CountryId = defaultCountryRow.value;
  }
  return initial;
});

const formKey = computed(() => {
  const recordId = String(props.recordId || '').trim();
  return recordId || 'create';
});

const countryId = computed(() =>
  formatCountryId(draft.value, defaultCountryRow.value || props.defaultCountryId || mergedInitialValues.value.CountryId),
);
const addressFormat = useCountryAddressFormat(countryId);

const formBind = computed(() => ({
  store,
  recordId: props.recordId,
  viewMode: props.viewMode,
  initialValues: mergedInitialValues.value,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
  showHeader: false,
  showActions: false,
  showMessages: false,
  resolveRecordIdFromRoute: false,
}));

function isDisplayMode(mode: string | undefined): boolean {
  return mode === 'display' || props.viewMode === 'display';
}

function displayText(formData: Record<string, unknown> | undefined): string {
  return renderAddressFormat(addressFormat.value, addressFormatValues(formData));
}

function onDraftChange(payload: { formData?: Record<string, unknown> }) {
  if (payload?.formData) draft.value = payload.formData;
}

function onCountryId(countryId: string) {
  draft.value = { ...draft.value, CountryId: countryId };
}

/** True when the host country and this address country are both set and differ. */
function countryMismatchHint(formData: Record<string, unknown> | undefined): boolean {
  const hint = String(props.mismatchHint || '').trim();
  if (!hint) return false;
  const hostId = defaultCountrySeedId.value;
  const addressId = relationId(formData?.CountryId) || relationId(draft.value.CountryId);
  return !!hostId && !!addressId && hostId !== addressId;
}

defineExpose({
  submit: (...args: unknown[]) => formViewRef.value?.submit?.(...args),
  getFormData: () => formViewRef.value?.getFormData?.(),
  isDirty: () => formViewRef.value?.isDirty?.() === true,
  validate: () => formViewRef.value?.validate?.(),
  cancel: (...args: unknown[]) => formViewRef.value?.cancel?.(...args),
});
</script>
