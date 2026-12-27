<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="max-w-md gap-4 p-5"
      :show-close-button="dismissible"
      :dismissible="dismissible"
      data-testid="schedule-trigger-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ _t('Trigger Schedule') }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{ _t('Create a job immediately from this schedule. Leave payload empty to use the template.') }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>
      <ChoyFormView
        ref="formViewRef"
        :store="formStore"
        view-mode="create"
        v-bind="embeddedFormChrome"
        :initial-values="emptyValues"
        :submit-handler="onSubmit"
        :cancel-handler="cancelHandler"
      >
        <template #default>
          <ChoyFieldGroup>
            <ChoyJsonField
              :store="formStore"
              prop="PayloadOverride"
              :label="_t('Payload Override')"
              orientation="vertical"
            />
          </ChoyFieldGroup>
          <ChoyDialogFooter class="mt-4">
            <ChoyButton type="button" variant="outline" :disabled="saving" @click="onFooterCancel">
              {{ _t('Cancel') }}
            </ChoyButton>
            <ChoyAction type="submit" :busy="saving" data-testid="schedule-trigger-dialog-confirm">
              {{ _t('Trigger') }}
            </ChoyAction>
          </ChoyDialogFooter>
        </template>
      </ChoyFormView>
    </ChoyDialogContent>
  </ChoyDialog>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  ChoyAction,
  ChoyButton,
  ChoyDialog,
  ChoyDialogContent,
  ChoyDialogDescription,
  ChoyDialogFooter,
  ChoyDialogHeader,
  ChoyDialogTitle,
  ChoyFieldGroup,
  ChoyFormView,
  ChoyJsonField,
  ChoyMessage,
  createUiModelStore,
  useChoyFormDialogShell,
} from '@/web';
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Schedule from '@/task/service/models/schedule';

defineOptions({ name: 'ScheduleTriggerDialog' });
const { _t } = createTranslate('task', { scope: 'web/dialogs/ScheduleTriggerDialog' });

const props = defineProps<{
  modelValue: boolean;
  scheduleId: string;
  store: ModelStore<Schedule>;
  onSuccess?: () => void | Promise<void>;
}>();
const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const saving = ref(false);
const formViewRef = ref<ChoyFormDialogViewApi | null>(null);
const emptyValues = { PayloadOverride: {} };
const formStore = createUiModelStore({
  storeId: 'task.schedule-trigger-dialog',
  fields: [{ name: 'PayloadOverride', label: 'Payload Override', type: 'jsonobject' }],
  initialValues: emptyValues,
});

const visible = computed({
  get: () => props.modelValue,
  set: v => emit('update:modelValue', v),
});

function close(): void {
  visible.value = false;
}

const { embeddedFormChrome, cancelHandler, onFooterCancel, dismissible } = useChoyFormDialogShell({
  onClose: close,
  formViewRef,
  saving,
});

watch(
  () => props.modelValue,
  open => {
    if (!open) return;
    formStore.setField('PayloadOverride', {});
  },
  { immediate: true },
);

async function onSubmit(ctx: { formData: Record<string, unknown> }) {
  const payload = ctx.formData?.PayloadOverride;
  saving.value = true;
  try {
    const req: Record<string, unknown> = { ScheduleId: props.scheduleId };
    if (payload && typeof payload === 'object' && Object.keys(payload as object).length > 0) {
      req.PayloadOverride = payload;
    }
    await (props.store as any).TriggerSchedule(req);
    ChoyMessage.success(_t('Schedule triggered'));
    close();
    try {
      await props.onSuccess?.();
    } catch {
      // Refresh failure must not make a successful trigger look retryable.
    }
    return { handled: true, skipSuccessMessage: true };
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err ?? ''));
  } finally {
    saving.value = false;
  }
}
</script>
