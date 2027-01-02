<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, viewMode }"
    title-prop="Name"
    :action-ids="{ create: languageActions.create, edit: languageActions.edit, copy: languageActions.copy, delete: languageActions.delete }"
    v-on="$attrs"
    @update-success="reloadActiveLanguagesAfterLanguageSave"
    @create-success="reloadActiveLanguagesAfterLanguageSave"
  >
    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="language-activate"
        :action-id="languageActivateAction"
        :can-action="canAction"
        :busy="activeBusy || reloadBusy"
        :aria-busy="activeBusy || undefined"
        @execute="() => void onActivate(slotRecordId)"
      >
        <CircleCheck class="size-4" aria-hidden="true" />
        {{ _t('Activate') }}
      </ChoyAction>
      <ChoyAction
        v-else-if="!loading && showDeactivateFor(formData, slotRecordId)"
        data-testid="language-deactivate"
        :action-id="languageDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy || reloadBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate language'),
          message: _t('The language stays on file but is unpublished from Preferences and the guest switcher.'),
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

    <!-- Domain workflow stays on the Form statusbar. -->
    <template #statusbar-buttons="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showReloadTerminologyFor(formData, slotRecordId)"
        data-testid="language-reload-terminology"
        :busy="activeBusy || reloadBusy"
        :aria-busy="reloadBusy || undefined"
        @execute="() => void onReloadTerminology(slotRecordId, formData)"
      >
        <Languages class="size-4" aria-hidden="true" />
        {{ _t('Update translations') }}
      </ChoyAction>
    </template>

    <template #default="{ formData, viewMode: mode }">
      <div data-anchor="choy.form.sheet" class="min-h-full">
        <!-- Register IsActive so Form Browse still selects it for the badge and overflow actions. -->
        <div class="sr-only" aria-hidden="true">
          <ChoyVirtualField :store="store" prop="IsActive" />
        </div>
        <div data-testid="language-form-identity">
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
                  data-testid="language-form-active-badge"
                >
                  {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
                </ChoyBadge>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid :cols="12">
            <ChoyCol :span="4">
              <ChoyVarcharField
                v-if="mode === 'create'"
                :store="store"
                prop="Code"
                :rules="requiredRules"
                :placeholder="_t('e.g. en_US')"
                data-testid="language-code-create"
              />
              <ChoyVarcharField
                v-else
                :store="store"
                prop="Code"
                :rules="requiredRules"
                :readonly="isLanguageCodeReadonly(mode)"
                data-testid="language-code-readonly"
              />
            </ChoyCol>
            <ChoyCol :span="4">
              <ChoySelectionField
                :store="store"
                prop="Direction"
              />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>

        <ChoySection>
          <ChoyTabs default-value="number">
            <ChoyTab :label="_t('Number Format')" value="number" data-testid="language-form-number">
              <ChoyGrid :cols="12">
                <ChoyCol :span="4">
                  <ChoyVarcharField :store="store" prop="DecimalSeparator" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoyVarcharField :store="store" prop="ThousandSeparator" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoySelectionField :store="store" prop="Grouping" />
                </ChoyCol>
              </ChoyGrid>
              <p class="mt-3 text-sm text-muted-foreground" data-testid="language-form-number-preview">
                {{ _t('Example') }}: {{ formatPreview(formData).number }}
              </p>
            </ChoyTab>
            <ChoyTab :label="_t('Date & Time')" value="datetime" data-testid="language-form-datetime">
              <ChoyGrid :cols="12">
                <ChoyCol :span="4">
                  <ChoyVarcharField :store="store" prop="DateFormat" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoyVarcharField :store="store" prop="TimeFormat" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoySelectionField
                    :store="store"
                    prop="FirstDayOfWeek"
                    data-testid="language-first-day"
                  />
                </ChoyCol>
              </ChoyGrid>
              <p class="mt-3 text-sm text-muted-foreground" data-testid="language-form-datetime-preview">
                {{ _t('Example') }}: {{ formatPreview(formData).datetime }}
                · {{ _t('Week starts on') }} {{ firstDayLabel(formData) }}
              </p>
              <p class="mt-1 text-xs text-muted-foreground" data-testid="language-form-datetime-legend">
                {{ _t('YYYY year, MM month, DD day, HH hour, mm minute, ss second.') }}
              </p>
            </ChoyTab>
            <ChoyTab :label="_t('Currency & Person Name')" value="currency-name" data-testid="language-form-currency-name">
              <ChoyGrid :cols="12">
                <ChoyCol :span="4">
                  <ChoySelectionField :store="store" prop="CurrencySymbolPosition" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoyBooleanField :store="store" prop="CurrencySymbolSpacing" />
                </ChoyCol>
                <ChoyCol :span="4">
                  <ChoyVarcharField
                    :store="store"
                    prop="PersonNameFormat"
                    :rules="personNameFormatRules"
                    placeholder="{FirstName} {LastName}"
                  />
                </ChoyCol>
              </ChoyGrid>
              <p class="mt-3 text-sm text-muted-foreground" data-testid="language-form-currency-preview">
                {{ _t('Example') }}: {{ formatPreview(formData).currency }}
              </p>
            </ChoyTab>
            <ChoyFormAuditTab :store="store" data-testid="language-form-audit-tab" />
          </ChoyTabs>
        </ChoySection>
      </div>
    </template>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import { CircleCheck, CircleOff, Languages } from 'lucide-vue-next';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Language from '@/base/service/models/language';
import { usePermission } from '@/auth/web/composables/usePermission';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import { useI18nStore } from '@/web/web/stores/i18nStore';
import {
  languageActions,
  languageActivateAction,
  languageDeactivateAction,
  languageReloadTerminologyAction,
} from './language_actions';
import {
  ChoyAction,
  ChoyBadge,
  ChoyBooleanField,
  ChoyCol,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  useFormWorkflowAction,
} from '@/web';
import type { ChoyViewMode as ViewMode } from '@/web';
import {
  activateLanguage,
  createPersonNameFormatRules,
  deactivateLanguage,
  isLanguageCodeReadonly,
  languageRowFields,
  languageRowOverrideFields,
  mergeLanguageFormFields,
  buildLanguageReloadTerminologyToast,
  reloadActiveLanguagesAfterLanguageSave,
  reloadLanguageTerminology,
  resolveLanguageCurrentRow,
  shouldPreferBrowseReloadAfterLanguageAction,
  type LanguageRowOverride,
} from './languageFormHelpers';
import { buildLanguageFormatPreview } from './languageFormatPreview';

defineOptions({ name: 'LanguageFormView', inheritAttrs: true });
const { _t } = createTranslate('base', { scope: 'web/views/LanguageFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const personNameFormatRules = createPersonNameFormatRules(
  _t('Person name format must include {FirstName} and/or {LastName}')
);
const props = defineProps<{ store?: ModelStore<Language>; recordId?: string; viewMode?: ViewMode }>();
const { canAction } = usePermission();
const store = resolvePageStore(props.store, 'LanguageFormView');
const { recordId, viewMode } = props;

const previewMemoKey = ref('');
const previewMemo = ref(buildLanguageFormatPreview({}));

function formatPreview(formData: Record<string, unknown> | undefined) {
  const row = formData || {};
  const key = [
    row.DecimalSeparator,
    row.ThousandSeparator,
    row.Grouping,
    row.DateFormat,
    row.TimeFormat,
    row.FirstDayOfWeek,
    row.CurrencySymbolPosition,
    row.CurrencySymbolSpacing,
  ]
    .map(value => String(value ?? ''))
    .join('\u0001');
  if (key !== previewMemoKey.value) {
    previewMemoKey.value = key;
    previewMemo.value = buildLanguageFormatPreview(formData);
  }
  return previewMemo.value;
}

function firstDayLabel(formData: Record<string, unknown> | undefined): string {
  const raw = String(formData?.FirstDayOfWeek ?? '').trim();
  const labels: Record<string, string> = {
    '0': _t('Sunday'),
    '1': _t('Monday'),
    '2': _t('Tuesday'),
    '3': _t('Wednesday'),
    '4': _t('Thursday'),
    '5': _t('Friday'),
    '6': _t('Saturday'),
  };
  return labels[raw] || _t('Sunday');
}

type FormViewApi = {
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
};
const formViewRef = ref<FormViewApi | null>(null);

/**
 * Local override after Activate/Deactivate when form reload is unavailable.
 * Scoped via languageRowOverrideFields(id) — stale overrides for other recordIds are ignored.
 */
const rowOverride = ref<LanguageRowOverride | null>(null);

/** reload:none — Language keeps Browse/rowOverride via reloadRecord inside call. */
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});
const { busy: reloadBusy, run: runReloadTerminologyWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});

