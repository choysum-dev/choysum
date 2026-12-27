<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyFormView
    ref="formViewRef"
    v-bind="{ store, recordId, initialValues, viewMode }"
    title-prop="DisplayName"
    :action-ids="{
      create: jobActions.create,
      edit: jobActions.edit,
      delete: jobActions.delete,
    }"
    v-on="$attrs"
  >
    <template #statusbar-buttons="{ formData, recordId: slotRecordId, loading }">
      <ChoyAction
        v-if="!loading && canCancel(formData, slotRecordId)"
        :action-id="jobCancelAction"
        data-testid="job-form-cancel"
        @execute="() => openCancelDialog(slotRecordId)"
      >
        {{ _t('Cancel Job') }}
      </ChoyAction>
    </template>

    <div data-anchor="choy.form.sheet" class="min-h-full">
      <div data-testid="job-form-identity">
        <ChoyFormSheetHeader>
          <template #title>
            <ChoyVarcharField
              :store="store"
              prop="DisplayName"
              hide-label
              hide-help
              :show-word-limit="false"
              readonly
              data-testid="job-form-display-name"
            />
          </template>
        </ChoyFormSheetHeader>
      </div>
      <ChoySection>
        <ChoyGrid>
          <ChoyCol>
            <ChoyVarcharField
              :store="store"
              prop="TargetApp"
              :rules="requiredRules"
              :readonly="queuedReadonly"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoyVarcharField
              :store="store"
              prop="FullMethod"
              :rules="requiredRules"
              :readonly="queuedReadonly"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoySelectionField :store="store" prop="Status" readonly />
          </ChoyCol>
          <ChoyCol>
            <ChoyDatetimeField
              :store="store"
              prop="RunAfter"
              mode="datetime"
              :readonly="queuedReadonly"
            />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="MaxAttempts" :readonly="queuedReadonly" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="TimeoutMs" :readonly="queuedReadonly" />
          </ChoyCol>
          <ChoyCol>
            <ChoyIntField :store="store" prop="Attempt" readonly />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="SchedulerUserId" readonly />
          </ChoyCol>
          <ChoyCol>
            <ChoyManyToOneIdField :store="store" prop="TriggeredByUserId" readonly />
          </ChoyCol>
        </ChoyGrid>
      </ChoySection>
      <ChoySection>
        <ChoyTabs default-value="payload">
          <ChoyTab :label="_t('Payload')" value="payload">
            <ChoyGrid>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="PayloadJson" :readonly="queuedReadonly" />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyTab :label="_t('Result')" value="result">
            <ChoyGrid>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="ResultJson" readonly />
              </ChoyCol>
              <ChoyCol :span="12">
                <ChoyJsonField :store="store" prop="LastErrorJson" readonly />
              </ChoyCol>
            </ChoyGrid>
          </ChoyTab>
          <ChoyTab :label="_t('Execution')" value="execution">
            <ChoyOneToManyField
              :store="store"
              prop="Executions"
              hide-label
              readonly
              :form-view="JobExecutionFormView"
              :display-dialog-title="_t('Job Execution')"
            >
              <ChoyVarcharField :store="store" prop="Executions.DisplayName" />
              <ChoySelectionField :store="store" prop="Executions.Status" />
              <ChoyIntField :store="store" prop="Executions.Attempt" />
            </ChoyOneToManyField>
          </ChoyTab>
          <ChoyFormAuditTab :store="store" data-testid="job-form-audit-tab" />
        </ChoyTabs>
      </ChoySection>
    </div>
  </ChoyFormView>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Job from '@/task/service/models/job';
import { resolvePageStore } from '@/web/web/composables/usePageContext';
import { usePermission } from '@/auth/web/composables/usePermission';
import {
  ChoyAction,
  ChoyCol,
  ChoyDatetimeField,
  ChoyFormAuditTab,
  ChoyFormSheetHeader,
  ChoyFormView,
  ChoyGrid,
  ChoyIntField,
  ChoyJsonField,
  ChoyManyToOneIdField,
  ChoyOneToManyField,
  ChoySection,
  ChoySelectionField,
  ChoyTab,
  ChoyTabs,
  ChoyVarcharField,
  openDialog,
  type ChoyViewMode as ViewMode,
} from '@/web';
import { jobActions, jobCancelAction } from './job_actions';
import JobCancelDialog from '../dialogs/JobCancelDialog.vue';
import JobExecutionFormView from './JobExecutionFormView.vue';

defineOptions({ name: 'JobFormView', inheritAttrs: true });
const { _t } = createTranslate('task', { scope: 'web/views/JobFormView' });
const requiredRules = computed(() => [{ required: true, message: _t('Required') }]);
const props = defineProps<{
  store?: ModelStore<Job>;
  recordId?: string;
  initialValues?: Partial<Job>;
  viewMode?: ViewMode;
}>();
const store = resolvePageStore(props.store, 'JobFormView');
const { recordId, initialValues, viewMode } = props;
const formViewRef = ref<{ reloadDisplay?: () => Promise<void> } | null>(null);
const { canAction } = usePermission();

function queuedReadonly({ record }: { record?: Partial<Job> }): boolean {
  const status = String(record?.Status ?? 'queued').trim() || 'queued';
  return Boolean(record?.Id) && status !== 'queued';
}

function canCancel(formData: Partial<Job> | undefined, slotRecordId: string | undefined): boolean {
  const status = String(formData?.Status || '').trim();
  return (
    canAction(jobCancelAction) &&
    Boolean(String(slotRecordId || '').trim()) &&
    (status === 'queued' || status === 'dispatching')
  );
}

function openCancelDialog(slotRecordId: string | undefined): void {
  const id = String(slotRecordId || recordId || '').trim();
  if (!id) return;
  openDialog({
    component: JobCancelDialog,
    props: {
      jobId: id,
      store,
      onSuccess: async () => {
        await formViewRef.value?.reloadDisplay?.();
      },
    },
  });
}
</script>
