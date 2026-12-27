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

    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="schedule-form-identity">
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
        <ChoyGrid>
          <ChoyCol>
            <ChoyBooleanField :store="store" prop="Active" widget="switch" />
          </ChoyCol>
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
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Schedule from '@/task/service/models/schedule';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyAction,
  ChoyBooleanField,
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
  openDialog,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { scheduleActions, scheduleTriggerAction } from './schedule_actions';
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
const formViewRef = ref<{ reloadDisplay?: () => Promise<void> } | null>(null);
const { canAction } = usePermission();

function canTrigger(formData: Partial<Schedule> | undefined, slotRecordId: string | undefined): boolean {
  return (
    canAction(scheduleTriggerAction) &&
    Boolean(String(slotRecordId || '').trim()) &&
    formData?.Active !== false
  );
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