const canActivateLanguage = computed(() => canAction(languageActivateAction));
const canDeactivateLanguage = computed(() => canAction(languageDeactivateAction));
const canReloadTerminology = computed(() => canAction(languageReloadTerminologyAction));

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || '').trim();
  const overrideFields = languageRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveLanguageCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeLanguageFormFields({ recordId: id, fromStore, formData }),
  };
}

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Code || '').trim());
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || '').trim();
  if (!id) return formData?.IsActive !== false;
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return formData?.IsActive !== false;
  return fields.IsActive !== false;
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivateLanguage.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivateLanguage.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

/** Update translations is available for any matched row (active or not). */
function showReloadTerminologyFor(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined
): boolean {
  if (!canReloadTerminology.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields);
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Code', 'IsActive', 'Name']);
  const fields = languageRowFields(browsed);
  if (fields && (String(fields.Id || '').trim() || String(fields.Code || '').trim())) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    // Do not clear an override that belongs to a different record after navigation.
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet IsActive matches the header CTA. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  // Keep unsaved edit/create drafts; Browse override still flips the header CTA.
  if (shouldPreferBrowseReloadAfterLanguageAction(form?.getViewMode?.())) {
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
    // Fall through to Browse override so the header CTA can still flip.
  }
  await reloadRecordViaBrowse(id);
}

