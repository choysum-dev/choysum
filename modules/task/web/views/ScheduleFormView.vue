<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="Name"
    :action-ids="{
      create: scheduleActions.create,
      edit: scheduleActions.edit,
      delete: scheduleActions.delete,
    }"
    v-on="$attrs"
  >
    <template #statusbar-buttons="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && canTrigger(formData, slotRecordId)"
        :action-id="scheduleTriggerAction"
        data-testid="schedule-form-trigger"
        @execute="() => openTriggerDialog(slotRecordId)"
      >
        {{ _t('Trigger') }}
      </ChoyAction>
    </template>

    <!-- Low-frequency activate/deactivate → title overflow, after Delete. -->
    <template #title-menu="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && showActivateFor(formData, slotRecordId)"
        data-testid="schedule-activate"
        :action-id="scheduleActivateAction"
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
        data-testid="schedule-deactivate"
        :action-id="scheduleDeactivateAction"
        :can-action="canAction"
        :busy="activeBusy"
        :aria-busy="activeBusy || undefined"
        :confirm="{
          title: _t('Deactivate schedule'),
          message: _t('The schedule stays on file but is not dispatched.'),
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
        <div data-testid="schedule-form-identity">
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
                  data-testid="schedule-form-active-badge"
                >
                  {{ badgeIsActive(formData) ? _t('Active') : _t('Inactive') }}
                </ChoyBadge>
              </div>
            </template>
          </ChoyFormSheetHeader>
        </div>
        <ChoySection>
          <ChoyGrid>
            <ChoyCol>
              <ChoyVarcharField :store="store" prop="TargetApp" :rules="requiredRules" />
            </ChoyCol>
            <ChoyCol>
              <ChoyVarcharField :store="store" prop="FullMethod" :rules="requiredRules" />
            </ChoyCol>
            <ChoyCol>
              <ChoyVarcharField :store="store" prop="CronExpr" :rules="requiredRules" />
            </ChoyCol>
            <ChoyCol>
              <ChoySelectionField :store="store" prop="Timezone" :rules="requiredRules" />
            </ChoyCol>
            <ChoyCol>
              <ChoyIntField :store="store" prop="TimeoutMs" />
            </ChoyCol>
            <ChoyCol>
              <ChoyManyToOneIdField :store="store" prop="SchedulerUserId" readonly />
            </ChoyCol>
            <ChoyCol>
              <ChoyManyToOneIdField :store="store" prop="TriggeredByUserId" readonly />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="NextRunAt" mode="datetime" readonly />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="LastRunAt" mode="datetime" readonly />
            </ChoyCol>
            <ChoyCol>
              <ChoyDatetimeField :store="store" prop="LastTriggeredAt" mode="datetime" readonly />
            </ChoyCol>
          </ChoyGrid>
        </ChoySection>
        <ChoySection>
          <ChoyTabs default-value="payload">
            <ChoyTab :label="_t('Payload')" value="payload">
              <ChoyGrid>
                <ChoyCol :span="12">
                  <ChoyJsonField :store="store" prop="PayloadTemplateJson" />
                </ChoyCol>
              </ChoyGrid>
            </ChoyTab>
            <ChoyFormAuditTab :store="store" data-testid="schedule-form-audit-tab" />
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
import type Schedule from '@/task/service/models/schedule';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import { ChoyMessage } from '@/web/web/composables/useChoyMessage';
import {
  activeRowFields,
  activeRowOverrideFields,
  isActiveValue,
  mergeActiveFormFields,
  resolveActiveCurrentRow,
  shouldPreferBrowseReloadAfterActiveAction,
  type ActiveRowOverride,
} from './active_state_helpers';
import {
  ChoyAction,
  ChoyBadge,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  ChoyVirtualField,
  openDialog,
  useFormWorkflowAction,
  type ChoyViewMode as ViewMode,
} from '@/web';
import {
  scheduleActions,
  scheduleActivateAction,
  scheduleDeactivateAction,
  scheduleTriggerAction,
} from './schedule_actions';
import ScheduleTriggerDialog from '../dialogs/ScheduleTriggerDialog.vue';

