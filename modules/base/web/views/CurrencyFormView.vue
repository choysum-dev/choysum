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
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="currency-activate"
        :action-id="currencyActivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        @execute="() => void onActivate(slotRecordId)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-else-if="!loading && showDeactivateFor(formData, slotRecordId)"
        data-testid="currency-deactivate"
        :action-id="currencyDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate currency'),
          message: _t('The currency stays on file but cannot be chosen on companies, countries, or rates.'),
          confirmText: _t('Deactivate'),
          cancelText: _t('Cancel'),
          destructive: true,
        }"
        @execute="() => void onDeactivate(slotRecordId)"
      >
        <CircleOff class="size-4" aria-hidden="true" />
        {{ _t('Deactivate') }}
      </ChoyAction>
    </template>

    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <!-- Register IsActive so Form Browse still selects it for the badge and overflow actions. -->
        <div class="sr-only" aria-hidden="true">
          <ChoyVirtualField :store="store" prop="IsActive" />
        </div>
        <div data-testid="currency-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <div class="flex min-w-0 flex-wrap items-center gap-2">
                <ChoyVarcharField
                  :store="store"
                  prop="Name"
                  :rules="requiredRules"
                  hide-label
                  hide-help
                  :show-word-limit="false"
                  fit-width
                />
                <ChoyBadge
                  class="shrink-0"
                  :variant="badgeIsActive(formData) ? 'secondary' : 'outline'"
                  data-testid="currency-form-active-badge"
                >
                  {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
                </ChoyBadge>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Code" :rules="requiredRules" /></ChoyCol>
            <ChoyCol :span="4"><ChoyVarcharField :store="store" prop="Symbol" /></ChoyCol>
            <ChoyCol :span="4"><ChoyIntField :store="store" prop="DecimalDigits" /></ChoyCol>
            <ChoyCol :span="4"><ChoyDecimalField :store="store" prop="Rounding" /></ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection v-if="mode !== 'create' && isCompanyCurrency">
          <div class="flex flex-col gap-2" data-testid="currency-form-company-rates">
            <div class="text-sm font-medium">{{ _t('Rates') }}</div>
            <div v-if="!companyRates.length" class="text-sm text-muted-foreground">
              {{ _t('No exchange rates yet. Enable a foreign currency, then add a rate for that currency.') }}
            </div>
            <table v-else class="w-full text-sm">
              <thead>
                <tr class="text-left text-muted-foreground">
                  <th class="py-1 pr-3 font-medium">{{ _t('Currency') }}</th>
                  <th class="py-1 pr-3 font-medium">{{ _t('Date') }}</th>
                  <th class="py-1 pr-3 font-medium">{{ _t('Exchange Rate') }}</th>
                  <th class="py-1 font-medium">{{ _t('Company') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in companyRates" :key="row.Id">
                  <td class="py-1 pr-3">{{ row.Currency }}</td>
                  <td class="py-1 pr-3">{{ row.Date }}</td>
                  <td class="py-1 pr-3">{{ row.Rate }}</td>
                  <td class="py-1">{{ row.Company }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </ChoySection>
        <ChoySection v-else-if="mode !== 'create'">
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
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { getCurrentRequestContext } from '@/core/rpc/context';
import { createModelStore } from '@/web/web/stores/registry';
import { createTranslate } from '@/web/web/i18n';
import { useAuthStore } from '@/auth/web/stores/auth';
import { usePermission } from '@/auth/web/composables/usePermission';
import { relationId } from './addressPicker';
import { activeCompanyIdFrom, currencyFormRecordId } from './currencyCompanyRates';
import {
  currencyRowFields,
  currencyRowOverrideFields,
  isCurrencyActiveValue,
  mergeCurrencyFormFields,
  resolveCurrencyCurrentRow,
  shouldPreferBrowseReloadAfterCurrencyAction,
  type CurrencyRowOverride,
} from './currencyFormHelpers';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Currency from '@/base/service/models/currency';
import ExchangeRateFormView from './ExchangeRateFormView.vue';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import {
  ChoyAction,
  ChoyBadge,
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
  ChoyVirtualField,
  useFormWorkflowAction,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import type { FormSubmitHandler } from '@/web/web/components/view/formViewTypes';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { currencyActions, currencyActivateAction, currencyDeactivateAction } from './currency_actions';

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
const route = useRoute();
type FormViewApi = {
  getFormData?: () => Record<string, unknown>;
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
};
const formViewRef = ref<FormViewApi | null>(null);
const rowOverride = ref<CurrencyRowOverride | null>(null);
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});
const { canAction } = usePermission();
const canActivateCurrency = computed(() => canAction(currencyActivateAction));
const canDeactivateCurrency = computed(() => canAction(currencyDeactivateAction));
const currentRecordId = computed(() =>
  currencyFormRecordId(props.recordId, route.params as Record<string, unknown>),
);

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Code || '').trim());
}

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || currentRecordId.value || '').trim();
  const overrideFields = currencyRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveCurrencyCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeCurrencyFormFields({ recordId: id, fromStore, formData }),
  };
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || currentRecordId.value || '').trim();
  if (!id) return isCurrencyActiveValue(formData?.IsActive);
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return isCurrencyActiveValue(formData?.IsActive);
  return isCurrencyActiveValue(fields.IsActive);
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivateCurrency.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivateCurrency.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Code', 'IsActive', 'Name']);
  const fields = currencyRowFields(browsed);
  if (fields && (String(fields.Id || '').trim() || String(fields.Code || '').trim())) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet badge and overflow actions match the new active state. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  if (shouldPreferBrowseReloadAfterCurrencyAction(form?.getViewMode?.())) {
    await reloadRecordViaBrowse(id);
    return;
  }
  try {
    if (form?.reloadDisplay) {
      await form.reloadDisplay();
      rowOverride.value = null;
      return;
    }
    if (form?.refresh) {
      await form.refresh();
      rowOverride.value = null;
      return;
    }
  } catch {
    // Fall through to Browse override so the header badge can still flip.
  }
  await reloadRecordViaBrowse(id);
}