async function onActivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value || reloadBusy.value) return;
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
    await activateLanguage({
      activate: req => activate.call(store, req),
      recordId: id,
      reloadRecord: () => reloadRecord(id),
    });
  });
}

async function onDeactivate(slotRecordId: string | undefined): Promise<void> {
  if (activeBusy.value || reloadBusy.value) return;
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
    await deactivateLanguage({
      deactivate: req => deactivate.call(store, req),
      recordId: id,
      reloadRecord: () => reloadRecord(id),
    });
  });
}

async function onReloadTerminology(
  slotRecordId: string | undefined,
  formData: Record<string, unknown> | undefined
): Promise<void> {
  if (reloadBusy.value || activeBusy.value) return;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  if (!id) return;
  const reload = (store as any)?.ReloadTerminology;
  if (typeof reload !== 'function') {
    try {
      ChoyMessage.error(_t('Update translations failed'));
    } catch {
      // Toast host may be absent in FE unit tests.
    }
    return;
  }
  await runReloadTerminologyWorkflow(async () => {
    const i18n = useI18nStore();
    // Prefer LanguageId so an unsaved Code draft cannot retarget the reload.
    await reloadLanguageTerminology({
      reload: params => reload.call(store, params),
      languageId: id,
      currentLang: () => i18n.lang,
      revalidateIfCurrent: () => i18n.revalidateTerminologyIfStale(),
      onDone: stats => {
        const toast = buildLanguageReloadTerminologyToast({
          code: String(stats?.Code || fields.Code || '').trim() || id,
          modulesScanned: Number(stats?.ModulesScanned || 0),
          modulesWithPo: Number(stats?.ModulesWithPo || 0),
          upserted: Number(stats?.Upserted || 0),
          isActive: fields.IsActive === true ? true : fields.IsActive === false ? false : null,
        });
        try {
          const opts = toast.description ? { description: toast.description } : undefined;
          if (toast.level === 'success') ChoyMessage.success(toast.title, opts);
          else ChoyMessage.warning(toast.title, opts);
        } catch {
          // Toast host may be absent in FE unit tests.
        }
      },
    });
  });
}
</script>