defineOptions({ name: 'ScheduleFormView', inheritAttrs: true });
const { _t } = createTranslate('task', { scope: 'web/views/ScheduleFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{
  store?: ModelStore<Schedule>;
  recordId?: string;
  initialValues?: Partial<Schedule>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'ScheduleFormView');
const { recordId, initialValues, viewMode } = props;
type FormViewApi = {
  getFormData?: () => Record<string, unknown>;
  reloadDisplay?: () => Promise<void>;
  refresh?: () => Promise<void>;
  getViewMode?: () => string | null | undefined;
};
const formViewRef = ref<FormViewApi | null>(null);
const rowOverride = ref<ActiveRowOverride | null>(null);
const { busy: activeBusy, run: runActiveWorkflow } = useFormWorkflowAction({
  formRef: formViewRef,
  reload: 'none',
});
const { canAction } = usePermission();
const canActivateSchedule = computed(() => canAction(scheduleActivateAction));
const canDeactivateSchedule = computed(() => canAction(scheduleDeactivateAction));

function rowMatched(fields: Record<string, unknown>): boolean {
  return !!(String(fields.Id || '').trim() || String(fields.Name || '').trim());
}

function resolveRowFields(
  formData: Record<string, unknown> | undefined,
  slotRecordId: string | undefined,
): { id: string; fields: Record<string, unknown> } {
  const id = String(slotRecordId || recordId || '').trim();
  const overrideFields = activeRowOverrideFields(rowOverride.value, id);
  if (overrideFields) return { id, fields: overrideFields };
  const fromStore = resolveActiveCurrentRow({
    recordId: id,
    records: (store as any)?.state?.records,
    rows: (store as any)?.state?.result?.rows,
  });
  return {
    id,
    fields: mergeActiveFormFields({ recordId: id, fromStore, formData }),
  };
}

function badgeIsActive(formData: Record<string, unknown> | undefined): boolean {
  const id = String(formData?.Id || recordId || '').trim();
  if (!id) return isActiveValue(formData?.IsActive);
  const { fields } = resolveRowFields(formData, id);
  if (fields.IsActive === undefined) return isActiveValue(formData?.IsActive);
  return isActiveValue(fields.IsActive);
}

function canTrigger(formData: Partial<Schedule> | undefined, slotRecordId: string | undefined): boolean {
  if (!canAction(scheduleTriggerAction) || !String(slotRecordId || '').trim()) return false;
  const { fields } = resolveRowFields(formData as Record<string, unknown> | undefined, slotRecordId);
  if (fields.IsActive === undefined) return formData?.IsActive !== false;
  return fields.IsActive !== false;
}

function showActivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canActivateSchedule.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === false;
}

function showDeactivateFor(formData: Record<string, unknown> | undefined, slotRecordId: string | undefined): boolean {
  if (!canDeactivateSchedule.value) return false;
  const { id, fields } = resolveRowFields(formData, slotRecordId);
  return !!id && rowMatched(fields) && fields.IsActive === true;
}

async function reloadRecordViaBrowse(id: string): Promise<void> {
  const rid = String(id || '').trim();
  if (!rid) return;
  if (typeof (store as any)?.Browse !== 'function') return;
  const browsed = await (store as any).Browse(rid, ['Id', 'Name', 'IsActive']);
  const fields = activeRowFields(browsed);
  if (fields && (String(fields.Id || '').trim() || String(fields.Name || '').trim())) {
    rowOverride.value = { id: rid, fields: { ...fields } };
  } else if (!rowOverride.value || rowOverride.value.id === rid) {
    rowOverride.value = null;
  }
}

/** Prefer silent form reload so the sheet badge and overflow actions match the new active state. */
async function reloadRecord(id: string): Promise<void> {
  const form = formViewRef.value;
  if (shouldPreferBrowseReloadAfterActiveAction(form?.getViewMode?.())) {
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

function openTriggerDialog(slotRecordId: string | undefined): void {
  const id = String(slotRecordId || recordId || '').trim();
  if (!id) return;
  openDialog({
    component: ScheduleTriggerDialog,
    props: {
      scheduleId: id,
      store,
      onSuccess: async () => {
        await formViewRef.value?.reloadDisplay?.();
      },
    },
  });
}
</script>