async function onActivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value) return;
  const id = String(slotRecordId || currentRecordId.value || '').trim();
  if (!id) return;
  const activate = (store as any)?.Activate;
  if (typeof activate !== 'function') {
    try {
      ChoyMessage.error(_t('Activate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runActiveWorkflow(async () => {
    await activate.call(store, { Ids: [id] });
    await reloadRecord(id);
  });
}

async function onDeactivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value) return;
  const id = String(slotRecordId || currentRecordId.value || '').trim();
  if (!id) return;
  const deactivate = (store as any)?.Deactivate;
  if (typeof deactivate !== 'function') {
    try {
      ChoyMessage.error(_t('Deactivate failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runActiveWorkflow(async () => {
    await deactivate.call(store, { Ids: [id] });
    await reloadRecord(id);
  });
}
const formBind = computed(() => ({
  store,
  recordId: currentRecordId.value || props.recordId,
  viewMode: props.viewMode,
  initialValues: props.initialValues,
  embedded: props.embedded,
  submitHandler: props.submitHandler,
}));

function rateDefaultRecord() {
  const draft = formViewRef.value?.getFormData?.() || {};
  const id = String(draft.Id || currentRecordId.value || '').trim();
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
const isCompanyCurrency = ref(false);
const companyRates = ref<Array<{ Id: string; Currency: string; Date: string; Rate: string; Company: string }>>([]);

/** Calendar day for a Date field; drop any trailing time from Search payloads. */
function formatRateDate(value: unknown): string {
  const text = String(value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  return text;
}

/** Read a ManyToOne label from a Search row. */
function relationLabel(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value !== 'object') return '';
  const row = value as Record<string, unknown>;
  return String(row.DisplayName || row.Name || row.Code || row.Id || '').trim();
}

/** When this record is the active company currency, list rates quoted against it. */
async function loadCompanyCurrencyRates() {
  const currencyId = String(currentRecordId.value || '').trim();
  isCompanyCurrency.value = false;
  companyRates.value = [];
  if (!currencyId) return;
  try {
    let identity: unknown;
    try {
      identity = useAuthStore().identity;
    } catch {
      identity = null;
    }
    const companyId = activeCompanyIdFrom(getCurrentRequestContext() as Record<string, unknown>, identity);
    if (!companyId) return;
    const companyStore = createModelStore('base.Company', { storeId: 'CurrencyForm_CompanyCurrency' });
    if (typeof (companyStore as any).Browse !== 'function') return;
    const company = await (companyStore as any).Browse(companyId, ['Id', 'CurrencyId']);
    if (relationId(company?.CurrencyId) !== currencyId) return;
    isCompanyCurrency.value = true;
    const rateStore = createModelStore('base.ExchangeRate', { storeId: 'CurrencyForm_CompanyRates' });
    if (typeof (rateStore as any).Search !== 'function') return;
    try {
      const rows = await (rateStore as any).Search({ And: [] }, {
        fields: [
          'Id',
          'Date',
          'Rate',
          'CurrencyId',
          'CurrencyId.Code',
          'CurrencyId.Name',
          'CurrencyId.DisplayName',
          'CompanyId',
          'CompanyId.Name',
          'CompanyId.DisplayName',
        ],
        limit: 100,
      });
      companyRates.value = (rows || [])
        .map((row: any) => ({
          Id: String(row?.Id || ''),
          Currency: relationLabel(row?.CurrencyId),
          Date: formatRateDate(row?.Date),
          Rate: String(row?.Rate ?? ''),
          Company: relationLabel(row?.CompanyId),
        }))
        .filter((row: { Id: string }) => row.Id);
    } catch {
      companyRates.value = [];
    }
  } catch {
    isCompanyCurrency.value = false;
    companyRates.value = [];
  }
}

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

watch(
  currentRecordId,
  () => {
    void loadCompanyCurrencyRates();
  },
  { immediate: true },
);

async function runConvert(formData: Record<string, unknown> | undefined) {
  const fromId = String(formData?.Id || currentRecordId.value || '').trim();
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
