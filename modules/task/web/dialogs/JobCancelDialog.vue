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
      data-testid="job-cancel-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ _t('Cancel Job') }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{ _t('Queued jobs cancel immediately. Dispatching jobs record a cancel request.') }}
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
            <ChoyVarcharField
              :store="formStore"
              prop="Reason"
              :label="_t('Reason')"
              orientation="vertical"
              buffer-strategy="live"
            />
          </ChoyFieldGroup>
          <ChoyDialogFooter class="mt-4">
            <ChoyButton type="button" variant="outline" :disabled="saving" @click="onFooterCancel">
              {{ _t('Keep Job') }}
            </ChoyButton>
            <ChoyAction type="submit" :busy="saving" data-testid="job-cancel-dialog-confirm">
              {{ _t('Cancel Job') }}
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
  ChoyMessage,
  ChoyVarcharField,
  createUiModelStore,
  useChoyFormDialogShell,
} from '@/web';
import type { ChoyFormDialogViewApi } from '@/web/web/composables/useChoyFormDialogShell';
import { createTranslate } from '@/web/web/i18n';
import type { ModelStore } from '@/web/web/stores/modelStore';
import type Job from '@/task/service/models/job';

defineOptions({ name: 'JobCancelDialog' });
const { _t } = createTranslate('task', { scope: 'web/dialogs/JobCancelDialog' });

const props = defineProps<{
  modelValue: boolean;
  jobId: string;
  store: ModelStore<Job>;
  onSuccess?: () => void | Promise<void>;
}>();
const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const saving = ref(false);
const formViewRef = ref<ChoyFormDialogViewApi | null>(null);
const emptyValues = { Reason: '' };
const formStore = createUiModelStore({
  storeId: 'task.job-cancel-dialog',
  fields: [{ name: 'Reason', label: 'Reason', type: 'varchar' }],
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
    formStore.setField('Reason', '');
  },
  { immediate: true },
);

async function onSubmit(ctx: { formData: Record<string, unknown> }) {
  const reason = String(ctx.formData?.Reason ?? '').trim();
  saving.value = true;
  try {
    const cancelled = await (props.store as any).CancelJob({ JobId: props.jobId, Reason: reason || undefined });
    const status = String(cancelled?.Status || '').trim();
    ChoyMessage.success(status === 'cancelled' ? _t('Job cancelled') : _t('Cancellation requested'));
    close();
    try {
      await props.onSuccess?.();
    } catch {
      // Refresh failure must not reopen a completed cancel as a failed submit.
    }
    return { handled: true, skipSuccessMessage: true };
  } catch (err) {
    throw err instanceof Error ? err : new Error(String(err ?? ''));
  } finally {
    saving.value = false;
  }
}
</script>
