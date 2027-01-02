<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: sequenceActions.create, edit: sequenceActions.edit, copy: sequenceActions.copy, delete: sequenceActions.delete }"
    v-on="$attrs"
  >
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="sequence-activate"
        :action-id="sequenceActivateAction"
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
        data-testid="sequence-deactivate"
        :action-id="sequenceDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate sequence'),
          message: _t('The sequence stays on file but cannot issue new numbers.'),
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
      <div data-testid="sequence-form-identity">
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
                data-testid="sequence-form-active-badge"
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
          <ChoyCol :span="4">
            <ChoyManyToOneField :store="store" prop="CompanyId" :search-view="CompanyListView" :search-view-title="_t('Select Company')" />
          </ChoyCol>
          <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Prefix" /></ChoyCol>
          <ChoyCol :span="3"><ChoyVarcharField :store="store" prop="Suffix" /></ChoyCol>
          <ChoyCol :span="3"><ChoyIntField :store="store" prop="Padding" /></ChoyCol>
          <ChoyCol :span="3"><ChoyBigintField :store="store" prop="NextNumber" /></ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="audit">
          <ChoyFormAuditTab :store="store" data-testid="sequence-form-audit-tab" />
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
import type Sequence from '@/base/service/models/sequence';
import CompanyListView from './CompanyListView.vue';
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
  ChoyBigintField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyManyToOneField,
  ChoySection,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  useFormWorkflowAction,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import { sequenceActions, sequenceActivateAction, sequenceDeactivateAction } from './sequence_actions';

defineOptions({ name: 'SequenceFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/SequenceFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{ store?: ModelStore<Sequence>; recordId?: string; viewMode?: ViewMode }>();
const store = resolvePageStore(props.store, 'SequenceFormView');
const { recordId, viewMode } = props;
const { canAction } = usePermission();
const canActivate = computed(() => canAction(sequenceActivateAction));
const canDeactivate = computed(() => canAction(sequenceDeactivateAction));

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
