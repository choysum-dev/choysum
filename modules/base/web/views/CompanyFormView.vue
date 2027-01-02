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
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="company-activate"
        :action-id="companyActivateAction"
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
        data-testid="company-deactivate"
        :action-id="companyDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate company'),
          message: _t('The company stays on file but cannot be chosen as a working company.'),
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
        <div data-testid="company-form-identity">
          <ChoyFormSheetHeader>
            <template #title>
              <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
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
                      data-testid="company-form-active-badge"
                    >
                      {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
                    </ChoyBadge>
                  </div>
                  <div class="company-form-code mt-1 max-w-xs" data-testid="company-form-code">
                    <ChoyVarcharField
                      :store="store"
                      prop="Code"
                      :rules="requiredRules"
                      :placeholder="_t('Code')"
                      hide-label
                      hide-help
                      :show-word-limit="false"
                    />
                  </div>
                </div>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="6">
              <ChoyManyToOneField
                :store="store"
                prop="AddressId"
                :search-view="AddressListView"
                :search-view-title="_t('Select Address')"
                :form-view="AddressInlineFormView"
                :form-view-props="addressFormViewProps(formData)"
                form-presentation="inline"
              />
              <div class="mt-4">
                <ChoyVarcharField :store="store" prop="Vat" />
              </div>
            </ChoyCol>
            <ChoyCol :span="6">
              <div class="flex flex-col gap-4">
                <ChoyVarcharField :store="store" prop="Phone" />
                <ChoyVarcharField :store="store" prop="Email" />
                <ChoyVarcharField :store="store" prop="Website" />
              </div>
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="3">
              <ChoyManyToOneField
                :store="store"
                prop="CountryId"
                :search-view="CountryListView"
                :search-view-title="_t('Select Country')"
              />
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
                prop="LanguageId"
                :search-view="LanguageListView"
                :search-view-title="_t('Select Language')"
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
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs :default-value="mode === 'create' ? 'audit' : 'banks'">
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
            <ChoyTab
              v-if="mode !== 'create'"
              :label="_t('Branches')"
              value="branches"
              data-testid="company-form-branches-tab"
            >
              <ChoyOneToManyField
                v-if="mode === 'display'"
                :store="store"
                prop="ChildCompanies"
                hide-label
              >
                <ChoyVarcharField :store="store" prop="ChildCompanies.Name" />
                <ChoyVarcharField :store="store" prop="ChildCompanies.Code" />
                <ChoyBooleanField :store="store" prop="ChildCompanies.IsActive" />
              </ChoyOneToManyField>
              <ChoyOneToManyField
                v-else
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
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Company from '@/base/service/models/company';
import CompanyListView from './CompanyListView.vue';
import CurrencyListView from './CurrencyListView.vue';
import LanguageListView from './LanguageListView.vue';
import CountryListView from './CountryListView.vue';
import AddressListView from './AddressListView.vue';
import AddressInlineFormView from './AddressInlineFormView.vue';
import { relationId } from './addressPicker';
import CompanyChildFormView from './CompanyChildFormView.vue';
import CompanyBankAccountFormView from './CompanyBankAccountFormView.vue';
import { usePermission } from '@/auth/web/composables/usePermission';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { companyActions, companyActivateAction, companyDeactivateAction } from './company_actions';
import { resolveCompanyLogoUrl } from '@/web/web/utils/resolveCompanyLogoUrl';
import {
  companyRowFields,
  companyRowOverrideFields,
  isCompanyActiveValue,
  mergeCompanyFormFields,
  resolveCompanyCurrentRow,
  shouldPreferBrowseReloadAfterCompanyAction,
  type CompanyRowOverride,
} from './companyFormHelpers';
import {
  ChoyAction,
  ChoyBadge,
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
  ChoyVirtualField,
  useFormWorkflowAction,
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

const { canAction } = usePermission();
const store = resolvePageStore(props.store, 'CompanyFormView');
const { recordId, viewMode } = props;
const { initialValues } = props;

type FormViewApi = {
  getFormData?: () => Record<string, unknown>;
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
};
const formViewRef = ref<FormViewApi | null>(null);
const rowOverride = ref<CompanyRowOverride | null>(null);
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});
const canActivateCompany = computed(() => canAction(companyActivateAction));
const canDeactivateCompany = computed(() => canAction(companyDeactivateAction));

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

/** Pass the host country into a nested address and a mismatch hint when they differ. */
function addressFormViewProps(formData: Record<string, unknown> | undefined) {
  const mismatchHint = _t('The address country differs from the company country.');
  const country = formData?.CountryId;
  const countryId = relationId(country);
  if (!countryId) return { mismatchHint };
  return country && typeof country === 'object'
    ? { defaultCountryId: countryId, defaultCountry: country, mismatchHint }
    : { defaultCountryId: countryId, mismatchHint };
}

function hasLogo(formData: Record<string, unknown> | undefined): boolean {
  const logo = formData?.Logo;
  if (logo == null || logo === '') return false;
  if (typeof logo === 'string') return !!logo.trim();
  return true;
}

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Code || '').trim());
}

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || '').trim();
  const overrideFields = companyRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveCompanyCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeCompanyFormFields({ recordId: id, fromStore, formData }),
  };
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || recordId || '').trim();
  if (!id) return isCompanyActiveValue(formData?.IsActive);
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return isCompanyActiveValue(formData?.IsActive);
  return isCompanyActiveValue(fields.IsActive);
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivateCompany.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivateCompany.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Code', 'IsActive', 'Name']);
  const fields = companyRowFields(browsed);
  if (fields && (String(fields.Id || '').trim() || String(fields.Code || '').trim())) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet badge and overflow actions match the new active state. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  if (shouldPreferBrowseReloadAfterCompanyAction(form?.getViewMode?.())) {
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
  const id = String(slotRecordId || '').trim();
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
  const id = String(slotRecordId || '').trim();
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
</script>

<style scoped>
/* Title emphasis applies to every varchar in the title slot; keep Code as a subtitle. */
.company-form-code :deep(.choy-field-display-text),
.company-form-code :deep(.choy-varchar-display) {
  font-size: 0.875rem !important;
  line-height: 1.25rem !important;
  font-weight: 400 !important;
  color: var(--muted-foreground);
}

.company-form-code :deep(.choy-varchar-input-wrap),
.company-form-code :deep(input),
.company-form-code :deep([data-slot='input']) {
  min-height: 2rem !important;
  height: 2rem !important;
  font-size: 0.875rem !important;
  line-height: 1.25rem !important;
  font-weight: 400 !important;
}
</style>
