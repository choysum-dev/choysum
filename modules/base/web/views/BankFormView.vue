<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: bankActions.create, edit: bankActions.edit, copy: bankActions.copy, delete: bankActions.delete }"
    v-on="$attrs"
  >
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="bank-activate"
        :action-id="bankActivateAction"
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
        data-testid="bank-deactivate"
        :action-id="bankDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate bank'),
          message: _t('The bank stays on file but cannot be chosen on company bank accounts.'),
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

    <template #default="{ formData }">
    <div data-anchor="choy.form.sheet" class="min-h-full">
      <!-- Register IsActive so Form Browse still selects it for the badge and overflow actions. -->
      <div class="sr-only" aria-hidden="true">
        <ChoyVirtualField :store="store" prop="IsActive" />
      </div>
      <div data-testid="bank-form-identity">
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
                data-testid="bank-form-active-badge"
              >
                {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
              </ChoyBadge>
            </div>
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
import { computed, ref } from 'vue';
import { CircleCheck, CircleOff } from 'lucide-vue-next';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Bank from '@/base/service/models/bank';
import CountryListView from './CountryListView.vue';
import AddressListView from './AddressListView.vue';
import AddressInlineFormView from './AddressInlineFormView.vue';
import { relationId } from './addressPicker';
import { usePermission } from '@/auth/web/composables/usePermission';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  catalogRowFields,
  catalogRowOverrideFields,
  isCatalogActiveValue,
  mergeCatalogFormFields,
  resolveCatalogCurrentRow,
  shouldPreferBrowseReloadAfterCatalogAction,
  type CatalogRowOverride,
} from './catalogFormHelpers';
import {
  ChoyAction,
  ChoyBadge,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  useFormWorkflowAction,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { bankActions, bankActivateAction, bankDeactivateAction } from './bank_actions';

defineOptions({ name: 'BankFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/BankFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Bank>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'BankFormView');
const { recordId, viewMode } = props;
const { canAction } = usePermission();
const canActivate = computed(() => canAction(bankActivateAction));
const canDeactivate = computed(() => canAction(bankDeactivateAction));

type FormViewApi = {
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
};
const formViewRef = ref<FormViewApi | null>(null);
const rowOverride = ref<CatalogRowOverride | null>(null);
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});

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

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Name || '').trim() || String(fields.Code || '').trim());
}

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || recordId || '').trim();
  const overrideFields = catalogRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveCatalogCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeCatalogFormFields({ recordId: id, fromStore, formData }),
  };
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || recordId || '').trim();
  if (!id) return isCatalogActiveValue(formData?.IsActive);
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return isCatalogActiveValue(formData?.IsActive);
  return isCatalogActiveValue(fields.IsActive);
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivate.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivate.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Code', 'IsActive', 'Name']);
  const fields = catalogRowFields(browsed);
  if (fields && rowMatched(fields)) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet badge and overflow actions match the new active state. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  if (shouldPreferBrowseReloadAfterCatalogAction(form?.getViewMode?.())) {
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
  const id = String(slotRecordId || recordId || '').trim();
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
  const id = String(slotRecordId || recordId || '').trim();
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
