<!--
SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
SPDX-License-Identifier: Apache-2.0
-->

<template>
  <ChoyDialog v-model:open="visible">
    <ChoyDialogContent
      class="sandbox-record-demo-dialog max-w-md gap-4 p-5"
      :show-close-button="dismissible"
      :dismissible="dismissible"
      data-testid="sandbox-record-demo-dialog"
    >
      <ChoyDialogHeader class="space-y-1 text-start">
        <ChoyDialogTitle>{{ _t('Sandbox action dialog') }}</ChoyDialogTitle>
        <ChoyDialogDescription>
          {{
            _t(
              'Kitchen-sink demo of openDialog + embedded FormView (createUiModelStore).',
            )
          }}
        </ChoyDialogDescription>
      </ChoyDialogHeader>

      <!-- Context is opener props, not form draft (avoids empty readonly fields from List). -->
      <div class="space-y-1 text-sm text-muted-foreground" data-testid="sandbox-record-demo-dialog-context">
        <p v-if="recordIdText">{{ _t('Record: %s', recordIdText) }}</p>
        <p v-if="summaryText">{{ summaryText }}</p>
        <p v-else-if="!recordIdText">{{ _t('No record context (opened from List).') }}</p>
      </div>

      <!-- Local FormView (ui model, not sandbox.Record): same command-form pattern as ChangePassword. -->
      <ChoyFormView
        ref="formViewRef"
        :store="formStore"
        view-mode="create"
        v-bind="embeddedFormChrome"
        :initial-values="emptyValues"
        :submit-handler="onSubmit"
        :cancel-handler="cancelHandler"
      >
        <template #default="{ loading }">
          <ChoyFieldGroup data-testid="sandbox-record-demo-dialog-body">
            <ChoyVarcharField
              :store="formStore"
              prop="Note"
              :label="_t('Note')"
              orientation="vertical"
              buffer-strategy="live"
              :nullable="true"
              :show-word-limit="false"
              show-inline-error
              inline-error-space="reserve"
              data-testid="sandbox-record-demo-dialog-note"
            />
          </ChoyFieldGroup>

          <ChoyDialogFooter class="mt-4">
            <ChoyButton
              type="button"
              variant="outline"
              :disabled="saving || loading"
              data-testid="sandbox-record-demo-dialog-close"
              @click="onFooterCancel"
            >
              {{ _t('Cancel') }}
            </ChoyButton>
            <ChoyAction
              type="submit"
              :busy="saving || loading"
              data-testid="sandbox-record-demo-dialog-confirm"
            >
              {{ _t('Confirm') }}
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

defineOptions({ name: 'SandboxRecordDemoDialog' });

const { _t } = createTranslate('sandbox', { scope: 'web/dialogs/SandboxRecordDemoDialog' });

/** Hosted by ChoyDialogHost via openDialog (modelValue, not local v-model:open). */
const props = defineProps<{
  modelValue: boolean;
  /** Optional Form record id shown above the form. */
  recordId?: string;
  /** Optional one-line summary (e.g. Title / NameChar) shown above the form. */
  summary?: string;
}>();

const emit = defineEmits<{ 'update:modelValue': [boolean] }>();

const saving = ref(false);
const formViewRef = ref<ChoyFormDialogViewApi | null>(null);

const emptyValues = {
  Note: '',
};

const formStore = createUiModelStore({
  storeId: 'sandbox.record-demo-dialog',
  fields: [{ name: 'Note', label: 'Note', type: 'varchar' }],
  initialValues: emptyValues,
});

const recordIdText = computed(() => String(props.recordId ?? '').trim());
const summaryText = computed(() => String(props.summary ?? '').trim());

const visible = computed({
  get: () => props.modelValue,
  set: v => emit('update:modelValue', v),
});

/** Close the demo dialog. */
function close(): void {
  visible.value = false;
}

const {
  embeddedFormChrome,
  cancelHandler,
  onFooterCancel,
  dismissible,
} = useChoyFormDialogShell({
  onClose: close,
  formViewRef,
  saving,
});

/** Clear the demo note when the dialog opens. */
function resetNote(): void {
  formStore.setField('Note', '');
}

watch(
  () => props.modelValue,
  open => {
    if (!open) return;
    resetNote();
  },
  { immediate: true },
);

/** Confirm the demo note without persisting a record write. */
async function onSubmit(ctx: { formData: Record<string, unknown> }) {
  const formData = ctx.formData || {};
  const note = String(formData.Note ?? '').trim();
  const recordId = recordIdText.value;
  saving.value = true;
  try {
    if (note) {
      ChoyMessage.success(
        recordId ? _t('Confirmed note for %s: %s', recordId, note) : _t('Confirmed note: %s', note),
      );
    } else {
      ChoyMessage.success(recordId ? _t('Confirmed record %s', recordId) : _t('Confirmed'));
    }
    close();
    return { handled: true, skipSuccessMessage: true };
  } catch (err) {
    // Rethrow so FormView takes action-error (do not return handled:true — that emits success).
    throw err instanceof Error ? err : new Error(String(err ?? ''));
  } finally {
    saving.value = false;
  }
}
</script>
