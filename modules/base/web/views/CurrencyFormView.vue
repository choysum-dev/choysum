<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="formBind"
    title-prop="Name"
    :action-ids="{ create: currencyActions.create, edit: currencyActions.edit, copy: currencyActions.copy, delete: currencyActions.delete }"
    v-on="$attrs"
  >
    <template #default="{ formData, viewMode: mode }">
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
        <ChoySection v-if="mode !== 'create'">
          <ChoyOneToManyField
            :store="store"
            prop="Rates"
            :form-view="ExchangeRateFormView"
            :default-record="rateDefaultRecord"
            :create-dialog-title="_t('New Rate')"
            :edit-dialog-title="_t('Edit Rate')"
            :display-dialog-title="_t('Rate')"
          >
            <ChoyDateField :store="store" prop="Rates.Date" />
            <ChoyDecimalField :store="store" prop="Rates.Rate" />
            <ChoyManyToOneField :store="store" prop="Rates.CompanyId" />
          </ChoyOneToManyField>
        </ChoySection>
        <ChoySection v-if="mode !== 'create'">
          <div class="flex flex-col gap-3" data-testid="currency-form-convert">
            <div class="text-sm text-muted-foreground">{{ _t('Convert an amount from this currency.') }}</div>
            <ChoyGrid :cols="12">
              <ChoyCol :span="4">
                <label class="mb-1 block text-sm text-muted-foreground">{{ _t('Amount') }}</label>
                <input v-model="convertAmount" class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" />
              </ChoyCol>
              <ChoyCol :span="4">
                <label class="mb-1 block text-sm text-muted-foreground">{{ _t('To currency') }}</label>
                <select
                  v-model="convertToId"
                  class="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  data-testid="currency-form-convert-to"
                >
                  <option value="">{{ _t('Select a currency') }}</option>
                  <option v-for="row in convertTargets" :key="row.Id" :value="row.Id">
                    {{ row.Code }} {{ row.Name }}
                  </option>
                </select>
              </ChoyCol>
              <ChoyCol :span="4" class="flex items-end">
                <ChoyAction type="button" variant="outline" data-testid="currency-form-convert-run" @execute="() => runConvert(formData)">
                  {{ _t('Convert') }}
                </ChoyAction>
              </ChoyCol>
            </ChoyGrid>
            <div v-if="convertResult" class="text-sm" data-testid="currency-form-convert-result">{{ convertResult }}</div>
          </div>
        </ChoySection>
        <ChoySection v-if="!embedded">
          <ChoyTabs default-value="audit">
            <ChoyFormAuditTab :store="store" data-testid="currency-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { createModelStore } from '@/web/web/stores/registry';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import ExchangeRateFormView from './ExchangeRateFormView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyAction,
  ChoyBooleanField,
  ChoyCol,
  ChoyDateField,
  ChoyDecimalField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyManyToOneField,
  ChoyOneToManyField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { currencyActions } from './currency_actions';

defineOptions({ name: 'CurrencyFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/CurrencyFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = withDefaults(
  defineProps<{
    store?: ModelStore<Currency>;
    recordId?: string;
    viewMode?: ViewMode;
    initialValues?: Partial<Currency>;
    embedded?: boolean;
    submitHandler?: FormSubmitHandler<Currency>;
  }>(),
  { embedded: false },
);
const store = resolvePageStore(props.store, 'CurrencyFormView');
const formViewRef = ref<{ getFormData?: () => Record<string, unknown> } | null>(null);
const formBind = computed(() => ({
  store,
  recordId: props.recordId,
  viewMode: props.viewMode,
  initialValues: props.initialValues,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
}));

function rateDefaultRecord() {
  const draft = formViewRef.value?.getFormData?.() || {};
  const id = String(draft.Id || props.recordId || '').trim();
  if (!id) return {};
  return {
    CurrencyId: {
      Id: id,
      Name: draft.Name,
      Code: draft.Code,
      DisplayName: draft.DisplayName || draft.Name || draft.Code,
    },
  };
}

const convertAmount = ref('1');
const convertToId = ref('');
const convertResult = ref('');
const convertTargets = ref<Array<{ Id: string; Code: string; Name: string }>>([]);

onMounted(async () => {
  try {
    const currencyStore = createModelStore('base.Currency', { storeId: 'CurrencyForm_ConvertTargets' });
    if (typeof (currencyStore as any).Search !== 'function') return;
    const rows = await (currencyStore as any).Search(['IsActive', '=', true], {
      fields: ['Id', 'Code', 'Name'],
      limit: 200,
    });
    convertTargets.value = (rows || [])
      .map((row: any) => ({
        Id: String(row?.Id || ''),
        Code: String(row?.Code || ''),
        Name: String(row?.Name || ''),
      }))
      .filter((row: { Id: string }) => row.Id);
  } catch {
    convertTargets.value = [];
  }
});

async function runConvert(formData: Record<string, unknown> | undefined) {
  const fromId = String(formData?.Id || props.recordId || '').trim();
  const toId = String(convertToId.value || '').trim();
  if (!fromId || !toId) {
    ChoyMessage.error(_t('Select a target currency'));
    return;
  }
  try {
    const convert = (store as any)?.Convert;
    if (typeof convert !== 'function') throw new Error(_t('Convert is unavailable'));
    const result = await convert({
      Date: new Date().toISOString().slice(0, 10),
      Amount: convertAmount.value,
      FromCurrencyId: fromId,
      ToCurrencyId: toId,
    });
    convertResult.value = String(result?.Amount ?? '');
  } catch (error) {
    ChoyMessage.error(String((error as Error)?.message || _t('Convert failed')));
  }
}
</script>
